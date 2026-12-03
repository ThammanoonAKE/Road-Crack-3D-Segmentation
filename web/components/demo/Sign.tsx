"use client";

import { useId, type ReactNode } from "react";
import { getMetrics, pad2 } from "@/lib/sections";
import { levelOf, type Level } from "@/lib/severity";
import { figure } from "./measures";
import { Severity } from "./Severity";
import styles from "./Sign.module.css";

/**
 * A section's sign on a map (SectionMap, RoadMap3D): a board with its number, which chooses the section.
 *   - While the mouse is on it, or it has the keyboard's focus, the section's brief opens on the sign: its name,
 *     damage level, and what was measured of its cracks. Pointing at the same section elsewhere on the page only
 *     marks the board; the brief belongs to the sign.
 *   - The brief opens above the board, or below it where the map has no room above (`--below: 1` on a parent),
 *     and is moved sideways by `--shift` where the map's edge is near. Screen readers hear it as the button's
 *     description.
 * The map draws the sign's pole and foot, and places the button.
 */
export function SignButton({
  n,
  name,
  chosen,
  pointed,
  brief,
  onChoose,
  onPoint,
  className,
}: {
  n: number;
  name: string;
  chosen: boolean;
  /** The mouse is on this section, here or elsewhere on the page. */
  pointed: boolean;
  brief?: ReactNode;
  onChoose: () => void;
  onPoint: (on: boolean) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className={className}
      aria-label={name}
      aria-pressed={chosen}
      aria-describedby={brief ? id : undefined}
      data-lit="button"
      onClick={onChoose}
      onPointerEnter={(e) => e.pointerType === "mouse" && onPoint(true)}
      onPointerLeave={() => onPoint(false)}
    >
      <span className={styles.board} data-chosen={chosen} data-pointed={pointed} data-grow>
        {pad2(n)}
      </span>
      {brief && (
        <span id={id} className={styles.card} data-lit="card">
          {brief}
        </span>
      )}
    </button>
  );
}

/** A section's brief, for its sign: its name and damage level, the share of its surface that is crack, its length
 *  from end to end and its cracks' opening. */
export function SignBrief({
  n,
  name,
  words,
}: {
  n: number;
  name: string;
  words: { levels: Record<Level, string>; share: string; measures: { length: string; width: string } };
}) {
  const m = getMetrics(n);
  if (!m) return <span className={styles.title}>{name}</span>;
  const level = levelOf(m);
  return (
    <>
      <span className={styles.head}>
        <span className={styles.title}>{name}</span>
        <Severity level={level} label={words.levels[level]} />
      </span>
      <span className={styles.share}>
        <span>{words.share}</span>
        <span className={styles.pct}>{figure("share", m)}%</span>
      </span>
      <span className={styles.figures}>
        <span>
          <span className={styles.label}>{words.measures.length}</span>
          <span className={styles.value}>
            {figure("length", m)}
            <small> m</small>
          </span>
        </span>
        <span>
          <span className={styles.label}>{words.measures.width}</span>
          <span className={styles.value}>
            {figure("width", m)}
            <small> mm</small>
          </span>
        </span>
      </span>
    </>
  );
}
