"use client";

import { useEffect } from "react";
import { lowPower } from "@/lib/low-power";
import { RESTORE_MS } from "./KeepContext";
import { FRAG_BLUR, FRAG_COMP, FRAG_DOWN, FRAG_RIM, FRAG_SCENE, VERT } from "@/lib/liquid-metal-shaders";

/**
 * Liquid metal on every button and card (the owner's choice, from a reference button they gave): a chromatic
 * highlight travels round each outline; while the pointer is on one, molten prismatic metal fills it, dragged by
 * a well that trails the cursor, and blooms outward; a press throws a ripple. Shaders: lib/liquid-metal-shaders.ts.
 *   - One WebGL2 context, off screen, draws every shape in turn, and each shape's picture is copied into a plain
 *     2D canvas inside it (behind its content, z-index -1 in its own stacking context, and as large as the
 *     shape and its bloom). A context per shape would pass the browser's limit of about 16 and blank the oldest.
 *   - Buttons are the action capsules (ui.primary, ui.secondary, the header's way to the demo); cards are the
 *     glass panels that stand on the page (.surface, .lg.lift, .lg-thick.lift). A card shows less metal, over
 *     its whole inside a scrim keeps its text legible, and its bloom is shorter.
 *   - Only shapes on screen are drawn: IDLE_FPS frames a second while nothing is touched (the rim's highlights
 *     move slowly, and every frame costs CPU and GPU time on every page left open), every frame while a shape is lit, pressed or rippling. The metal's passes are skipped for a
 *     shape the pointer is not on.
 *   - Not started where the browser draws without hardware acceleration (lib/low-power.ts); under reduced motion
 *     the highlights stand still and only answer the pointer.
 */

const IDLE_FPS = 20;
const GLOW_TEX = 129;

// the metal field (the reference's tuning), uP[0..20]
const P = [0.5, 0.55, 2.4, 2.2, 0.32, 0.12, 1.6, 0.05, 0.18, 0.04, 0.46, 0.3, 1.5, 0, 9, 1, 1.9, 0.32, -0.26, 0.1, 0.44];
// the rim, uE[0..7]: base, hot, chroma across, chroma along, speed, top bias, press lift, ripple lift
const E = [0.2, 0.82, 0.42, 0.03, 0.07, 0.35, 0.85, 1.6];
// the ripple and the cursor's well
const R = {
  speed: 1.85, width: 0.2, decay: 1.35, amp: 1.35, facet: 0.18, lobes: 6, sharp: 1.15, emit: 0.45,
  ptrRad: 0.55, ptrAmp: 0.32, ptrFast: 0.4, ptrRim: 0.8, ptrLag: 0.0016, ptrVref: 4.5,
};
// how each kind is put together: bloom gain and reach, bloom let back inside, shadow's bite out of the bloom,
// softening of the metal, contrast after it, how much metal, how far the scrim dims it, the unit's cap (CSS px)
const KIND = {
  button: { glow: 1.95, glowR: 1.3, glowIn: 0.2, occl: 0.62, soften: 0.24, punch: 1.5, metal: 1, dim: 0.28, unit: 64, dpr: 2 },
  card: { glow: 1.15, glowR: 0.75, glowIn: 0.18, occl: 0.3, soften: 0.24, punch: 1.5, metal: 0.55, dim: 0.16, unit: 110, dpr: 1 },
} as const;
type Kind = keyof typeof KIND;

// The action buttons, found by their class names (ui.module.css .primary and .secondary, and the command bar's
// .atd-modern__cta: names nothing else uses), not by importing those style sheets here: imported by
// this component of the root layout, they would be loaded ahead of the pages' own, and change which of two rules
// of equal weight wins (it once put the viewer's sheet at the screen's left, unscrollable).
// Any other element asks for it with data-lit="button" or "card" (the map's signs and briefs, the viewer's controls).
const BUTTONS = '[class*="primary"], [class*="secondary"], [class*="cta"], [data-lit="button"]';
const BUTTON_NAME = /(^|_)(primary|secondary|cta)$/;
const isButton = (el: Element) =>
  el.getAttribute("data-lit") === "button" || [...el.classList].some((name) => BUTTON_NAME.test(name));
const CARDS = '.surface, .lg.lift, .lg-thick.lift, [data-lit="card"]';

interface Ripple {
  x: number;
  y: number;
  t: number;
  on: boolean;
}
interface Shape {
  el: HTMLElement;
  kind: Kind;
  canvas: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  visible: boolean;
  over: boolean;
  pressed: boolean;
  focus: boolean;
  hover: number;
  press: number;
  rip: Ripple[];
  ripNext: number;
  ptr: { x: number; y: number };
  ptrS: { x: number; y: number };
  ptrAmt: number;
  ptrSpeed: number;
  box: { w: number; h: number; unit: number; pad: number; radius: number; squircle: boolean; side: number; dpr: number } | null;
  stale: boolean; // its size or look changed: measure and draw it
  off: boolean; // its style says --metal: off (a card that is not drawn as one in this layout)
  forget: () => void;
}

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

function makeEngine(onLost: () => void) {
  const glCanvas = document.createElement("canvas");
  // the browser may take the context back (too many open, a GPU reset): the metal is then started again
  glCanvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    onLost();
  });
  const gl = glCanvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  };
  const program = (fs: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "position");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "program");
    const u: Record<string, WebGLUniformLocation | null> = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i)!;
      u[info.name.replace("[0]", "")] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  };
  const scene = program(FRAG_SCENE), rim = program(FRAG_RIM), down = program(FRAG_DOWN);
  const blur = program(FRAG_BLUR), comp = program(FRAG_COMP);

  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const half = !!gl.getExtension("EXT_color_buffer_half_float");
  const target = (): Target => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w: 0, h: 0 };
  };
  const size = (t: Target, w: number, h: number) => {
    t.w = w;
    t.h = h;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  };
  // shared by every shape, as large as the largest stage so far: core and rim at full size, the softening
  // pair and the bloom pair at half (a shape's bloom uses 1/DOWN of the full size, DOWN at least 2)
  const T = { core: target(), rim: target(), s1: target(), s2: target(), a: target(), b: target() };
  let TW = 0, TH = 0;
  const ensure = (w: number, h: number) => {
    if (w <= TW && h <= TH) return;
    TW = Math.max(TW, w);
    TH = Math.max(TH, h);
    glCanvas.width = TW;
    glCanvas.height = TH;
    for (const t of [T.core, T.rim]) size(t, TW, TH);
    for (const t of [T.s1, T.s2, T.a, T.b]) size(t, Math.ceil(TW / 2), Math.ceil(TH / 2));
  };
  const into = (t: Target | null, w: number, h: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const clear = (t: Target) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
  const ripArr = new Float32Array(12);
  const shared = (u: Record<string, WebGLUniformLocation | null>, s: Shape, clock: number, c: Record<string, number>) => {
    gl.uniform2f(u.uC, c.W / 2, c.H / 2);
    gl.uniform2f(u.uHalf, c.BW / 2, c.BH / 2);
    gl.uniform1f(u.uRad, c.rad);
    gl.uniform1f(u.uSq, c.sq);
    gl.uniform1f(u.uS, c.S);
    gl.uniform1f(u.uT, clock);
    gl.uniform1f(u.uHover, s.hover);
    gl.uniform1f(u.uPress, s.press);
    gl.uniform4fv(u.uRip, ripArr);
    gl.uniform4f(u.uRipK, R.speed, R.width, R.decay, R.amp);
    gl.uniform4f(u.uRipK2, R.facet, R.lobes, R.sharp, R.emit);
    gl.uniform4f(u.uPtr, s.ptrS.x, s.ptrS.y, s.ptrAmt, s.ptrSpeed);
    gl.uniform4f(u.uPtrK, R.ptrRad, R.ptrAmp, R.ptrFast, R.ptrRim);
    gl.uniform1f(u.uSide, c.side);
  };

  /** Draw one shape's picture and copy it into its canvas. */
  const draw = (s: Shape, clock: number) => {
    const box = s.box!;
    const k = KIND[s.kind];
    const W = s.canvas.width, H = s.canvas.height;
    const c = {
      W,
      H,
      BW: box.w * box.dpr,
      BH: box.h * box.dpr,
      S: box.unit * box.dpr,
      rad: Math.min(box.radius, box.w / 2, box.h / 2) * box.dpr,
      sq: box.squircle ? 1 : 0,
      side: box.side,
    };
    ensure(W, H);
    s.rip.forEach((r, i) => ripArr.set([r.x, r.y, r.t, r.on ? 1 : 0], i * 4));
    // the bloom at half the size or less: it is a blur, and its pair of textures then holds a quarter of the memory
    const DOWN = Math.max(2, Math.min(4, Math.round(c.S / GLOW_TEX)));
    const S1W = T.s1.w, S1H = T.s1.h;
    const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2), dw = Math.ceil(W / DOWN), dh = Math.ceil(H / DOWN);
    for (const t of Object.values(T)) clear(t);

    // 1. the metal, only while lit; 2. the rim
    const lit = s.hover > 0.0015;
    if (lit) {
      gl.useProgram(scene.p);
      shared(scene.u, s, clock, c);
      gl.uniform1fv(scene.u.uP, P);
      gl.uniform1f(scene.u.uMetal, k.metal);
      into(T.core, W, H);
    }
    gl.useProgram(rim.p);
    shared(rim.u, s, clock, c);
    gl.uniform1f(rim.u.uBw, Math.max(1.5 * box.dpr * 0.75, 3.2 * (c.BH / 516)));
    gl.uniform1fv(rim.u.uE, E);
    into(T.rim, W, H);

    // 3. soften the metal: halve it, then a separable gaussian in passes whose radii add in quadrature
    gl.activeTexture(gl.TEXTURE0);
    if (lit) {
      gl.useProgram(down.p);
      gl.bindTexture(gl.TEXTURE_2D, T.core.tex);
      gl.uniform1i(down.u.uTex, 0);
      gl.uniform1f(down.u.uAdd, 0);
      gl.uniform2f(down.u.uMap, 2 / TW, 2 / TH);
      into(T.s1, hw, hh);
      gl.useProgram(blur.p);
      gl.uniform1i(blur.u.uTex, 0);
      gl.uniform2f(blur.u.uTexel, 1 / S1W, 1 / S1H);
      const sigma = k.soften * (c.S * 0.5) * 0.95;
      const iters = Math.min(4, Math.max(1, Math.ceil(sigma / 3)));
      gl.uniform1f(blur.u.uR, sigma / Math.sqrt(iters) / 1.95);
      for (let i = 0; i < iters; i++) {
        gl.bindTexture(gl.TEXTURE_2D, T.s1.tex);
        gl.uniform2f(blur.u.uDir, 1, 0);
        into(T.s2, hw, hh);
        gl.bindTexture(gl.TEXTURE_2D, T.s2.tex);
        gl.uniform2f(blur.u.uDir, 0, 1);
        into(T.s1, hw, hh);
      }
    }

    // 4. the bloom, fed by the softened metal and the crisp rim
    gl.useProgram(down.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, T.s1.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, T.rim.tex);
    gl.uniform1i(down.u.uTex, 0);
    gl.uniform1i(down.u.uTex2, 1);
    gl.uniform1f(down.u.uAdd, 1);
    gl.uniform2f(down.u.uMap, DOWN / 2 / S1W, DOWN / 2 / S1H);
    gl.uniform2f(down.u.uMap2, DOWN / TW, DOWN / TH);
    into(T.a, dw, dh);
    gl.useProgram(blur.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(blur.u.uTex, 0);
    gl.uniform2f(blur.u.uTexel, 1 / T.a.w, 1 / T.a.h);
    const rs = (k.glowR * (c.S / DOWN)) / GLOW_TEX;
    for (const r of [1.0, 2.3, 5.2, 9.0]) {
      gl.uniform1f(blur.u.uR, r * rs);
      gl.bindTexture(gl.TEXTURE_2D, T.a.tex);
      gl.uniform2f(blur.u.uDir, 1, 0);
      into(T.b, dw, dh);
      gl.bindTexture(gl.TEXTURE_2D, T.b.tex);
      gl.uniform2f(blur.u.uDir, 0, 1);
      into(T.a, dw, dh);
    }

    // 5. put it together, into the bottom left of the context's own canvas
    gl.useProgram(comp.p);
    shared(comp.u, s, clock, c);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, T.s1.tex);
    gl.uniform1i(comp.u.uSoft, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, T.rim.tex);
    gl.uniform1i(comp.u.uRim, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, T.a.tex);
    gl.uniform1i(comp.u.uGlow, 2);
    gl.uniform2f(comp.u.uKSoft, 0.5 / S1W, 0.5 / S1H);
    gl.uniform2f(comp.u.uKRim, 1 / TW, 1 / TH);
    gl.uniform2f(comp.u.uKGlow, 1 / (DOWN * T.a.w), 1 / (DOWN * T.a.h));
    gl.uniform1f(comp.u.uGlowGain, k.glow);
    gl.uniform1f(comp.u.uGlowIn, k.glowIn);
    gl.uniform1f(comp.u.uOccl, k.occl);
    gl.uniform1f(comp.u.uDim, k.dim);
    gl.uniform1f(comp.u.uPunch, k.punch);
    gl.uniform1f(comp.u.uCard, s.kind === "card" ? 1 : 0);
    into(null, W, H);

    // the drawing buffer is still there within this task: copy its bottom-left W x H (GL's origin) out
    s.g.clearRect(0, 0, W, H);
    s.g.drawImage(glCanvas, 0, TH - H, W, H, 0, 0, W, H);
  };

  return { draw, lose: () => gl.getExtension("WEBGL_lose_context")?.loseContext() };
}

/** Set the metal going: returns how to stop it, or null where it cannot run. */
function start(onLost: () => void): (() => void) | null {
  let engine: ReturnType<typeof makeEngine>;
  try {
    engine = makeEngine(onLost);
  } catch {
    return null; // a shader the driver will not take: no metal
  }
  if (!engine) return null;
  const draw = engine.draw;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const shapes = new Map<HTMLElement, Shape>();
  let clock = 0, last = performance.now(), lastDraw = 0, raf = 0;

  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const s = shapes.get(e.target as HTMLElement);
        if (!s) continue;
        s.visible = e.isIntersecting;
        s.stale = true;
      }
      kick();
    },
    { rootMargin: "120px" },
  );
  const resized = new ResizeObserver((entries) => {
    for (const e of entries) {
      const s = shapes.get(e.target as HTMLElement);
      if (s) s.stale = true;
    }
    kick();
  });

  // the pointer's place in the shape's units, from its middle, +y down
  const local = (s: Shape, x: number, y: number) => {
    const r = s.el.getBoundingClientRect();
    const unit = s.box?.unit ?? Math.min(r.height, KIND[s.kind].unit);
    return { x: (x - (r.left + r.width / 2)) / unit, y: (y - (r.top + r.height / 2)) / unit };
  };
  const ripple = (s: Shape, x: number, y: number) => {
    const r = s.rip[s.ripNext];
    s.ripNext = (s.ripNext + 1) % s.rip.length;
    Object.assign(r, { x, y, t: clock, on: true });
  };

  const add = (el: HTMLElement, kind: Kind) => {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { position: "absolute", pointerEvents: "none", zIndex: "-1", maxWidth: "none" });
    const g = canvas.getContext("2d");
    if (!g) return;
    const style = getComputedStyle(el);
    if (style.position === "static") el.style.position = "relative";
    if (style.isolation !== "isolate") el.style.isolation = "isolate"; // so that z-index -1 stays inside it
    el.prepend(canvas);
    el.dataset.metal = kind; // its own outline is now the metal's: the glass rim steps aside (globals.css)
    const s: Shape = {
      el, kind, canvas, g,
      visible: false, over: false, pressed: false, focus: false, hover: 0, press: 0,
      rip: [0, 1, 2].map(() => ({ x: 0, y: 0, t: -99, on: false })), ripNext: 0,
      ptr: { x: 0, y: 0 }, ptrS: { x: 0, y: 0 }, ptrAmt: 0, ptrSpeed: 0,
      box: null, stale: true, off: false, forget: () => {},
    };
    const enter = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      s.ptr = local(s, e.clientX, e.clientY);
      s.ptrS = { ...s.ptr };
      s.ptrSpeed = 0;
      s.over = true;
      kick();
    };
    const leave = (e: PointerEvent) => {
      if (e.pointerType === "mouse") s.over = false;
      kick();
    };
    const press = (e: PointerEvent) => {
      s.ptr = local(s, e.clientX, e.clientY);
      s.pressed = true;
      ripple(s, s.ptr.x, s.ptr.y);
      kick();
    };
    const focus = () => {
      s.focus = el.matches(":focus-visible");
      kick();
    };
    const blur = () => {
      s.focus = false;
      kick();
    };
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
      ripple(s, 0, 0);
      s.pressed = true;
      kick();
    };
    const keyUp = () => {
      s.pressed = false;
      kick();
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", press);
    el.addEventListener("focus", focus);
    el.addEventListener("blur", blur);
    el.addEventListener("keydown", key);
    el.addEventListener("keyup", keyUp);
    s.forget = () => {
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("focus", focus);
      el.removeEventListener("blur", blur);
      el.removeEventListener("keydown", key);
      el.removeEventListener("keyup", keyUp);
      seen.unobserve(el);
      resized.unobserve(el);
      canvas.remove();
      delete el.dataset.metal;
    };
    shapes.set(el, s);
    seen.observe(el);
    resized.observe(el);
  };

  // A shape's canvas goes inside it, so only once React has hydrated it: a node added to server-rendered markup
  // that has not been hydrated yet (a part of the page streamed in later) breaks its hydration. React marks a
  // node it has taken over with its own key; until every match has it, the page is looked at again shortly.
  const hydrated = (el: Element) => Object.keys(el).some((key) => key.startsWith("__reactFiber$"));
  let again = 0;
  const scan = () => {
    for (const [el, s] of shapes) {
      if (!el.isConnected) {
        s.forget();
        shapes.delete(el);
      }
    }
    let waiting = false;
    for (const [selector, kind] of [[BUTTONS, "button"], [CARDS, "card"]] as const) {
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        if (shapes.has(el) || (kind === "button" && !isButton(el))) continue;
        if (hydrated(el)) add(el, kind);
        else waiting = true;
      }
    }
    window.clearTimeout(again);
    if (waiting) again = window.setTimeout(scan, 300);
  };

  // measure a shape and size its canvas: as large as the shape and its bloom's reach
  const measure = (s: Shape) => {
    const k = KIND[s.kind];
    const w = s.el.offsetWidth, h = s.el.offsetHeight;
    if (!w || !h) return false;
    const unit = Math.min(h, k.unit);
    const pad = Math.ceil(1.34 * unit * k.glowR);
    const dpr = Math.min(window.devicePixelRatio || 1, k.dpr);
    const style = getComputedStyle(s.el);
    const radius = parseFloat(style.borderTopLeftRadius) || 0;
    // a shape that is not drawn as a card in this layout says so in its style (--metal: off): no metal round it
    s.off = style.getPropertyValue("--metal").trim() === "off";
    s.canvas.style.display = s.off ? "none" : "";
    // the page's corners: squircles where the browser draws corner-shape (globals.css), else circular
    const squircle = /squircle|superellipse\(2\)/.test(style.getPropertyValue("corner-top-left-shape"));
    // a tall shape takes its light from one side, down its whole length, instead of from above (--metal-light: left
    // for the docks' rails, right for the viewer's sheet at the screen's right)
    const light = style.getPropertyValue("--metal-light").trim();
    const side = light === "left" ? 1 : light === "right" ? -1 : 0;
    s.box = { w, h, unit, pad, radius, squircle, side, dpr };
    const W = Math.round((w + 2 * pad) * dpr), H = Math.round((h + 2 * pad) * dpr);
    if (s.canvas.width !== W || s.canvas.height !== H) {
      s.canvas.width = W;
      s.canvas.height = H;
    }
    Object.assign(s.canvas.style, {
      left: `${-pad}px`,
      top: `${-pad}px`,
      width: `${w + 2 * pad}px`,
      height: `${h + 2 * pad}px`,
    });
    return true;
  };

  const onMove = (e: PointerEvent) => {
    for (const s of shapes.values()) if (s.over || s.pressed) s.ptr = local(s, e.clientX, e.clientY);
  };
  const onUp = () => {
    for (const s of shapes.values()) s.pressed = false;
    kick();
  };

  function frame(now: number) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    if (!calm.matches) clock += dt;
    let busy = false;
    for (const s of shapes.values()) {
      if (!s.visible) continue;
      const lit = s.over || s.pressed || s.focus ? 1 : 0;
      const kh = lit > s.hover ? 1 - Math.pow(0.0012, dt) : 1 - Math.pow(0.00012, dt);
      s.hover += (lit - s.hover) * kh;
      if (Math.abs(lit - s.hover) < 0.0008) s.hover = lit;
      const pt = s.pressed ? 1 : 0;
      const kp = pt > s.press ? 1 - Math.pow(1e-9, dt) : 1 - Math.pow(0.004, dt);
      s.press += (pt - s.press) * kp;
      if (Math.abs(pt - s.press) < 0.002) s.press = pt;
      for (const r of s.rip) if (r.on && clock - r.t > 4) r.on = false;
      const lag = 1 - Math.pow(R.ptrLag, dt);
      const dx = (s.ptr.x - s.ptrS.x) * lag, dy = (s.ptr.y - s.ptrS.y) * lag;
      s.ptrS.x += dx;
      s.ptrS.y += dy;
      const inst = Math.min(Math.hypot(dx, dy) / Math.max(dt, 1e-3) / R.ptrVref, 1);
      s.ptrSpeed += (inst - s.ptrSpeed) * (1 - Math.pow(inst > s.ptrSpeed ? 0.001 : 0.02, dt));
      const want = s.over || s.pressed ? 1 : 0;
      s.ptrAmt += (want - s.ptrAmt) * (1 - Math.pow(0.004, dt));
      if (Math.abs(want - s.ptrAmt) < 0.002) s.ptrAmt = want;
      const moving = s.hover !== lit || s.press !== pt || s.rip.some((r) => r.on) || s.ptrAmt > 0.002;
      if (moving) {
        s.stale = true;
        busy = true;
      }
    }
    const due = busy || now - lastDraw >= 1000 / IDLE_FPS - 4;
    if (due) {
      const still = calm.matches && !busy;
      // not one hidden by its own style (a sign's brief until the pointer is on its board)
      const shown = (s: Shape) => s.el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true;
      const drawing = [...shapes.values()].filter((s) => s.visible && (!still || s.stale) && shown(s));
      if (drawing.length) lastDraw = now;
      for (const s of drawing) if (s.stale || !s.box) s.stale = !measure(s); // read all sizes first
      for (const s of drawing) if (s.box && !s.off) draw(s, clock);
    }
    const anyVisible = [...shapes.values()].some((s) => s.visible);
    if (anyVisible && (!calm.matches || busy)) kick();
  }

  let pending = 0;
  const changed = new MutationObserver(() => {
    if (!pending) pending = requestAnimationFrame(() => ((pending = 0), scan()));
  });
  scan();
  changed.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  kick();

  return () => {
    cancelAnimationFrame(raf);
    cancelAnimationFrame(pending);
    window.clearTimeout(again);
    changed.disconnect();
    seen.disconnect();
    resized.disconnect();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    for (const s of shapes.values()) s.forget();
    engine.lose();
  };
}

export function LiquidMetal() {
  useEffect(() => {
    if (lowPower() || typeof WebGL2RenderingContext === "undefined") return;
    // compiling the shaders takes a moment: done when the browser is idle, not while the page opens
    let stop: (() => void) | null = null;
    let cancelled = false;
    const begin = () => {
      if (cancelled) return;
      // should the context be lost, stop and start afresh a moment later
      stop = start(() => {
        stop?.();
        stop = null;
        window.setTimeout(begin, RESTORE_MS);
      });
    };
    const idle = (window as Partial<Window>).requestIdleCallback;
    const handle = idle ? idle.call(window, begin, { timeout: 2000 }) : window.setTimeout(begin, 300);
    return () => {
      cancelled = true;
      if (idle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
      stop?.();
    };
  }, []);
  return null;
}
