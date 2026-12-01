import type { CrackMetrics } from "@/lib/sections";

/** What was measured of a section's cracks, as the dashboard reports it: the figure, its unit, its decimals. */
export const MEASURES = {
  share: { unit: "%", digits: 1, of: (m: CrackMetrics) => m.crack_share * 100 },
  length: { unit: "m", digits: 1, of: (m: CrackMetrics) => m.length_m },
  area: { unit: "m²", digits: 2, of: (m: CrackMetrics) => m.crack_m2 },
  width: { unit: "mm", digits: 1, of: (m: CrackMetrics) => m.opening_mm }, // the opening, not the labelled band
  surface: { unit: "m²", digits: 1, of: (m: CrackMetrics) => m.surface_m2 },
} as const;

export type MeasureKey = keyof typeof MEASURES;

export const figure = (key: MeasureKey, m: CrackMetrics) => MEASURES[key].of(m).toFixed(MEASURES[key].digits);

/** The top of a chart's scale: a clean number, with a quarter of the largest figure to spare over it, so that the
 *  tallest column's figure fits under the scale's top line. */
export function ceiling(max: number) {
  const least = max * 1.25;
  const unit = 10 ** Math.floor(Math.log10(least));
  return unit * ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= least) ?? 10);
}
