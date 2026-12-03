"use client";

import { useEffect } from "react";

/*
 * Every button and every card of a modest size grows under the mouse, as the docks' items do
 * (components/threeui), and settles back when the mouse leaves.
 *   - Buttons: buttons, and the links drawn as buttons (ui.module.css .primary and .secondary, the ways back,
 *     anything marked data-lit="button"). Text links are not buttons and keep their own hover.
 *   - Cards: the glass cards liquid metal lights (.surface, .lg.lift, .lg-thick.lift, data-lit="card"), the figure
 *     tiles and the like, up to 520 by 360 px; the panels and sheets larger than that stay still, and so does a bar
 *     that holds a dock. A button in a card grows by itself while the mouse is on it, the card when it is not.
 *   - The docks' items are left to their dock, and what is marked data-grow-off to its own rule (the survey's table
 *     rows).
 *   - Each grows by about the same few pixels whatever its size (fifteen per cent for a small button, a few per cent
 *     for a wide card), with a little overshoot, and shrinks back on the site's spring.
 *   - Where only part of a button should grow (a switch row's switch, a map sign's board), that part is marked
 *     data-grow; where a button is one of a group that grows as a whole (a segmented control), the group is marked
 *     data-grow-group.
 *   - The growth is the CSS `scale` property, set by an animation, so it does not fight an element's own transform
 *     (the press, a sign's place, a card's lift) or transitions; when it has shrunk back the animation is let go.
 * Only with a mouse (a fine pointer that hovers), and not under reduced motion.
 */

const CANDIDATES = 'button, [role="button"], a, label';
const BUTTON_NAME = /(^|_)(primary|secondary|cta|btn|back)$/;
const CARDS = '.surface, .lg.lift, .lg-thick.lift, [data-lit="card"]';
const CARD_MOST = { w: 520, h: 360 }; // a card larger than this is a panel, and stays still
const GROW_PX = 16; // what an element gains along its longer side
const MOST = 0.15; // and at most, as a share of its size
const OVERSHOOT = "cubic-bezier(0.34, 1.56, 0.64, 1)";
const SPRING = "cubic-bezier(0.32, 0.72, 0, 1)"; // --spring

/** The button-like element at `at`, if there is one this grows. */
function pressable(at: Element): HTMLElement | null {
  const hit = at.closest<HTMLElement>(CANDIDATES);
  if (!hit || hit.matches(':disabled, [aria-disabled="true"]')) return null;
  if (hit.tagName === "BUTTON" || hit.getAttribute("role") === "button" || hit.dataset.lit === "button") return hit;
  return [...hit.classList].some((name) => BUTTON_NAME.test(name)) ? hit : null;
}

/** What grows when the mouse is on `at`: a button (or the part of it, or the group it is one of), else a card. */
function growable(at: EventTarget | null): HTMLElement | null {
  // a dock's own, and what grows by a rule of its own (data-grow-off: the survey's table rows)
  if (!(at instanceof Element) || at.closest("[data-dock-item], [data-dock-state], [data-grow-off]")) return null;
  const hit = pressable(at);
  if (hit) return hit.closest<HTMLElement>("[data-grow-group]") ?? hit.querySelector<HTMLElement>(":scope [data-grow]") ?? hit;
  const group = at.closest<HTMLElement>("[data-grow-group]");
  if (group) return group;
  const card = at.closest<HTMLElement>(CARDS);
  if (!card || card.querySelector("[data-dock-state]")) return null;
  return card.offsetWidth <= CARD_MOST.w && card.offsetHeight <= CARD_MOST.h ? card : null;
}

export function HoverGrow() {
  useEffect(() => {
    const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const growing = new Map<HTMLElement, Animation>();
    let over: HTMLElement | null = null;

    const now = (el: HTMLElement) => {
      const s = getComputedStyle(el).scale.split(" ")[0];
      return s === "none" ? "1" : s;
    };

    const grow = (el: HTMLElement) => {
      const size = Math.max(el.offsetWidth, el.offsetHeight);
      if (!size) return;
      const from = now(el);
      growing.get(el)?.cancel();
      const a = el.animate([{ scale: from }, { scale: String(1 + Math.min(MOST, GROW_PX / size)) }], {
        duration: 360,
        easing: OVERSHOOT,
        fill: "forwards",
      });
      growing.set(el, a);
    };

    const shrink = (el: HTMLElement) => {
      const held = growing.get(el);
      if (!held) return;
      const from = now(el);
      held.cancel();
      const a = el.animate([{ scale: from }, { scale: "1" }], { duration: 320, easing: SPRING, fill: "forwards" });
      growing.set(el, a);
      a.onfinish = () => {
        if (growing.get(el) !== a) return;
        a.cancel();
        growing.delete(el);
      };
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !mouse.matches || calm.matches) return;
      const next = growable(e.target);
      if (next === over) return;
      if (over) shrink(over);
      over = next;
      if (over) grow(over);
    };
    // leaving for something that grows is handled when the mouse arrives there; this lets go on the way out
    const onOut = (e: PointerEvent) => {
      if (!over || growable(e.relatedTarget) === over) return;
      shrink(over);
      over = null;
    };

    document.addEventListener("pointerover", onOver, { passive: true });
    document.addEventListener("pointerout", onOut, { passive: true });
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      for (const a of growing.values()) a.cancel();
    };
  }, []);
  return null;
}
