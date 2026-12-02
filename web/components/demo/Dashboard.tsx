"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "@/components/Icons";
import { useLang } from "@/components/LangProvider";
import ui from "@/components/ui.module.css";
import { getMetrics, pad2 } from "@/lib/sections";
import { SURVEYS, type Survey } from "@/lib/surveys";
import { CountUp } from "./CountUp";
import { SectionMap } from "./SectionMap";
import { area, percentDigits } from "./measures";
import styles from "./Dashboard.module.css";

/**
 * The /demo page: the dashboard. Four tiles add every survey up, and under them each survey is one card: its map,
 * its name, its sections' pictures, its totals and the button that opens it (/demo/2026-11-02), where the
 * sections are looked at one by one. The page is short enough for the first card's button to be in view when it
 * opens.
 */

const TOTAL = {
  sections: SURVEYS.reduce((sum, s) => sum + s.sections.length, 0),
  measured: SURVEYS.reduce((sum, s) => sum + s.measured, 0),
  surface_m2: SURVEYS.reduce((sum, s) => sum + s.surface_m2, 0),
  checked_m2: SURVEYS.reduce((sum, s) => sum + s.checked_m2, 0),
  crack_m2: SURVEYS.reduce((sum, s) => sum + s.crack_m2, 0),
  length_m: SURVEYS.reduce((sum, s) => sum + s.length_m, 0),
};
/** The section whose cracks span the farthest, of every survey's. */
const LONGEST = SURVEYS.flatMap((s) => s.sections)
  .flatMap((section) => {
    const metrics = getMetrics(section.n);
    return metrics ? [{ n: section.n, length_m: metrics.span_m }] : [];
  })
  .sort((a, b) => b.length_m - a.length_m)[0];

export function Dashboard() {
  const { t } = useLang();
  const d = t.dashboard;
  const latest = SURVEYS[0];
  const share = TOTAL.surface_m2 ? (100 * TOTAL.crack_m2) / TOTAL.surface_m2 : 0;

  return (
    <div className={styles.page}>
      <div className={ui.wrap}>
        <header className={styles.head}>
          <p className={ui.kicker}>{d.kicker}</p>
          <h1 className={ui.title}>{d.title}</h1>
          <p className={styles.lead}>{d.lead}</p>
        </header>

        <dl className={styles.tiles} aria-label={d.tilesLabel}>
          <div className={`${styles.tile} lg`} style={{ "--i": 0 } as React.CSSProperties}>
            <dt>{d.tiles.surveys}</dt>
            <dd>
              <span className={`${styles.figure} mono`}>
                <CountUp value={SURVEYS.length} />
              </span>
              {latest && (
                <span className={styles.under}>{d.latest(t.demo.day(latest.day, latest.month, latest.year))}</span>
              )}
            </dd>
          </div>

          <div className={`${styles.tile} lg`} style={{ "--i": 1 } as React.CSSProperties}>
            <dt>{d.tiles.sections}</dt>
            <dd>
              <span className={`${styles.figure} mono`}>
                <CountUp value={TOTAL.sections} />
              </span>
              <span className={styles.under}>{d.labelled(TOTAL.measured, TOTAL.sections)}</span>
            </dd>
          </div>

          <div className={`${styles.tile} lg`} style={{ "--i": 2 } as React.CSSProperties}>
            <dt>{d.tiles.length}</dt>
            <dd>
              <span className={`${styles.figure} mono`}>
                <CountUp value={TOTAL.length_m} digits={1} />
                <small> m</small>
              </span>
              {LONGEST && (
                <span className={styles.under}>
                  {d.most(`${t.demo.section} ${LONGEST.n}`, LONGEST.length_m.toFixed(1))}
                </span>
              )}
            </dd>
          </div>

          <div className={`${styles.tile} ${styles.cracked} lg`} style={{ "--i": 3 } as React.CSSProperties}>
            <dt>{d.tiles.share}</dt>
            <dd>
              <span className={`${styles.figure} mono`}>
                <CountUp value={share} digits={percentDigits(share)} />
                <small> %</small>
              </span>
              <span className={styles.under}>
                {d.ofSurface(TOTAL.crack_m2.toFixed(2), area(TOTAL.surface_m2))}
              </span>
            </dd>
          </div>
        </dl>

        <h2 className={styles.listTitle}>
          {d.listTitle} <span className="mono">{SURVEYS.length}</span>
        </h2>
        <ul className={styles.list}>
          {SURVEYS.map((survey) => (
            <li key={survey.id}>
              <SurveyCard survey={survey} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function SurveyCard({ survey }: { survey: Survey }) {
  const { t } = useLang();
  const d = t.dashboard;
  const name = (n: number) => `${t.demo.section} ${n}`;

  return (
    <article className={`${styles.card} lg`}>
      {/* the map's credit is a link of its own; everything else in the card opens the survey */}
      <div className={styles.visual}>
        <SectionMap className={styles.map} sections={survey.sections} label={d.mapLabel} nameOf={name} />
      </div>

      <div className={styles.info}>
        <div className={styles.top}>
          <div>
            <h3 className={styles.name}>
              <Link href={`/demo/${survey.id}`} className={styles.link}>
                {d.surveyName(t.demo.day(survey.day, survey.month, survey.year))}
              </Link>
            </h3>
            <p className={styles.meta}>{d.surveyMeta(survey.from, survey.to, survey.sections.length)}</p>
          </div>
          <p className={styles.status}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="m3.5 8.5 3 3 6-7" />
            </svg>
            {d.labelled(survey.measured, survey.sections.length)}
          </p>
        </div>

        <ul className={styles.strip} aria-hidden>
          {survey.sections.map((s) => (
            <li key={s.n}>
              <Image src={`/media/sections/hole_${s.n}_on.webp`} alt="" fill sizes="(min-width: 981px) 90px, 25vw" />
              <span className="mono">{pad2(s.n)}</span>
            </li>
          ))}
        </ul>

        <div className={styles.bottom}>
          <dl className={styles.stats}>
            <div className={styles.cracked}>
              <dt>{d.stats.share}</dt>
              <dd className="mono">
                {(100 * survey.share).toFixed(percentDigits(100 * survey.share))}
                <small> %</small>
              </dd>
            </div>
            <div>
              <dt>{d.stats.length}</dt>
              <dd className="mono">
                {survey.length_m.toFixed(1)}
                <small> m</small>
              </dd>
            </div>
            <div>
              <dt>{d.stats.area}</dt>
              <dd className="mono">
                {survey.crack_m2.toFixed(2)}
                <small> m²</small>
              </dd>
            </div>
          </dl>

          {/* drawn as the view's button; the survey's name above is the link, and it covers the card */}
          <span className={`${ui.primary} ${styles.open}`} aria-hidden>
            {d.open(survey.sections.length)}
            <ArrowRight />
          </span>
        </div>
      </div>
    </article>
  );
}
