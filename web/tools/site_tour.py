"""Record the guided tour of the site, with Thai and English captions, for the README.

    python web/tools/site_tour.py http://localhost:3000 FRAMES_DIR [--scenes home,detect,survey,viewer] [--slow 4]
    cd FRAMES_DIR
    ffmpeg -f concat -safe 0 -i frames.ffconcat -vf "fps=60,format=yuv420p" -c:v libx264 -preset slow -crf 25 \
           -movflags +faststart road_crack_3d_site_tour.mp4

A headless browser (Chrome, else Edge; CHROME_PATH or EDGE_PATH to choose) walks through the site with a drawn
pointer: the home page, the /detect page, the dashboard and a survey's page, and two sections in the viewer. Its
frames come from the browser's screencast with their own timestamps, saved as JPEG files; frames.ffconcat lists them
with their durations, and ffmpeg turns that list into the video.
  - The page runs --slow times slower while it is recorded and the frames are played that much faster, so a
    browser that hands over 20 frames a second gives a video with 80: the page's clocks are slowed,
    requestAnimationFrame fires 60 times per second of slowed time, CSS and Web animations are slowed through the
    DevTools protocol, and the wallpaper's worker gets a slowed clock too. The detector's worker is left alone: the
    detection time the /detect page shows is the real one.
  - The waits for a page or a reconstruction to load are cut out of the list.
Needs websockets. Run against a local production build (next build, next start), with the reconstructions in
public/splats.
"""
import argparse
import asyncio
import base64
import json
import os
import queue
import subprocess
import tempfile
import threading
import time
import urllib.request

import websockets

BROWSER = os.environ.get("CHROME_PATH") or os.environ.get("EDGE_PATH") or next(
    (p for p in (
        os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
    ) if os.path.isfile(p)), "chrome")
SCENES = ("home", "detect", "survey", "viewer")
ap = argparse.ArgumentParser()
ap.add_argument("base")
ap.add_argument("out")
ap.add_argument("--scenes", default=",".join(SCENES), help="which parts to record, in the tour's order")
ap.add_argument("--no-captions", action="store_true")
ap.add_argument("--width", type=int, default=1440, help="the window, in CSS px: the site's content is 1240 wide at most")
ap.add_argument("--height", type=int, default=810)
ap.add_argument("--scale", type=float, default=4 / 3, help="device pixels per CSS px: 1440 x 810 gives a 1920 x 1080 video")
ap.add_argument("--port", type=int, default=9555)
ap.add_argument("--limit", type=float, default=1800, help="give up after this many seconds")
ap.add_argument("--slow", type=float, default=4, help="record this many times slower than the video plays")
args = ap.parse_args()
os.makedirs(args.out, exist_ok=True)
W, H = args.width, args.height
FPS = 20  # frames taken per second of real time
K = args.slow

TIMEWARP = r"""
(() => {
  const K = %s;
  const realNow = performance.now.bind(performance);
  const origin = realNow();
  const slowed = () => origin + (realNow() - origin) / K;
  performance.now = slowed;
  const realDate = Date.now.bind(Date), date0 = realDate();
  Date.now = () => Math.round(date0 + (realDate() - date0) / K);
  const raf = window.requestAnimationFrame.bind(window);
  let waiting = new Map(), next = 1, last = -1e9, pumping = false;
  const pump = () => raf(() => {
    const now = realNow();
    if (now - last >= K * 1000 / 60 - 3) {
      last = now;
      const batch = waiting;
      waiting = new Map();
      const t = slowed();
      for (const f of batch.values()) { try { f(t); } catch (e) { console.error(e); } }
    }
    if (waiting.size) pump(); else pumping = false;
  });
  window.requestAnimationFrame = (f) => { const id = next++; waiting.set(id, f); if (!pumping) { pumping = true; pump(); } return id; };
  window.cancelAnimationFrame = (id) => { waiting.delete(id); };
  // the wallpaper's worker keeps its own time: it is started through a script that slows its clock first.
  // (The detector's worker, public/detect/worker.js, is not: its time is the figure the page shows.)
  const RealWorker = window.Worker;
  window.Worker = function (url, options) {
    const href = new URL(url, location.href).href;
    if (href.includes('/detect/') || (options && options.type === 'module')) return new RealWorker(url, options);
    const source = 'const r = performance.now.bind(performance), o = r(); performance.now = () => o + (r() - o) / ' + K +
      '; importScripts(' + JSON.stringify(href) + ');';
    return new RealWorker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), options);
  };
  window.Worker.prototype = RealWorker.prototype;
  window.__slow = K;
})()
""" % K

HELPERS = r"""
(() => {
  if (window.__tour) return;
  const cursor = document.createElement('div');
  cursor.style.cssText = 'position:fixed;left:0;top:0;width:24px;height:24px;z-index:2147483647;pointer-events:none;' +
    'translate:-100px -100px;transform-origin:4px 3px;transition:scale 120ms ease-out;' +
    'filter:drop-shadow(0 2px 3px rgb(0 0 0 / .55));' +
    "background:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Cpath d='M4 3l0 19 5.2-4.6 3.4 7.6 3.2-1.4-3.4-7.5 7-.5z' fill='white' stroke='black' stroke-width='1.4' stroke-linejoin='round'/%3E%3C/svg%3E\") 0 0 / 24px no-repeat;";
  const follow = (e) => { cursor.style.translate = (e.clientX - 4) + 'px ' + (e.clientY - 3) + 'px'; };
  addEventListener('pointermove', follow, true);
  addEventListener('mousemove', follow, true);
  addEventListener('pointerdown', () => { cursor.style.scale = '0.8'; }, true);
  addEventListener('pointerup', () => { cursor.style.scale = '1'; }, true);

  // the caption: a Thai line with its English line underneath
  const caption = document.createElement('div');
  caption.style.cssText = 'position:fixed;left:50%;bottom:34px;z-index:2147483646;pointer-events:none;' +
    'translate:-50% 12px;opacity:0;transition:opacity 320ms ease-out, translate 320ms ease-out;' +
    'max-width:92vw;padding:10px 24px 11px;border-radius:20px;text-align:center;' +
    'font:600 20px/1.45 var(--font-sans), sans-serif;color:#fff;background:rgb(18 18 20 / .82);' +
    'border:1px solid rgb(255 255 255 / .22);backdrop-filter:blur(18px) saturate(1.4);' +
    'box-shadow:0 12px 40px rgb(0 0 0 / .45);white-space:nowrap;';
  const lineTh = document.createElement('div');
  const lineEn = document.createElement('div');
  lineEn.style.cssText = 'margin-top:1px;font-size:15.5px;font-weight:500;color:rgb(235 235 245 / .82);';
  caption.append(lineTh, lineEn);
  // this runs before the document has a root element
  const mount = () => { document.documentElement.appendChild(cursor); document.documentElement.appendChild(caption); };
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);

  const ease = (a) => (a < 0.5 ? 2 * a * a : 1 - Math.pow(-2 * a + 2, 2) / 2);
  const glide = (set, from, to, ms, linear) => new Promise((done) => {
    const t0 = performance.now();
    const step = (now) => {
      const a = Math.min(1, (now - t0) / ms);
      set(from + (to - from) * (linear ? a : ease(a)));
      if (a < 1) requestAnimationFrame(step); else done(true);
    };
    requestAnimationFrame(step);
  });
  const pick = (selector, index) => document.querySelectorAll(selector)[index || 0];

  window.__tour = {
    scroll(to, ms, linear) {
      return glide((y) => scrollTo({ top: y, behavior: 'instant' }), scrollY, to, ms, linear);
    },
    // bring an element to the middle of the box it scrolls in (the viewer's sheet)
    scrollIn(selector, index, ms) {
      const el = pick(selector, index);
      let box = el.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      if (!box) return true;
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      const to = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, box.scrollTop + r.top + r.height / 2 - (b.top + b.height / 2)));
      return glide((y) => { box.scrollTop = y; }, box.scrollTop, to, ms);
    },
    top(selector, offset, index) {
      return Math.max(0, pick(selector, index).getBoundingClientRect().top + scrollY - offset);
    },
    middle(selector, index) {
      const r = pick(selector, index).getBoundingClientRect();
      return Math.max(0, r.top + scrollY - (innerHeight - r.height) / 2);
    },
    // where the method window is held from, and how far the scroll past it runs
    method() {
      const track = document.querySelector('#method [data-staged]'), held = track.firstElementChild;
      const start = track.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(held).top);
      return [start, track.offsetHeight - held.offsetHeight];
    },
    rect(selector, index) {
      const el = pick(selector, index);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2, r.width, r.height];
    },
    caption(text, english, where) {
      if (!text) { caption.style.opacity = '0'; caption.style.translate = '-50% 12px'; return; }
      caption.style.top = where === 'top' ? '100px' : 'auto';
      caption.style.bottom = where === 'top' ? 'auto' : where === 'viewer' ? '104px' : '34px';
      lineTh.textContent = text;
      lineEn.textContent = english || '';
      lineEn.style.display = english ? 'block' : 'none';
      caption.style.opacity = '1';
      caption.style.translate = '-50% 0';
    },
  };
})()
"""

# the English line shown under each Thai caption
ENGLISH = {
    "Road Crack 3D: สำรวจรอยแตกผิวถนนคอนกรีตในสามมิติ": "Road Crack 3D: surveying concrete road cracks in three dimensions",
    "เมนูและปุ่มขยายตามเมาส์ บนกระจก Liquid Glass": "The menu and its buttons grow under the pointer, on Liquid Glass",
    "เส้นรอยแตกที่โมเดลระบุได้ แสดงบนแบบจำลองของหลุม 2": "The cracks the model found, shown on the reconstruction of section 2",
    "สรุปโครงการ: แม่นยำ 88% ใช้ 0.008 วินาทีต่อภาพ": "In brief: 88% accurate, 0.008 s per image",
    "วิธีการ: ถ่ายวิดีโอ หาตำแหน่งกล้อง แล้วสร้างแบบจำลอง Gaussian Splatting": "Method: capture video, recover the camera poses, then build the Gaussian Splatting reconstruction",
    "ปรับมุมมองด้วย Difix3D+ ระบุรอยแตกด้วย DeepCrack แล้วแสดงผลบนเว็บ": "Repair unseen views with Difix3D+, label the cracks with DeepCrack, then show it on the web",
    "Edge AI: ตรวจจับรอยแตกแบบเรียลไทม์ 7.8 ms ต่อเฟรมด้วย TensorRT": "Edge AI: real-time crack detection at 7.8 ms per frame with TensorRT",
    "โมเดล DeepCrack + ConvNeXt-Small: F-score 0.877 บนชุดทดสอบ crack_merged": "DeepCrack + ConvNeXt-Small model: F-score 0.877 on the crack_merged test set",
    "ทดลองใช้: โมเดลตรวจจับรอยแตกทำงานในเบราว์เซอร์ของผู้ชมเอง": "Try it: the crack detector runs in the visitor's own browser",
    "เลือกภาพผิวถนน ภาพไม่ถูกส่งออกจากเครื่องและไม่ถูกเก็บไว้": "Choose a photo of a road. It never leaves the device and is not stored",
    "รอยแตกที่ตรวจพบแผ่ออกจากกลางภาพ พร้อมสัดส่วนและเวลาที่ใช้": "The detected cracks spread from the middle of the photo, with their share and the time taken",
    "สลับดูภาพถ่าย เส้นรอยแตก หรือไฮไลต์": "Switch between the photo, the crack trace and the highlight",
    "ลองภาพอื่นได้ทันที เพราะโมเดลอยู่ในเบราว์เซอร์แล้ว": "Another photo starts at once: the model is already in the browser",
    "แดชบอร์ด: ผลรวมของการสำรวจ รอยแตก 43 เมตรใน 8 หลุม": "The dashboard: the survey's totals, 43 m of crack over 8 sections",
    "แผนที่ถนน 3 มิติ: ป้ายบอกตำแหน่งหลุม ชี้เพื่อดูข้อมูลย่อ": "The road in 3D: a sign stands at each section. Point at one for its brief",
    "หมุนแผนที่ แล้วเลือกหลุมจากป้ายเพื่อดูผลการวัด": "Turn the map, then choose a section by its sign to see what was measured",
    "ระดับความเสียหายตามเกณฑ์กรมทางหลวง พร้อมความยาว พื้นที่ และช่องเปิดของรอยแตก": "Damage level by the Department of Highways' criteria, with crack length, area and opening",
    "ตารางผลการวัดรายหลุม เรียงตามคอลัมน์ได้": "Every section's figures in one table, sortable by column",
    "เปิดแบบจำลอง 3 มิติของหลุม 2 ในเบราว์เซอร์": "Opening the 3D reconstruction of section 2 in the browser",
    "หลุม 2: 4.9 ล้านเกาเซียน รอยแตกไฮไลต์เป็นสีแดง": "Section 2: 4.9 million Gaussians, with the cracks highlighted in red",
    "หมุน เลื่อน และซูมดูรอยแตกได้จากทุกมุม": "Orbit, pan and zoom to inspect the cracks from any angle",
    "ผลการวัดของหลุมอยู่ในแผงด้านขวา": "The section's measurements are in the sheet on the right",
    "หรี่ผิวถนนเพื่อเน้นรอยแตก หรือปิดไฮไลต์เพื่อดูผิวจริง": "Dim the road to bring out the cracks, or switch the highlight off to see the real surface",
    "หมุนอัตโนมัติสำหรับการนำเสนอ": "Auto-rotate, for presenting",
    "หลุม 7: แนวถนนยาวราว 19 เมตร จากคลิป 85 วินาที": "Section 7: a strip about 19 m long, from an 85-second clip",
    "road-crack-3-d-segmentation.vercel.app": "",
}


class Tab:
    def __init__(self, ws):
        self.ws = ws
        self.next_id = 0
        self.pending = {}
        self.frames = []  # (timestamp, file name)
        self.last = 0.0
        self.cuts = []  # (from, to) in screencast time
        self.x, self.y = W * 0.5, H * 0.55
        self.writes = queue.Queue()
        self.next_ack = 0.0
        self.writer = threading.Thread(target=self.write, daemon=True)
        self.writer.start()

    # frames are written by a thread, so that the socket is read as fast as the browser sends
    def write(self):
        while True:
            item = self.writes.get()
            if item is None:
                return
            with open(os.path.join(args.out, item[0]), "wb") as f:
                f.write(base64.b64decode(item[1]))

    async def reader(self):
        async for raw in self.ws:
            msg = json.loads(raw)
            if "id" in msg:
                fut = self.pending.pop(msg["id"], None)
                if fut and not fut.done():
                    fut.set_result(msg.get("result", msg.get("error")))
            elif msg.get("method") == "Page.screencastFrame":
                p = msg["params"]
                name = f"f{len(self.frames):06d}.jpg"
                self.writes.put((name, p["data"]))
                self.last = p["metadata"]["timestamp"]
                self.frames.append((self.last, name))
                # the browser sends the next frame only once this one is acknowledged: at most FPS a second, so
                # that the socket stays free for the pointer
                loop = asyncio.get_running_loop()
                now = loop.time()
                self.next_ack = max(now, self.next_ack + 1 / FPS)
                loop.call_later(self.next_ack - now, lambda sid=p["sessionId"]: asyncio.ensure_future(self.ack(sid)))
            elif msg.get("method") == "Runtime.exceptionThrown":
                d = msg["params"]["exceptionDetails"]
                print("[page exception]", ascii(str(d.get("exception", {}).get("description", d.get("text")))[:300]), flush=True)

    async def ack(self, session):
        self.next_id += 1
        await self.ws.send(json.dumps({"id": self.next_id, "method": "Page.screencastFrameAck",
                                       "params": {"sessionId": session}}))

    async def call(self, method, **params):
        self.next_id += 1
        i = self.next_id
        fut = asyncio.get_running_loop().create_future()
        self.pending[i] = fut
        await self.ws.send(json.dumps({"id": i, "method": method, "params": params}))
        return await fut

    async def js(self, expression):
        r = await self.call("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in r:
            raise RuntimeError(str(r["exceptionDetails"])[:400])
        return r["result"].get("value")

    # ---- pointer
    async def move(self, x, y, seconds=0.7, held=False):
        """Glide to (x, y) in `seconds` of the video's time, however long each event takes to send."""
        x0, y0 = self.x, self.y
        t0 = time.time()
        seconds *= K
        while True:
            a = min(1.0, (time.time() - t0) / seconds)
            e = 2 * a * a if a < 0.5 else 1 - (-2 * a + 2) ** 2 / 2
            self.x, self.y = x0 + (x - x0) * e, y0 + (y - y0) * e
            await self.call("Input.dispatchMouseEvent", type="mouseMoved", x=self.x, y=self.y,
                            button="left" if held else "none", buttons=1 if held else 0)
            if a >= 1:
                return
            await asyncio.sleep(1 / 60)

    async def press(self):
        await self.call("Input.dispatchMouseEvent", type="mousePressed", x=self.x, y=self.y, button="left",
                        buttons=1, clickCount=1)

    async def release(self):
        await self.call("Input.dispatchMouseEvent", type="mouseReleased", x=self.x, y=self.y, button="left",
                        buttons=0, clickCount=1)

    async def rect(self, selector, index=0):
        r = await self.js(f"__tour.rect({json.dumps(selector)}, {index})")
        if not r:
            raise RuntimeError(f"nothing matches {selector} [{index}]")
        return r

    async def hover(self, selector, index=0, seconds=0.7, dx=0.0, dy=0.0):
        r = await self.rect(selector, index)
        await self.move(r[0] + dx * r[2], r[1] + dy * r[3], seconds)

    async def click(self, selector, index=0, seconds=0.7):
        await self.hover(selector, index, seconds)
        await asyncio.sleep(0.25 * K)
        # a button grows under the pointer, and a sign follows the map: press where it is now
        r = await self.rect(selector, index)
        await self.move(r[0], r[1], 0.12)
        await self.press()
        await asyncio.sleep(0.09 * K)
        await self.release()

    async def drag(self, points, seconds):
        """Press at the pointer, pass through `points`, release."""
        await self.press()
        await asyncio.sleep(0.1 * K)
        for x, y in points:
            await self.move(x, y, seconds / len(points), held=True)
        await asyncio.sleep(0.1 * K)
        await self.release()

    async def wheel(self, delta, times, gap=0.12):
        for _ in range(times):
            await self.call("Input.dispatchMouseEvent", type="mouseWheel", x=self.x, y=self.y, deltaX=0, deltaY=delta)
            await asyncio.sleep(gap * K)

    # ---- page
    async def scroll(self, target, seconds, linear=False):
        await self.js(f"__tour.scroll({target}, {int(seconds * 1000)}, {json.dumps(linear)})")

    async def scroll_in(self, selector, index=0, seconds=0.8):
        await self.js(f"__tour.scrollIn({json.dumps(selector)}, {index}, {int(seconds * 1000)})")

    async def caption(self, text, where="bottom"):
        if not args.no_captions:
            await self.js(f"__tour.caption({json.dumps(text)}, {json.dumps(ENGLISH.get(text, ''))}, {json.dumps(where)})")

    async def wait_for(self, path, ready, limit=240, settle=0.4):
        """Wait until the page at `path` is ready (a JavaScript condition), and cut the wait out of the recording."""
        await asyncio.sleep(0.5 * K)
        start = self.last
        t0 = time.time()
        while time.time() - t0 < limit:
            try:
                if await self.js(f"location.pathname === {json.dumps(path)} && document.readyState === 'complete' && "
                                 f"!!window.__tour && !!({ready})"):
                    break
            except Exception:
                pass  # the old document is going away
            await asyncio.sleep(0.05)
        else:
            raise RuntimeError(f"{path} did not load")
        if K != 1:
            await self.call("Animation.setPlaybackRate", playbackRate=1 / K)
        await asyncio.sleep(settle * K)
        self.cuts.append((start, self.last))
        print(f"{path} ready after {time.time() - t0:.1f} s (cut)", flush=True)

    async def goto(self, path, ready):
        """Open `path` directly: a scene recorded on its own."""
        await self.call("Page.navigate", url=args.base + path)
        await self.wait_for(path, ready)


def nap(seconds):
    return asyncio.sleep(seconds * K)


HAS = "document.querySelector(%s)"


async def home(tab, fresh):
    c = tab.caption
    dock = ".atd-modern__dock [data-dock-item]"
    # ---- hero, and the bar's dock
    await c("Road Crack 3D: สำรวจรอยแตกผิวถนนคอนกรีตในสามมิติ", "top")
    await tab.move(W * 0.70, H * 0.46, 1.4)
    await tab.move(W * 0.58, H * 0.40, 1.4)
    await nap(1.6)
    await c("เมนูและปุ่มขยายตามเมาส์ บนกระจก Liquid Glass", "top")
    for i in range(4):
        await tab.hover(dock, i, 0.6)
        await nap(0.45)
    await tab.hover(".atd-modern__actions [data-dock-item]", 0, 0.6)
    await nap(0.5)
    await tab.hover(".atd-modern__actions [data-dock-item]", 1, 0.6)
    await nap(0.7)
    modes = "figure [role=group] button"
    await c("เส้นรอยแตกที่โมเดลระบุได้ แสดงบนแบบจำลองของหลุม 2", "top")
    await tab.click(modes, 2, 1.0)
    await nap(2.4)
    await tab.click(modes, 0)
    await nap(1.8)
    await tab.click(modes, 1)
    await tab.move(W * 0.62, H * 0.5, 0.8)
    await nap(2.6)
    await c("สรุปโครงการ: แม่นยำ 88% ใช้ 0.008 วินาทีต่อภาพ", "top")
    widgets = "section[aria-labelledby=hero-title] dl > div"
    for i in range(4):
        await tab.hover(widgets, i, 0.7)
        await nap(0.8)

    # ---- the method window: held in view while the page scrolls through its six steps
    await c("วิธีการ: ถ่ายวิดีโอ หาตำแหน่งกล้อง แล้วสร้างแบบจำลอง Gaussian Splatting")
    start, run = await tab.js("__tour.method()")
    await tab.move(W * 0.5, H * 0.5, 0.8)
    await tab.scroll(start, 1.8)
    await nap(1.6)
    await tab.scroll(start + run * 0.5, 8.0, linear=True)
    await c("ปรับมุมมองด้วย Difix3D+ ระบุรอยแตกด้วย DeepCrack แล้วแสดงผลบนเว็บ")
    await tab.scroll(start + run, 8.0, linear=True)
    await nap(1.4)

    # ---- Edge AI
    await tab.js(f"document.querySelectorAll('video').forEach((v) => {{ v.playbackRate = {1 / K}; }})")
    await c("Edge AI: ตรวจจับรอยแตกแบบเรียลไทม์ 7.8 ms ต่อเฟรมด้วย TensorRT")
    await tab.scroll("__tour.top('#edge', 0)", 2.0)  # its title under the bar, its clip clear of the caption
    await tab.move(W * 0.62, H * 0.5, 0.8)
    await nap(5.5)

    # ---- model
    await c("โมเดล DeepCrack + ConvNeXt-Small: F-score 0.877 บนชุดทดสอบ crack_merged")
    await tab.scroll("__tour.top('#model', 0)", 1.8)
    await nap(2.6)
    await tab.scroll("__tour.middle('#model .lg.lift, #model .surface') + 120", 1.4)
    for i in range(3):
        await tab.hover("#model .lg.lift, #model .surface", i, 0.7)
        await nap(0.7)

    # ---- the detector's teaser
    await c("ทดลองใช้: โมเดลตรวจจับรอยแตกทำงานในเบราว์เซอร์ของผู้ชมเอง")
    await tab.scroll("__tour.middle('#detect')", 1.8)
    await tab.move(W * 0.66, H * 0.5, 0.8)
    await nap(3.0)


async def detect(tab, fresh):
    c = tab.caption
    ready = HAS % "'input[type=file]'"
    if fresh:
        await tab.goto("/detect", ready)
    else:
        await tab.click('#detect a[href="/detect"]', 0, 0.9)
        await tab.wait_for("/detect", ready)
    await c("เลือกภาพผิวถนน ภาพไม่ถูกส่งออกจากเครื่องและไม่ถูกเก็บไว้")
    await tab.move(W * 0.5, H * 0.55, 0.8)
    await nap(1.6)
    await tab.scroll("168", 1.0)
    await nap(0.4)
    samples = "ul[aria-labelledby] button"
    await tab.click(samples, 0)
    await tab.scroll("250", 1.0)  # the title leaves the screen; the photo, its bar and the samples stay
    await tab.move(W * 0.72, H * 0.3, 0.9)
    await c("รอยแตกที่ตรวจพบแผ่ออกจากกลางภาพ พร้อมสัดส่วนและเวลาที่ใช้")
    await nap(5.0)
    views = "figure figcaption [role=group] button"
    await c("สลับดูภาพถ่าย เส้นรอยแตก หรือไฮไลต์")
    await tab.click(views, 2)
    await nap(2.0)
    await tab.click(views, 0)
    await nap(1.5)
    await tab.click(views, 1)
    await nap(3.0)
    await c("ลองภาพอื่นได้ทันที เพราะโมเดลอยู่ในเบราว์เซอร์แล้ว")
    await tab.click(samples, 1)
    await tab.move(W * 0.72, H * 0.3, 0.9)
    await nap(4.2)


async def survey(tab, fresh):
    c = tab.caption
    ready = HAS % "'a[href=\"/demo/2026-11-02\"]'"
    if fresh:
        await tab.goto("/demo", ready)
    else:
        await tab.scroll("0", 0.9)
        await tab.click(".atd-modern__cta", 0, 0.9)
        await tab.wait_for("/demo", ready)
    # ---- the dashboard
    await c("แดชบอร์ด: ผลรวมของการสำรวจ รอยแตก 43 เมตรใน 8 หลุม")
    await nap(1.6)
    for i in range(4):
        await tab.hover("main .surface", i, 0.7)
        await nap(0.7)
    await tab.click('a[href="/demo/2026-11-02"]', 0, 0.9)
    await tab.wait_for("/demo/2026-11-02", HAS % "'[data-dock-frame][data-ready=true]'", settle=1.0)

    # ---- the survey's page: the road in 3D, its signs, the chosen section's record
    sign = 'button[aria-describedby][aria-label="หลุม %d"] [data-grow]'
    await c("แผนที่ถนน 3 มิติ: ป้ายบอกตำแหน่งหลุม ชี้เพื่อดูข้อมูลย่อ")
    await tab.move(W * 0.36, H * 0.62, 0.8)
    await nap(1.2)
    for n in (3, 7):
        await tab.hover(sign % n, 0, 0.9)
        await nap(2.0)
    await c("หมุนแผนที่ แล้วเลือกหลุมจากป้ายเพื่อดูผลการวัด")
    mx, my, mw, mh = await tab.rect("[data-dock-frame][data-ready=true]")
    await tab.move(mx - mw * 0.05, my + mh * 0.30, 0.7)
    await tab.drag([(mx + mw * 0.12, my + mh * 0.26), (mx - mw * 0.10, my + mh * 0.34)], 4.4)
    await nap(0.8)
    await tab.click(sign % 7, 0, 0.9)
    await tab.move(W * 0.80, H * 0.50, 0.9)
    await c("ระดับความเสียหายตามเกณฑ์กรมทางหลวง พร้อมความยาว พื้นที่ และช่องเปิดของรอยแตก")
    await nap(2.4)
    await tab.click("main button[role=switch]", 0, 0.8)
    await nap(1.6)
    await tab.click("main button[role=switch]", 0, 0.3)
    await nap(1.4)

    # ---- every section in one table
    await c("ตารางผลการวัดรายหลุม เรียงตามคอลัมน์ได้")
    await tab.move(W * 0.5, H * 0.6, 0.6)
    await tab.scroll("__tour.middle('table')", 1.8)
    await nap(0.8)
    for i in (0, 2, 4, 6):
        await tab.hover("tbody tr", i, 0.55, dx=-0.1)
        await nap(0.5)
    await tab.click("thead th:nth-last-child(2) button", 0, 0.8)
    await nap(1.8)
    await c("เปิดแบบจำลอง 3 มิติของหลุม 2 ในเบราว์เซอร์")
    await tab.click('tbody a[href="/viewer/2"]', 0, 1.0)


async def viewer(tab, fresh):
    c = tab.caption
    ready = "window.splatReady"
    if fresh:
        await tab.goto("/viewer/2", ready)
    else:
        await tab.wait_for("/viewer/2", ready, settle=1.0)
    # ---- section 2
    await c("หลุม 2: 4.9 ล้านเกาเซียน รอยแตกไฮไลต์เป็นสีแดง", "viewer")
    await tab.move(W * 0.36, H * 0.52, 0.8)
    await nap(2.4)
    await c("หมุน เลื่อน และซูมดูรอยแตกได้จากทุกมุม", "viewer")
    await tab.drag([(W * 0.50, H * 0.50), (W * 0.30, H * 0.56)], 4.4)
    await nap(0.4)
    await tab.move(W * 0.40, H * 0.50, 0.5)
    await tab.wheel(-120, 7)
    await nap(0.9)
    await tab.drag([(W * 0.48, H * 0.53)], 2.2)
    await nap(0.8)

    # ---- the sheet: its rows grow under the pointer; its switches
    rows = "#viewer-panel [data-dock-item]"
    await c("ผลการวัดของหลุมอยู่ในแผงด้านขวา", "viewer")
    for i in (0, 1, 4, 5, 6, 7, 8):
        await tab.hover(rows, i, 0.5, dx=-0.2)
        await nap(0.45)
    switches = "#viewer-panel [role=switch]"
    await c("หรี่ผิวถนนเพื่อเน้นรอยแตก หรือปิดไฮไลต์เพื่อดูผิวจริง", "viewer")
    await tab.scroll_in(switches, 1)
    await tab.click(switches, 1)
    await nap(1.8)
    await tab.click(switches, 1, 0.3)
    await nap(1.2)
    await tab.click(switches, 0)
    await nap(1.9)
    await tab.click(switches, 0, 0.3)
    await nap(1.2)

    # ---- the command bar at the foot
    tools = "[role=toolbar] button"
    await c("หมุนอัตโนมัติสำหรับการนำเสนอ", "viewer")
    await tab.click(tools, 2)
    await nap(0.9)
    await tab.click(tools, 1)
    await tab.move(W * 0.2, H * 0.8, 0.8)
    await nap(5.0)
    await tab.click(tools, 1)

    # ---- section 7, by the rail
    rail = ".atd-glass__dock a"
    for i in (1, 3, 5):
        await tab.hover(rail, i, 0.5)
        await nap(0.3)
    await c("หลุม 7: แนวถนนยาวราว 19 เมตร จากคลิป 85 วินาที", "viewer")
    await tab.click('.atd-glass__dock a[href="/viewer/7"]', 0, 0.6)
    await tab.wait_for("/viewer/7", ready, settle=1.0)
    await tab.move(W * 0.34, H * 0.55, 0.8)
    await nap(2.2)
    await tab.drag([(W * 0.50, H * 0.50), (W * 0.36, H * 0.58)], 4.6)
    await nap(1.0)
    await c("road-crack-3-d-segmentation.vercel.app", "viewer")
    await nap(3.2)


async def main():
    wanted = [s for s in args.scenes.split(",") if s]
    assert all(s in SCENES for s in wanted), f"scenes are {SCENES}"
    profile = tempfile.mkdtemp(prefix="chrome_tour_")
    chrome = subprocess.Popen(
        [BROWSER, "--headless=new", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist",
         "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required", f"--remote-debugging-port={args.port}",
         f"--force-device-scale-factor={args.scale}",  # the screencast is then in device pixels
         f"--user-data-dir={profile}", f"--window-size={W},{H}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json"))
                break
            except OSError:
                time.sleep(0.2)
        page = next(t for t in targets if t["type"] == "page")
        async with websockets.connect(page["webSocketDebuggerUrl"], max_size=None, ping_interval=None) as ws:
            tab = Tab(ws)
            reader = asyncio.create_task(tab.reader())
            await tab.call("Runtime.enable")
            await tab.call("Page.enable")
            await tab.call("Emulation.setDeviceMetricsOverride", width=W, height=H, deviceScaleFactor=0, mobile=False)
            if K != 1:
                await tab.call("Page.addScriptToEvaluateOnNewDocument", source=TIMEWARP)
                await tab.call("Animation.enable")
                await tab.call("Animation.setPlaybackRate", playbackRate=1 / K)
            await tab.call("Page.addScriptToEvaluateOnNewDocument", source=HELPERS)
            await tab.call("Page.navigate", url=args.base + "/")
            t0 = time.time()
            while time.time() - t0 < 60:
                if await tab.js("document.readyState === 'complete' && !!window.__tour && !!document.querySelector('figure')"):
                    break
                await asyncio.sleep(0.05)
            await asyncio.sleep(2.0)  # the hero's points arrive
            await tab.call("Page.startScreencast", format="jpeg", quality=88, maxWidth=round(W * args.scale),
                           maxHeight=round(H * args.scale), everyNthFrame=1)
            started = time.time()

            async def run():
                scenes = {"home": home, "detect": detect, "survey": survey, "viewer": viewer}
                before = None
                for name in SCENES:
                    if name in wanted:
                        # a scene that does not follow the one before it in the tour opens its own page
                        fresh = name != "home" and before != SCENES[SCENES.index(name) - 1]
                        await scenes[name](tab, fresh)
                        before = name

            try:
                await asyncio.wait_for(run(), args.limit)
            except asyncio.TimeoutError:
                print(f"gave up after {args.limit:.0f} s with {len(tab.frames)} frames", flush=True)
            await tab.call("Page.stopScreencast")
            await asyncio.sleep(0.3)
            reader.cancel()
            took = time.time() - started
            tab.writes.put(None)
            tab.writer.join()
    finally:
        # never leave the browser behind, also when the run is given up
        subprocess.run(["taskkill", "/PID", str(chrome.pid), "/F", "/T"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # frames.ffconcat: each frame lasts until the next one; the loading waits are cut out
    frames = tab.frames
    kept = []
    cuts = sorted(tab.cuts)
    for ts, name in frames:
        inside = False
        shift = 0.0
        for a, b in cuts:
            if a < ts < b:
                inside = True
            if ts >= b:
                shift += b - a
        if not inside:
            kept.append((ts - shift, name))
    with open(os.path.join(args.out, "frames.ffconcat"), "w", encoding="utf-8") as f:
        f.write("ffconcat version 1.0\n")
        for k, (ts, name) in enumerate(kept):
            dur = (kept[k + 1][0] - ts) / K if k + 1 < len(kept) else 1.5
            f.write(f"file '{name}'\nduration {max(dur, 0.001):.4f}\n")
        f.write(f"file '{kept[-1][1]}'\n")
    length = (kept[-1][0] - kept[0][0]) / K
    gaps = sorted((kept[k + 1][0] - kept[k][0]) / K for k in range(len(kept) - 1))
    print(f"recorded {took:.1f} s at {K:g}x slow, {len(frames)} frames ({len(frames) / took:.1f} a second), kept {len(kept)} "
          f"({len(kept) / length:.0f} per second of video), video {length:.1f} s, median gap "
          f"{1000 * gaps[len(gaps) // 2]:.0f} ms, 95th {1000 * gaps[int(len(gaps) * 0.95)]:.0f} ms")


asyncio.run(main())
