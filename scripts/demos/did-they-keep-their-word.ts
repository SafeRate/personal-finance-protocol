/**
 * Demo story "Did they keep their word?": a lender's Loan Estimate arrives, and Pat's agent holds it against the quote
 * that lender gave first. The comparison is the protocol's own code, run on the shopper's side. It says how far each
 * figure moved, whether the lender gave a reason, and which charges rose.
 *
 * This file runs the story against the comparison in src/engine/variance.ts and records what it returns. It follows
 * the fidelity checks in test/routing.test.ts. The lender is fictional. Its rates and charges are the story's own
 * inputs; each payment and APR is computed from them, and every difference is the comparison's. Only the `say` lines,
 * titles and notes are written by hand, and the story stops with an error if the comparison stops reading the way those
 * lines describe.
 *
 * A first quote is not binding, and the story says so. The comparison sorts charges into the groups of
 * 12 CFR 1026.19(e)(3), as variance.ts explains; the story reports what it flags and makes no claim about the law.
 *
 *   bun run scripts/demos/did-they-keep-their-word.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { Quote } from "../../src/core/quote";
import { quoteVariance, DEFAULT_TOLERANCE } from "../../src/engine/variance";
import { monthlyPrincipalAndInterestCents } from "../../src/engine/options";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { recorder, type Party, type Recording } from "./recorder";
import { cast } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "did-they-keep-their-word";
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function record(): Recording {
  // ---- the cast
  const L = cast();
  const BANK = "example:inst_first_bank", PAT = "example:pat", AGENT = "agent:muse";
  const bank = L.institutions.find((i: { id: string }) => i.id === BANK) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const bankName = bank.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, ""), nmlsId = bank.identifiers.find((x) => x.scheme === "nmls")!.value;
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: `Applied to ${bankName} after its first quote`, side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat, and it kept the first quote", side: "shopper" },
    { id: BANK, name: bankName, legalName: bank.legalName, role: "The lender. It has held Pat's application since before this story began", side: "provider", nmlsId, holdsRecord: true },
  ];
  const { steps, push, facts, loanFields } = recorder(parties);

  // ---- the two quotes. The rate and each charge are inputs. The APR is the rate at which the payments are worth the
  // amount financed: here the loan less the origination charge, the one charge these quotes count in the APR.
  const LOAN = 40000000, MONTHS = 360;
  const aprPct = (rate: number, financeChargeCents: number) => {
    const payment = monthlyPrincipalAndInterestCents(LOAN, rate, MONTHS);
    let lo = 0, hi = 0.05;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2, pv = payment * (1 - (1 + m) ** -MONTHS) / m; pv > LOAN - financeChargeCents ? (lo = m) : (hi = m); }
    return Math.round(((lo + hi) / 2) * 12 * 100 * 1000) / 1000;
  };
  const fixture = (name: string) => structuredClone(load("quote.json").valid.find((c: { name: string }) => c.name === name).record);
  const provider = { institutionId: BANK, kindAtQuote: "bank", role: "lender", channel: "retail", affiliated: false, nmlsId };
  const fees = (origination: number) => [{ type: "origination", amountCents: origination, leSection: "A", inApr: true }, { type: "appraisal", amountCents: 65000, leSection: "B", inApr: false },
    { type: "title_search", amountCents: 120000, leSection: "C", inApr: false }];
  const terms = (rate: number, origination: number) => ({ fees: fees(origination), headline: { value: aprPct(rate, origination), unit: "pct", basis: "apr" },
    detail: { family: "financing", noteRate: rate, apr: aprPct(rate, origination), aprMethod: "reg_z_actuarial", discountPoints: 0 } });
  const FIRST_AT = "2026-11-10T15:00:00Z", LE_AT = "2026-11-17T15:00:00Z";
  const first = Quote.parse({ ...fixture("indicative"), id: "example:q-first", scenarioId: "example:sc-word", provider, lenderOfRecordId: undefined, createdAt: FIRST_AT, expiresAt: "2026-11-11T15:00:00Z",
    paymentSchedule: undefined, commitment: undefined, ...terms(5.875, 200000) });
  const base = fixture("providerQuoteWithLoanEstimate");
  const estimate = Quote.parse({ ...base, id: "example:q-loan-estimate", scenarioId: "example:sc-word", applicationId: "example:app-word", provider, lenderOfRecordId: undefined, createdAt: LE_AT, expiresAt: "2026-11-27T00:00:00Z",
    paymentSchedule: undefined, commitment: undefined, loanEstimate: { ...base.loanEstimate, issuedAt: LE_AT, deliveredAt: LE_AT }, basedOnQuoteId: first.id, varianceReasons: ["market_moved"], ...terms(6.25, 320000) });
  const rateOf = (q: typeof first) => (q.detail as { noteRate: number }).noteRate;
  const quoteCard = (q: typeof first, at: string, title: string, highlight: string, note: string) =>
    push({ kind: "message", from: BANK, to: AGENT, title, channel: "api", marks: [], at, spec: "honoring-a-response", highlight, note, body: { quote: q } });

  // ---- 1. the Loan Estimate arrives
  push({ kind: "say", from: PAT, text: `${bankName}'s Loan Estimate is here. Is it what they quoted me last week?` });
  push({ kind: "say", from: AGENT, text: "I kept the first quote. The Loan Estimate names the quote it is based on, so I can hold one against the other." });
  quoteCard(first, FIRST_AT, `The quote ${bankName} gave first`, "noteRate", "A first quote is not binding. It is kept so that later figures can be measured against it.");
  quoteCard(estimate, LE_AT, `${bankName}'s Loan Estimate, as a quote`, "basedOnQuoteId", "A later quote names the one it is based on. Where it differs, the lender gives its reasons.");

  // ---- 2. the comparison, run by the agent
  const v = quoteVariance(first, estimate, DEFAULT_TOLERANCE, LOAN);
  push({ kind: "message", from: AGENT, to: AGENT, title: "The agent compares the two", channel: "local", marks: [], at: LE_AT, spec: "honoring-a-response", highlight: "outcome",
    note: "The comparison is the protocol's own code, and it runs on the shopper's side. Nothing is sent to the lender. It measures the rate, the APR, points and the charges, and says whether each difference is within tolerance, explained or unexplained.",
    body: { tolerance: DEFAULT_TOLERANCE, comparison: v } });
  const d = v.deltas, points = (n: number) => n.toFixed(3);
  // what the lines below say, checked against what the comparison returned
  if (v.outcome !== "explained" || v.reasons.join() !== "market_moved" || !(d.noteRate! > DEFAULT_TOLERANCE.noteRate) || !(d.apr! > DEFAULT_TOLERANCE.apr) || d.feesBySectionCents.A !== 120000 || d.feesCents !== 120000
    || v.feeToleranceBreaches.join() !== "zero" || d.feesBySectionCents.B !== 0 || d.feesBySectionCents.C !== 0)
    throw new Error(`${SLUG}: the comparison no longer reads the way the agent describes it: ${JSON.stringify(v)}`);
  push({ kind: "say", from: AGENT, text: `It is not the same. The rate is ${points(d.noteRate!)} points higher than the first quote, at ${rateOf(estimate).toFixed(3)}%, and the APR is ${points(d.apr!)} points higher. ${bankName} gives a reason for the change: the market moved.` });
  push({ kind: "say", from: AGENT, text: `The origination charge is ${dollars(d.feesBySectionCents.A)} higher. The appraisal and title charges are unchanged. The first quote wasn't binding, so nothing forbids the change. The comparison flags it all the same, because origination is a charge the lender sets itself.` });
  push({ kind: "say", from: PAT, text: "So the rate I can understand. The fee I should ask about." });
  push({ kind: "say", from: AGENT, text: `That is how the comparison reads. It counts the change as explained overall, since ${bankName} gave a reason, and it names the origination charge as the part that rose. What you do about it is yours to decide.` });

  return { slug: SLUG, title: "Did they keep their word?", summary: "A Loan Estimate is held against the lender's first quote. The comparison says how far each figure moved, whether a reason was given, and which charges rose.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["quote"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: [`The comparison runs on Pat's side, and nothing in this story is sent to ${bankName}, which has held Pat's application since before it began.`], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
