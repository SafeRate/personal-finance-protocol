import { Fragment, type ReactNode } from "react";

// A string runs from one quote to the next, whatever is between them, as the documents' JSON is colored too.
const TOKEN = /("[^"]*")(\s*:)?|(-?\b\d+(?:\.\d+)?\b)|\b(true|false|null)\b/g;

/** One line of JSON, with its keys, strings and numbers colored. */
function line(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const [whole, str, colon, num, lit] = m;
    if (str && colon)
      out.push(
        <span key={m.index} className="k">
          {str}
        </span>,
        colon,
      );
    else
      out.push(
        <span key={m.index} className={str ? "s" : "n"}>
          {str ?? num ?? lit}
        </span>,
      );
    at = m.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/**
 * Indented JSON, colored. The line holding the key `mark` is highlighted, apart from its indent and its comma.
 * With `wrap`, each line is an element that knows how far it is indented, for a `pre.lines`, where a long line wraps
 * and what wraps hangs under the line it belongs to (site/style.css).
 */
export function Json({ text, mark, wrap }: { text: string; mark?: string; wrap?: boolean }) {
  return text.split("\n").map((raw, i) => {
    const colored = line(raw);
    if (wrap) {
      const indent = Math.min(/^ */.exec(raw)?.[0].length ?? 0, 20),
        step = indent > 12 ? indent - (indent % 2) : indent;
      return (
        <span key={i} className={step ? `l i${step}` : "l"}>
          {colored}
          {"\n"}
        </span>
      );
    }
    if (!mark || !raw.includes(`"${mark}"`))
      return (
        <Fragment key={i}>
          {i ? "\n" : ""}
          {colored}
        </Fragment>
      );
    const indent = /^\s*/.exec(raw)?.[0] ?? "",
      comma = raw.endsWith(",");
    return (
      <Fragment key={i}>
        {i ? "\n" : ""}
        {indent}
        <span className="hl">{line(raw.slice(indent.length, comma ? -1 : undefined))}</span>
        {comma ? "," : ""}
      </Fragment>
    );
  });
}

/** The lines around the one a step is about, with a count of what was left out above and below. */
export function JsonExcerpt({ text, mark }: { text: string; mark?: string }) {
  const lines = text.split("\n"),
    SPAN = 5;
  if (lines.length <= 2 * SPAN + 3) return <Json text={text} mark={mark} />;
  const at = Math.max(0, mark ? lines.findIndex((l) => l.includes(`"${mark}"`)) : 0);
  const from = Math.max(0, Math.min(at - SPAN, lines.length - (2 * SPAN + 1))),
    to = Math.min(lines.length, from + 2 * SPAN + 1);
  const gap = (n: number, where: string) => (
    <span className="gap">{`  ${n} ${n === 1 ? "line" : "lines"} ${where}`}</span>
  );
  return (
    <>
      {from ? (
        <>
          {gap(from, "above")}
          {"\n"}
        </>
      ) : null}
      <Json text={lines.slice(from, to).join("\n")} mark={mark} />
      {lines.length - to ? (
        <>
          {"\n"}
          {gap(lines.length - to, "below")}
        </>
      ) : null}
    </>
  );
}
