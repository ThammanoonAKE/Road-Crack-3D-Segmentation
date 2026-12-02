"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useState, useSyncExternalStore } from "react";
import { CanvasBoundary } from "@/components/CanvasBoundary";
import { ArrowLeft, ArrowRight, Cube, External } from "@/components/Icons";
import { useLang } from "@/components/LangProvider";
import ui from "@/components/ui.module.css";
import {
  coordinates,
  getMetrics,
  getPlace,
  mapLink,
  megabytes,
  pad2,
} from "@/lib/sections";
import { LEVELS, MANUAL_URL, WIDEST_MM, levelOf } from "@/lib/severity";
import { hasWebGL2 } from "@/lib/splat-controller";
import { getSurvey } from "@/lib/surveys";
import { SectionCharts } from "./SectionCharts";
import { SectionMap } from "./SectionMap";
import { SectionTable } from "./SectionTable";
import { Severity } from "./Severity";
import styles from "./SurveyApp.module.css";

/**
 * A survey's page (/demo/2026-11-02), reached from its card on the dashboard: the survey's sections, one by one.
 *   - Beside the title, the survey's sections added up.
 *   - One window with the map of the sections and, beside it, the chosen section's record: where it
 *     is, what was measured of its cracks (lib/crack-metrics.json), and the one button that opens it
 *     in the 3D viewer.
 *   - Under it, the sections compared: every figure in a table, and four small charts of them.
 * The map is the road's point cloud in 3D (RoadMap3D), which the page fetches after it has opened; the flat map
 * (SectionMap) stands there until then, and stays where the 3D one cannot be drawn or the browser saves data.
 * A section is chosen by its number on the map, its picture in the row under the map, its row in the table,
 * its column in a chart, or the two arrows; pointing at one of those marks the same section in the others.
 *
 * The chosen section is kept in the address (/demo/2026-11-02#3), so the viewer's back link, a reload and a
 * shared link all return to it.
 */

// three.js and the road's points load after the page is interactive, and only in the browser
const RoadMap3D = dynamic(() => import("./RoadMap3D"), { ssr: false });
const never = () => () => {};
/** Whether the 3D map is worth trying: WebGL 2, and a browser that has not asked to save data. */
const wants3d = () => hasWebGL2() && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

const watchers = new Set<() => void>();
function watch(changed: () => void) {
  watchers.add(changed);
  window.addEventListener("hashchange", changed);
  return () => {
    watchers.delete(changed);
    window.removeEventListener("hashchange", changed);
  };
}
/** The section the address names, or 0. */
const fromAddress = () => Number(window.location.hash.slice(1)) || 0;
function choose(n: number) {
  window.history.replaceState(null, "", `#${n}`);
  for (const changed of watchers) changed();
}

/** A figure and its unit, the unit set smaller. */
function Measure({ value, unit }: { value: string; unit: string }) {
  return (
    <>
      {value}
      <small> {unit}</small>
    </>
  );
}

const picture = (n: number, cracks: boolean) => `/media/sections/hole_${n}_${cracks ? "on" : "off"}.webp`;

export function SurveyApp({ id }: { id: string }) {
  const { t } = useLang();
  const d = t.demo;
  const named = useSyncExternalStore(watch, fromAddress, () => 0);
  const [pointed, setPointed] = useState<number | null>(null); // the section the mouse is on, wherever it is shown
  const [highlight, setHighlight] = useState(true);
  const in3d = useSyncExternalStore(never, wants3d, () => false);
  const [drawn, setDrawn] = useState(false); // the 3D map has its first points
  const [failed, setFailed] = useState(false);
  const onDrawn = useCallback(() => setDrawn(true), []);
  const onFailed = useCallback(() => setFailed(true), []);

  const survey = getSurvey(id);
  if (!survey) return null;
  const sections = survey.sections;
  const section = sections.find((s) => s.n === named) ?? sections[0]; // the first, until the address names another
  const chosen = section.n;
  const place = getPlace(chosen);
  const metrics = getMetrics(chosen);
  const name = (n: number) => `${d.section} ${n}`;
  const beside = (by: number) => {
    const at = sections.indexOf(section);
    return sections[(at + by + sections.length) % sections.length].n;
  };
  const day = d.day(survey.day, survey.month, survey.year);
  const show3d = in3d && !failed;

  return (
    <div className={styles.page}>
      <div className={ui.wrap}>
        <header className={styles.head}>
          <div className={styles.heading}>
            <p className={styles.crumbs}>
              <Link href="/demo" className={styles.back}>
                <ArrowLeft />
                {d.dashboard}
              </Link>
              <span>{d.hint}</span>
            </p>
            <h1 className={ui.title}>{d.title(day)}</h1>
          </div>
          <dl className={styles.totals} aria-label={d.totalsLabel}>
            <div className="lg">
              <dt>{d.totals.share}</dt>
              <dd className="mono">
                <Measure value={(100 * survey.share).toFixed(1)} unit="%" />
              </dd>
            </div>
            <div className="lg">
              <dt>{d.totals.length}</dt>
              <dd className="mono">
                <Measure value={survey.length_m.toFixed(1)} unit="m" />
              </dd>
            </div>
            <div className="lg">
              <dt>{d.totals.area}</dt>
              <dd className="mono">
                <Measure value={survey.crack_m2.toFixed(2)} unit="m²" />
              </dd>
            </div>
            <div className="lg">
              <dt>{d.totals.surface}</dt>
              <dd className="mono">
                <Measure value={survey.surface_m2.toFixed(1)} unit="m²" />
              </dd>
            </div>
          </dl>
        </header>

        <div className={`${styles.stage} lg`}>
          <div className={styles.map}>
            {!(show3d && drawn) && (
              <SectionMap
                className={styles.layer}
                sections={sections}
                chosen={chosen}
                pointed={pointed}
                onChoose={choose}
                onPoint={setPointed}
                label={d.mapLabel}
                nameOf={name}
              />
            )}
            {show3d && (
              <CanvasBoundary onError={onFailed}>
                <RoadMap3D
                  className={styles.layer}
                  sections={sections}
                  chosen={chosen}
                  pointed={pointed}
                  onChoose={choose}
                  onPoint={setPointed}
                  onReady={onDrawn}
                  onError={onFailed}
                  label={d.mapLabel}
                  nameOf={name}
                  words={d.map3d}
                />
              </CanvasBoundary>
            )}
          </div>

          <section className={styles.detail} aria-labelledby="demo-name">
            <div className={styles.media} data-on={highlight}>
              {/* the picture opens the viewer too; the button under it is the link that is named and focused */}
              <Link href={`/viewer/${chosen}`} className={styles.picture} tabIndex={-1} aria-hidden>
                {sections.map((s) => (
                  <span key={s.n} className={styles.pair} data-shown={s.n === chosen}>
                    {[false, true].map((cracks) => (
                      <Image
                        key={String(cracks)}
                        src={picture(s.n, cracks)}
                        alt=""
                        fill
                        preload={s === sections[0] && cracks}
                        sizes="(min-width: 981px) 420px, 100vw"
                        className={cracks ? `${styles.img} ${styles.on}` : styles.img}
                      />
                    ))}
                  </span>
                ))}
              </Link>
              <span className={`${styles.badge} lg-clear mono`}>{pad2(chosen)}</span>
              <button
                type="button"
                role="switch"
                aria-checked={highlight}
                className={`${styles.toggle} lg-clear`}
                onClick={() => setHighlight(!highlight)}
              >
                {d.highlight}
                <span className={ui.switch} aria-hidden />
              </button>
            </div>

            <div className={styles.body}>
              <div className={styles.titleRow}>
                <div className={styles.named} aria-live="polite">
                  <h2 id="demo-name" className={styles.name}>
                    {name(chosen)}
                  </h2>
                  {metrics && (
                    <span title={d.severity}>
                      <span className="visually-hidden">{d.severity} </span>
                      <Severity level={levelOf(metrics)} label={d.levels[levelOf(metrics)]} />
                    </span>
                  )}
                </div>
                <div className={styles.arrows}>
                  <button type="button" aria-label={d.previous} onClick={() => choose(beside(-1))}>
                    <ArrowLeft />
                  </button>
                  <button type="button" aria-label={d.next} onClick={() => choose(beside(1))}>
                    <ArrowRight />
                  </button>
                </div>
              </div>

              {place && (
                <p className={styles.record}>
                  <span>{d.position}</span>
                  <a href={mapLink(place)} target="_blank" rel="noreferrer" title={d.openMap} aria-label={d.openMap}>
                    <span className="mono">{coordinates(place)}</span>
                    <External />
                  </a>
                </p>
              )}

              {metrics && (
                <>
                  <div className={styles.share}>
                    <span className={styles.shareLabel}>{d.share}</span>
                    <span className={`${styles.pct} mono`}>{(metrics.crack_share * 100).toFixed(1)}%</span>
                  </div>

                  {/* how much of the cracks is of each width, and so at each damage level: one bar, split in three */}
                  <div className={styles.levels}>
                    <span className={styles.levelsLabel}>{d.byWidth}</span>
                    <span className={styles.split} aria-hidden>
                      {LEVELS.map((level) => (
                        <i key={level} data-level={level} style={{ flexGrow: metrics.levels[level] }} />
                      ))}
                    </span>
                    <ul className={styles.legend}>
                      {LEVELS.map((level) => (
                        <li key={level} data-level={level}>
                          <span className={styles.levelName}>
                            {d.levels[level]} <span className="mono">{Math.round(100 * metrics.levels[level])}%</span>
                          </span>
                          <span>{d.ranges(WIDEST_MM.low, WIDEST_MM.medium)[level]}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <dl className={styles.measures} aria-label={d.measuresLabel(chosen)}>
                    <div>
                      <dt>{d.measures.length}</dt>
                      <dd className="mono">
                        <Measure value={metrics.length_m.toFixed(1)} unit="m" />
                      </dd>
                    </div>
                    <div>
                      <dt>{d.measures.area}</dt>
                      <dd className="mono">
                        <Measure value={metrics.crack_m2.toFixed(2)} unit="m²" />
                      </dd>
                    </div>
                    <div>
                      <dt>{d.measures.width}</dt>
                      <dd className="mono">
                        <Measure value={metrics.opening_mm.toFixed(1)} unit="mm" />
                      </dd>
                    </div>
                    <div>
                      <dt>{d.measures.surface}</dt>
                      <dd className="mono">
                        <Measure value={metrics.surface_m2.toFixed(1)} unit="m²" />
                      </dd>
                    </div>
                  </dl>
                </>
              )}

              <Link href={`/viewer/${chosen}`} className={`${ui.primary} ${styles.open}`}>
                <Cube />
                {d.open(chosen)}
                <ArrowRight />
              </Link>
              <p className={styles.size}>{d.size(megabytes(section.bytes))}</p>
            </div>
          </section>


          <ol className={styles.row} aria-label={d.rowLabel} data-on={highlight}>
            {sections.map((s) => (
              <li key={s.n}>
                <button
                  type="button"
                  className={styles.thumb}
                  aria-label={name(s.n)}
                  aria-pressed={s.n === chosen}
                  data-pointed={s.n === pointed}
                  onClick={() => choose(s.n)}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setPointed(s.n)}
                  onPointerLeave={() => setPointed(null)}
                >
                  {[false, true].map((cracks) => (
                    <Image
                      key={String(cracks)}
                      src={picture(s.n, cracks)}
                      alt=""
                      fill
                      sizes="(min-width: 981px) 96px, 25vw"
                      className={cracks ? `${styles.img} ${styles.on}` : styles.img}
                    />
                  ))}
                  <span className="mono" aria-hidden>
                    {pad2(s.n)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div className={styles.panels}>
          <section className={`${styles.panel} lg-thick`} aria-labelledby="demo-table">
            <h2 id="demo-table" className={styles.panelTitle}>
              {d.tableTitle}
            </h2>
            <SectionTable
              sections={sections}
              chosen={chosen}
              pointed={pointed}
              onChoose={choose}
              onPoint={setPointed}
              names={d.columns}
              nameOf={name}
              levels={d.levels}
              openLabel={d.open}
              sortLabel={d.sortBy}
            />
          </section>
          <section className={`${styles.panel} lg-thick`} aria-labelledby="demo-charts">
            <div className={styles.panelHead}>
              <h2 id="demo-charts" className={styles.panelTitle}>
                {d.chartsTitle}
              </h2>
              <p className={styles.key}>{d.chartsNote}</p>
            </div>
            <SectionCharts
              sections={sections}
              chosen={chosen}
              pointed={pointed}
              onChoose={choose}
              onPoint={setPointed}
              names={d.charts}
              nameOf={name}
            />
          </section>
        </div>

        <p className={styles.note}>
          {d.severityNote(WIDEST_MM.low, WIDEST_MM.medium)}{" "}
          <a href={MANUAL_URL} target="_blank" rel="noreferrer">
            {d.manual}
            <External />
          </a>
        </p>
        <p className={styles.note}>
          {t.viewer.measureNote} {d.caption}
        </p>
      </div>
    </div>
  );
}
