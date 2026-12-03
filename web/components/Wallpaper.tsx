"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { lowPower } from "@/lib/low-power";

/**
 * The wallpaper every page floats on, and the glass has to show and bend: a slowly drifting nebula of indigo and
 * violet, drawn by a worker (nebula.worker.ts) on a small canvas scaled up to the screen, under a fine grain and a
 * vignette. Until its first frame, and where it cannot run (no OffscreenCanvas), a still gradient of the same
 * colours stands in (--wallpaper, globals.css).
 *   - About PIXELS pixels whatever the screen, FPS frames a second: the nebula has no detail and no speed that
 *     would need more, and every frame makes the glass over it filter its backdrop again.
 *   - It stops while the tab is hidden and on the viewer, whose 3D scene covers the whole screen; it is drawn
 *     once, not animated, for a visitor who prefers reduced motion and where the browser draws without hardware
 *     acceleration (lib/low-power.ts).
 */

const PIXELS = 9000;
const FPS = 10;

const sizeOf = () => {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const width = Math.max(16, Math.round(Math.sqrt(PIXELS * aspect)));
  return { width, height: Math.max(16, Math.round(width / aspect)), aspect };
};

export function Wallpaper() {
  const holder = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | null>(null);
  const covered = usePathname().startsWith("/viewer");
  const coveredNow = useRef(covered);

  useEffect(() => {
    const place = holder.current;
    if (!place || typeof OffscreenCanvas === "undefined") return;
    // a canvas of its own each time: one handed to a worker cannot be handed again
    const canvas = document.createElement("canvas");
    if (!("transferControlToOffscreen" in canvas)) return;
    canvas.setAttribute("aria-hidden", "true");
    place.appendChild(canvas);
    const offscreen = canvas.transferControlToOffscreen();
    const nebula = new Worker(new URL("./nebula.worker.ts", import.meta.url));
    worker.current = nebula;
    nebula.onmessage = (e) => {
      if (e.data === "drawn") canvas.dataset.drawn = "true";
    };
    nebula.postMessage(
      {
        canvas: offscreen,
        ...sizeOf(),
        fps: FPS,
        // drawn once, not moving: for reduced motion, and where every frame would be drawn by the CPU
        still: window.matchMedia("(prefers-reduced-motion: reduce)").matches || lowPower(),
      },
      [offscreen],
    );
    nebula.postMessage({ covered: coveredNow.current, paused: document.hidden });

    let settle = 0;
    const resized = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => nebula.postMessage({ size: sizeOf() }), 200);
    };
    const shown = () => nebula.postMessage({ paused: document.hidden });
    window.addEventListener("resize", resized);
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener("resize", resized);
      document.removeEventListener("visibilitychange", shown);
      nebula.terminate();
      worker.current = null;
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    coveredNow.current = covered;
    worker.current?.postMessage({ covered });
  }, [covered]);

  return <div ref={holder} className="wallpaper" aria-hidden />;
}
