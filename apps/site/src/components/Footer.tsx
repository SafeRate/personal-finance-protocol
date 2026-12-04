import { MARK } from "#/lib/brand";
import { SECTIONS } from "#/lib/sections";
import type { Shell } from "#/model";
import { SiteLink } from "./SiteLink";
import { ThemeChoice } from "./ThemeToggle";

/**
 * The foot of every page. On top, what the project is, beside every section in three lists, so the row spans the page.
 * Under a line, the small print: how settled the protocol is, the licenses, the page's forms for a machine, and the
 * theme.
 * `twin` is the address of the current page's markdown twin, when it has one.
 */
export function Footer({ shell, twin }: { shell: Shell; twin?: string }) {
  return (
    <footer className="site">
      <div className="wrap">
        <div className="footer-top">
          <div className="footer-about">
            {/* the horizontal lockup, as the header has it (site/BRAND.md, section 3) */}
            <SiteLink className="mark" href="/">
              <svg viewBox="10 14 44 40" aria-hidden="true" focusable="false">
                <path fillRule="evenodd" d={MARK} />
              </svg>
              {shell.name}
            </SiteLink>
            <p>{shell.about}</p>
            <p>
              <a href={shell.repo} rel="noopener">
                Source on GitHub
              </a>
            </p>
          </div>
          <nav className="footer-links" aria-label="Every section">
            {SECTIONS.map(([name, links]) => (
              <div key={name}>
                <p>{name}</p>
                <ul>
                  {links.map(([label, href]) => (
                    <li key={href}>
                      <SiteLink href={href}>{label}</SiteLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="footer-small">
          <p>
            <SiteLink href="/changelog/">
              {shell.status} · schema {shell.schemaVersion}
            </SiteLink>
            <span>Code under Apache-2.0. Text under CC BY 4.0.</span>
            <span>No cookies, no analytics.</span>
          </p>
          <div className="footer-end">
            <p>
              {twin ? <a href={twin}>This page as markdown</a> : null}
              <a href="/llms.txt">llms.txt</a>
              <a href="/changelog.xml">Changelog feed</a>
            </p>
            {/* the theme again, at the end of every page, so a reader on a phone need not open the menu for it; it
                needs a script, so without one it is not shown */}
            <ThemeChoice className="script-only" />
          </div>
        </div>
      </div>
    </footer>
  );
}
