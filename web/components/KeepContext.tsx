"use client";

import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

/** How long a lost WebGL context is waited for before the canvas is made anew. */
export const RESTORE_MS = 1500;

/**
 * Inside a react-three-fiber Canvas: keeps its scene on screen when the browser takes its WebGL context back
 * (too many open at once across the page and its tabs, or a GPU reset), which otherwise leaves the canvas blank.
 *   - When the context is given back, three.js restores its state and uploads its geometry again on the next
 *     frame; this asks for that frame, which a canvas drawn on demand (the survey's road map) would not draw by
 *     itself.
 *   - When it is not given back within RESTORE_MS, `onLost` is called: the owner remounts its Canvas under a new
 *     key, and a fresh canvas asks the browser for a new context.
 */
export function KeepContext({ onLost }: { onLost: () => void }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const el = gl.domElement;
    let timer = 0;
    // three.js itself calls preventDefault on the loss, so that the browser may give the context back
    const lost = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(onLost, RESTORE_MS);
    };
    const restored = () => {
      window.clearTimeout(timer);
      invalidate();
    };
    el.addEventListener("webglcontextlost", lost);
    el.addEventListener("webglcontextrestored", restored);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("webglcontextlost", lost);
      el.removeEventListener("webglcontextrestored", restored);
    };
  }, [gl, invalidate, onLost]);
  return null;
}
