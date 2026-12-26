/**
 * Requests: "the provider needs something from you", the same way before a quote and after an application.
 * A quote response's open questions are requests at the pre_quote stage; an application's underwriting conditions
 * are requests at the later stages. Agents can fulfill most of them; explanations need the person's attestation.
 */
import { SchemaVersionTag } from "./primitives";
import { z } from "zod";
import { digestMatches, sameDigest, digestsNameAlgorithm, writtenFor, SINCE_0_65 } from "./primitives";
import { IsoDate, IsoDateTime, RecordId, TermKey } from "./primitives";
import { FIELDS } from "./fields";

export const RequestStage = z.enum(["pre_quote", "prior_to_approval", "prior_to_docs", "prior_to_funding"]);
export const RequestStatus = z.enum(["open", "submitted", "under_review", "cleared", "rejected", "waived"]);
const DocumentKind = z.enum([
  "pay_stub", "w2", "1099", "tax_return", "bank_statement", "account_statement", "profit_loss", "identity_document",
  "homeowners_policy", "hoa_questionnaire", "appraisal", "purchase_contract", "gift_letter", "other",
]);

/** A message on a request's thread. Every message says who sent it, and agents identify themselves. */
export const ThreadMessage = z.object({
  id: z.string(),
  at: IsoDateTime,
  from: z.object({ kind: z.enum(["person", "agent", "system"]), id: z.string(), onBehalfOf: z.string().optional() }),
  text: z.string().min(1),
  documentIds: z.array(RecordId).default([]),
}).refine((m) => m.from.kind !== "agent" || !!m.from.onBehalfOf, { message: "an agent's message says whom it acts for" });

/** What was sent to satisfy a request. */
export const Fulfillment = z.object({
  at: IsoDateTime,
  by: z.object({ kind: z.enum(["person", "agent", "system", "third_party"]), id: z.string() }),
  values: z.record(z.string(), z.unknown()).optional(),                  // field id → value
  documentIds: z.array(RecordId).optional(),
  explanation: z.object({ text: z.string().min(1), textHash: z.string(), attestationMandateId: z.string() }).optional(),
  consentMandateId: z.string().optional(),                               // the data-sharing consent covering documents or values
});

export const InfoRequest = z.object({
  schemaVersion: SchemaVersionTag,            // the version it was written for (from 0.50.0; optional)
  key: TermKey,                                                          // stable within the response or application
  stage: RequestStage,
  kind: z.enum(["field", "document", "explanation", "verification", "signature"]),
  field: z.string().refine((f) => f in FIELDS, { message: "not a field in the dictionary" }).optional(),
  document: z.object({ kind: DocumentKind, months: z.number().int().positive().optional(), personId: RecordId.optional(), count: z.number().int().positive().optional() }).optional(),
  explanation: z.object({ topic: z.string().min(1) }).optional(),        // a letter of explanation: "the $8,000 deposit on 9/14"
  verification: z.object({ by: z.enum(["employer", "bank", "insurer", "title", "appraiser", "other"]), what: z.string() }).optional(),
  signature: z.object({ documentId: RecordId }).optional(),
  /** Where the condition came from: an automated underwriting finding (by findings id and its condition key), an underwriter, an investor, the appraisal, title. */
  source: z.object({ kind: z.enum(["automated_underwriting", "underwriter", "investor", "appraisal", "title", "other"]), findingsId: RecordId.optional(), conditionKey: z.string().min(1).optional() })
    .refine((s) => s.kind !== "automated_underwriting" || (s.findingsId && s.conditionKey), { message: "a condition from automated underwriting names the findings and the condition" }).optional(),
  reason: z.string().min(1),
  requestedOf: z.enum(["borrower", "third_party"]),
  status: RequestStatus,
  dueBy: IsoDate.optional(),
  history: z.array(z.object({ status: RequestStatus, at: IsoDateTime, by: z.string(), note: z.string().optional() })).min(1),
  fulfillments: z.array(Fulfillment).default([]),
  /** Deprecated: fulfillments under its name before 0.65.0. Accepted on records written before 0.65.0; refused from 0.65.0. */
  fulfilments: z.array(Fulfillment).optional(),
  thread: z.array(ThreadMessage).default([]),
}).superRefine((r, ctx) => {
  digestsNameAlgorithm(r, ["fulfillments[].explanation.textHash", "fulfilments[].explanation.textHash"], ctx);   // 0.61.0: a digest names its algorithm
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const needs: Record<string, unknown> = { field: r.field, document: r.document, explanation: r.explanation, verification: r.verification, signature: r.signature };
  if (needs[r.kind] === undefined) issue([r.kind], `a ${r.kind} request says which ${r.kind}`);
  if (r.kind === "verification" && r.requestedOf !== "third_party") issue(["requestedOf"], "verifications are asked of a third party");
  if (r.history.length && r.history[r.history.length - 1].status !== r.status) issue(["status"], "status equals the latest history entry");   // an empty list is already refused by its .min(1)
  if (r.fulfilments?.length && r.fulfillments.length) issue(["fulfilments"], "fulfilments is the old name of fulfillments: state one");
  else if (r.fulfilments != null && writtenFor(r.schemaVersion, SINCE_0_65)) issue(["fulfilments"], "fulfilments is renamed fulfillments from 0.65.0");
  if (["submitted", "under_review", "cleared"].includes(r.status) && r.kind !== "verification" && !fulfillmentsOf(r).length && r.status !== "cleared")
    issue(["fulfillments"], "a submitted request carries what was sent");
});
export type InfoRequest = z.infer<typeof InfoRequest>;
export type InfoRequestT = z.infer<typeof InfoRequest>;
/** Deprecated: Fulfillment, under its name before 0.65.0. */
export const Fulfilment = Fulfillment;
/** What was sent to satisfy a request, whichever name the record was written with. */
export function fulfillmentsOf(r: { fulfillments?: z.infer<typeof Fulfillment>[]; fulfilments?: z.infer<typeof Fulfillment>[] }): z.infer<typeof Fulfillment>[] {
  return r.fulfillments?.length ? r.fulfillments : r.fulfilments ?? [];
}

const LEGAL: Record<string, string[]> = {
  open: ["submitted", "waived"], submitted: ["under_review", "cleared", "rejected", "waived"], under_review: ["cleared", "rejected", "waived"],
  rejected: ["submitted", "waived"], cleared: [], waived: [],
};
/** A verification is answered by a third party (an employer, a bank) to the provider, so the provider records the outcome from open. */
const legalFrom = (r: InfoRequestT) => (r.requestedOf === "third_party" && r.status === "open" ? ["under_review", "cleared", "rejected", "waived"] : LEGAL[r.status]);

/**
 * Applies a fulfillment. `verified` says what the caller has already checked: a data-sharing consent covering the
 * documents or values, and, for explanations, an attestation mandate signed by the person over exactly this text.
 */
/** The hash an attestation binds: the same as canonicalHash(text) in protocol/mandates.ts for a string. */
const textMatches = (text: string, hash: string) => digestMatches(hash, JSON.stringify(text));   // by the algorithm the hash names

export function fulfill(r: InfoRequestT, f: z.input<typeof Fulfillment>, verified: { consent?: boolean; attestationHash?: string }, at: string, by: string): string[] {
  const ful = Fulfillment.parse(f);
  if (r.requestedOf === "third_party") return ["a third party answers this to the provider, who records the result; the borrower's side can't submit it"];
  if (!LEGAL[r.status].includes("submitted")) return [`can't fulfill a request that is ${r.status}`];
  if (!ful.values && !ful.documentIds?.length && !ful.explanation) return ["send something: values, documents, or an explanation"];
  if (r.kind === "document" && r.document?.count && (ful.documentIds?.length ?? 0) < r.document.count) return [`send ${r.document.count} documents, not ${ful.documentIds?.length ?? 0}`];
  if (r.kind === "signature" && !ful.documentIds?.length) return ["attach the signed document"];
  if (r.kind === "field" && (ful.values?.[r.field!] === undefined)) return [`send a value for ${r.field}`];
  if (r.kind === "document" && !ful.documentIds?.length) return ["attach the requested documents"];
  if ((ful.documentIds?.length || ful.values) && !verified.consent) return ["documents and values need a data-sharing consent covering them"];
  if (r.kind === "explanation" && !ful.explanation) return ["send the explanation"];
  // An explanation, on any kind of request, is the person's statement: its hash is computed from the text sent (never
  // taken from the sender), and the person's attestation must be over that hash.
  if (ful.explanation) {
    if (!textMatches(ful.explanation.text, ful.explanation.textHash)) return ["the explanation's text doesn't match its hash"];
    if (!verified.attestationHash || !sameDigest(verified.attestationHash, ful.explanation.textHash)) return ["the person must attest to this exact explanation"];
  }
  if (r.fulfilments?.length) { r.fulfillments = [...r.fulfilments, ...r.fulfillments]; delete r.fulfilments; }   // a record written before 0.65.0 moves to the new name
  r.fulfillments.push(ful);
  r.status = "submitted";
  r.history.push({ status: "submitted", at, by });
  return [];
}

/** Deprecated: fulfill, under its name before 0.65.0. */
export const fulfil = (...a: Parameters<typeof fulfill>) => fulfill(...a);

/** The provider reviews: under_review, cleared, rejected (with a note saying what's still needed), or waived. */
export function review(r: InfoRequestT, to: "under_review" | "cleared" | "rejected" | "waived", at: string, by: string, note?: string): string[] {
  if (!legalFrom(r).includes(to)) return [`can't go from ${r.status} to ${to}`];
  if (to === "rejected" && !note) return ["say what's still needed"];
  r.status = to;
  r.history.push({ status: to, at, by, note });
  return [];
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type RequestStage = z.infer<typeof RequestStage>;
export type RequestStatus = z.infer<typeof RequestStatus>;
export type ThreadMessage = z.infer<typeof ThreadMessage>;
export type Fulfillment = z.infer<typeof Fulfillment>;
export type InfoRequestInput = z.input<typeof InfoRequest>;
