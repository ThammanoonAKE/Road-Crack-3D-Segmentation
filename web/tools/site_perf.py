"""Measure how a build of the site performs, for the README's table.

    python web/tools/site_perf.py http://localhost:3000 [--soft] [--idle 10]

A headless browser (Chrome, else Edge; CHROME_PATH or EDGE_PATH to choose) opens each page at 1440 x 900 and reports,
in ASCII:
  - loading, each page from an empty cache: what was transferred (the page's code and styles, its pictures and
    fonts, its data, and apart from those the crack detector's model and runtime, which the home page fetches in the
    background for the /detect page), the first and the largest contentful paint, the layout shift, the main
    thread's long tasks, and the JavaScript heap once loaded;
  - at rest: the processor time of the page's process and of the GPU process over --idle seconds, as a share of
    one core;
  - moving: frame times while the page scrolls, while the survey's 3D map is dragged, and while a reconstruction
    is turned in the viewer.
--soft draws without the GPU (SwiftShader), which the site answers with its light mode (lib/low-power.ts): a
stand-in for a machine without hardware acceleration. Run against a local production build (next build, next
start), with the reconstructions in public/splats; times then leave the network out. Needs websockets.
"""
import argparse
import asyncio
import json
import os
import statistics
import subprocess
import tempfile
import time
import urllib.request

import websockets

BROWSER = os.environ.get("CHROME_PATH") or os.environ.get("EDGE_PATH") or next(
    (p for p in (
        os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
    ) if os.path.isfile(p)), "chrome")
ap = argparse.ArgumentParser()
ap.add_argument("base")
ap.add_argument("--soft", action="store_true")
ap.add_argument("--idle", type=float, default=10)
ap.add_argument("--viewer", default="/viewer/7", help="the reconstruction to open: section 7 has the most Gaussians")
ap.add_argument("--port", type=int, default=9366)
args = ap.parse_args()
BASE = args.base.rstrip("/")
W, H = 1440, 900

BOOT = """
window.__perf = {long: [], fcp: null, lcp: null, cls: 0};
new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__perf.long.push(e.duration))).observe({type: 'longtask', buffered: true});
new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime; })).observe({type: 'paint', buffered: true});
new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__perf.lcp = e.startTime; })).observe({type: 'largest-contentful-paint', buffered: true});
new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__perf.cls += e.value; })).observe({type: 'layout-shift', buffered: true});
"""

# scroll the page by STEP pixels a frame for up to FRAMES frames, and return each frame's time
SCROLL = """new Promise((done) => {
  const times = []; let last = performance.now(), y = 0;
  const end = Math.min(document.documentElement.scrollHeight - innerHeight, %d);
  const step = () => { const now = performance.now(); times.push(now - last); last = now; y += %d; scrollTo(0, y);
    if (y < end && times.length < %d) requestAnimationFrame(step); else done(times.slice(2)); };
  requestAnimationFrame(step);
})"""

# frame times while something else (a drag) runs, for MS milliseconds
FRAMES = """new Promise((done) => {
  const times = []; let last = performance.now(); const start = last;
  const step = () => { const now = performance.now(); times.push(now - last); last = now;
    if (now - start < %d) requestAnimationFrame(step); else done(times.slice(2)); };
  requestAnimationFrame(step);
})"""

KINDS = {"Document": "code", "Script": "code", "Stylesheet": "code", "Image": "media", "Media": "media", "Font": "media"}


def frames(times):
    if not times:
        return "no frames"
    p95 = sorted(times)[int(len(times) * 0.95) - 1]
    slow = sum(t > 25 for t in times) / len(times)
    return (f"{1000 / statistics.mean(times):5.1f} fps, median {statistics.median(times):4.1f} ms, 95th {p95:4.1f} ms, "
            f"over 25 ms {100 * slow:4.1f}% ({len(times)} frames)")


async def main() -> None:
    flags = ["--disable-gpu"] if args.soft else ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"]
    chrome = subprocess.Popen([BROWSER, "--headless=new", *flags, "--hide-scrollbars",
                               f"--remote-debugging-port={args.port}", f"--user-data-dir={tempfile.mkdtemp(prefix='chrome_perf_')}",
                               f"--window-size={W},{H}", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json"))
                break
            except OSError:
                time.sleep(0.2)
        page = next(t for t in targets if t["type"] == "page")
        version = json.load(urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json/version"))
        async with websockets.connect(page["webSocketDebuggerUrl"], max_size=None, ping_interval=None) as ws:
            ids = iter(range(1, 10 ** 6))
            waiting: dict[int, asyncio.Future] = {}
            kinds: dict[str, str] = {}  # request id -> what it is
            got = {"code": 0, "media": 0, "data": 0, "detector": 0, "n": 0}

            async def read():
                async for raw in ws:
                    msg = json.loads(raw)
                    future = waiting.pop(msg.get("id"), None)
                    if future and not future.done():
                        future.set_result(msg.get("result", msg.get("error")))
                    elif msg.get("method") == "Network.responseReceived":
                        p = msg["params"]
                        url = p["response"]["url"]
                        detector = "/models/" in url or "/ort/" in url or "/detect/worker" in url
                        kinds[p["requestId"]] = "detector" if detector else KINDS.get(p["type"], "data")
                    elif msg.get("method") == "Network.loadingFinished":
                        p = msg["params"]
                        got[kinds.get(p["requestId"], "data")] += p["encodedDataLength"]
                        got["n"] += 1

            reader = asyncio.ensure_future(read())

            async def call(method, **params):
                i = next(ids)
                waiting[i] = asyncio.get_running_loop().create_future()
                await ws.send(json.dumps({"id": i, "method": method, "params": params}))
                return await waiting[i]

            async def value(expression):
                r = await call("Runtime.evaluate", returnByValue=True, awaitPromise=True, expression=expression)
                return r.get("result", {}).get("value")

            async def processes():
                """Processor seconds used so far by each kind of the browser's processes."""
                async with websockets.connect(version["webSocketDebuggerUrl"], max_size=None, ping_interval=None) as bws:
                    await bws.send(json.dumps({"id": 1, "method": "SystemInfo.getProcessInfo"}))
                    while True:
                        msg = json.loads(await bws.recv())
                        if msg.get("id") == 1:
                            out: dict[str, float] = {}
                            for p in msg["result"]["processInfo"]:
                                out[p["type"]] = out.get(p["type"], 0) + p["cpuTime"]
                            return out

            async def drag(x0, y0, ms):
                """Frame times while the pointer is dragged about (x0, y0) for `ms` milliseconds."""
                counting = asyncio.ensure_future(value(FRAMES % ms))
                await call("Input.dispatchMouseEvent", type="mouseMoved", x=x0, y=y0)
                await call("Input.dispatchMouseEvent", type="mousePressed", x=x0, y=y0, button="left", clickCount=1)
                began = time.time()
                k = 0
                while time.time() - began < ms / 1000 - 0.2:
                    await call("Input.dispatchMouseEvent", type="mouseMoved", x=x0 + (k % 60) * 4, y=y0 + (k % 30), button="left", buttons=1)
                    await asyncio.sleep(0.016)
                    k += 1
                await call("Input.dispatchMouseEvent", type="mouseReleased", x=x0, y=y0, button="left", clickCount=1)
                return await counting

            await call("Runtime.enable")
            await call("Page.enable")
            await call("Network.enable")
            await call("Page.addScriptToEvaluateOnNewDocument", source=BOOT)
            await call("Emulation.setDeviceMetricsOverride", width=W, height=H, deviceScaleFactor=1, mobile=False)
            print(f"== {BASE}, {version['Browser']}, {W} x {H}, {'software rendering' if args.soft else 'GPU'}", flush=True)

            for path, depth in (("/", 9000), ("/demo", 2000), ("/demo/2026-11-02", 2500), ("/detect", 1500), (args.viewer, 0)):
                viewer = path.startswith("/viewer/")
                # each page as a first visit: nothing kept from the page before
                await call("Network.clearBrowserCache")
                await call("Storage.clearDataForOrigin", origin=BASE, storageTypes="all")
                for k in got:
                    got[k] = 0
                began = time.time()
                await call("Page.navigate", url=BASE + path)
                ready = None
                if viewer:
                    while time.time() - began < 300:
                        if await value("!!window.splatReady"):
                            ready = time.time() - began
                            break
                        await asyncio.sleep(0.1)
                    await asyncio.sleep(3)
                else:
                    await asyncio.sleep(12)  # the home page's background fetch of the detector's model starts at 2.5 s
                p = json.loads(await value("JSON.stringify(window.__perf)"))
                heap = (await call("Runtime.getHeapUsage"))["usedSize"]
                light = await value("document.documentElement.classList.contains('low-power')")
                print(f"{path}{'  (light mode)' if light else ''}", flush=True)
                print(f"  load: {got['n']} requests; code {got['code'] / 1024:.0f} kB, pictures and fonts {got['media'] / 1024:.0f} kB, "
                      f"data {got['data'] / 1048576:.1f} MB, detector {got['detector'] / 1048576:.1f} MB; FCP {p['fcp'] or 0:.0f} ms, LCP {p['lcp'] or 0:.0f} ms, CLS {p['cls']:.3f}; "
                      f"long tasks {len(p['long'])}, {sum(p['long']):.0f} ms; JS heap {heap / 1048576:.0f} MB"
                      + (f"; reconstruction drawn after {ready:.1f} s" if ready else ""), flush=True)

                before = await processes()
                await asyncio.sleep(args.idle)
                after = await processes()
                use = {k: 100 * (after.get(k, 0) - before.get(k, 0)) / args.idle for k in after}
                print(f"  at rest, {args.idle:g} s: page process {use.get('renderer', 0):.1f}% of a core, GPU process {use.get('GPU', 0):.1f}%", flush=True)

                if depth:
                    await value("scrollTo(0, 0)")
                    await asyncio.sleep(0.5)
                    print(f"  scrolling: {frames(await value(SCROLL % (depth, 10, 600)))}", flush=True)
                if path == "/demo/2026-11-02":
                    await value("scrollTo(0, 0)")
                    await asyncio.sleep(0.5)
                    box = json.loads(await value("JSON.stringify((() => { const r = document.querySelector('main [role=\"group\"][data-ready]').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })())"))
                    print(f"  turning the 3D road map: {frames(await drag(box[0] + box[2] * 0.3, box[1] + box[3] * 0.5, 3000))}", flush=True)
                if viewer:
                    print(f"  turning the reconstruction: {frames(await drag(W * 0.3, H * 0.5, 4000))}", flush=True)
            reader.cancel()
    finally:
        subprocess.run(["taskkill", "/PID", str(chrome.pid), "/F", "/T"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


asyncio.run(main())
