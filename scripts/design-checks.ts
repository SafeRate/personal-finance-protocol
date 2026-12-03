/**
 * Checks the site's stylesheets and hand-written copy against site/DESIGN.md. scripts/build-site.ts runs them, so a
 * breach stops the build.
 *
 *   bun run scripts/design-checks.ts     print each token pair's contrast in both themes
 */
import { readFileSync } from "node:fs";

// ---------------------------------------------------------------- tokens
type Tokens = Record<string, string>;
const declarations = (block: string): Tokens => Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1].slice(2), m[2].trim()]));
/** The token blocks of a stylesheet: every rule whose selector starts with :root, wherever it sits. */
const TOKEN_BLOCK = /:root[^{}]*\{[^{}]*\}/g;
/** The light and dark values of every token: the first :root block, and the one a chosen dark theme applies over it. */
export function themes(css: string): { light: Tokens; dark: Tokens } {
  const light = declarations(/:root\s*\{([^{}]*)\}/.exec(css)?.[1] ?? ""), dark = declarations(/:root\[data-theme="dark"\]\s*\{([^{}]*)\}/.exec(css)?.[1] ?? "");
  return { light, dark: { ...light, ...dark } };
}

/** A color value outside the token blocks. Components use a token's role, never a value of their own. */
export function colorIssues(file: string, css: string): string[] {
  const rest = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(TOKEN_BLOCK, "");
  return [...rest.matchAll(/(?:oklch|oklab|rgba?|hsla?|lab|lch|color)\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g)].map((m) => `${file}: the color ${m[0]} is not a token`);
}
/** The system's own dark theme and a chosen one must give every token the same value. */
export function themeIssues(file: string, css: string): string[] {
  const system = declarations(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root[^{}]*\{([^{}]*)\}/.exec(css)?.[1] ?? ""), chosen = declarations(/:root\[data-theme="dark"\]\s*\{([^{}]*)\}/.exec(css)?.[1] ?? "");
  return [...new Set([...Object.keys(system), ...Object.keys(chosen)])].filter((k) => system[k] !== chosen[k]).map((k) => `${file}: --${k} differs between the system's dark theme and the chosen one`);
}

// ---------------------------------------------------------------- contrast
/** Relative luminance of an oklch() color, by way of OKLab and linear sRGB. Alpha is ignored. */
function luminance(value: string): number | undefined {
  const m = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)/.exec(value);
  if (!m) return undefined;
  const L = m[1].endsWith("%") ? parseFloat(m[1]) / 100 : parseFloat(m[1]), C = parseFloat(m[2]), h = (parseFloat(m[3]) * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s), g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s), bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}
/** Text on the surface it sits on. Each pair must reach 4.5 to 1, the WCAG 2.2 AA figure for text. */
export const TEXT_PAIRS: [string, string][] = [
  ["ink", "bg"], ["ink", "surface"], ["ink", "soft"], ["ink", "accent-soft"], ["ink-2", "bg"], ["ink-2", "surface"], ["ink-2", "soft"],
  ["accent", "bg"], ["accent", "surface"], ["accent", "soft"], ["accent", "accent-soft"], ["accent-ink", "accent"],
  ["code-ink", "code-bg"], ["code-key", "code-bg"], ["code-str", "code-bg"], ["code-num", "code-bg"], ["code-dim", "code-bg"],
  ["stable", "stable-bg"], ["experimental", "experimental-bg"], ["review", "review-bg"], ["refused", "refused-bg"],
];
export function contrasts(css: string): { theme: string; text: string; on: string; ratio: number }[] {
  return Object.entries(themes(css)).flatMap(([theme, t]) => TEXT_PAIRS.map(([text, on]) => {
    const a = luminance(t[text] ?? ""), b = luminance(t[on] ?? "");
    if (a === undefined || b === undefined) throw new Error(`design: --${text} or --${on} is missing, or is not an oklch() color`);
    return { theme, text, on, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  }));
}
export const contrastIssues = (css: string): string[] => contrasts(css).filter((c) => c.ratio < 4.5).map((c) => `--${c.text} on --${c.on} is ${c.ratio.toFixed(2)} to 1 in the ${c.theme} theme; text needs 4.5 to 1`);

// ---------------------------------------------------------------- words
/** DESIGN.md section 6: inflated words, and a grand verb where "is" would do. */
const INFLATED = /\b(delv(?:e|es|ed|ing)|leverag(?:e|es|ed|ing)|seamless(?:ly)?|empower(?:s|ed|ing)?|unlock(?:s|ed|ing)?|robust|streamlin(?:e|es|ed|ing)|reimagin(?:e|es|ed|ing)|elevat(?:e|es|ed|ing)|cutting-edge|(?:serves?|acts?|stands?) as)\b/gi;
/** Copy written by hand for the site: no em or en dashes, and none of the inflated words. */
export function copyIssues(where: string, text: string): string[] {
  return [...(/[—–]/.test(text) ? [`${where}: no em or en dashes in site copy`] : []), ...[...new Set([...text.matchAll(INFLATED)].map((m) => m[0].toLowerCase()))].map((w) => `${where}: "${w}" is on the list of words the site doesn't use`)];
}

/** Every issue in the site's stylesheets. */
export function styleIssues(files = ["site/style.css", "site/demo.css"]): string[] {
  const css = Object.fromEntries(files.map((f) => [f, readFileSync(f, "utf8")]));
  return [...files.flatMap((f) => [...colorIssues(f, css[f]), ...themeIssues(f, css[f])]), ...contrastIssues(css[files[0]])];
}

if (import.meta.main) {
  for (const c of contrasts(readFileSync("site/style.css", "utf8"))) console.log(`${c.theme.padEnd(5)} ${`--${c.text}`.padEnd(15)} on ${`--${c.on}`.padEnd(18)} ${c.ratio.toFixed(2).padStart(6)}${c.ratio < 4.5 ? "   below 4.5" : ""}`);
  const issues = styleIssues();
  console.log(issues.length ? `\n${issues.length} issues:\n${issues.join("\n")}` : "\nno issues");
  process.exit(issues.length ? 1 : 0);
}
