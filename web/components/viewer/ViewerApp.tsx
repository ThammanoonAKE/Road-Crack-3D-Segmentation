"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Collapse, Expand, External, Mark, Reset, Rotate, Sliders } from "../Icons";
import { LangSwitch } from "../LangSwitch";
import { Segmented } from "../Segmented";
import { useLang } from "../LangProvider";
import {
  MAX_CRACK_SHARE,
  SECTIONS,
  coordinates,
  getMetrics,
  getPlace,
  getSection,
  mapLink,
  megabytes,
  pad2,
  share,
} from "@/lib/sections";
import { LEVELS, WIDEST_MM } from "@/lib/severity";
import { SplatController, hasWebGL2, type CrackLine, type Stage } from "@/lib/splat-controller";
import { surveyOf } from "@/lib/surveys";
import { Severity } from "../demo/Severity";
import { COMMAND_BAR_FOOT, GLASS_RAIL, SHEET_ROWS, useDock } from "../threeui/useDock";
import "../threeui/animated-top-dock.css";
import ui from "../ui.module.css";
import styles from "./ViewerApp.module.css";

type Status = Stage | "error" | "nowebgl";

// The supersampling the visitor last chose, kept while they move between sections.
let chosenSs: number | null = null;

export function ViewerApp({ n }: { n: number }) {
  const section = getSection(n)!;
  const metrics = getMetrics(n);
  const place = getPlace(n); // where the section is on the road; the row opens a street map
  const { t, lang } = useLang();
  // the docks (components/threeui): the toolbar is the command bar at the foot of the screen, the sections a glass rail
  const toolDock = useRef<HTMLDivElement>(null);
  const sectionDock = useRef<HTMLDivElement>(null);
  useDock(toolDock, COMMAND_BAR_FOOT, lang);
  useDock(sectionDock, GLASS_RAIL);
  const v = t.viewer;
  const router = useRouter();

  const app = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const ctrl = useRef<SplatController | null>(null);

  const [status, setStatus] = useState<Status>("download");
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [highlight, setHighlight] = useState(true);
  const [strength, setStrength] = useState(0.8);
  const [dim, setDim] = useState(false); // the road keeps its own brightness until the visitor asks for it dimmed
  const [autoRotate, setAutoRotate] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [info, setInfo] = useState({ ss: 1, options: [1], gpu: "" });
  const [byLevel, setByLevel] = useState(false); // the cracks are coloured by level, and a line can be chosen
  const [line, setLine] = useState<CrackLine | null>(null); // the crack line the visitor chose
  const press = useRef({ x: 0, y: 0, at: 0 });

  // On a phone the panel starts closed: the reconstruction comes first.
  useEffect(() => {
    if (window.matchMedia("(max-width: 860px)").matches) setPanelOpen(false);
  }, []);

  // Create the viewer for this section; dispose it when the route is left or hidden.
  useEffect(() => {
    const root = stage.current;
    if (!root) return;
    if (!hasWebGL2()) {
      setStatus("nowebgl");
      return;
    }
    const c = new SplatController();
    ctrl.current = c;
    let live = true;
    setStatus("download");
    setPercent(0);
    c.load(
      root,
      n,
      (s, p) => {
        if (!live) return;
        setStatus(s);
        setPercent(p);
      },
      chosenSs,
    )
      .then(() => {
        if (!live) return;
        setInfo({ ss: c.info.ss, options: c.info.options, gpu: c.info.gpu });
        setByLevel(c.hasLines);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      });
    return () => {
      live = false;
      c.dispose();
      if (ctrl.current === c) ctrl.current = null;
    };
  }, [n, attempt]);

  // For automated screenshots (web/tools/page_shot.py --ready).
  useEffect(() => {
    (window as { splatReady?: boolean }).splatReady = status === "ready";
  }, [status]);

  useEffect(() => {
    if (status === "ready") ctrl.current?.setHighlight(highlight ? strength : 0, highlight && dim);
  }, [status, highlight, strength, dim]);

  useEffect(() => {
    if (status === "ready") ctrl.current?.setAutoRotate(autoRotate);
  }, [status, autoRotate]);

  // A press that is let go where it began chooses the crack line under it (a drag turns the view instead).
  const choose = (found: { id: number; line: CrackLine } | null) => {
    ctrl.current?.choose(found ? found.id : -1);
    setLine(found ? found.line : null);
  };
  const onPress = (e: React.PointerEvent) => {
    press.current = { x: e.clientX, y: e.clientY, at: e.timeStamp };
  };
  const onRelease = (e: React.PointerEvent) => {
    const began = press.current;
    if (e.button !== 0 || !highlight || !byLevel) return;
    if (Math.hypot(e.clientX - began.x, e.clientY - began.y) > 6 || e.timeStamp - began.at > 600) return;
    choose(ctrl.current?.pick(e.clientX, e.clientY) ?? null);
  };

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === app.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const pickSs = (value: string) => {
    const ss = Number(value);
    chosenSs = ss;
    ctrl.current?.setSupersampling(ss);
    setInfo((i) => ({ ...i, ss }));
  };

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else app.current?.requestFullscreen().catch(() => {});
  }, []);

  // Shortcuts: arrows orbit and tilt, +/- zoom, C highlight, R reset, A auto-rotate, F full screen, 1–8 section.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      const c = ctrl.current;
      if (k === "arrowleft") c?.nudge(-6, 0);
      else if (k === "arrowright") c?.nudge(6, 0);
      else if (k === "arrowup") c?.nudge(0, 4);
      else if (k === "arrowdown") c?.nudge(0, -4);
      else if (k === "+" || k === "=") c?.nudge(0, 0, 0.9);
      else if (k === "-" || k === "_") c?.nudge(0, 0, 1.1);
      else if (k === "escape") choose(null);
      else if (k === "c") setHighlight((h) => !h);
      else if (k === "r") c?.resetView();
      else if (k === "a") setAutoRotate((a) => !a);
      else if (k === "f") toggleFullscreen();
      else if (/^[1-8]$/.test(k) && Number(k) !== n) router.push(`/viewer/${k}`);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n, router, toggleFullscreen]);

  const mb = megabytes(section.bytes);
  const survey = surveyOf(n);
  const back = survey ? `/demo/${survey.id}#${n}` : "/demo"; // the survey's page, at this section
  const pct = share(section) * 100;
  const ready = status === "ready";

  // The sheet's rows are a glass rail of their own (components/threeui): the row under the mouse grows and leans out
  // to the left, into the scene. Made anew when the rows change: the language, the section, and the reconstruction
  // being ready, when the render choice takes the place of a dash.
  const panelDock = useRef<HTMLDivElement>(null);
  useDock(panelDock, SHEET_ROWS, `${lang} ${n} ${ready} ${byLevel}`);

  return (
    <div ref={app} className={`${styles.app} atd-scale`} data-panel={panelOpen} data-dock-frame>
      <div
        ref={stage}
        className={styles.stage}
        aria-label={v.stage(n)}
        role="img"
        onPointerDown={onPress}
        onPointerUp={onRelease}
      />

      <header className={styles.top}>
        <Link href={back} className={`${styles.back} lg-clear`} aria-label={v.back} data-lit="button">
          <ArrowLeft />
          <Mark className={styles.mark} />
        </Link>
        <LangSwitch className={styles.lang} />
      </header>

      {/* the sections, down a glass rail at the left edge: the number under the mouse and its neighbours grow */}
      <nav className={`${styles.sections} atd-glass__rail`} aria-label={v.sectionNav} data-lit="card">
        <div ref={sectionDock} className="atd-glass__dock" data-dock-state="idle" data-dock-max="0.00">
          {SECTIONS.map((s) => (
            <Link
              key={s.n}
              href={`/viewer/${s.n}`}
              className="atd-glass__item mono"
              data-dock-item
              aria-current={s.n === n ? "page" : undefined}
              aria-label={`${v.section} ${s.n}`}
            >
              {/* the round button itself: the dock grows the item's box, and this circle is magnified in it */}
              <span className={styles.sectionDot} data-lit={s.n === n ? "button" : undefined}>
                {pad2(s.n)}
              </span>
            </Link>
          ))}
        </div>
      </nav>

      <aside id="viewer-panel" className={`${styles.panel} lg-thick`} data-open={panelOpen} aria-label={v.data} data-lit="card">
        {/* the sheet's content scrolls inside it, so the sheet clips nothing round it (its liquid-metal light) */}
        <div ref={panelDock} className={styles.panelScroll} data-dock-state="idle" data-dock-max="0.00">
        <div className={styles.panelHead}>
          <p className={`${styles.code} mono`}>SEC-{pad2(n)}</p>
          <h1 className={styles.title}>
            {v.section} {n}
          </h1>
        </div>

        <dl className={styles.group}>
          <div data-dock-item>
            <dt>{v.crack}</dt>
            <dd className="mono">
              <span className={styles.meter} aria-hidden>
                <span style={{ width: `${(100 * share(section)) / MAX_CRACK_SHARE}%` }} />
              </span>
              {pct.toFixed(1)}%
            </dd>
          </div>
          <div data-dock-item>
            <dt>{v.gaussians}</dt>
            <dd className="mono">{section.gaussians.toLocaleString("en-US")}</dd>
          </div>
          {place && (
            <div data-dock-item>
              <dt>{v.position}</dt>
              <dd className="mono">
                <a href={mapLink(place)} className={styles.place} target="_blank" rel="noreferrer">
                  {coordinates(place)}
                  <External />
                </a>
              </dd>
            </div>
          )}
          <div className={styles.quality} data-dock-item>
            <dt>{v.render}</dt>
            <dd className="mono" title={info.gpu}>
              {!ready ? (
                "—"
              ) : info.options.length > 1 ? (
                <Segmented
                  label={v.render}
                  value={String(info.ss)}
                  onChange={pickSs}
                  options={info.options.map((o) => ({ value: String(o), label: `${o}×` }))}
                />
              ) : (
                `${info.ss}×`
              )}
            </dd>
          </div>
        </dl>

        {metrics && (
          <div className={styles.measure}>
            <dl className={styles.group}>
              <div data-dock-item>
                <dt>{v.surfaceArea}</dt>
                <dd className="mono">{metrics.surface_m2.toFixed(1)} m²</dd>
              </div>
              <div data-dock-item>
                <dt>{v.crackArea}</dt>
                <dd className="mono">
                  {metrics.crack_m2.toFixed(2)} m² · {(metrics.crack_share * 100).toFixed(1)}%
                </dd>
              </div>
              <div data-dock-item>
                <dt>{v.crackLength}</dt>
                <dd className="mono">{metrics.span_m.toFixed(1)} m</dd>
              </div>
              <div data-dock-item>
                <dt>{v.crackWidth}</dt>
                <dd className="mono">{metrics.opening_mm.toFixed(1)} mm</dd>
              </div>
              <div data-dock-item>
                <dt>{v.crackDepth}</dt>
                <dd className="mono">{metrics.depth_mm.toFixed(1)} mm</dd>
              </div>
            </dl>
            <p className={styles.note}>{v.measureNote}</p>
          </div>
        )}

        <div className={styles.group}>
          <button
            type="button"
            role="switch"
            aria-checked={highlight}
            className={styles.row}
            data-dock-item
            onClick={() => setHighlight((h) => !h)}
            disabled={!ready}
          >
            <span className={styles.rowLabel}>
              <span className={styles.swatch} data-levels={byLevel} aria-hidden />
              {v.highlight}
            </span>
            <span className={ui.switch} aria-hidden data-grow />
          </button>
          {byLevel && (
            <ul className={styles.legend} aria-label={v.legend}>
              {LEVELS.map((level) => (
                <li key={level} data-level={level}>
                  <span>{t.demo.levels[level]}</span>
                  <span>{t.demo.ranges(WIDEST_MM.low, WIDEST_MM.medium)[level]}</span>
                </li>
              ))}
            </ul>
          )}
          <label className={styles.range} data-dock-item>
            <span>{v.strength}</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={strength}
              disabled={!ready || !highlight}
              onChange={(e) => setStrength(Number(e.target.value))}
              style={{ "--pct": `${((strength - 0.2) / 0.8) * 100}%` } as React.CSSProperties}
            />
            <span className="mono">{Math.round(strength * 100)}%</span>
          </label>
          <button
            type="button"
            role="switch"
            aria-checked={dim}
            className={styles.row}
            data-dock-item
            onClick={() => setDim((d) => !d)}
            disabled={!ready || !highlight}
          >
            <span className={styles.rowLabel}>
              <span className={`${styles.swatch} ${styles.swatchDim}`} aria-hidden />
              {v.dim}
            </span>
            <span className={ui.switch} aria-hidden data-grow />
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={autoRotate}
            className={styles.row}
            data-dock-item
            onClick={() => setAutoRotate((a) => !a)}
            disabled={!ready}
          >
            <span className={styles.rowLabel}>
              <Rotate />
              {v.autoRotate}
            </span>
            <span className={ui.switch} aria-hidden data-grow />
          </button>
        </div>

        <dl className={`${styles.group} ${styles.keys}`}>
          <div data-dock-item>
            <dt>
              <kbd>←</kbd>
              <kbd>→</kbd>
              <kbd>↑</kbd>
              <kbd>↓</kbd>
            </dt>
            <dd>{v.orbitKeys}</dd>
          </div>
          <div data-dock-item>
            <dt>
              <kbd>+</kbd>
              <kbd>−</kbd>
            </dt>
            <dd>{v.zoomKeys}</dd>
          </div>
          <div data-dock-item>
            <dt>
              <kbd>1</kbd>–<kbd>8</kbd>
            </dt>
            <dd>{v.sectionKeys}</dd>
          </div>
        </dl>
        </div>
      </aside>

      {/* the command bar at the foot of the screen: the tool under the mouse and its neighbours grow, and rise */}
      <div className={`${styles.toolbar} atd-modern__bar`} role="toolbar" aria-label={v.controls} data-lit="card">
        <div ref={toolDock} className="atd-modern__dock" data-dock-state="idle" data-dock-max="0.00">
          <button
            type="button"
            className={`${styles.tool} atd-modern__item`}
            data-dock-item
            aria-pressed={highlight}
            data-accent
            onClick={() => setHighlight((h) => !h)}
            disabled={!ready}
            title={`${v.highlight} (C)`}
          >
            <span className={styles.toolSwatch} data-levels={byLevel} aria-hidden />
            <span className={styles.toolText}>{v.highlight}</span>
          </button>
          <button
            type="button"
            className={`${styles.tool} atd-modern__item`}
            data-dock-item
            aria-pressed={autoRotate}
            onClick={() => setAutoRotate((a) => !a)}
            disabled={!ready}
            aria-label={v.autoRotate}
            title={`${v.autoRotate} (A)`}
          >
            <Rotate />
          </button>
          <button
            type="button"
            className={`${styles.tool} atd-modern__item`}
            data-dock-item
            onClick={() => ctrl.current?.resetView()}
            disabled={!ready}
            aria-label={v.reset}
            title={`${v.reset} (R)`}
          >
            <Reset />
          </button>
          <button
            type="button"
            className={`${styles.tool} atd-modern__item`}
            data-dock-item
            onClick={toggleFullscreen}
            aria-label={fullscreen ? v.exitFullscreen : v.fullscreen}
            title={`${fullscreen ? v.exitFullscreen : v.fullscreen} (F)`}
          >
            {fullscreen ? <Collapse /> : <Expand />}
          </button>
          <span className={styles.divider} aria-hidden />
          <button
            type="button"
            className={`${styles.tool} atd-modern__item`}
            data-dock-item
            aria-expanded={panelOpen}
            aria-controls="viewer-panel"
            onClick={() => setPanelOpen((o) => !o)}
            aria-label={panelOpen ? v.hidePanel : v.showPanel}
            title={panelOpen ? v.hidePanel : v.showPanel}
          >
            <Sliders />
          </button>
        </div>
      </div>

      <p className={`${styles.hint} lg-clear`}>
        {v.hint}
        {byLevel && highlight && ` · ${v.lineHint}`}
      </p>

      {/* the chosen crack line: its level, and how wide, deep and long it is */}
      {line && highlight && (
        <section className={`${styles.line} lg-thick`} aria-label={v.line} aria-live="polite" data-lit="card">
          <div className={styles.lineHead}>
            <Severity level={line.level} label={t.demo.levels[line.level]} />
            <button type="button" className={styles.lineClose} onClick={() => choose(null)} aria-label={v.lineClose}>
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="m4 4 8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
          <dl className={styles.lineFigures}>
            <div>
              <dt>{v.lineWidth}</dt>
              {/* the measuring grid is 1 mm fine: a crack with no core that it can find is narrower than that */}
              <dd className="mono" title={line.opening_mm < 1 ? v.lineFine : undefined}>
                {line.opening_mm < 1 ? "< 1" : line.opening_mm.toFixed(1)} <small>mm</small>
              </dd>
            </div>
            <div>
              <dt>{v.lineDepth}</dt>
              <dd className="mono">
                {line.depth_mm.toFixed(1)} <small>mm</small>
              </dd>
            </div>
            <div>
              <dt>{v.lineLength}</dt>
              <dd className="mono">
                {line.length_m >= 1 ? line.length_m.toFixed(2) : (line.length_m * 100).toFixed(0)}{" "}
                <small>{line.length_m >= 1 ? "m" : "cm"}</small>
              </dd>
            </div>
          </dl>
          <p className={styles.lineNote}>{v.lineNote}</p>
        </section>
      )}

      {(status === "download" || status === "prepare") && (
        <div className={styles.overlay} role="status" aria-live="polite">
          <div className={`${styles.loader} lg`}>
            <p className={`${styles.code} mono`}>SEC-{pad2(n)}</p>
            <p className={styles.loadTitle}>{status === "download" ? v.downloading : v.preparing}</p>
            <div className={styles.progress} data-indeterminate={status === "prepare"}>
              <span style={{ width: `${status === "download" ? percent : 100}%` }} />
            </div>
            <p className={`${styles.loadFigures} mono`}>
              {status === "download"
                ? `${Math.round(percent)}% · ${Math.round((percent / 100) * mb)} / ${mb} MB`
                : `${mb} MB`}
            </p>
            <p className={styles.slow}>{v.slow(mb)}</p>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className={styles.overlay} role="alert">
          <div className={`${styles.loader} lg`}>
            <p className={styles.loadTitle}>{v.errorTitle(n)}</p>
            <p className={styles.slow}>{v.errorBody}</p>
            {error && <p className={`${styles.errorCode} mono`}>{error}</p>}
            <button type="button" className={ui.primary} onClick={() => setAttempt((a) => a + 1)}>
              {v.retry}
            </button>
          </div>
        </div>
      )}

      {status === "nowebgl" && (
        <div className={styles.overlay} role="alert">
          <div className={`${styles.loader} lg`}>
            <p className={styles.slow}>{v.noWebgl}</p>
          </div>
        </div>
      )}
    </div>
  );
}
