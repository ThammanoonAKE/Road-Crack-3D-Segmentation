// A section's damage level, by the Department of Highways' criteria for cracks in concrete pavement.
//
// Source: Department of Highways (กรมทางหลวง), Bureau of Analysis and Inspection, "คู่มือตรวจสอบและประเมินสภาพ
// ความเสียหายของผิวทาง" (manual for inspecting and assessing pavement damage), sections 8.1 to 8.3: longitudinal,
// transverse and diagonal, and corner cracks share one scale, by the crack's width:
//   เล็กน้อย (low)      not over 3 mm
//   ปานกลาง (medium)   3 to 6 mm
//   สูง (high)         over 6 mm
// The manual also raises a crack's level for spalling along it (over 6 mm wide: medium; over 50 mm: high) and for
// faulting across it (any: medium; over 6 mm: high). Faulting is not measured here.
//
// What is measured here (tools/crack_metrics.mjs, step 6) is the width of the dark core along each crack, taken
// every centimetre of its length: the opening as the reconstruction shows it, with the shade and the broken edges
// beside it. It can therefore be wider than the opening an inspector's gauge would read. Where the labelled band
// is over 50 mm wide it is a broken patch, not one crack, and counts as high by the manual's rule for spalling over
// 50 mm wide. A crack's core is compared with the road right beside its band, and is never wider than the band. crack-metrics.json holds,
// for each section, the share of its crack length at each level, and the section's level is the one that holds
// the most. The site says how the level is worked out wherever it shows one.

import type { CrackMetrics } from "./sections";

export type Level = "low" | "medium" | "high";
export const LEVELS: readonly Level[] = ["low", "medium", "high"];

/** The widest crack, in millimetres, that is still of each level. */
export const WIDEST_MM = { low: 3, medium: 6 } as const;

export const MANUAL_URL = "http://bmm.doh.go.th/website/download/manual59/manual_damage.pdf";

/** The level that most of the section's crack length is at; of two equal shares, the higher. */
export function levelOf(m: CrackMetrics): Level {
  return LEVELS.reduce((most, level) => (m.levels[level] >= m.levels[most] ? level : most), "low" as Level);
}

/** Low, medium, high as 1, 2, 3: for sorting, and for how many bars a level's mark has. */
export const rankOf = (level: Level) => (level === "low" ? 1 : level === "medium" ? 2 : 3);
