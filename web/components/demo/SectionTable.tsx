"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "@/components/Icons";
import { getMetrics, type Section } from "@/lib/sections";
import { levelOf, rankOf, type Level } from "@/lib/severity";
import { MEASURES, figure, type MeasureKey } from "./measures";
import { Severity } from "./Severity";
import styles from "./SectionTable.module.css";

/**
 * The measurements of every section of a survey in one table: the figures the charts draw, and the way to read them without the
 * charts, with each section's damage level (lib/severity.ts). A column's heading sorts by it (again to reverse); a row chooses its section, and the arrow at its
 * end opens the section in the viewer.
 */

const COLUMNS: MeasureKey[] = ["length", "area", "width", "surface", "share"];
type Key = "section" | "severity" | MeasureKey;

interface Props {
  sections: readonly Section[];
  chosen: number;
  pointed: number | null;
  onChoose: (n: number) => void;
  onPoint: (n: number | null) => void;
  /** The columns' names, by key. */
  names: Record<Key, string>;
  nameOf: (n: number) => string;
  /** The damage levels' names. */
  levels: Record<Level, string>;
  openLabel: (n: number) => string;
  sortLabel: (column: string) => string;
}

export function SectionTable({ sections, chosen, pointed, onChoose, onPoint, names, nameOf, levels, openLabel, sortLabel }: Props) {
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: "section", down: false });

  const rows = sections.flatMap((s) => {
    const metrics = getMetrics(s.n);
    return metrics ? [{ n: s.n, metrics, level: levelOf(metrics) }] : [];
  });
  const rank = (r: (typeof rows)[number]) =>
    sort.key === "section" ? r.n : sort.key === "severity" ? rankOf(r.level) : MEASURES[sort.key].of(r.metrics);
  const sorted = [...rows].sort((a, b) => (sort.down ? rank(b) - rank(a) : rank(a) - rank(b)));

  // a measure is first sorted largest first; the section, smallest first
  const heading = (key: Key, unit?: string) => (
    <th
      key={key}
      scope="col"
      className={`${styles[key] ?? ""} ${unit ? styles.number : ""}`}
      aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : undefined}
    >
      <button
        type="button"
        title={sortLabel(names[key])}
        onClick={() =>
          setSort({ key, down: sort.key === key ? !sort.down : key !== "section" })
        }
      >
        <span>
          {names[key]}
          {unit && <small className="mono"> {unit}</small>}
        </span>
        <span className={styles.arrow} data-down={sort.down} aria-hidden>
          {sort.key === key ? "▲" : ""}
        </span>
      </button>
    </th>
  );

  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            {heading("section")}
            {heading("severity")}
            {COLUMNS.map((key) => heading(key, MEASURES[key].unit))}
            <th className={styles.go} />
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr
              key={r.n}
              data-chosen={r.n === chosen}
              data-pointed={r.n === pointed}
              onClick={() => onChoose(r.n)}
              onPointerEnter={(e) => e.pointerType === "mouse" && onPoint(r.n)}
              onPointerLeave={() => onPoint(null)}
            >
              <th scope="row" className={styles.section}>
                <button type="button" aria-pressed={r.n === chosen} onClick={() => onChoose(r.n)}>
                  <span className={styles.thumb}>
                    <Image src={`/media/sections/hole_${r.n}_on.webp`} alt="" fill sizes="48px" />
                  </span>
                  {nameOf(r.n)}
                </button>
              </th>
              <td className={styles.severity}>
                <Severity level={r.level} label={levels[r.level]} />
              </td>
              {COLUMNS.map((key) => (
                <td key={key} className={`${styles[key] ?? ""} ${styles.number} mono`}>
                  {figure(key, r.metrics)}
                </td>
              ))}
              <td className={styles.go}>
                <Link
                  href={`/viewer/${r.n}`}
                  aria-label={openLabel(r.n)}
                  title={openLabel(r.n)}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ArrowRight />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
