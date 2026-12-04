import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { checker, first, List, tally } from "#/components/Checks";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import { STABILITY } from "#/lib/words";
import { getValidator } from "#/server/content.functions";

// The record validator: checks a record the reader pastes against one of the published JSON Schemas. Each schema's
// check was compiled when the site was built (scripts/demos/validators.ts) and is loaded when it is chosen. Nothing
// the reader pastes leaves the page.
export const Route = createFileRoute("/demos/validator")({
  loader: () => getValidator(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: ValidatorPage,
});

/** A compiled check, as Ajv writes one: it answers yes or no, and leaves its reasons on itself. */
type Problem = {
  instancePath?: string;
  schemaPath?: string;
  keyword?: string;
  message?: string;
  params?: {
    allowedValues?: unknown[];
    allowedValue?: unknown;
    type?: string;
    missingProperty?: string;
    additionalProperty?: string;
    limit?: number;
    comparison?: string;
    format?: string;
    pattern?: string;
  };
};
type Validate = ((value: unknown) => boolean) & { errors?: Problem[] | null };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const HINT = <p className="meta">Paste a record, or use the example, then check it.</p>;

/** The value at a JSON pointer, or undefined where there is none. */
function at(value: unknown, pointer: string): unknown {
  let v = value;
  for (const part of pointer.split("/").slice(1)) {
    if (v === null || typeof v !== "object") return undefined;
    v = (v as Record<string, unknown>)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return v;
}
/** A value as the page shows it: JSON, cut short when long. */
const shown = (v: unknown) => {
  if (v === undefined) return "nothing";
  const text = JSON.stringify(v) ?? String(v);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};
const an = (word = "") => `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;
/** What the schema wanted there, in words, from the validator's own account of the problem. */
function expected(p: Problem): string {
  const q = p.params ?? {};
  switch (p.keyword) {
    case "required":
      return "the field, which is required";
    case "type":
      return an(q.type);
    case "enum":
      return `one of ${(q.allowedValues ?? []).map((x) => JSON.stringify(x)).join(", ")}`;
    case "const":
      return `exactly ${JSON.stringify(q.allowedValue)}`;
    case "format":
      return an(q.format);
    case "pattern":
      return `text matching ${q.pattern}`;
    case "additionalProperties":
      return "no such field";
    case "minimum":
    case "maximum":
    case "exclusiveMinimum":
    case "exclusiveMaximum":
      return `${q.comparison} ${q.limit}`;
    case "minLength":
      return `at least ${q.limit} characters`;
    case "maxLength":
      return `at most ${q.limit} characters`;
    case "minItems":
      return `at least ${q.limit} items`;
    case "maxItems":
      return `at most ${q.limit} items`;
    case "oneOf":
    case "anyOf":
      return "one of the shapes the schema allows";
    default:
      return "what the schema says";
  }
}
/**
 * Where a value could be one of several shapes, the validator reports what every shape wanted: a property's collateral
 * is told what a vehicle needs. Only the shape that came closest is kept, the one with the fewest problems, and the
 * line that it matched none of them goes when that shape's own problems say why. Done from the innermost out.
 */
function closest(problems: Problem[]): Problem[] {
  let list = problems;
  const choices = list
    .filter((p) => p.keyword === "oneOf" || p.keyword === "anyOf")
    .sort((a, b) => (b.schemaPath ?? "").length - (a.schemaPath ?? "").length);
  for (const choice of choices) {
    const root = `${choice.schemaPath ?? ""}/`,
      under = list.filter((p) => p !== choice && (p.schemaPath ?? "").startsWith(root));
    if (!under.length) continue;
    const branch = (p: Problem) => (p.schemaPath ?? "").slice(root.length).split("/")[0],
      count = new Map<string, number>();
    for (const p of under) count.set(branch(p), (count.get(branch(p)) ?? 0) + 1);
    const best = [...count].sort((a, b) => a[1] - b[1])[0][0];
    list = list.filter((p) => p !== choice && (!under.includes(p) || branch(p) === best));
  }
  return list;
}

/** A place in the record, which breaks only after a slash. */
const Place = ({ where }: { where: string }) => (
  <code className="v-place">
    {where
      ? where
          .split("/")
          .slice(1)
          .map((part, i) => (
            // a place's parts are in a fixed order and can repeat, so each is known by its position
            <Fragment key={`${i}/${part}`}>
              {i ? <wbr /> : null}
              <span>/{part}</span>
            </Fragment>
          ))
      : "the record itself"}
  </code>
);

/** A row of the table: one problem, or one repeated at places that differ only by their position in a list. */
type Row = { where: string; places: number; problem: string; expected: string; found: string; missing: boolean };
function rows(problems: Problem[], value: unknown): Row[] {
  const out = new Map<string, Row>();
  for (const p of closest(problems)) {
    const field = p.params?.missingProperty ?? p.params?.additionalProperty,
      where = field ? `${p.instancePath ?? ""}/${field}` : (p.instancePath ?? ""),
      folded = where.replace(/\/\d+(?=\/|$)/g, "/*");
    const row: Row = {
      where,
      places: 1,
      problem: p.message ?? "",
      expected: expected(p),
      found: shown(p.keyword === "required" ? undefined : at(value, where)),
      missing: p.keyword === "required",
    };
    const key = `${p.keyword}|${row.problem}|${row.expected}|${folded}`,
      seen = out.get(key);
    if (seen)
      out.set(key, {
        ...seen,
        where: folded,
        places: seen.places + 1,
        found: seen.found === row.found ? seen.found : "differs",
      });
    else out.set(key, row);
  }
  // what is missing comes first; otherwise the validator's own order
  return [...out.values()].sort((a, b) => Number(b.missing) - Number(a.missing));
}

/** The reference code's own check of the record: what JSON Schema lets through, such as a field it doesn't define. */
function Reference({ value, name, title }: { value: unknown; name: string; title?: string }) {
  const [out, setOut] = useState<ReactNode>(
    <p className="meta">Running the reference code's check, in this browser.</p>,
  );
  useEffect(() => {
    let live = true;
    checker()
      .then((verify) => {
        const r = verify([{ name: "the record", content: JSON.stringify(value), type: name } as never], {
          regulatory: false,
        });
        // the check of a role is about the set of records a provider publishes, not one record
        const items = r.checks.filter((c) => !c.info && c.id !== "role");
        const summary = { pass: 0, fail: 0, warn: 0, skip: 0 };
        for (const c of items) summary[c.status]++;
        if (live)
          setOut(
            <>
              <p className="check-summary">
                {title ?? name}: {tally(summary)}
              </p>
              <List items={first(items).map((c) => ({ ...c, title: c.title.replace(/^the record: /, "") }))} />
            </>,
          );
      })
      .catch(
        () =>
          live &&
          setOut(<p className="x-problem">The reference code's check didn't load. Reload the page and try again.</p>),
      );
    return () => {
      live = false;
    };
  }, [value, name, title]);
  return (
    <section className="v-reference" aria-labelledby="v-reference-h">
      <h3 id="v-reference-h">The reference code</h3>
      <p className="meta">
        The same record, checked with the protocol's own code, which also refuses a field the schema doesn't define and
        applies rules JSON Schema can't express.
      </p>
      {out}
    </section>
  );
}

function ValidatorPage() {
  const page = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const records = page.groups.flatMap((g) => g.records);
  const [name, setName] = useState("quote-request"),
    [record, setRecord] = useState("");
  // what the page says under "The result". Until the page is in a browser, that is why it needs one.
  const [result, setResult] = useState<ReactNode>();
  useEffect(() => setResult(HINT), []);
  const chosen = records.find((r) => r.name === name),
    problem = (text: ReactNode) => setResult(<p className="x-problem">{text}</p>);

  // `name` comes from the list of records, but the files below are fetched by it, so it is checked against that list
  const useExample = () => {
    if (!chosen) return problem("Choose a record from the list.");
    return fetch(`/validators/${name}.example.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => {
        setRecord(text);
        setResult(<p className="meta">The example is in the box. Change it and check it.</p>);
      })
      .catch((e) => problem(`The example could not be loaded: ${message(e)}. Reload the page and try again.`));
  };

  const check = () => {
    let value: unknown;
    if (!chosen) return problem("Choose a record from the list.");
    if (!record.trim()) return problem("Paste a record first, or use the example.");
    try {
      value = JSON.parse(record);
    } catch (e) {
      return problem(`This is not JSON: ${message(e)}`);
    }
    setResult(<p className="meta">Checking.</p>);
    // a file the content build wrote, at an address only known now, so the bundler is told to leave it be
    import(/* @vite-ignore */ `/validators/${name}.js`)
      .then((m: { default: Validate }) => {
        const validate = m.default;
        const reference = <Reference value={value} name={name} title={chosen?.title} />;
        if (validate(value)) {
          setResult(
            <>
              <p className="v-ok">
                <b>Valid.</b> This record passes the published JSON Schema for {chosen?.title}.
              </p>
              {reference}
            </>,
          );
          return;
        }
        const table = rows(validate.errors ?? [], value),
          places = table.reduce((n, r) => n + r.places, 0);
        setResult(
          <>
            <p className="x-problem">
              <b>Not valid.</b> {table.length} {table.length === 1 ? "problem" : "problems"}
              {places > table.length ? `, at ${places} places,` : ""} against the published JSON Schema for{" "}
              {chosen?.title}.
            </p>
            <div className="table-wrap stack v-problems">
              <table>
                <thead>
                  <tr>
                    <th>Where</th>
                    <th>Problem</th>
                    <th>Expected</th>
                    <th>Found</th>
                  </tr>
                </thead>
                <tbody>
                  {table.map((r, i) => (
                    // two rows can share a place and words, but not their place in the table
                    <tr key={`${i}|${r.where}|${r.problem}`}>
                      <td>
                        <Place where={r.where} />
                        {r.places > 1 ? <span className="v-places"> at {r.places} places</span> : null}
                      </td>
                      <td data-label="Problem">{r.problem}</td>
                      <td data-label="Expected">{r.expected}</td>
                      <td data-label="Found">
                        {/* "nothing" and "differs" are said, not values found */}
                        {r.found === "nothing" || r.found === "differs" ? r.found : <code>{r.found}</code>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {reference}
          </>,
        );
      })
      .catch((e) =>
        problem(`The check for this schema could not be loaded: ${message(e)}. Reload the page and try again.`),
      );
  };

  const reset = () => {
    setRecord("");
    setResult(HINT);
  };

  return (
    <main id="main" className="wrap demo">
      <header className="demo-head">
        <p className="eyebrow">
          <SiteLink href="/demos/">Demos</SiteLink>
        </p>
        <h1>Record validator</h1>
        <p className="lede">{page.description}</p>
        <p className="meta">
          The check runs in your browser. Nothing you paste leaves the page. Schema {shell.schemaVersion}.
        </p>
        <p className="meta">
          This checks a record's shape. The reference code applies further rules that JSON Schema cannot express, and{" "}
          <SiteLink href="/conformance/">the conformance suite</SiteLink> covers those.
        </p>
      </header>
      <div className="demo-body explorer">
        <section aria-labelledby="record-h">
          <h2 id="record-h">The record</h2>
          <div className="x-fields">
            <label htmlFor="v-schema">Record type</label>
            <select
              id="v-schema"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setResult(HINT);
              }}
            >
              {page.groups.map((group) => (
                <optgroup key={group.stability} label={STABILITY[group.stability]}>
                  {group.records.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <label htmlFor="v-record">The record, as JSON</label>
            <textarea
              id="v-record"
              rows={16}
              spellCheck={false}
              autoComplete="off"
              value={record}
              onChange={(e) => setRecord(e.target.value)}
            />
          </div>
          <p className="acts">
            <button type="button" className="btn primary" id="v-check" disabled={!result} onClick={check}>
              Check it
            </button>{" "}
            <button
              type="button"
              className="btn"
              id="v-example"
              disabled={!chosen?.example}
              onClick={() => void useExample()}
            >
              Use the example
            </button>{" "}
            <button type="button" className="btn" id="v-reset" disabled={!result || !record} onClick={reset}>
              Reset
            </button>
          </p>
          <p className="meta" id="v-example-why" hidden={chosen?.example}>
            The conformance suite has no example for this record type.
          </p>
        </section>
        <section aria-labelledby="result-h">
          <h2 id="result-h">The result</h2>
          <p className="meta v-schema">
            Checked against the JSON Schema for <SiteLink href={`/schemas/${name}/`}>{chosen?.title ?? name}</SiteLink>.
          </p>
          <div id="v-out" aria-live="polite">
            {result ?? (
              <p>
                This page needs JavaScript, because it runs the check in your browser. Every schema is also published as
                a file: see <SiteLink href="/schemas/">the schemas</SiteLink>.
              </p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
