"use client";

import { useEffect, useRef } from "react";

/**
 * A figure that counts up to its value when the page opens. The page is served with the value itself, so it is
 * right without JavaScript; under reduced motion it does not count.
 */
export function CountUp({ value, digits = 0 }: { value: number; digits?: number }) {
  const figure = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = figure.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const through = Math.min(1, (now - began) / 1100);
      el.textContent = (value * (1 - (1 - through) ** 3)).toFixed(digits); // fast at first, settling on the value
      if (through < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      el.textContent = value.toFixed(digits);
    };
  }, [value, digits]);

  return <span ref={figure}>{value.toFixed(digits)}</span>;
}
