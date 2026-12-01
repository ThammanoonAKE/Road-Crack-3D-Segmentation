"use client";

import { getMetrics, pad2, type Section } from "@/lib/sections";
import { MEASURES, ceiling, figure, type MeasureKey } from "./measures";
import styles from "./SectionCharts.module.css";

/**
 * A survey's sections compared: one small column chart per measure, since the four are on different scales.
 *   - The columns stay in the sections' order in every chart, so a section is in the same place in all four.
 *   - The chosen section's column is red and carries its figure; the rest are grey. Pointing at a column, or
 *     focusing it, shows that section's figure instead, in all four charts at once.
 *   - A column is a button that chooses its section. Every figure is also in the table beside the charts.
 */

const CHARTS = ["share", "length", "area", "width"] as const satisfies readonly MeasureKey[];

interface Props {
  sections: readonly Section[];
  chosen: number;
  pointed: number | null;
  onChoose: (n: number) => void;
  onPoint: (n: number | null) => void;
  /** The measures' names, by key. */
  names: Record<(typeof CHARTS)[number], string>;
  nameOf: (n: number) => string;
}

export function SectionCharts({ sections, chosen, pointed, onChoose, onPoint, names, nameOf }: Props) {
  const rows = sections.flatMap((s) => {
    const metrics = getMetrics(s.n);
    return metrics ? [{ n: s.n, metrics }] : [];
  });
  const told = pointed ?? chosen; // the section whose figures are written over its columns

  return (
    <div className={styles.charts}>
      {CHARTS.map((key) => {
        const top = ceiling(Math.max(...rows.map((r) => MEASURES[key].of(r.metrics))));
        return (
          <figure key={key} className={styles.chart}>
            <figcaption>
              {names[key]} <span className="mono">({MEASURES[key].unit})</span>
            </figcaption>
            <div className={styles.plot}>
              <span className={`${styles.tick} mono`} aria-hidden>
                {top}
              </span>
              {rows.map((r) => (
                <button
                  key={r.n}
                  type="button"
                  className={styles.slot}
                  aria-pressed={r.n === chosen}
                  aria-label={`${nameOf(r.n)}: ${figure(key, r.metrics)} ${MEASURES[key].unit}`}
                  data-pointed={r.n === pointed}
                  onClick={() => onChoose(r.n)}
                  onPointerEnter={(e) => e.pointerType === "mouse" && onPoint(r.n)}
                  onPointerLeave={() => onPoint(null)}
                  onFocus={() => onPoint(r.n)}
                  onBlur={() => onPoint(null)}
                >
                  <span className={styles.track} aria-hidden>
                    <span className={styles.bar} style={{ height: `${(100 * MEASURES[key].of(r.metrics)) / top}%` }}>
                      {r.n === told && <span className={`${styles.value} mono`}>{figure(key, r.metrics)}</span>}
                    </span>
                  </span>
                  <span className={`${styles.no} mono`} aria-hidden>
                    {pad2(r.n)}
                  </span>
                </button>
              ))}
            </div>
          </figure>
        );
      })}
    </div>
  );
}
