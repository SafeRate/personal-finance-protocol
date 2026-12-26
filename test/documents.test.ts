/**
 * Shared documents: Pat and Sam build their joint 1003 with the holder (a publisher like Safe Rate) and keep pay stubs
 * there, then grant a broker access. Grants name documents by id; a joint document needs both borrowers' consent; the
 * broker gets links, fetches through the holder, and every fetch is logged; new versions follow where the grant asks;
 * expiry and withdrawal end access.
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { ReferenceRouter } from "../src/protocol/router";
import { signMandate } from "../src/protocol/mandates";
import { Document } from "../src/core/primitives";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
let clock = "2026-11-17T15:00:00Z";
const at = (minutes: number) => { clock = new Date(Date.parse("2026-11-17T15:00:00Z") + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"); };
const sha = (c: string) => `sha256:${c.repeat(64).slice(0, 64)}`;   // a digest names its algorithm (0.61.0)

const L = load("licenses.json");
const A = "example:inst_first_bank", B = "example:inst_chicago_broker";
const accepts = [{ requestType: "quote_request", verticals: ["mortgage"], purposes: ["purchase"], states: ["IL"], loanAmountCents: { min: 10000000, max: 200000000 }, minCreditScore: 620 }];
const profile = (id: string, host: string) => ({ institutionId: id, version: 1, updatedAt: "2026-11-01T00:00:00Z", hostedBy: "registry", accepts,
  delivery: { webhook: { url: `https://${host}/hooks`, signing: "standard-webhooks" }, fallback: { email: [`quotes@${host}`] } }, responseChannels: ["api"], commitments: { acknowledgeWithinMinutes: 30, respondWithinHours: 4 } });
const HH = "example:hh_pat_sam", OTHER_HH = "example:hh_other", PAT = "example:pat", SAM = "example:sam";
const { privateKey: patKey, publicKey: patPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { privateKey: samKey, publicKey: samPub } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const sent: { url: string; body: string }[] = [];
const router = new ReferenceRouter({
  profiles: [profile(B, "broker.example"), profile(A, "bank.example")] as never, institutions: L.institutions, licenses: L.licenses, products: [],
  webhookSecrets: { [B]: "secret-b-0123456789", [A]: "secret-a-0123456789" },
  personKeys: { "pat-key": { key: patPub, personId: PAT, householdRef: HH }, "sam-key": { key: samPub, personId: SAM, householdRef: HH } },
  now: () => clock, transport: (url, _h, body) => { sent.push({ url, body }); return 200; }, notify: () => {},
  replySecret: "reply-secret", replyDomain: "reply.publisher.example", portalUrl: "https://publisher.example",
});
type K = readonly [typeof patKey, string, string];
const pat: K = [patKey, "pat-key", PAT], sam: K = [samKey, "sam-key", SAM];
let n = 0;
const consent = (k: K, ids: string[], over: object = {}) => signMandate({ id: `example:m-doc-${++n}`, subject: HH, personId: k[2], issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
  type: "data_sharing_consent", providerId: B, fields: ["documents"], ssn: false, documents: { ids, updates: "share" }, ...over } as never, k[0], k[1]);
const idOf = (m: { token: string }) => JSON.parse(Buffer.from(m.token.split(".")[1], "base64url").toString()).id as string;

// ---- 1. the documents the borrowers keep with the holder
const doc = (id: string, over: object = {}) => ({ id, schemaVersion: "0.61.1", kind: "pay_stub", periodOrDate: "2026-11-01", receivedAt: clock, sha256: sha("a"),
  storageRef: `vault://${id}`, sensitivity: "sensitive", contentType: "application/pdf", ...over });
const urla = doc("example:doc-urla", { kind: "loan_application", people: [PAT, SAM], sha256: sha("1"), contentType: "application/xml" });
const stub = doc("example:doc-stub-pat", { subject: { personId: PAT }, sha256: sha("2") });
report(Document.safeParse(urla).success && Document.parse(urla).version === 1, "documents: the joint 1003 (as a MISMO file) names both borrowers whose data it holds", Document.safeParse(urla).error?.message ?? "");
report(router.holdDocument(urla as never, HH).length === 0 && router.holdDocument(stub as never, HH).length === 0, "documents: the holder keeps the 1003 and Pat's pay stub");
router.holdDocument(doc("example:doc-other", { subject: { personId: "example:someone" } }) as never, OTHER_HH);
report(router.holdDocument(urla as never, HH).some((x) => x.includes("new version has its own id")), "documents: a document isn't overwritten; a new version gets its own id");

// ---- 2. granting access
report(router.shareDocuments(B, [consent(pat, [urla.id])], HH).some((x) => x.includes(`holds ${SAM}'s data`)), "share: the joint 1003 needs Sam's consent too");
report(router.shareDocuments(B, [consent(pat, [urla.id], { providerId: A })], HH).some((x) => x.includes("different provider")), "share: a consent names the provider it shares with");
report(router.shareDocuments(B, [consent(pat, [stub.id], { humanPresent: false })], HH).some((x) => x.includes("present")), "share: sharing documents needs the person present");
report(router.shareDocuments(B, [consent(pat, ["example:doc-other"])], HH).some((x) => x.includes("isn't one of this household's")), "share: only the household's own documents");
const patConsent = consent(pat, [urla.id, stub.id]), samConsent = consent(sam, [urla.id]);
const s0 = sent.length;
report(router.shareDocuments(B, [patConsent, samConsent], HH).length === 0, "share: with both consents, the 1003 and Pat's pay stub are shared with the broker");
const shared = sent.slice(s0).map((x) => JSON.parse(x.body)).find((e) => e.type === "documents.shared");
report(!!shared && shared.data.documents.length === 2 && shared.data.documents.every((d: { fetch: string }) => d.fetch.startsWith("https://publisher.example/documents/"))
  && !sent.slice(s0).some((x) => x.body.includes("vault://")) && sent.slice(s0).every((x) => x.url.includes("broker.example")), "share: the broker gets a link to each, never the bytes or where they're stored");

// ---- 3. fetching through the holder, logged
at(10);
const got = router.fetchDocument(B, urla.id);
report(got?.document.sha256 === sha("1") && got.url.endsWith(encodeURIComponent(urla.id)), "fetch: the broker fetches the 1003 through the holder, with its hash to check");
report(router.fetchDocument(A, urla.id) === undefined, "fetch: a lender without a grant gets nothing");
const log = router.documentAccessLog(HH);
report(log.length === 1 && log[0].providerId === B && log[0].documentId === urla.id && log[0].at === clock, "fetch: the borrowers can see who opened what, and when");

// ---- 4. new versions
at(20);
report(router.holdDocument({ ...urla, id: "example:doc-urla-v2", supersedes: urla.id, version: 3, sha256: sha("3") } as never, HH).some((x) => x.includes("next version")), "versions: numbered in order");
report(router.holdDocument({ ...urla, id: "example:doc-urla-x", supersedes: "example:doc-other", version: 2 } as never, HH).some((x) => x.includes("doesn't hold")), "versions: only of the household's own documents");
const s1 = sent.length;
router.holdDocument({ ...urla, id: "example:doc-urla-v2", supersedes: urla.id, version: 2, sha256: sha("3") } as never, HH);
const upd = sent.slice(s1).map((x) => JSON.parse(x.body)).find((e) => e.type === "document.updated");
report(!!upd && upd.data.supersedes === urla.id && upd.data.version === 2 && router.fetchDocument(B, "example:doc-urla-v2")?.document.version === 2,
  "versions: the borrowers update the 1003; the grant asked for updates, so the broker is told and can fetch version 2");
report(router.fetchDocument(B, urla.id)?.document.version === 1, "versions: and keeps version 1 for its records");
{
  // a new version that adds someone, or is a different kind of document, isn't shared under the old grant
  const s2 = sent.length;
  router.holdDocument({ ...urla, id: "example:doc-urla-v3", supersedes: "example:doc-urla-v2", version: 3, sha256: sha("4"), people: [PAT, SAM, "example:coborrower"] } as never, HH);
  report(!sent.slice(s2).some((x) => JSON.parse(x.body).type === "document.updated") && !router.fetchDocument(B, "example:doc-urla-v3"),
    "versions: one that adds a coborrower isn't shared under the old grant; it needs the new person's consent");
  const s3 = sent.length;
  router.holdDocument({ ...urla, id: "example:doc-urla-v3b", supersedes: "example:doc-urla-v2", version: 3, sha256: sha("5"), kind: "tax_return" } as never, HH);
  report(!sent.slice(s3).some((x) => JSON.parse(x.body).type === "document.updated") && !router.fetchDocument(B, "example:doc-urla-v3b"), "versions: nor one that's a different kind of document");
  const s4 = sent.length;
  router.holdDocument({ ...urla, id: "example:doc-urla-v3c", supersedes: "example:doc-urla-v2", version: 3, sha256: sha("6"), people: undefined, subject: { personId: "example:someone-new" } } as never, HH);
  report(!sent.slice(s4).some((x) => JSON.parse(x.body).type === "document.updated") && !router.fetchDocument(B, "example:doc-urla-v3c"), "versions: nor one whose subject is someone new");
}
const stubA = signMandate({ id: "example:m-stub-a", subject: HH, personId: PAT, issuedAt: clock, expiresAt: "2026-11-17T16:00:00Z", humanPresent: true, type: "data_sharing_consent", providerId: A,
  fields: ["documents"], ssn: false, documents: { ids: [stub.id], updates: "none" } } as never, patKey, "pat-key");
report(router.shareDocuments(A, [stubA], HH).length === 0, "versions: Pat shares the pay stub with the bank too, without updates, for an hour");
const s2 = sent.length;
router.holdDocument({ ...stub, id: "example:doc-stub-pat-v2", supersedes: stub.id, version: 2, sha256: sha("4") } as never, HH);
report(!sent.slice(s2).some((x) => x.url.includes("bank.example")) && router.fetchDocument(A, "example:doc-stub-pat-v2") === undefined && router.fetchDocument(B, "example:doc-stub-pat-v2") !== undefined,
  "versions: the bank, without updates, doesn't get the new pay stub; the broker, with them, does");

// ---- 5. expiry and withdrawal
at(70);
report(router.fetchDocument(A, stub.id) === undefined, "expiry: the bank's hour is up");
const revoke = (k: K, id: string) => signMandate({ id: `example:m-rev-${++n}`, subject: HH, personId: k[2], issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: false, type: "revocation", revokesMandateId: id } as never, k[0], k[1]);
report(router.revokeConsent(revoke(sam, idOf(patConsent)), HH).some((x) => x.includes("only the person")), "withdrawal: Sam can't withdraw Pat's consent");
const s3 = sent.length;
report(router.revokeConsent(revoke(sam, idOf(samConsent)), HH).length === 0, "withdrawal: Sam withdraws Sam's consent");
const rev = sent.slice(s3).map((x) => JSON.parse(x.body)).find((e) => e.type === "consent.revoked");
report(router.fetchDocument(B, urla.id) === undefined && router.fetchDocument(B, "example:doc-urla-v2") === undefined && !!rev && rev.data.kind === "documents" && rev.data.deletionDueBy,
  "withdrawal: the joint 1003 (both versions) can't be fetched any more, and the broker is told when to delete it");
report(router.fetchDocument(B, stub.id) !== undefined, "withdrawal: Pat's own pay stub, under Pat's consent alone, is still shared");

// 0.103.0: the shopper takes a document out of a share without revoking the consent; the rest stays shared
{
  const before = sent.length;
  report(router.narrowDocumentShare(B, ["example:doc-nobody"], OTHER_HH).some((x) => x.includes("not shared")), "narrow: only a document this household shared with the provider");
  report(router.narrowDocumentShare(B, [stub.id], OTHER_HH).some((x) => x.includes("not shared")), "narrow: another household can't take back Pat's pay stub");
  report(router.narrowDocumentShare(B, [stub.id], HH).length === 0 && router.fetchDocument(B, stub.id) === undefined, "narrow: Pat takes the pay stub out of the broker's share, and the broker can't fetch it");
  report(sent.slice(before).some((x) => JSON.parse(x.body).type === "documents.unshared" && JSON.parse(x.body).data.documentIds.includes(stub.id)), "narrow: the broker is told which document it can no longer fetch");
  report(router.narrowDocumentShare(B, [stub.id], HH).some((x) => x.includes("not shared")), "narrow: twice is refused: it isn't shared any more");
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
