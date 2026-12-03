"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mark } from "./Icons";
import { useLang } from "./LangProvider";
import { LangSwitch } from "./LangSwitch";
import { COMMAND_BAR, useDock } from "./threeui/useDock";
import "./threeui/animated-top-dock.css";
import styles from "./SiteHeader.module.css";

/** The home page's parts the bar leads to, in their order on the page. */
const PARTS = ["method", "edge", "model", "detect"] as const;
type Part = (typeof PARTS)[number];

/* the items' glyphs, on the command bar's 16-unit grid, drawn with its stroke */
const GLYPHS: Record<Part, ReactNode> = {
  // the method: steps joined one to the next
  method: (
    <>
      <circle cx="3" cy="8" r="1.5" />
      <circle cx="12.5" cy="3.5" r="1.5" />
      <circle cx="12.5" cy="12.5" r="1.5" />
      <path d="M4.5 7.3 11 4.2M4.5 8.7l6.5 3.1" />
    </>
  ),
  // Edge AI: a chip
  edge: (
    <>
      <rect x="4" y="4" width="8" height="8" rx="1.6" />
      <path d="M6.4 1.8V4M9.6 1.8V4M6.4 12v2.2M9.6 12v2.2M1.8 6.4H4M1.8 9.6H4M12 6.4h2.2M12 9.6h2.2" />
    </>
  ),
  // the model: layers
  model: (
    <>
      <path d="M8 1.9 14.4 5.6 8 9.3 1.6 5.6z" />
      <path d="m2.6 8 5.4 3.1L13.4 8M2.6 10.7 8 13.8l5.4-3.1" />
    </>
  ),
  // trying it: a photo
  detect: (
    <>
      <rect x="2" y="2.6" width="12" height="10.8" rx="2" />
      <circle cx="5.8" cy="6.2" r="1.2" />
      <path d="m2.4 12 3.8-3.6 2.6 2.4 2-1.8 2.8 2.6" />
    </>
  ),
};

/**
 * The site's bar: ThreeUI's command bar (components/threeui): the wordmark on the left, the dock of the home page's
 * parts in the middle, whose items grow under the mouse, and on the right the language switch and the way to the
 * demo. The dock marks where the visitor is: the part of the home page in the middle of the screen, or /detect.
 */
export function SiteHeader() {
  const { t, lang } = useLang();
  const here = usePathname();
  const dock = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState<Part | null>(null);
  useDock(dock, COMMAND_BAR, lang);
  useDock(actions, COMMAND_BAR, lang); // the language switch and the way to the demo grow as well

  // on the home page, the part that crosses the middle of the screen
  useEffect(() => {
    if (here !== "/") return;
    const crossing = new Set<string>();
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) crossing.add(e.target.id);
          else crossing.delete(e.target.id);
        }
        setInView([...PARTS].reverse().find((p) => crossing.has(p)) ?? null);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    for (const p of PARTS) {
      const el = document.getElementById(p);
      if (el) watch.observe(el);
    }
    return () => watch.disconnect();
  }, [here]);

  const current = (p: Part) =>
    here === "/" && inView === p ? "location" : p === "detect" && here === "/detect" ? "page" : undefined;
  const label: Record<Part, string> = { method: t.nav.method, edge: t.nav.edge, model: t.nav.model, detect: t.nav.detect };

  return (
    <header className={`${styles.header} atd-scale`}>
      <div className={`${styles.bar} atd-modern__bar`}>
        <Link href="/" className={`${styles.brand} atd-modern__brand`} aria-label={t.nav.home}>
          <Mark className={styles.mark} />
          <span className="atd-modern__word">Road Crack 3D</span>
        </Link>
        <nav ref={dock} className="atd-modern__dock" aria-label={t.nav.primary} data-dock-state="idle" data-dock-max="0.00">
          {PARTS.map((p) => {
            const inner = (
              <>
                <span className="atd-modern__icon" aria-hidden>
                  <svg viewBox="0 0 16 16">{GLYPHS[p]}</svg>
                </span>
                <span>{label[p]}</span>
              </>
            );
            // from the home page these only scroll; from the other pages they go back to it. /detect is a plain
            // link: it is loaded as a document so that its own response headers apply.
            return p === "detect" ? (
              <a key={p} href="/detect" className="atd-modern__item" data-dock-item aria-label={label[p]} aria-current={current(p)}>
                {inner}
              </a>
            ) : (
              <Link key={p} href={`/#${p}`} className="atd-modern__item" data-dock-item aria-label={label[p]} aria-current={current(p)}>
                {inner}
              </Link>
            );
          })}
        </nav>
        <div ref={actions} className={`${styles.actions} atd-modern__actions`} data-dock-state="idle" data-dock-max="0.00">
          {/* the dock grows this box, and the switch is magnified inside it as a whole, so that its round thumb
              stays round (grown by width and height apart, the switch would stretch it into an oval) */}
          <span className={styles.langItem} data-dock-item>
            <LangSwitch className={styles.lang} />
          </span>
          {/* the eight sections, and from there the 3D viewer */}
          <Link
            href="/demo"
            className="atd-modern__cta"
            data-dock-item
            aria-label={t.nav.demo}
            aria-current={here?.startsWith("/demo") ? "page" : undefined}
          >
            <span>{t.nav.demo}</span>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M3.2 8h9.1M8.6 4.3 12.4 8l-3.8 3.7" />
            </svg>
          </Link>
        </div>
      </div>
    </header>
  );
}
