/// <reference lib="webworker" />
/**
 * The wallpaper's nebula (components/Wallpaper.tsx), drawn in a worker on a small canvas the page hands over: a
 * mass of indigo and violet across the middle of the screen with one at each side, a tongue of light through the
 * middle, warped by noise that drifts slowly. (The reference it follows weighted it all to the upper right and
 * darkened the left for its text; spread over the whole screen, it no longer piles up on one side.) The page scales the canvas up to the screen; the nebula has no detail finer than that.
 *   - Simplex noise in fractal sums (fbm), after the usual GLSL port; the picture follows a shader written for
 *     the same look, computed here on the CPU so that the page needs no extra WebGL context.
 *   - FPS frames a second, as the drift is slow; none while the page is hidden or covered, or after the first
 *     when the visitor prefers reduced motion.
 * Messages in: { canvas, width, height, aspect, still, fps }, then { size: { width, height, aspect } },
 * { paused }, { covered }. Message out: "drawn", after the first frame.
 */

const SPEED = 0.05; // how fast the noise drifts
const OCTAVES = 3;
const GAIN = 0.76; // the picture's brightness, under the original's, so that text over it keeps its contrast
const TONGUE = 0.4; // the light through the mass, under the original's
const STILL_AT = 14; // seconds: the moment shown when there is no motion

let canvas: OffscreenCanvas | null = null;
let g: OffscreenCanvasRenderingContext2D | null = null;
let image: ImageData | null = null;
let aspect = 16 / 9;
let fps = 15;
let still = false;
let paused = false;
let covered = false;
let timer = 0;
let told = false;
const start = performance.now();

// ---- 2D simplex noise (Ashima / Ian McEwan's GLSL, ported) ----
const C0 = 0.211324865405187, C1 = 0.366025403784439, C2 = -0.577350269189626, C3 = 0.024390243902439;
const mod289 = (x: number) => x - Math.floor(x * (1 / 289)) * 289;
const permute = (x: number) => mod289((x * 34 + 1) * x);
function snoise(vx: number, vy: number) {
  const s = (vx + vy) * C1;
  const ix = Math.floor(vx + s), iy = Math.floor(vy + s);
  const u = (ix + iy) * C0;
  const x0 = vx - ix + u, y0 = vy - iy + u;
  const i1x = x0 > y0 ? 1 : 0, i1y = x0 > y0 ? 0 : 1;
  const x1 = x0 + C0 - i1x, y1 = y0 + C0 - i1y;
  const x2 = x0 + C2, y2 = y0 + C2;
  const mx = mod289(ix), my = mod289(iy);
  const p0 = permute(permute(my) + mx);
  const p1 = permute(permute(my + i1y) + mx + i1x);
  const p2 = permute(permute(my + 1) + mx + 1);
  let m0 = Math.max(0.5 - (x0 * x0 + y0 * y0), 0);
  let m1 = Math.max(0.5 - (x1 * x1 + y1 * y1), 0);
  let m2 = Math.max(0.5 - (x2 * x2 + y2 * y2), 0);
  m0 *= m0; m0 *= m0;
  m1 *= m1; m1 *= m1;
  m2 *= m2; m2 *= m2;
  const g0 = gradient(p0, x0, y0), g1 = gradient(p1, x1, y1), g2 = gradient(p2, x2, y2);
  return 130 * (m0 * g0 + m1 * g1 + m2 * g2);
}
function gradient(p: number, x: number, y: number) {
  const fx = 2 * (p * C3 - Math.floor(p * C3)) - 1;
  const h = Math.abs(fx) - 0.5;
  const a = fx - Math.floor(fx + 0.5);
  const norm = 1.79284291400159 - 0.85373472095314 * (a * a + h * h);
  return norm * (a * x + h * y);
}
function fbm(x: number, y: number) {
  let v = 0, a = 0.55;
  for (let i = 0; i < OCTAVES; i++) {
    v += a * snoise(x, y);
    x *= 2.05;
    y *= 2.05;
    a *= 0.5;
  }
  return v;
}
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function draw(seconds: number) {
  if (!canvas || !g || !image) return;
  const w = canvas.width, h = canvas.height, px = image.data;
  const t = seconds * SPEED;
  // the main mass in the middle, a mass at each side, the tongue through the middle
  const c1x = aspect * 0.5, c1y = 0.62, c2x = aspect * 1.02, c2y = 0.42, c3x = aspect * -0.02, c3y = 0.5;
  const tongueX = aspect * 0.5;
  for (let j = 0; j < h; j++) {
    const uy = 1 - (j + 0.5) / h; // up, as in GL
    for (let i = 0; i < w; i++) {
      const ux = (i + 0.5) / w;
      const x = ux * aspect, y = uy;
      // warp the coordinates for a fluid look
      let sx = x * 0.85, sy = y * 0.85;
      const wx = fbm(sx + t, sy + t), wy = fbm(sx - t, sy - t);
      sx += wx * 0.35;
      sy += wy * 0.35;
      const n1 = fbm(sx * 1.4 + t * 2, sy * 1.4 + t * 2);
      // the main mass, upper right; a tongue of light through it; a second mass at the far right
      const mass = smoothstep(1.3, 0.05, Math.hypot(x - c1x, y - c1y) + n1 * 0.32);
      const tongue = smoothstep(0.55, 0.02, Math.abs(x - tongueX - n1 * 0.22)) * smoothstep(1.2, 0.1, Math.abs(uy - 0.55));
      const n2 = fbm(sx * 1.1 - t, sy * 1.1 - t) * 0.25;
      const mass2 = smoothstep(0.9, 0, Math.hypot(x - c2x, y - c2y) + n2) + smoothstep(0.9, 0, Math.hypot(x - c3x, y - c3y) - n2);
      let r = 0.005, gr = 0.005, b = 0.012;
      const k1 = Math.min(1, Math.max(0, mass * 0.9 + mass2 * 0.7));
      r = mix(r, 0.05, k1); gr = mix(gr, 0.02, k1); b = mix(b, 0.15, k1);
      const k2 = Math.min(1, Math.max(0, mass * mass * 1.1 + mass2 * 0.55));
      r = mix(r, 0.2, k2); gr = mix(gr, 0.1, k2); b = mix(b, 0.6, k2);
      const light = tongue * mass * 0.85 * TONGUE;
      r += 0.5 * light; gr += 0.3 * light; b += 1.0 * light;
      // a vignette, and the left side kept dark for the text
      const vig = mix(0.55, 1, smoothstep(1.6, 0.35, Math.hypot(ux - 0.5, uy - 0.5)));
      const left = mix(0.8, 1, smoothstep(0, 0.35, ux)); // only a little darker at the left edge
      const f = vig * left * GAIN * 255;
      const o = (j * w + i) * 4;
      px[o] = r * f;
      px[o + 1] = gr * f;
      px[o + 2] = b * f;
      px[o + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  if (!told) {
    told = true;
    postMessage("drawn");
  }
}

function frame() {
  timer = 0;
  draw((performance.now() - start) / 1000);
  schedule();
}

function schedule() {
  if (timer || still || paused || covered) return;
  timer = self.setTimeout(frame, 1000 / fps);
}

function stop() {
  self.clearTimeout(timer);
  timer = 0;
}

function fit(width: number, height: number, ratio: number) {
  if (!canvas || !g) return;
  canvas.width = width;
  canvas.height = height;
  aspect = ratio;
  image = g.createImageData(width, height);
}

self.onmessage = (event: MessageEvent) => {
  const m = event.data;
  if (m.canvas) {
    canvas = m.canvas as OffscreenCanvas;
    g = canvas.getContext("2d");
    fps = m.fps ?? fps;
    still = !!m.still;
    fit(m.width, m.height, m.aspect);
    draw(still ? STILL_AT : (performance.now() - start) / 1000);
    schedule();
  }
  if (m.size) {
    fit(m.size.width, m.size.height, m.size.aspect);
    draw(still ? STILL_AT : (performance.now() - start) / 1000);
  }
  if ("paused" in m || "covered" in m) {
    if ("paused" in m) paused = !!m.paused;
    if ("covered" in m) covered = !!m.covered;
    if (paused || covered) stop();
    else schedule();
  }
};
