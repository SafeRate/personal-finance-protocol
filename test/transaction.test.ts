/**
 * A purchase and its parties: Pat and Sam buy a house with a buyer's agent, a listing agent, and a title company as
 * settlement agent. The buyers grant each participant what they need (the agent milestones and letters, the title
 * company the contract and the joint 1003), each document needing both borrowers' grants; participants see only that;
 * grants expire and can be withdrawn.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate, MandateClaims } from "../src/protocol/mandates";
import { PurchaseTransaction } from "../src/protocol/transaction";
import { verifyParticipantLink } from "../src/protocol/shopper";
import { Institution, License } from "../src/core/institution";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

const L = load("licenses.json");
const HH = "example:hh_pat_sam", PAT = "example:pat", SAM = "example:sam";
const patK = generateKeyPairSync("ec", { namedCurve: "P-256" }), samK = generateKeyPairSync("ec", { namedCurve: "P-256" });
const notes: { to: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [] as never, institutions: L.institutions, licenses: L.licenses, products: [], webhookSecrets: {},
  personKeys: { "pat-key": { key: patK.publicKey, personId: PAT, householdRef: HH }, "sam-key": { key: samK.publicKey, personId: SAM, householdRef: HH } },
  now: () => clock, transport: () => 200, notify: (_c, to, _s, body) => notes.push({ to, body }),
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});

// ---- 1. the parties exist as institutions and licensees
const brokerage = { id: "example:inst_realty", schemaVersion: "0.61.1", legalName: "Example Realty LLC", kind: "real_estate_brokerage", identifiers: [], charter: { type: "nonbank", charteringAuthority: "State LLC" } };
const title = { ...brokerage, id: "example:inst_title", legalName: "Example Title Co", kind: "title_company" };
report(Institution.safeParse(brokerage).success && Institution.safeParse(title).success && Institution.safeParse({ ...brokerage, kind: "law_firm" }).success, "parties: brokerages, title companies and law firms are institutions");
const reLicense = { schemaVersion: "0.61.1", holder: { personId: "example:agent_alex" }, state: "IL", regulator: "IDFPR", type: "real_estate_salesperson", number: "475.000001", status: "approved", source: "state_real_estate_commission", verifiedAt: clock };
report(License.safeParse(reLicense).success && License.safeParse({ ...reLicense, type: "attorney", source: "state_bar" }).success, "parties: real estate, title, appraiser and attorney licenses");

// ---- 2. the transaction
const tx = {
  id: "example:tx-1", schemaVersion: "0.61.1", kind: "purchase", householdRef: HH,
  property: { line1: "123 Example St", city: "Chicago", state: "IL", postalCode: "60601" },
  buyers: [{ personId: PAT, borrower: true }, { personId: SAM, borrower: true }], sellers: [{ name: "Example Seller" }],
  parties: [
    { id: "buyer-agent", role: "buyer_agent", name: "Alex Agent", institutionId: "example:inst_realty", personId: "example:agent_alex", license: { state: "IL", number: "475.000001", type: "real_estate_salesperson" }, email: "alex@realty.example" },
    { id: "listing-agent", role: "listing_agent", name: "Lee Lister", email: "lee@otherrealty.example" },
    { id: "title", role: "settlement_agent", name: "Example Title Co", institutionId: "example:inst_title", email: "closings@title.example" }],
  contract: { purchasePriceCents: 52500000, acceptedAt: clock, earnestMoneyCents: 1000000, financingContingencyDate: "2026-12-10", closingDate: "2026-12-30" },
};
report(PurchaseTransaction.safeParse(tx).success, "transaction: buyers (who also borrow), sellers, the agents on both sides, the settlement agent, and the contract", PurchaseTransaction.safeParse(tx).error?.message ?? "");
report(!PurchaseTransaction.safeParse({ ...tx, kind: "refinance" }).success, "transaction: a refinance has no sellers or purchase price");
report(PurchaseTransaction.safeParse({ ...tx, kind: "refinance", sellers: [], contract: { closingDate: "2026-12-30" } }).success && !PurchaseTransaction.safeParse({ ...tx, contract: { closingDate: "2026-12-30" } }).success,
  "transaction: a refinance records its closing date without a price; a purchase contract still has one");
report(PurchaseTransaction.safeParse({ ...tx, buyers: [{ personId: PAT, borrower: false }] }).success, "transaction: a cash buyer buys without borrowing");
report(router.putTransaction(tx as never).length === 0 && router.addMilestone(tx.id, "offer_accepted", "shopper").length === 0, "transaction: recorded, with its first milestone");

// ---- 3. granting participants
let n = 0;
const grant = (k: typeof patK, kid: string, personId: string, claims: object) => signMandate({ id: `example:m-${++n}`, subject: HH, personId, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z",
  humanPresent: true, type: "participant_access", transactionId: tx.id, ...claims } as never, k.privateKey, kid);
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "nobody", scopes: ["milestones"] })]).some((x) => x.includes("isn't a party")), "grant: only to a party in the transaction");
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "buyer-agent", scopes: ["milestones"], transactionId: "example:tx-other" })]).some((x) => x.includes("another transaction")), "grant: for this transaction");
const n0 = notes.length;
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "buyer-agent", scopes: ["milestones", "letters"] })]).length === 0, "grant: Pat lets the buyer's agent see milestones and letters");
const link = notes.slice(n0).find((x) => x.to === "alex@realty.example")?.body.match(/https:\/\/\S+/)?.[0] ?? "";
report(verifyParticipantLink("reply-secret", link, clock)?.participantId === "buyer-agent", "grant: the agent is emailed their own link to the transaction");
const agentView = router.participantView(tx.id, "buyer-agent")!;
report(!!agentView.milestones && agentView.milestones[0].kind === "offer_accepted" && !("contract" in agentView) && !("documents" in agentView), "view: the agent sees milestones, not the contract or documents");
report(router.participantView(tx.id, "listing-agent") === undefined, "view: a party with no grant sees nothing");

// the settlement agent: contract and the joint 1003, which needs both borrowers
const urla = { id: "example:doc-urla", schemaVersion: "0.61.1", kind: "loan_application", people: [PAT, SAM], periodOrDate: "2026-11-17", receivedAt: clock, sha256: sha("1"), storageRef: "vault://urla", sensitivity: "sensitive" };
router.holdDocument(urla as never, HH);
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "title", scopes: ["contract", "documents"], documentIds: [urla.id] })]).some((x) => x.includes(`${SAM}'s data`)), "grant: the joint 1003 needs Sam's grant too");
{ // documents go to a participant only with each person present, as they go to a provider; milestones may be granted by the buyer's agent alone
  const absent = router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "title", scopes: ["contract", "documents"], documentIds: [urla.id], humanPresent: false }),
    grant(samK, "sam-key", SAM, { participantId: "title", scopes: ["documents"], documentIds: [urla.id] })]);
  report(absent.some((x) => x.includes("needs the person present")) && router.participantView(tx.id, "title") === undefined, "grant: documents need the person present", JSON.stringify(absent));
  const alone = { id: "example:m-alone", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: false, type: "participant_access", transactionId: tx.id, participantId: "listing-agent" };
  report(MandateClaims.safeParse({ ...alone, scopes: ["milestones", "letters", "contract"] }).success && !MandateClaims.safeParse({ ...alone, scopes: ["documents"], documentIds: [urla.id] }).success,
    "grant: milestones, letters and the contract may be granted without the person present, documents not (section 6)");
}
const samTitleGrant = grant(samK, "sam-key", SAM, { participantId: "title", scopes: ["documents"], documentIds: [urla.id] });
const samGrantId = JSON.parse(Buffer.from(samTitleGrant.token.split(".")[1], "base64url").toString()).id as string;
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", PAT, { participantId: "title", scopes: ["contract", "documents"], documentIds: [urla.id] }), samTitleGrant]).length === 0,
  "grant: with both, the title company gets the contract and the 1003");
const titleView = router.participantView(tx.id, "title")!;
report(titleView.contract?.closingDate === "2026-12-30" && titleView.documents?.[0].documentId === urla.id && !("milestones" in titleView), "view: the title company sees the contract and the 1003, not the milestones");
report(router.participantFetchDocument(tx.id, "title", urla.id)?.document.sha256 === sha("1") && router.participantFetchDocument(tx.id, "buyer-agent", urla.id) === undefined,
  "fetch: the title company fetches the 1003 through the holder; the buyer's agent can't");
report(router.documentAccessLog(HH).some((a) => a.providerId === `participant:${tx.id}:title`), "fetch: the borrowers can see the title company opened it");
report(router.grantParticipant(tx.id, [grant(patK, "pat-key", "example:stranger", { participantId: "title", scopes: ["contract"] })]).length > 0, "grant: only a buyer can grant");

// ---- 4. withdrawal and expiry
at(10);
const revoke = (k: typeof patK, kid: string, personId: string, id: string) => signMandate({ id: `example:m-rev-${++n}`, subject: HH, personId, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z",
  humanPresent: false, type: "revocation", revokesMandateId: id } as never, k.privateKey, kid);
report(router.revokeConsent(revoke(samK, "sam-key", SAM, samGrantId), HH).length === 0 && router.participantView(tx.id, "title") === undefined && router.participantFetchDocument(tx.id, "title", urla.id) === undefined,
  "withdrawal: when Sam withdraws, the title company loses access", samGrantId);
const shortGrant = signMandate({ id: "example:m-short", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-11-17T16:00:00Z", humanPresent: true, type: "participant_access",
  transactionId: tx.id, participantId: "listing-agent", scopes: ["letters"] } as never, patK.privateKey, "pat-key");
router.grantParticipant(tx.id, [shortGrant]);
report(router.participantView(tx.id, "listing-agent")?.letters !== undefined, "expiry: the listing agent can see letters for an hour");
at(61);
report(router.participantView(tx.id, "listing-agent") === undefined, "expiry: then can't");
router.addMilestone(tx.id, "closed", "provider");
report(router.transactions.get(tx.id)!.status === "closed", "milestones: closing closes the transaction");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
