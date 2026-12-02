/** Writes conformance/audit-entry.json and exam-package.json: a short trail with real hashes. Signatures are placeholders, as in other fixtures. */
import { writeFileSync } from "node:fs";
import { chainEntry, type AuditEntryT } from "../src/protocol/audit";
import { SCHEMA_VERSION } from "../src/core/primitives";

const B = "example:inst_first_bank", APP = "example:app-1";
const e0 = chainEntry(undefined, { at: "2026-12-01T15:00:00Z", providerId: B, applicationId: APP, action: "application_shared", actor: { role: "shopper" }, refs: { consents: 2, expiresAt: "2027-01-31T00:00:00Z" } });
const e1 = chainEntry(e0, { at: "2026-12-03T16:00:00Z", occurredAt: "2026-12-03T14:30:00Z", providerId: B, applicationId: APP, action: "loan_estimate_delivered", actor: { role: "provider", id: B }, refs: { quoteId: "example:le-1", method: "electronic" } });
const e2 = chainEntry(e1, { at: "2026-12-04T09:00:00Z", providerId: B, applicationId: APP, action: "audit_read", actor: { role: "provider", id: "example:person-compliance" } });
const trail: AuditEntryT[] = [e0, e1, e2];
const audit = {
  valid: [{ name: "applicationShared", record: e0 }, { name: "loanEstimateDelivered", record: e1 }, { name: "auditRead", record: e2 }],
  invalid: [
    { name: "lenderActionWithoutWhen", expectIssue: "a lender's own action is recorded by the lender, with when it happened", record: { ...e1, occurredAt: undefined } },
    { name: "lenderActionByShopper", expectIssue: "a lender's own action is recorded by the lender, with when it happened", record: { ...e1, actor: { role: "shopper" } } },
    { name: "badHash", expectIssue: "a digest is <alg>:<lowercase hex>", record: { ...e0, hash: "not-a-hash" } },
    { name: "unknownAction", expectIssue: "action", record: { ...e0, action: "rate_changed" } },
    { name: "nameInRefs", expectIssue: "borrower is an id, a date, a hash or a short code, never free text (names, contact details)", record: { ...e1, refs: { ...e1.refs, borrower: "Pat Example" } } },
    { name: "actorByName", expectIssue: "record ids look like <namespace>:<local>", record: { ...e2, actor: { role: "provider", id: "Jane Officer" } } },
  ],
};
const pkg = { id: "example:exam-1", schemaVersion: SCHEMA_VERSION, providerId: B,
  request: { authority: "Example State Department of Financial Regulation", reference: "EX-2027-014", requestedAt: "2027-01-10T15:00:00Z" },
  period: { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" }, applicationIds: [APP], entries: trail, head: { seq: e2.seq, hash: e2.hash }, edges: { before: null, after: null },
  generatedAt: "2027-01-12T15:00:00Z", signature: { format: "jws", token: "eyJhbGciOiJFUzI1NiJ9.e30.c2ln" } };
const exam = {
  valid: [{ name: "examPackage", record: pkg }],
  invalid: [
    { name: "periodBackwards", expectIssue: "the period ends after it starts", record: { ...pkg, period: { from: pkg.period.to, to: pkg.period.from } } },
    { name: "madeBeforeAsked", expectIssue: "a package is made after it's asked for", record: { ...pkg, generatedAt: "2027-01-09T15:00:00Z" } },
    { name: "unsigned", expectIssue: "signature", record: { ...pkg, signature: undefined } },
    { name: "edgeWithoutHash", expectIssue: "edges.before.hash", record: { ...pkg, edges: { before: { seq: 0, at: "2026-11-30T15:00:00Z", prevHash: e0.prevHash }, after: null } } },
  ],
};
const w = (f: string, v: unknown) => writeFileSync(`conformance/${f}`, JSON.stringify(v, null, 2) + "\n");
w("audit-entry.json", audit); w("exam-package.json", exam);
