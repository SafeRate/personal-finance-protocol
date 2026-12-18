import { getRouteApi } from "@tanstack/react-router";
import { type DragEvent, type FormEvent, type ReactNode, useRef, useState } from "react";

// The integration check's two forms. The domain form sends the domain to the API's checker. The files form checks
// pasted or dropped JSON in the browser, with /check-files.js (built from src/check/files.ts by the content build),
// loaded only when it is first used: nothing pasted or dropped leaves the page. No storage, no cookies.

export type Item = {
  status: "pass" | "fail" | "warn" | "skip";
  title: string;
  detail: string;
  info?: boolean;
  id?: string;
  file?: string;
};
export type Summary = { pass: number; fail: number; warn: number; skip: number };
const LABEL: Record<Item["status"], string> = { pass: "Pass", fail: "Fail", warn: "Warning", skip: "Skipped" };
/** What needs attention comes first: failures, then warnings. Otherwise the checker's own order is kept. */
const RANK: Record<Item["status"], number> = { fail: 0, warn: 1, pass: 2, skip: 3 };
export const first = (items: Item[]) =>
  items
    .map((c, i) => ({ c, i }))
    .sort((a, b) => RANK[a.c.status] - RANK[b.c.status] || a.i - b.i)
    .map((x) => x.c);
export const tally = (s: Summary) =>
  `${s.fail} failed, ${s.warn} ${s.warn === 1 ? "warning" : "warnings"}, ${s.pass} passed, ${s.skip} skipped.`;
/** A time as the protocol writes it, to the second. */
const stamp = (at: string) => at.replace(/\.\d+Z$/, "Z");

export const List = ({ items }: { items: Item[] }) => (
  <ul className="check-list">
    {items.map((c, i) => (
      <li key={i} className={`check-item check-${c.info ? "info" : c.status}`}>
        <span className="check-status">{c.info ? (c.status === "pass" ? "Eligible" : "Sample") : LABEL[c.status]}</span>
        <strong>{c.title}</strong>
        <span className="check-detail">{c.detail}</span>
      </li>
    ))}
  </ul>
);
const Wait = ({ children }: { children: ReactNode }) => <p className="check-wait">{children}</p>;
const Failed = ({ children }: { children: ReactNode }) => <p className="check-error">{children}</p>;

/**
 * A result's head: the tally, failures first, then when it was checked, a line saying so when nothing failed, and the
 * results as a file to pass on. The file is the report as the checker gave it, in its own order.
 */
function Head({
  what,
  summary,
  at,
  report,
  name,
}: {
  what: string;
  summary: Summary;
  at: string;
  report: unknown;
  name: string;
}) {
  const file = `data:application/json;charset=utf-8,${encodeURIComponent(`${JSON.stringify(report, null, 2)}\n`)}`;
  return (
    <>
      <p className="check-summary">
        {what}: {tally(summary)}
      </p>
      <p className="check-time">
        Checked <time dateTime={stamp(at)}>{stamp(at)}</time>.{" "}
        {summary.fail ? null : summary.warn ? "Nothing failed. " : "Nothing failed, and nothing needs attention. "}
        <a className="check-download" href={file} download={`pfp-check-${name}-${stamp(at).replace(/:/g, "-")}.json`}>
          Download the results
        </a>
      </p>
    </>
  );
}

/** The address a domain check reads first, as the checker will read it (checkedDomain in src/check/integration.ts). */
const reads = (input: string) => {
  const d = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? `https://${d}/.well-known/personal-finance.json` : undefined;
};

/** Checks a live domain, by asking the project's API to read what the domain serves. */
export function DomainCheck() {
  const [domain, setDomain] = useState(""),
    [result, setResult] = useState<ReactNode>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = domain.trim();
    if (!name) return;
    const api = location.hostname.startsWith("staging.")
      ? "https://api-staging.personalfinanceprotocol.org"
      : "https://api.personalfinanceprotocol.org";
    setResult(<Wait>Checking {name}…</Wait>);
    fetch(`${api}/v1/check?domain=${encodeURIComponent(name)}`, { headers: { accept: "application/json" } })
      .then(async (r) => ({
        ok: r.ok,
        body: (await r.json()) as {
          error?: string;
          domain: string;
          checkedAt?: string;
          summary: Summary;
          checks: Item[];
        },
      }))
      .then(({ ok, body }) =>
        setResult(
          ok ? (
            <>
              <Head
                what={body.domain}
                summary={body.summary}
                at={body.checkedAt ?? new Date().toISOString()}
                report={body}
                name={body.domain}
              />
              <List items={first(body.checks)} />
            </>
          ) : (
            <Failed>{body.error || "The check didn't run."}</Failed>
          ),
        ),
      )
      .catch(() => setResult(<Failed>The check couldn't reach the API. Try again in a moment.</Failed>));
  };
  return (
    <>
      <form id="check" className="check-form" onSubmit={submit}>
        <label htmlFor="check-domain">Domain</label>
        <input
          id="check-domain"
          name="domain"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="lender.example"
          required
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        <button type="submit">Check</button>
      </form>
      <p className="check-reads">
        {reads(domain) ? (
          <>
            It reads <code>{reads(domain)}</code> first.
          </>
        ) : (
          <>
            It reads the domain's <code>/.well-known/personal-finance.json</code> first.
          </>
        )}
      </p>
      <div id="check-result" aria-live="polite">
        {result}
      </div>
    </>
  );
}

export type Report = {
  checkedAt: string;
  checks: Item[];
  documents: { name: string; type: string; id?: string }[];
  roles: string[];
  summary: Summary;
};
type Verify = (docs: { name: string; content: string }[], options: { role?: string; regulatory: boolean }) => Report;

/** A kind of record in words, with its article: "an institution", "a financing product". */
const kind = (type: string) => {
  const words = type.replace(/-/g, " ");
  return `${/^[aeiou]/.test(words) ? "an" : "a"} ${words}`;
};

/**
 * The file check's results under the documents they are about, each with its kind and id, failures first, and its
 * name no longer opening every title. What the role needs, which no one document holds, comes after them. The tally
 * says which documents have a failure, with a link to each.
 */
function ByDocument({ report }: { report: Report }) {
  const checks = report.checks.filter((c) => !c.info);
  const groups = [
    ...report.documents.map((d, i) => ({
      id: `check-doc-${i + 1}`,
      title: `${d.name}: ${kind(d.type)}${d.id ? `, ${d.id}` : ""}`,
      name: d.name,
      items: checks
        .filter((c) => c.file === d.name)
        .map((c) => ({ ...c, title: c.title.startsWith(`${d.name}: `) ? c.title.slice(d.name.length + 2) : c.title })),
    })),
    { id: "check-role", title: "What the role needs", name: "", items: checks.filter((c) => !c.file) },
  ].filter((g) => g.items.length);
  const failing = groups.filter((g) => g.items.some((c) => c.status === "fail"));
  return (
    <>
      {failing.length ? (
        <p className="check-where">
          Failed in{" "}
          {failing.map((g, i) => (
            <span key={g.id}>
              {i ? ", " : ""}
              <a href={`#${g.id}`}>{g.name || "what the role needs"}</a>
            </span>
          ))}
          .
        </p>
      ) : null}
      {groups.map((g) => (
        <section key={g.id} className="check-group" aria-labelledby={g.id}>
          <h4 id={g.id}>{g.title}</h4>
          <List items={first(g.items)} />
        </section>
      ))}
    </>
  );
}

declare global {
  interface Window {
    pfpVerifyFiles?: Verify;
  }
}
/** The checker, loaded from this site the first time it's needed. The record validator uses it too. */
let loading: Promise<Verify> | undefined;
export function checker(): Promise<Verify> {
  if (window.pfpVerifyFiles) return Promise.resolve(window.pfpVerifyFiles);
  loading ??= new Promise<Verify>((ok, fail) => {
    const script = document.createElement("script");
    script.src = "/check-files.js";
    script.onload = () => (window.pfpVerifyFiles ? ok(window.pfpVerifyFiles) : fail(new Error("not loaded")));
    script.onerror = () => {
      loading = undefined;
      fail(new Error("not loaded"));
    };
    document.head.append(script);
  });
  return loading;
}

/** Checks files before they are deployed, on the page. */
export function FileCheck() {
  const { schemaVersion } = getRouteApi("__root__").useLoaderData();
  const [text, setText] = useState(""),
    [role, setRole] = useState(""),
    [regulatory, setRegulatory] = useState(false);
  // files dropped on the box, and files chosen with the input, which keeps its own
  const [dropped, setDropped] = useState<File[]>([]),
    [picked, setPicked] = useState<File[]>([]),
    [over, setOver] = useState(false);
  const [result, setResult] = useState<ReactNode>(null);
  const input = useRef<HTMLInputElement>(null);
  const files = [...dropped, ...picked];

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    setDropped([...dropped, ...Array.from(e.dataTransfer.files ?? [])]);
  };
  // forget the chosen and dropped files, so another set can be checked without reloading the page
  const clear = () => {
    setDropped([]);
    setPicked([]);
    if (input.current) input.current.value = "";
    setResult(null);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const pasted = text.trim();
    if (!pasted && !files.length) return setResult(<Failed>Paste some JSON, or choose or drop a file.</Failed>);
    setResult(<Wait>Checking, in this browser…</Wait>);
    Promise.all([checker(), Promise.all(files.map(async (f) => ({ name: f.name, content: await f.text() })))])
      .then(([verify, read]) => {
        const r = verify([...(pasted ? [{ name: "pasted JSON", content: pasted }] : []), ...read], {
          role: role || undefined,
          regulatory,
        });
        const samples = r.checks.filter((c) => c.info);
        setResult(
          <>
            <Head
              what={`${r.documents.length} document${r.documents.length === 1 ? "" : "s"}`}
              summary={r.summary}
              at={r.checkedAt}
              report={r}
              name="files"
            />
            <ByDocument report={r} />
            {samples.length ? (
              <>
                <h4 className="check-samples">Sample screens, for information</h4>
                <Wait>Made-up anonymous shoppers, screened against each product. A sample never fails the check.</Wait>
                <List items={samples} />
              </>
            ) : null}
          </>,
        );
      })
      .catch((err) =>
        setResult(
          <Failed>
            {err instanceof Error && err.message === "not loaded"
              ? "The checker didn't load. Reload the page and try again."
              : `The check stopped: ${err instanceof Error ? err.message : err}`}
          </Failed>,
        ),
      );
  };

  return (
    <>
      <form id="check-files" className="check-files-form" onSubmit={submit}>
        <label htmlFor="check-json">Paste JSON: one document, or an array of them</label>
        <textarea
          id="check-json"
          name="json"
          rows={10}
          autoComplete="off"
          spellCheck={false}
          placeholder={`{ "protocol": "personal-finance", "schemaVersion": "${schemaVersion}", ... }`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <label htmlFor="check-file-input">Or choose JSON files</label>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra way in, and the file input inside takes the keyboard */}
        <div
          id="check-drop"
          className={over ? "check-drop check-drop-over" : "check-drop"}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <input
            ref={input}
            id="check-file-input"
            name="files"
            type="file"
            accept=".json,application/json"
            multiple
            onChange={(e) => setPicked(Array.from(e.target.files ?? []))}
          />
          <p>or drop them here</p>
          <ul id="check-file-list" className="check-file-list">
            {files.map((f, i) => (
              <li key={i}>{f.name}</li>
            ))}
          </ul>
          <button id="check-files-clear" className="check-clear" type="button" hidden={!files.length} onClick={clear}>
            Clear files
          </button>
        </div>
        <label htmlFor="check-role">Check as</label>
        <select id="check-role" name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">The role the files show</option>
          <option value="lender">Lender</option>
          <option value="broker">Broker</option>
          <option value="bank_or_credit_union">Bank or credit union</option>
          <option value="insurance_carrier_or_agency">Insurance carrier or agency</option>
          <option value="managed_host">Managed host</option>
          <option value="data_publisher">Data publisher</option>
        </select>
        <label className="check-option">
          <input
            id="check-regulatory"
            name="regulatory"
            type="checkbox"
            checked={regulatory}
            onChange={(e) => setRegulatory(e.target.checked)}
          />{" "}
          Also run the US regulatory rules, as warnings
        </label>
        <button type="submit">Check files</button>
      </form>
      <div id="check-files-result" aria-live="polite">
        {result}
      </div>
    </>
  );
}
