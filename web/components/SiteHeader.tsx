"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Cube, Mark } from "./Icons";
import { useLang } from "./LangProvider";
import { LangSwitch } from "./LangSwitch";
import styles from "./SiteHeader.module.css";

export function SiteHeader() {
  const { t } = useLang();
  const [scrolled, setScrolled] = useState(false);
  const here = usePathname();

  // The bar tightens once the page scrolls, as iOS bars do.
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header className={styles.header} data-scrolled={scrolled}>
      <div className={`${styles.bar} lg`}>
        <Link href="/" className={styles.brand} aria-label={t.nav.home}>
          <Mark className={styles.mark} />
          <span className={styles.name}>Road Crack 3D</span>
        </Link>
        <nav className={styles.nav} aria-label={t.nav.primary}>
          {/* from the home page these only scroll; from the other pages they go back to it */}
          <Link href="/#method">{t.nav.method}</Link>
          <Link href="/#edge">{t.nav.edge}</Link>
          <Link href="/#model">{t.nav.model}</Link>
          {/* a plain link: /detect is loaded as a document so that its own response headers apply */}
          <a href="/detect">{t.nav.detect}</a>
        </nav>
        <LangSwitch className={styles.lang} />
        {/* the eight sections, and from there the 3D viewer */}
        <Link href="/demo" className={styles.cta} aria-current={here?.startsWith("/demo") ? "page" : undefined}>
          <Cube />
          <span>{t.nav.demo}</span>
        </Link>
      </div>
    </header>
  );
}
