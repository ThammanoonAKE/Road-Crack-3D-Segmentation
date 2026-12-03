"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CanvasBoundary } from "./CanvasBoundary";
import { CompareSlider } from "./CompareSlider";
import { External } from "./Icons";
import { useLang } from "./LangProvider";
import ui from "./ui.module.css";
import styles from "./Method.module.css";

// the public repository, where the scripts for every stage are (also linked from the footer)
const REPO = process.env.NEXT_PUBLIC_REPO_URL;

// three.js and the points load after the page is interactive, and only in the browser
const MethodStage = dynamic(() => import("./MethodStage"), { ssr: false });

const STILL = "(prefers-reduced-motion: reduce)";
// As in Method.module.css: on a screen this large the scene and the step's text share one window that is held in
// view. On a smaller one the scene is held above the steps, which scroll beneath it as cards.
const WINDOW = "(min-width: 981px) and (min-height: 561px)";
// As in Method.module.css: before the first step and after the last, the window is held for this much of a step's
// share with nothing moving, so the bars are seen empty, and seen full, before the window scrolls on.
const REST = 0.2;
const watchMotion = (changed: () => void) => {
  const query = window.matchMedia(STILL);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** The stage moves, stands still for visitors who asked for less motion, and is left out to save data. */
const stageKind = () =>
  (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    ? "none"
    : window.matchMedia(STILL).matches
      ? "still"
      : "live";

export function Method() {
  const { t } = useLang();
  const m = t.method;
  const track = useRef<HTMLDivElement>(null);
  const held = useRef<HTMLDivElement>(null); // the window
  const frame = useRef<HTMLDivElement>(null); // the scene's own frame
  const list = useRef<HTMLOListElement>(null);
  const [step, setStep] = useState(0);
  const scrub = useRef(0); // the step and how far through it the page has scrolled: what the scene is drawn at
  // null on the server and until hydration: the frame is there, dark, so nothing moves when the scene loads
  const kind = useSyncExternalStore(watchMotion, stageKind, () => null);
  const [failed, setFailed] = useState(false);
  const staged = kind !== "none" && !failed;

  // Which step is shown, and how far through it the scroll is. That place (2.4 = 40% of the way through the third
  // step) fills the bar above the text (--p) and drives the scene, forwards and backwards.
  //   - In the window, the scroll past it is shared equally among the steps, with a rest before the first and
  //     after the last. Nothing fills until the window is held, and it is not let go until every bar is full
  //     (scrolling back: until every bar is empty), so the steps are never left half way.
  //   - With the scene above the cards, a step lasts from its card passing a line, part of the way down what the
  //     scene leaves free, until the next card does.
  useEffect(() => {
    if (!staged || !list.current) return;
    const rows = Array.from(list.current.children);
    let queued = 0;
    const measure = () => {
      queued = 0;
      if (!track.current || !held.current || !frame.current) return;
      let place = 0;
      if (window.matchMedia(WINDOW).matches) {
        const top = parseFloat(getComputedStyle(held.current).top) || 0;
        const share = Math.max(1, (track.current.offsetHeight - held.current.offsetHeight) / (rows.length + 2 * REST));
        const passed = top - track.current.getBoundingClientRect().top; // below 0 until the window is held
        place = passed / share - REST;
      } else {
        const stage = frame.current.getBoundingClientRect();
        const line = stage.bottom + (window.innerHeight - stage.bottom) * 0.45;
        let reading = 0;
        rows.forEach((row, i) => {
          if (row.getBoundingClientRect().top <= line) reading = i;
        });
        const card = rows[reading].getBoundingClientRect();
        const next = rows[reading + 1]?.getBoundingClientRect().top ?? card.bottom;
        place = reading + Math.min(0.999, Math.max(0, (line - card.top) / Math.max(1, next - card.top)));
      }
      place = Math.min(rows.length, Math.max(0, place));
      scrub.current = place;
      held.current.style.setProperty("--p", place.toFixed(3));
      setStep(Math.min(rows.length - 1, Math.floor(place)));
    };
    const queue = () => {
      queued ||= requestAnimationFrame(measure);
    };
    queue();
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    return () => {
      cancelAnimationFrame(queued);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
    };
  }, [staged]);

  /** In the window, scrolls to the start of a step's share. */
  const go = (to: number) => {
    if (!staged || !track.current || !held.current || !window.matchMedia(WINDOW).matches) return;
    const top = parseFloat(getComputedStyle(held.current).top) || 0;
    const share = (track.current.offsetHeight - held.current.offsetHeight) / (m.steps.length + 2 * REST);
    window.scrollTo({
      top: track.current.getBoundingClientRect().top + window.scrollY - top + (REST + to) * share + 4,
      behavior: kind === "still" ? "auto" : "smooth",
    });
  };

  return (
    <section id="method" className={ui.section} aria-labelledby="method-title">
      <div className={ui.wrap}>
        <div className={ui.head}>
          <p className={ui.kicker} data-reveal="left">{m.kicker}</p>
          <h2 id="method-title" className={ui.title} data-reveal="blur" style={{ "--i": 1 } as React.CSSProperties}>
            {m.title}
          </h2>
          <p className={ui.lead} data-reveal="up" style={{ "--i": 2 } as React.CSSProperties}>{m.lead}</p>
          {REPO && (
            <a
              href={REPO}
              className={`${ui.secondary} lg-clear ${styles.repo}`}
              target="_blank"
              rel="noreferrer"
              data-reveal="up"
              style={{ "--i": 3 } as React.CSSProperties}
            >
              {m.repo}
              <External />
            </a>
          )}
        </div>

        <div ref={track} className={styles.track} data-staged={staged}>
          <div ref={held} className={`${styles.window} lg-thick lift`}>
            {staged && (
              <div className={styles.stage} aria-hidden>
                <div ref={frame} className={`${styles.frame} lg`}>
                  <div className={styles.screen}>
                    {kind && (
                      <CanvasBoundary onError={() => setFailed(true)}>
                        <MethodStage
                          step={step}
                          scrub={scrub}
                          still={kind === "still"}
                          code={m.steps[step].code}
                          highlightLabel={t.hero.views.highlight}
                          onError={() => setFailed(true)}
                        />
                      </CanvasBoundary>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className={styles.panel}>
              {/* the steps as equal parts of a bar: the one being shown fills as the page scrolls */}
              <div className={styles.rail} role="group" aria-label={m.title}>
                {m.steps.map((row, i) => (
                  <button
                    key={row.code}
                    type="button"
                    className={styles.tick}
                    style={{ "--n": i } as React.CSSProperties}
                    aria-label={`${i + 1}. ${row.title}`}
                    aria-current={i === step ? "step" : undefined}
                    onClick={() => go(i)}
                  >
                    <span className="mono">{String(i + 1).padStart(2, "0")}</span>
                    <i />
                  </button>
                ))}
              </div>

              <ol ref={list} className={styles.list}>
                {m.steps.map((row, i) => (
                  <li
                    key={row.code}
                    className={`${styles.step} lg-thick lift`}
                    data-reveal="right"
                    data-reading={staged ? i === step : undefined}
                    data-side={i < step ? "before" : i > step ? "after" : undefined}
                    // a control reached with the keyboard in a step that is not showing brings its step up
                    onFocus={() => {
                      if (i !== step) go(i);
                    }}
                  >
                    <span className={`${styles.icon} mono`} data-pop aria-hidden>
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className={styles.text}>
                      <div className={styles.rowHead}>
                        <h3 className={styles.stepTitle}>{row.title}</h3>
                        <span className={`${styles.code} mono`}>{row.code}</span>
                      </div>
                      <p className={styles.body}>{row.body}</p>
                      {row.code === "DIFIX3D+" && (
                        <div className={`${styles.media} ${styles.compare}`}>
                          <CompareSlider
                            before="/media/difix/before.webp"
                            after="/media/difix/after.webp"
                            width={962}
                            height={496}
                            beforeLabel={m.before}
                            afterLabel={m.after}
                            label={m.compareLabel}
                            hint={m.compareHint}
                          />
                          <p className={styles.caption}>{m.compareCaption}</p>
                        </div>
                      )}
                      {row.code === "DEEPCRACK" && (
                        <figure className={styles.media}>
                          <Image
                            src="/media/crack_labels_hole6.jpg"
                            alt={m.labelsCaption}
                            width={1280}
                            height={337}
                            sizes="(min-width: 1100px) 680px, 100vw"
                            className={styles.figureImg}
                          />
                          <figcaption className={styles.caption}>{m.labelsCaption}</figcaption>
                        </figure>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
