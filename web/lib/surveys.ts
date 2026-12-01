// A survey is one outing: the sections filmed on the same day. Its figures are its sections' added up.

import { SECTIONS, filmedAt, getMetrics, pad2, type Section } from "./sections";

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
  surface_m2: number;
  crack_m2: number;
  length_m: number;
  /** Crack area over surveyed surface, for the survey as a whole. */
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
      const surface_m2 = sum((m) => m.surface_m2);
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
        crack_m2,
        length_m: sum((m) => m.length_m),
        share: surface_m2 ? crack_m2 / surface_m2 : 0,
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
