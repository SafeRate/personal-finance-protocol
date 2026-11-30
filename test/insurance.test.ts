/**
 * Insurance distribution: a carrier gives a managing general agent delegated authority, the MGA sub-appoints a retail
 * agency, and the agency's producer quotes for the carrier through that chain. Brokers represent the buyer and disclose
 * how they're paid; networks and wholesalers are links in the chain; every hop must be active and cover the request.
 */
import { readFileSync } from "node:fs";
import { ReferenceRouter } from "../src/protocol/router";
import { chainIssues, Relationship } from "../src/protocol/relationships";
import { QuoteResponse } from "../src/protocol/requests";
import { Quote } from "../src/core/quote";
import { Institution, License } from "../src/core/institution";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const clock = "2026-11-17T15:00:00Z";

const L = load("licenses.json");
const template = L.institutions.find((i: { id: string }) => i.id === "example:inst_chicago_broker");
const inst = (id: string, legalName: string, kind: string) => ({ ...template, id, legalName, kind, identifiers: [{ scheme: "naic", value: "99999" }] });
const CARRIER = "example:inst_carrier", MGA = "example:inst_mga", WHOLESALE = "example:inst_wholesale_broker", NETWORK = "example:inst_agency_network", AGENCY = "example:inst_retail_agency", BROKER = "example:inst_ins_broker";
const institutions = [...L.institutions, inst(CARRIER, "Example Carrier Insurance Co", "insurer"), inst(MGA, "Example MGA LLC", "managing_general_agent"), inst(WHOLESALE, "Example Wholesale Brokers", "wholesale_broker"),
  inst(NETWORK, "Example Agency Network", "agency_network"), inst(AGENCY, "Example Retail Agency", "independent_agency"), inst(BROKER, "Example Insurance Brokers", "insurance_broker")];

// ---- 1. the parties
report(["managing_general_agent", "wholesale_broker", "agency_network", "insurance_broker"].every((k) => Institution.safeParse(inst(`example:inst_${k}`, k, k)).success), "parties: MGAs, wholesale brokers, agency networks, and insurance brokers are institutions");
const lic = { schemaVersion: "0.49.14", holder: { institutionId: BROKER }, state: "IL", regulator: "IL Department of Insurance", type: "insurance_broker", number: "IL-B-1", status: "approved", source: "state_doi", verifiedAt: clock };
report(License.safeParse(lic).success && License.safeParse({ ...lic, type: "surplus_lines_broker" }).success && License.safeParse({ ...lic, holder: { institutionId: MGA }, type: "managing_general_agent" }).success,
  "parties: insurance broker, surplus lines broker, and MGA licenses");

// ---- 2. relationships and chains
const rel = (id: string, principalId: string, agentId: string, kind: string, scope: object = {}, status = "active") =>
  ({ id: `example:rel-${id}`, schemaVersion: "0.49.14", principalId, agentId, kind, scope, status, effectiveFrom: "2026-01-01", source: "agreement_on_file", verifiedAt: clock });
const relationships = [
  rel("carrier-mga", CARRIER, MGA, "delegated_authority", { verticals: ["homeowners"], states: ["IL"], lines: ["property", "casualty"], authority: { quote: true, underwrite: true, bind: true } }),
  rel("mga-agency", MGA, AGENCY, "producer_agreement", { verticals: ["homeowners"], states: ["IL"], authority: { quote: true, bind: false } }),
  rel("carrier-wholesale", CARRIER, WHOLESALE, "carrier_appointment", { verticals: ["homeowners"], states: ["IL", "WI"] }),
  rel("wholesale-network", WHOLESALE, NETWORK, "producer_agreement", { verticals: ["homeowners"], states: ["IL"] }),
  rel("network-broker", NETWORK, BROKER, "network_membership", { verticals: ["homeowners"], states: ["IL"] }),
  rel("agency-sam", AGENCY, "example:agent_sam", "employment"),
];
report(relationships.every((r) => Relationship.safeParse(r).success), "relationships: delegated authority (with underwriting and binding), producer agreements, network membership");
const parsed = relationships.map((r) => Relationship.parse(r));
const at = { vertical: "homeowners", state: "IL", onDate: "2026-11-17" };
report(chainIssues(parsed, [CARRIER, MGA, AGENCY], at).length === 0, "chain: carrier → MGA → agency holds");
report(chainIssues(parsed, [CARRIER, AGENCY], at).some((x) => x.includes("no active relationship")), "chain: the agency has no direct appointment with the carrier");
report(chainIssues(parsed, [CARRIER, MGA, AGENCY], { ...at, state: "WI" }).length > 0, "chain: not in a state a hop doesn't cover");
report(chainIssues(parsed, [CARRIER, MGA, AGENCY], at, "bind").some((x) => x.includes("no authority to bind")) && chainIssues(parsed, [CARRIER, MGA], at, "bind").length === 0,
  "chain: the MGA may bind; the agency, under its producer agreement, may not");
report(chainIssues(parsed, [CARRIER, WHOLESALE, NETWORK, BROKER], at).length === 0, "chain: carrier → wholesaler → network → broker holds, four parties deep");
report(chainIssues(parsed.map((r) => (r.id === "example:rel-wholesale-network" ? { ...r, status: "suspended" as const } : r)), [CARRIER, WHOLESALE, NETWORK, BROKER], at).length > 0, "chain: a suspended hop breaks it");
report(chainIssues(parsed, [CARRIER, MGA, CARRIER], at).some((x) => x.includes("loop")), "chain: no loops");

// ---- 3. quoting through the chain
const homeQuote = load("quote.json").valid.find((c: { name: string }) => c.name === "homeownersQuote")?.record ?? load("quote.json").valid.find((c: { record: { carrierId?: string } }) => c.record.carrierId)?.record;
const profile = (id: string, over: object = {}) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts: [{ requestType: "quote_request", verticals: ["homeowners"], states: ["IL"] }],
  delivery: { fallback: { email: [`quotes@${id.split(":")[1].replace(/_/g, "-")}.example`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 }, ...over });
const router = new ReferenceRouter({
  profiles: [profile(AGENCY), profile(BROKER)] as never, institutions, licenses: [...L.licenses, { ...lic, holder: { institutionId: AGENCY }, type: "insurance_producer", linesOfAuthority: ["property", "casualty"], number: "IL-A-1" },
    { ...lic, number: "IL-B-1" }], relationships: relationships as never, products: [], webhookSecrets: {},
  now: () => clock, transport: () => 200, notify: () => {}, replySecret: "r", replyDomain: "reply.example", portalUrl: "https://publisher.example",
});
const home = { id: "example:sc-home-ins", asOf: "2026-11-17", family: "insurance", vertical: "homeowners", geo: { state: "IL" }, collateral: [{ kind: "property", propertyType: "sfr" }] };
router.submit({ id: "example:qr-ins", scenario: home, routing: { mode: "chosen", providerIds: [AGENCY, BROKER] }, createdAt: clock, respondBy: "2026-11-18T15:00:00Z" } as never);
const quoteFrom = (providerId: string, provider: object) => ({ ...homeQuote, id: `example:q-${providerId.split("_").at(-1)}`, scenarioId: home.id, carrierId: CARRIER,
  provider: { ...homeQuote.provider, institutionId: providerId, ...provider } });
const response = (providerId: string, chain: string[], provider: object) => ({ id: `example:resp-${providerId.split("_").at(-1)}-${chain.length}`, requestId: "example:qr-ins", providerId, onBehalfOf: CARRIER, chain,
  respondedBy: { kind: "system", systemId: "rater" }, status: "quoted", channel: "api", entry: "manual", respondedAt: clock, quotes: [quoteFrom(providerId, provider)] });
const agentProvider = { kindAtQuote: "independent_agency", role: "agent", represents: "carrier" };
report(router.receive(response(AGENCY, [], agentProvider) as never).some((x) => x.includes("no active relationship")), "quoting: without naming the MGA, the agency can't quote for the carrier");
report(router.receive(response(AGENCY, [MGA], agentProvider) as never).length === 0, "quoting: through the MGA, it can", router.receive(response(AGENCY, [MGA], agentProvider) as never).join("; "));
const brokerProvider = (over: object = {}) => ({ kindAtQuote: "insurance_broker", role: "broker", represents: "buyer", compensation: { basis: "commission", note: "paid by the carrier" }, ...over });
report(!Quote.safeParse(quoteFrom(BROKER, brokerProvider({ compensation: undefined }))).success, "brokers: one representing the buyer discloses how it's paid");
report(!Quote.safeParse(quoteFrom(BROKER, brokerProvider({ represents: "carrier" }))).success, "brokers: an insurance broker represents the buyer, not the carrier");
const brokerIssues = router.receive(response(BROKER, [WHOLESALE, NETWORK], brokerProvider()) as never);
report(brokerIssues.length === 0, "brokers: the broker quotes the carrier through the wholesaler and its network, disclosing its commission", brokerIssues.join("; "));
report(!QuoteResponse.safeParse({ ...response(AGENCY, [MGA], agentProvider), onBehalfOf: undefined }).success, "responses: a chain runs from a named principal");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
