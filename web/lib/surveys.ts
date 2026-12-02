// A survey is one outing: the sections filmed on the same day. Its figures are its sections' added up.

import road from "./road-map.json";
import { SECTIONS, filmedAt, getMetrics, getPlace, pad2, type Section } from "./sections";

export interface Survey {
  /** The day it was filmed, as in its address: /demo/2026-11-02. */
  id: string;
  year: number;
  month: number;
  day: number;
  /** When its first and its last clip began, "15:16". */
  from: string;
  to: string;
  sections: readonly Section[];
  /** How many of its sections have crack measurements. */
  measured: number;
  /** The surface the survey covered: the road's surface in the road model (road-map.json, from its point
   *  cloud), where every section of the survey is placed in it; else the sections' own surfaces added up. */
  surface_m2: number;
  /** The sections' own surfaces added up: the part of surface_m2 on which cracks were looked for. */
  checked_m2: number;
  crack_m2: number;
  /** Its sections' crack spans (each from end to end) added up. */
  length_m: number;
  /** Crack area over checked_m2: the share of the surface that was checked which is crack. (Over the whole road
   *  it would be a floor, not a figure: the road between the sections was not checked.) */
  share: number;
}

function build(): Survey[] {
  const days = new Map<string, Section[]>();
  for (const s of SECTIONS) {
    const at = filmedAt(s);
    if (!at) continue;
    const id = `${at.year}-${pad2(at.month)}-${pad2(at.day)}`;
    days.set(id, [...(days.get(id) ?? []), s]);
  }
  return [...days]
    .map(([id, sections]) => {
      const at = filmedAt(sections[0])!;
      const times = sections.map((s) => filmedAt(s)!.time).sort();
      const metrics = sections.flatMap((s) => getMetrics(s.n) ?? []);
      const sum = (of: (m: (typeof metrics)[number]) => number) => metrics.reduce((total, m) => total + of(m), 0);
      const checked_m2 = sum((m) => m.surface_m2);
      const onRoad = sections.every((s) => getPlace(s.n));
      const surface_m2 = onRoad ? road.road_surface.area_m2 : checked_m2;
      const crack_m2 = sum((m) => m.crack_m2);
      return {
        id,
        year: at.year,
        month: at.month,
        day: at.day,
        from: times[0],
        to: times[times.length - 1],
        sections,
        measured: metrics.length,
        surface_m2,
        checked_m2,
        crack_m2,
        length_m: sum((m) => m.span_m),
        share: checked_m2 ? crack_m2 / checked_m2 : 0,
      };
    })
    .sort((a, b) => (a.id < b.id ? 1 : -1)); // the latest first
}

export const SURVEYS: readonly Survey[] = build();

export function getSurvey(id: string): Survey | undefined {
  return SURVEYS.find((s) => s.id === id);
}

/** The survey a section belongs to. */
export function surveyOf(n: number): Survey | undefined {
  return SURVEYS.find((s) => s.sections.some((section) => section.n === n));
}
