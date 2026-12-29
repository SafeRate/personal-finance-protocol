/**
 * Signatures (requests, E-SIGN consent, native signatures, a signing service's evidence, declines and voids) and
 * competing offers (asking another lender to beat a Loan Estimate).
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { Application } from "../../core/shopper";
import { SignedMandate } from "../mandates";
import { mandateBasics, verifyMandate } from "../mandates";
import { SignatureRequest, SignatureEvidence, evidenceIssues, evidenceSignatureIssues, type SignatureRequestT, type SignatureEvidenceT } from "../signing";
import { unsignedFields } from "../signatures";
import { CompetingOfferRequest, CompetingOfferResponse, competingResponseIssues, compareLoanEstimates, type CompetingOfferResponseT } from "../competing";
import type { ReferenceRouter } from "../router";
import { zodIssues, sameDigest } from "../../core/primitives";
import { instant } from "../../core/primitives";

export const signatureMethods = {

  /**
   * A provider asks borrowers to sign documents. For an application, the provider must be one it was shared with, and
   * the applicants it lists must be among the signers' people. Signers are told on their notification channels.
   */
  requestSignatures(this: ReferenceRouter, input: z.input<typeof SignatureRequest>): string[] {
    const parsed = SignatureRequest.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const r = parsed.data;
    if (r.status !== "sent") return ["a new signature request is sent"];
    if (this.signatureRequests.has(r.id)) return ["a signature request with that id exists"];
    if (r.applicationId) {
      const s = this.shared.get(`${r.applicationId}|${r.providerId}`);
      if (!s || s.revokedAt) return [`${r.applicationId} wasn't shared with ${r.providerId}`];
      const applicants = s.application.applicants?.map((a) => a.personId);
      const strangers = applicants ? r.signers.filter((x) => x.role !== "seller" && x.role !== "other" && !applicants.includes(x.personId)) : [];
      if (strangers.length) return [`${strangers.map((x) => x.personId).join(", ")} isn't an applicant`];
    }
    this.signatureRequests.set(r.id, r);
    if (r.requestId) this.tellShopper("signature.requested", r.requestId, { lender: this.institutions.get(r.providerId)?.legalName, onlyPersonIds: r.signers.map((x) => x.personId) });
    return [];
  },

  openSignatureRequest(this: ReferenceRouter, id: string): SignatureRequestT | string {
    const r = this.signatureRequests.get(id);
    if (!r) return "unknown signature request";
    if (r.status === "sent" && instant(r.expiresAt) <= instant(this.o.now())) r.status = "expired";
    return r.status === "sent" ? r : `the signature request is ${r.status}`;
  },

  /** A person consents to E-SIGN with a provider (their own signed mandate). Withdrawn with a signed revocation. */
  consentToEsign(this: ReferenceRouter, mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify consent"];
    const v = this.check(mandate);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["esign_consent"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "esign_consent") return problems;
    if (!c.humanPresent) return ["E-SIGN consent is given by the person, present"];
    if (this.revokedMandates.has(c.id)) return ["that consent was withdrawn"];
    { const taken = this.claimConsent(c); if (taken) return [taken]; } this.esignConsents.set(c.id, c);
    return [];
  },

  /** The person's E-SIGN consent that covers this request, if any. */
  esignConsentFor(this: ReferenceRouter, personId: string, r: SignatureRequestT) { return this.esignConsentsFor(personId, r)[0]; },
  /** Every E-SIGN consent of the person's that covers this request. */
  esignConsentsFor(this: ReferenceRouter, personId: string, r: SignatureRequestT) {
    return [...this.esignConsents.values()].filter((c) => c.personId === personId && c.providerId === r.providerId && instant(c.expiresAt) > instant(this.o.now())
      && c.disclosure.sha256 === r.esignDisclosure.sha256 && (!c.records || r.documents.every((d) => c.records!.includes(d.kind)))
      && (c.scope.kind === "provider" || (c.scope.kind === "signature_request" && c.scope.signatureRequestId === r.id) || (c.scope.kind === "application" && c.scope.applicationId === r.applicationId)));
  },

  /**
   * A native signature: the person's document_signature mandate over a document's pre-signing hash, after E-SIGN
   * consent. In sequential routing, everyone earlier must have finished. When every signer has signed every document
   * they have fields on, the request completes and the provider gets documents.signed with the signed mandates.
   */
  signDocument(this: ReferenceRouter, mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify the signature"];
    // the request names the provider, so its minimum assurance applies: read the request the claims name, then check
    const peek = verifyMandate(mandate, this.liveKeyring() ?? {}, this.o.now());
    const named = peek.ok && peek.claims.type === "document_signature" ? this.signatureRequests.get(peek.claims.signatureRequestId) : undefined;
    const v = this.check(mandate, named?.providerId);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["document_signature"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "document_signature") return problems;
    if (!c.humanPresent) return ["a document is signed by the person, present"];
    if (this.revokedMandates.has(c.id)) return ["that signature was withdrawn"];
    const r = this.openSignatureRequest(c.signatureRequestId);
    if (typeof r === "string") return [r];
    const signer = r.signers.find((x) => x.personId === c.personId);
    if (!signer) return [`${c.personId} isn't a signer`];
    const doc = r.documents.find((d) => d.id === c.documentId);
    if (!doc) return ["no such document"];
    if (!sameDigest(c.preSigningSha256, doc.sha256)) return ["signed a different version of the document from the one requested"];
    const mine = r.fields.filter((f) => f.signer === c.personId && f.documentId === doc.id);
    const stray = c.fieldKeys.filter((k) => !mine.some((f) => f.key === k));
    if (stray.length) return [`${stray.join(", ")} aren't this person's fields on this document`];
    const missing = mine.filter((f) => f.required && !c.fieldKeys.includes(f.key));
    if (missing.length) return [`required fields left out: ${missing.map((f) => f.key).join(", ")}`];
    if (r.declines.some((d) => d.personId === c.personId)) return [`${c.personId} declined this request`];
    if (!this.esignConsentFor(c.personId, r)) return [`${c.personId} hasn't given E-SIGN consent to this disclosure for ${r.providerId}`];
    const done = this.signatures.get(r.id) ?? new Map<string, Map<string, z.infer<typeof SignedMandate>>>();
    const finished = (personId: string) => r.fields.filter((f) => f.signer === personId).every((f) => done.get(personId)?.has(f.documentId));
    const declined = (personId: string) => r.declines.some((d) => d.personId === personId);
    if (r.routing === "sequential" && r.signers.some((x) => x.order! < signer.order! && !finished(x.personId) && !declined(x.personId))) return ["it isn't this person's turn to sign"];
    if (!done.has(c.personId)) done.set(c.personId, new Map());
    done.get(c.personId)!.set(doc.id, mandate);
    this.signatures.set(r.id, done);
    this.completeIfNativeDone(r);
    return [];
  },

  /** Completes a request whose signers have all signed natively (or declined, where that ends only their part). */
  completeIfNativeDone(this: ReferenceRouter, r: SignatureRequestT) {
    const done = this.signatures.get(r.id) ?? new Map<string, Map<string, z.infer<typeof SignedMandate>>>();
    const remaining = r.signers.filter((x) => !r.declines.some((d) => d.personId === x.personId));
    if (r.status !== "sent" || !remaining.length || !done.size) return;
    if (!remaining.every((x) => r.fields.filter((f) => f.signer === x.personId).every((f) => done.get(x.personId)?.has(f.documentId)))) return;
    r.status = "completed";
    const p = this.profiles.get(r.providerId);
    const ev = this.event("documents.signed", { providerId: r.providerId, ...(r.applicationId ? { applicationId: r.applicationId } : {}), ...(r.requestId ? { requestId: r.requestId } : {}) },
      { signatureRequestId: r.id, method: "native", declined: r.declines.map((d) => d.personId),
        signatures: [...done.entries()].map(([personId, docs]) => ({ personId, documents: [...docs.entries()].map(([documentId, m]) => ({ documentId, mandate: m })) })) });
    if (p) this.dispatch(p, ev);
  },

  /**
   * Evidence from an e-signature service: signed by the service with a key it lists at its domain, checked against
   * the request, then applied. Completed goes to the provider as documents.signed; declined applies each decline (and
   * any E-SIGN withdrawal); voided and expired end the request. A standing PFP consent the service honored must be one
   * the router holds, from that person, still valid, and covering the request.
   */
  receiveSignatureEvidence(this: ReferenceRouter, input: z.input<typeof SignatureEvidence>): string[] {
    const parsed = SignatureEvidence.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const e: SignatureEvidenceT = parsed.data;
    const extra = unsignedFields(input, e);   // the schema drops unknown members before hashing: none can ride along unsigned
    if (extra.length) return [`the evidence carries fields the service's signature doesn't cover (${extra.join(", ")})`];
    const sigIssues = evidenceSignatureIssues(e, this.o.signingServices?.[e.service.domain], this.o.now());
    if (sigIssues.length) return sigIssues;
    const r = this.openSignatureRequest(e.signatureRequestId);
    if (typeof r === "string") return [r];
    // a provider whose profile names the signing services it takes evidence from takes it from no other
    const from = this.profiles.get(r.providerId)?.features?.signatures?.evidenceFrom ?? [];
    if (from.length && !from.includes(e.service.domain)) return [`${r.providerId}'s profile takes signing evidence from ${from.join(", ")}, not ${e.service.domain}`];
    const issues = evidenceIssues(r, e);
    for (const s of e.signers) {
      if (s.consentMandateId && !this.esignConsentsFor(s.personId, r).some((c) => c.id === s.consentMandateId)) issues.push(`${s.personId}'s standing E-SIGN consent ${s.consentMandateId} doesn't cover this request, or was withdrawn`);
      // the household the request is for, when it's for a shared application: native signatures must be from it
      const household = r.applicationId ? this.shared.get(`${r.applicationId}|${r.providerId}`)?.application.householdRef : undefined;
      for (const m of s.mandates) {
        // verified without side effects first: a native signature is the person's own key, so a host attestation is
        // refused here before it could be logged as an accepted consent
        const v = this.liveKeyring() ? verifyMandate(m, this.liveKeyring()!, this.o.now()) : undefined;
        const c = v?.ok && v.claims.type === "document_signature" ? v.claims : undefined;
        if (!c || c.personId !== s.personId || c.signatureRequestId !== r.id || !sameDigest(r.documents.find((d) => d.id === c.documentId)?.sha256, c.preSigningSha256)) {
          issues.push(`${s.personId}'s native signature doesn't verify for this request`); continue;
        }
        if (v!.ok && v!.assurance !== "person_key") { issues.push(`${s.personId}'s native signature isn't made with their own key`); continue; }
        // 0.89.0: and the provider's finalized-DID rule, as for a signature sent directly
        { const nf = v!.ok ? this.didNotFinal(m, v!, r.providerId, ["document_signature"]) : undefined; if (nf && !nf.ok) { issues.push(`${s.personId}'s native signature: ${nf.message.content}`); continue; } }
        // in force now, from the request's household when known, the person present, not withdrawn, over their own fields and all the required ones
        issues.push(...mandateBasics(c, ["document_signature"], household ?? c.subject, this.o.now()).map((x) => `${s.personId}'s native signature: ${x.content}`));
        if (!c.humanPresent) issues.push(`${s.personId}'s native signature wasn't made with the person present`);
        if (this.revokedMandates.has(c.id)) issues.push(`${s.personId}'s native signature was withdrawn`);
        const mine = r.fields.filter((f) => f.signer === c.personId && f.documentId === c.documentId);
        if (c.fieldKeys.some((k) => !mine.some((f) => f.key === k))) issues.push(`${s.personId}'s native signature covers fields that aren't theirs on this document`);
        const left = mine.filter((f) => f.required && !c.fieldKeys.includes(f.key));
        if (left.length) issues.push(`${s.personId}'s native signature leaves out required fields: ${left.map((f) => f.key).join(", ")}`);
      }
    }
    if (issues.length) return issues;
    for (const s of e.signers) if (s.declinedAt) this.applyDecline(r, s.personId, s.declineReason!, s.declinedAt, s.esignWithdrawnAt);
    if (e.outcome === "voided") { r.status = "voided"; r.voided = { reason: "voided at the signing service", at: e.endedAt }; }
    if (e.outcome === "expired") r.status = "expired";
    if (e.outcome === "completed") {
      r.status = "completed";
      const p = this.profiles.get(r.providerId);
      const ev = this.event("documents.signed", { providerId: r.providerId, ...(r.applicationId ? { applicationId: r.applicationId } : {}), ...(r.requestId ? { requestId: r.requestId } : {}) },
        { signatureRequestId: r.id, method: "evidence", ...(e.test ? { test: true } : {}), declined: r.declines.map((d) => d.personId), evidence: e });
      if (p) this.dispatch(p, ev);
    }
    return [];
  },

  /**
   * A signer declines, with a reason. Under ends_for_all the request ends; under ends_for_signer it goes on for the
   * others (and ends if everyone has declined). With `esignWithdrawnAt` (the signer wanted paper, recorded by the
   * signing service), the person's E-SIGN consents with that provider end too: the provider gets consent.revoked (kind
   * esign) and nothing more is signed or delivered to them electronically. Ending them takes the person's signed
   * revocation (`withdrawal`, for `householdRef`): naming one of their E-SIGN consents with that provider, or the provider.
   */
  declineSignature(this: ReferenceRouter, id: string, personId: string, reason: string, esignWithdrawnAt?: string, withdrawal?: z.infer<typeof SignedMandate>, householdRef?: string): string[] {
    const r = this.openSignatureRequest(id);
    if (typeof r === "string") return [r];
    if (!r.signers.some((x) => x.personId === personId)) return [`${personId} isn't a signer`];
    if (r.declines.some((d) => d.personId === personId)) return [`${personId} already declined`];
    if (!reason.trim()) return ["say why"];
    if (esignWithdrawnAt) {
      if (!withdrawal || !householdRef) return ["withdrawing E-SIGN consent takes the person's signed revocation of it"];
      if (!this.liveKeyring()) return ["no person keys to verify the revocation"];
      const v = this.check(withdrawal, r.providerId);
      if (!v.ok) return [v.message.content];
      const c = v.claims, problems = mandateBasics(c, ["revocation"], householdRef, this.o.now()).map((m) => m.content);
      if (problems.length || c.type !== "revocation") return problems;
      if (c.personId !== personId) return ["only the person who gave a consent can withdraw it"];
      if (c.providerId && c.providerId !== r.providerId) return ["the revocation is for another provider"];
      const named = this.esignConsents.get(c.revokesMandateId);
      if (c.providerId !== r.providerId && !(named && named.personId === personId && named.providerId === r.providerId))
        return [`the revocation names none of ${personId}'s E-SIGN consents with ${r.providerId}`];
      { const taken = this.claimConsent(c); if (taken) return [taken]; }
    }
    this.applyDecline(r, personId, reason, this.o.now(), esignWithdrawnAt);
    return [];
  },

  applyDecline(this: ReferenceRouter, r: SignatureRequestT, personId: string, reason: string, at: string, esignWithdrawnAt?: string) {
    if (r.declines.some((d) => d.personId === personId)) return;
    r.declines.push({ personId, reason, at, ...(esignWithdrawnAt ? { esignWithdrawnAt } : {}) });
    const endsAll = r.onDecline === "ends_for_all" || r.declines.length === r.signers.length;
    if (endsAll) r.status = "declined";
    const p = this.profiles.get(r.providerId);
    const ev = this.event("signature.declined", { providerId: r.providerId, ...(r.applicationId ? { applicationId: r.applicationId } : {}) },
      { signatureRequestId: r.id, personId, reason, endsFor: endsAll ? "all" : "signer", ...(esignWithdrawnAt ? { esignWithdrawnAt } : {}) });
    if (p) this.dispatch(p, ev);
    if (esignWithdrawnAt) {
      const ended = [...this.esignConsents.values()].filter((c) => c.personId === personId && c.providerId === r.providerId);
      for (const c of ended) { this.esignConsents.delete(c.id); this.revokedMandates.add(c.id); }
      const rev = this.event("consent.revoked", { providerId: r.providerId }, { kind: "esign", personId, revokedAt: esignWithdrawnAt, source: "signing_service", signatureRequestId: r.id, consentIds: ended.map((c) => c.id) });
      if (p) this.dispatch(p, rev);
      // recorded in the lender's trail as a withdrawal made directly is: E-SIGN consent ended, and how
      this.audit(r.providerId, "consent_revoked", { ...(r.applicationId ? { applicationId: r.applicationId } : {}), actor: { role: "shopper" },
        refs: { kind: "esign", source: "signing_service", signatureRequestId: r.id, ...(ended.length ? { consentId: ended.map((c) => c.id).join(" ") } : {}) } });
    }
    if (!endsAll) this.completeIfNativeDone(r);
  },

  /** The provider withdraws a request before it completes. */
  voidSignatureRequest(this: ReferenceRouter, id: string, providerId: string, reason: string): string[] {
    const r = this.openSignatureRequest(id);
    if (typeof r === "string") return [r];
    if (r.providerId !== providerId) return ["only the provider that sent it can void it"];
    r.status = "voided"; r.voided = { reason, at: this.o.now() };
    return [];
  },

  /** Processes everything due by now: retries and deadlines. */
  /**
   * The shopper asks a lender they chose to beat a Loan Estimate. The lender must take offers to beat, and must hold the
   * shopper's application or receive it now, under the same consents (pass the application to share it). A whole Loan
   * Estimate must be one the holder keeps for the household, with the hash given, shared under those consents too.
   * The issuing lender isn't told; the applicants are told who now has their Loan Estimate.
   */
  requestToBeat(this: ReferenceRouter, input: unknown, consents: z.infer<typeof SignedMandate>[], application?: z.input<typeof Application>): string[] {
    const parsed = CompetingOfferRequest.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const r = parsed.data, p = this.profiles.get(r.providerId);
    if (!p) return [`${r.providerId} has no profile`];
    if (!p.accepts.some((a) => (a.requestType as string) === "competing_offer")) return [`${this.nameOf(r.providerId)} doesn't take offers to beat`];
    if (this.competing.has(r.id)) return [`${r.id} was already sent`];
    if (Date.parse(r.respondBy) <= Date.parse(this.o.now())) return ["the deadline has passed"];
    if (!r.applicationId && application) return ["an anonymous step shares no application: send figures only, and the application at the identified step"];
    const signed = this.verifyConsents(consents, r.householdRef);
    if (typeof signed === "string") return [signed];
    const problems: string[] = [];
    for (const c of signed) {
      if (c.providerId !== r.providerId || c.applicationId !== r.applicationId) problems.push(r.applicationId ? `${c.personId}'s consent names a different lender or application` : `${c.personId}'s consent names a different lender, or an application: an anonymous step's consent names none`);
      if (!c.humanPresent) problems.push(`asking a lender to beat an offer needs ${c.personId} present`);
      if (!r.offer.redacted && !c.documents?.ids?.includes(r.offer.documentId!)) problems.push(`${c.personId}'s consent doesn't name the Loan Estimate`);
    }
    if (problems.length) return problems;
    // check everything before sharing anything
    const held = r.offer.redacted ? undefined : this.documents.get(r.offer.documentId!);
    if (!r.offer.redacted) {
      if (!held || held.householdRef !== r.householdRef) return [`${r.offer.documentId} isn't one of this household's documents`];
      if (held.doc.kind !== "loan_estimate") return [`${r.offer.documentId} isn't a Loan Estimate`];
      if (held.doc.sha256 !== r.offer.sha256) return ["the hash isn't the Loan Estimate's"];
      const docIssues = this.documentShareIssues(r.providerId, signed, r.householdRef);
      if (docIssues.length) return docIssues;
    }
    // 1.0.0: an anonymous step shares no application: the lender sees the figures and the scenario or request it names
    if (r.applicationId && !this.getApplication(r.providerId, r.applicationId)) {
      if (!application) return [`${this.nameOf(r.providerId)} doesn't hold the application: share it with this request, under the same consents`];
      const shareIssues = this.shareApplication(application, r.providerId, consents);
      if (shareIssues.length) return shareIssues;
    }
    let provenance: "matches_issuer" | "shopper_document" | "figures_only" = "figures_only";
    if (held) {
      const docIssues = this.shareDocuments(r.providerId, consents, r.householdRef);
      if (docIssues.length) return docIssues;
      provenance = held.doc.issuedBy && held.doc.issuedBy === r.offer.issuer?.institutionId ? "matches_issuer" : "shopper_document";
    }
    const people = (r.applicationId ? this.getApplication(r.providerId, r.applicationId)?.applicants ?? [] : []).map((a) => a.personId);
    this.competing.set(r.id, { request: r, provenance, status: "open", people: people.length ? people : signed.map((c) => c.personId) });
    this.offerShares.push({ householdRef: r.householdRef, requestId: r.id, providerId: r.providerId, ...(r.offer.documentId ? { documentId: r.offer.documentId } : {}), redacted: r.offer.redacted, at: this.o.now() });
    this.timers.push({ at: r.respondBy, kind: "competing_deadline", requestId: r.id, providerId: r.providerId });
    this.audit(r.providerId, "competing_offer_received", { ...(r.applicationId ? { applicationId: r.applicationId } : {}), actor: { role: "shopper" }, refs: { competingOfferId: r.id, provenance, redacted: r.offer.redacted, ...(r.offer.sha256 ? { sha256: r.offer.sha256 } : {}) } });
    this.dispatch(p, this.event("competing_offer.requested", { ...(r.applicationId ? { applicationId: r.applicationId } : r.requestId ? { requestId: r.requestId } : {}), providerId: r.providerId }, {
      competingOfferId: r.id, ask: r.ask, respondBy: r.respondBy, figures: r.offer.figures, provenance,
      ...(r.offer.redacted ? { redacted: true, note: "Figures only: the shopper withheld the issuing lender and the document, so these can't be checked." }
        : { issuer: r.offer.issuer, documentId: r.offer.documentId, sha256: r.offer.sha256, fetch: this.documentLink(r.offer.documentId!) }),
      ...(r.applicationId ? { fetchApplication: `${this.o.portalUrl}/applications/${encodeURIComponent(r.applicationId)}` }
        : { anonymous: true, ...(r.scenarioRef ? { scenarioRef: r.scenarioRef } : {}), ...(r.requestId ? { requestId: r.requestId } : {}), note: "An anonymous first step: figures only and no application, so answer with a revised quote or decline. A Loan Estimate follows only once the shopper applies." }),
    }));
    const from = r.offer.redacted ? "the figures from a Loan Estimate" : `your Loan Estimate from ${r.offer.issuer!.name}`;
    for (const person of this.competing.get(r.id)!.people) this.alertPerson(person, r.householdRef, `${this.nameOf(r.providerId)} now has ${from}`,
      `You asked ${this.nameOf(r.providerId)} to ${r.ask === "beat" ? "beat" : r.ask === "quote" ? "quote the same loan as" : "match or beat"} ${from}, and shared it with them. They have until ${r.respondBy} to answer.${r.offer.redacted ? "" : ` ${r.offer.issuer!.name} isn't told.`}`);
    return [];
  },

  /** The lender asked answers: its own Loan Estimate, a revised quote, or a decline, before the deadline. The applicants are told. */
  respondToBeat(this: ReferenceRouter, input: unknown): string[] {
    const parsed = CompetingOfferResponse.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const res = parsed.data, c = this.competing.get(res.requestId);
    if (!c) return [`no request ${res.requestId}`];
    if (c.status === "expired" || Date.parse(this.o.now()) >= Date.parse(c.request.respondBy)) return ["the deadline has passed"];
    if (c.status === "answered") return ["already answered"];
    const leHash = (q: NonNullable<CompetingOfferResponseT["quote"]>) => q.disclosures.find((d) => d.documentId === q.loanEstimate?.documentId)?.contentHash;   // compared by sameDigest, which reads bare hex as sha256
    const issues = competingResponseIssues(c.request, res, { shared: c.request.offer.sha256, answer: res.quote ? leHash(res.quote) : undefined });
    if (issues.length) return issues;
    c.status = "answered"; c.response = res;
    this.audit(res.providerId, "competing_offer_answered", { ...(c.request.applicationId ? { applicationId: c.request.applicationId } : {}), actor: { role: "provider", id: res.providerId }, refs: { competingOfferId: c.request.id, outcome: res.outcome } });
    const who = this.nameOf(res.providerId);
    const what = res.outcome === "decline" ? `declined (${res.declineReason!.replace(/_/g, " ")})` : `answered with ${res.outcome === "loan_estimate" ? "a Loan Estimate" : "a revised quote"} at ${res.figures!.noteRate}% (APR ${res.figures!.apr}%)`;
    for (const person of c.people) this.alertPerson(person, c.request.householdRef, `${who} ${res.outcome === "decline" ? "declined to beat" : "answered"} your offer`, `${who} ${what}. Compare the two section by section: ${this.o.portalUrl}/competing-offers/${encodeURIComponent(c.request.id)}`);
    return [];
  },

  /** The offer shared and the answer, side by side, for the shopper. */
  competingComparison(this: ReferenceRouter, requestId: string) {
    const c = this.competing.get(requestId);
    if (!c) return undefined;
    return { status: c.status, provenance: c.provenance, ask: c.request.ask, providerId: c.request.providerId, issuer: c.request.offer.issuer?.name ?? "withheld",
      outcome: c.response?.outcome, ...(c.response?.figures ? { comparison: compareLoanEstimates(c.request.offer.figures, c.response.figures) } : {}) };
  },

  nameOf(this: ReferenceRouter, institutionId: string) { return this.institutions.get(institutionId)?.legalName ?? institutionId; },

  /** Every lender a household's Loan Estimates were shared with, and when. */
  loanEstimateShares(this: ReferenceRouter, householdRef: string) { return this.offerShares.filter((s) => s.householdRef === householdRef); },
};
