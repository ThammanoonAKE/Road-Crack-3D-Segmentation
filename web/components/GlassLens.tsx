"use client";

import { useEffect } from "react";
import { lowPower } from "@/lib/low-power";

/**
 * The Liquid Glass lens, in Chromium: every glass shape (.lg, .lg-clear, .lg-thick, .surface) gets an SVG filter
 * of its own size, which its backdrop-filter puts before its blur (--lg-lens, globals.css). Near the shape's edge,
 * within a rim of fixed width, the filter samples the backdrop from further in, more so the nearer the edge: what
 * lies under the rim is magnified and bent round the corner, as at the edge of a thick lens. The middle is left
 * as it is.
 *   - The rim is a fixed number of pixels (a share of the shape's smaller side, between RIM.least and RIM.most),
 *     so a wide panel and a small button bend alike; a map made for the whole box (lib/glass-map.ts, the shared
 *     filter) would stretch the rim with the box.
 *   - Maps are made at half size and cached by size and corner radius; a shape that changes size gets its new
 *     filter once it has stopped changing (SETTLE ms). They are made when the browser is idle, only the rim's
 *     pixels are worked out (the rest is "no shift"), and the PNG is encoded off the main thread (toBlob), so
 *     that making them does not hold up the page as it opens.
 *   - Other browsers keep the plain blur: <html> is given the class `lens` only where the filter is drawn.
 */

const GLASS = ".lg, .lg-clear, .lg-thick, .surface";
const RIM = { share: 0.3, least: 6, most: 22 }; // the rim's width: a share of the smaller side, in pixels
const BEND = 0.8; // how far in, at the very edge, the backdrop is sampled from: a share of the rim's width
const SCALE = 0.5; // the map's size against the shape's
const SETTLE = 160;
const SVG = "http://www.w3.org/2000/svg";

/** Whether this browser draws SVG filters in backdrop-filter: Chromium does; Safari and Firefox do not. */
function drawsLens() {
  const brands = (navigator as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands;
  return !!brands?.some((b) => b.brand === "Chromium");
}

/** The displacement map of a rounded rectangle w by h with corner radius r, as a PNG's object URL: R and G are
 *  the x and y of the shift (128 is none), toward the middle near the edge. */
function lensMap(w: number, h: number, r: number, rim: number): Promise<string | null> {
  const cw = Math.max(2, Math.round(w * SCALE));
  const ch = Math.max(2, Math.round(h * SCALE));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const g = canvas.getContext("2d");
  if (!g) return Promise.resolve(null);
  const image = g.createImageData(cw, ch);
  const px = image.data;
  new Uint32Array(px.buffer).fill(0xff808080); // no shift: R = G = B = 128, opaque
  const hw = w / 2, hh = h / 2;
  const shade = (i: number, j: number) => {
    const x = (i + 0.5) / SCALE - hw, y = (j + 0.5) / SCALE - hh;
    // the signed distance to the rounded rectangle's edge (inside), and the outward normal there
    const qx = Math.abs(x) - (hw - r), qy = Math.abs(y) - (hh - r);
    let inside: number, nx: number, ny: number;
    if (qx > 0 && qy > 0) {
      const corner = Math.hypot(qx, qy);
      inside = r - corner;
      nx = (qx / (corner || 1)) * Math.sign(x);
      ny = (qy / (corner || 1)) * Math.sign(y);
    } else if (qx > qy) {
      inside = r - qx;
      nx = Math.sign(x);
      ny = 0;
    } else {
      inside = r - qy;
      nx = 0;
      ny = Math.sign(y);
    }
    const t = Math.min(1, Math.max(0, 1 - inside / rim)); // 0 inward of the rim, 1 at the edge
    if (t === 0) return;
    const bend = t * t;
    const k = (j * cw + i) * 4;
    px[k] = Math.round(128 - nx * bend * 127);
    px[k + 1] = Math.round(128 - ny * bend * 127);
  };
  // only the band along the edge can shift: as wide as the rim, and the corners' radius
  const band = Math.ceil((rim + r) * SCALE) + 1;
  for (let j = 0; j < ch; j++) {
    if (j < band || j >= ch - band) {
      for (let i = 0; i < cw; i++) shade(i, j);
    } else {
      for (let i = 0; i < Math.min(band, cw); i++) shade(i, j);
      for (let i = Math.max(band, cw - band); i < cw; i++) shade(i, j);
    }
  }
  g.putImageData(image, 0, 0);
  return new Promise((done) => canvas.toBlob((blob) => done(blob ? URL.createObjectURL(blob) : null), "image/png"));
}

/** Run when the browser is idle (or soon, where it cannot tell). */
function whenIdle(run: () => void) {
  const idle = (window as Partial<Window>).requestIdleCallback; // not in Safari
  if (idle) idle.call(window, run, { timeout: 1500 });
  else window.setTimeout(run, 50);
}

export function GlassLens() {
  useEffect(() => {
    const root = document.documentElement;
    if (lowPower()) {
      root.classList.add("low-power"); // tinted glass without filters (globals.css)
      return () => root.classList.remove("low-power");
    }
    if (!drawsLens()) return;
    const defs = document.createElementNS(SVG, "svg");
    defs.setAttribute("width", "0");
    defs.setAttribute("height", "0");
    defs.setAttribute("aria-hidden", "true");
    defs.style.position = "absolute";
    document.body.appendChild(defs);
    const made = new Map<string, Promise<string | null>>(); // the filters made or being made, by id
    const urls: string[] = [];
    const keyOf = new WeakMap<Element, string>(); // the filter each shape has, or is to have
    const waiting = new Map<HTMLElement, number>();
    let live = true;

    const filterFor = (w: number, h: number, r: number) => {
      const id = `lg-lens-${w}x${h}r${r}`;
      const known = made.get(id);
      if (known) return known;
      const rim = Math.min(RIM.most, Math.max(RIM.least, Math.min(w, h) * RIM.share));
      const making = lensMap(w, h, Math.min(r, w / 2, h / 2), rim).then((map) => (map && live ? place(id, w, h, rim, map) : null));
      made.set(id, making);
      return making;
    };

    const place = (id: string, w: number, h: number, rim: number, map: string) => {
      urls.push(map);
      const filter = document.createElementNS(SVG, "filter");
      for (const [name, value] of Object.entries({
        id,
        x: "0",
        y: "0",
        width: String(w),
        height: String(h),
        filterUnits: "userSpaceOnUse",
        primitiveUnits: "userSpaceOnUse",
        "color-interpolation-filters": "sRGB",
      })) {
        filter.setAttribute(name, value);
      }
      const image = document.createElementNS(SVG, "feImage");
      for (const [name, value] of Object.entries({
        href: map,
        x: "0",
        y: "0",
        width: String(w),
        height: String(h),
        preserveAspectRatio: "none",
        result: "map",
      })) {
        image.setAttribute(name, value);
      }
      const shift = document.createElementNS(SVG, "feDisplacementMap");
      for (const [name, value] of Object.entries({
        in: "SourceGraphic",
        in2: "map",
        scale: (2 * BEND * rim).toFixed(1),
        xChannelSelector: "R",
        yChannelSelector: "G",
      })) {
        shift.setAttribute(name, value);
      }
      filter.append(image, shift);
      defs.appendChild(filter);
      return id;
    };

    const fit = (el: HTMLElement) => {
      waiting.delete(el);
      if (!el.isConnected) return;
      // not on markup React has not hydrated yet (a part of the page streamed in later): try again shortly
      if (!Object.keys(el).some((key) => key.startsWith("__reactFiber$"))) {
        waiting.set(el, window.setTimeout(() => fit(el), 300));
        return;
      }
      const w = Math.round(el.offsetWidth / 2) * 2, h = Math.round(el.offsetHeight / 2) * 2;
      if (w < 8 || h < 8) return;
      const r = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
      const key = `${w}x${h}r${r}`;
      if (keyOf.get(el) === key) return;
      keyOf.set(el, key);
      filterFor(w, h, r).then((id) => {
        // set only if the shape has not changed size again in the meantime
        if (id && live && keyOf.get(el) === key) el.style.setProperty("--lg-lens", `url(#${id})`);
      });
    };

    const resized = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const el = target as HTMLElement;
        window.clearTimeout(waiting.get(el));
        // the first fit is when the browser is next idle; later ones wait until the size has settled
        waiting.set(el, window.setTimeout(() => whenIdle(() => fit(el)), keyOf.has(el) ? SETTLE : 0));
      }
    });
    const seen = new WeakSet<Element>();
    const scan = () => {
      for (const el of document.querySelectorAll<HTMLElement>(GLASS)) {
        if (seen.has(el)) continue;
        seen.add(el);
        resized.observe(el);
      }
    };
    let pending = 0;
    const changed = new MutationObserver(() => {
      if (!pending) pending = requestAnimationFrame(() => ((pending = 0), scan()));
    });
    scan();
    changed.observe(document.body, { childList: true, subtree: true });
    root.classList.add("lens");

    return () => {
      live = false;
      root.classList.remove("lens");
      changed.disconnect();
      resized.disconnect();
      cancelAnimationFrame(pending);
      for (const timer of waiting.values()) window.clearTimeout(timer);
      defs.remove();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);
  return null;
}
