// The eligibility explorer: the protocol's own screening code, run in the reader's browser on a loan they describe.
// scripts/build-site.ts bundles this file with the engine and with four products and the limit tables from the
// conformance suite, all checked against their schemas at build time. Nothing the reader enters leaves the page.
import { screenFinancingProduct } from "../src/engine/evaluate";

type Message = { code: string; severity?: string; content: string; path?: string };
type Used = { field: string; value?: unknown; from: string };
type Product = { id: string; programName: string };
declare const __EXPLORER_DATA__: { products: Product[]; limits: unknown[]; scenario: Record<string, unknown> & { collateral: Record<string, unknown>[] } };

const DATA = __EXPLORER_DATA__;
const DECISIONS: Record<string, string> = { eligible: "Eligible", ineligible: "Not eligible", needs_info: "Needs information" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const shown = (field: string, v: unknown) => typeof v === "number" && /Cents$/.test(field) ? `<code>${v}</code> <span class="plain">${dollars(v)}</span>` : `<code>${esc(JSON.stringify(v))}</code>`;

const input = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
/** A dollar amount typed by the reader, as integer cents. Empty is "not given". */
function cents(id: string): number | undefined | "bad" {
  const raw = input(id).value.trim();
  if (raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : "bad";
}

function scenario(): { scenario?: Record<string, unknown>; problem?: string } {
  const price = cents("x-price"), amount = cents("x-amount"), income = cents("x-income"), appraised = cents("x-appraised"), score = Number(input("x-score").value);
  if (price === undefined || price === "bad") return { problem: "Enter the purchase price in dollars." };
  if (amount === undefined || amount === "bad") return { problem: "Enter the loan amount in dollars." };
  if (!Number.isInteger(score) || score < 300 || score > 850) return { problem: "Enter a credit score from 300 to 850." };
  if (income === "bad") return { problem: "Enter the income in dollars, or leave it empty." };
  if (appraised === "bad") return { problem: "Enter the appraised value in dollars, or leave it empty." };
  const base = DATA.scenario;
  return { scenario: { ...base, purpose: input("x-purpose").value, occupancy: input("x-occupancy").value, amountCents: amount,
    creditScore: { ...(base.creditScore as object), score }, ...(income === undefined ? {} : { annualIncomeCents: income }),
    collateral: [{ ...base.collateral[0], purchasePriceCents: price, estimatedValueCents: price, ...(appraised === undefined ? {} : { appraisedValueCents: appraised }) }] } };
}

/** What the screen led with for a product: what blocked it, or what it still needs, or anything else it raised. Each line once. */
function reasons(decision: string, messages: Message[]): string[] {
  const blocking = messages.filter((m) => m.severity === "blocking"), needs = messages.filter((m) => m.code === "eligibility.needs_field");
  return [...new Set((blocking.length ? blocking : decision === "needs_info" ? needs : messages).map((m) => m.content))];
}

function render() {
  const out = document.getElementById("x-out")!, { scenario: s, problem } = scenario();
  if (!s) { out.innerHTML = `<p class="x-problem">${esc(problem!)}</p>`; return; }
  out.innerHTML = `<ul class="dlist">${DATA.products.map((p) => {
    const e = screenFinancingProduct(p as never, { scenario: s, asOf: s.asOf as string, limits: DATA.limits as never }) as { decision: string; messages: Message[]; fieldsUsed: Used[] };
    const why = reasons(e.decision, e.messages), given = e.fieldsUsed.filter((u) => u.value !== undefined), missing = e.fieldsUsed.filter((u) => u.value === undefined);
    return `<li class="decision">
<p class="dhead"><b>${esc(p.programName)}</b> <span class="dlabel ${e.decision}">${DECISIONS[e.decision] ?? esc(e.decision)}</span></p>
${why.length ? `<ul class="reasons">${why.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : `<p class="reasons">The screen raised nothing.</p>`}
<details><summary>Show the working</summary>
<h4>Everything the screen said</h4>
${e.messages.length ? `<ul class="said-all">${e.messages.map((m) => `<li>${esc(m.content)} <code>${esc(m.code)}</code>${m.path ? ` <code>${esc(m.path)}</code>` : ""}</li>`).join("")}</ul>` : "<p>Nothing.</p>"}
<h4>Values used</h4>
<div class="table-wrap"><table class="used"><thead><tr><th>Field</th><th>Value</th><th>Where it came from</th></tr></thead>
<tbody>${given.map((u) => `<tr><td><code>${esc(u.field)}</code></td><td>${shown(u.field, u.value)}</td><td><code>${esc(u.from)}</code></td></tr>`).join("")}</tbody></table></div>
${missing.length ? `<p class="meta">Looked for and not given: ${missing.map((u) => `<code>${esc(u.field)}</code>`).join(", ")}.</p>` : ""}
</details>
</li>`;
  }).join("")}</ul>`;
}

for (const id of ["x-price", "x-amount", "x-score", "x-income", "x-appraised", "x-purpose", "x-occupancy"]) input(id).addEventListener("input", render);
render();
