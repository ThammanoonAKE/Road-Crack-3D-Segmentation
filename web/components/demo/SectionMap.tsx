"use client";

import Image from "next/image";
import { getPlace, pad2, type Section } from "@/lib/sections";
import ground from "@/lib/road-top.json";
import styles from "./SectionMap.module.css";

/**
 * Where a survey's sections are, as a flat map with north up: the road's point cloud seen from straight above
 * (one picture served with the site, tools/road_top.py) with each section's number at its place on the road.
 *   - The places come from the road model itself (lib/road-map.json), in which every section's clip was
 *     registered, so they are good to centimetres relative to one another. No GPS fix places anything here.
 *   - Sections closer together than their numbers are wide have the numbers moved apart: each is then joined by
 *     a line to a dot at its own place.
 *   - The plot is laid out in metres, east and north of the middle of the sections; the style sheet turns metres
 *     into pixels, so the same markup fits any panel.
 * With `onChoose`, a number is a button that chooses its section; without it the map is a picture (the
 * dashboard's survey card). A survey's page shows this map until its 3D map (RoadMap3D) is ready, and instead of
 * it where that cannot be drawn.
 */

const SCALE_M = 25; // the length of the scale bar
const MARGIN_M = 24; // kept clear round the outermost sections
const APART_M = 13; // numbers are at least this far from one another

interface Spot {
  n: number;
  x: number; // metres east of the middle
  y: number; // metres north of it
  px: number; // where its number is drawn, after the numbers were moved apart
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
    return { n: p.n, x, y, px: x, py: y };
  });

  // move numbers that would overlap apart, a little at a time; two on the same spot part along a fixed direction
  for (let round = 0; round < 200; round++) {
    for (let a = 0; a < spots.length; a++) {
      for (let b = a + 1; b < spots.length; b++) {
        let dx = spots[b].px - spots[a].px;
        let dy = spots[b].py - spots[a].py;
        let gap = Math.hypot(dx, dy);
        if (gap >= APART_M) continue;
        if (gap < 0.01) {
          dx = Math.cos(a + b);
          dy = Math.sin(a + b);
          gap = 1;
        }
        const push = (APART_M - gap) / 2 + 0.01;
        spots[a].px -= (dx / gap) * push;
        spots[a].py -= (dy / gap) * push;
        spots[b].px += (dx / gap) * push;
        spots[b].py += (dy / gap) * push;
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
    width: 2 * (Math.max(...spots.map((s) => Math.max(Math.abs(s.x), Math.abs(s.px)))) + MARGIN_M),
    height: 2 * (Math.max(...spots.map((s) => Math.max(Math.abs(s.y), Math.abs(s.py)))) + MARGIN_M),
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
  className?: string;
}

export function SectionMap({ sections, chosen = null, pointed = null, onChoose, onPoint, label, nameOf, className }: Props) {
  const map = plotOf(sections);
  if (!map) return null;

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
          {map.spots
            .filter((s) => Math.hypot(s.px - s.x, s.py - s.y) > 1)
            .map((s) => (
              <g key={s.n}>
                <line x1={s.x} y1={-s.y} x2={s.px} y2={-s.py} />
                <circle className={styles.at} cx={s.x} cy={-s.y} r={1.3} />
              </g>
            ))}
        </svg>
        <span className={`${styles.north} mono`}>N</span>
        <span className={`${styles.scale} mono`}>{SCALE_M} m</span>
      </div>

      <ol className={styles.pins} aria-label={label}>
        {map.spots.map((s) => (
          <li key={s.n} style={{ "--x": s.px.toFixed(2), "--y": s.py.toFixed(2) } as React.CSSProperties}>
            {onChoose ? (
              <button
                type="button"
                className={styles.pin}
                aria-label={nameOf(s.n)}
                aria-pressed={s.n === chosen}
                data-pointed={s.n === pointed}
                onClick={() => onChoose(s.n)}
                onPointerEnter={(e) => e.pointerType === "mouse" && onPoint?.(s.n)}
                onPointerLeave={() => onPoint?.(null)}
              >
                <span className={`${styles.dot} lg-clear mono`}>{pad2(s.n)}</span>
              </button>
            ) : (
              <span className={styles.pin}>
                <span className={`${styles.dot} lg-clear mono`}>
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
