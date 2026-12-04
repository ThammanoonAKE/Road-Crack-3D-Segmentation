"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "./Icons";
import { useLang } from "./LangProvider";
import ui from "./ui.module.css";
import styles from "./EdgeAI.module.css";

const ROWS = [
  { name: "PyTorch bf16", portrait: 19.1, landscape: 19.2, iou: null as string | null, accent: false },
  { name: "TensorRT BF16", portrait: 7.85, landscape: 7.78, iou: "0.995", accent: true },
  { name: "TensorRT NVFP4", portrait: 7.68, landscape: 7.63, iou: "0.93", accent: false },
];
const SCALE = 20; // ms at full bar width

export function EdgeAI() {
  const { t } = useLang();
  const e = t.edge;
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const held = useRef(false); // the visitor paused the clip: scrolling does not start it again

  // The clip plays while at least half of it is on screen and pauses when it scrolls away, unless the visitor
  // asked for reduced motion. The pause control is always there.
  useEffect(() => {
    const v = video.current;
    if (!v || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let showing = false;
    const seen = new IntersectionObserver(
      ([entry]) => {
        showing = entry.isIntersecting;
        if (!showing) v.pause();
        else if (!held.current) v.play().catch(() => {});
      },
      { threshold: 0.5 },
    );
    seen.observe(v);

    // The clip is started for a moment, off screen, a few seconds after the page opens, and put back at its
    // beginning. Started for the first time as it was scrolled to, its decoder and its first frames held the
    // page's scroll for three frames of 40 to 50 ms (a trace of Chrome scrolling the home page); started ahead,
    // that is spent while nothing moves, and the clip then starts under the wheel without a hitch (also when the
    // visitor reads the top of the page for half a minute first). Not on a connection asking for less data.
    let rest = 0;
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const warm = window.setTimeout(() => {
      if (saving || showing || !v.paused) return;
      v.play()
        .then(() => {
          rest = window.setTimeout(() => {
            if (showing) return;
            v.pause();
            v.currentTime = 0;
          }, 500);
        })
        .catch(() => {});
    }, 3500);
    return () => {
      seen.disconnect();
      window.clearTimeout(warm);
      window.clearTimeout(rest);
    };
  }, []);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    held.current = !v.paused;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  return (
    <section id="edge" className={ui.section} aria-labelledby="edge-title">
      <div className={ui.wrap}>
        <div className={ui.head}>
          <p className={ui.kicker} data-reveal="left">{e.kicker}</p>
          <h2 id="edge-title" className={ui.title} data-reveal="blur" style={{ "--i": 1 } as React.CSSProperties}>
            {e.title}
          </h2>
          <p className={ui.lead} data-reveal="up" style={{ "--i": 2 } as React.CSSProperties}>{e.lead}</p>
        </div>

        <div className={styles.grid}>
          <figure className={`${styles.player} lg lift`} data-reveal="left">
            <div className={styles.screen}>
              <video
                ref={video}
                className={styles.video}
                // ?v=2: browsers that fetched this address while it still served a Git LFS pointer keep that copy for a day
                src="/media/video/stream_walk.mp4?v=2"
                poster="/media/video/stream_walk.jpg"
                muted
                loop
                playsInline
                preload="metadata"
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                width={960}
                height={544}
              />
              <button
                type="button"
                className={`${styles.play} lg-clear`}
                onClick={toggle}
                aria-label={playing ? e.pause : e.play}
              >
                {playing ? <Pause /> : <Play />}
              </button>
            </div>
            <figcaption className={styles.caption}>{e.videoCaption}</figcaption>
          </figure>

          <div className={`${styles.stats} lg-thick lift`} data-reveal="right" style={{ "--i": 1 } as React.CSSProperties}>
            <table className={styles.table}>
              <caption className={styles.tableCaption}>{e.tableCaption}</caption>
              <thead>
                <tr>
                  <th scope="col">{e.backend}</th>
                  <th scope="col">{e.landscape}</th>
                  <th scope="col">{e.agreement}</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r, i) => (
                  <tr key={r.name} data-accent={r.accent} data-row style={{ "--i": i * 2 } as React.CSSProperties}>
                    <th scope="row">{r.name}</th>
                    <td>
                      <span className={`${styles.ms} mono`}>{r.landscape.toFixed(2)} ms</span>
                      <span className={styles.bar} aria-hidden>
                        <span data-grow style={{ width: `${(100 * r.landscape) / SCALE}%` }} />
                      </span>
                      <span className={`${styles.sub} mono`}>
                        {e.portrait}: {r.portrait.toFixed(2)} ms
                      </span>
                    </td>
                    <td className="mono">{r.iou ? e.iou(r.iou) : e.reference}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className={styles.notes}>
              <p>{e.note}</p>
              <p>{e.stability}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
