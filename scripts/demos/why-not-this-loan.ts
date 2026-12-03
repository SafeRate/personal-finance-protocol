/**
 * Demo story "Why not this loan?": Pat's agent asks which of four loan products fit. The screen answers eligible,
 * ineligible or needs information for each, with its reason and the values it used. Then two facts arrive, Pat's income
 * and a low appraisal, and the answers change.
 *
 * This file runs the story against the reference provider with a fixed clock and records every message as it is
 * produced. The products and the limit tables are the conformance suite's: fictional lenders, and example figures that
 * are not the real ones for the county named. Only the `say` lines, titles and notes are written by hand, and the story
 * stops with an error if the screen's decisions are not the ones those lines describe.
 *
 *   bun run scripts/demos/why-not-this-loan.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { ReferenceProvider } from "../../src/protocol/reference";
import { LimitTable } from "../../src/core/limits";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { recorder, calls, type Decision, type Party, type Recording } from "./recorder";
import { PUBLISHER_NAME } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "why-not-this-loan";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast, and four products from the conformance suite
  const PAT = "example:pat", AGENT = "agent:muse", PUBLISHER = "example:pub_market";
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Buying a home", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat", side: "shopper" },
    { id: PUBLISHER, name: PUBLISHER_NAME, role: "Lists loan products from several lenders and screens them against a scenario", side: "provider" },
  ];
  const fixtures = load("financing-product.json").valid as { name: string; record: { id: string; programName: string } }[];
  const product = (name: string) => fixtures.find((c) => c.name === name)!.record;
  const conforming = product("wholesaleConforming"), heloc = product("heloc"), jumbo = product("jumbo"), affordable = product("affordableConventional");
  const products = [conforming, heloc, jumbo, affordable];
  const provider = new ReferenceProvider({ products: products as never, households: [], personKeys: {}, now: () => clock,
    limits: load("limit-table.json").valid.map((c: { record: unknown }) => LimitTable.parse(c.record)) });
  const { steps, push, facts, loanFields } = recorder(parties);

  // ---- one search, recorded, with the screen's answers checked against what the story goes on to say
  type Result = { productId: string; decision: Decision["decision"]; messages: Decision["messages"]; fieldsUsed: Decision["used"] };
  const send = calls(provider, () => clock);
  const search = (title: string, scenario: object, productIds: string[] | undefined, highlight: string, expect: Record<string, Decision["decision"]>, note?: string): Decision[] => {
    const body = { scenario, ...(productIds ? { productIds } : {}) };
    // search_products is open, so the call carries no sign-in and no signature
    const r = send("anyone", "search_products", body);
    push({ kind: "message", from: AGENT, to: PUBLISHER, title, operation: "search_products", channel: "api", marks: ["anonymous"], at: clock, spec: "5-screening-and-explanations", highlight, note, body, ...r });
    const results = (r.result.data as { results: Result[] } | undefined)?.results ?? [];
    for (const [id, decision] of Object.entries(expect)) {
      const got = results.find((x) => x.productId === id)?.decision;
      if (got !== decision) throw new Error(`${SLUG}: the story says ${id} is ${decision}, and the screen says ${got}`);
    }
    return results.map((x) => ({ productId: x.productId, name: products.find((p) => p.id === x.productId)!.programName, decision: x.decision, messages: x.messages, used: x.fieldsUsed }));
  };
  const says = (d: Decision, text: string) => { if (!d.messages.some((m) => m.content.includes(text))) throw new Error(`${SLUG}: ${d.name} no longer says "${text}"`); };
  const ltvOf = (d: Decision) => d.used.find((u) => u.field === "ltv")!.value as number;
  const EXAMPLE_FIGURES = "The county limit and the median income come from the example tables in the conformance suite. They are not the real figures for this county.";

  // ---- 1. which loans fit
  push({ kind: "say", from: PAT, text: "I'm buying a house in Cook County, Illinois for $500,000, with a $400,000 loan. Which loans could I get?" });
  push({ kind: "say", from: AGENT, text: "I'll ask with the loan's details and your 742 score, and without your name." });
  const scenario = { id: "example:sc-why-not", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, amountCents: 40000000,
    termMonths: 360, creditScore: { score: 742, pull: "soft" }, dti: 36, residency: "us_citizen", occupancy: "primary",
    collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000, estimatedValueCents: 51000000 }] };
  const first = search("The agent asks which products fit", scenario, undefined, "amountCents",
    { [conforming.id]: "eligible", [heloc.id]: "ineligible", [jumbo.id]: "ineligible", [affordable.id]: "needs_info" }, "This operation is open. It needs no sign-in, so the publisher is not told who is asking.");
  const of = (list: Decision[], id: string) => list.find((d) => d.productId === id)!;
  says(of(first, conforming.id), "estimated value"); says(of(first, heloc.id), "purchase isn't an eligible purpose"); says(of(first, jumbo.id), "$500,000"); says(of(first, affordable.id), "annualIncomeCents");
  push({ kind: "decisions", title: "What the screen said about four products", note: EXAMPLE_FIGURES, items: first });
  push({ kind: "say", from: AGENT, text: `${conforming.programName} fits, on an estimated value for the house. ${heloc.programName} is not offered for a purchase. ${jumbo.programName} is for loans above $500,000 in this county. ${affordable.programName} depends on your income.` });

  // ---- 2. the income
  push({ kind: "say", from: PAT, text: "I make $90,000 a year." });
  const withIncome = { ...scenario, annualIncomeCents: 9000000 };
  const second = search("The agent asks again, with Pat's income", withIncome, [affordable.id], "annualIncomeCents", { [affordable.id]: "ineligible" });
  says(second[0], "$90,000 is 90% of the $100,000 area median income"); says(second[0], "above the 80% limit");
  push({ kind: "decisions", title: `${affordable.programName}, with the income`, note: EXAMPLE_FIGURES, show: ["annualIncomeCents"], items: second });
  push({ kind: "say", from: AGENT, text: `${affordable.programName} is out. $90,000 is 90% of the median income used for this county, and the program stops at 80%.` });

  // ---- 3. the appraisal, nine days later
  clock = "2026-11-26T15:00:00Z";
  push({ kind: "say", from: PAT, text: "The appraisal came back at $490,000." });
  const appraised = { ...withIncome, asOf: "2026-11-26", collateral: [{ ...scenario.collateral[0], appraisedValueCents: 49000000 }] };
  const third = search("The agent asks again, with the appraisal", appraised, [conforming.id], "appraisedValueCents", { [conforming.id]: "eligible" });
  const before = ltvOf(of(first, conforming.id)), after = ltvOf(third[0]);
  if (!(after > before)) throw new Error(`${SLUG}: the appraisal was meant to raise the loan-to-value, and it went from ${before} to ${after}`);
  push({ kind: "decisions", title: `${conforming.programName}, with the appraisal`, show: ["ltv"], items: third });
  push({ kind: "say", from: AGENT, text: `${conforming.programName} still fits. The loan is now ${after}% of the home's value, up from ${before}%. The appraisal is below the price, and the screen uses the lower of the two.` });

  return { slug: SLUG, title: "Why not this loan?", summary: "Pat's agent asks which loans fit. Each answer comes with its reason and the values behind it.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["scenario", "financing-product"], parties, facts: facts(), loanFields: loanFields(), steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
