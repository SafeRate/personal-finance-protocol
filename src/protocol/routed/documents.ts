/**
 * Signatures, shared documents, transactions, person-key bindings and watches, served by the reference router. The
 * provider has checked the caller's role and scope; each adapter checks that the thing is the caller's: a provider acts
 * as provider principal.subjectId, a shopper for household principal.subjectId, a participant as a party it is.
 */
import type { z } from "zod";
import type { OPERATIONS, OperationName } from "../protocol";
import type { ReferenceRouter } from "../router";
import type { SignatureRequest } from "../signing";
import type { PurchaseTransactionT } from "../transaction";
import type { Principal } from "../security";
import { done, type Adapter, type Adapters, type RoutedCtx, type RoutedResult } from "./types";

type Req<O extends OperationName> = z.infer<(typeof OPERATIONS)[O]["request"]>;
type SignatureRequestT = z.infer<typeof SignatureRequest>;

/** The request, as the operation's schema parsed it. */
const req = <O extends OperationName>(ctx: RoutedCtx) => ctx.body as Req<O>;
/** Every operation here needs credentials, so the hook has a principal before calling an adapter. */
const me = (ctx: RoutedCtx): Principal => ctx.principal!;

/**
 * A mandate's claims, read without verifying it: only to find an id the router has just verified (the consent's id, the
 * participant granted), or to compare the request with what a signature names before the router checks it.
 */
function claimsOf(m: unknown): Record<string, unknown> | undefined {
  try {
    const x = m as { format?: string; token?: string; claims?: string };
    if ((x.format ?? "").startsWith("webauthn")) return JSON.parse(Buffer.from(x.claims!, "base64url").toString());
    const body = JSON.parse(Buffer.from(x.token!.split(".")[1], "base64url").toString());
    return (x.format ?? "").startsWith("host-attested") ? body.claims : body;
  } catch { return undefined; }
}

/** The shopper acts only for its own household. */
const notYourHousehold = (ctx: RoutedCtx, householdRef: string | undefined): RoutedResult | undefined =>
  householdRef !== undefined && householdRef !== me(ctx).subjectId ? { forbidden: `${householdRef} isn't your household` } : undefined;

/**
 * The household a signer belongs to, as far as the router's records tell: an applicant on the request's application, a
 * borrower on its quote request's notifications, or the household a live person-key binding names.
 */
function signerHousehold(ctx: RoutedCtx, r: SignatureRequestT, personId: string): string | undefined {
  const app = r.applicationId ? ctx.router.getApplication(r.providerId, r.applicationId) : undefined;
  if (app?.applicants?.some((a) => a.personId === personId)) return app.householdRef;
  const qr = r.requestId ? ctx.router.requests.get(r.requestId) : undefined;
  if (qr?.scenario.householdRef && ctx.router.notifications.get(r.requestId!)?.recipients.some((x) => x.personId === personId)) return qr.scenario.householdRef;
  const now = ctx.now();
  return [...ctx.router.keyBindings.values()].find((b) => b.personId === personId && !(b.revokedAt && instant(b.revokedAt) <= instant(now)) && !(b.validUntil && instant(b.validUntil) <= instant(now)))?.householdRef;
}

/**
 * The parties of a transaction a participant is: named by the router's own record id for a participant
 * (participant:<transaction>:<party>), or by the party's person or institution id. A bare party id ("title") is local
 * to one transaction, so it doesn't identify a caller.
 */
const partiesOf = (t: PurchaseTransactionT, subjectId: string) =>
  t.parties.filter((p) => `participant:${t.id}:${p.id}` === subjectId || p.personId === subjectId || p.institutionId === subjectId);

/** What a participant may see of a transaction: its view through the first of its parties the buyers granted. */
function participantView(router: ReferenceRouter, t: PurchaseTransactionT, subjectId: string) {
  for (const p of partiesOf(t, subjectId)) { const v = router.participantView(t.id, p.id); if (v) return v; }
  return undefined;
}

import { WATCH_NOT_YOURS } from "../router";
import { instant } from "../../core/primitives";

// ---------------------------------------------------------------- signatures

const request_signatures: Adapter = (ctx) => {
  const { request } = req<"request_signatures">(ctx);
  if (request.providerId !== me(ctx).subjectId) return { forbidden: `you can ask for signatures only as ${me(ctx).subjectId}` };
  return done(ctx.router.requestSignatures(request), () => ({ signatureRequestId: request.id }));
};

const give_esign_consent: Adapter = (ctx) => {
  const { householdRef, consent } = req<"give_esign_consent">(ctx);
  return notYourHousehold(ctx, householdRef) ?? done(ctx.router.consentToEsign(consent, householdRef), () => ({ consentId: String(claimsOf(consent)!.id) }));
};

const sign_document: Adapter = (ctx) => {
  const { householdRef, signatureRequestId, signature } = req<"sign_document">(ctx);
  const named = claimsOf(signature)?.signatureRequestId;
  // the request in the path must be the one the person signed for: a signature for another request isn't moved onto it
  if (signatureRequestId !== undefined && named !== undefined && named !== signatureRequestId) return { refused: [`the signature is for ${String(named)}, not ${signatureRequestId}`] };
  const id = typeof named === "string" ? named : signatureRequestId;
  if (id && !ctx.router.signatureRequests.has(id)) return { notFound: `no signature request ${id}` };
  return notYourHousehold(ctx, householdRef)
    ?? done(ctx.router.signDocument(signature, householdRef), () => ({ signatureRequestId: id!, status: ctx.router.signatureRequests.get(id!)!.status }));
};

const decline_signature: Adapter = (ctx) => {
  const { signatureRequestId, personId, reason, esignWithdrawnAt, withdrawal } = req<"decline_signature">(ctx);
  const r = ctx.router.signatureRequests.get(signatureRequestId);
  if (!r) return { notFound: `no signature request ${signatureRequestId}` };
  if (withdrawal && !esignWithdrawnAt) return { refused: ["a withdrawal of E-SIGN consent says when (esignWithdrawnAt)"] };
  // A decline names the person; nothing the person signed comes with it unless they withdraw E-SIGN consent too. So the
  // person must be someone the router's records put in the caller's household, or have signed the withdrawal for it.
  const household = signerHousehold(ctx, r, personId);
  if (household !== undefined && household !== me(ctx).subjectId) return { forbidden: `${personId} isn't in your household` };
  if (household === undefined && !withdrawal) return { forbidden: `nothing ties ${personId} to your household` };
  return done(ctx.router.declineSignature(signatureRequestId, personId, reason, esignWithdrawnAt, withdrawal, me(ctx).subjectId),
    () => ({ status: ctx.router.signatureRequests.get(signatureRequestId)!.status }));
};

const void_signature_request: Adapter = (ctx) => {
  const { signatureRequestId, reason } = req<"void_signature_request">(ctx);
  const r = ctx.router.signatureRequests.get(signatureRequestId);
  if (!r) return { notFound: `no signature request ${signatureRequestId}` };
  if (r.providerId !== me(ctx).subjectId) return { forbidden: "only the provider that sent it can void it" };
  return done(ctx.router.voidSignatureRequest(signatureRequestId, me(ctx).subjectId, reason), () => ({ status: "voided" }));
};

/** A provider passes on evidence for its own requests; a publisher may relay any (the service's signature is the record). */
const submit_signature_evidence: Adapter = (ctx) => {
  const { evidence } = req<"submit_signature_evidence">(ctx);
  const r = ctx.router.signatureRequests.get(evidence.signatureRequestId);
  if (!r) return { notFound: `no signature request ${evidence.signatureRequestId}` };
  if (me(ctx).role === "provider" && r.providerId !== me(ctx).subjectId) return { forbidden: `${evidence.signatureRequestId} isn't your signature request` };
  // a service submits only evidence it signed itself: its domain is the evidence's service (0.75.0)
  if (me(ctx).role === "service" && evidence.service.domain !== me(ctx).subjectId) return { forbidden: `${me(ctx).subjectId} can submit only evidence it signed` };
  return done(ctx.router.receiveSignatureEvidence(((ctx.raw as { evidence?: unknown } | undefined)?.evidence ?? evidence) as never), () => ({ status: ctx.router.signatureRequests.get(evidence.signatureRequestId)!.status }));
};

// ---------------------------------------------------------------- shared documents

const share_documents: Adapter = (ctx) => {
  const { providerId, householdRef, consents } = req<"share_documents">(ctx);
  return notYourHousehold(ctx, householdRef) ?? done(ctx.router.shareDocuments(providerId, consents, householdRef), () => ({
    shared: [...new Set(consents.flatMap((m) => ((claimsOf(m)?.documents as { ids?: string[] } | undefined)?.ids ?? [])))] }));
};

const narrow_document_share: Adapter = (ctx) => {
  const { providerId, householdRef, documentIds } = req<"narrow_document_share">(ctx);
  return notYourHousehold(ctx, householdRef) ?? done(ctx.router.narrowDocumentShare(providerId, [...new Set(documentIds)], householdRef), () => ({ unshared: [...new Set(documentIds)] }));
};

/** A provider fetches what was shared with it; a participant what the buyers granted one of its parties. Logged either way. */
const fetch_document: Adapter = (ctx) => {
  const { documentId } = req<"fetch_document">(ctx);
  const p = me(ctx);
  if (p.role === "provider") {
    const got = ctx.router.fetchDocument(p.subjectId, documentId);
    return got ? { ok: got } : { notFound: `${documentId} isn't shared with you` };
  }
  for (const t of ctx.router.transactions.values())
    for (const party of partiesOf(t, p.subjectId)) {
      const got = ctx.router.participantFetchDocument(t.id, party.id, documentId);
      if (got) return { ok: got };
    }
  return { notFound: `${documentId} isn't shared with you` };
};

const list_document_access: Adapter = (ctx) => {
  const { householdRef } = req<"list_document_access">(ctx);
  return notYourHousehold(ctx, householdRef) ?? { ok: { access: ctx.router.documentAccessLog(householdRef).map(({ providerId, documentId, at }) => ({ providerId, documentId, at })) } };
};

// ---------------------------------------------------------------- transactions

const put_transaction: Adapter = (ctx) => {
  const { transaction } = req<"put_transaction">(ctx);
  const prior = ctx.router.transactions.get(transaction.id);
  if (prior && prior.householdRef !== me(ctx).subjectId) return { forbidden: `${transaction.id} is another household's transaction` };
  return notYourHousehold(ctx, transaction.householdRef) ?? done(ctx.router.putTransaction(transaction), () => ({ transactionId: transaction.id }));
};

/** The household; a provider that is one of its parties or holds its application; or a participant the buyers granted. */
const add_milestone: Adapter = (ctx) => {
  const { transactionId, kind } = req<"add_milestone">(ctx);
  const t = ctx.router.transactions.get(transactionId), p = me(ctx);
  if (!t) return { notFound: `no transaction ${transactionId}` };
  const allowed = p.role === "shopper" ? t.householdRef === p.subjectId
    : p.role === "provider" ? t.parties.some((x) => x.institutionId === p.subjectId) || (!!t.applicationId && !!ctx.router.getApplication(p.subjectId, t.applicationId))
    : p.role === "participant" ? !!participantView(ctx.router, t, p.subjectId) : false;
  if (!allowed) return { forbidden: `${transactionId} isn't a transaction you're part of` };
  // a participant adds milestones only under a grant that includes them: one granted only letters can't cancel the deal
  const party = p.role === "participant" ? partiesOf(t, p.subjectId).find((x) => ctx.router.participantView(t.id, x.id)?.milestones) : undefined;
  if (p.role === "participant" && !party) return { forbidden: "your grant doesn't include milestones" };
  return done(ctx.router.addMilestone(transactionId, kind, p.role as "shopper" | "provider" | "participant", party?.id), () => ({ transactionId }));
};

const grant_participant: Adapter = (ctx) => {
  const { transactionId, grants } = req<"grant_participant">(ctx);
  const t = ctx.router.transactions.get(transactionId);
  if (!t) return { notFound: `no transaction ${transactionId}` };
  return notYourHousehold(ctx, t.householdRef) ?? done(ctx.router.grantParticipant(transactionId, grants), () => ({ participantId: String(claimsOf(grants[0])!.participantId) }));
};

/** The household sees its whole transaction; a granted participant only its view; anyone else nothing. */
const get_transaction: Adapter = (ctx) => {
  const { transactionId } = req<"get_transaction">(ctx);
  const t = ctx.router.transactions.get(transactionId), p = me(ctx);
  if (!t) return { notFound: `no transaction ${transactionId}` };
  if (p.role === "shopper") return t.householdRef === p.subjectId ? { ok: { transaction: t } } : { forbidden: `${transactionId} is another household's transaction` };
  const view = p.role === "participant" ? participantView(ctx.router, t, p.subjectId) : undefined;
  return view ? { ok: { transaction: view } } : { forbidden: `you haven't been granted ${transactionId}` };
};

// ---------------------------------------------------------------- person keys

/** The enroller's own signature, checked against the keys its domain lists, is what makes a binding (or its revocation) good. */
const register_key_binding: Adapter = (ctx) => {
  const { binding } = req<"register_key_binding">(ctx);
  return done(ctx.router.registerKeyBinding(((ctx.raw as { binding?: unknown } | undefined)?.binding ?? binding) as never), () => ({ bindingId: binding.id }));   // as received
};

// ---------------------------------------------------------------- watches

const create_watch: Adapter = (ctx) => {
  const { watch } = req<"create_watch">(ctx);
  // an instrument watch (0.114.0) has no scenario, and so no household to check
  if (me(ctx).role === "shopper" && watch.scenario) { const no = notYourHousehold(ctx, watch.scenario.householdRef); if (no) return no; }
  return done(ctx.router.createWatch(watch, me(ctx).subjectId), () => ({ watchId: watch.id }));
};

const update_watch: Adapter = (ctx) => {
  const { watchId, ...changes } = req<"update_watch">(ctx);
  if (!ctx.router.watches.has(watchId)) return { notFound: `no watch ${watchId}` };
  const issues = ctx.router.updateWatch(watchId, changes, me(ctx).subjectId);
  if (issues.includes(WATCH_NOT_YOURS)) return { forbidden: `${watchId} isn't your watch` };
  return done(issues, () => ({ watchId, status: ctx.router.watches.get(watchId)!.status }));
};

const list_watches: Adapter = (ctx) => ({ ok: { watches: ctx.router.watchesOf(me(ctx).subjectId) } });

/**
 * Prices seen for watches. A provider reports only its own prices; a publisher any it saw. Each observation is taken on
 * its own: the count says how many were accepted, and only when none were is the call refused, with why.
 */
const observe_prices: Adapter = (ctx) => {
  const { observations } = req<"observe_prices">(ctx);
  const p = me(ctx);
  if (p.role === "provider") {
    const others = observations.filter((o) => o.institutionId !== p.subjectId);
    if (others.length) return { forbidden: `a provider reports its own prices, not ${[...new Set(others.map((o) => o.institutionId))].join(", ")}'s` };
  }
  const problems: string[] = [];
  let accepted = 0;
  for (const o of observations) { const issues = ctx.router.observeRates([o]); if (issues.length) problems.push(...issues); else accepted++; }
  return accepted ? { ok: { accepted } } : { refused: problems };
};

/**
 * 0.114.0: a publisher's signed end-of-day instrument prices, for instrument watches. A provider reports only its own;
 * a publisher (a shopping service or registry) any publisher's it has checked.
 */
const observe_instrument_prices: Adapter = (ctx) => {
  const { publisherId, prices = [], benchmarks = [], observations = [], indexes = [] } = req<"observe_instrument_prices">(ctx);
  const p = me(ctx);
  if (p.role === "provider" && publisherId !== p.subjectId) return { forbidden: `a provider reports its own prices, not ${publisherId}'s` };
  const problems = [...ctx.router.observeInstrumentPrices(publisherId, prices, benchmarks), ...ctx.router.observeIndexValues(publisherId, observations, indexes)];
  return problems.length ? { refused: problems } : { ok: { accepted: prices.length + observations.length } };
};

export const DOCUMENTS: Adapters = {
  request_signatures, give_esign_consent, sign_document, decline_signature, void_signature_request, submit_signature_evidence,
  share_documents, narrow_document_share, fetch_document, list_document_access,
  put_transaction, add_milestone, grant_participant, get_transaction,
  register_key_binding,
  create_watch, update_watch, list_watches, observe_prices, observe_instrument_prices,
};
