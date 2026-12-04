import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { MARK } from "#/lib/brand";
import { SECTIONS } from "#/lib/sections";
import type { Shell } from "#/model";
import { SiteSearch } from "./Search";
import { SiteLink } from "./SiteLink";
import { ThemeChoice } from "./ThemeToggle";

export function Header({ shell }: { shell: Shell }) {
  const path = useLocation({ select: (l) => l.pathname });
  const menu = useRef<HTMLDetailsElement>(null);
  // the menu closes when the reader has gone where it sent them
  useEffect(() => {
    if (path && menu.current) menu.current.open = false;
  }, [path]);
  // and when they press Escape, or anywhere outside it
  useEffect(() => {
    const close = (e: KeyboardEvent | MouseEvent) => {
      const m = menu.current;
      if (!m?.open) return;
      if (e instanceof KeyboardEvent ? e.key !== "Escape" : e.target instanceof Node && m.contains(e.target)) return;
      m.open = false;
      if (e instanceof KeyboardEvent) m.querySelector("summary")?.focus();
    };
    document.addEventListener("keydown", close);
    document.addEventListener("click", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("click", close);
    };
  }, []);
  const current = (href: string) => (path.startsWith(href) ? "page" : undefined);
  return (
    <header className="top">
      <div className="wrap">
        <SiteLink className="mark" href="/">
          {/* the two-leaf mark, site/BRAND.md */}
          <svg viewBox="10 14 44 40" aria-hidden="true" focusable="false">
            <path fillRule="evenodd" d={MARK} />
          </svg>
          <span className="full">{shell.name}</span>
          <span className="short">PFP</span>
        </SiteLink>
        {/* the schema version, where a reader looks first, and what changed in it */}
        <SiteLink className="ver" href="/changelog/">
          <span>v{shell.schemaVersion}</span>
          <span className="unseen">, the changelog</span>
        </SiteLink>
        <nav className="nav-wide" aria-label="Main">
          {shell.nav.map(([label, href, onNarrow]) => (
            <SiteLink key={href} href={href} className={onNarrow ? undefined : "d"} aria-current={current(href)}>
              {label}
            </SiteLink>
          ))}
          <a href={shell.repo} rel="noopener" className="d">
            GitHub
          </a>
        </nav>
        {/* the search, beside the links on a wide screen; "/" brings it from anywhere */}
        <SiteSearch id="search-top" hint />
        <ThemeChoice />
        {/* On a narrow screen the header has room for two links, so every section is in a menu, with the theme. It is a
            disclosure, so it opens without scripts. */}
        <details className="nav-menu" ref={menu}>
          <summary>Menu</summary>
          <div className="nav-sheet">
            {/* on a narrow screen the search is the first thing in the menu */}
            <SiteSearch id="search-menu" />
            <nav aria-label="Every section">
              {SECTIONS.map(([name, links]) => (
                <div key={name}>
                  <p>{name}</p>
                  <ul>
                    {links.map(([label, href]) => (
                      <li key={href}>
                        <SiteLink href={href} aria-current={current(href)}>
                          {label}
                        </SiteLink>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
            <div className="nav-foot">
              <a href={shell.repo} rel="noopener">
                Source on GitHub
              </a>
              <ThemeChoice />
            </div>
          </div>
        </details>
      </div>
    </header>
  );
}
