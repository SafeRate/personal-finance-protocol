import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { Fragment, type ReactNode, useState } from "react";
import { DocLayout } from "#/components/DocLayout";
import { Html } from "#/components/Html";
import { Prose } from "#/components/Prose";
import { Says } from "#/components/Says";
import { SiteLink } from "#/components/SiteLink";
import { pageHead } from "#/lib/head";
import type {
  Cite,
  Lookup,
  RegAbout,
  RegGuideline,
  Registry,
  RegLimit,
  RegQuestion,
  RegRule,
  RegSet,
  RegTerm,
} from "#/model";
import noscript from "#/noscript.css?url";
import { getRegistry } from "#/server/content.functions";

// The registry. Its text is registry/README.md, and the page is drawn from the registry's own files: every record it
// holds, by kind, each with where it comes from and the day it was checked. Only the filter over the records needs a
// script, and without one it is not shown.
export const Route = createFileRoute("/registry")({
  loader: () => getRegistry(),
  head: ({ loaderData }) => pageHead(loaderData),
  component: RegistryPage,
});

/** An address without its scheme, which breaks only after a slash, so a phone never splits a name in two. */
const Address = ({ href }: { href: string }) => (
  <code>
    {href
      .replace("https://", "")
      .split("/")
      .map((part, i) => (
        // an address's parts are in a fixed order and can repeat, so each is known by its position
        <Fragment key={`${i}/${part}`}>
          {i ? (
            <>
              /<wbr />
            </>
          ) : null}
          {part}
        </Fragment>
      ))}
  </code>
);

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
/** A value of the schema in words: "needs_counsel_review" is "Needs counsel review". */
const words = (s: string) => `${s[0].toUpperCase()}${s.slice(1).replace(/_/g, " ")}`;

/** A day as the protocol writes it. It is never broken across two lines. */
const Day = ({ day }: { day: string }) => (
  <time className="tw:whitespace-nowrap" dateTime={day}>
    {day}
  </time>
);
/** From one day to another, or from a day on. */
const Span = ({ from, to }: { from: string; to?: string }) =>
  to ? (
    <>
      <Day day={from} /> to <Day day={to} />
    </>
  ) : (
    <>
      From <Day day={from} />
    </>
  );

/** Where a fact comes from, and the day it was checked: one line under the fact. */
function Source({ cite, checked }: { cite: Cite; checked: string }) {
  return (
    <p className="reg-source">
      Source: <Cited source={cite} />
      {cite.section ? `, ${cite.section.replace(/\.$/, "")}` : ""}. Checked <Day day={checked} />.
    </p>
  );
}

/** A document, as a link to it when it has one address. */
const Cited = ({ source }: { source: { document: string; url?: string } }) =>
  source.url ? (
    <a href={source.url} rel="noopener">
      {source.document}
    </a>
  ) : (
    source.document
  );

/** A few facts about one record, each under its name. The columns line up down a list of records. */
const Facts = ({ kind, items }: { kind: string; items: [string, ReactNode][] }) => (
  <dl className={`reg-facts ${kind}`}>
    {items.map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

/** A record's id, which is the link to it, and a word or two on what it is. */
const Head = ({ id, children }: { id: string; children: ReactNode }) => (
  <p className="f-head">
    <a href={`#${id}`}>
      <code>{id}</code>
    </a>{" "}
    <span className="f-type">{children}</span>
  </p>
);

/** Requests the lookup API answers, as its README gives them. One that reads is a link: a browser can ask it. */
function Lookups({ list, origin }: { list: Lookup[]; origin: string }) {
  return (
    <ul className="fieldlist reg-lookups">
      {list.map((l) => (
        <li key={`${l.method} ${l.path}`}>
          <p className="reg-request">
            <span className="f-type">{l.method}</span>{" "}
            {l.method === "GET" && !l.unpublished ? (
              <a href={`${origin}${l.path}`} rel="noopener">
                <code>{l.path}</code>
              </a>
            ) : (
              <code>{l.path}</code>
            )}
          </p>
          <Html as="p" className="f-meaning" html={l.answerHtml} />
          {l.unpublished ? (
            <p className="f-eg">
              No table from {l.unpublished} is in the public distribution, so the public API answers this with 404.
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** One kind of record: what the README says of it, its records, the requests that read it, and the rest of the explanation. */
function Kind({
  about,
  count,
  api,
  file,
  children,
}: {
  about: RegAbout;
  count: number;
  api: string;
  file?: { href: string; name: string };
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={about.id}>
      <h2 id={about.id}>
        {about.title} <span className="h-count">{count}</span>
      </h2>
      {about.introHtml ? <Html as="p" html={about.introHtml} /> : null}
      <p className="meta">
        Schema:{" "}
        <SiteLink href={`/schemas/${about.schema}/`}>
          <code>{about.schema}</code>
        </SiteLink>
        {file ? (
          <>
            . File:{" "}
            <a href={file.href} rel="noopener">
              <code>{file.name}</code>
            </a>
          </>
        ) : null}
      </p>
      {children}
      {about.lookups.length ? (
        <>
          <h3 id={`${about.id}-api`}>Ask the API</h3>
          <Lookups list={about.lookups} origin={api} />
        </>
      ) : null}
      {about.moreHtml.length ? (
        <>
          <h3 id={`${about.id}-more`}>More about {about.title.toLowerCase()}</h3>
          {about.moreHtml.map((html) => (
            <Html as="p" key={html} html={html} />
          ))}
        </>
      ) : null}
    </section>
  );
}

/** A limit table: its id, what it limits, and a row of facts. Its note and its source open under them. */
const LimitTable = ({ table }: { table: RegLimit }) => (
  <li id={table.id}>
    <Head id={table.id}>
      <code>{table.limit}</code> by <code>{table.keyedBy}</code>
    </Head>
    <Facts
      kind="of-table"
      items={[
        ["Publisher", table.publisher],
        ["In effect", <Span key="span" from={table.from} to={table.to} />],
        ["Checked", <Day key="day" day={table.checked} />],
        ["Holds", table.national ? `One amount, ${table.national}` : many(table.amounts, "amount")],
      ]}
    />
    <details>
      <summary>
        {table.note ? (
          <Says shut="Show the source and notes" open="Hide the source and notes" />
        ) : (
          <Says shut="Show the source" open="Hide the source" />
        )}
      </summary>
      {table.note ? <p className="f-meaning">{table.note}</p> : null}
      <Source cite={table.source} checked={table.checked} />
    </details>
  </li>
);

/** What a term comes to, in words: "At least 500", "Any of" a list, "At most the published limit". */
function Is({ term }: { term: RegTerm }) {
  const v = term.value;
  if (v.kind === "none")
    return <>{term.direction === "min" ? "No minimum" : term.direction === "max" ? "No maximum" : "None"}</>;
  const lead = { min: "At least", max: "At most", subset: "Any of", exact: "Exactly" }[term.direction];
  if (v.kind === "list") return <>{lead}</>;
  if (v.kind === "limit")
    return (
      <>
        {v.exclusive ? "Below" : lead} the published limit <code>{v.ref}</code>
      </>
    );
  return (
    <>
      {lead} <code>{v.text}</code>
      {v.dollars ? `, which is ${v.dollars}` : ""}
    </>
  );
}

const Term = ({ term }: { term: RegTerm }) => (
  <li>
    <p className="f-head">
      <code>{term.path}</code>{" "}
      <span className="f-type">
        <Is term={term} />
      </span>
    </p>
    {term.value.kind === "list" ? (
      <p className="f-values">
        {term.value.items.map((item) => (
          <code key={item}>{item}</code>
        ))}
      </p>
    ) : null}
    {term.note ? <p className="f-meaning">{term.note}</p> : null}
    <Source cite={term.source} checked={term.checked} />
  </li>
);

const Rule = ({ rule }: { rule: RegRule }) => (
  <li>
    <p className="f-head">
      <code>{rule.key}</code>{" "}
      <span className="f-type">
        {rule.effect === "ineligible" ? (
          "Not eligible"
        ) : rule.caps ? (
          <>
            Caps <code>{rule.caps}</code>
          </>
        ) : (
          words(rule.effect)
        )}
      </span>
    </p>
    <p className="f-eg">
      When <code>{rule.when}</code>
    </p>
    {rule.note ? <p className="f-meaning">{rule.note}</p> : null}
    <Source cite={rule.source} checked={rule.checked} />
  </li>
);

function Guideline({ guideline: g, repo }: { guideline: RegGuideline; repo: string }) {
  const holds = [many(g.terms.length, "term"), ...(g.rules.length ? [many(g.rules.length, "rule")] : [])].join(" and ");
  return (
    <li id={g.id}>
      <Head id={g.id}>{g.vertical.replace(/_/g, " ")}</Head>
      <p className="reg-title">{g.title}</p>
      {g.aboutHtml ? (
        <Html as="p" className="f-meaning" html={g.aboutHtml} />
      ) : g.aboutWith ? (
        <p className="f-meaning">
          Described with{" "}
          <a href={`#${g.aboutWith}`}>
            <code>{g.aboutWith}</code>
          </a>
          , above.
        </p>
      ) : null}
      <Facts
        kind="of-guideline"
        items={[
          ["Version", g.version],
          ["In effect", <Span key="span" from={g.from} />],
          [
            "Checked",
            g.checked[0] === g.checked[1] ? (
              <Day key="day" day={g.checked[0]} />
            ) : (
              <Span key="days" from={g.checked[0]} to={g.checked[1]} />
            ),
          ],
        ]}
      />
      <details>
        <summary>
          <Says shut={`Show ${holds}`} open={g.rules.length ? "Hide terms and rules" : "Hide terms"} />
        </summary>
        {g.sources.length === 1 ? (
          <p className="reg-source">
            Source: <Cited source={g.sources[0]} />
          </p>
        ) : (
          <div className="reg-source">
            Sources:
            <ul>
              {g.sources.map((source) => (
                <li key={source.document}>
                  <Cited source={source} />
                </li>
              ))}
            </ul>
          </div>
        )}
        <Files json={g.json} file={g.file} repo={repo} />
        <p className="reg-part">Terms</p>
        <ul className="fieldlist">
          {g.terms.map((term) => (
            <Term key={term.key} term={term} />
          ))}
        </ul>
        {g.rules.length ? (
          <>
            <p className="reg-part">Rules</p>
            <ul className="fieldlist">
              {g.rules.map((rule) => (
                <Rule key={rule.key} rule={rule} />
              ))}
            </ul>
          </>
        ) : null}
      </details>
    </li>
  );
}

/** Where a record can be had whole: from the lookup API, and as its file in the repository. */
function Files({ json, file, repo }: { json?: string; file?: string; repo: string }) {
  if (!json && !file) return null;
  return (
    <p className="reg-files">
      {json ? (
        <a href={json} rel="noopener">
          As JSON from the API
        </a>
      ) : null}
      {file ? (
        <a href={`${repo}/blob/main/${file}`} rel="noopener">
          <code>{file}</code>
        </a>
      ) : null}
    </p>
  );
}

/** A question of a set: the attribute it asks for, which leads to that attribute, and how it is asked. */
const Question = ({ question: q }: { question: RegQuestion }) => (
  <>
    <a className="field-name" href={`#${q.attribute}`}>
      <code>{q.attribute}</code>
    </a>{" "}
    <span className="f-type">
      {[
        q.required ? "Required" : "Optional",
        ...(q.attest ? ["the shopper attests"] : []),
        ...(q.roles ? [`of each ${q.roles.join(" and ")}`] : []),
      ].join(", ")}
      {q.when ? (
        <>
          , when <code>{q.when}</code>
        </>
      ) : null}
    </span>
  </>
);

function QuestionSet({ set: s, repo }: { set: RegSet; repo: string }) {
  return (
    <li id={s.id}>
      <Head id={s.id}>{s.line.replace(/_/g, " ")}</Head>
      <p className="reg-title">{s.title}</p>
      <Facts
        kind="of-set"
        items={[
          ["Version", s.version],
          ["Covers", s.scope === "state" ? (s.state ?? "One state") : "National"],
          [
            "Based on",
            s.basedOn ? (
              <>
                <a href={`#${s.basedOn.id}`}>
                  <code>{s.basedOn.id}</code>
                </a>{" "}
                {s.basedOn.version}
              </>
            ) : (
              "None"
            ),
          ],
        ]}
      />
      <details>
        <summary>
          {s.questions.length ? (
            <Says shut={`Show ${many(s.questions.length, "question")}`} open="Hide questions" />
          ) : (
            <Says
              shut={`Show ${many(s.changes.length, "difference")}`}
              open={s.changes.length === 1 ? "Hide the difference" : "Hide differences"}
            />
          )}
        </summary>
        <ul className="reg-questions">
          {s.questions.map((q) => (
            <li key={q.attribute}>
              <Question question={q} />
            </li>
          ))}
          {s.changes.map((c) => (
            <li key={`${c.what} ${c.question.attribute}`}>
              <span className="f-type">{c.what === "adds" ? "Adds" : "Removes"}</span>{" "}
              <Question question={c.question} />
              <p className="f-eg">
                {c.reason ? `Reason: ${words(c.reason).toLowerCase()}. ` : ""}
                {words(c.review)}.
              </p>
              <Source cite={c.source} checked={c.checked} />
            </li>
          ))}
        </ul>
        <Files file={s.file} repo={repo} />
      </details>
    </li>
  );
}

function RegistryPage() {
  const page: Registry = Route.useLoaderData();
  const shell = getRouteApi("__root__").useLoaderData();
  const { get, limits, guidelines, sets, attributes, rules } = page;
  const api = get.api.origin;
  // A filter over the records of every kind, by id, name, publisher and source, as the reader types. Each kind's heading
  // stays, and says so when none of its records matches. There is no filter by date: every fact was checked within a
  // week of the others, so it would sort nothing.
  const [typed, setTyped] = useState("");
  const q = typed.trim().toLowerCase();
  const says = (...parts: (string | undefined)[]) => !q || parts.filter(Boolean).join(" ").toLowerCase().includes(q);
  const tables = limits.tables.filter((t) =>
    says(t.id, t.limit, t.keyedBy, t.publisher, t.from, t.to, t.note, t.source.document),
  );
  const shownGuidelines = guidelines.records.filter((g) =>
    says(g.id, g.title, g.version, g.vertical, g.from, ...g.sources.map((source) => source.document)),
  );
  const shownSets = sets.records.filter((s) => says(s.id, s.title, s.line, s.version, s.state));
  const shownAttributes = attributes.records.filter((a) => says(a.id, a.label, a.subject, a.type, ...a.sources));
  const total = limits.tables.length + guidelines.records.length + sets.records.length + attributes.records.length,
    found = tables.length + shownGuidelines.length + shownSets.length + shownAttributes.length;
  const none = (kind: string) => (
    <p className="meta">
      No {kind} says “{typed.trim()}”.
    </p>
  );
  const parts = (about: RegAbout) => [
    ...(about.lookups.length ? [{ id: `${about.id}-api`, text: "Ask the API" }] : []),
    ...(about.moreHtml.length ? [{ id: `${about.id}-more`, text: `More about ${about.title.toLowerCase()}` }] : []),
  ];
  return (
    <DocLayout
      path="/registry/"
      headings={[
        { id: get.id, text: get.title },
        ...[limits, guidelines, sets, attributes].map((about) => ({
          id: about.id,
          text: about.title,
          children: parts(about),
        })),
        ...(rules ? [{ id: rules.id, text: rules.title }] : []),
      ]}
    >
      <header className="doc-head">
        <Html as="h1" html={page.headingHtml} />
        <a href={page.twin}>View as Markdown</a>
      </header>
      <noscript>
        <link rel="stylesheet" href={noscript} />
      </noscript>
      <article className="reg">
        <Prose as="div" className="tw:contents" html={page.introHtml} />
        <div className="rec-filter script-only">
          <input
            type="search"
            aria-label="Filter the records"
            placeholder={`Filter ${total} records`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <span className="f-count" aria-live="polite">
            {q ? `${found} of ${total} records ${found === 1 ? "matches" : "match"}` : ""}
          </span>
        </div>

        <section aria-labelledby={get.id}>
          <h2 id={get.id}>{get.title}</h2>
          <dl className="reg-ways">
            <div>
              <dt>Ask the lookup API</dt>
              <dd>
                <p>
                  <a href={api} rel="noopener">
                    <Address href={api} />
                  </a>
                </p>
                <Html as="p" html={get.api.html} />
                <p>The requests it answers are listed under each kind of record below.</p>
              </dd>
            </div>
            <div>
              <dt>Download the published files</dt>
              <dd>
                <p>
                  <a href={get.files.index} rel="noopener">
                    <Address href={get.files.index} />
                  </a>
                  , checked with{" "}
                  <a href={get.files.keys} rel="noopener">
                    <code>keys.json</code>
                  </a>
                </p>
                <Html as="p" html={get.files.html} />
              </dd>
            </div>
            <div>
              <dt>Read the repository</dt>
              <dd>
                <p>
                  <a href={get.repo.href} rel="noopener">
                    <code>registry/</code> on GitHub
                  </a>
                </p>
                <Html as="p" html={get.repo.html} />
              </dd>
            </div>
          </dl>
          {get.lookups.length ? <Lookups list={get.lookups} origin={api} /> : null}
          {get.lookupsNoteHtml ? <Html as="p" className="meta" html={get.lookupsNoteHtml} /> : null}
        </section>

        <Kind about={limits} count={limits.tables.length} api={api}>
          {tables.length ? (
            <ul className="fieldlist">
              {tables.map((table) => (
                <LimitTable key={table.id} table={table} />
              ))}
            </ul>
          ) : (
            none("limit table")
          )}
        </Kind>

        <Kind about={guidelines} count={guidelines.records.length} api={api}>
          {shownGuidelines.length ? (
            <ul className="fieldlist">
              {shownGuidelines.map((g) => (
                <Guideline key={g.id} guideline={g} repo={shell.repo} />
              ))}
            </ul>
          ) : (
            none("guideline")
          )}
        </Kind>

        <Kind about={sets} count={sets.records.length} api={api}>
          {shownSets.length ? (
            <ul className="fieldlist">
              {shownSets.map((s) => (
                <QuestionSet key={s.id} set={s} repo={shell.repo} />
              ))}
            </ul>
          ) : (
            none("question set")
          )}
        </Kind>

        <Kind
          about={attributes}
          count={attributes.records.length}
          api={api}
          file={{ href: `${shell.repo}/blob/main/${attributes.file}`, name: attributes.file }}
        >
          {/* An attribute and what it is, how it is typed, and how private it is. */}
          {shownAttributes.length ? null : none("attribute")}
          <div className="table-wrap stack codes reg-attributes" hidden={!shownAttributes.length}>
            <table>
              <thead>
                <tr>
                  <th>Attribute</th>
                  <th>Type</th>
                  <th>Sensitivity</th>
                </tr>
              </thead>
              <tbody>
                {shownAttributes.map((a) => (
                  <tr key={a.id} id={a.id}>
                    <td>
                      <a href={`#${a.id}`}>
                        <code>{a.id}</code>
                      </a>
                      <span>
                        {a.label}. Of a {a.subject}, {a.status.replace(/_/g, " ")}, for {a.usableIn.join(" and ")}.{" "}
                        {a.sources.length === 1 ? "Source" : "Sources, in order"}:{" "}
                        {a.sources.map((source) => source.replace(/_/g, " ")).join(", ")}.
                      </span>
                    </td>
                    <td data-label="Type">
                      {a.type}
                      {a.unit ? `, ${a.unit}` : ""}
                      {a.range
                        ? `, ${[a.range.min != null ? `from ${a.range.min}` : "", a.range.max != null ? `to ${a.range.max}` : ""].filter(Boolean).join(" ")}`
                        : ""}
                      {a.values ? <span className="reg-values">{a.values.join(", ")}</span> : null}
                    </td>
                    <td data-label="Sensitivity">{words(a.sensitivity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Kind>

        {rules ? (
          <section aria-labelledby={rules.id}>
            <h2 id={rules.id}>{rules.title}</h2>
            <Prose as="div" className="tw:contents" html={rules.html} />
          </section>
        ) : null}
      </article>
    </DocLayout>
  );
}
