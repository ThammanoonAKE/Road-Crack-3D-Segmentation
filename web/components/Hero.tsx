"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { CanvasBoundary } from "./CanvasBoundary";
import { CrackTrace } from "./CrackTrace";
import { ArrowRight, Cube } from "./Icons";
import { useLang } from "./LangProvider";
import { Segmented } from "./Segmented";
import { lowPower } from "@/lib/low-power";
import ui from "./ui.module.css";
import styles from "./Hero.module.css";

type Mode = "model" | "trace" | "highlight";

// three.js and the point cloud load after the page is interactive, and only in the browser
const HeroCloud = dynamic(() => import("./HeroCloud"), { ssr: false });

const STILL = "(prefers-reduced-motion: reduce)";
const watchMotion = (changed: () => void) => {
  const query = window.matchMedia(STILL);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** The live point cloud is for visitors who have not asked for less motion or less data, and whose browser draws
 *  with the GPU; the rest get the photograph. (Drawn in software, lib/low-power.ts, the cloud's 180,000 points kept
 *  fourteen processor cores busy with the page at rest, measured with tools/site_perf.py --soft.) */
const heroKind = () =>
  window.matchMedia(STILL).matches ||
  (navigator as { connection?: { saveData?: boolean } }).connection?.saveData ||
  lowPower()
    ? "photo"
    : "cloud";

export function Hero() {
  const { t } = useLang();
  const [mode, setMode] = useState<Mode>("trace");
  const [run, setRun] = useState(0);
  // null on the server and until hydration: the stage stays dark, so the photograph never flashes before the cloud
  const kind = useSyncExternalStore(watchMotion, heroKind, () => null);
  const [failed, setFailed] = useState(false);
  const live = kind === "cloud" && !failed; // the cloud is mounted, though perhaps not drawn yet
  const photo = kind === "photo" || failed;

  const choose = (next: Mode) => {
    if (next === "trace") setRun((r) => r + 1); // replay the propagation each time the trace is shown
    setMode(next);
  };

  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <figure className={styles.stage} data-mode={mode} data-photo={photo}>
        <div className={styles.photo}>
          <Image src="/media/sections/hole_2_off.webp" alt="" fill preload sizes="100vw" className={styles.img} />
          <Image src="/media/sections/hole_2_on.webp" alt="" fill sizes="100vw" className={`${styles.img} ${styles.on}`} />
          {mode === "trace" && photo && <CrackTrace run={run} cover />}
          {live && (
            <CanvasBoundary onError={() => setFailed(true)}>
              <HeroCloud mode={mode} run={run} onError={() => setFailed(true)} />
            </CanvasBoundary>
          )}
          <div className={styles.shade} aria-hidden />
        </div>

        <div className={styles.overlay}>
          <div className={`${styles.card} lg-thick`}>
            <h1 id="hero-title" className={styles.title}>
              {t.hero.title}
            </h1>
            <p className={styles.lead}>{t.hero.lead}</p>
            <div className={styles.actions}>
              <Link href="/demo" className={ui.primary}>
                <Cube />
                {t.hero.primary}
              </Link>
              <a href="#method" className={`${ui.secondary} lg-clear`}>
                {t.hero.secondary}
                <ArrowRight />
              </a>
            </div>
          </div>

          <div className={styles.modes}>
            <Segmented
              label={t.hero.viewsLabel}
              value={mode}
              onChange={choose}
              options={(["model", "trace", "highlight"] as const).map((m) => ({ value: m, label: t.hero.views[m] }))}
            />
          </div>
        </div>
      </figure>

      <div className={styles.widgetsWrap}>
        <dl className={styles.widgets}>
          {t.figures.map((f, i) => (
            <div key={f.kind} className={`${styles.widget} lg lift`} data-reveal="zoom" style={{ "--i": i } as React.CSSProperties}>
              <dt className={styles.widgetKind}>{f.kind}</dt>
              <dd className={styles.widgetValue}>
                {f.value}
                {f.unit && <small>{f.unit}</small>}
              </dd>
              <dd className={styles.widgetLabel}>{f.label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
