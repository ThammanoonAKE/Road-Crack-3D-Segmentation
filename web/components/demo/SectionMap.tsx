"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { getPlace, pad2, type Section } from "@/lib/sections";
import ground from "@/lib/road-top.json";
import styles from "./SectionMap.module.css";
import { SignButton } from "./Sign";
import sign from "./Sign.module.css";

/**
 * Where a survey's sections are, as a flat map with north up: the road's point cloud seen from straight above
 * (one picture served with the site, tools/road_top.py) with a sign at each section's place on the road: its
 * number on a board, on a pole whose foot is the place.
 *   - The places come from the road model itself (lib/road-map.json), in which every section's clip was
 *     registered, so they are good to centimetres relative to one another. No GPS fix places anything here.
 *   - Boards that would overlap are moved apart, side by side or one over the other; a pole then leans or grows,
 *     and its foot stays on the place.
 *   - The plot is laid out in metres, east and north of the middle of the sections; the style sheet turns metres
 *     into pixels, so the same markup fits any panel. A board is sized in pixels, so BOARD_M is the room it takes
 *     on the smallest map (the dashboard's card); on a larger one the boards have more room than they need.
 * With `onChoose`, a number is a button that chooses its section; without it the map is a picture (the
 * dashboard's survey card). A survey's page shows this map until its 3D map (RoadMap3D) is ready, and instead of
 * it where that cannot be drawn.
 */

const SCALE_M = 25; // the length of the scale bar
const MARGIN_M = 14; // kept clear round the outermost signs
const RISE_M = 8; // a pole's height
const BOARD_M = { width: 14, height: 9 }; // the room a board takes, with a gap round it

interface Spot {
  n: number;
  x: number; // metres east of the middle: the sign's foot
  y: number; // metres north of it
  px: number; // the middle of its board's lower edge, after the boards were moved apart
  py: number;
}

function layout(sections: readonly Section[]) {
  const placed = sections.flatMap((s) => {
    const place = getPlace(s.n);
    return place ? [{ n: s.n, east: place.x, north: -place.z }] : []; // the road map's z runs south
  });
  if (!placed.length) return null;
  const east = placed.map((p) => p.east);
  const north = placed.map((p) => p.north);
  const east0 = (Math.min(...east) + Math.max(...east)) / 2;
  const north0 = (Math.min(...north) + Math.max(...north)) / 2;
  const spots: Spot[] = placed.map((p) => {
    const x = p.east - east0;
    const y = p.north - north0;
    return { n: p.n, x, y, px: x, py: y + RISE_M };
  });

  // Boards that would overlap are moved apart, a little at a time: side by side when they overlap less that way
  // (each moves half), else the upper one goes up. A board never goes below its own pole's height.
  for (let round = 0; round < 200; round++) {
    for (let a = 0; a < spots.length; a++) {
      for (let b = a + 1; b < spots.length; b++) {
        const one = spots[a], other = spots[b];
        const dx = other.px - one.px, dy = other.py - one.py;
        const sideways = BOARD_M.width - Math.abs(dx), upwards = BOARD_M.height - Math.abs(dy);
        if (sideways <= 0 || upwards <= 0) continue;
        if (sideways <= upwards) {
          const way = dx !== 0 ? Math.sign(dx) : other.x >= one.x ? 1 : -1;
          one.px -= (way * sideways) / 2 + 0.01;
          other.px += (way * sideways) / 2 + 0.01;
        } else if (dy >= 0) other.py += upwards + 0.01;
        else one.py += upwards + 0.01;
      }
    }
  }

  return {
    spots,
    // the picture's west and north edges, and its size, in the plot's metres
    ground: {
      x: ground.west - east0,
      y: -ground.north - north0,
      w: ground.width * ground.metres_per_pixel,
      h: ground.height * ground.metres_per_pixel,
    },
    width: 2 * (Math.max(...spots.map((s) => Math.max(Math.abs(s.x), Math.abs(s.px) + BOARD_M.width / 2))) + MARGIN_M),
    height: 2 * (Math.max(...spots.map((s) => Math.max(Math.abs(s.y), Math.abs(s.py + BOARD_M.height)))) + MARGIN_M),
  };
}

// a survey's sections do not change, so its plot is worked out once
const plots = new Map<string, ReturnType<typeof layout>>();
function plotOf(sections: readonly Section[]) {
  const key = sections.map((s) => s.n).join(",");
  if (!plots.has(key)) plots.set(key, layout(sections));
  return plots.get(key) ?? null;
}

interface Props {
  sections: readonly Section[];
  /** The section shown beside the plot. */
  chosen?: number | null;
  /** The section the mouse is on, here or elsewhere on the page. */
  pointed?: number | null;
  onChoose?: (n: number) => void;
  onPoint?: (n: number | null) => void;
  label: string;
  nameOf: (n: number) => string;
  /** A section's brief, opened on its sign while the mouse is on it (only where signs are buttons). */
  brief?: (n: number) => ReactNode;
  className?: string;
}

// Where a sign's brief opens: below its board when the board is within this share of the plot's height from its
// top (above it, the brief needs its 126 pixels and a gap), and moved in when within this share of its width
// from a side (a brief is about 216 pixels wide; a survey's page gives the plot about 530 by 700).
const NEAR_TOP = 0.3;
const NEAR_SIDE = 0.18;

export function SectionMap({
  sections,
  chosen = null,
  pointed = null,
  onChoose,
  onPoint,
  label,
  nameOf,
  brief,
  className,
}: Props) {
  const map = plotOf(sections);
  if (!map) return null;
  const opening = (s: Spot) => {
    const fromLeft = (map.width / 2 + s.px) / map.width;
    return {
      below: (map.height / 2 - s.py - BOARD_M.height) / map.height < NEAR_TOP,
      style: { "--shift": fromLeft < NEAR_SIDE ? "calc(50% - 20px)" : fromLeft > 1 - NEAR_SIDE ? "calc(-50% + 20px)" : "0px" },
    };
  };

  return (
    <div
      className={`${styles.plot} ${className ?? ""}`}
      data-picture={!onChoose}
      style={{ "--w": map.width.toFixed(1), "--h": map.height.toFixed(1), "--bar": SCALE_M } as React.CSSProperties}
    >
      <div className={styles.field} aria-hidden>
        <Image
          src={ground.image}
          alt=""
          width={ground.width}
          height={ground.height}
          sizes="(min-width: 981px) 1100px, 220vw"
          className={styles.ground}
          style={
            {
              "--gx": map.ground.x.toFixed(1),
              "--gy": map.ground.y.toFixed(1),
              "--gw": map.ground.w.toFixed(1),
              "--gh": map.ground.h.toFixed(1),
            } as React.CSSProperties
          }
        />
        <svg
          className={styles.marks}
          viewBox={`${-map.width / 2} ${-map.height / 2} ${map.width} ${map.height}`}
          preserveAspectRatio="xMidYMid meet"
        >
          {/* the poles; the chosen one is drawn last, over the others */}
          {[...map.spots]
            .sort((a, b) => Number(a.n === chosen) - Number(b.n === chosen))
            .map((s) => (
              <g key={s.n} data-chosen={s.n === chosen} data-pointed={s.n === pointed}>
                <line className={sign.pole} x1={s.x} y1={-s.y} x2={s.px} y2={-s.py} />
                <circle className={sign.foot} cx={s.x} cy={-s.y} r={s.n === chosen ? 1.5 : 1.1} />
              </g>
            ))}
        </svg>
        <span className={`${styles.north} mono`}>N</span>
        <span className={`${styles.scale} mono`}>{SCALE_M} m</span>
      </div>

      <ol className={styles.pins} aria-label={label}>
        {map.spots.map((s) => (
          <li
            key={s.n}
            data-chosen={s.n === chosen}
            data-below={opening(s).below}
            style={{ "--x": s.px.toFixed(2), "--y": s.py.toFixed(2), ...opening(s).style } as React.CSSProperties}
          >
            {onChoose ? (
              <SignButton
                className={styles.pin}
                n={s.n}
                name={nameOf(s.n)}
                chosen={s.n === chosen}
                pointed={s.n === pointed}
                brief={brief?.(s.n)}
                onChoose={() => onChoose(s.n)}
                onPoint={(on) => onPoint?.(on ? s.n : null)}
              />
            ) : (
              <span className={styles.pin}>
                <span className={sign.board}>
                  <span className="visually-hidden">{nameOf(s.n)}</span>
                  <span aria-hidden>{pad2(s.n)}</span>
                </span>
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
