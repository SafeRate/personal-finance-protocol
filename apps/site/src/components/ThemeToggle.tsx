import { type ReactNode, useEffect, useSyncExternalStore } from "react";

type Choice = "system" | "light" | "dark";
const KEY = "pfp-theme";
const CHOICES: [Choice, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];
/**
 * A picture for each choice: a screen, a sun and a moon. Drawn for this site on a 24-unit grid, as lines of one weight
 * in the text's color (site/DESIGN.md, section 2).
 */
const PICTURE: Record<Choice, ReactNode> = {
  system: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.28 5.28l1.77 1.77M16.95 16.95l1.77 1.77M5.28 18.72l1.77-1.77M16.95 7.05l1.77-1.77" />
    </>
  ),
  dark: <path d="M20.89 13.41A9 9 0 1 1 10.59 3.11a7.5 7.5 0 0 0 10.3 10.3Z" />,
};
/** The page color each theme gives the browser's own bars: paper and night (site/BRAND.md). */
const BAR = { light: "#F6F3EA", dark: "#111A15" };

/** What the reader chose: a theme, or to follow the system. */
const chosen = (): Choice => (document.documentElement.dataset.theme as Choice | undefined) ?? "system";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The browser's bars follow a chosen theme, and the system's when none is chosen. */
function colorBars(choice: Choice) {
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.dataset.for as "light" | "dark";
    meta.content = BAR[choice === "system" ? own : choice];
  }
}

function choose(choice: Choice) {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  // The choice is the only thing this site stores. If storage is blocked, it still holds for the page.
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {}
  colorBars(choice);
  for (const listener of listeners) listener();
}

/**
 * The theme: follow the system, or light, or dark. All three are shown, and the one in force is marked, so the control
 * says what is set and not what a press would do. Each is a picture with its word. The header has room for the
 * pictures only, so there the word is kept for a screen reader and as the tip a pointer brings up; the menu shows both.
 * A chosen theme is applied before the page paints by a few lines the document carries in its head (routes/__root.tsx).
 */
export function ThemeChoice({ className }: { className?: string } = {}) {
  // the server can't know the choice, so it draws "System" and the page settles once it is in a browser
  const current = useSyncExternalStore(subscribe, chosen, () => "system" as Choice);
  // a theme kept from an earlier visit was applied before the page painted; the bars are brought into line with it here
  useEffect(() => colorBars(chosen()), []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring a border and a legend the header has no room for
    <div className={className ? `theme-choice ${className}` : "theme-choice"} role="group" aria-label="Theme">
      {CHOICES.map(([choice, label]) => (
        <button
          key={choice}
          type="button"
          title={label}
          aria-pressed={current === choice}
          onClick={() => choose(choice)}
          suppressHydrationWarning
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {PICTURE[choice]}
          </svg>
          <span className="word">{label}</span>
        </button>
      ))}
    </div>
  );
}
