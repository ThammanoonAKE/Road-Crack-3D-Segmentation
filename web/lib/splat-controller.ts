// Browser-only wrapper round the GaussianSplats3D viewer: loading with progress, supersampling, the crack
// highlight, auto-rotate and an animated reset; and, switched off for now (CRACK_LINES), the highlight coloured
// by each line's damage level with a line that can be chosen. Ported from the original static viewer (index.html).

import type { Viewer } from "@mkkellogg/gaussian-splats-3d";
import { splatUrl } from "./sections";
import type { Level } from "./severity";

export type Stage = "download" | "prepare" | "ready";

interface CameraFile {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  gaussians: number;
  shDegree?: number;
}

// The opening view is never closer than a section's camera file (about 2 m from its middle, which frames most
// sections) and at most FARTHEST times as far: a larger section (section 7, a strip of road some 20 m long) is
// stepped back until all of it is in view (centred(), below).
const FARTHEST = 12;
const SPREAD = [0.03, 0.97]; // the share of the Gaussians on each side left out of a section's spread: strays
const ROOM = 1.12; // the section's spread is fitted to this much less than the free part of the screen
const CHROME = { top: 72, bottom: 88 }; // pixels the viewer's own bars take at the top and the bottom

const CRACK_RGB = [255, 40, 40];
// A crack line's colour is its damage level's: blue, orange, red. As in components/demo/Severity.module.css.
const LEVEL_RGB: Record<Level, number[]> = { low: [10, 132, 255], medium: [255, 159, 10], high: CRACK_RGB };
const CHOSEN_RGB = [255, 255, 255]; // the line the visitor chose
const NO_LINE = 65535;
// Colouring each crack line by its own level, and telling a chosen line's width and depth, is switched off: at the
// thresholds of 3 and 6 mm the reconstruction does not resolve a single line's opening surely enough, and lines
// came out coloured against what the eye sees. A section's figures, which are medians and shares over thousands
// of profiles, stay. NEXT_PUBLIC_CRACK_LINES=1 switches the lines on again (tools/crack_metrics.mjs --lines
// writes their files).
const CRACK_LINES = process.env.NEXT_PUBLIC_CRACK_LINES === "1";

/** One crack line of a section (public/cracks/hole_<n>.json, from tools/crack_metrics.mjs). */
export interface CrackLine {
  level: Level;
  /** The median width of its dark core; 0 where no core could be found, which the viewer shows as under 1 mm. */
  opening_mm: number;
  /** How far the reconstruction shows its floor under the road beside it. */
  depth_mm: number;
  length_m: number;
  /** Its path on the road plane: x, z pairs. */
  points: number[];
}
const DIMMED = 0.45; // brightness left to the rest of the road when it is dimmed, as in the home page's highlight
const DOWNLOADING = 0; // LoaderStatus.Downloading in GaussianSplats3D 0.4.7 (not exported)

export function hasWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

function gpuName(): string {
  try {
    const gl = document.createElement("canvas").getContext("webgl2") || document.createElement("canvas").getContext("webgl");
    if (!gl) return "";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name: string = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    const angle = name.match(/ANGLE \([^,]*,\s*(.*?)\s*\(0x/); // "ANGLE (vendor, device (0xid) Direct3D11 ...)"
    return angle ? angle[1].trim() : name;
  } catch {
    return "";
  }
}

/** The supersampling factors this screen can take: whole factors up to 4 that keep the drawing buffer within
 *  32 M pixels and 16 384 pixels wide (1x to 4x on a 1080p screen). */
function supersamplingOptions(ratio: number, w: number, h: number): number[] {
  const most = Math.min(4, Math.floor(16384 / (w * ratio)), Math.floor(Math.sqrt(32e6 / (w * h)) / ratio));
  return Array.from({ length: Math.max(1, most) }, (_, i) => i + 1);
}

/** The factor a section opens at: render at ss times the screen's pixel density. On a discrete GPU, the highest
 *  the screen can take; on an integrated one, 2x for small scenes and 1x for large ones. */
function supersampling(gaussians: number, gpu: string, options: number[]): number {
  const most = options[options.length - 1];
  if (/NVIDIA|GeForce|Quadro|Radeon (RX|Pro)|Arc\(TM\) A/i.test(gpu)) return most;
  return Math.min(most, gaussians < 1.5e6 ? 2 : 1);
}

export class SplatController {
  private viewer: Viewer | null = null;
  private disposed = false;
  private indices: Uint32Array | null = null;
  private base: Uint8Array | null = null; // every Gaussian's colour as loaded, rgba
  private isCrack: Uint8Array | null = null;
  private lines: CrackLine[] | null = null;
  private lineOf: Uint16Array | null = null; // for each of `indices`, the line it belongs to, or NO_LINE
  private chosen = -1;
  private strength = 0;
  private dim = false;
  private dimmed = false;
  private home: CameraFile | null = null;
  private resetFrame = 0;
  private ratio = 1; // the screen's own pixel density when the section was opened
  info = { ss: 1, options: [1], gpu: "", count: 0, labelled: 0 };

  /** `preferred` is the supersampling the visitor chose earlier; it is used where this screen can take it. */
  async load(
    root: HTMLElement,
    n: number,
    onStage: (stage: Stage, percent: number) => void,
    preferred: number | null = null,
  ): Promise<void> {
    const GS = await import("@mkkellogg/gaussian-splats-3d");
    const response = await fetch(splatUrl(n, "json"));
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const camera = (await response.json()) as CameraFile;
    if (this.disposed) return;
    this.home = camera;

    const ratio = (this.ratio = window.devicePixelRatio || 1);
    const gpu = gpuName();
    const options = supersamplingOptions(ratio, root.clientWidth || innerWidth, root.clientHeight || innerHeight);
    const ss = preferred !== null && options.includes(preferred) ? preferred : supersampling(camera.gaussians, gpu, options);
    this.info = { ...this.info, ss, options, gpu };

    // The viewer reads window.devicePixelRatio once, in its constructor: override it for that call only.
    const original = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => ss * ratio });
    try {
      this.viewer = new GS.Viewer({
        rootElement: root,
        cameraUp: camera.up,
        initialCameraPosition: camera.position,
        initialCameraLookAt: camera.target,
        // A plain static host sends no cross-origin isolation headers, so no SharedArrayBuffer.
        sharedMemoryForWorkers: false,
        gpuAcceleratedSort: false,
        // Zoomed out past the photographs' scale, Gaussians fade instead of spreading to a blur.
        antialiased: true,
        sphericalHarmonicsDegree: camera.shDegree || 0,
        sceneRevealMode: GS.SceneRevealMode.Instant,
        // compiled into the shader, so sized for the highest supersampling that can be chosen later
        maxScreenSpaceSplatSize: 1024 * options[options.length - 1],
      });
    } finally {
      if (original) Object.defineProperty(window, "devicePixelRatio", original);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
    }
    // The library binds its own debugging keys on window (F changes the focal length, C shows a cursor,
    // arrows roll the camera); this app has its own shortcuts.
    if (this.viewer.keyDownListener) window.removeEventListener("keydown", this.viewer.keyDownListener);

    onStage("download", 0);
    await this.viewer.addSplatScene(splatUrl(n, "ksplat"), {
      showLoadingUI: false,
      progressiveLoad: false,
      // The library does not export its LoaderStatus enum; 0 is Downloading, then Processing (1) and Done (2).
      // An exception thrown here would abort the download, so this callback only records state.
      onProgress: (percent, _label, status) =>
        status === DOWNLOADING ? onStage("download", Number(percent) || 0) : onStage("prepare", 100),
    });
    if (this.disposed) return;
    this.viewer.start();
    this.info.count = this.viewer.splatMesh.getSplatCount();
    this.home = this.centred(this.home);
    await this.loadCracks(n);
    await this.loadLines(n);
    if (this.disposed) return;
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) this.flyIn();
    onStage("ready", 100);
  }

  /** <name>.cracks.bin: uint32 indices, in the viewer's order, of the Gaussians labelled as crack. */
  private async loadCracks(n: number) {
    const response = await fetch(splatUrl(n, "cracks.bin"));
    if (!response.ok || !this.viewer) return;
    const indices = new Uint32Array(await response.arrayBuffer());
    const count = this.viewer.splatMesh.getSplatCount();
    if (!indices.length || indices[indices.length - 1] >= count) {
      console.warn(`hole_${n}.cracks.bin does not fit this reconstruction (${count} Gaussians)`);
      return;
    }
    const isCrack = new Uint8Array(count);
    for (let k = 0; k < indices.length; k++) isCrack[indices[k]] = 1;
    this.indices = indices;
    this.isCrack = isCrack;
    this.base = this.viewer.splatMesh.getSplatDataTextures().baseData.colors.slice(0, count * 4);
    this.info.labelled = indices.length;
  }

  /** The crack lines and each crack Gaussian's line. They are served with the site, not with the reconstruction,
   *  and are left out (the highlight is then plain red) if they do not fit the labels that were loaded. */
  private async loadLines(n: number) {
    if (!CRACK_LINES || !this.indices) return;
    try {
      const [list, owners] = await Promise.all([fetch(`/cracks/hole_${n}.json`), fetch(`/cracks/hole_${n}.bin`)]);
      if (!list.ok || !owners.ok) return;
      const lines: CrackLine[] = (await list.json()).lines;
      const lineOf = new Uint16Array(await owners.arrayBuffer());
      if (lineOf.length !== this.indices.length || lineOf.some((id) => id !== NO_LINE && id >= lines.length)) {
        console.warn(`cracks/hole_${n} does not fit hole_${n}.cracks.bin`);
        return;
      }
      this.lines = lines;
      this.lineOf = lineOf;
    } catch {
      // the highlight stays plain
    }
  }

  get canHighlight() {
    return !!this.indices;
  }

  /** Whether the cracks are coloured by level and a line can be chosen. */
  get hasLines() {
    return !!this.lines;
  }

  /** Tint the crack Gaussians by `strength` (0 = off) in the viewer's own colour data: towards their line's level
   *  colour (white for the chosen line), or towards red where the lines are not known. With `dim`, darken every
   *  other Gaussian so that the cracks stand out. */
  setHighlight(strength: number, dim = false) {
    if (!this.viewer || !this.indices || !this.base || !this.isCrack) return;
    this.strength = strength;
    this.dim = dim;
    const { lines, lineOf, chosen } = this;
    const textures = this.viewer.splatMesh.getSplatDataTextures();
    const colors = textures.baseData.colors;
    const packed = textures.centerColors.data;
    const { indices, base, isCrack } = this;
    // As the library packs a colour (rgbaArrayToInteger): R | G << 8 | B << 16 | A << 24.
    const pack = (o: number) => colors[o] | (colors[o + 1] << 8) | (colors[o + 2] << 16) | (colors[o + 3] << 24);
    for (let k = 0; k < indices.length; k++) {
      const o = indices[k] * 4;
      const line = lines && lineOf ? lineOf[k] : -1;
      // a crack Gaussian on no line (a speck the measurement dropped) keeps its own colour
      const tint = line < 0 ? CRACK_RGB : line === NO_LINE ? null : line === chosen ? CHOSEN_RGB : LEVEL_RGB[lines![line].level];
      for (let c = 0; c < 3; c++) colors[o + c] = tint ? Math.round(base[o + c] * (1 - strength) + tint[c] * strength) : base[o + c];
      packed[o] = pack(o);
    }
    // The rest of the road is millions of Gaussians: it is rewritten only when the dimming is switched.
    if (dim !== this.dimmed) {
      this.dimmed = dim;
      const keep = dim ? DIMMED : 1;
      for (let i = 0; i < isCrack.length; i++) {
        if (isCrack[i]) continue;
        const o = i * 4;
        for (let c = 0; c < 3; c++) colors[o + c] = Math.round(base[o + c] * keep);
        packed[o] = pack(o);
      }
    }
    textures.centerColors.texture.needsUpdate = true;
  }

  /** The crack line under a point of the window, if one is within a few pixels of it: where the ray through the
   *  point meets the road plane (y = 0 in every reconstruction here), the nearest line's path is looked for. */
  pick(clientX: number, clientY: number): { id: number; line: CrackLine } | null {
    const v = this.viewer;
    if (!v || !this.lines) return null;
    const box = v.renderer.domElement.getBoundingClientRect();
    const camera = v.camera;
    camera.updateMatrixWorld();
    // a point on the ray, half way into the view volume, then on along the ray to the road plane
    const ahead = camera.position.clone().set(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2, 0.5);
    ahead.unproject(camera);
    const from = camera.position;
    const dy = ahead.y - from.y;
    if (Math.abs(dy) < 1e-9) return null;
    const along = -from.y / dy;
    if (along <= 0) return null; // the road is behind the camera
    const x = from.x + (ahead.x - from.x) * along, z = from.z + (ahead.z - from.z) * along;
    // 14 pixels on screen at that distance, but no less than 12 mm and no more than 8 cm on the road
    const away = Math.hypot(x - from.x, from.y, z - from.z);
    const pixel = (2 * away * Math.tan(camera.fov * (Math.PI / 360))) / box.height;
    const reach = Math.min(0.08, Math.max(0.012, 14 * pixel));
    let best = -1, nearest = reach * reach;
    this.lines.forEach((line, id) => {
      const p = line.points;
      for (let i = 0; i + 3 < p.length || (p.length === 2 && i === 0); i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2] ?? ax, bz = p[i + 3] ?? az;
        const ux = bx - ax, uz = bz - az, span = ux * ux + uz * uz;
        const t = span ? Math.min(1, Math.max(0, ((x - ax) * ux + (z - az) * uz) / span)) : 0;
        const d = (x - ax - ux * t) ** 2 + (z - az - uz * t) ** 2;
        if (d < nearest) { nearest = d; best = id; }
      }
    });
    return best < 0 ? null : { id: best, line: this.lines[best] };
  }

  /** Mark a line as the chosen one (-1 for none): it is drawn white while the highlight is on. */
  choose(id: number) {
    if (id === this.chosen) return;
    this.chosen = id;
    this.setHighlight(this.strength, this.dim);
  }

  /** Change the supersampling of the running viewer. The library read the pixel ratio once, in its constructor,
   *  and uses its own copies of it for the drawing buffer and for the splats' size on screen. */
  setSupersampling(ss: number) {
    const v = this.viewer;
    if (!v || !this.info.options.includes(ss)) return;
    const density = ss * this.ratio;
    v.devicePixelRatio = density;
    v.splatMesh.devicePixelRatio = density;
    v.renderer.setPixelRatio(density);
    this.info.ss = ss;
  }

  setAutoRotate(on: boolean) {
    const c = this.viewer?.controls;
    if (!c) return;
    c.autoRotate = on;
    c.autoRotateSpeed = 0.6;
  }

  /** Keyboard orbit: turn about the target by dAz degrees round the up axis (+Y in every reconstruction here),
   *  tilt by dEl degrees, and scale the distance by `zoom`. */
  nudge(dAz: number, dEl: number, zoom = 1) {
    const v = this.viewer;
    if (!v || !v.controls) return;
    cancelAnimationFrame(this.resetFrame);
    const p = v.camera.position;
    const t = v.controls.target;
    const x = p.x - t.x, y = p.y - t.y, z = p.z - t.z;
    const dist = Math.hypot(x, y, z);
    const r = Math.min(dist * 6, Math.max(dist / 6, dist * zoom));
    const theta = Math.atan2(x, z) + (dAz * Math.PI) / 180;
    const phi = Math.min(Math.PI * 0.49, Math.max(0.05, Math.acos(y / dist) - (dEl * Math.PI) / 180));
    p.set(
      t.x + r * Math.sin(phi) * Math.sin(theta),
      t.y + r * Math.cos(phi),
      t.z + r * Math.sin(phi) * Math.cos(theta),
    );
    v.controls.update();
  }

  /** Start a quarter-turn round, higher and farther out, and glide down to the opening pose. */
  flyIn(ms = 1800) {
    this.nudge(55, 22, 1.6);
    this.resetView(ms);
  }

  /**
   * The opening view: the whole section, in the middle of the screen's free part. Its camera file's target is the
   * reconstruction's origin, which is not always the middle of the road it holds, and its distance (about 2 m)
   * is too close for a large section. So the Gaussians' places are sampled, their spread across and up the screen
   * measured (leaving out the few strays at each end, SPREAD), the view aimed at the middle of that spread, and
   * stepped back, if need be, until the spread fits the free part of the screen: what the data sheet leaves (the
   * right on a computer, the bottom on a phone) less the viewer's own bars. The camera keeps its file's direction.
   */
  private centred(home: CameraFile | null): CameraFile | null {
    const v = this.viewer;
    if (!v || !home) return home;
    const count = v.splatMesh.getSplatCount();
    if (!count) return home;

    // the camera's direction from the file, and its right and up on the screen
    const off = home.position.map((p, i) => p - home.target[i]);
    const near = Math.hypot(...off);
    const forward = off.map((o) => -o / near);
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a: number[]) => {
      const l = Math.hypot(...a) || 1;
      return a.map((x) => x / l);
    };
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const right = unit(cross(forward, home.up));
    const up = unit(cross(right, forward));

    // the Gaussians' places, sampled, along the screen's right, up and depth
    const step = Math.max(1, Math.floor(count / 60000));
    const across: number[] = [], upward: number[] = [], deep: number[] = [];
    const at = v.camera.position.clone();
    for (let i = 0; i < count; i += step) {
      v.splatMesh.getSplatCenter(i, at);
      const p = [at.x, at.y, at.z];
      across.push(dot(p, right));
      upward.push(dot(p, up));
      deep.push(dot(p, forward));
    }
    const sorted = (a: number[]) => a.sort((p, q) => p - q);
    const share = (a: number[], s: number) => a[Math.min(a.length - 1, Math.floor(a.length * s))];
    sorted(across);
    sorted(upward);
    sorted(deep);
    const x0 = share(across, SPREAD[0]), x1 = share(across, SPREAD[1]);
    const y0 = share(upward, SPREAD[0]), y1 = share(upward, SPREAD[1]);
    const z = share(deep, 0.5);

    // the free part of the screen
    // (dx, dy: how far the free part's middle is left of and above the screen's middle, in pixels)
    let freeW = innerWidth, freeH = innerHeight - CHROME.top - CHROME.bottom, dx = 0, dy = (CHROME.bottom - CHROME.top) / 2;
    const sheet = document.getElementById("viewer-panel");
    if (sheet && sheet.dataset.open !== "false") {
      const r = sheet.getBoundingClientRect();
      if (r.left > innerWidth * 0.5) {
        freeW = r.left; // a sheet at the right
        dx = innerWidth / 2 - r.left / 2;
      } else if (r.top > innerHeight * 0.4) {
        freeH = r.top - CHROME.top; // a sheet at the bottom
        dy = innerHeight / 2 - (CHROME.top + r.top) / 2;
      }
    }

    // step back until the spread fits: at distance d, a pixel is 2 d tan(fov / 2) / screen height
    const tan = Math.tan((v.camera.fov * Math.PI) / 360);
    const fit = (ROOM * Math.max(((x1 - x0) * innerHeight) / freeW, ((y1 - y0) * innerHeight) / freeH)) / (2 * tan);
    const distance = Math.min(near * FARTHEST, Math.max(near, fit));
    const perPixel = (2 * distance * tan) / innerHeight;

    // aim at the spread's middle, moved so that it sits in the middle of the free part
    const mx = (x0 + x1) / 2 + dx * perPixel, my = (y0 + y1) / 2 - dy * perPixel;
    const target = [0, 1, 2].map((i) => right[i] * mx + up[i] * my + forward[i] * z) as CameraFile["target"];
    const position = target.map((t, i) => t - forward[i] * distance) as CameraFile["position"];
    return { ...home, target, position };
  }

  /** Ease the camera back to the opening pose over `ms`. */
  resetView(ms = 700) {
    const v = this.viewer;
    const home = this.home;
    if (!v || !v.controls || !home) return;
    cancelAnimationFrame(this.resetFrame);
    const p0 = [v.camera.position.x, v.camera.position.y, v.camera.position.z];
    const t0 = [v.controls.target.x, v.controls.target.y, v.controls.target.z];
    const start = performance.now();
    const ease = (x: number) => 1 - Math.pow(1 - x, 3);
    const step = (now: number) => {
      if (!this.viewer || !this.viewer.controls) return;
      const a = ease(Math.min(1, (now - start) / ms));
      const lerp = (from: number[], to: number[]) => from.map((f, i) => f + (to[i] - f) * a) as [number, number, number];
      this.viewer.camera.position.set(...lerp(p0, home.position));
      this.viewer.controls.target.set(...lerp(t0, home.target));
      this.viewer.camera.up.set(...home.up);
      this.viewer.controls.update();
      if (a < 1) this.resetFrame = requestAnimationFrame(step);
    };
    this.resetFrame = requestAnimationFrame(step);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.resetFrame);
    const v = this.viewer;
    this.viewer = null;
    // dispose() ends by removing its root from document.body, which throws for a root inside React's tree;
    // everything that matters is released before that line.
    v?.dispose().catch(() => {});
  }
}
