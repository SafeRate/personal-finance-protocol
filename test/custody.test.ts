/**
 * Custody: who actually holds the assets behind an investment account. An app that's an introducing broker names its
 * clearing firm (and needs an active clearing agreement with it), how assets are held, whose SIPC membership covers
 * them, any excess coverage, and securities lending; accounts and holdings say who holds them and how.
 */
import { readFileSync } from "node:fs";
import { InvestmentProduct, custodyIssues } from "../src/extensions/investmentProduct";
import { Relationship } from "../src/protocol/relationships";
import { Holding, Household } from "../src/core/shopper";
import { DeidentifiedApplication } from "../src/protocol/deidentified";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

const product = {
  id: "example:brokerage", schemaVersion: "0.49.15", institutionId: "example:inst_app_broker", programName: "Example Brokerage", effectiveDate: "2026-11-01",
  meta: { version: 1, recordedAt: "2026-11-17T12:00:00Z", status: "active", sources: [{ kind: "lender_api", ref: "example", retrievedAt: "2026-11-17T11:00:00Z" }], freshness: { expected: "monthly", staleAfterHours: 800 } },
  wrappers: ["taxable", "roth_ira"], kind: "self_directed", eligibleAssetClasses: ["equity", "etf", "treasury"], sipcMember: true, fractionalShares: true, treasuryAuctions: true,
  custody: { model: "introducing_broker", clearingFirmId: "example:inst_clearing", holdingMethods: ["street_name", "book_entry_fed"], sipcMemberId: "example:inst_clearing",
    excessCoverage: { underwriter: "Example Underwriters", aggregateLimitCents: 15000000000 }, securitiesLending: "fully_paid_opt_in" },
};
const parsed = InvestmentProduct.safeParse(product);
report(parsed.success, "custody: an app that's an introducing broker names its clearing firm, how assets are held, whose SIPC membership covers them, excess coverage, and lending", parsed.success ? "" : parsed.error.message.slice(0, 300));
report(!InvestmentProduct.safeParse({ ...product, custody: { ...product.custody, clearingFirmId: undefined } }).success, "custody: an introducing broker must name its clearing firm");
report(!InvestmentProduct.safeParse({ ...product, custody: { ...product.custody, sipcMemberId: undefined } }).success, "custody: a SIPC member says which member carries the accounts");
report(!InvestmentProduct.safeParse({ ...product, custody: { model: "treasurydirect", holdingMethods: ["street_name"] } }).success, "custody: TreasuryDirect holds directly with the Treasury, not in street name");
const rel = Relationship.parse({ id: "example:rel-clearing", schemaVersion: "0.49.15", principalId: "example:inst_clearing", agentId: "example:inst_app_broker", kind: "clearing_agreement", scope: {}, status: "active",
  effectiveFrom: "2026-01-01", source: "agreement_on_file", verifiedAt: "2026-11-17T12:00:00Z" });
report(custodyIssues(parsed.data!, [rel], "2026-11-17").length === 0, "custody: the clearing agreement backs it");
report(custodyIssues(parsed.data!, [{ ...rel, status: "terminated" }], "2026-11-17").some((x) => x.includes("no active clearing agreement")), "custody: without an active clearing agreement, it's flagged");
const holding = { ...load("holding.json").valid[0].record, heldVia: "book_entry_fed" };
report(Holding.safeParse(holding).success && !Holding.safeParse({ ...holding, heldVia: "under_the_mattress" }).success, "holdings: say how each position is held (a Treasury as a Fed book entry)");
const hh = load("household.json").valid.find((c: { record: { accounts: { family: string }[] } }) => c.record.accounts.some((a) => a.family === "investment"))?.record;
if (hh) { const acct = hh.accounts.find((a: { family: string }) => a.family === "investment");
  report(Household.safeParse({ ...hh, accounts: hh.accounts.map((a: { id: string }) => (a === acct ? { ...a, custodianId: "example:inst_clearing" } : a)) }).success, "accounts: name who actually holds the assets"); }

// the de-identified application can carry exact ratios beside its rounded figures
const deid = load("deidentified-application.json").valid[0].record;
report(DeidentifiedApplication.safeParse({ ...deid, ratios: { ltv: 79.9, cltv: 79.9, dti: 44.8 } }).success && !DeidentifiedApplication.safeParse({ ...deid, ratios: { ltv: 79.9, income: 1 } }).success,
  "de-identified: exact LTV and DTI travel beside the rounded figures, so rounding can't move a loan across a pricing threshold");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
