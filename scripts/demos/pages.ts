/**
 * The demo pages: /demos/ and one page for each recorded story, with their markdown twins. scripts/build-site.ts lays
 * them out with the rest of the site, so a story that no longer plays, or a link that no longer resolves, fails the
 * site build. site/DESIGN.md section 9 describes the parts.
 */
import { ROOTS, type Stability } from "../../src/roots";
import type { Recording, Step, Message, Mark, Grid, Decisions, Decision, Comparison, WhatIf } from "./recorder";
import { copyIssues } from "../design-checks";
import { existsSync, readFileSync } from "node:fs";
import { FinancingProduct } from "../../src/core/financingProduct";
import { LimitTable } from "../../src/core/limits";
import { Scenario } from "../../src/core/shopper";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { record as threeQuotes } from "./three-quotes";
import { record as whyNotThisLoan } from "./why-not-this-loan";
import { record as applyWithConsent } from "./apply-with-consent";
import { record as lendersDesk } from "./lenders-desk";
import { record as offerToBeat } from "./an-offer-to-beat";
import { record as letterCheck } from "./is-this-letter-real";
import { record as takeItBack } from "./take-it-back";
import { record as noPasskey } from "./no-passkey-needed";
import { record as overPoppy } from "./signed-over-poppy";
import { record as keptWord } from "./did-they-keep-their-word";
import { record as twoBorrowers } from "./two-borrowers-two-signatures";

/** The stories, in the order the index lists them. */
const STORIES = [threeQuotes, lendersDesk, whyNotThisLoan, applyWithConsent, twoBorrowers, noPasskey, overPoppy, keptWord, offerToBeat, letterCheck, takeItBack];
/** Every story, played now. */
export const recordings = (): Recording[] => STORIES.map((story) => story());

export const NOTICE = "Simulation. The companies are fictional. Rates are examples, not offers.";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The specification's headings by id, without their section numbers. Set by demoPages. */
let specHeadings = new Map<string, string>();

// ---------------------------------------------------------------- words
const MARKS: Record<Mark, string> = { anonymous: "Anonymous", signed: "Signed", needs_person: "Needs the person", consent: "Consent", draft: "Draft", refused: "Refused" };
const CHANNELS: Record<Message["channel"], string> = { api: "API", webhook: "Webhook", email: "Email", sms: "Text", portal: "Portal", router: "Inside the router", device: "On the person's device", poppy: "Over Poppy", local: "Worked out by the agent" };
const DECISIONS: Record<Decision["decision"], string> = { eligible: "Eligible", ineligible: "Not eligible", needs_info: "Needs information" };
const ANSWERED_BY: Record<string, string> = { pricing_engine: "Pricing engine", portal: "Portal", email: "Email", api: "API" };
const OUTCOMES: Record<WhatIf["outcome"], string> = { refused: "Refused", held: "Handed to the person", invalid: "Not valid" };
const STABILITY: Record<Stability, string> = { stable: "Stable", experimental: "Experimental", under_review: "Under review" };
export const LOAN_FIELDS: Record<string, string> = { family: "the kind of product", vertical: "that it is a mortgage", purpose: "the purpose", state: "the state", amountCents: "the loan amount", termMonths: "the term",
  score: "the credit score", pull: "how the score was pulled", dti: "the debt-to-income ratio", occupancy: "the occupancy", kind: "that the collateral is a property", propertyType: "the property type",
  purchasePriceCents: "the purchase price", county: "the county", residency: "the residency status", units: "the number of units", estimatedValueCents: "the estimated value",
  appraisedValueCents: "the appraised value" };
/** A fact's name inside a sentence: lower case, unless it is a proper name. */
const inSentence = (fact: string) => /^Social Security/.test(fact) ? fact : fact[0].toLowerCase() + fact.slice(1);
const list = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const dollars = (cents: number, withCents = false) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: withCents ? 2 : 0, maximumFractionDigits: withCents ? 2 : 0 })}`;
const pct = (n: number) => `${n.toFixed(3)}%`;
/** The time of day, and the date as well in a story that runs over more than one day. */
const time = (iso: string, withDate: boolean) => `<time datetime="${iso}">${withDate ? `${iso.slice(0, 10)} ` : ""}${iso.slice(11, 16)} UTC</time>`;

// ---------------------------------------------------------------- JSON, cut and colored
/** A long value such as a signature is cut, and the cut says how much is hidden. */
const cut = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (k, x) => typeof x === "string" && x.length > 120 && k !== "text" ? `${x.slice(0, 48)}… (${x.length - 48} more characters)` : x));
function color(json: string, mark?: string): string {
  return json.split("\n").map((line) => {
    const h = esc(line).replace(/(&quot;(?:(?!&quot;).)*&quot;)(\s*:)?|(-?\b\d+(?:\.\d+)?\b)|\b(true|false|null)\b/g, (_m, str, colon, num, lit) =>
      str ? (colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`) : `<span class="n">${num ?? lit}</span>`);
    if (!mark || !line.includes(`"${mark}"`)) return h;
    const m = /^(\s*)(.*?)(,?)$/.exec(h)!;
    return `${m[1]}<span class="hl">${m[2]}</span>${m[3]}`;
  }).join("\n");
}
/** The lines around the one the step is about, with a count of what was left out above and below. */
function excerpt(body: unknown, mark?: string): string {
  const lines = JSON.stringify(cut(body), null, 2).split("\n"), SPAN = 5;
  if (lines.length <= 2 * SPAN + 3) return color(lines.join("\n"), mark);
  const at = Math.max(0, mark ? lines.findIndex((l) => l.includes(`"${mark}"`)) : 0);
  const from = Math.max(0, Math.min(at - SPAN, lines.length - (2 * SPAN + 1))), to = Math.min(lines.length, from + 2 * SPAN + 1);
  const gap = (n: number, where: string) => n ? `<span class="gap">  ${n} ${n === 1 ? "line" : "lines"} ${where}</span>` : "";
  return [gap(from, "above"), color(lines.slice(from, to).join("\n"), mark), gap(lines.length - to, "below")].filter(Boolean).join("\n");
}
const block = (v: unknown, mark?: string) => `<pre><code>${color(JSON.stringify(cut(v), null, 2), mark)}</code></pre>`;

// ---------------------------------------------------------------- the page
function page(rec: Recording): { html: string; md: string } {
  const party = (id: string) => rec.parties.find((p) => p.id === id)!, person = rec.parties[0];
  const days = [...new Set(rec.steps.filter((s): s is Extract<Step, { kind: "message" }> => s.kind === "message").map((s) => s.at.slice(0, 10)))];
  const ledgerParties = rec.parties.filter((p) => p.id in rec.steps[0].knows);
  const specLink = (anchor: string) => {
    if (!specHeadings.has(anchor)) throw new Error(`${rec.slug}: the specification has no #${anchor}`);
    return `<a href="/spec/#${anchor}">Specification: ${esc(specHeadings.get(anchor)!)}</a>`;
  };
  /** What changed in the ledger at this step, in words. */
  const learned = (i: number) => {
    const now = rec.steps[i].knows, before = i ? rec.steps[i - 1].knows : {};
    return Object.entries(now).map(([id, facts]) => [id, facts.filter((f) => !(before[id] ?? []).includes(f))] as const).filter(([, f]) => f.length)
      // a party that sends a fact had it already: the step is where the story first shows that
      .map(([id, f]) => { const s = rec.steps[i]; return `${party(id).name} ${s.kind === "message" && s.from === id ? "has" : "now knows"}: ${list(f.map(inSentence))}.`; });
  };

  /** The section of the specification that defines a mark. What is signed depends on how the message traveled. */
  const markSection = (m: Mark, s: Message): string => {
    const section = m === "anonymous" ? "9-quote-requests-and-responses" : m === "draft" ? "13-email-responses" : m === "refused" ? "4-responses"
      : m === "signed" && s.spec === "prequalification-and-preapproval" ? s.spec   // a letter is signed by its lender
      : m === "signed" && s.channel === "webhook" ? "12-events-and-webhooks" : m === "signed" && (s.channel === "email" || s.channel === "portal" || s.channel === "sms") ? "13-email-responses" : "6-mandates";
    if (!specHeadings.has(section)) throw new Error(`${rec.slug}: the specification has no #${section}`);
    return section;
  };
  const met = new Set<string>();
  /** Each party is introduced with its role the first time it appears in a message. */
  const intro = (ids: string[]) => ids.filter((id) => party(id).side !== "shopper" && !met.has(id) && met.add(id)).map((id) => { const p = party(id);
    return `<p class="intro"><b>${esc((p.legalName ?? p.name).replace(/\.$/, ""))}.</b> ${esc(p.role.replace(/\.?$/, "."))}${p.nmlsId ? ` NMLS ${esc(p.nmlsId)}.` : ""}</p>`; }).join("\n");
  const turn = (s: Extract<Step, { kind: "say" }>) => `<p class="speaker">${esc(party(s.from).name)}</p>\n<p class="said">${esc(s.text)}</p>`;
  const message = (s: Extract<Step, { kind: "message" }>, i: number) => {
    const inside = s.from === s.to, failed = s.delivered === false;
    const route = [s.operation ? `<code>${s.operation}</code>` : "", `<span>${CHANNELS[s.channel]}</span>`, inside ? "" : `<span>${esc(party(s.from).name)} to ${esc(party(s.to).name)}</span>`, s.operation && s.headers?.signature ? "<span>Signed request</span>" : ""].filter(Boolean).join("");
    const marks = [...s.marks.map((m) => `<a class="tmark ${m}" href="/spec/#${markSection(m, s)}">${MARKS[m]}</a>`), failed ? `<span class="tmark refused">Not delivered: HTTP ${s.httpStatus}</span>` : ""].filter(Boolean).join(" ");
    const full = [s.rest ? `<h4>Request</h4>\n<pre><code>${esc(s.rest)}</code></pre>` : "", s.headers ? `<h4>Headers</h4>\n<pre><code>${esc(Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join("\n"))}</code></pre>` : "", `<h4>Body</h4>\n${block(s.body, s.highlight)}`,
      s.result !== undefined ? `<h4>Answer${s.httpStatus ? `: HTTP ${s.httpStatus}` : ""}</h4>\n${block(s.result)}` : ""].filter(Boolean).join("\n");
    // what would have happened had something else been sent: the question, how it ended, and the reference code's reasons
    const whatIfs = (s.whatIfs ?? []).map((w) => `<details class="whatif"><summary>${esc(w.question)}</summary>
<p class="outcome"><span class="tmark${w.outcome === "held" ? "" : " refused"}">${OUTCOMES[w.outcome]}</span> <span class="meta">The reference code said:</span></p>
<ul class="reasons">${w.said.map((x) => `<li>${esc(x.content)}${x.code ? ` <code>${esc(x.code)}</code>` : ""}</li>`).join("")}</ul>
${w.note ? `<p class="note">${esc(w.note)}</p>` : ""}
<details><summary><span class="when-shut">Show what was sent</span><span class="when-open">Hide what was sent</span></summary>
${[w.rest ? `<h4>Request</h4>\n<pre><code>${esc(w.rest)}</code></pre>` : "", `<h4>Body</h4>\n${block(w.body)}`, w.result !== undefined ? `<h4>Answer${w.httpStatus ? `: HTTP ${w.httpStatus}` : ""}</h4>\n${block(w.result)}` : ""].filter(Boolean).join("\n")}
</details>
</details>`).join("\n");
    return `<article class="card${failed ? " undelivered" : ""}">
<p class="route">${route}${time(s.at, days.length > 1)}</p>
<h3>${esc(s.title)}</h3>
${marks ? `<p class="marks">${marks}</p>` : ""}
${intro(inside ? [s.from] : [s.from, s.to])}
<pre><code>${excerpt(s.body, s.highlight)}</code></pre>
${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}
${learned(i).map((l) => `<p class="learned">${esc(l)}</p>`).join("\n")}
<details><summary><span class="when-shut">Show the full message</span><span class="when-open">Hide the full message</span></summary>
${full}
</details>
${whatIfs ? `<div class="whatifs">\n<h4>What if</h4>\n${whatIfs}\n</div>\n` : ""}<p class="links">${specLink(s.spec)}</p>
</article>`;
  };
  /** A difference in words: how much lower or higher the answer is. */
  const differs = (l: Comparison["lines"][number]) => l.delta === 0 ? "Same" : `${/^(noteRate|apr)$/.test(l.key) ? `${Math.abs(l.delta).toFixed(3)} points` : dollars(Math.abs(l.delta), !Number.isInteger(l.delta / 100))} ${l.delta < 0 ? "lower" : "higher"}`;
  const figure = (l: Comparison["lines"][number], v: number) => /^(noteRate|apr)$/.test(l.key) ? pct(v) : dollars(v, !Number.isInteger(v / 100));
  const comparison = (c: Comparison) => { const offered = party(c.offeredBy).name, answer = party(c.answeredBy).name;
    return `<article class="card">
<h3>${esc(c.title)}</h3>
<p class="verdict">${esc(c.summary)}</p>
${c.differences.length ? `<ul class="reasons">${c.differences.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
<div class="table-wrap"><table class="compare">
<thead><tr><th>Line</th><th class="num">${esc(offered)}</th><th class="num">${esc(answer)}</th><th class="num">Difference</th></tr></thead>
<tbody>
${c.lines.map((l) => `<tr${/^[DIJ]$/.test(l.key) ? ' class="total"' : ""}><th scope="row">${esc(l.label)}${l.lenderControlled ? "" : '<span class="via">Mostly not the lender\'s doing</span>'}</th><td class="num" data-label="${esc(offered)}">${figure(l, l.offered)}</td><td class="num" data-label="${esc(answer)}">${figure(l, l.answer)}</td><td class="num" data-label="Difference"><span>${differs(l)}${l.better === "same" ? "" : `<span class="via">${l.better === "answer" ? "Better" : "Worse"}</span>`}</span></td></tr>`).join("\n")}
</tbody></table></div>
<p class="meta">The line under the title is the comparison's own summary. Each difference is ${esc(answer)} against ${esc(offered)}, and "Better" or "Worse" is the comparison's own word for it. Lower is better on every line except lender credits. Taxes, prepaids and escrow mostly depend on the closing date and the property. ${NOTICE}</p>
${c.note ? `<p class="note">${esc(c.note)}</p>` : ""}
<p class="links">${specLink("offers-to-beat")}</p>
</article>`; };
  const grid = (g: Grid) => `<article class="card">
<h3>${esc(g.title)}</h3>
<div class="table-wrap"><table class="quotes">
<thead><tr><th>Lender</th><th class="num">Rate</th><th class="num">APR</th><th class="num">Points</th><th class="num">Monthly payment</th></tr></thead>
<tbody>
${g.rows.map((r) => `<tr${r.assumption ? ' class="has-note"' : ""}><td class="lender">${esc(r.name)}<span class="via">By ${(ANSWERED_BY[r.channel] ?? esc(r.channel)).toLowerCase()}</span></td><td class="num" data-label="Rate">${pct(r.noteRate)}</td><td class="num" data-label="APR">${pct(r.apr)}</td><td class="num" data-label="Points">${r.points}</td><td class="num" data-label="Monthly payment">${dollars(r.paymentCents, true)}</td></tr>${
  r.assumption ? `\n<tr class="rownote"><td colspan="5">${esc(r.assumption)}</td></tr>` : ""}`).join("\n")}
</tbody></table></div>
<p class="meta">Monthly payment is principal and interest only, computed from each rate, the ${dollars(g.amountCents)} loan and its ${g.termMonths}-month term. It leaves out taxes and insurance. Rows are in the order the router returns them. ${NOTICE}</p>
</article>`;

  /** What the screen led with for a product: what blocked it, or what it still needs, or anything else it raised. Each line once. */
  const reasons = (item: Decision) => {
    const blocking = item.messages.filter((m) => m.severity === "blocking"), needs = item.messages.filter((m) => m.code === "eligibility.needs_field");
    return [...new Set((blocking.length ? blocking : item.decision === "needs_info" ? needs : item.messages).map((m) => m.content))];
  };
  const shown = (field: string, v: unknown) => typeof v === "number" && /Cents$/.test(field) ? `<code>${v}</code> <span class="plain">${dollars(v)}</span>` : `<code>${esc(JSON.stringify(v))}</code>`;
  const decisions = (d: Decisions) => `<article class="card">
<h3>${esc(d.title)}</h3>
<ul class="dlist">
${d.items.map((item) => { const why = reasons(item), given = item.used.filter((u) => u.value !== undefined), missing = item.used.filter((u) => u.value === undefined);
  return `<li class="decision">
<p class="dhead"><b>${esc(item.name)}</b> <span class="dlabel ${item.decision}">${DECISIONS[item.decision]}</span></p>
${why.length ? `<ul class="reasons">${why.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : `<p class="reasons">The screen raised nothing.</p>`}
${(d.show ?? []).map((f) => item.used.find((u) => u.field === f)).filter((u) => u?.value !== undefined).map((u) => `<p class="used-one"><code>${esc(u!.field)}</code> is ${shown(u!.field, u!.value)}, from <code>${esc(u!.from)}</code></p>`).join("\n")}
<details><summary><span class="when-shut">Show the working</span><span class="when-open">Hide the working</span></summary>
<h4>Everything the screen said</h4>
${item.messages.length ? `<ul class="said-all">${item.messages.map((m) => `<li>${esc(m.content)} <code>${esc(m.code)}</code>${m.path ? ` <code>${esc(m.path)}</code>` : ""}</li>`).join("")}</ul>` : "<p>Nothing.</p>"}
<h4>Values used</h4>
<div class="table-wrap"><table class="used"><thead><tr><th>Field</th><th>Value</th><th>Where it came from</th></tr></thead>
<tbody>${given.map((u) => `<tr><td><code>${esc(u.field)}</code></td><td>${shown(u.field, u.value)}</td><td><code>${esc(u.from)}</code></td></tr>`).join("")}</tbody></table></div>
${missing.length ? `<p class="meta">Looked for and not given: ${missing.map((u) => `<code>${esc(u.field)}</code>`).join(", ")}.</p>` : ""}
</details>
</li>`; }).join("\n")}
</ul>
${d.note ? `<p class="meta">${esc(d.note)}</p>` : ""}
<p class="links">${specLink("5-screening-and-explanations")}</p>
</article>`;

  const agent = rec.parties.find((p) => p.side === "shopper" && p.id !== person.id);
  /** Whose business a step is: the sides of whoever speaks, sends or receives. A view of the story is chosen by these. */
  const who = (s: Step) => [...new Set(s.kind === "say" ? [party(s.from).side] : s.kind === "message" ? [party(s.from).side, party(s.to).side] : s.kind === "decisions" || s.kind === "comparison" ? ["shopper", "provider"] : ["shopper"])].join(" ");
  const steps = rec.steps.map((s, i) => `<li id="step-${i + 1}" class="dstep ${s.kind === "say" ? `turn ${party(s.from).side === "shopper" && s.from !== agent?.id ? "person" : "agent"}` : s.kind}" data-who="${who(s)}" data-knows="${esc(JSON.stringify(s.knows))}">
${s.kind === "say" ? turn(s) : s.kind === "grid" ? grid(s) : s.kind === "decisions" ? decisions(s) : s.kind === "comparison" ? comparison(s) : message(s, i)}
</li>`).join("\n");
  // a story in which nothing is sent to anyone new has no table: its own notes say why
  const ledgerNotes = (ledgerParties.length ? [rec.facts.includes("Loan details") && rec.loanFields.length ? `Loan details are ${list(rec.loanFields.map((f) => LOAN_FIELDS[f] ?? f))}.` : "", agent ? `${agent.name} holds all of these from the start.` : "",
    ...(rec.ledgerNotes ?? []), "This table counts only what the messages in this story carry."] : rec.ledgerNotes ?? []).filter(Boolean);
  const NO_ONE = "No one learns anything new in this story.";

  const final = rec.steps.at(-1)!.knows;
  const cell = (knows: boolean) => knows ? "Knows" : "Doesn't know";
  const ledgerCell = (id: string, f: string) => { const k = (final[id] ?? []).includes(f); return `<td data-party="${esc(id)}" data-fact="${esc(f)}" class="${k ? "yes" : "no"}">${cell(k)}</td>`; };
  const ledger = `<aside class="ledger" aria-labelledby="ledger-h">
<h2 id="ledger-h">Who knows what</h2>
<p class="meta" id="ledger-when">After the last step</p>
${ledgerParties.length ? "" : `<p class="ledger-none">${NO_ONE}</p>`}<div class="table-wrap ledger-table"${ledgerParties.length ? "" : " hidden"}><table>
${ledgerParties.length > 2
  ? `<thead><tr><th></th>${rec.facts.map((f) => `<th>${esc(f)}</th>`).join("")}</tr></thead>
<tbody>
${ledgerParties.map((p) => `<tr><th scope="row">${esc(p.name)}</th>${rec.facts.map((f) => ledgerCell(p.id, f)).join("")}</tr>`).join("\n")}
</tbody>`
  // with one or two parties the table reads better turned: a row for each fact
  : `<thead><tr><th></th>${ledgerParties.map((p) => `<th>${esc(p.name)}</th>`).join("")}</tr></thead>
<tbody>
${rec.facts.map((f) => `<tr><th scope="row">${esc(f)}</th>${ledgerParties.map((p) => ledgerCell(p.id, f)).join("")}</tr>`).join("\n")}
</tbody>`}</table></div>
<ul class="ledger-list">
${ledgerParties.map((p) => `<li data-party-line="${esc(p.id)}"><b>${esc(p.name)}</b> <span>${(final[p.id] ?? []).length ? `knows ${list(final[p.id].map(inSentence))}.` : "knows none of these."}</span></li>`).join("\n")}
</ul>
${ledgerNotes.map((n) => `<p class="meta">${esc(n)}</p>`).join("\n")}
</aside>`;

  const sides = ([["Shopper's side", "shopper"], ["Between them", "router"], ["Companies", "provider"]] as const).map(([name, side]) => [name, rec.parties.filter((p) => p.side === side)] as const).filter(([, ps]) => ps.length);
  const cast = `<section class="cast" aria-labelledby="cast-h">
<h2 id="cast-h">Who is in this story</h2>
<div class="sides">
${sides.map(([name, ps]) => `<div><h3>${name}</h3><dl>${ps.map((p) => `<div><dt>${esc(p.legalName ?? p.name)}</dt><dd>${esc(p.role.replace(/\.?$/, "."))}${p.nmlsId ? ` NMLS ${esc(p.nmlsId)}.` : ""}</dd></div>`).join("")}</dl></div>`).join("\n")}
</div>
${rec.castNote ? `<p class="cast-note">${esc(rec.castNote)}</p>\n` : ""}</section>`;

  const records = rec.records.filter((r) => ROOTS[r])
    .map((r) => `<a href="/schemas/${r}/">${esc(r[0].toUpperCase() + r.slice(1).replace(/-/g, " "))}</a> <span class="label ${ROOTS[r].stability}">${STABILITY[ROOTS[r].stability]}</span>`);
  const html = `<p class="video-only video-title">Personal Finance Protocol: ${esc(rec.title)}</p>
<header class="demo-head">
<p class="eyebrow"><a href="/demos/">Demos</a></p>
<h1>${esc(rec.title)}</h1>
<p class="lede">${esc(rec.summary)}</p>
<p class="notice">${NOTICE}</p>
<p class="meta">Every message below was produced by the reference code. Its clock ${days.length > 1 ? `runs from ${days[0]} to ${days.at(-1)}` : `is fixed at ${days[0]}`}. Schema ${rec.schemaVersion}.</p>
<p class="meta records">Records shown: ${records.join(", ")}</p>
</header>
<div class="demo-body">
<section class="dstory" aria-labelledby="story-h">
<h2 id="story-h">The story</h2>
<div class="viewas" role="group" aria-label="View as" hidden>
<span>View as</span>
<button type="button" class="btn" data-view="shopper" aria-pressed="true">Shopper</button>
<button type="button" class="btn" data-view="lender" aria-pressed="false">Lender</button>
<button type="button" class="btn" data-view="developer" aria-pressed="false">Developer</button>
<span class="viewas-note meta" aria-live="polite"></span>
</div>
<div class="stepper" hidden>
<button type="button" class="btn" data-go="prev">Previous</button>
<span class="count" aria-live="polite"></span>
<button type="button" class="btn primary" data-go="next">Next</button>
<button type="button" class="btn" data-go="all">All steps</button>
</div>
<ol class="dsteps">
${steps}
</ol>
</section>
${ledger}
</div>
${cast}
<p class="video-only video-foot">${NOTICE} Schema ${rec.schemaVersion}.</p>`;

  // ---- the markdown twin: the same transcript
  const code = (v: unknown) => "```json\n" + JSON.stringify(cut(v), null, 2) + "\n```";
  const md = [`# ${rec.title}`, rec.summary, NOTICE, `Recorded from the reference code. Schema ${rec.schemaVersion}.`, "## Who is in this story",
    rec.parties.map((p) => `- ${p.legalName ?? p.name}: ${p.role.replace(/\.?$/, ".")}${p.nmlsId ? ` NMLS ${p.nmlsId}.` : ""}`).join("\n"), ...(rec.castNote ? [rec.castNote] : []), "## The story",
    ...rec.steps.map((s, i) => s.kind === "say" ? `${i + 1}. ${party(s.from).name}: ${s.text}`
      : s.kind === "grid" ? [`${i + 1}. ${s.title}`, "", "| Lender | Rate | APR | Points | Monthly payment | Answered by | Priced as asked |", "| --- | ---: | ---: | ---: | ---: | --- | --- |",
          ...s.rows.map((r) => `| ${r.name} | ${pct(r.noteRate)} | ${pct(r.apr)} | ${r.points} | ${dollars(r.paymentCents, true)} | ${ANSWERED_BY[r.channel] ?? r.channel} | ${r.assumption ?? "Yes"} |`)].join("\n")
      : s.kind === "comparison" ? [`${i + 1}. ${s.title}`, "", `   - ${s.summary}`, ...s.differences.map((d) => `   - ${d}`), ...(s.note ? [`   - ${s.note}`] : []), "",
          `| Line | ${party(s.offeredBy).name} | ${party(s.answeredBy).name} | Difference | Better or worse | Set by the lender |`, "| --- | ---: | ---: | ---: | --- | --- |",
          ...s.lines.map((l) => `| ${l.label} | ${figure(l, l.offered)} | ${figure(l, l.answer)} | ${differs(l)} | ${l.better === "same" ? "Same" : l.better === "answer" ? "Better" : "Worse"} | ${l.lenderControlled ? "Yes" : "Mostly not"} |`)].join("\n")
      : s.kind === "decisions" ? [`${i + 1}. ${s.title}`, "", ...s.items.map((item) => `   - ${item.name}: ${DECISIONS[item.decision]}. ${reasons(item).join(" ") || "The screen raised nothing."}`), ...(s.note ? [`   - ${s.note}`] : []), "", code(s.items)].join("\n")
      : [`${i + 1}. ${s.title}`, "", `   - ${[s.operation ? `Operation: \`${s.operation}\`` : "", `By: ${CHANNELS[s.channel].toLowerCase()}`, s.from === s.to ? "" : `From ${party(s.from).name} to ${party(s.to).name}`, `At ${s.at}`].filter(Boolean).join(". ")}.`,
          s.marks.length ? `   - Marks: ${s.marks.map((m) => MARKS[m]).join(", ")}.` : "", s.delivered === false ? `   - Not delivered: HTTP ${s.httpStatus}.` : "", s.note ? `   - ${s.note}` : "", ...learned(i).map((l) => `   - ${l}`),
          ...(s.whatIfs ?? []).map((w) => `   - ${w.question} ${OUTCOMES[w.outcome]}. The reference code said: ${w.said.map((x) => x.content).join(" ")}${w.note ? ` ${w.note}` : ""}`), "", code(s.body),
          s.result !== undefined ? `Answer${s.httpStatus ? `, HTTP ${s.httpStatus}` : ""}:\n\n${code(s.result)}` : ""].filter((x) => x !== "").join("\n")),
    "## Who knows what, after the last step", ledgerParties.length ? [`| | ${rec.facts.join(" | ")} |`, `| --- | ${rec.facts.map(() => "---").join(" | ")} |`,
      ...ledgerParties.map((p) => `| ${p.name} | ${rec.facts.map((f) => cell((final[p.id] ?? []).includes(f))).join(" | ")} |`)].join("\n") : NO_ONE,
    ledgerNotes.join(" "),
  ].join("\n\n") + "\n";
  return { html, md };
}

// ---------------------------------------------------------------- the record validator
const VALIDATOR = "Paste a record, choose its type, and see whether it passes the published JSON Schema.";
const validatorPage = (origin: string): DemoPage => {
  const title = (name: string) => (JSON.parse(readFileSync(`json-schema/${ROOTS[name].stability === "stable" ? "core" : "extensions"}/${name}.schema.json`, "utf8")) as { title?: string }).title ?? name;
  const example = (name: string) => { if (!existsSync(`conformance/${name}.json`)) return false; const f = JSON.parse(readFileSync(`conformance/${name}.json`, "utf8")); return Array.isArray(f?.valid) && !!f.valid[0]?.record; };
  const groups = (["stable", "experimental", "under_review"] as Stability[]).map((stab) => [stab, Object.keys(ROOTS).filter((n) => ROOTS[n].stability === stab).sort()] as const).filter(([, names]) => names.length);
  return { path: "/demos/validator/", title: "Record validator", description: VALIDATOR, script: "/validator.js",
    body: `<header class="demo-head">
<p class="eyebrow"><a href="/demos/">Demos</a></p>
<h1>Record validator</h1>
<p class="lede">${VALIDATOR}</p>
<p class="meta">The check runs in your browser. Nothing you paste leaves the page. Schema ${SCHEMA_VERSION}.</p>
<p class="meta">This checks a record's shape. The reference code applies further rules that JSON Schema cannot express, and <a href="/conformance/">the conformance suite</a> covers those.</p>
</header>
<div class="demo-body explorer">
<section aria-labelledby="record-h">
<h2 id="record-h">The record</h2>
<div class="x-fields">
<label for="v-schema">Record type</label>
<select id="v-schema">${groups.map(([stab, names]) => `<optgroup label="${STABILITY[stab]}">${names.map((n) => `<option value="${n}" data-example="${example(n) ? "yes" : "no"}"${n === "quote-request" ? " selected" : ""}>${esc(title(n))}</option>`).join("")}</optgroup>`).join("")}</select>
<label for="v-record">The record, as JSON</label>
<textarea id="v-record" rows="16" spellcheck="false" autocomplete="off"></textarea>
</div>
<p class="acts"><button type="button" class="btn primary" id="v-check" disabled>Check it</button> <button type="button" class="btn" id="v-example">Use the example</button></p>
<p class="meta" id="v-example-why" hidden>The conformance suite has no example for this record type.</p>
</section>
<section aria-labelledby="result-h">
<h2 id="result-h">The result</h2>
<div id="v-out" aria-live="polite"><p>This page needs JavaScript, because it runs the check in your browser. Every schema is also published as a file: see <a href="/schemas/">the schemas</a>.</p></div>
</section>
</div>`,
    markdown: `# Record validator\n\n${VALIDATOR}\n\nThe check runs in the reader's browser, against the JSON Schema published for the record type chosen. Nothing pasted leaves the page. It checks a record's shape; the reference code applies further rules that JSON Schema cannot express.\n\nThe schemas themselves: ${origin}/schemas.md\n` };
};

// ---------------------------------------------------------------- the pages
export type DemoPage = { path: string; title: string; description: string; body: string; markdown: string;
  /** A script the page needs besides the stepping one. */
  script?: string };

// ---------------------------------------------------------------- the eligibility explorer
const EXPLORER_PRODUCTS = ["wholesaleConforming", "heloc", "jumbo", "affordableConventional"];
/** What the explorer's script is built with: four products and the limit tables from the conformance suite, and a scenario to start from, each parsed here so the browser gets them complete. */
export function explorerData() {
  const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8")).valid as { name: string; record: unknown }[];
  const products = load("financing-product.json");
  return { products: EXPLORER_PRODUCTS.map((n) => FinancingProduct.parse(products.find((c) => c.name === n)!.record)), limits: load("limit-table.json").map((c) => LimitTable.parse(c.record)),
    scenario: Scenario.parse({ id: "example:sc-explorer", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, amountCents: 40000000, termMonths: 360,
      creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen", occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000, estimatedValueCents: 50000000 }] }) };
}
const EXPLORER = "Describe a loan and see what the screen says about four example products, and why.";
const explorerPage = (origin: string): DemoPage => ({ path: "/demos/explorer/", title: "Eligibility explorer", description: EXPLORER, script: "/explorer.js",
  body: `<header class="demo-head">
<p class="eyebrow"><a href="/demos/">Demos</a></p>
<h1>Eligibility explorer</h1>
<p class="lede">${EXPLORER}</p>
<p class="notice">${NOTICE}</p>
<p class="meta">This page runs the protocol's screening code in your browser. Nothing you enter leaves the page. Schema ${SCHEMA_VERSION}.</p>
</header>
<div class="demo-body explorer">
<section aria-labelledby="loan-h">
<h2 id="loan-h">The loan</h2>
<div class="x-fields">
<label for="x-price">Purchase price, in dollars</label><input id="x-price" type="number" inputmode="numeric" min="0" step="1000" value="500000">
<label for="x-amount">Loan amount, in dollars</label><input id="x-amount" type="number" inputmode="numeric" min="0" step="1000" value="400000">
<label for="x-score">Credit score</label><input id="x-score" type="number" inputmode="numeric" min="300" max="850" step="1" value="742">
<label for="x-income">Income a year, in dollars. Leave empty to see what the screen asks for</label><input id="x-income" type="number" inputmode="numeric" min="0" step="1000">
<label for="x-appraised">Appraised value, in dollars. Leave empty if there is no appraisal yet</label><input id="x-appraised" type="number" inputmode="numeric" min="0" step="1000">
<label for="x-purpose">Purpose</label><select id="x-purpose"><option value="purchase">Buying a home</option><option value="rate_term_refi">Refinancing</option><option value="cash_out_refi">Refinancing and taking cash out</option></select>
<label for="x-occupancy">Occupancy</label><select id="x-occupancy"><option value="primary">Living in it</option><option value="second_home">A second home</option><option value="investment">An investment</option></select>
</div>
<p class="meta">The state is Illinois and the county is 17031, because the example tables cover only that county. The county limit and the median income in those tables are examples. They are not the real figures.</p>
</section>
<section aria-labelledby="out-h">
<h2 id="out-h">What the screen says</h2>
<div id="x-out" aria-live="polite"><p>This page needs JavaScript, because it runs the screening code in your browser. <a href="/demos/why-not-this-loan/">The recorded story</a> shows the same screen without it.</p></div>
<p class="links"><a href="/spec/#5-screening-and-explanations">Specification: ${esc(specHeadings.get("5-screening-and-explanations") ?? "Screening and explanations")}</a></p>
</section>
</div>`,
  markdown: `# Eligibility explorer\n\n${EXPLORER}\n\n${NOTICE}\n\nThis page runs the protocol's screening code in the reader's browser, on a purchase price, a loan amount, a credit score, an income, an appraised value, a purpose and an occupancy that the reader enters. It screens four example products from the conformance suite and gives each decision, its reasons and the values used. Nothing entered leaves the page.\n\nThe same screen, recorded with fixed inputs: [Why not this loan?](${origin}/demos/why-not-this-loan.md)\n` });
const INDEX = "Stories played against the reference code. Each one shows the conversation, the messages behind it and who learns what.";

/**
 * Every demo page, the index first. `spec` is the specification's headings by id, and `origin` the site's address for
 * links in the twins. `played` is the stories already played, when the caller has them: they are played here otherwise.
 */
export function demoPages(spec: Map<string, string>, origin: string, played?: Recording[]): DemoPage[] {
  specHeadings = new Map([...spec].map(([id, text]) => [id, text.replace(/^\d+[a-z]?\.\s*/, "")]));
  const recordings = played ?? STORIES.map((story) => story());
  const messagesIn = (rec: Recording) => rec.steps.filter((s) => s.kind === "message").length;
  const whatIfsIn = (rec: Recording) => rec.steps.reduce((n, s) => n + (s.kind === "message" ? s.whatIfs?.length ?? 0 : 0), 0);
  const pages: DemoPage[] = [{ path: "/demos/", title: "Demos", description: INDEX,
    body: `<header class="demo-head">
<h1>Demos</h1>
<p class="lede">${INDEX}</p>
<p class="notice">${NOTICE}</p>
</header>
<ul class="demo-list">
${recordings.map((rec) => `<li><a href="/demos/${rec.slug}/"><b>${esc(rec.title)}</b><span>${esc(rec.summary)}</span><span class="meta">${rec.steps.length} steps, ${messagesIn(rec)} of them messages${whatIfsIn(rec) ? `, and ${whatIfsIn(rec)} what-ifs` : ""}</span></a></li>`).join("\n")}
</ul>
<h2 class="demo-list-h">Watch</h2>
<ul class="demo-list">
<li><a href="/videos/"><b>Videos</b><span>Stories from this page, each set to a short narration.</span><span class="meta">With captions</span></a></li>
</ul>
<h2 class="demo-list-h">Try it yourself</h2>
<ul class="demo-list">
<li><a href="/demos/explorer/"><b>Eligibility explorer</b><span>${EXPLORER}</span><span class="meta">Runs in your browser</span></a></li>
<li><a href="/demos/validator/"><b>Record validator</b><span>${VALIDATOR}</span><span class="meta">Runs in your browser</span></a></li>
</ul>`,
    markdown: `# Demos\n\n${INDEX}\n\n${NOTICE}\n\n${recordings.map((rec) => `- [${rec.title}](${origin}/demos/${rec.slug}.md): ${rec.summary}`).join("\n")}\n- [Eligibility explorer](${origin}/demos/explorer.md): ${EXPLORER}\n- [Record validator](${origin}/demos/validator.md): ${VALIDATOR}\n` },
    ...recordings.map((rec) => { const { html, md } = page(rec); return { path: `/demos/${rec.slug}/`, title: rec.title, description: rec.summary, body: html, markdown: md }; }),
    explorerPage(origin), validatorPage(origin)];
  // the validator simulates nothing: it checks what the reader pastes, so it carries no simulation notice
  for (const p of pages) if (p.path !== "/demos/validator/" && !p.body.includes(NOTICE)) throw new Error(`${p.path}: the simulation notice is missing`);
  // what was written by hand for each story: its lines, titles and notes. What the reference code said is left as it is.
  const written = (rec: Recording) => [rec.title, rec.summary, ...(rec.ledgerNotes ?? []), ...(rec.castNote ? [rec.castNote] : []), ...rec.steps.flatMap((s) => s.kind === "say" ? [s.text] : [s.title, ...("note" in s && s.note ? [s.note] : []),
    ...(s.kind === "message" ? (s.whatIfs ?? []).flatMap((w) => [w.question, ...(w.note ? [w.note] : [])]) : [])])].join("\n");
  const issues = [...copyIssues("/demos/", INDEX), ...copyIssues("/demos/explorer/", EXPLORER), ...copyIssues("/demos/validator/", VALIDATOR), ...recordings.flatMap((rec) => copyIssues(`/demos/${rec.slug}/`, written(rec)))];
  if (issues.length) throw new Error(issues.join("\n"));
  return pages;
}
