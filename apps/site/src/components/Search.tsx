import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { routable } from "#/lib/links";
import { search, searchItems } from "#/lib/search";
import type { SearchItem } from "#/model";

/**
 * The site's search: a field that lists, as the reader types, the pages and sections whose titles say it, eight at
 * most, with a link to them all. It is a form that loads the search page, so where no script runs, and when the reader
 * presses Enter without choosing a result, the search page answers. The arrow keys move through the results, Enter
 * goes to the one chosen and Escape clears the field. With `hint`, the "/" key brings the field from anywhere on the
 * page, and the field says so.
 */
export function SiteSearch({ id, hint = false }: { id: string; hint?: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<SearchItem[]>([]),
    [typed, setTyped] = useState(""),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(-1);
  const form = useRef<HTMLFormElement>(null),
    input = useRef<HTMLInputElement>(null);
  const q = typed.trim(),
    results = search(items, q).slice(0, 8),
    list = `${id}-results`,
    showing = open && q !== "";

  // "/" brings the field, unless the reader is typing somewhere else
  useEffect(() => {
    if (!hint) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (!input.current?.checkVisibility()) return;
      e.preventDefault();
      input.current.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hint]);
  // a press outside the field and its results closes them
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Node && form.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setTyped("");
    input.current?.blur();
    if (routable(href)) void router.navigate({ href });
    else window.location.assign(href);
  };

  return (
    <search className={hint ? "site-search hinted" : "site-search"}>
      <form
        ref={form}
        action="/search/"
        method="get"
        onSubmit={(e) => {
          // with a result chosen, Enter goes to it; without one, to the search page for what was typed, without
          // reloading. Where no script runs, the form loads that page itself.
          e.preventDefault();
          const chosen = results[active];
          if (chosen) go(chosen.href);
          else if (q) go(`/search/?q=${encodeURIComponent(q)}`);
        }}
      >
        <input
          ref={input}
          type="search"
          name="q"
          placeholder="Search"
          aria-label="Search the site"
          aria-keyshortcuts={hint ? "/" : undefined}
          autoComplete="off"
          role="combobox"
          aria-expanded={showing}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={showing && active >= 0 ? `${list}-${active}` : undefined}
          value={typed}
          onFocus={() => {
            void searchItems().then(setItems);
            setOpen(true);
          }}
          onChange={(e) => {
            setTyped(e.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, -1));
            } else if (e.key === "Escape") {
              if (typed) setTyped("");
              else input.current?.blur();
              setOpen(false);
            }
          }}
        />
        {showing ? (
          <div className="search-results">
            {/* the options are chosen from the field, which keeps the focus: the arrow keys move, Enter goes */}
            <div id={list} role="listbox" aria-label="Pages and sections">
              {results.map((item, i) => (
                <div
                  key={item.href}
                  id={`${list}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  className="search-option"
                  onClick={() => go(item.href)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") go(item.href);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span>{item.title}</span>
                  <span className="search-kind">{item.kind}</span>
                </div>
              ))}
            </div>
            <p className="search-foot">
              {results.length ? (
                <a href={`/search/?q=${encodeURIComponent(q)}`}>Every page and section that says “{q}”</a>
              ) : (
                <>No title says “{q}”. The browser’s find looks through a page’s text.</>
              )}
            </p>
          </div>
        ) : null}
      </form>
    </search>
  );
}
