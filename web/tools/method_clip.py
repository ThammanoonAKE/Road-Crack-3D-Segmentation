"""Record the home page's method window as an animated WebP, for the README.

    python -I web/tools/method_clip.py http://localhost:3000/ docs/media/method_steps.webp [--lang EN] [--frames 168]
                                       [--fps 10] [--width 800] [--quality 60]

The window's animation is driven by the scroll (components/Method.tsx), so the page is scrolled through the method
section at an even pace, in real time, and the window is photographed at every stop: from its bars all empty to
all full. Runs headless Edge or Chrome (EDGE_PATH, as page_shot.py). Needs websockets and Pillow.
"""
import argparse
import asyncio
import base64
import io
import json
import os
import subprocess
import tempfile
import time
import urllib.request

import websockets
from PIL import Image

EDGE = os.environ.get("EDGE_PATH") or next(
    (p for p in (os.path.join(os.environ.get(v, ""), "Microsoft", "Edge", "Application", "msedge.exe")
                 for v in ("ProgramFiles(x86)", "ProgramFiles")) if os.path.isfile(p)), "msedge")
ap = argparse.ArgumentParser()
ap.add_argument("url")
ap.add_argument("out")
ap.add_argument("--lang", default="EN", help="the language button to press first (TH or EN)")
ap.add_argument("--frames", type=int, default=168)
ap.add_argument("--fps", type=float, default=10.0)
ap.add_argument("--width", type=int, default=800, help="the picture's width; the window is scaled to it")
ap.add_argument("--quality", type=int, default=60)
ap.add_argument("--port", type=int, default=9351)
args = ap.parse_args()

VIEW = (1300, 760)
profile = tempfile.mkdtemp(prefix="edge_clip_")
edge = subprocess.Popen([EDGE, "--headless=new", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist",
                         "--hide-scrollbars", f"--remote-debugging-port={args.port}", f"--user-data-dir={profile}",
                         f"--window-size={VIEW[0]},{VIEW[1]}", "about:blank"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

# where the window is held from, how far the scroll past it runs, and the window's box on screen while held
PLACES = """(() => {
  const track = document.querySelector('#method [data-staged]'), held = track.firstElementChild;
  const sticky = parseFloat(getComputedStyle(held).top);
  return JSON.stringify({
    start: track.getBoundingClientRect().top + scrollY - sticky,
    run: track.offsetHeight - held.offsetHeight,
    box: [held.getBoundingClientRect().left, sticky, held.offsetWidth, held.offsetHeight],
  });
})()"""


async def main() -> None:
    for _ in range(50):
        try:
            targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json"))
            break
        except OSError:
            time.sleep(0.2)
    page = next(t for t in targets if t["type"] == "page")
    async with websockets.connect(page["webSocketDebuggerUrl"], max_size=None, ping_interval=None) as ws:
        ids = iter(range(1, 10 ** 6))

        async def call(method, **params):
            i = next(ids)
            await ws.send(json.dumps({"id": i, "method": method, "params": params}))
            while True:
                msg = json.loads(await ws.recv())
                if msg.get("id") == i:
                    return msg.get("result", msg.get("error"))

        async def value(expression):
            r = await call("Runtime.evaluate", returnByValue=True, awaitPromise=True, expression=expression)
            return r["result"].get("value")

        await call("Page.enable")
        await call("Emulation.setDeviceMetricsOverride", width=VIEW[0], height=VIEW[1], deviceScaleFactor=1, mobile=False)
        await call("Page.navigate", url=args.url)
        await asyncio.sleep(5)
        await value("(() => { const b = [...document.querySelectorAll('header button')]"
                    f".find(b => b.textContent.trim() === '{args.lang}'); if (b) b.click(); }})()")
        places = json.loads(await value(PLACES))
        x, y, w, h = places["box"]
        await value(f"scrollTo({{top: {places['start']}, behavior: 'instant'}})")
        await asyncio.sleep(4)  # the scene's points load and settle on the first step

        frames = []
        began = time.monotonic()
        for n in range(args.frames):
            top = places["start"] + places["run"] * n / (args.frames - 1)
            await value(f"scrollTo({{top: {top}, behavior: 'instant'}})")
            # the scene eases towards the scroll in real time, so the stops are paced as the picture will play
            await asyncio.sleep(max(0.0, began + (n + 1) / args.fps - time.monotonic() - 0.03))
            shot = await call("Page.captureScreenshot", format="png",
                              clip={"x": x, "y": top + y, "width": w, "height": h, "scale": 1})  # the clip is in page coordinates
            frame = Image.open(io.BytesIO(base64.b64decode(shot["data"]))).convert("RGB")
            frames.append(frame.resize((args.width, round(args.width * frame.height / frame.width)), Image.LANCZOS))
        took = time.monotonic() - began
        # the last frame stays a little before the picture starts again
        durations = [round(1000 / args.fps)] * (len(frames) - 1) + [1600]
        frames[0].save(args.out, save_all=True, append_images=frames[1:], duration=durations, loop=0,
                       quality=args.quality, method=6, minimize_size=True)
        print(f"{len(frames)} frames of {frames[0].size[0]} x {frames[0].size[1]} in {took:.1f} s "
              f"-> {os.path.getsize(args.out) // 1024} kB")


try:
    asyncio.run(main())
finally:
    edge.terminate()
