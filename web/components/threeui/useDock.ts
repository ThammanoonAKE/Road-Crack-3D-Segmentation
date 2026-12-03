"use client";

import { useEffect, type RefObject } from "react";
import { createTopDockController, type TopDockOptions } from "./topDockController";

/* ThreeUI's AnimatedTopDock (topDockController.ts, its own source, unchanged) on the site's bars: the item under the
   mouse and its neighbours grow on a spring (components/threeui/animated-top-dock.css for their look). These are the
   configured usages of the command bar (variant "modern") and the glass rail (variant "glass"), with the
   component's defaults for what a usage does not set, and the growth raised by half at the owner's asking: at the
   source's own the items grew too little to notice on the site's bars. */

/** The command bar: a horizontal row whose track keeps its width at rest, its items growing out of it. (The width
 *  an item gains is also held by the controller to a quarter of its own.) */
export const COMMAND_BAR: TopDockOptions = {
  proximity: 122,
  spring: 0.19,
  damping: 0.7,
  widthGrowth: 26,
  heightGrowth: 24,
  drop: 3.5,
  axis: "x",
  lockTrack: true,
};

/** The command bar on a bar at the foot of the screen: its items rise out of it instead of dropping. */
export const COMMAND_BAR_FOOT: TopDockOptions = { ...COMMAND_BAR, drop: -3.5 };

/** The glass rail: a vertical row whose items grow taller and lean out sideways, to the right. */
export const GLASS_RAIL: TopDockOptions = {
  proximity: 44,
  spring: 0.19,
  damping: 0.7,
  widthGrowth: 17,
  heightGrowth: 30,
  drop: 11,
  axis: "y",
};

/** The glass rail at the right edge of its box: its items lean out to the left, into the box. */
export const GLASS_RAIL_RIGHT: TopDockOptions = { ...GLASS_RAIL, drop: -11 };

/** The viewer's sheet's rows: the glass rail at the right, leaning out less, as a row also grows as a whole
 *  (ViewerApp.module.css) and its sheet's scroll box clips what goes beyond its padding. */
export const SHEET_ROWS: TopDockOptions = { ...GLASS_RAIL, drop: -6 };

/**
 * Runs the dock on the [data-dock-item] children of `ref` (options: one of the constants above). The controller
 * measures its items at rest once, so it is made anew when `remeasure` changes: the labels' language.
 * A rail that grows with its items must be inside a box marked data-dock-frame, which its growth cannot resize:
 * the controller re-measures when that box changes size, which would stop the spring on every frame.
 *
 * The controller grows an item's box; its icon and label are magnified with it here, as a dock's are. The spring's
 * value, 0 at rest and 1 under the mouse, is not exposed, but the controller writes it into each item's transform
 * (value × drop), so it is read back from there and given to the item as --dock, which its children inherit (the
 * stylesheets scale them, or the item itself, by it).
 */
export function useDock(ref: RefObject<HTMLElement | null>, options: TopDockOptions, remeasure?: unknown) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const stop = createTopDockController(root, () => options);
    const pass = (item: HTMLElement) => {
      const moved = /translate[XY]\((-?[\d.]+)px\)/.exec(item.style.transform);
      const value = moved ? Math.max(0, Number(moved[1]) / options.drop) : 0;
      item.style.setProperty("--dock", value.toFixed(3));
    };
    // the items' style is read when the controller writes it; what is written here is let go unread
    const follow = new MutationObserver((changes) => {
      for (const c of changes) if ((c.target as Element).hasAttribute("data-dock-item")) pass(c.target as HTMLElement);
      follow.takeRecords();
    });
    follow.observe(root, { subtree: true, attributes: true, attributeFilter: ["style"] });
    return () => {
      follow.disconnect();
      stop();
    };
  }, [ref, options, remeasure]);
}
