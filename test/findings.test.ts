/**
 * What an integration needed: market estimates that name no lender's product, credit scores as a band or unknown,
 * rating tiers instead of numbers, and the de-identified application on an anonymous quote request.
 */
import { readFileSync } from "node:fs";
import { Quote } from "../src/core/quote";
import { Scenario } from "../src/core/shopper";
import { RatingMethodology, Rating, ratingIssues } from "../src/extensions/rating";
import { screenFinancingProduct } from "../src/engine/evaluate";
import { FinancingProduct } from "../src/core/financingProduct";
import { DeidentifiedApplication, deidentificationIssues } from "../src/protocol/deidentified";
import { QuoteRequest } from "../src/protocol/requests";
import { ReferenceRouter } from "../src/protocol/router";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));

// ---- 1. market estimates
const est = load("quote.json").valid.find((c: { name: string }) => c.name === "estimate").record;
const market = { ...est, productId: undefined, productVersion: undefined, basis: { kind: "market", program: "30-year fixed", source: "wholesale_rate_sheets" } };
report(Quote.safeParse(market).success, "estimates: a market estimate names no lender's product, only its program and where the figures come from", Quote.safeParse(market).error?.message ?? "");
report(!Quote.safeParse({ ...market, basis: undefined }).success, "estimates: one names a product or a market basis");
report(!Quote.safeParse({ ...market, productId: est.productId, productVersion: est.productVersion }).success, "estimates: not both");
const ind = load("quote.json").valid.find((c: { name: string }) => c.name === "indicative").record;
report(!Quote.safeParse({ ...ind, productId: undefined }).success && !Quote.safeParse({ ...ind, basis: market.basis }).success, "estimates: indicative and provider quotes still name the product, and can't rest on the market");

// ---- 2. credit score bands
const sc = { id: "example:sc-band", asOf: "2026-11-17", family: "financing", vertical: "mortgage", purpose: "purchase", geo: { state: "IL", county: "17031" }, residency: "us_citizen",
  amountCents: 40000000, termMonths: 360, dti: 36, occupancy: "primary", collateral: [{ kind: "property", propertyType: "sfr", units: 1, purchasePriceCents: 50000000 }] };
report(Scenario.safeParse({ ...sc, creditScore: { range: [740, 759], pull: "self_reported" } }).success && Scenario.safeParse({ ...sc, creditScore: { unknown: true, pull: "self_reported" } }).success,
  "credit: a shopper can give a band or say they don't know");
report(!Scenario.safeParse({ ...sc, creditScore: { range: [760, 740], pull: "self_reported" } }).success && !Scenario.safeParse({ ...sc, creditScore: { range: [740, 759], pull: "hard" } }).success,
  "credit: a band runs low to high, and only a self-reported score is a band");
const product = FinancingProduct.parse(load("financing-product.json").valid.find((c: { name: string }) => c.name === "wholesaleConforming").record);   // minimum 640
const codes = (cs: unknown) => screenFinancingProduct(product, { scenario: Scenario.parse({ ...sc, creditScore: cs }) as never }).messages.filter((m) => m.field === "creditScore" || m.code === "eligibility.score_below_min").map((m) => m.code);
report(codes({ range: [740, 759], pull: "self_reported" }).length === 0, "credit: a band wholly above the 640 minimum passes it");
report(codes({ range: [600, 620], pull: "self_reported" }).includes("eligibility.score_below_min"), "credit: a band wholly below it fails");
report(codes({ range: [620, 660], pull: "self_reported" }).includes("eligibility.needs_field"), "credit: a band spanning it asks for the score, never guessing one");
report(codes({ unknown: true, pull: "self_reported" }).includes("eligibility.needs_field"), "credit: not knowing asks for it");
const L = load("licenses.json");
const profile = (min: number) => ({ institutionId: "example:inst_first_bank", version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry",
  accepts: [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], minCreditScore: min }],
  delivery: { webhook: { url: "https://bank.example/hooks", signing: "standard-webhooks" }, fallback: { email: ["q@bank.example"] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const sent: { url: string; body: string }[] = [];
const router = new ReferenceRouter({ profiles: [profile(620)] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: { "example:inst_first_bank": "secret-a-0123456789" },
  now: () => "2026-11-17T15:00:00Z", transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://p.example" });
const req = (id: string, cs: unknown, over: object = {}) => ({ id, scenario: { ...sc, id: `example:sc-${id.split(":")[1]}`, creditScore: cs }, routing: { mode: "matched", maxProviders: 3 }, createdAt: "2026-11-17T15:00:00Z", respondBy: "2026-11-18T15:00:00Z", ...over });
report(router.submit(req("example:qr-low", { range: [600, 619], pull: "self_reported" }) as never).matched.length === 0, "routing: a band wholly below a lender's minimum isn't sent there");
report(router.submit(req("example:qr-span", { range: [610, 630], pull: "self_reported" }) as never).matched.length === 1, "routing: a band that could meet it is sent, and the lender can ask");

// ---- 3. rating tiers
const methodology = { id: "example:mortgage-tiers", schemaVersion: "0.61.1", publisher: "example", version: "1", vertical: "mortgage",
  dimensions: [{ id: "service", label: "Service", definition: "How lenders respond", inputs: ["response times"], tiers: [{ key: "top", label: "Top", definition: "Best band" }, { key: "strong", label: "Strong", definition: "Next band" }] }] };
report(RatingMethodology.safeParse(methodology).success, "ratings: a methodology can rate in named tiers");
report(!RatingMethodology.safeParse({ ...methodology, dimensions: [{ ...methodology.dimensions[0], scale: { min: 0, max: 100 } }] }).success, "ratings: a dimension has a scale or tiers, not both");
const rating = { id: "example:rating-1", schemaVersion: "0.61.1", institutionId: "example:inst_first_bank", methodologyId: methodology.id, methodologyVersion: "1", vertical: "mortgage", market: "national",
  dimension: "service", tier: "top", asOf: "2026-11-17", sampleSize: 40, inputsRef: "x", publishable: true, computedAt: "2026-11-17T15:00:00Z" };
report(Rating.safeParse(rating).success && ratingIssues(Rating.parse(rating), [RatingMethodology.parse(methodology)]).length === 0, "ratings: a lender rated Top, with no number published");
report(ratingIssues(Rating.parse({ ...rating, tier: "elite" }), [RatingMethodology.parse(methodology)]).some((x) => x.includes("tiers")), "ratings: only tiers the methodology defines");
report(!Rating.safeParse({ ...rating, score: 90 }).success, "ratings: a score or a tier, not both");

// ---- 4. the de-identified application
const app = { schemaVersion: "0.61.1", scenarioId: "example:sc-deid",
  borrowers: [{ role: "primary", employment: [{ kind: "salaried", monthsInLine: 60, monthlyIncomeCents: 950000, current: true }], otherIncome: [{ kind: "rental", monthlyIncomeCents: 120000 }], creditScore: { range: [740, 759] }, firstTimeBuyer: false },
    { role: "coborrower", employment: [{ kind: "self_employed", monthsInLine: 30, monthlyIncomeCents: 600000, current: true }] }],
  assets: [{ kind: "checking", balanceCents: 4500000 }, { kind: "retirement", balanceCents: 21000000 }],
  liabilities: [{ kind: "auto", monthlyPaymentCents: 45000, balanceCents: 1800000 }, { kind: "student", monthlyPaymentCents: 31000 }],
  realEstateOwned: [{ propertyType: "condo", use: "investment", state: "IL", valueCents: 27500000, mortgageBalanceCents: 15000000, monthlyRentCents: 210000 }],
  declarations: { bankruptcyMonthsAgo: 84, delinquentFederalDebt: false },
  subject: { state: "IL", county: "17031", propertyType: "sfr", units: 1, occupancy: "primary", priceOrValueCents: 52500000 } };
report(deidentificationIssues(app).length === 0, "de-identified: a full application's shape: income by job, assets, debts, properties owned, declarations", deidentificationIssues(app).join("; "));
report(deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], name: "Pat Shopper" }] }).some((x) => x.includes("not allowed")), "de-identified: a name can't ride along: the allowlist refuses any other field");
report(deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], employment: [{ ...app.borrowers[0].employment[0], employer: "Example Corp" }] }] }).some((x) => x.includes("employer")), "de-identified: nor an employer");
report(deidentificationIssues({ ...app, subject: { ...app.subject, address: "123 Example St" } }).length > 0 && deidentificationIssues({ ...app, subject: { ...app.subject, county: "1703101" } }).length > 0,
  "de-identified: no address, and location no finer than a county");
report(deidentificationIssues({ ...app, subject: { ...app.subject, state: "IL", county: "60614" } }).some((x) => x.includes("isn't in the state")) && deidentificationIssues({ ...app, subject: { ...app.subject, state: "IL", county: "06037" } }).some((x) => x.includes("isn't in the state")),
  "de-identified: a county must lie in the state given, so a ZIP code or another state's county can't ride in as one");
report(deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], creditScore: { score: 123456789 } }] }).length > 0 && deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], creditScore: { range: [312, 5550111] } }] }).length > 0,
  "de-identified: a credit score is on the 300 to 850 scale, not a free number an identifier could ride in");
const sbss = (creditScore: unknown) => deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], creditScore }] });
report(sbss({ score: 180, model: "fico_sbss" }).length === 0 && sbss({ range: [160, 199], model: "fico_sbss" }).length === 0 && sbss({ score: 742, model: "fico_8" }).length === 0,
  "de-identified: a score can name its model, and a FICO SBSS score is on its own 0 to 300 scale", sbss({ score: 180, model: "fico_sbss" }).join("; "));
report(sbss({ score: 742, model: "fico_sbss" }).some((x) => x.includes("0 to 300")) && sbss({ score: 180 }).some((x) => x.includes("300 to 850")) && sbss({ score: 180, model: "vantage_4" }).length > 0,
  "de-identified: an SBSS score off its scale is refused, and a consumer score keeps the 300 to 850 scale");
report(deidentificationIssues({ ...app, ratios: { dti: 12.3456789 } }).length > 0 && deidentificationIssues({ ...app, ratios: { dti: 36.25, ltv: 80 } }).length === 0, "de-identified: ratios to two decimal places");
report(deidentificationIssues({ ...app, scenarioId: "example:jordan-1985-03-14" }).length > 0 && deidentificationIssues({ ...app, scenarioId: "example:sc-3125550111" }).length > 0, "de-identified: a scenario id carrying a date or a phone number is refused");
// 0.91.0: the whole id is judged, namespace included, and it's bounded
report(deidentificationIssues({ ...app, scenarioId: "n123456789:ok" }).length > 0 && deidentificationIssues({ ...app, scenarioId: `example:${"a".repeat(130)}` }).length > 0 && deidentificationIssues({ ...app, scenarioId: "example:sc-7f3a" }).length === 0,
  "de-identified: a scenario id's namespace can't carry a long digit run either, and an id is at most 128 characters");
{
  const { anonymous } = await import("../src/protocol/router/shared");
  const priced = Scenario.parse({ id: "example:sc-hh", asOf: "2026-12-21", family: "financing", vertical: "auto", geo: { state: "IL" }, householdRef: "example:hh-1", subjectAssetId: "example:car-2" });
  const sent = anonymous(priced) as Record<string, unknown>;
  report(!("householdRef" in sent) && !("subjectAssetId" in sent) && Scenario.safeParse(sent).success, "anonymous: providers get neither the household nor the household asset a scenario was priced from, and what they get is a valid Scenario");
}
report(deidentificationIssues({ ...app, borrowers: [{ ...app.borrowers[0], employment: [{ ...app.borrowers[0].employment[0], monthlyIncomeCents: 951234 }] }] }).some((x) => x.includes("rounded to $100")),
  "de-identified: exact figures are refused: income rounds to $100 a month, balances to $1,000, values to $5,000");
const withApp = req("example:qr-deid", { score: 742, pull: "soft" }, { application: { ...app, scenarioId: "example:sc-qr-deid" } });
report(QuoteRequest.safeParse(withApp).success && !QuoteRequest.safeParse({ ...withApp, application: app }).success, "de-identified: it rides on a quote request, for that request's scenario");
const s0 = sent.length;
router.submit(withApp as never);
const ev = sent.slice(s0).map((x) => JSON.parse(x.body)).find((e) => e.type === "quote_request.created");
report(DeidentifiedApplication.safeParse(ev?.data.application).success, "de-identified: lenders receive it with the request, and can check it holds nothing identifying");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
