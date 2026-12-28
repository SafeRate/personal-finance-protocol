/**
 * Reference router: the executable spec for routing quote requests to providers.
 *   1. match: each provider's public profile (request type, vertical, purpose, state, amount, score) and products
 *   2. license: an active license (or exemption) in the property's state, or the provider is excluded
 *   3. capacity and routing mode (chosen, matched, exclusive, open); matched requests prefer the most prompt providers;
 *      open requests reach every provider that passes 1 and 2, and providers that join later can still find them
 *   4. deliver: signed webhook with retries; after the last retry, or with no webhook, a fallback email or SMS
 *   5. deadlines: acknowledge and respond by the provider's own commitments, and never after the request's respondBy;
 *      misses emit response.overdue. At respondBy the request expires; once maxResponses providers have quoted it closes.
 *      A 2xx to a signed webhook is the acknowledgment; providers reached by fallback acknowledge by acting.
 *   6. responses: one QuoteResponse format from any channel; email-parsed drafts stay hidden until confirmed
 * Promptness comes straight from these events. A publisher's ranking and pricing rules sit on top, privately.
 *
 * This file holds the routing itself and what every area shares. Each area's methods (the shopper's side,
 * prequalification, underwriting, person keys, watches, closing, transactions, documents, signatures and competing
 * offers, audit) are in src/protocol/router/, attached to this class, so they're called on the router as before.
 * Members tagged internal (the JSDoc tag) are shared with those modules and left out of the published type declarations.
 * (The tag itself mustn't appear in this comment: stripInternal would drop the import below from this file's published declarations.)
 */
import { PromptnessAttestation, minuteStats, type PromptnessAttestation as PromptnessAttestationT } from "./promptness";
import { z } from "zod";
import { QuoteRequest, QuoteResponse, MIN_RESPONSE_WINDOW_MINUTES } from "./requests";
import { FIELDS, type FieldDef } from "../core/fields";
import { fieldValueIssue } from "../engine/ruleCheck";
import { ProviderProfile, VERIFICATION_LEVELS, meetsMinimumScore } from "./providers";
import { Event, signWebhook } from "./events";
import { replyAddress, verifyReplyAddress, replyCode, signedLink, parseEmailReply } from "./email";
import { PublishedRecord } from "./registryRecords";
import { Manifest as ManifestSchema } from "./protocol";
import { Application } from "../core/shopper";
import { IsoDateTime, type DocumentT, dollars, zodIssues } from "../core/primitives";
import { SignedMandate } from "./mandates";
import { signRequest } from "./security";
import { evaluateRules } from "../engine/evaluate";
import { verifyPublished, keysFromManifest, hostFromManifest, type PublishedRecordT } from "./registry";
import type { Manifest } from "./protocol";
import { canonicalHash, canonicalHashMatches, verifyMandate, mandateBasics, STEP_UP_WINDOW_MINUTES, type PersonKey, type HostKey, type MandateClaimsT, type HostAttestationT } from "./mandates";
import { ContactRelease, shopperLink, shopperMessage, quietUntil, TEXT_STOP, TEXT_START, type ShopperEvent, type ShopperNotificationsT, type ForwardedQuoteT } from "./shopper";
import { type SignatureRequestT } from "./signing";
import type { SigningKey, HostGrant } from "./registry";
import { type PrequalificationT, type PrequalLetterT } from "./prequal";
import { MILESTONES, type PurchaseTransactionT } from "./transaction";
import { watchLink } from "./shopper";
import { personKeyFromBinding, type PersonKeyBindingT } from "./keyBindings";
import { isDid, withinRecoveryWindow, type ResolvedDid } from "./did";
import { type RateWatchT, type RateObservationT, type InstrumentCrossing as InstrumentCrossingT } from "./watches";
import type { InstrumentBenchmark as InstrumentBenchmarkT } from "../core/instrument";
import type { ReferenceIndex as ReferenceIndexT } from "../core/referenceIndex";
import { type CreditReportT, type VerificationT, type UnderwritingFindingsT, type AppraisalT, type RateLockT } from "./underwriting";
import { ApplicationStatus } from "../core/shopper";
import { type ClosingDisclosureT, type ChangedCircumstanceT, type ClosingT, type WireInstructionsT } from "./closing";
import { KeyObject } from "node:crypto";
import { msg } from "../core/messages";
import { fulfill } from "../core/infoRequests";
import { deidentificationIssues } from "./deidentified";
import { verifyAttribution } from "./attribution";
import { baseOption, breakEvenMonths } from "../engine/options";
import { buydownSteps } from "../core/quote";
import { addBusinessMinutes, businessMinutesBetween } from "../engine/businessTime";
import type { FinancingProductT } from "../core/financingProduct";
import { FinancingProduct } from "../core/financingProduct";
import { Institution, License, licenseIssues } from "../core/institution";
import { screenFinancingProduct } from "../engine/evaluate";
import { screenDepositProduct } from "../engine/deposits";
import { DepositProduct, type DepositProductT } from "../core/depositProduct";
import { Relationship, findRelationship, chainIssues, type RelationshipT } from "./relationships";
import { AuditEntry, chainEntry, type AuditEntryT } from "./audit";
import { windowIssue } from "./signatures";
import { type CompetingOfferRequestT, type CompetingOfferResponseT } from "./competing";
import { keyTransition, type SigningSet } from "./keyPinning";

import { addSeconds, minutesBetween, scoreHigh, anonymous, type Req, type Resp, type Profile, type Route, type Methods } from "./router/shared";
import { closingMethods } from "./router/closing";
import { signatureMethods } from "./router/signatures";
import { auditMethods } from "./router/audit";
import { documentMethods } from "./router/documents";
import { transactionMethods } from "./router/transactions";
import { watchMethods } from "./router/watches";
import { personKeyMethods } from "./router/personKeys";
import { underwritingMethods } from "./router/underwriting";
import { prequalMethods } from "./router/prequal";
import { shopperMethods } from "./router/shopper";
type Timer = { at: string; kind: "retry" | "ack_deadline" | "respond_deadline" | "request_deadline" | "shopper_deadline_near" | "shopper_text" | "shopper_webhook" | "consent_alert" | "competing_deadline";
  requestId: string; providerId: string; attempt?: number; event?: z.infer<typeof Event>; route?: string; channel?: number;
  text?: { to: string; subject: string; body: string; type: ShopperEvent }; watchId?: string; webhook?: { url: string; body: string; id: string } };

export type RouterOptions = {
  profiles: z.input<typeof ProviderProfile>[];
  institutions: z.input<typeof Institution>[];
  licenses: z.input<typeof License>[];
  products: FinancingProductT[];
  depositProducts?: z.input<typeof DepositProduct>[];             // checking, savings, money market, and CDs, for deposit requests
  relationships?: z.input<typeof Relationship>[];                  // approvals, appointments, franchises, employment
  personKeys?: Record<string, KeyObject | PersonKey>;              // verify shoppers' mandates; bound keys name their person and household
  publisherKeys?: Record<string, Record<string, SigningKey>>;     // each originating publisher's keys (publisher id → kid → key), to verify its attribution
  webhookSecrets: Record<string, string>;                          // per provider, exchanged privately
  transport: (url: string, headers: Record<string, string>, body: string) => number;   // returns HTTP status
  notify: (channel: "email" | "sms", to: string, subject: string, body: string) => void;
  now: () => string;
  replySecret: string; replyDomain: string; portalUrl: string;
  retryBackoffSeconds?: number[];                                  // default 60, 300, 900
  /** Fetches a URL over HTTPS (manifests and hosted profiles). Without it, hosted profiles are loaded with loadHostedProfile. */
  fetch?: (url: string) => { status: number; body: string; maxAgeSeconds?: number };
  profileTtlSeconds?: number;                                      // how long a fetched profile is used before fetching again (default 3600)
  /**
   * Reads an attachment a borrower forwarded (a mail or text gateway's PDF or image reader): whether it's a Loan
   * Estimate, and the figures on it. Without it, figures come from the message text and attachments are kept as "other".
   */
  readDocument?: (ref: string) => { kind: "loan_estimate" | "other"; noteRate?: number; apr?: number; discountPoints?: number; lockDays?: number } | undefined;
  /** Hosts whose attested consents this router accepts: by domain, the keys each lists at its own domain. */
  attestingHosts?: Record<string, Record<string, SigningKey>>;
  /** Enrollers' signing keys (by domain, from their manifests): what person-key bindings are checked against. */
  enrollerKeys?: Record<string, Record<string, SigningKey>>;
  /**
   * People's DIDs as this router last resolved them (src/protocol/did.ts, resolveDid), by DID (0.74.0). Resolving is the
   * caller's, and cached: a binding for a DID is checked against what this returns, and nothing here needs the PLC
   * directory or a did:web host to be up.
   */
  didDocuments?: (did: string) => ResolvedDid | undefined;
  /** Providers' signing keys and managed host, from their manifests: what letters are checked against. */
  providerKeys?: Record<string, { keys: Record<string, SigningKey>; host?: HostGrant }>;
  /**
   * Providers' signing sets (record keys, managed host, delivery keys, key alerts) as a registry pinned them, by
   * institution (PROTOCOL section 11a, "Verifiers pin too"). A manifest fetched from a provider's domain is believed only
   * when its set is this one, or a keyTransition from it the pinned keys signed. A provider without one here is pinned
   * on first use: the first hosted profile that verifies pins its manifest's set.
   */
  pinnedSigningSets?: Record<string, SigningSet>;
  /** Signing services whose evidence this router accepts: by domain, the keys each lists at its own domain (its manifest's recordKeys). */
  signingServices?: Record<string, Record<string, SigningKey>>;
  /** Signs rfc9421 webhook deliveries; providers verify against deliveryKeys in this publisher's manifest. */
  deliveryKey?: { key: KeyObject; kid: string; agentId: string };
};


export { WATCH_NOT_YOURS } from "./router/shared";

export interface ReferenceRouter extends Methods<typeof closingMethods> {}
export interface ReferenceRouter extends Methods<typeof signatureMethods> {}
export interface ReferenceRouter extends Methods<typeof auditMethods> {}
export interface ReferenceRouter extends Methods<typeof documentMethods> {}
export interface ReferenceRouter extends Methods<typeof transactionMethods> {}
export interface ReferenceRouter extends Methods<typeof watchMethods> {}
export interface ReferenceRouter extends Methods<typeof personKeyMethods> {}
export interface ReferenceRouter extends Methods<typeof underwritingMethods> {}
export interface ReferenceRouter extends Methods<typeof prequalMethods> {}
export interface ReferenceRouter extends Methods<typeof shopperMethods> {}
export class ReferenceRouter {
  profiles = new Map<string, Profile>();
  requests = new Map<string, Req>();
  matched = new Map<string, string[]>();
  responses = new Map<string, Resp[]>();
  deliveries: { providerId: string; requestId: string; via: string; status: string; at: string; route?: string; event?: string }[] = [];
  private queues = new Map<string, z.infer<typeof Event>[]>();   // events waiting for providers that pull
  private smsCodes = new Map<string, { requestId: string; providerId: string; numbers: Set<string> }>();
  /** Text replies captured and tied to a request; shown to the shopper only once the provider confirms them in the portal. */
  /** Replies by email or text, bound to a request and provider, with what they seem to state: each becomes a draft the provider confirms (draftFromReply, then confirm). */
  replies: { id: string; via: "email" | "sms"; requestId: string; providerId: string; from: string; text: string; extracted: ReturnType<typeof parseEmailReply>; receivedAt: string; responseId?: string }[] = [];
  /** The replies that came by text. */
  get textReplies() { return this.replies.filter((x) => x.via === "sms"); }
  private replyAddresses = new Map<string, { requestId: string; providerId: string; expiresAt: string }>();
  private issueReplyAddress(requestId: string, providerId: string, expiresAt: string) {
    this.replyAddresses.set(`${requestId}|${providerId}|${expiresAt}`, { requestId, providerId, expiresAt });
    return replyAddress(this.o.replySecret, this.o.replyDomain, requestId, providerId, expiresAt);
  }
  /** @internal */ shared = new Map<string, { application: z.infer<typeof Application>; expiresAt: string; consentIds: string[]; revokedAt?: string }>();   // application|provider
  /** Each request submitted: a hash of what was sent and the result, so a retry is answered without delivering twice. */
  /** One-time mandates already acted on (a paid lock change): presented again, they're refused. */
  /** @internal */ spentMandates = new Set<string>();
  /** Who sent each quote request, when the caller said (a shopper's household, or a publisher). */
  private senders = new Map<string, { role: string; subjectId: string }>();
  /** Who sent a quote request: its sender's role and id, when the request was submitted with one. */
  requestSender(requestId: string): { role: string; subjectId: string } | undefined { return this.senders.get(requestId); }
  private submitted = new Map<string, { hash: string; result: { matched: string[]; excluded: { providerId: string; reasons: string[] }[]; awaiting?: { providerId: string; needs: string[] }[] } }>();
  /** 0.109.0: requests held for a provider until the shopper supplies what its profile requires first, by "requestId|providerId". */
  private held = new Map<string, string[]>();
  /** The router's date: licenses and relationships must be active today, whatever date a scenario prices for. */
  private today() { return this.o.now().slice(0, 10); }
  /** @internal */ consentBy = new Map<string, string>();     // consent mandate id → the person who signed it
  /** Where contact details went under each consent: so withdrawing it reaches the providers that have them. */
  private contactReleases = new Map<string, { requestId: string; providerId: string }[]>();
  /**
   * Records who signed a consent. A mandate id is the signer's own: one already recorded for someone else is refused, so
   * another household can't reuse an id to take over (and then withdraw) a consent that isn't theirs.
   */
  /** @internal */ claimConsent(c: { id: string; personId: string }): string | undefined {
    const by = this.consentBy.get(c.id);
    if (by && by !== c.personId) return `the mandate id ${c.id} is already in use by someone else`;
    this.consentBy.set(c.id, c.personId);
    return undefined;
  }
  /** How each request's borrowers are kept informed; held here, never sent to providers. */
  notifications = new Map<string, ShopperNotificationsT>();
  /** What was sent to borrowers, by request: channel, address, and event. */
  shopperSent: { requestId: string; personId: string; kind: string; to: string; type: ShopperEvent; at: string; body: string }[] = [];
  private lastText = new Map<string, string>();      // request|number → when last texted
  /** @internal */ textOptOuts = new Set<string>();           // numbers that texted STOP: nothing more is texted to them
  forwarded = new Map<string, ForwardedQuoteT[]>();  // request → quotes its borrowers forwarded
  /** Documents the shopper keeps with this holder (the bytes live at storageRef), by id, with their household. */
  /** @internal */ documents = new Map<string, { doc: DocumentT; householdRef: string }>();
  /** Who may fetch which document: one grant per provider and document, under the consents that cover it. */
  /** @internal */ documentGrants = new Map<string, { providerId: string; documentId: string; consentIds: string[]; expiresAt: string; updates: "share" | "none"; revokedAt?: string }>();
  /** Prequalifications asked for, waiting on the provider: id → what was asked and under which consents. */
  /** @internal */ prequalAsks = new Map<string, { id: string; providerId: string; householdRef: string; people: string[]; level: "prequalified" | "preapproved"; requestId?: string;
    pulls: Record<string, "soft" | "hard" | undefined>; consentIds: string[]; askedAt: string }>();
  prequalifications = new Map<string, PrequalificationT>();
  /** @internal */ letterAsks = new Map<string, { prequalificationId: string; purchasePriceCents: number; loanAmountCents: number; property: unknown; askedAt: string }>();
  letters = new Map<string, PrequalLetterT>();
  /** Offers to beat: the request, how the Loan Estimate can be checked, and the answer. */
  competing = new Map<string, { request: CompetingOfferRequestT; provenance: "matches_issuer" | "shopper_document" | "figures_only"; status: "open" | "answered" | "expired"; people: string[]; response?: CompetingOfferResponseT }>();
  /** Who has seen which of a household's Loan Estimates, for the shopper. */
  /** Each lender's audit trail: a hash chain of what happened on its applications, read under finance:audit. */
  /** @internal */ trails = new Map<string, AuditEntryT[]>();
  /** @internal */ offerShares: { householdRef: string; requestId: string; providerId: string; documentId?: string; redacted: boolean; at: string }[] = [];
  transactions = new Map<string, PurchaseTransactionT>();
  /** @internal */ creditAuths = new Map<string, Extract<MandateClaimsT, { type: "credit_authorization" }>>();
  creditReports = new Map<string, CreditReportT>();
  verifications = new Map<string, VerificationT>();
  findings = new Map<string, UnderwritingFindingsT>();
  appraisals = new Map<string, AppraisalT>();
  locks = new Map<string, RateLockT>();
  closingDisclosures = new Map<string, ClosingDisclosureT>();
  changedCircumstances = new Map<string, ChangedCircumstanceT>();
  closings = new Map<string, ClosingT>();
  watches = new Map<string, RateWatchT>();
  /** Person-key bindings the router holds, by id: which key speaks for which person, vouched for by its enroller. */
  keyBindings = new Map<string, PersonKeyBindingT>();
  /**
   * For each binding of a person identified by a DID: what the router found when it checked the DID, and when (0.74.0).
   * A binding is judged as it was checked when received. `provisional` while the DID's last change could still be undone
   * (did:plc's 72 hours); `suspended` when the check after the window found the DID no longer vouching for it.
   */
  didChecks = new Map<string, { did: string; checkedAt: string; didOpAt?: string; provisional: boolean; suspended?: boolean }>();
  /** Every host-attested consent accepted: the evidence, for the person to see (consentRecord). */
  private consentLog: { householdRef: string; personId: string; consentId: string; type: string; providerId?: string; attestation: HostAttestationT; acceptedAt: string }[] = [];
  /** 0.89.0: the host-attested consents received, by a hash of their claims and attestation, not by the id the host chose. */
  private consentsSeen = new Set<string>();
  /** Host-attested consents waiting to be announced together: one alert per attested action (person, session, screen). */
  private pendingConsentAlerts = new Map<string, { personId: string; householdRef: string; host: string; providers: Set<string>; types: Set<string>; count: number }>();
  /** Alerts sent to people about their keys. */
  keyAlerts: { personId: string; kind: string; to: string; at: string; body: string }[] = [];
  /** @internal */ watchBest = new Map<string, RateObservationT>();      // daily watches: the best seen since the last digest
  /** @internal */ watchSentAt = new Map<string, string>();
  /** @internal */ watchEligible = new Map<string, Set<string>>();        // eligibility watches: products already eligible
  /** What each watch sent: when, on which channel, and the message. */
  watchSent: { watchId: string; kind: string; to: string; at: string; body: string }[] = [];
  /** Wire instructions by transaction, every version kept. */
  wires = new Map<string, WireInstructionsT[]>();
  /** Each application's status as its provider reports it, with the history. */
  applicationStatus = new Map<string, { status: z.infer<typeof ApplicationStatus>; at: string; providerId: string }[]>();
  /** What each participant may see: transaction|participant → scopes, documents, the grants it rests on, and expiry. */
  /** @internal */ participantGrants = new Map<string, { transactionId: string; participantId: string; scopes: Set<string>; documentIds: Set<string>; mandateIds: string[]; expiresAt: string; revokedAt?: string }>();
  /** Every fetch of a shared document: who, which, when. The shopper can see it. */
  documentAccess: { providerId: string; documentId: string; householdRef: string; at: string }[] = [];
  signatureRequests = new Map<string, SignatureRequestT>();
  /** Native signatures so far: request → person → document → the signed mandate. */
  /** @internal */ signatures = new Map<string, Map<string, Map<string, z.infer<typeof SignedMandate>>>>();
  /** @internal */ esignConsents = new Map<string, Extract<MandateClaimsT, { type: "esign_consent" }>>();   // consent id → claims, while not withdrawn
  /** @internal */ revokedMandates = new Set<string>();
  private hostedAt = new Map<string, number>();   // institution → when its hosted profile was last fetched (ms)
  /** @internal */ pinnedSets = new Map<string, SigningSet>();   // institution → the signing set its hosted manifests are checked against
  events: z.infer<typeof Event>[] = [];
  /** @internal */ timers: Timer[] = [];
  private firstAck = new Map<string, string>();      // request|provider → time
  private firstAnswer = new Map<string, string>();
  private deliveredAt = new Map<string, string>();
  private perDay = new Map<string, number>();
  /** @internal */ seq = 0;
  /** @internal */ institutions; private licenses; /** @internal */ products: FinancingProductT[]; /** @internal */ depositProducts: DepositProductT[]; private rels: RelationshipT[];
  private via = new Map<string, string>();           // request|agent → principal it was delivered for

  constructor(/** @internal */ public o: RouterOptions) {
    for (const p of o.profiles) { const pp = ProviderProfile.parse(p); this.profiles.set(pp.institutionId, pp); }
    this.institutions = new Map(o.institutions.map((i) => { const x = Institution.parse(i); return [x.id, x]; }));
    this.licenses = o.licenses.map((l) => License.parse(l));
    this.products = o.products.map((p) => FinancingProduct.parse(p));
    this.depositProducts = (o.depositProducts ?? []).map((p) => DepositProduct.parse(p));
    this.rels = (o.relationships ?? []).map((r) => Relationship.parse(r));
  }

  /** Why a provider would not receive this request; [] means it would (it can serve at least one variant). */
  exclusions(profile: Profile, r: Req): string[] {
    const all = [r.scenario, ...r.variants];
    const per = all.map((s) => ({ id: s.id, why: this.exclusionsFor(profile, r, s) }));
    const out: string[] = [];
    if (!per.some((p) => p.why.length === 0)) out.push(...(all.length === 1 ? per[0].why : per.flatMap((p) => p.why.map((w) => `${p.id}: ${w}`))));
    const day = `${profile.institutionId}|${this.o.now().slice(0, 10)}`;
    if (profile.capacity && (this.perDay.get(day) ?? 0) >= profile.capacity.maxPerDay) out.push("at capacity today");
    return out;
  }

  /** The variants a provider can serve. */
  eligibleScenarioIds(profile: Profile, r: Req): string[] {
    return [r.scenario, ...r.variants].filter((s) => this.exclusionsFor(profile, r, s).length === 0).map((s) => s.id);
  }

  /** 0.109.0: what a provider's accepts entry for this request needs from the shopper before the request reaches it. */
  /** @internal */ shopperNeeds(p: Profile, r: Req): string[] {
    // 0.109.1: every scenario and variant the provider takes counts, so a stricter variant can't slip past: the union of
    // what each needs, with the strictest identity level and credit pull
    const all = [r.scenario, ...r.variants].map((s) => this.acceptsFor(p, r, s)?.requires).filter((x): x is NonNullable<typeof x> => !!x);
    if (!all.length) return [];
    const levels: readonly string[] = VERIFICATION_LEVELS, pulls = ["soft", "hard", "tri_merge"];
    const contact = [...new Set(all.flatMap((q) => q.contact ?? []))], address = [...new Set(all.flatMap((q) => q.address ?? []))];
    const identity = all.map((q) => q.identity?.verifiedAtLeast).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => levels.indexOf(b) - levels.indexOf(a))[0];
    const credit = all.map((q) => q.creditPull).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => pulls.indexOf(b) - pulls.indexOf(a))[0];
    return [...contact, ...address.map((a) => `${a}_address`), ...(identity ? [`identity:${identity}`] : []), ...(credit ? [`credit_${credit}`] : [])];
  }

  /** Delivers a quote request to one provider and starts its clocks. */
  /** @internal */ deliverRequest(r: Req, p: Profile): void {
    const day = `${p.institutionId}|${this.o.now().slice(0, 10)}`;
    this.perDay.set(day, (this.perDay.get(day) ?? 0) + 1);
    const ev = this.event("quote_request.created", { requestId: r.id, providerId: p.institutionId },
      { scenario: anonymous(r.scenario), variants: r.variants.map(anonymous), ...(r.application ? { application: r.application } : {}), eligibleScenarioIds: this.eligibleScenarioIds(p, r),
        ...(() => {   // the individual the shopper asked for at this provider, and whether they can take it
          const pref = r.routing.preferredOriginators?.find((x) => x.providerId === p.institutionId);
          if (!pref) return {};
          const why = this.originatorIssues(r, p.institutionId, pref.personId);
          return { preferredOriginator: { personId: pref.personId, ...(pref.nmlsId ? { nmlsId: pref.nmlsId } : {}), eligible: why.length === 0, ...(why.length ? { reasons: why } : {}) } };
        })(),
        respondBy: r.respondBy, requestType: r.requestType, onBehalfOf: this.via.get(`${r.id}|${p.institutionId}`),
        ...(r.attribution ? { referralId: r.attribution.referralId, originator: r.attribution.originator.publisherId,
          placement: r.attribution.placements.find((x) => x.providerId === p.institutionId) ?? { providerId: p.institutionId, basis: this.basis(r, p.institutionId) } } : {}) });
    this.deliveredAt.set(`${r.id}|${p.institutionId}`, this.o.now());
    this.dispatch(p, ev);
    const hours = p.commitments.hours;
    this.timers.push({ at: addBusinessMinutes(this.o.now(), p.commitments.acknowledgeWithinMinutes, hours), kind: "ack_deadline", requestId: r.id, providerId: p.institutionId });
    const committed = addBusinessMinutes(this.o.now(), p.commitments.respondWithinHours * 60, hours);
    this.timers.push({ at: r.respondBy && r.respondBy < committed ? r.respondBy : committed, kind: "respond_deadline", requestId: r.id, providerId: p.institutionId });
  }

  /** The entry in a provider's profile that accepts this request for a scenario, if any. */
  private acceptsFor(profile: Profile, r: Req, s: Req["scenario"]) {
    const deposit = s.family === "deposit";
    const within = (r?: { min?: number; max?: number }) => !r || ((r.min == null || (s.amountCents ?? 0) >= r.min) && (r.max == null || (s.amountCents ?? 0) <= r.max));
    return profile.accepts.find((a) => a.requestType === r.requestType && a.verticals.includes(s.vertical ?? "")
      && (!a.purposes || (s.purpose != null && a.purposes.includes(s.purpose))) && a.states.includes(s.geo.state)
      && (deposit ? within(a.depositAmountCents) : within(a.loanAmountCents))
      && (deposit || a.minCreditScore == null || (!!s.creditScore && "unknown" in s.creditScore) || meetsMinimumScore(a, scoreHigh(s.creditScore), s.creditScore && "model" in s.creditScore ? s.creditScore.model : undefined)));
  }

  private exclusionsFor(profile: Profile, r: Req, s: Req["scenario"]): string[] {
    const out: string[] = [];
    const deposit = s.family === "deposit";
    const fit = this.acceptsFor(profile, r, s);
    if (!fit) out.push("profile doesn't accept this request");
    const inst = this.institutions.get(profile.institutionId);
    if (!inst) out.push("institution not in registry");
    else if (deposit) {
      // Deposits are taken under a charter, not a state license: an insured bank (FDIC) or credit union (NCUA).
      // 0.90.0: and the insurance is active, as the institution record shows it, not just a cert or charter number on file
      const di = inst.depositInsurance, active = di?.status === "active";
      const insured = (inst.kind === "bank" && inst.identifiers.some((i) => i.scheme === "fdic_cert") && active && di?.insurer === "fdic")
        || (inst.kind === "credit_union" && inst.identifiers.some((i) => i.scheme === "ncua_charter") && active && di?.insurer === "ncua");
      if (!insured) out.push(`${inst.id} isn't an insured bank or credit union${di && !active ? ": its deposit insurance isn't active" : ""}`);
    } else {
      // any license that fits the provider's kind will do: a broker or MGA may hold its own license type or a producer's
      const activities: Parameters<typeof licenseIssues>[1][] = s.family === "insurance"
        ? (inst.kind === "insurance_broker" ? ["insurance_broker", "insurance_producer"] : inst.kind === "managing_general_agent" ? ["managing_general_agent", "insurance_producer"] : ["insurance_producer"])
        : [inst.kind === "mortgage_broker" ? "mortgage_broker" : "mortgage_lender"];
      const tries = activities.map((a) => licenseIssues(inst, a, s.geo.state, this.today(), this.licenses));   // licensed today, whatever date the scenario prices for
      if (!tries.some((t) => !t.length)) out.push(...tries[0]);
    }
    if (fit?.productIds?.length) {
      const ok = fit.productIds.some((id) => {
        if (deposit) { const d = this.depositProducts.find((x) => x.id === id); return d && screenDepositProduct(d, { scenario: s }).decision !== "ineligible"; }
        const p = this.products.find((x) => x.id === id); return p && screenFinancingProduct(p, { scenario: s }).decision !== "ineligible"; });
      if (!ok) out.push("no eligible product for this scenario");
    }
    return out;
  }

/**
   * Orders providers for a matched request, most prompt first. A provider with no acknowledgments yet is tried first while
   * it has had fewer than three requests, so a newcomer gets a chance to show how prompt it is, and last after that; ties
   * go to whoever has had fewer requests, so equals share the work instead of falling to registration order.
   */
  private byPromptness(ps: Profile[]) {
    const p = new Map(ps.map((x) => [x.institutionId, this.promptness(x.institutionId)]));   // once per provider, not per comparison
    const rank = (id: string) => { const x = p.get(id)!; return x.avgAckMinutes ?? (x.delivered < 3 ? -1 : Infinity); };
    return ps.sort((a, b) => (rank(a.institutionId) - rank(b.institutionId)) || (p.get(a.institutionId)!.delivered - p.get(b.institutionId)!.delivered));
  }

  /** Average minutes to acknowledge, and the rest of a provider's record (in a period, when given), for ordering matched requests. */
  promptness(providerId: string, period?: { from: string; to: string }) {
    // 0.103.0: within a period (local to UTC dates, inclusive), for an attestation that names one
    const inPeriod = (k: string) => { const d = this.deliveredAt.get(k)!.slice(0, 10); return !period || (d >= period.from && d <= period.to); };
    const keys = [...this.deliveredAt.keys()].filter((k) => k.endsWith(`|${providerId}`) && inPeriod(k));
    const p = this.profiles.get(providerId)!;
    const hours = p.commitments.hours;   // commitments count business time when the provider publishes hours
    const ack = keys.filter((k) => this.firstAck.has(k)).map((k) => businessMinutesBetween(this.deliveredAt.get(k)!, this.firstAck.get(k)!, hours));
    const ans = keys.filter((k) => this.firstAnswer.has(k)).map((k) => businessMinutesBetween(this.deliveredAt.get(k)!, this.firstAnswer.get(k)!, hours));
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
    return {
      delivered: keys.length,
      acknowledged: ack.length, avgAckMinutes: avg(ack),
      ackOnTimeRate: keys.length ? ack.filter((m) => m <= p.commitments.acknowledgeWithinMinutes).length / keys.length : undefined,
      answered: ans.length, avgAnswerMinutes: avg(ans),
      answerOnTimeRate: keys.length ? ans.filter((m) => m <= p.commitments.respondWithinHours * 60).length / keys.length : undefined,
      // 0.103.0: medians and 90th percentiles, since one slow request skews an average on a few
      ackMinutes: minuteStats(ack), answerMinutes: minuteStats(ans),
      ackOnTime: ack.filter((m) => m <= p.commitments.acknowledgeWithinMinutes).length, answerOnTime: ans.filter((m) => m <= p.commitments.respondWithinHours * 60).length,
    };
  }

  /**
   * 0.103.0: this router's promptness record for a provider, as a record to sign and publish: the counts with their
   * denominators, the minutes' mean, median and 90th percentile, and the commitments measured against. Unsigned.
   */
  promptnessAttestation(providerId: string, o: { id: string; attestedBy: string; period: { from: string; to: string }; schemaVersion?: string }): PromptnessAttestationT {
    const x = this.promptness(providerId, o.period), p = this.profiles.get(providerId)!;
    return PromptnessAttestation.parse({
      id: o.id, ...(o.schemaVersion ? { schemaVersion: o.schemaVersion } : {}), attestedBy: o.attestedBy, institutionId: providerId, period: o.period,
      delivered: x.delivered, acknowledged: x.acknowledged, answered: x.answered, acknowledgedOnTime: x.ackOnTime, answeredOnTime: x.answerOnTime,
      ...(x.ackMinutes ? { acknowledgeMinutes: x.ackMinutes } : {}), ...(x.answerMinutes ? { answerMinutes: x.answerMinutes } : {}),
      commitments: { acknowledgeWithinMinutes: p.commitments.acknowledgeWithinMinutes, respondWithinHours: p.commitments.respondWithinHours },
      businessHours: !!p.commitments.hours, computedAt: this.o.now(),
    });
  }

  /** Outcomes reported back, by referral id. */
  outcomes = new Map<string, z.infer<typeof Event>[]>();

  submit(input: z.input<typeof QuoteRequest>, by?: { role: string; subjectId: string }) {
    const parsed = QuoteRequest.parse(input);
    // The same request sent again by its sender is a retry: the first result, delivered once. A different request under
    // a used id, or the same one from someone else, is refused.
    const prior = this.submitted.get(parsed.id), hash = canonicalHash(input), sender = this.senders.get(parsed.id);
    if (prior && by && sender && (sender.role !== by.role || sender.subjectId !== by.subjectId)) throw new Error(`the quote request ${parsed.id} is another caller's`);
    if (prior) { if (prior.hash === hash) return prior.result; throw new Error(`a quote request with the id ${parsed.id} already exists`); }
    // The router owns the request's state and clock: it starts open, created now, and providers get their full window from now.
    const now = this.o.now(), r = { ...parsed, status: "open" as const, createdAt: now };
    if (r.respondBy && Date.parse(r.respondBy) - Date.parse(now) < MIN_RESPONSE_WINDOW_MINUTES * 60000)
      throw new Error(`respondBy must give providers at least ${MIN_RESPONSE_WINDOW_MINUTES} minutes from now (${now})`);
    if (r.application) { const risky = deidentificationIssues(r.application); if (risky.length) throw new Error(`application: ${risky.join("; ")}`); }
    if (r.attribution && this.o.publisherKeys) {
      const bad = verifyAttribution(r.attribution, r.id, this.o.publisherKeys[r.attribution.originator.publisherId] ?? {}, this.o.now(), (input as { attribution?: unknown }).attribution);
      if (bad.length) throw new Error(`attribution: ${bad.join("; ")}`);
    }
    this.requests.set(r.id, r);
    const everyone = r.routing.mode === "matched" || r.routing.mode === "open";
    // only the profiles this request can reach: the named providers and their network agents, or everyone
    const named = everyone ? undefined : new Set([...r.routing.providerIds!, ...this.rels.filter((x) => r.routing.providerIds!.includes(x.principalId)).map((x) => x.agentId)]);
    this.refreshHostedProfiles(named);
    const excluded: { providerId: string; reasons: string[] }[] = [];
    const pool = [...this.profiles.values()].filter((p) => everyone || r.routing.providerIds!.includes(p.institutionId));
    if (!everyone) for (const id of r.routing.providerIds!) if (!this.profiles.has(id)) excluded.push({ providerId: id, reasons: ["no provider profile on file"] });
    let candidates: Profile[] = [];
    const add = (p: Profile, principal?: string) => {
      if (candidates.some((c) => c.institutionId === p.institutionId)) return true;
      const why = this.exclusions(p, r);
      if (why.length) { excluded.push({ providerId: p.institutionId, reasons: principal ? why.map((w) => `via ${principal}: ${w}`) : why }); return false; }
      candidates.push(p);
      if (principal) this.via.set(`${r.id}|${p.institutionId}`, principal);
      return true;
    };
    // providers reached directly first, then networks, so a provider that qualifies on its own is never labeled as
    // reached through a principal just because of the order profiles were registered in
    for (const p of pool) if (!p.network || p.network.deliverTo !== "network") add(p);
    for (const p of pool) {
      const net = p.network;
      if (!net || net.deliverTo === "self") continue;
      // a principal routes to its approved brokers, appointed agents, or franchisees, but only requests it would take itself
      if (![r.scenario, ...r.variants].some((s) => this.acceptsFor(p, r, s))) {
        if (net.deliverTo === "network") excluded.push({ providerId: p.institutionId, reasons: ["profile doesn't accept this request"] });
        continue;
      }
      const at = { vertical: r.scenario.vertical, state: r.scenario.geo.state, onDate: this.today() };
      const agents = this.rels.filter((x) => x.principalId === p.institutionId && findRelationship([x], p.institutionId, x.agentId, net.relationshipKinds, at))
        .map((x) => this.profiles.get(x.agentId)).filter(Boolean) as Profile[];
      this.byPromptness(agents);
      // an exclusive request goes to one company: the principal's most prompt agent, when it delivers to its network
      const most = r.routing.mode === "exclusive" ? 1 : net.maxAgents;
      let n = 0;
      for (const a of agents) { if (n >= most) break; if (add(a, p.institutionId)) n++; }
      if (!n) excluded.push({ providerId: p.institutionId, reasons: ["no active network agents for this request"] });
    }
    if (r.routing.mode === "matched") {
      this.byPromptness(candidates);
      candidates = candidates.slice(0, r.routing.maxProviders);
    }
    this.matched.set(r.id, candidates.map((c) => c.institutionId));
    const awaiting: { providerId: string; needs: string[] }[] = [];
    for (const p of candidates) {
      // 0.109.0: a provider that needs contact details, an address, a verified identity or a credit pull first gets the
      // request once the shopper has supplied them (release_contact); its checks are its own and hold nothing back
      const needs = this.shopperNeeds(p, r);
      if (needs.length) { this.held.set(`${r.id}|${p.institutionId}`, needs); awaiting.push({ providerId: p.institutionId, needs }); continue; }
      this.deliverRequest(r, p);
    }
    if (r.respondBy) this.timers.push({ at: r.respondBy, kind: "request_deadline", requestId: r.id, providerId: "" });
    const result = { matched: this.matched.get(r.id)!, excluded, ...(awaiting.length ? { awaiting } : {}) };
    this.submitted.set(r.id, { hash, result });
    if (by) this.senders.set(r.id, { role: by.role, subjectId: by.subjectId });   // recorded once the request is accepted
    return result;
  }

  /** How a provider came to receive a request, when the attribution doesn't say. */
  private basis(r: Req, providerId: string) {
    if (r.routing.mode === "open") return r.routing.providerIds?.includes(providerId) ? "shopper_selected" : "open";
    return r.routing.mode === "matched" ? "matched" : r.routing.mode === "exclusive" ? "exclusive" : "shopper_selected";
  }

  /** Expires a request whose deadline has passed. */
  private expireIfDue(r: Req) {
    if ((r.status === "open" || r.status === "closed") && r.respondBy && r.respondBy <= this.o.now()) {
      r.status = "expired";
      this.event("quote_request.expired", { requestId: r.id }, { respondBy: r.respondBy });
      this.tellShopper("quote_request.expired", r.id);
      this.announce("quote_request.expired", r.id, { respondBy: r.respondBy });
    }
  }

  /** Providers whose latest shown response quotes. */
  private quotedProviders(requestId: string) {
    const latest = new Map<string, Resp>();
    for (const x of this.responses.get(requestId) ?? []) if (x.status !== "draft") latest.set(x.providerId, x);
    return [...latest.values()].filter((x) => x.status === "quoted").map((x) => x.providerId);
  }

  /** The shopper gives providers longer: a later deadline, at least the minimum window from now. */
  extend(requestId: string, respondBy: string): string[] {
    const r = this.requests.get(requestId);
    if (!r) return ["unknown request"];
    this.expireIfDue(r);
    if (r.status !== "open") return [`the request is ${r.status}`];
    if (!IsoDateTime.safeParse(respondBy).success) return ["a new deadline is a date and time, e.g. 2026-12-01T17:00:00Z"];
    if (r.respondBy && Date.parse(respondBy) <= Date.parse(r.respondBy)) return ["a new deadline is later than the current one"];
    if (Date.parse(respondBy) - Date.parse(this.o.now()) < MIN_RESPONSE_WINDOW_MINUTES * 60000) return [`providers get at least ${MIN_RESPONSE_WINDOW_MINUTES} minutes to respond`];
    r.respondBy = respondBy;
    this.timers.push({ at: respondBy, kind: "request_deadline", requestId, providerId: "" });
    // the shopper's "an hour left" notice follows the deadline
    this.timers = this.timers.filter((t) => !(t.kind === "shopper_deadline_near" && t.requestId === requestId));
    if (this.notifications.get(requestId)?.on.includes("quote_request.deadline_near")) {
      const near = addSeconds(respondBy, -3600);
      if (near > this.o.now()) this.timers.push({ at: near, kind: "shopper_deadline_near", requestId, providerId: "" });
    }
    this.event("quote_request.extended", { requestId }, { respondBy });
    this.announce("quote_request.extended", requestId, { respondBy });
    return [];
  }

  /** The shopper withdraws the request; no more responses are taken. */
  withdraw(requestId: string): string[] {
    const r = this.requests.get(requestId);
    if (!r) return ["unknown request"];
    this.expireIfDue(r);
    if (r.status !== "open" && r.status !== "closed") return [`the request is ${r.status}`];
    r.status = "withdrawn";
    this.event("quote_request.withdrawn", { requestId });
    this.announce("quote_request.withdrawn", requestId);
    return [];
  }

  /** Open requests a provider can respond to: licensed in the state, with a profile and products that fit. Anonymous. */
  openRequestsFor(providerId: string) {
    const p = this.profiles.get(providerId);
    if (!p) return [];
    return [...this.requests.values()].filter((r) => { this.expireIfDue(r); return r.routing.mode === "open" && r.status === "open" && this.exclusionsFor(p, r, r.scenario).length === 0; })
      .map((r) => ({ requestId: r.id, scenario: anonymous(r.scenario), variants: r.variants.map(anonymous), ...(r.application ? { application: r.application } : {}), respondBy: r.respondBy!, eligibleScenarioIds: this.eligibleScenarioIds(p, r) }));
  }

  /** @internal */ event(type: z.infer<typeof Event>["type"], subject: z.infer<typeof Event>["subject"], data: Record<string, unknown> = {}) {
    const ev = Event.parse({ id: `evt_${String(++this.seq).padStart(6, "0")}`, type, occurredAt: this.o.now(), subject, data });
    this.events.push(ev);
    return ev;
  }

  /** What an event is about: a quote request, an application, or else the consent, letter or event itself. */
  private subjectOf(ev: z.infer<typeof Event>): string {
    return ev.subject.requestId ?? ev.subject.applicationId ?? String(ev.data.consentId ?? ev.data.letterId ?? ev.id);
  }
  /**
   * When a link or reply for an event stops working. A new request's: its deadline, since nothing can be done after it.
   * An application's: the consent's expiry. Anything else (a released contact, a withdrawal, a signed document) comes
   * after the deadline as often as not, so its link lasts at least a week from now: never dead on arrival.
   */
  private expiryOf(ev: z.infer<typeof Event>, providerId: string) {
    const r = ev.subject.requestId ? this.requests.get(ev.subject.requestId) : undefined;
    const share = ev.subject.applicationId ? this.shared.get(`${ev.subject.applicationId}|${providerId}`) : undefined;
    const week = addSeconds(this.o.now(), 7 * 86400);
    if (ev.type === "quote_request.created") return r?.respondBy ?? week;
    if (share) return share.expiresAt;
    return r?.respondBy && r.respondBy > week ? r.respondBy : week;
  }
  /** What a provider reached by email or text is told about an event: a subject and one line, never the request's data. */
  private describe(ev: z.infer<typeof Event>): { subject: string; why: string } {
    const due = ev.data.deletionDueBy ? ` and delete it by ${String(ev.data.deletionDueBy).slice(0, 10)}` : "";
    switch (ev.type) {
      case "quote_request.created": return { subject: "New quote request", why: "A shopper requested a quote." };
      case "contact.released": return { subject: "A shopper chose you and shared their contact details", why: "A shopper chose you and shared their contact details." };
      case "application.delivered": return { subject: "An application was shared with you", why: "A shopper shared an application with you." };
      case "consent.revoked": {
        const what = ev.data.kind === "credit" ? "their credit authorization" : ev.data.kind === "esign" ? "their consent to electronic records" : ev.data.kind === "contact" ? "consent to use their contact details" : ev.data.kind === "documents" ? "consent to use the documents they shared" : ev.subject.applicationId ? "consent to share their application" : "a consent";
        return { subject: "A shopper withdrew consent", why: `A shopper withdrew ${what}. Stop using it${due}.` };
      }
      case "documents.shared": return { subject: "Documents were shared with you", why: "A shopper shared documents with you." };
      case "document.updated": return { subject: "A shared document was updated", why: "A shopper replaced a document they shared with you." };
      case "documents.unshared": return { subject: "A shopper stopped sharing documents", why: "A shopper took documents out of what they share with you. Stop using them; the rest stay shared." };
      case "documents.signed": return { subject: "Documents were signed", why: "A shopper signed the documents you sent." };
      case "signature.declined": return { subject: "A shopper declined to sign", why: "A shopper declined to sign the documents you sent." };
      case "prequalification.requested": return { subject: "A shopper asked to be prequalified", why: "A shopper asked you for a prequalification." };
      case "letter.requested": return { subject: "A shopper asked for a prequalification letter", why: "A shopper asked you for a prequalification letter for an offer." };
      case "competing_offer.requested": return { subject: "A shopper asked you to beat a Loan Estimate", why: "A shopper asked you to beat a Loan Estimate from another lender." };
      case "competing_offer.expired": return { subject: "A request to beat a Loan Estimate expired", why: "A request to beat a Loan Estimate expired." };
      default: { const what = ev.type.split(".")[1]?.replace(/_/g, " ") ?? ev.type; return { subject: `Quote request ${what}`, why: `A quote request was ${what}.` }; }
    }
  }
  /** A text's body: what it's about, a signed link, and for a quote request, the code to reply with. */
  private textFor(p: Profile, ev: z.infer<typeof Event>, to: string[], subject: string, link: string) {
    if (ev.type !== "quote_request.created" || !p.responseChannels.includes("sms")) return `${subject}: ${link}`;
    const code = replyCode(this.o.replySecret, ev.subject.requestId!, p.institutionId);
    this.smsCodes.set(code, { requestId: ev.subject.requestId!, providerId: p.institutionId, numbers: new Set(to) });
    return `${subject}: ${link} Or reply ${code} with your rate, APR, and points.`;
  }

  private fallback(p: Profile, ev: z.infer<typeof Event>, why: string) {
    const id = this.subjectOf(ev), expires = this.expiryOf(ev, p.institutionId);
    const link = signedLink(this.o.replySecret, this.o.portalUrl, id, p.institutionId, expires);
    const { subject } = this.describe(ev);
    const reply = p.responseChannels.includes("email") && ev.type === "quote_request.created" ? this.issueReplyAddress(id, p.institutionId, expires) : undefined;
    const body = `${why}\nView and respond: ${link}${reply ? `\nOr reply to this email with your rate, APR, points, and lock period.` : ""}`;   // no request data in the message
    for (const to of p.delivery.fallback.email) this.o.notify("email", reply ? `${to}|reply-to:${reply}` : to, subject, body);
    if (p.delivery.fallback.sms.length) for (const to of p.delivery.fallback.sms) if (!this.textOptOuts.has(to)) this.o.notify("sms", to, subject, this.textFor(p, ev, p.delivery.fallback.sms, subject, link));
    this.deliveries.push({ providerId: p.institutionId, requestId: id, via: "fallback", status: "notified", at: this.o.now(), event: ev.type });
  }

  /**
   * Posts an event to one of a provider's webhooks, signed with its shared secret (Standard Webhooks) or, when the route
   * asks for RFC 9421 and the router has a delivery key, with that. Undefined when there's nothing to sign with.
   */
  private postWebhook(p: Profile, ev: z.infer<typeof Event>, url: string, signing?: string): { ok: boolean; status: number } | undefined {
    const rfc = signing === "rfc9421" ? this.o.deliveryKey : undefined, secret = this.o.webhookSecrets[p.institutionId];
    if (!rfc && !secret) return undefined;
    const body = JSON.stringify(this.forProvider(ev, p.institutionId)), created = Math.floor(Date.parse(this.o.now()) / 1000);
    const headers = rfc
      ? signRequest({ method: "POST", path: new URL(url).pathname + new URL(url).search, authority: new URL(url).host, headers: { "content-type": "application/json", "agent-id": rfc.agentId, "idempotency-key": ev.id }, body }, rfc.key, rfc.kid, created)
      : { "content-type": "application/json", ...signWebhook(secret!, ev.id, created, body) };
    const status = this.o.transport(url, headers, body);
    return { ok: status >= 200 && status < 300, status };
  }

  /** Schedules the next try after a failed webhook, while the backoff allows; false once it's used up. */
  private scheduleRetry(p: Profile, ev: z.infer<typeof Event>, attempt: number, via: { route?: string; channel?: number } = {}): boolean {
    const backoff = this.o.retryBackoffSeconds ?? [60, 300, 900];
    if (attempt >= backoff.length) return false;
    this.timers.push({ at: addSeconds(this.o.now(), backoff[attempt]), kind: "retry", requestId: this.subjectOf(ev), providerId: p.institutionId, attempt: attempt + 1, event: ev, ...via });
    return true;
  }

  private deliver(p: Profile, ev: z.infer<typeof Event>, attempt: number) {
    const requestId = this.subjectOf(ev), { why } = this.describe(ev);
    if (!p.delivery.webhook) return this.fallback(p, ev, why);
    // no shared secret to sign with: the webhook can't be used, so the provider is reached by its fallback
    const sent = this.postWebhook(p, ev, p.delivery.webhook.url);
    this.deliveries.push({ providerId: p.institutionId, requestId, via: "webhook", status: sent ? (sent.ok ? "delivered" : `failed ${sent.status}`) : "no shared secret", at: this.o.now() });
    if (!sent) return this.fallback(p, ev, why);
    if (sent.ok) return this.acknowledge(p, ev, "webhook");   // a 2xx to a new request is the provider's acknowledgment of it (see events.ts)
    if (!this.scheduleRetry(p, ev, attempt)) this.fallback(p, ev, `We couldn't reach your system. ${why}`);
  }

  /** The provider's route for an event: the first whose events include it and whose condition holds on the scenario. */
  private routeFor(p: Profile, ev: z.infer<typeof Event>): Route | undefined {
    const scenario = ev.subject.requestId ? this.requests.get(ev.subject.requestId)?.scenario : undefined;
    return p.routes?.find((r) => r.on.includes(ev.type as never)
      && (!r.when || evaluateRules([{ key: "route", when: r.when, effect: "ineligible" }], { scenario }).messages.some((m) => m.code === "eligibility.rule_ineligible")));
  }

  /**
   * Sends an event to a provider: by its matching route, channel by channel, or by its default delivery (webhook, then
   * fallback) for quote requests and released contacts. Status events go only to providers whose routes ask for them.
   */
  /** @internal */ dispatch(p: Profile, ev: z.infer<typeof Event>): void {
    const route = this.routeFor(p, ev);
    if (route) return this.sendRoute(p, ev, route, 0, 0);
    if (ev.type === "quote_request.created" || ev.type === "contact.released" || ev.type === "application.delivered" || ev.type === "consent.revoked"
      || ev.type === "documents.signed" || ev.type === "signature.declined" || ev.type === "documents.shared" || ev.type === "document.updated" || ev.type === "documents.unshared"
      || ev.type === "prequalification.requested" || ev.type === "letter.requested" || ev.type === "competing_offer.requested" || ev.type === "competing_offer.expired") this.deliver(p, ev, 0);
  }

  private sendRoute(p: Profile, ev: z.infer<typeof Event>, route: Route, channel: number, attempt: number): void {
    const requestId = this.subjectOf(ev), c = route.channels[channel];
    // every channel failed (only a webhook can): the provider is still reached, by its fallback
    if (!c) { if (channel > 0) this.fallback(p, ev, `We couldn't reach your system. ${this.describe(ev).why}`); return; }
    const log = (via: string, status: string) => this.deliveries.push({ providerId: p.institutionId, requestId, via, status, at: this.o.now(), route: route.key, event: ev.type });
    const r = ev.subject.requestId ? this.requests.get(ev.subject.requestId) : undefined;
    const expires = this.expiryOf(ev, p.institutionId);
    const link = signedLink(this.o.replySecret, this.o.portalUrl, requestId, p.institutionId, expires);
    const { subject } = this.describe(ev);
    if (c.kind === "webhook") {
      const sent = this.postWebhook(p, ev, c.url, c.signing);
      log("webhook", sent ? (sent.ok ? "delivered" : `failed ${sent.status}`) : "no shared secret");
      if (sent?.ok) return this.acknowledge(p, ev, "webhook");
      if (sent && this.scheduleRetry(p, ev, attempt, { route: route.key, channel })) return;
      return this.sendRoute(p, ev, route, channel + 1, 0);
    }
    if (c.kind === "email") {
      const s = r?.scenario;
      // Anonymous details only for quote requests, and only when the provider opted in; otherwise a link.
      const details = c.details === "anonymous_details" && ev.type.startsWith("quote_request.") && s
        ? `\n${[s.vertical, s.purpose, s.geo.state, s.amountCents != null ? dollars(s.amountCents) : undefined, s.termMonths ? `${s.termMonths} months` : undefined].filter(Boolean).join(", ")}` : "";
      const reply = p.responseChannels.includes("email") && ev.type === "quote_request.created" ? this.issueReplyAddress(requestId, p.institutionId, expires) : undefined;
      for (const to of c.to) this.o.notify("email", reply ? `${to}|reply-to:${reply}` : to, subject, `${subject}.${details}\nView and respond: ${link}`);
      log("email", "notified");
    } else if (c.kind === "sms") {
      const body = this.textFor(p, ev, c.to, subject, link);
      for (const to of c.to) if (!this.textOptOuts.has(to)) this.o.notify("sms", to, subject, body);
      log("sms", "notified");
    } else if (c.kind === "portal") log("portal", "listed");
    else if (c.kind === "pull") {
      this.queues.set(p.institutionId, [...(this.queues.get(p.institutionId) ?? []), ev]);
      log("pull", "queued");
    }
  }

  private acknowledge(p: Profile, ev: z.infer<typeof Event>, via: string) {
    if (ev.type !== "quote_request.created") return;
    const key = `${ev.subject.requestId}|${p.institutionId}`;
    if (!this.firstAck.has(key)) { this.firstAck.set(key, this.o.now()); this.event("response.acknowledged", { requestId: ev.subject.requestId, providerId: p.institutionId }, { via }); }
  }

  /** A provider that pulls takes its waiting events, after the last one it saw; taking a quote request acknowledges it. */
  pull(providerId: string, after?: string): { events: z.infer<typeof Event>[]; next?: string } {
    const q = this.queues.get(providerId) ?? [];
    const from = after ? q.findIndex((e) => e.id === after) + 1 : 0;
    const events = q.slice(from), p = this.profiles.get(providerId);
    if (p) for (const e of events) this.acknowledge(p, e, "pull");
    return { events, next: events.at(-1)?.id ?? after };
  }

  /** Tells providers that received a request about a change to it, where their routes ask for it. */
  private announce(type: "quote_request.withdrawn" | "quote_request.expired" | "quote_request.closed" | "quote_request.extended", requestId: string, data: Record<string, unknown> = {}) {
    for (const id of this.matched.get(requestId) ?? []) {
      const p = this.profiles.get(id);
      if (!p || !this.routeFor(p, { type, subject: { requestId } } as z.infer<typeof Event>)) continue;
      this.dispatch(p, this.event(type, { requestId, providerId: id }, data));
    }
  }

  /**
   * Loads a provider profile hosted on the provider's own domain: the manifest served there lists the keys, and the
   * profile is a published record signed with one of them, or with a key of the managed host the manifest names, when
   * it may sign profiles. It replaces a registry's copy, but never with an older version. The manifest's keys must be
   * the set pinned for the provider (`pinnedSigningSets`, or the first that verified), or a change the pinned keys signed.
   */
  loadHostedProfile(manifest: z.infer<typeof Manifest>, published: PublishedRecordT): string[] {
    const inst = manifest.publisher.institutionId;
    if (!inst) return ["the manifest doesn't name its institution"];
    if (published.kind !== "provider-profile") return ["not a provider profile"];
    if (published.publisherId !== inst || published.record.institutionId !== inst) return [`the profile isn't ${inst}'s`];
    if (!manifest.recordKeys?.length && !manifest.host) return ["the manifest lists no record keys"];
    // Section 11a, "Verifiers pin too": a manifest just fetched isn't believed on its own word about its keys. Its signing
    // set is the one pinned for this institution, or a change the pinned keys signed for (keyTransition); with none
    // pinned, the first that verifies is pinned below. A held change leaves the copy already in use, and the pin, as they were.
    const fresh: SigningSet = { recordKeys: manifest.recordKeys, host: manifest.host, deliveryKeys: manifest.deliveryKeys, keyAlerts: manifest.keyAlerts };
    const pinned = this.pinnedSets.get(inst) ?? (Object.hasOwn(this.o.pinnedSigningSets ?? {}, inst) ? this.o.pinnedSigningSets![inst] : undefined);
    if (pinned) {
      const t = keyTransition(inst, pinned, { ...fresh, keyChange: manifest.keyChange }, this.o.now());
      if (t.action === "hold") return t.reasons.map((r) => `the manifest's keys aren't the ones pinned for ${inst}: ${r}`);
    }
    const bad = verifyPublished(published, keysFromManifest(manifest.recordKeys ?? []), hostFromManifest(manifest.host), this.o.now());
    if (bad.length) return bad;
    const parsed = ProviderProfile.safeParse(published.record);
    if (!parsed.success) return zodIssues(parsed.error);
    // A self-hosted profile names where events go: only HTTPS on the provider's own domain or its managed host's, never an
    // arbitrary or internal address the router would then POST to and take a 2xx from as an acknowledgment.
    const domains = [this.institutions.get(inst)?.domain, manifest.host?.domain].filter(Boolean) as string[];
    const hooks = [parsed.data.delivery.webhook?.url, ...(parsed.data.routes ?? []).flatMap((r) => r.channels.flatMap((c) => (c.kind === "webhook" ? [c.url] : [])))].filter(Boolean) as string[];
    for (const u of hooks) {
      let url: URL;
      try { url = new URL(u); } catch { return [`${u} isn't a URL`]; }
      if (url.protocol !== "https:" || !domains.some((d) => url.hostname === d || url.hostname.endsWith(`.${d}`)))
        return [`the profile sends events to ${url.host}, which isn't ${inst}'s domain${domains.length ? ` (${domains.join(" or ")})` : " (none on file)"} over HTTPS`];
    }
    const known = this.profiles.get(inst);
    if (known && parsed.data.version < known.version) return [`version ${parsed.data.version} is older than the ${known.version} already held`];
    this.profiles.set(inst, parsed.data);
    this.pinnedSets.set(inst, fresh);   // unchanged, adopted, or pinned on first use
    return [];
  }

  /**
   * Fetches a provider's manifest from its domain (or the subdomain its institution record names as its manifest
   * host), and from it the signed profile it hosts, and uses that profile in place of the registry's copy. The profile
   * must be hosted on the same domain or a subdomain of it. On any failure the registry's copy stays in use and the
   * problems are returned.
   */
  refreshProvider(institutionId: string): string[] {
    const inst = this.institutions.get(institutionId);
    if (!inst?.domain) return [`${institutionId} has no domain`];
    if (!this.o.fetch) return ["no fetch configured"];
    const get = (url: string) => { const r = this.o.fetch!(url); if (r.status < 200 || r.status >= 300) throw new Error(`${url}: HTTP ${r.status}`); return r; };
    try {
      const at = inst.manifestHost ?? inst.domain;
      const m = get(`https://${at}/.well-known/personal-finance.json`);
      const manifest = ManifestSchema.parse(JSON.parse(m.body));
      if (manifest.publisher.institutionId !== institutionId) return [`the manifest at ${at} is for ${manifest.publisher.institutionId ?? "no institution"}`];
      if (!manifest.profile) return [`the manifest at ${at} doesn't point to a profile`];
      const host = new URL(manifest.profile).hostname;
      if (host !== inst.domain && !host.endsWith(`.${inst.domain}`)) return [`the profile is hosted on ${host}, not ${inst.domain}`];
      const prof = get(manifest.profile);
      const issues = this.loadHostedProfile(manifest, PublishedRecord.parse(JSON.parse(prof.body)));
      if (!issues.length) this.hostedAt.set(institutionId, Date.parse(this.o.now()) - ((this.o.profileTtlSeconds ?? 3600) - (prof.maxAgeSeconds ?? m.maxAgeSeconds ?? this.o.profileTtlSeconds ?? 3600)) * 1000);
      return issues;
    } catch (e) { return [e instanceof Error ? e.message : String(e)]; }
  }

  /** Refreshes the hosted profiles (of `only`, or of every institution) with a domain whose copy is older than the time-to-live. */
  private refreshHostedProfiles(only?: Set<string>) {
    if (!this.o.fetch) return;
    const ttl = (this.o.profileTtlSeconds ?? 3600) * 1000, now = Date.parse(this.o.now());
    for (const [id, inst] of this.institutions) if (inst.domain && (!only || only.has(id)) && now - (this.hostedAt.get(id) ?? -Infinity) >= ttl) {
      const issues = this.refreshProvider(id);
      if (issues.length) this.hostedAt.set(id, now - ttl + 300000);   // try again in five minutes; the registry's copy stays in use
    }
  }

  /**
   * Shares an application with a provider under the shopper's signed data-sharing consent, which must name the provider
   * and the application. The provider is notified with a link; the application itself is fetched through the API by
   * that provider (getApplication), never sent in a webhook, email, or text.
   */
  shareApplication(input: z.input<typeof Application>, providerId: string, consent: z.infer<typeof SignedMandate> | z.infer<typeof SignedMandate>[]): string[] {
    const app = Application.parse(input), p = this.profiles.get(providerId);
    if (!p) return [`${providerId} has no profile`];
    const signed = this.verifyConsents(Array.isArray(consent) ? consent : [consent], app.householdRef);
    if (typeof signed === "string") return [signed];
    const problems: string[] = [];
    for (const c of signed) if (c.type === "data_sharing_consent" && (c.providerId !== providerId || c.applicationId !== app.id)) problems.push(`${c.personId}'s consent names a different provider or application`);
    for (const c of signed) if (c.type === "data_sharing_consent" && (c.ssn || c.transactions) && !c.humanPresent) problems.push(`sharing ${c.personId}'s ${c.ssn ? "SSN" : "raw transactions"} needs them present`);
    const applicants = app.applicants ?? [];
    for (const a of applicants) {
      const c = signed.find((x) => x.personId === a.personId);
      if (!c) { problems.push(`${a.personId} hasn't consented: each applicant consents to sharing their own data`); continue; }
      const others = applicants.filter((x) => x.personId !== a.personId).map((x) => x.personId);
      const joint = c.type === "data_sharing_consent" ? c.jointWith ?? [] : [];
      if (others.some((o) => !joint.includes(o))) problems.push(`${a.personId}'s consent doesn't state their intent to apply jointly with ${others.filter((o) => !joint.includes(o)).join(", ")}`);
    }
    const stray = signed.filter((c) => applicants.length && !applicants.some((a) => a.personId === c.personId));
    if (stray.length) problems.push(`${stray.map((c) => c.personId).join(", ")} isn't an applicant`);
    if (problems.length) return problems;
    this.shared.set(`${app.id}|${providerId}`, { application: app, expiresAt: signed.map((c) => c.expiresAt).sort()[0], consentIds: signed.map((c) => c.id) });
    this.dispatch(p, this.event("application.delivered", { applicationId: app.id, providerId }, { fetch: `${this.o.portalUrl}/applications/${encodeURIComponent(app.id)}` }));
    this.audit(providerId, "application_shared", { applicationId: app.id, actor: { role: "shopper" }, refs: { consents: signed.length, expiresAt: this.shared.get(`${app.id}|${providerId}`)!.expiresAt } });
    return [];
  }

  /**
   * Verifies data-sharing consents for one household: each signed by its own person (with a bound key, the key's
   * person), not expired or withdrawn, at most one per person. Returns the claims or the first problem.
   */
  /** @internal */ verifyConsents(consents: z.infer<typeof SignedMandate>[], householdRef: string, levels?: Map<string, string | undefined>): Extract<MandateClaimsT, { type: "data_sharing_consent" }>[] | string {
    if (!this.liveKeyring()) return "no person keys to verify consent";
    if (!consents.length) return "no consent";
    const out: Extract<MandateClaimsT, { type: "data_sharing_consent" }>[] = [];
    for (const m of consents) {
      const v = this.check(m);
      if (!v.ok) return v.message.content;
      const c = v.claims, problems = mandateBasics(c, ["data_sharing_consent"], householdRef, this.o.now()).map((x) => x.content);
      if (problems.length) return problems[0];
      if (c.type !== "data_sharing_consent") return "not a data-sharing consent";
      if (this.revokedMandates.has(c.id)) return "that consent was withdrawn";
      if (out.some((x) => x.personId === c.personId)) return `two consents from ${c.personId}`;
      const taken = this.claimConsent(c); if (taken) return taken;
      levels?.set(c.personId, v.assurance === "host_attested" ? v.attestation?.verifiedBy : undefined);   // 0.109.0: for requires.identity
      out.push(c);
    }
    return out;
  }

  /** The application, for the provider it was shared with, while the consent lasts and hasn't been withdrawn. */
  getApplication(providerId: string, applicationId: string): z.infer<typeof Application> | undefined {
    const s = this.shared.get(`${applicationId}|${providerId}`);
    return s && !s.revokedAt && s.expiresAt > this.o.now() ? s.application : undefined;
  }

  /**
   * The shopper withdraws a consent with a signed revocation naming it. Every application shared under it stops being
   * readable at once, and each provider is told (consent.revoked) by its route or default delivery, with when it must
   * delete the data. A withdrawn consent can't be used again.
   */
  // deletionDays: 45 is the protocol's default, not a legal deadline (no one law sets it for this data); pass what applies
  revokeConsent(revocation: z.infer<typeof SignedMandate>, subject: string, deletionDays = 45): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify the revocation"];
    const v = this.check(revocation);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["revocation"], subject, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "revocation") return problems;
    const signer = this.consentBy.get(c.revokesMandateId);
    if (signer && signer !== c.personId) return ["only the person who gave a consent can withdraw it"];
    const credit = this.creditAuths.get(c.revokesMandateId);
    if (credit && !this.revokedMandates.has(credit.id)) {
      // credit authorization withdrawn: no further pull under it, and the provider is told
      this.revokedMandates.add(credit.id);
      const p = this.profiles.get(credit.providerId);
      const ev = this.event("consent.revoked", { providerId: credit.providerId }, { consentId: credit.id, kind: "credit", personId: c.personId, revokedAt: this.o.now() });
      if (p) this.dispatch(p, ev);
      this.audit(credit.providerId, "consent_revoked", { ...(credit.applicationId ? { applicationId: credit.applicationId } : {}), actor: { role: "shopper" }, refs: { consentId: credit.id, kind: "credit" } });
      return [];
    }
    const esign = this.esignConsents.get(c.revokesMandateId);
    if (esign) {
      // E-SIGN consent withdrawn: nothing more is signed or delivered electronically under it, and the provider is told
      this.esignConsents.delete(c.revokesMandateId); this.revokedMandates.add(c.revokesMandateId);
      const p = this.profiles.get(esign.providerId);
      const ev = this.event("consent.revoked", { providerId: esign.providerId }, { consentId: c.revokesMandateId, kind: "esign", personId: c.personId, revokedAt: this.o.now() });
      if (p) this.dispatch(p, ev);
      this.audit(esign.providerId, "consent_revoked", { actor: { role: "shopper" }, refs: { consentId: c.revokesMandateId, kind: "esign" } });
      return [];
    }
    const hits = [...this.shared.entries()].filter(([k, s]) => s.consentIds.includes(c.revokesMandateId) && !s.revokedAt
      && (!c.applicationId || k.startsWith(`${c.applicationId}|`)) && (!c.providerId || k.endsWith(`|${c.providerId}`)));
    const partHits = [...this.participantGrants.values()].filter((g) => g.mandateIds.includes(c.revokesMandateId) && !g.revokedAt);
    const docHits = [...this.documentGrants.values()].filter((g) => g.consentIds.includes(c.revokesMandateId) && !g.revokedAt && (!c.providerId || g.providerId === c.providerId));
    const released = this.revokedMandates.has(c.revokesMandateId) ? [] : this.contactReleases.get(c.revokesMandateId) ?? [];
    if (!hits.length && !docHits.length && !partHits.length && !released.length) {
      // Nothing shared under it yet: withdrawn all the same, so it's refused wherever it's presented from now on. A consent
      // the router has never seen can't be told apart from someone else's, so that one is still an error.
      if (!this.consentBy.has(c.revokesMandateId)) return ["no consent with that id has been given here"];
      this.revokedMandates.add(c.revokesMandateId);
      return [];
    }
    // contact details already released under it: the provider is told to stop using them and delete them
    for (const { requestId, providerId } of released) {
      this.contacts.delete(`${requestId}|${providerId}`);   // the router's own copy goes now
      const p = this.profiles.get(providerId), dueBy = addSeconds(this.o.now(), deletionDays * 86400);
      const ev = this.event("consent.revoked", { requestId, providerId }, { consentId: c.revokesMandateId, kind: "contact", revokedAt: this.o.now(), deletionDueBy: dueBy });
      if (p) this.dispatch(p, ev);
      this.audit(providerId, "consent_revoked", { actor: { role: "shopper" }, refs: { consentId: c.revokesMandateId, kind: "contact", deletionDueBy: dueBy } });
    }
    for (const g of partHits) g.revokedAt = this.o.now();
    this.revokedMandates.add(c.revokesMandateId);
    const now = this.o.now(), dueBy = addSeconds(now, deletionDays * 86400);
    // documents: access ends now; each provider is told once, with the documents it must delete
    for (const g of docHits) g.revokedAt = now;
    for (const providerId of new Set(docHits.map((g) => g.providerId).filter((x) => !x.startsWith("participant:")))) {
      const p = this.profiles.get(providerId);
      const ev = this.event("consent.revoked", { providerId }, { consentId: c.revokesMandateId, kind: "documents", documentIds: docHits.filter((g) => g.providerId === providerId).map((g) => g.documentId), revokedAt: now, deletionDueBy: dueBy });
      if (p) this.dispatch(p, ev);
      this.audit(providerId, "consent_revoked", { actor: { role: "shopper" }, refs: { consentId: c.revokesMandateId, kind: "documents", deletionDueBy: dueBy } });
    }
    for (const [k, s] of hits) {
      s.revokedAt = now;
      const providerId = k.split("|")[1], p = this.profiles.get(providerId);
      const ev = this.event("consent.revoked", { applicationId: s.application.id, providerId }, { consentId: c.revokesMandateId, revokedAt: now, deletionDueBy: dueBy });
      if (p) this.dispatch(p, ev);
      this.audit(providerId, "consent_revoked", { applicationId: s.application.id, actor: { role: "shopper" }, refs: { consentId: c.revokesMandateId, kind: "application", deletionDueBy: dueBy } });
    }
    return [];
  }

  /**
   * A text reply: tied to its request by the code the text carried, and accepted only from a number the text went to.
   * It's kept as an unconfirmed reply with what it seems to say; like an email reply, it reaches the shopper only once
   * the provider confirms it in the portal.
   */
  receiveSms(from: string, text: string, media: string[] = []): string[] {
    // STOP and START apply to every text from this router to that number, providers' and borrowers' alike
    if (TEXT_STOP.test(text)) { this.textOptOuts.add(from); this.o.notify("sms", from, "Unsubscribed", "You won't get more texts from us. Reply START to get them again."); return []; }
    if (TEXT_START.test(text) && this.textOptOuts.has(from)) { this.textOptOuts.delete(from); this.o.notify("sms", from, "Subscribed", "You'll get texts from us again. Reply STOP to stop."); return []; }
    const code = text.toUpperCase().match(/\b[A-HJ-NP-Z2-9]{6}\b/g)?.find((c) => this.smsCodes.has(c));
    if (!code) {
      // a borrower texting a quote (or a screenshot of one) to forward it: tied to their latest open request
      const mine = [...this.notifications.values()].flatMap((n) => n.recipients.filter((x) => x.channels.some((c) => c.kind === "sms" && c.to === from) || x.forwardFrom.includes(from))
        .map((x) => ({ requestId: n.requestId, personId: x.personId, r: this.requests.get(n.requestId)! }))).filter((x) => x.r && x.r.status !== "withdrawn" && x.r.status !== "expired")
        .sort((a, b) => b.r.createdAt.localeCompare(a.r.createdAt));
      if (mine.length) return this.receiveForward({ via: "sms", from, text, attachments: media, requestId: mine[0].requestId, personId: mine[0].personId });
      return ["no reply code for a request"];
    }
    const b = this.smsCodes.get(code)!;
    if (!b.numbers.has(from)) return ["the reply didn't come from a number the request was sent to"];
    const r = this.requests.get(b.requestId);
    if (!r || r.status === "expired" || r.status === "withdrawn") return [`the request is ${r?.status ?? "unknown"}`];
    this.replies.push({ id: `reply_${String(++this.seq).padStart(6, "0")}`, via: "sms", requestId: b.requestId, providerId: b.providerId, from, text, extracted: parseEmailReply(text), receivedAt: this.o.now() });
    const p = this.profiles.get(b.providerId);
    if (p) this.acknowledge(p, { type: "quote_request.created", subject: { requestId: b.requestId } } as z.infer<typeof Event>, "sms");
    return [];
  }

  /**
   * A provider's reply to a request email, at the reply address it carried. The address binds it to one request and
   * one provider until it expires; the reply is accepted only from one of that provider's own addresses (its fallback
   * or a route's), and kept with what it seems to state. It counts as acknowledging the request.
   */
  receiveEmailReply(input: { to: string; from: string; text: string }): string[] {
    const bound = verifyReplyAddress(this.o.replySecret, input.to, this.o.now(), this.replyAddresses.values());
    if (!bound) return ["not a reply address this router issued, or it has expired"];
    const p = this.profiles.get(bound.providerId), r = this.requests.get(bound.requestId);
    if (!r || r.status === "expired" || r.status === "withdrawn") return [`the request is ${r?.status ?? "unknown"}`];
    const sender = input.from.trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, "$1");
    const theirs = [...(p?.delivery.fallback.email ?? []), ...(p?.routes ?? []).flatMap((x) => x.channels.flatMap((c) => (c.kind === "email" ? c.to : [])))].map((x) => x.toLowerCase());
    if (!theirs.includes(sender)) return [`${sender} isn't one of ${bound.providerId}'s addresses`];
    this.replies.push({ id: `reply_${String(++this.seq).padStart(6, "0")}`, via: "email", requestId: bound.requestId, providerId: bound.providerId, from: sender, text: input.text, extracted: parseEmailReply(input.text), receivedAt: this.o.now() });
    if (p) this.acknowledge(p, { type: "quote_request.created", subject: { requestId: bound.requestId } } as z.infer<typeof Event>, "email");
    return [];
  }

  /**
   * Turns a reply into the draft the provider confirms: the response its portal built from what the reply states,
   * `entry: "extracted"`, still a draft, for that reply's request and provider. Shown to the shopper only after confirm().
   */
  draftFromReply(replyId: string, draft: z.input<typeof QuoteResponse>): string[] {
    const reply = this.replies.find((x) => x.id === replyId);
    if (!reply) return ["unknown reply"];
    if (reply.responseId) return [`that reply is already draft ${reply.responseId}`];
    if (draft.requestId !== reply.requestId || draft.providerId !== reply.providerId) return ["the draft is for a different request or provider from the reply"];
    if (draft.status !== "draft" || draft.entry !== "extracted") return ["a draft from a reply is status draft, entry extracted, until the provider confirms it"];
    const issues = this.receive(draft);
    if (!issues.length) reply.responseId = draft.id;
    return issues;
  }

  /** The contact details released to a provider for a request, while the consent behind them stands; undefined otherwise. */
  releasedContact(requestId: string, providerId: string): z.infer<typeof ContactRelease> | undefined {
    return this.contacts.get(`${requestId}|${providerId}`);
  }
  private contacts = new Map<string, z.infer<typeof ContactRelease>>();
  /** An event as sent to one provider: a contact release carries the details to that provider only, never in the router's own log. */
  private forProvider(ev: z.infer<typeof Event>, providerId: string) {
    if (ev.type !== "contact.released" || ev.subject.providerId !== providerId) return ev;
    const contact = this.contacts.get(`${ev.subject.requestId}|${providerId}`);
    return contact ? { ...ev, data: { ...ev.data, contact } } : ev;
  }

  /** Tells a request's borrowers (or one of them) about an event, on each of their channels. */
  /** @internal */ tellShopper(type: ShopperEvent, requestId: string, extra: { lender?: string; minutesLeft?: number; step?: string; onlyPersonId?: string; onlyPersonIds?: string[] } = {}) {
    const n = this.notifications.get(requestId), r = this.requests.get(requestId);
    if (!n || !r || !n.on.includes(type)) return;
    const now = this.o.now(), summary = { ...this.shopperSummary(requestId), lender: extra.lender, minutesLeft: extra.minutesLeft, step: extra.step };
    const linkExpires = addSeconds(r.respondBy ?? r.createdAt, 30 * 86400);
    for (const who of n.recipients) {
      if (extra.onlyPersonId && who.personId !== extra.onlyPersonId) continue;
      if (extra.onlyPersonIds && !extra.onlyPersonIds.includes(who.personId)) continue;
      const link = shopperLink(this.o.replySecret, this.o.portalUrl, requestId, who.personId, linkExpires);
      const { subject, body } = shopperMessage(type, summary, n.summaries, link);
      const log = (kind: string, to: string) => this.shopperSent.push({ requestId, personId: who.personId, kind, to, type, at: this.o.now(), body });
      for (const c of who.channels) {
        if (c.kind === "email") { this.o.notify("email", c.to, subject, body); log("email", c.to); continue; }
        if (c.kind === "webhook") {
          const id = `shp_${String(++this.seq).padStart(6, "0")}`;
          const payload = JSON.stringify({ id, type, occurredAt: now, requestId, personId: who.personId, summary: { quotes: summary.quotes, lowest: summary.lowest ?? null }, link });
          this.sendShopperWebhook(c.url, payload, id, 0, requestId);
          log("webhook", c.url);
          continue;
        }
        if (this.textOptOuts.has(c.to)) continue;
        const urgent = type === "wire_instructions.changed" || type === "response.needs_info" || type === "signature.requested" || type === "quote_request.deadline_near" || type === "quote_request.expired";
        const last = this.lastText.get(`${requestId}|${c.to}`);
        const throttledUntil = !urgent && last && n.textEveryMinutes ? addSeconds(last, n.textEveryMinutes * 60) : undefined;
        const quiet = quietUntil(now, n.quietHours);
        const at = [throttledUntil && throttledUntil > now ? throttledUntil : undefined, quiet ?? undefined].filter(Boolean).sort().at(-1);
        if (at) {
          // one held text per number: the newest replaces it, and its link shows everything
          this.timers = this.timers.filter((t) => !(t.kind === "shopper_text" && t.requestId === requestId && t.text?.to === c.to));
          this.timers.push({ at, kind: "shopper_text", requestId, providerId: who.personId, text: { to: c.to, subject, body, type } });
          continue;
        }
        this.o.notify("sms", c.to, subject, body); this.lastText.set(`${requestId}|${c.to}`, now); log("sms", c.to);
      }
    }
  }

  // ---------------------------------------------------------------- what the method modules share: applications, records, accessors

  /** The provider an application was shared with, if it was (and still is). */
  /** @internal */ sharedWith(applicationId: string, providerId: string) {
    const s = this.shared.get(`${applicationId}|${providerId}`);
    return s && !s.revokedAt ? s : undefined;
  }

  /**
   * 0.89.0: whether E-SIGN consents cover delivering an application's records electronically from a provider: each one
   * on file (not withdrawn), given to that provider by the application's household, unexpired, and covering this
   * application or everything with the provider (one for a single signature request doesn't). On an application that
   * names its applicants, every one of them has such a consent among them, and each is an applicant's: a household
   * member who isn't applying can't consent for those who are. The problem, or undefined.
   */
  /** @internal */ esignCovers(ids: string[], providerId: string, applicationId: string, kinds: string[]): string | undefined {
    const app = this.sharedWith(applicationId, providerId)?.application, household = app?.householdRef, now = Date.parse(this.o.now());
    const ok = ids.length > 0 && ids.every((id) => {
      const e = this.esignConsents.get(id);
      return !!e && e.providerId === providerId && e.subject === household && Date.parse(e.expiresAt) > now
        && (e.scope.kind === "provider" || (e.scope.kind === "application" && e.scope.applicationId === applicationId))
        && (!e.records || e.records.some((r) => kinds.includes(r)));   // and the kind of record, when it names kinds
    });
    if (!ok) return "electronic delivery goes only under E-SIGN consents the application's borrowers gave this provider, for this application or everything with it, and records of this kind, still in force";
    const applicants = (app?.applicants ?? []).map((a) => a.personId), people = ids.map((id) => this.esignConsents.get(id)!.personId);
    const stray = applicants.length ? [...new Set(people.filter((p) => !applicants.includes(p)))] : [];
    if (stray.length) return `${stray.join(", ")} isn't an applicant on ${applicationId}: only the borrowers' own E-SIGN consents cover delivering its records electronically`;
    const missing = applicants.filter((p) => !people.includes(p));
    return missing.length ? `${missing.join(", ")} hasn't given an E-SIGN consent covering this: electronic delivery needs each borrower's` : undefined;
  }

  /** Adds a milestone to every transaction using an application, and tells the borrowers. */
  /** @internal */ milestoneFor(applicationId: string, kind: (typeof MILESTONES)[number], by: "shopper" | "provider" | "participant") {
    for (const t of this.transactions.values()) if (t.applicationId === applicationId) {
      this.addMilestone(t.id, kind, by);
      if (t.requestId) this.tellShopper("application.status_changed", t.requestId, { step: kind.replace(/_/g, " "), onlyPersonIds: t.buyers.map((b) => b.personId) });
    }
  }

  /** Everything the borrowers can see about where their application is. */
  /**
   * A record id already held by another provider, or used for another application, can't be taken over by writing a
   * record with the same id: the second writer would replace the first's record. Undefined when the id is free or the
   * caller's own record for the same application.
   */
  /** @internal */ takenBy(map: Map<string, { providerId: string; applicationId?: string }>, id: string, providerId: string, applicationId?: string): string | undefined {
    const cur = map.get(id);
    if (!cur) return undefined;
    if (cur.providerId !== providerId) return `${id} is another provider's record`;
    if (cur.applicationId !== applicationId) return `${id} is already used for ${cur.applicationId ?? "a record with no application"}`;
    return undefined;
  }

  /**
   * Who an application is between: its household and the providers it's shared with now. A withdrawn consent ends a
   * provider's share; an expired one doesn't, so the parties can still read what they recorded.
   */
  applicationParties(applicationId: string): { householdRef?: string; providers: string[] } {
    const entries = [...this.shared.entries()].filter(([, x]) => x.application.id === applicationId);
    return { householdRef: entries[0]?.[1].application.householdRef, providers: entries.filter(([, x]) => !x.revokedAt).map(([k]) => k.slice(k.indexOf("|") + 1)) };
  }

  /** An institution the router knows, by id. */
  institution(id: string) { return this.institutions.get(id); }
  /** The products the router screens requests against: its financing and deposit products. */
  catalog(): { financing: readonly FinancingProductT[]; deposit: readonly DepositProductT[] } { return { financing: this.products, deposit: this.depositProducts }; }
  /** The keys (and any managed host's grant) a provider's letters are checked against. */
  letterKeys(providerId: string) { return this.o.providerKeys?.[providerId]; }

  /** The sequence number of a provider's latest audit entry, without recording a read (undefined before any entry). */
  trailHead(providerId: string): number | undefined { return this.trails.get(providerId)?.at(-1)?.seq; }

  // ---------------------------------------------------------------- what the method modules share: keys, mandates, alerts, documents, the audit trail

  /** The keys mandates are checked against: those configured, plus every binding valid now. Undefined if there are none. */
  /** @internal */ liveKeyring(): Record<string, KeyObject | PersonKey | HostKey> | undefined {
    const now = this.o.now();
    // a host key outside its validity window (retired, or reported compromised) attests nothing
    // 0.90.0: a key's required flag is kept, so the attestation must carry its algorithm
    // 0.91.0: what each host requires is gathered from its own keys, before the merge by kid below, so a kid another host
    // or a binding also claims can't drop the host's required ML-DSA key and its requirement with it
    const hosts = Object.entries(this.o.attestingHosts ?? {}).flatMap(([host, keys]) => {
      const live = Object.entries(keys).filter(([kid, k]) => !windowIssue(k, kid, now));
      const hostRequires = [...new Set(live.flatMap(([, k]) => !(k instanceof KeyObject) && (k as { required?: boolean }).required && !(k.key instanceof KeyObject) ? [k.key.alg] : []))];
      return live.map(([kid, k]) => { const key = k instanceof KeyObject ? k : k.key; const required = !(k instanceof KeyObject) && !!(k as { required?: boolean }).required; return [kid, { key, host, kind: "host" as const, ...(required ? { required } : {}), ...(hostRequires.length ? { hostRequires } : {}) }]; });
    });   // ES256 signs a consent; ML-DSA cosigns it
    // a superseded binding stays superseded: revoking the binding that replaced it doesn't bring the old key back
    const t = Date.parse(now);
    const live = [...this.keyBindings.values()].filter((b) => !(b.revokedAt && Date.parse(b.revokedAt) <= t) && !(b.validUntil && Date.parse(b.validUntil) <= t) && !this.didChecks.get(b.id)?.suspended
      && ![...this.keyBindings.values()].some((x) => x.supersedes === b.id));
    if (!this.o.personKeys && !live.length && !hosts.length) return undefined;
    // one key per id: a kid that two sources claim names neither, rather than whichever was merged last
    const entries: [string, KeyObject | PersonKey | HostKey][] = [...Object.entries(this.o.personKeys ?? {}), ...live.map(personKeyFromBinding), ...hosts] as never;
    const seen = new Map<string, number>();
    for (const [kid] of entries) seen.set(kid, (seen.get(kid) ?? 0) + 1);
    return Object.fromEntries(entries.filter(([kid]) => seen.get(kid) === 1));
  }

  /**
   * A provider's finalized-DID rule (0.74.0) for a verified mandate: a person identified by a DID whose last change is
   * still inside did:plc's 72-hour window can't consent for it yet. 0.89.0: one method, so a native signature carried in
   * signing evidence is held to it too, as one sent directly is. The failure, or undefined.
   */
  /** @internal */ didNotFinal(m: z.infer<typeof SignedMandate>, v: Extract<ReturnType<typeof verifyMandate>, { ok: true }>, providerId: string | undefined, keys: string[]) {
    // a provider may require a finalized DID (0.74.0), at every assurance level (0.74.1): a person identified by a DID whose
    // last change is still inside did:plc's 72-hour window can't consent for it yet, by their own key or a host's attestation
    const minFor = (k: string) => providerId ? this.profiles.get(providerId)?.minimumAssurance?.[k] : undefined;
    const wantsFinal = keys.find((k) => { const min = minFor(k); return typeof min === "object" && min.finalizedDid; });
    if (wantsFinal && isDid(v.claims.personId)) {
      let pending: boolean;
      if (v.assurance === "person_key") {
        // the binding behind the very key that signed, as the live keyring has it: not a superseded, expired or suspended one
        const kid = "credentialId" in m ? m.credentialId : (() => { try { return JSON.parse(Buffer.from(m.token.split(".")[0], "base64url").toString()).kid as string; } catch { return undefined; } })();
        const entry = kid ? (this.liveKeyring() ?? {})[kid] : undefined;
        const bindingId = entry && "bindingId" in entry ? entry.bindingId : undefined;
        pending = !bindingId || this.didChecks.get(bindingId)?.provisional !== false;
      } else {
        const did = this.o.didDocuments?.(v.claims.personId);
        // as in recheckDids: only a resolution made after the window closed shows the change stood (0.76.0)
        pending = !did || did.tombstoned || withinRecoveryWindow(did, did.resolvedAt) || withinRecoveryWindow(did, this.o.now());
      }
      if (pending) return { ok: false as const, message: msg("mandate.scope_mismatch", { content: `${providerId} requires a DID that changed more than 72 hours ago for ${wantsFinal.replace(/_/g, " ")}; this person's DID changed more recently, or hasn't been checked.` }) };
    }
    return undefined;
  }

  /**
   * Verifies a consent (a person-key signature, a passkey, or a host's attestation). A host-attested one must also meet
   * the provider's minimum assurance for that kind of consent; it's logged for the person to see, and the person is told
   * on every channel, so consents recorded by a breached host can't go unnoticed.
   */
  /** Verifies a mandate; `forProvider` names the provider it's for when its claims don't (a lock change, a signature). */
  /** @internal */ check(m: z.infer<typeof SignedMandate>, forProvider?: string): ReturnType<typeof verifyMandate> {
    const v = verifyMandate(m, this.liveKeyring() ?? {}, this.o.now());
    if (!v.ok) return v;
    const providerId = (v.claims as { providerId?: string }).providerId ?? forProvider;
    const c = v.claims as { type: string; ssn?: boolean; transactions?: unknown; pull?: string };
    const keys = [c.type, ...(c.ssn ? ["ssn"] : []), ...(c.transactions ? ["transactions"] : []), ...(c.type === "credit_authorization" && c.pull === "hard" ? ["hard_pull"] : [])];
    { const nf = this.didNotFinal(m, v, providerId, keys); if (nf) return nf; }
    if (v.assurance !== "host_attested") return v;
    const levels = ["email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"];
    // the protocol's own rule: an SSN, raw transactions or a hard pull under a host's attestation needs a step-up that's
    // fresh when the router first receives the consent, whatever the provider's profile says
    const sensitive = c.ssn || !!c.transactions || (c.type === "credit_authorization" && c.pull === "hard");
    // 0.89.0: whether this very consent was received before is judged by its whole content: the id is the host's choice,
    // so another consent sent under an id already seen must not skip the freshness checks, or the person's alert
    const seenKey = canonicalHash({ claims: v.claims, attestation: v.attestation, providerId: providerId ?? null }), seen = this.consentsSeen.has(seenKey);
    if (sensitive && !seen) {
      const age = v.attestation!.stepUp ? (Date.parse(this.o.now()) - Date.parse(v.attestation!.stepUp.at)) / 60000 : Infinity;
      if (!(age >= -5 && age <= STEP_UP_WINDOW_MINUTES + 5)) return { ok: false, message: msg("mandate.scope_mismatch", { content: `Sharing an SSN or raw transactions, or a hard credit pull, needs a step-up within ${STEP_UP_WINDOW_MINUTES} minutes of the consent reaching the router; this one is from ${v.attestation!.stepUp?.at ?? "nowhere"}.` }) };
    }
    for (const k of keys) {
      const min = providerId ? this.profiles.get(providerId)?.minimumAssurance?.[k] : undefined;
      if (!min || min === "host_attested") continue;
      const what = k.replace(/_/g, " ");
      if (min === "person_key" || min.assurance === "person_key") return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires the person's own key (a passkey or wallet) for ${what}.` }) };
      if (min.verifiedAtLeast && levels.indexOf(v.attestation!.verifiedBy) < levels.indexOf(min.verifiedAtLeast)) return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires the person verified at least by ${min.verifiedAtLeast.replace(/_/g, " ")} for ${what}.` }) };
      // a step-up is fresh: within STEP_UP_WINDOW_MINUTES before the attested action, not any step-up at all
      const gap = v.attestation!.stepUp ? (Date.parse(v.attestation!.at) - Date.parse(v.attestation!.stepUp.at)) / 60000 : Infinity;
      if (min.stepUp && !(gap >= 0 && gap <= STEP_UP_WINDOW_MINUTES)) return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires a fresh authentication (step-up) for ${what}.` }) };
      // and fresh when the router first receives it, by the router's clock: a step-up from months ago, however close to its attestation, isn't fresh
      const age = v.attestation!.stepUp ? (Date.parse(this.o.now()) - Date.parse(v.attestation!.stepUp.at)) / 60000 : Infinity;
      if (min.stepUp && !seen && !(age >= -5 && age <= STEP_UP_WINDOW_MINUTES + 5))
        return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires a fresh authentication (step-up) for ${what}; this one is from ${v.attestation!.stepUp!.at}.` }) };
    }
    if (!seen) {
      this.consentsSeen.add(seenKey);
      this.consentLog.push({ householdRef: v.claims.subject, personId: v.claims.personId, consentId: v.claims.id, type: v.claims.type, ...(providerId ? { providerId } : {}), attestation: v.attestation!, acceptedAt: this.o.now() });
      // one alert per attested action: consents from the same session and screen are announced together
      const key = `${v.claims.personId}|${v.attestation!.sessionId}|${v.attestation!.screenSha256}`;
      let g = this.pendingConsentAlerts.get(key);
      if (!g) { g = { personId: v.claims.personId, householdRef: v.claims.subject, host: v.attestation!.host.name, providers: new Set(), types: new Set(), count: 0 }; this.pendingConsentAlerts.set(key, g);
        this.timers.push({ at: addSeconds(this.o.now(), 60), kind: "consent_alert", requestId: key, providerId: "" }); }
      if (providerId) g.providers.add(this.institutions.get(providerId)?.legalName ?? providerId);
      g.types.add(v.claims.type.replace(/_/g, " ")); g.count++;
    }
    return v;
  }

  /** The host-attested consents accepted for a household: what each was, with whom, and the host's evidence. */
  consentRecord(householdRef: string) { return this.consentLog.filter((x) => x.householdRef === householdRef); }

  /** Every channel a person has on any request, deduplicated. */
  /** @internal */ alertChannels = new Map<string, { kind: string; to: string }[]>();

  /**
   * A person's channels for security alerts: those their household set for them, and those on their own household's requests. A request's settings
   * are written by whoever made it, so another household listing this person id can't receive their alerts.
   */
  private channelsOf(personId: string, householdRef: string) {
    const seen = new Map<string, { kind: string; to: string }>();
    for (const c of this.alertChannels.get(`${householdRef}|${personId}`) ?? []) seen.set(`${c.kind}|${c.to}`, c);
    for (const n of this.notifications.values()) {
      if (this.requests.get(n.requestId)?.scenario.householdRef !== householdRef) continue;
      for (const r of n.recipients) if (r.personId === personId)
        for (const c of r.channels) { const to = c.kind === "webhook" ? c.url : c.to; seen.set(`${c.kind}|${to}`, { kind: c.kind, to }); }
    }
    return [...seen.values()];
  }

  /** A security alert to a person, at once, on every channel they have (texts still honor STOP; a text can have its own wording). */
  /** @internal */ alertPerson(personId: string, householdRef: string, subject: string, body: string, smsBody = body) {
    const now = this.o.now();
    for (const c of this.channelsOf(personId, householdRef)) {
      if (c.kind === "sms" && this.textOptOuts.has(c.to)) continue;
      if (c.kind === "webhook") { const id = `key_${String(++this.seq).padStart(6, "0")}`; this.sendShopperWebhook(c.to, JSON.stringify({ id, type: "person_key.changed", occurredAt: now, personId, subject, body }), id, 0, personId); }
      else this.o.notify(c.kind as "email" | "sms", c.to, subject, c.kind === "sms" ? smsBody : body);
      this.keyAlerts.push({ personId, kind: c.kind, to: c.to, at: now, body: c.kind === "sms" ? smsBody : body });
    }
  }

  /** Who set each watch (the caller's subject), when the caller said: a watch names no owner, so the router keeps it. */
  /** @internal */ watchOwners = new Map<string, string>();

  /** @internal */ watchSeen = new Set<string>();
  /** 0.114.0: each publisher's instrument benchmarks (publisherId|benchmarkId), and each instrument watch's last day seen. */
  /** @internal */ benchmarks = new Map<string, InstrumentBenchmarkT>();
  /** @internal */ instrumentLast = new Map<string, InstrumentCrossingT["current"]>();
  /** 0.115.0: each publisher's reference indexes (publisherId|indexId), for index watches' alerts. */
  /** @internal */ indexes = new Map<string, ReferenceIndexT>();
  /** The crossings instrument watches fired on, in order. */
  instrumentCrossings: InstrumentCrossingT[] = [];

  /** The products changed (a new rate sheet, a registry update): eligibility watches are checked again, and alert on newly eligible products. */
  updateProducts(financing: FinancingProductT[], deposit?: z.input<typeof DepositProduct>[]) {
    this.products = financing.map((p) => FinancingProduct.parse(p));
    if (deposit) this.depositProducts = deposit.map((p) => DepositProduct.parse(p));
    for (const w of this.watches.values()) {
      if (w.watch.kind !== "eligibility" || !w.scenario || !this.watchLive(w)) continue;
      const before = this.watchEligible.get(w.id) ?? new Set<string>(), now = this.eligibleFor(w.scenario);
      const fresh = [...now].filter((id) => !before.has(id));
      this.watchEligible.set(w.id, now);
      if (!fresh.length) continue;
      const names = fresh.map((id) => { const p = [...this.products, ...this.depositProducts].find((x) => x.id === id) as { programName?: string; name?: string; id: string }; return p?.programName ?? p?.name ?? id; });
      const link = watchLink(this.o.replySecret, this.o.portalUrl, w.id, w.expiresAt);
      this.sendWatch(w, "Your watch: you may now qualify", `You may now qualify for ${fresh.length === 1 ? "a product" : `${fresh.length} products`}: ${names.join(", ")}. A lender may still need details, eligibility isn't approval, and these aren't quotes. See them or stop this watch: ${link}`, { eligible: fresh });
    }
  }


  /** @internal */ documentLink(id: string) { return `${this.o.portalUrl}/documents/${encodeURIComponent(id)}`; }

  /**
   * Shares documents with a provider under data-sharing consents that name it and the documents by id. A document
   * holding several people's data (a joint 1003) needs each of their consents, given in person. The provider gets
   * documents.shared with a link to each, never the bytes; it fetches each through the holder while the consents last.
   */
  /** Why these verified consents can't share their documents with a provider ([] when they can): checked, nothing shared. */
  /** @internal */ documentShareIssues(providerId: string, signed: Extract<MandateClaimsT, { type: "data_sharing_consent" }>[], householdRef: string): string[] {
    const problems: string[] = [];
    for (const c of signed) {
      if (c.providerId !== providerId) problems.push(`${c.personId}'s consent names a different provider`);
      if (!c.documents?.ids?.length) problems.push(`${c.personId}'s consent doesn't name documents`);
      if (!c.humanPresent) problems.push(`sharing ${c.personId}'s documents needs them present`);
    }
    if (problems.length) return problems;
    for (const id of new Set(signed.flatMap((c) => c.documents!.ids!))) {
      const held = this.documents.get(id);
      if (!held || held.householdRef !== householdRef) { problems.push(`${id} isn't one of this household's documents`); continue; }
      const people = held.doc.people ?? (held.doc.subject?.personId ? [held.doc.subject.personId] : []);
      const missing = people.filter((person) => !signed.some((c) => c.personId === person && c.documents!.ids!.includes(id)));
      if (missing.length) problems.push(`${id} holds ${missing.join(", ")}'s data, who hasn't consented to sharing it`);
    }
    return problems;
  }



  /** @internal */ audit(providerId: string, action: AuditEntryT["action"], f: { applicationId?: string; actor: AuditEntryT["actor"]; refs?: AuditEntryT["refs"]; occurredAt?: string }) {
    const trail = this.trails.get(providerId) ?? [];
    trail.push(AuditEntry.parse(chainEntry(trail.at(-1), { at: this.o.now(), providerId, action, ...f })));   // checked: no personal data in refs
    this.trails.set(providerId, trail);
    return trail.at(-1)!;
  }



  // ---------------------------------------------------------------- the clock, responses, outcomes, and comparison

  tick() {
    const now = this.o.now();
    this.sendDigests();
    const due = this.timers.filter((t) => t.at <= now).sort((a, b) => a.at.localeCompare(b.at));
    this.timers = this.timers.filter((t) => t.at > now);
    for (const t of due) {
      if (t.kind === "shopper_deadline_near") {
        const r = this.requests.get(t.requestId);
        if (r && (r.status === "open" || r.status === "closed") && r.respondBy) this.tellShopper("quote_request.deadline_near", t.requestId, { minutesLeft: Math.round(minutesBetween(now, r.respondBy)) });
        continue;
      }
      if (t.kind === "shopper_text" && t.text) {
        if (this.textOptOuts.has(t.text.to)) continue;
        this.o.notify("sms", t.text.to, t.text.subject, t.text.body);
        // a watch's text is logged as the watch's alert, not as a notice about a request
        if (t.watchId) { this.watchSent.push({ watchId: t.watchId, kind: "sms", to: t.text.to, at: now, body: t.text.body }); continue; }
        this.lastText.set(`${t.requestId}|${t.text.to}`, now);
        this.shopperSent.push({ requestId: t.requestId, personId: t.providerId, kind: "sms", to: t.text.to, type: t.text.type, at: now, body: t.text.body });
        continue;
      }
      if (t.kind === "consent_alert") {
        const g = this.pendingConsentAlerts.get(t.requestId);
        if (!g) continue;
        this.pendingConsentAlerts.delete(t.requestId);
        const list = [...g.providers];
        const what = [...g.types].join(", ");
        const email = `${g.host} recorded your consent (${what})${list.length ? ` to share with: ${list.join(", ")}` : ""}. If this wasn't you, contact ${g.host} at once, at a number you already have.`;
        const text = `${g.host} recorded ${g.count} consent${g.count === 1 ? "" : "s"} for you just now. If this wasn't you, contact them at a number you already have. Details: ${this.o.portalUrl}/consents`;
        this.alertPerson(g.personId, g.householdRef, g.count === 1 ? "A consent was recorded for you" : `${g.count} consents were recorded for you`, email, text);
        continue;
      }
      if (t.kind === "competing_deadline") {
        const c = this.competing.get(t.requestId);
        if (!c || c.status !== "open") continue;
        c.status = "expired";
        const p = this.profiles.get(c.request.providerId);
        if (p) this.dispatch(p, this.event("competing_offer.expired", { applicationId: c.request.applicationId, providerId: p.institutionId }, { competingOfferId: c.request.id }));
        for (const person of c.people) this.alertPerson(person, c.request.householdRef, `${this.nameOf(c.request.providerId)} didn't answer in time`,
          `${this.nameOf(c.request.providerId)} didn't answer your request to beat a Loan Estimate by the deadline. Your other offers aren't affected.`);
        continue;
      }
      if (t.kind === "shopper_webhook" && t.webhook) { this.sendShopperWebhook(t.webhook.url, t.webhook.body, t.webhook.id, t.attempt!, t.requestId); continue; }
      const p = this.profiles.get(t.providerId)!, key = `${t.requestId}|${t.providerId}`;
      if (t.kind === "request_deadline") { const r = this.requests.get(t.requestId); if (r) this.expireIfDue(r); continue; }
      // Once a request is withdrawn, expired or closed, providers aren't chased about it: no more retries of the request
      // itself, acknowledgment reminders, or overdue marks. (Other events, such as a withdrawn consent, still go out.)
      const req = this.requests.get(t.requestId), settled = !!req && req.status !== "open";
      if (settled && (t.kind === "ack_deadline" || t.kind === "respond_deadline" || (t.kind === "retry" && t.event?.type === "quote_request.created"))) continue;
      if (t.kind === "retry" && t.route) { const route = p.routes?.find((r) => r.key === t.route); if (route) this.sendRoute(p, t.event!, route, t.channel ?? 0, t.attempt!); continue; }
      if (t.kind === "retry") this.deliver(p, t.event!, t.attempt!);
      if (t.kind === "ack_deadline" && !this.firstAck.has(key)) {
        const overdue = this.event("response.overdue", { requestId: t.requestId, providerId: t.providerId }, { missed: "acknowledge" });
        // The reminder is about the quote request: its link, and its reply address or code.
        this.fallback(p, { ...overdue, type: "quote_request.created" }, `This request is past your ${p.commitments.acknowledgeWithinMinutes}-minute acknowledgment commitment.`);
      }
      if (t.kind === "respond_deadline" && !this.firstAnswer.has(key)) {
        this.event("response.overdue", { requestId: t.requestId, providerId: t.providerId }, { missed: "respond" });
      }
    }
  }

  /** Takes a response from any channel. Returns problems; [] means accepted. */
  receive(input: z.input<typeof QuoteResponse>): string[] {
    const parsed = QuoteResponse.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const resp = parsed.data, r = this.requests.get(resp.requestId);
    if (!r) return ["unknown request"];
    this.expireIfDue(r);
    if (r.status === "expired" || r.status === "withdrawn") return [`the request is ${r.status}${r.status === "expired" ? ` (it was due ${r.respondBy})` : ""}`];
    if (r.status === "closed" && !this.mayAnswerClosed(r, resp.providerId, resp.status)) return [`the request closed after ${r.routing.maxResponses} providers quoted`];
    const sent = this.matched.get(r.id) ?? [], lateJoiner = !sent.includes(resp.providerId);
    if (lateJoiner) {
      // An open request takes a response from any provider that qualifies, including one that found it later.
      const p = this.profiles.get(resp.providerId);
      if (r.routing.mode !== "open" || !p || this.exclusionsFor(p, r, r.scenario).length) return ["this provider wasn't sent the request"];
    }
    // the same response sent again (at-least-once delivery) is a retry: accepted, and nothing happens twice
    const taken = (this.responses.get(r.id) ?? []).find((x) => x.id === resp.id);
    if (taken && taken.providerId === resp.providerId && canonicalHash(taken) === canonicalHash(resp)) return [];
    const expired = resp.quotes.find((q) => q.expiresAt <= this.o.now());
    if (expired) return [`the quote ${expired.id} expired at ${expired.expiresAt}`];
    const all = new Map([r.scenario, ...r.variants].map((s) => [s.id, s]));
    if (resp.quotes.some((q) => !all.has(q.scenarioId))) return ["quotes must reference one of the request's scenarios"];
    if (resp.declinedScenarios.some((d) => !all.has(d.scenarioId))) return ["declined variants must be the request's scenarios"];
    if (resp.entry === "priced") {
      for (const id of new Set(resp.quotes.map((q) => q.scenarioId))) {
        const stated = resp.pricing!.scenarioHashes?.[id] ?? (all.size === 1 ? resp.pricing!.scenarioHash : undefined);
        const declared = resp.assumptions.some((a) => !a.scenarioId || a.scenarioId === id);
        if (!canonicalHashMatches(stated, all.get(id)) && !declared) return [`priced ${id} differently from the request: declare the differences as assumptions`];
      }
    }
    if (taken && taken.providerId !== resp.providerId) return [`the response id ${resp.id} belongs to another provider`];
    // every product quoted, not just the first, must be covered by the relationship and the originator's authority
    const products = [...new Set(resp.quotes.map((q) => q.productId))], each = products.length ? products : [undefined];
    if (resp.onBehalfOf) {
      // the whole distribution chain, principal to provider, every hop active and covering this request
      for (const productId of each) {
        const at = { vertical: r.scenario.vertical, state: r.scenario.geo.state, productId, onDate: this.today() };
        const issues = chainIssues(this.rels, [resp.onBehalfOf, ...resp.chain, resp.providerId], at);
        if (issues.length) return issues.map((x) => x.startsWith("no active relationship") ? `${x} (quoting for ${resp.onBehalfOf})` : x);
      }
    }
    if (resp.respondedBy.kind === "person") {
      for (const productId of each) {
        const issues = this.originatorIssues(r, resp.providerId, resp.respondedBy.personId, productId);
        if (issues.length) return issues;
      }
    }
    if (resp.supersedes) {
      const prior = (this.responses.get(r.id) ?? []).find((x) => x.id === resp.supersedes);
      if (!prior || prior.providerId !== resp.providerId) return ["a response can only supersede an earlier response from the same provider"];
    }
    // checked in full: only now does a provider that found an open request later become one of its recipients
    if (lateJoiner) { this.matched.set(r.id, [...sent, resp.providerId]); this.deliveredAt.set(`${r.id}|${resp.providerId}`, this.o.now()); }
    const list = (this.responses.get(r.id) ?? []).filter((x) => x.id !== resp.id);
    list.push(resp);
    this.responses.set(r.id, list);
    if (resp.status === "draft") return [];
    this.recordStatus(resp);
    this.tellShopperOf(resp);
    return [];
  }

  /**
   * Whether a person may handle a request for a provider: they work for it (an employment relationship), and they hold
   * the license the request needs in the property's state (a loan originator or insurance producer license; none for
   * deposits; federally chartered depositories' originators are registered rather than licensed).
   */
  originatorIssues(r: Req, providerId: string, personId: string, productId?: string): string[] {
    const at = { vertical: r.scenario.vertical, state: r.scenario.geo.state, productId, onDate: this.today() };
    if (!findRelationship(this.rels, providerId, personId, ["employment"], at)) return [`${personId} doesn't work for ${providerId}`];
    if (r.scenario.family === "deposit") return [];
    const inst = this.institutions.get(providerId), insurance = r.scenario.family === "insurance";
    if (!inst) return ["provider not in registry"];
    return licenseIssues(inst, insurance ? "insurance_producer" : inst.kind === "mortgage_broker" ? "mortgage_broker" : "mortgage_lender",
      r.scenario.geo.state, this.today(), this.licenses, { id: personId, activity: insurance ? "insurance_producer" : "mortgage_loan_originator" });
  }

  /** Who is handling each provider's copy of a request, as the providers reported it. */
  assignments = new Map<string, { personId: string; nmlsId?: string; at: string }>();   // request|provider

  /**
   * A provider assigns its copy of a request to one of its people, say a loan officer or a broker's originator. The
   * person must work for the provider and be licensed for the request; the shopper and publisher then know who has it.
   * Reassigning replaces the earlier assignment.
   */
  assign(requestId: string, providerId: string, personId: string, nmlsId?: string): string[] {
    const r = this.requests.get(requestId);
    if (!r) return ["unknown request"];
    this.expireIfDue(r);
    if (r.status === "expired" || r.status === "withdrawn") return [`the request is ${r.status}`];
    if (!(this.matched.get(requestId) ?? []).includes(providerId)) return ["this provider wasn't sent the request"];
    const issues = this.originatorIssues(r, providerId, personId);
    if (issues.length) return issues;
    this.assignments.set(`${requestId}|${providerId}`, { personId, ...(nmlsId ? { nmlsId } : {}), at: this.o.now() });
    this.event("quote_request.assigned", { requestId, providerId }, { personId, ...(nmlsId ? { nmlsId } : {}) });
    return [];
  }

  /** The provider confirms a draft parsed from email or a document; only then is it shown. */
  confirm(requestId: string, responseId: string, by: string): string[] {
    const resp = (this.responses.get(requestId) ?? []).find((x) => x.id === responseId), r = this.requests.get(requestId);
    if (!resp || !r || resp.status !== "draft") return ["no draft to confirm"];
    // confirming shows the response: the same as receiving it now, so the request must still take it
    this.expireIfDue(r);
    if (r.status === "expired" || r.status === "withdrawn") return [`the request is ${r.status}`];
    // checked as confirmed before anything changes, so a draft that doesn't hold up stays a draft
    const confirmed = { ...resp, status: resp.quotes.length ? "quoted" as const : resp.requests.length ? "needs_info" as const : "acknowledged" as const, confirmedBy: by, confirmedAt: this.o.now() };
    if (r.status === "closed" && !this.mayAnswerClosed(r, resp.providerId, confirmed.status)) return [`the request closed after ${r.routing.maxResponses} providers quoted`];
    const re = QuoteResponse.safeParse(confirmed);
    if (!re.success) return re.error.issues.map((i) => i.message);
    Object.assign(resp, confirmed);
    this.recordStatus(resp);
    this.tellShopperOf(resp);
    return [];
  }

  /**
   * Whether a provider may answer a request closed at its cap: one that already quoted may update or withdraw its quote,
   * and anyone may acknowledge or decline, but a new quote would go past the cap the shopper set.
   */
  private mayAnswerClosed(r: Req, providerId: string, status: string) {
    return status !== "quoted" || this.quotedProviders(r.id).includes(providerId);
  }

  /** A response the shopper can now see: tell the borrowers, if they asked. */
  private tellShopperOf(resp: Resp) {
    const type = ({ quoted: "response.quoted", needs_info: "response.needs_info", declined: "response.declined" } as const)[resp.status as "quoted" | "needs_info" | "declined"];
    if (type) this.tellShopper(type, resp.requestId);
  }

  private recordStatus(resp: Resp) {
    const key = `${resp.requestId}|${resp.providerId}`, now = this.o.now();
    if (!this.firstAck.has(key)) this.firstAck.set(key, now);
    if (["quoted", "needs_info", "declined", "referred"].includes(resp.status) && !this.firstAnswer.has(key)) this.firstAnswer.set(key, now);
    const type = ({ acknowledged: "response.acknowledged", quoted: "response.quoted", needs_info: "response.needs_info", declined: "response.declined" } as const)[resp.status as "quoted"];
    if (type) this.event(type, { requestId: resp.requestId, providerId: resp.providerId, responseId: resp.id });
    const r = this.requests.get(resp.requestId)!, quotedBy = this.quotedProviders(r.id).length;
    if (r.status === "open" && quotedBy >= r.routing.maxResponses) {
      r.status = "closed";
      this.event("quote_request.closed", { requestId: r.id }, { quotedBy });
      this.announce("quote_request.closed", r.id, { quotedBy });
      this.tellShopper("quote_request.closed", r.id);
    } else if (r.status === "closed" && quotedBy < r.routing.maxResponses && !(r.respondBy && r.respondBy <= now)) {
      // a quote was taken back, so the request is under its cap again: it reopens until its deadline
      r.status = "open";
      this.event("quote_request.extended", { requestId: r.id }, { reopened: true, quotedBy, ...(r.respondBy ? { respondBy: r.respondBy } : {}) });
      this.announce("quote_request.extended", r.id, { reopened: true, quotedBy, ...(r.respondBy ? { respondBy: r.respondBy } : {}) });
    }
  }

  /**
   * A provider reports an outcome (application decided, account opened or funded, bonus earned, loan funded) with the
   * referral id it received. Outcomes for referrals the router never sent to that provider are refused.
   */
  recordOutcome(input: z.input<typeof Event>): string[] {
    const ev = Event.parse(input);
    const referralId = ev.data.referralId as string | undefined;
    if (!["application.decided", "account.opened", "account.funded", "bonus.earned", "loan.funded", "loan.withdrawn"].includes(ev.type)) return ["not an outcome event"];
    if (!referralId) return ["outcomes carry the referral id they were sent with"];
    // the referral reached this provider, on the request the outcome names when it names one
    const sentToProvider = this.events.some((e) => e.type === "quote_request.created" && e.data.referralId === referralId && e.subject.providerId === ev.subject.providerId
      && (!ev.subject.requestId || e.subject.requestId === ev.subject.requestId));
    if (!sentToProvider) return [ev.subject.requestId ? `no referral with this id was sent to this provider on ${ev.subject.requestId}` : "no referral with this id was sent to this provider"];
    const prior = this.outcomes.get(referralId) ?? [];
    // the same event delivered again (at-least-once) counts once; another event under a used id is refused
    const same = prior.find((e) => e.id === ev.id);
    if (same) return canonicalHash(same) === canonicalHash(ev) ? [] : [`the outcome id ${ev.id} was already used for a different event`];
    this.outcomes.set(referralId, [...prior, ev]);
    return [];
  }

  /** Everything that happened under one referral: deliveries, responses, engagement, and outcomes, in order. */
  attributionReport(referralId: string) {
    const events = [...this.events.filter((e) => e.data.referralId === referralId || (e.subject.requestId && this.requests.get(e.subject.requestId)?.attribution?.referralId === referralId)),
      ...(this.outcomes.get(referralId) ?? [])].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    return events.map((e) => ({ at: e.occurredAt, type: e.type, providerId: e.subject.providerId, placement: (e.data.placement as { basis?: string } | undefined)?.basis ?? (e.data.engagement as { basis?: string } | undefined)?.basis }));
  }

  /**
   * The shopper's grid: every visible option, by variant and provider, with its label and strategy, and how long its
   * points take to pay off against that provider's no-points option. Declined variants are listed with their reasons.
   */
  compare(requestId: string) {
    const r = this.requests.get(requestId);
    if (!r) return [];   // an unknown request has nothing to compare
    const scen = new Map([r.scenario, ...r.variants].map((s) => [s.id, s]));
    const rows: { scenarioId: string; providerId?: string; forwarded?: { id: string; lenderVerified: boolean; lender?: string }; quoteId?: string; label?: string; strategy?: string; noteRate?: number; apr?: number;
      points?: number; lenderCredit?: number; buydown?: string; rateSteps?: string; breakEvenMonths?: number | null; declined?: string[] }[] = [];
    for (const resp of this.visibleResponses(requestId)) {
      const byScenario = new Map<string, typeof resp.quotes>();
      for (const q of resp.quotes) byScenario.set(q.scenarioId, [...(byScenario.get(q.scenarioId) ?? []), q]);
      for (const [sid, quotes] of byScenario) {
        const s = scen.get(sid)!, base = baseOption(quotes);
        for (const q of quotes) {
          const d = q.detail as { noteRate: number; apr?: number; discountPoints: number; lenderCredit: number; buydown?: { schedule: string; steps?: { fromMonth: number; toMonth: number; rate: number }[] } };
          const steps = d.buydown ? (d.buydown.steps ?? buydownSteps(d.buydown.schedule, d.noteRate)) : [];
          const rateSteps = steps.length ? `${steps.map((x) => `${x.rate}% for months ${x.fromMonth}–${x.toMonth}`).join(", ")}, then ${d.noteRate}%` : undefined;
          const be = base && q !== base && s.amountCents && s.termMonths ? breakEvenMonths(q, base, s.amountCents, s.termMonths) : null;
          rows.push({ scenarioId: sid, providerId: resp.providerId, quoteId: q.id, label: q.option?.label, strategy: q.option?.strategy,
            noteRate: d.noteRate, apr: d.apr, points: d.discountPoints, lenderCredit: d.lenderCredit, buydown: d.buydown?.schedule, rateSteps, breakEvenMonths: be?.months ?? null });
        }
      }
      for (const dcl of resp.declinedScenarios) rows.push({ scenarioId: dcl.scenarioId, providerId: resp.providerId, declined: dcl.reasonCodes });
    }
    // quotes borrowers forwarded and confirmed, against the base scenario, always labeled as forwarded
    for (const f of this.forwarded.get(requestId) ?? []) if (f.status === "confirmed")
      rows.push({ scenarioId: r.scenario.id, ...(f.lender.institutionId ? { providerId: f.lender.institutionId } : {}),
        forwarded: { id: f.id, lenderVerified: f.lender.verified, lender: f.lender.name ?? f.lender.domain }, noteRate: f.extracted.noteRate, apr: f.extracted.apr, points: f.extracted.discountPoints });
    return rows;
  }

  /** What the shopper sees: confirmed responses only, the latest from each provider, with any pricing differences attached. */
  /** What the shopper sees: each provider's latest response (one it names in supersedes, or simply an earlier one, is replaced), never a draft. */
  visibleResponses(requestId: string) {
    const all = (this.responses.get(requestId) ?? []).filter((x) => x.status !== "draft");
    const latest = new Map<string, Resp>();
    for (const x of all) latest.set(x.providerId, x);   // in the order received: the last one stands
    return all.filter((x) => latest.get(x.providerId) === x);
  }

  /**
   * The shopper answers a provider's pre-quote request. Before contact details are released, only anonymous field
   * values may be sent (the same kind of facts the scenario holds); documents wait for an application.
   */
  answerRequest(requestId: string, responseId: string, key: string, values: Record<string, unknown>, by: string): string[] {
    const resp = (this.responses.get(requestId) ?? []).find((x) => x.id === responseId);
    const req = resp?.requests.find((x) => x.key === key);
    if (!resp || !req) return ["no such request"];
    if (req.kind !== "field") return ["before an application, only field values can be sent; documents wait for an application"];
    const r = this.requests.get(requestId);
    if (!r) return ["no such request"];
    this.expireIfDue(r);
    if (r.status === "expired" || r.status === "withdrawn") return [`the request is ${r.status}`];
    // Before contact details are released, only the value asked for, and only the kind of anonymous fact a scenario holds.
    const extra = Object.keys(values).filter((k) => k !== req.field);
    if (extra.length) return [`only ${req.field} was asked for, not ${extra.join(", ")}`];
    const def = (FIELDS as Record<string, FieldDef>)[req.field!];
    if (!def || !(def.resolve ?? []).some((p) => p.startsWith("scenario."))) return [`${req.field} isn't an anonymous scenario fact, so it waits for an application`];
    const bad = fieldValueIssue(def, values[req.field!]);
    if (bad) return [`${req.field}: ${bad}`];
    const problems = fulfill(req, { at: this.o.now(), by: { kind: "agent", id: by }, values }, { consent: true }, this.o.now(), by);
    if (problems.length) return problems;
    this.event("response.needs_info", { requestId, providerId: resp.providerId, responseId }, { answered: key });
    return [];
  }

  /** 0.109.0: what a held request still needs, judged from the release, its consents' verification levels and the credit authorizations on file. */
  private unmetNeeds(needs: string[], rel: z.infer<typeof ContactRelease>, providerId: string, levels: Map<string, string | undefined>): string[] {
    const out: string[] = [], borrower = rel.people.find((p) => p.role === "borrower")!, now = this.o.now();
    const order: readonly string[] = VERIFICATION_LEVELS;
    for (const n of needs) {
      if (n === "name" && !borrower.name) out.push(`${providerId} needs the borrower's name`);
      else if (n === "email" || n === "phone" || n === "verified_email" || n === "verified_phone") {
        const kind = n.endsWith("email") ? "email" : "phone", verified = n.startsWith("verified_");
        if (!borrower.contacts.some((c) => c.kind === kind && (!verified || c.verifiedAt))) out.push(`${providerId} needs the borrower's ${verified ? "verified " : ""}${kind}`);
      } else if (n.endsWith("_address")) {
        const kind = n.slice(0, -"_address".length);
        if (!rel.people.some((p) => p.addresses?.some((a) => a.kind === kind))) out.push(`${providerId} needs the ${kind} address`);
      } else if (n.startsWith("identity:")) {
        const min = n.slice("identity:".length);
        for (const p of rel.people) { const lv = levels.get(p.personId);
          if (!lv || order.indexOf(lv) < order.indexOf(min)) out.push(`${providerId} needs ${p.personId} verified at least by ${min.replace(/_/g, " ")}, as the host attesting their consent says${lv ? `; it says ${lv.replace(/_/g, " ")}` : "; a consent signed with the person's own key carries no verification level"}`); }
      } else if (n.startsWith("credit_")) {
        const hard = n !== "credit_soft";
        for (const p of rel.people) {
          const ok = [...this.creditAuths.values()].some((a) => a.personId === p.personId && a.providerId === providerId && !this.revokedMandates.has(a.id)
            && (!hard || a.pull === "hard") && Date.parse(a.issuedAt) <= Date.parse(now) && Date.parse(now) < Date.parse(a.expiresAt));
          if (!ok) out.push(`${providerId} needs ${p.personId}'s ${hard ? "hard" : "soft"} credit authorization naming it (authorize_credit) before it quotes`);
        }
      }
    }
    return out;
  }

  /**
   * The shopper chose a response: release contact details to that provider only, under a signed data-sharing consent
   * that names the provider and this request and includes "contact". The provider receives contact.released.
   */
  releaseContact(requestId: string, providerId: string, consents: z.infer<typeof SignedMandate>[], subject: string, release: z.input<typeof ContactRelease>): string[] {
    const rel = ContactRelease.safeParse(release);
    if (!rel.success) return zodIssues(rel.error);
    // the request's household, or, when its scenario names none, the shopper who sent it (when the router was told who
    // sent it, as the protocol's operations always say): no one else releases contact on it
    const owner = this.requests.get(requestId)?.scenario.householdRef, sender = this.senders.get(requestId);
    if (owner && owner !== subject) return ["the request is another household's"];
    if (!owner && sender && !(sender.role === "shopper" && sender.subjectId === subject)) return ["the request names no household, and wasn't sent by this one"];
    const levels = new Map<string, string | undefined>();
    const signed = this.verifyConsents(consents, subject, levels);
    if (typeof signed === "string") return [signed];
    const problems: string[] = [];
    for (const person of rel.data.people) {
      const c = signed.find((x) => x.personId === person.personId);
      if (!c) { problems.push(`${person.personId} hasn't consented to releasing their own contact details`); continue; }
      if (c.providerId !== providerId || c.requestId !== requestId) problems.push(`${person.personId}'s consent names a different provider or request`);
      // 0.109.1: an address alone needs only a consent naming it; a name, email or phone needs "contact"
      if ((person.contacts.length || person.name || !person.addresses?.length) && !c.fields.includes("contact")) problems.push(`${person.personId}'s consent doesn't include contact details`);
      if (!c.humanPresent) problems.push(`releasing ${person.personId}'s contact details needs them present`);
      // 0.109.0: an address goes only under a consent naming its kind, never under one for email and phone alone
      for (const a of person.addresses ?? []) if (!c.addresses?.includes(a.kind)) problems.push(`${person.personId}'s consent doesn't include their ${a.kind} address`);
    }
    const heldKey = `${requestId}|${providerId}`, needs = this.held.get(heldKey);
    if (needs) {
      // 0.109.1: a held request is delivered only while it's open
      const r = this.requests.get(requestId);
      if (!r) return ["no such request"];
      this.expireIfDue(r);
      if (r.status !== "open") return [`the request is ${r.status}`];
      problems.push(...this.unmetNeeds(needs, rel.data, providerId, levels));
    }
    else if (!this.visibleResponses(requestId).some((x) => x.providerId === providerId)) problems.push("that provider hasn't responded");
    if (problems.length) return problems;
    const contact = rel.data;
    const p = this.profiles.get(providerId)!;
    const req = this.requests.get(requestId)!;
    // the router's log and pull queues keep a reference; the details go only to this provider (webhooks add them, a pull fetches them)
    this.contacts.set(`${requestId}|${providerId}`, contact);
    // 0.109.0: a request held for what this provider needs first reaches it now, ahead of the details
    if (needs) { this.held.delete(heldKey); this.deliverRequest(req, p); }
    const ev = this.event("contact.released", { requestId, providerId }, { contactReleased: true, fetchContact: `${this.o.portalUrl}/quote-requests/${encodeURIComponent(requestId)}/contact`, scenario: anonymous(req.scenario),
      ...(req.attribution ? { referralId: req.attribution.referralId, engagement: { basis: "shopper_selected", placement: req.attribution.placements.find((x) => x.providerId === providerId) } } : {}) });
    this.dispatch(p, ev);
    for (const c of signed) this.contactReleases.set(c.id, [...(this.contactReleases.get(c.id) ?? []), { requestId, providerId }]);
    return [];
  }
}

// ---- methods kept in src/protocol/router/*.ts, attached to the class's prototype
Object.assign(ReferenceRouter.prototype, closingMethods);
Object.assign(ReferenceRouter.prototype, signatureMethods);
Object.assign(ReferenceRouter.prototype, auditMethods);
Object.assign(ReferenceRouter.prototype, documentMethods);
Object.assign(ReferenceRouter.prototype, transactionMethods);
Object.assign(ReferenceRouter.prototype, watchMethods);
Object.assign(ReferenceRouter.prototype, personKeyMethods);
Object.assign(ReferenceRouter.prototype, underwritingMethods);
Object.assign(ReferenceRouter.prototype, prequalMethods);
Object.assign(ReferenceRouter.prototype, shopperMethods);
