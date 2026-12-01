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
 */
import { z } from "zod";
import { QuoteRequest, QuoteResponse, MIN_RESPONSE_WINDOW_MINUTES } from "./requests";
import { FIELDS, type FieldDef } from "../core/fields";
import { fieldValueIssue } from "../engine/ruleCheck";
import { ProviderProfile } from "./providers";
import { Event, signWebhook } from "./events";
import { replyAddress, verifyReplyAddress, replyCode, signedLink, parseEmailReply } from "./email";
import { PublishedRecord } from "./registryRecords";
import { Manifest as ManifestSchema } from "./protocol";
import { Application } from "../core/shopper";
import { IsoDateTime, Document, type DocumentT } from "../core/primitives";
import { SignedMandate } from "./mandates";
import { signRequest } from "./security";
import { evaluateRules } from "../engine/evaluate";
import { verifyPublished, keysFromManifest, hostFromManifest, type PublishedRecordT } from "./registry";
import type { Manifest } from "./protocol";
import { canonicalHash, verifyMandate, mandateBasics, STEP_UP_WINDOW_MINUTES, type PersonKey, type HostKey, type MandateClaimsT, type HostAttestationT } from "./mandates";
import { ShopperNotifications, ContactRelease, ForwardedQuote, forwardingAddress, verifyForwardingAddress, shopperLink, shopperMessage, quietUntil, TEXT_STOP, TEXT_START,
  type ShopperEvent, type ShopperNotificationsT, type ForwardedQuoteT } from "./shopper";
import { SignatureRequest, SignatureEvidence, evidenceIssues, evidenceSignatureIssues, type SignatureRequestT, type SignatureEvidenceT } from "./signing";
import type { SigningKey, HostGrant } from "./registry";
import { Prequalification, PrequalLetter, verifyLetter, letterFitsIssues, type PrequalificationT, type PrequalLetterT } from "./prequal";
import { PurchaseTransaction, MILESTONES, type PurchaseTransactionT } from "./transaction";
import { participantLink, watchLink, ShopperChannel } from "./shopper";
import { PersonKeyBinding, verifyKeyBinding, personKeyFromBinding, type PersonKeyBindingT } from "./keyBindings";
import { RateWatch, RateObservation, observationMeets, better, watchAlert, type RateWatchT, type RateObservationT } from "./watches";
import { CreditReport, Verification, UnderwritingFindings, Appraisal, RateLock, appraisalCopyDue,
  type CreditReportT, type VerificationT, type UnderwritingFindingsT, type AppraisalT, type RateLockT } from "./underwriting";
import { ApplicationStatus } from "../core/shopper";
import { ClosingDisclosure, ChangedCircumstance, Closing, WireInstructions, verifyWireInstructions, earliestConsummation, toleranceCure, rescissionEnds, addSpecificBusinessDays,
  type ClosingDisclosureT, type ChangedCircumstanceT, type ClosingT, type WireInstructionsT } from "./closing";
import { KeyObject } from "node:crypto";
import { msg } from "../core/messages";
import { fulfil } from "../core/infoRequests";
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
import { AuditEntry, chainEntry, complianceTimeline, buildExamPackage, LENDER_ACTIONS, type AuditEntryT, type ExamPackageT } from "./audit";
import { unsignedFields, windowIssue, type SignKey, type Signer } from "./signatures";
import { CompetingOfferRequest, CompetingOfferResponse, competingResponseIssues, compareLoanEstimates, type CompetingOfferRequestT, type CompetingOfferResponseT } from "./competing";

type Req = z.infer<typeof QuoteRequest>;
/** A scenario as providers see it: without the household it was priced for, which would link one shopper's requests. */
const anonymous = <S extends { householdRef?: string }>(s: S): Omit<S, "householdRef"> => { const { householdRef: _h, ...rest } = s; return rest; };
type Resp = z.infer<typeof QuoteResponse>;
type Profile = z.infer<typeof ProviderProfile>;
type Timer = { at: string; kind: "retry" | "ack_deadline" | "respond_deadline" | "request_deadline" | "shopper_deadline_near" | "shopper_text" | "shopper_webhook" | "consent_alert" | "competing_deadline";
  requestId: string; providerId: string; attempt?: number; event?: z.infer<typeof Event>; route?: string; channel?: number;
  text?: { to: string; subject: string; body: string; type: ShopperEvent }; watchId?: string; webhook?: { url: string; body: string; id: string } };
type Route = NonNullable<Profile["routes"]>[number];

export type RouterOptions = {
  profiles: z.input<typeof ProviderProfile>[];
  institutions: z.input<typeof Institution>[];
  licenses: z.input<typeof License>[];
  products: FinancingProductT[];
  depositProducts?: z.input<typeof DepositProduct>[];             // checking, savings, money market, and CDs, for deposit requests
  relationships?: z.input<typeof Relationship>[];                  // approvals, appointments, franchises, employment
  personKeys?: Record<string, KeyObject | PersonKey>;              // verify shoppers' mandates; bound keys name their person and household
  publisherKeys?: Record<string, Record<string, KeyObject>>;       // each originating publisher's keys (publisher id → kid → key), to verify its attribution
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
  /** Providers' signing keys and managed host, from their manifests: what letters are checked against. */
  providerKeys?: Record<string, { keys: Record<string, SigningKey>; host?: HostGrant }>;
  /** Signing services whose evidence this router accepts: by domain, the keys each lists at its own domain (its manifest's recordKeys). */
  signingServices?: Record<string, Record<string, SigningKey>>;
  /** Signs rfc9421 webhook deliveries; providers verify against deliveryKeys in this publisher's manifest. */
  deliveryKey?: { key: KeyObject; kid: string; agentId: string };
};

/** The highest score a scenario's credit could be: exact, the top of a band, or anything when unknown (so it's routed and asked). */
const scoreHigh = (c: unknown) => { const x = c as { score?: number; range?: [number, number]; unknown?: boolean } | undefined; return x?.score ?? x?.range?.[1] ?? (x?.unknown ? 900 : 0); };
const addSeconds = (iso: string, s: number) => new Date(Date.parse(iso) + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
const minutesBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;

/** What setWatchStatus answers a caller who didn't set the watch. */
export const WATCH_NOT_YOURS = "the watch belongs to someone else";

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
  private shared = new Map<string, { application: z.infer<typeof Application>; expiresAt: string; consentIds: string[]; revokedAt?: string }>();   // application|provider
  /** Each request submitted: a hash of what was sent and the result, so a retry is answered without delivering twice. */
  /** One-time mandates already acted on (a paid lock change): presented again, they're refused. */
  private spentMandates = new Set<string>();
  private submitted = new Map<string, { hash: string; result: { matched: string[]; excluded: { providerId: string; reasons: string[] }[] } }>();
  /** The router's date: licences and relationships must be active today, whatever date a scenario prices for. */
  private today() { return this.o.now().slice(0, 10); }
  private consentBy = new Map<string, string>();     // consent mandate id → the person who signed it
  /** Where contact details went under each consent: so withdrawing it reaches the providers that have them. */
  private contactReleases = new Map<string, { requestId: string; providerId: string }[]>();
  /**
   * Records who signed a consent. A mandate id is the signer's own: one already recorded for someone else is refused, so
   * another household can't reuse an id to take over (and then withdraw) a consent that isn't theirs.
   */
  private claimConsent(c: { id: string; personId: string }): string | undefined {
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
  private textOptOuts = new Set<string>();           // numbers that texted STOP: nothing more is texted to them
  forwarded = new Map<string, ForwardedQuoteT[]>();  // request → quotes its borrowers forwarded
  /** Documents the shopper keeps with this holder (the bytes live at storageRef), by id, with their household. */
  private documents = new Map<string, { doc: DocumentT; householdRef: string }>();
  /** Who may fetch which document: one grant per provider and document, under the consents that cover it. */
  private documentGrants = new Map<string, { providerId: string; documentId: string; consentIds: string[]; expiresAt: string; updates: "share" | "none"; revokedAt?: string }>();
  /** Prequalifications asked for, waiting on the provider: id → what was asked and under which consents. */
  private prequalAsks = new Map<string, { id: string; providerId: string; householdRef: string; people: string[]; level: "prequalified" | "preapproved"; requestId?: string;
    pulls: Record<string, "soft" | "hard" | undefined>; consentIds: string[]; askedAt: string }>();
  prequalifications = new Map<string, PrequalificationT>();
  private letterAsks = new Map<string, { prequalificationId: string; purchasePriceCents: number; loanAmountCents: number; property: unknown; askedAt: string }>();
  letters = new Map<string, PrequalLetterT>();
  /** Offers to beat: the request, how the Loan Estimate can be checked, and the answer. */
  competing = new Map<string, { request: CompetingOfferRequestT; provenance: "matches_issuer" | "shopper_document" | "figures_only"; status: "open" | "answered" | "expired"; people: string[]; response?: CompetingOfferResponseT }>();
  /** Who has seen which of a household's Loan Estimates, for the shopper. */
  /** Each lender's audit trail: a hash chain of what happened on its applications, read under finance:audit. */
  private trails = new Map<string, AuditEntryT[]>();
  private offerShares: { householdRef: string; requestId: string; providerId: string; documentId?: string; redacted: boolean; at: string }[] = [];
  transactions = new Map<string, PurchaseTransactionT>();
  private creditAuths = new Map<string, Extract<MandateClaimsT, { type: "credit_authorization" }>>();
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
  /** Every host-attested consent accepted: the evidence, for the person to see (consentRecord). */
  private consentLog: { householdRef: string; personId: string; consentId: string; type: string; providerId?: string; attestation: HostAttestationT; acceptedAt: string }[] = [];
  /** Host-attested consents waiting to be announced together: one alert per attested action (person, session, screen). */
  private pendingConsentAlerts = new Map<string, { personId: string; householdRef: string; host: string; providers: Set<string>; types: Set<string>; count: number }>();
  /** Alerts sent to people about their keys. */
  keyAlerts: { personId: string; kind: string; to: string; at: string; body: string }[] = [];
  private watchBest = new Map<string, RateObservationT>();      // daily watches: the best seen since the last digest
  private watchSentAt = new Map<string, string>();
  private watchEligible = new Map<string, Set<string>>();        // eligibility watches: products already eligible
  /** What each watch sent: when, on which channel, and the message. */
  watchSent: { watchId: string; kind: string; to: string; at: string; body: string }[] = [];
  /** Wire instructions by transaction, every version kept. */
  wires = new Map<string, WireInstructionsT[]>();
  /** Each application's status as its provider reports it, with the history. */
  applicationStatus = new Map<string, { status: z.infer<typeof ApplicationStatus>; at: string; providerId: string }[]>();
  /** What each participant may see: transaction|participant → scopes, documents, the grants it rests on, and expiry. */
  private participantGrants = new Map<string, { transactionId: string; participantId: string; scopes: Set<string>; documentIds: Set<string>; mandateIds: string[]; expiresAt: string; revokedAt?: string }>();
  /** Every fetch of a shared document: who, which, when. The shopper can see it. */
  documentAccess: { providerId: string; documentId: string; householdRef: string; at: string }[] = [];
  signatureRequests = new Map<string, SignatureRequestT>();
  /** Native signatures so far: request → person → document → the signed mandate. */
  private signatures = new Map<string, Map<string, Map<string, z.infer<typeof SignedMandate>>>>();
  private esignConsents = new Map<string, Extract<MandateClaimsT, { type: "esign_consent" }>>();   // consent id → claims, while not withdrawn
  private revokedMandates = new Set<string>();
  private hostedAt = new Map<string, number>();   // institution → when its hosted profile was last fetched (ms)
  events: z.infer<typeof Event>[] = [];
  private timers: Timer[] = [];
  private firstAck = new Map<string, string>();      // request|provider → time
  private firstAnswer = new Map<string, string>();
  private deliveredAt = new Map<string, string>();
  private perDay = new Map<string, number>();
  private seq = 0;
  private institutions; private licenses; private products: FinancingProductT[]; private depositProducts: DepositProductT[]; private rels: RelationshipT[];
  private via = new Map<string, string>();           // request|agent → principal it was delivered for

  constructor(private o: RouterOptions) {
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

  /** The entry in a provider's profile that accepts this request for a scenario, if any. */
  private acceptsFor(profile: Profile, r: Req, s: Req["scenario"]) {
    const deposit = s.family === "deposit";
    const within = (r?: { min?: number; max?: number }) => !r || ((r.min == null || (s.amountCents ?? 0) >= r.min) && (r.max == null || (s.amountCents ?? 0) <= r.max));
    return profile.accepts.find((a) => a.requestType === r.requestType && a.verticals.includes(s.vertical ?? "")
      && (!a.purposes || (s.purpose != null && a.purposes.includes(s.purpose))) && a.states.includes(s.geo.state)
      && (deposit ? within(a.depositAmountCents) : within(a.loanAmountCents))
      && (deposit || a.minCreditScore == null || scoreHigh(s.creditScore) >= a.minCreditScore));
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
      const insured = (inst.kind === "bank" && inst.identifiers.some((i) => i.scheme === "fdic_cert"))
        || (inst.kind === "credit_union" && inst.identifiers.some((i) => i.scheme === "ncua_charter"));
      if (!insured) out.push(`${inst.id} isn't an insured bank or credit union`);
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

  /** Average minutes to acknowledge, and the rest of a provider's record, for ordering matched requests. */
  promptness(providerId: string) {
    const keys = [...this.deliveredAt.keys()].filter((k) => k.endsWith(`|${providerId}`));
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
    };
  }

  /** Outcomes reported back, by referral id. */
  outcomes = new Map<string, z.infer<typeof Event>[]>();

  submit(input: z.input<typeof QuoteRequest>) {
    const parsed = QuoteRequest.parse(input);
    // The same request sent again is a retry: the first result, delivered once. A different request under a used id is refused.
    const prior = this.submitted.get(parsed.id), hash = canonicalHash(input);
    if (prior) { if (prior.hash === hash) return prior.result; throw new Error(`a quote request with the id ${parsed.id} already exists`); }
    // The router owns the request's state and clock: it starts open, created now, and providers get their full window from now.
    const now = this.o.now(), r = { ...parsed, status: "open" as const, createdAt: now };
    if (r.respondBy && Date.parse(r.respondBy) - Date.parse(now) < MIN_RESPONSE_WINDOW_MINUTES * 60000)
      throw new Error(`respondBy must give providers at least ${MIN_RESPONSE_WINDOW_MINUTES} minutes from now (${now})`);
    if (r.application) { const risky = deidentificationIssues(r.application); if (risky.length) throw new Error(`application: ${risky.join("; ")}`); }
    if (r.attribution && this.o.publisherKeys) {
      const bad = verifyAttribution(r.attribution, r.id, this.o.publisherKeys[r.attribution.originator.publisherId] ?? {});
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
    // providers reached directly first, then networks, so a provider that qualifies on its own is never labelled as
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
    for (const p of candidates) {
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
    if (r.respondBy) this.timers.push({ at: r.respondBy, kind: "request_deadline", requestId: r.id, providerId: "" });
    const result = { matched: this.matched.get(r.id)!, excluded };
    this.submitted.set(r.id, { hash, result });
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

  private event(type: z.infer<typeof Event>["type"], subject: z.infer<typeof Event>["subject"], data: Record<string, unknown> = {}) {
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

  private deliver(p: Profile, ev: z.infer<typeof Event>, attempt: number) {
    const requestId = this.subjectOf(ev), { why } = this.describe(ev);
    if (!p.delivery.webhook) return this.fallback(p, ev, why);
    // no shared secret to sign with: the webhook can't be used, so the provider is reached by its fallback
    if (!this.o.webhookSecrets[p.institutionId]) { this.deliveries.push({ providerId: p.institutionId, requestId, via: "webhook", status: "no shared secret", at: this.o.now() }); return this.fallback(p, ev, why); }
    const body = JSON.stringify(this.forProvider(ev, p.institutionId));
    const headers = { "content-type": "application/json", ...signWebhook(this.o.webhookSecrets[p.institutionId], ev.id, Math.floor(Date.parse(this.o.now()) / 1000), body) };
    const status = this.o.transport(p.delivery.webhook.url, headers, body);
    const ok = status >= 200 && status < 300;
    this.deliveries.push({ providerId: p.institutionId, requestId, via: "webhook", status: ok ? "delivered" : `failed ${status}`, at: this.o.now() });
    if (ok) return this.acknowledge(p, ev, "webhook");   // a 2xx to a new request is the provider's acknowledgment of it (see events.ts)
    const backoff = this.o.retryBackoffSeconds ?? [60, 300, 900];
    if (attempt < backoff.length) this.timers.push({ at: addSeconds(this.o.now(), backoff[attempt]), kind: "retry", requestId, providerId: p.institutionId, attempt: attempt + 1, event: ev });
    else this.fallback(p, ev, `We couldn't reach your system. ${why}`);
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
  private dispatch(p: Profile, ev: z.infer<typeof Event>): void {
    const route = this.routeFor(p, ev);
    if (route) return this.sendRoute(p, ev, route, 0, 0);
    if (ev.type === "quote_request.created" || ev.type === "contact.released" || ev.type === "application.delivered" || ev.type === "consent.revoked"
      || ev.type === "documents.signed" || ev.type === "signature.declined" || ev.type === "documents.shared" || ev.type === "document.updated"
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
      if (!(c.signing === "rfc9421" && this.o.deliveryKey) && !this.o.webhookSecrets[p.institutionId]) { log("webhook", "no shared secret"); return this.sendRoute(p, ev, route, channel + 1, 0); }
      const body = JSON.stringify(this.forProvider(ev, p.institutionId)), created = Math.floor(Date.parse(this.o.now()) / 1000);
      const headers = c.signing === "rfc9421" && this.o.deliveryKey
        ? signRequest({ method: "POST", path: new URL(c.url).pathname, headers: { "content-type": "application/json", "agent-id": this.o.deliveryKey.agentId, "idempotency-key": ev.id }, body }, this.o.deliveryKey.key, this.o.deliveryKey.kid, created)
        : { "content-type": "application/json", ...signWebhook(this.o.webhookSecrets[p.institutionId], ev.id, created, body) };
      const status = this.o.transport(c.url, headers, body), ok = status >= 200 && status < 300;
      log("webhook", ok ? "delivered" : `failed ${status}`);
      if (ok) return this.acknowledge(p, ev, "webhook");
      const backoff = this.o.retryBackoffSeconds ?? [60, 300, 900];
      if (attempt < backoff.length) { this.timers.push({ at: addSeconds(this.o.now(), backoff[attempt]), kind: "retry", requestId, providerId: p.institutionId, attempt: attempt + 1, event: ev, route: route.key, channel }); return; }
      return this.sendRoute(p, ev, route, channel + 1, 0);
    }
    if (c.kind === "email") {
      const s = r?.scenario;
      // Anonymous details only for quote requests, and only when the provider opted in; otherwise a link.
      const details = c.details === "anonymous_details" && ev.type.startsWith("quote_request.") && s
        ? `\n${[s.vertical, s.purpose, s.geo.state, s.amountCents != null ? `$${(s.amountCents / 100).toLocaleString("en-US")}` : undefined, s.termMonths ? `${s.termMonths} months` : undefined].filter(Boolean).join(", ")}` : "";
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
   * it may sign profiles. It replaces a registry's copy, but never with an older version.
   */
  loadHostedProfile(manifest: z.infer<typeof Manifest>, published: PublishedRecordT): string[] {
    const inst = manifest.publisher.institutionId;
    if (!inst) return ["the manifest doesn't name its institution"];
    if (published.kind !== "provider-profile") return ["not a provider profile"];
    if (published.publisherId !== inst || published.record.institutionId !== inst) return [`the profile isn't ${inst}'s`];
    if (!manifest.recordKeys?.length && !manifest.host) return ["the manifest lists no record keys"];
    const bad = verifyPublished(published, keysFromManifest(manifest.recordKeys ?? []), hostFromManifest(manifest.host), this.o.now());
    if (bad.length) return bad;
    const parsed = ProviderProfile.safeParse(published.record);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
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
  private verifyConsents(consents: z.infer<typeof SignedMandate>[], householdRef: string): Extract<MandateClaimsT, { type: "data_sharing_consent" }>[] | string {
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

  // ---------------------------------------------------------------- the shopper's side

  /**
   * Sets how a request's borrowers are kept informed: each person's email, texts (with their consent), or their own
   * agent's webhook. Replaces any earlier setting. Held by the router; providers never see it.
   */
  setShopperNotifications(input: z.input<typeof ShopperNotifications>): string[] {
    const parsed = ShopperNotifications.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const n = parsed.data, r = this.requests.get(n.requestId);
    if (!r) return ["unknown request"];
    if (r.status === "withdrawn" || r.status === "expired") return [`the request is ${r.status}`];
    this.notifications.set(n.requestId, n);
    this.timers = this.timers.filter((t) => !(t.kind === "shopper_deadline_near" && t.requestId === n.requestId));
    if (r.respondBy && n.on.includes("quote_request.deadline_near")) {
      const at = addSeconds(r.respondBy, -3600);
      if (at > this.o.now()) this.timers.push({ at, kind: "shopper_deadline_near", requestId: n.requestId, providerId: "" });
    }
    return [];
  }

  /** Where a borrower forwards quotes for a request: open until 30 days after its deadline (or its creation). */
  forwardingAddressFor(requestId: string, personId: string): string | undefined {
    const r = this.requests.get(requestId), n = this.notifications.get(requestId);
    if (!r || !n?.recipients.some((x) => x.personId === personId)) return undefined;
    return forwardingAddress(this.o.replySecret, this.o.replyDomain, requestId, personId, this.forwardingExpiry(r));
  }
  private forwardingExpiry(r: Req & { createdAt: string }) { return addSeconds(r.respondBy ?? r.createdAt, 30 * 86400); }
  /** Every forwarding address this router could have issued: each recipient of each request's notices. */
  private *forwardingIssued() {
    for (const [requestId, n] of this.notifications) {
      const r = this.requests.get(requestId);
      if (r) for (const x of n.recipients) yield { requestId, personId: x.personId, expiresAt: this.forwardingExpiry(r) };
    }
  }

  /** The summary borrowers see: quotes shown so far (lenders' and confirmed forwards), and the lowest rate with its APR. */
  private shopperSummary(requestId: string) {
    const rates: { noteRate: number; apr?: number }[] = [];
    for (const resp of this.visibleResponses(requestId)) for (const q of resp.quotes) {
      const d = q.detail as { noteRate?: number; apr?: number };
      if (typeof d.noteRate === "number") rates.push({ noteRate: d.noteRate, apr: d.apr });
    }
    for (const f of this.forwarded.get(requestId) ?? []) if (f.status === "confirmed" && f.extracted.noteRate != null) rates.push({ noteRate: f.extracted.noteRate, apr: f.extracted.apr });
    const quotes = this.visibleResponses(requestId).filter((x) => x.status === "quoted").length + (this.forwarded.get(requestId) ?? []).filter((f) => f.status === "confirmed").length;
    const lowest = rates.sort((a, b) => a.noteRate - b.noteRate || (a.apr ?? 99) - (b.apr ?? 99))[0];
    return { quotes, lowest };
  }

  /** Tells a request's borrowers (or one of them) about an event, on each of their channels. */
  private tellShopper(type: ShopperEvent, requestId: string, extra: { lender?: string; minutesLeft?: number; step?: string; onlyPersonId?: string; onlyPersonIds?: string[] } = {}) {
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

  private sendShopperWebhook(url: string, body: string, id: string, attempt: number, requestId: string) {
    const created = Math.floor(Date.parse(this.o.now()) / 1000);
    const headers = this.o.deliveryKey
      ? signRequest({ method: "POST", path: new URL(url).pathname, headers: { "content-type": "application/json", "agent-id": this.o.deliveryKey.agentId, "idempotency-key": id }, body }, this.o.deliveryKey.key, this.o.deliveryKey.kid, created)
      : { "content-type": "application/json", "idempotency-key": id };
    const status = this.o.transport(url, headers, body);
    if (status >= 200 && status < 300) return;
    const backoff = this.o.retryBackoffSeconds ?? [60, 300, 900];
    if (attempt < backoff.length) this.timers.push({ at: addSeconds(this.o.now(), backoff[attempt]), kind: "shopper_webhook", requestId, providerId: "", attempt: attempt + 1, webhook: { url, body, id } });
  }

  /**
   * A quote a borrower forwarded: an email to the request's forwarding address, or a text from one of their numbers.
   * It must come from an address or number the borrower listed. The lender is named only when the original email's
   * DKIM domain matches an institution's domain (or its manifest host); otherwise it's unverified. It's kept as received
   * until the borrower confirms what was read.
   */
  receiveForward(input: { via: "email" | "sms"; to?: string; from: string; text: string; attachments?: string[];
    original?: { fromName?: string; fromDomain?: string; dkimDomain?: string | null }; requestId?: string; personId?: string }): string[] {
    const now = this.o.now();
    const bound = input.via === "email" ? (input.to ? verifyForwardingAddress(this.o.replySecret, input.to, now, this.forwardingIssued()) : null)
      : input.requestId && input.personId ? { requestId: input.requestId, personId: input.personId } : null;
    if (!bound) return ["not a valid forwarding address"];
    const r = this.requests.get(bound.requestId), n = this.notifications.get(bound.requestId);
    if (!r || r.status === "withdrawn") return [`the request is ${r?.status ?? "unknown"}`];
    const who = n?.recipients.find((x) => x.personId === bound.personId);
    if (!who) return ["that person isn't on the request"];
    const from = input.via === "email" ? input.from.toLowerCase() : input.from;
    const allowed = new Set([...who.channels.flatMap((c) => (c.kind === "webhook" ? [] : [c.kind === "email" ? c.to.toLowerCase() : c.to])), ...who.forwardFrom.map((x) => (x.includes("@") ? x.toLowerCase() : x))]);
    if (!allowed.has(from)) return [`${input.from} isn't one of this person's addresses or numbers`];
    const dkim = input.original?.dkimDomain?.toLowerCase();
    const inst = dkim ? [...this.institutions.values()].find((i) => [i.domain, i.manifestHost].some((d) => d && (dkim === d || dkim.endsWith(`.${d}`)))) : undefined;
    const list = this.forwarded.get(bound.requestId) ?? [];
    const read = (input.attachments ?? []).map((ref) => ({ ref, info: this.o.readDocument?.(ref) }));
    const le = read.find((x) => x.info?.kind === "loan_estimate")?.info;
    const fromText = parseEmailReply(input.text);
    const extracted = le ? Object.fromEntries(Object.entries({ ...fromText, noteRate: le.noteRate ?? fromText.noteRate, apr: le.apr ?? fromText.apr, discountPoints: le.discountPoints ?? fromText.discountPoints, lockDays: le.lockDays ?? fromText.lockDays }).filter(([, v]) => v != null)) : fromText;
    // a verified lender's Loan Estimate belongs with the application the household shared with that lender, if there is one
    const applicationId = le && inst ? [...this.shared.entries()].find(([k, s]) => k.endsWith(`|${inst.id}`) && !s.revokedAt && !!r.scenario.householdRef && s.application.householdRef === r.scenario.householdRef)?.[1].application.id : undefined;   // only an application of this request's own household
    const fq = ForwardedQuote.parse({ id: `${bound.requestId}-fwd-${list.length + 1}`, requestId: bound.requestId, personId: bound.personId, via: input.via, from: input.from, receivedAt: now,
      lender: { verified: !!inst, ...(inst ? { institutionId: inst.id } : {}), ...((dkim ?? input.original?.fromDomain) ? { domain: (dkim ?? input.original!.fromDomain!).toLowerCase() } : {}),
        ...(input.original?.fromName ? { name: input.original.fromName } : {}) },
      extracted, documents: read.map((x) => ({ ref: x.ref, kind: x.info?.kind ?? "other" })), ...(applicationId ? { applicationId } : {}), status: "received" });
    this.forwarded.set(bound.requestId, [...list, fq]);
    this.tellShopper("forward.received", bound.requestId, { lender: inst?.legalName ?? input.original?.fromName ?? fq.lender.domain, onlyPersonId: bound.personId });
    return [];
  }

  /** A borrower on the request confirms what was read from a forwarded quote (correcting it if needed); then it's compared. */
  confirmForwarded(requestId: string, id: string, personId: string, corrected?: ForwardedQuoteT["extracted"]): string[] {
    const f = (this.forwarded.get(requestId) ?? []).find((x) => x.id === id);
    if (!f || f.status !== "received") return ["no forwarded quote waiting for confirmation"];
    if (!this.notifications.get(requestId)?.recipients.some((x) => x.personId === personId)) return ["that person isn't on the request"];
    if (corrected) {   // a correction is the same four figures, checked, never an arbitrary object
      const c = ForwardedQuote.shape.extracted.strict().safeParse(corrected);
      if (!c.success) return c.error.issues.map((i) => `corrected.${i.path.join(".")}: ${i.message}`);
      f.extracted = c.data;
    }
    if (f.extracted.noteRate == null) return ["say the rate before it's compared"];
    f.status = "confirmed"; f.confirmedAt = this.o.now();
    return [];
  }

  // ---------------------------------------------------------------- prequalification, preapproval, letters

  /**
   * The shopper asks a provider to prequalify (or preapprove) the borrowers. Each person shares their data with a
   * data-sharing consent naming the provider and this prequalification, and authorizes any credit pull with their own
   * credit_authorization (a hard pull with the person present). The provider gets prequalification.requested with a
   * link; the data is fetched through the API under the consents, never sent in the event.
   */
  requestPrequalification(ask: { id: string; providerId: string; householdRef: string; people: string[]; level: "prequalified" | "preapproved"; requestId?: string },
    consents: z.infer<typeof SignedMandate>[]): string[] {
    const p = this.profiles.get(ask.providerId);
    if (!p) return [`${ask.providerId} has no profile`];
    if (this.prequalAsks.has(ask.id) || this.prequalifications.has(ask.id)) return ["a prequalification with that id exists"];
    if (!this.liveKeyring()) return ["no person keys to verify consent"];
    const shares: Extract<MandateClaimsT, { type: "data_sharing_consent" }>[] = [], pulls: Record<string, "soft" | "hard" | undefined> = {};
    for (const m of consents) {
      const v = this.check(m);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["data_sharing_consent", "credit_authorization"], ask.householdRef, this.o.now()).map((x) => x.content);
      if (basics.length) return basics;
      if (this.revokedMandates.has(c.id)) return ["that consent was withdrawn"];
      if (c.type === "data_sharing_consent") {
        if (c.providerId !== ask.providerId || c.prequalificationId !== ask.id) return [`${c.personId}'s consent names a different provider or prequalification`];
        { const taken = this.claimConsent(c); if (taken) return [taken]; } shares.push(c);
      } else if (c.type === "credit_authorization") {
        if (c.providerId !== ask.providerId || (c.prequalificationId && c.prequalificationId !== ask.id)) return [`${c.personId}'s credit authorization names a different provider or prequalification`];
        if (c.pull === "hard" && !c.humanPresent) return [`a hard pull needs ${c.personId} present`];
        pulls[c.personId] = c.pull === "hard" || pulls[c.personId] === "hard" ? "hard" : "soft";
        { const taken = this.claimConsent(c); if (taken) return [taken]; } this.creditAuths.set(c.id, c);
      }
    }
    const missing = ask.people.filter((x) => !shares.some((c) => c.personId === x));
    if (missing.length) return [`${missing.join(", ")} hasn't consented to sharing their data for this`];
    if (ask.level === "preapproved" && ask.people.some((x) => !pulls[x])) return ["a preapproval needs each borrower to authorize a credit pull"];
    this.prequalAsks.set(ask.id, { ...ask, pulls, consentIds: shares.map((c) => c.id), askedAt: this.o.now() });
    this.dispatch(p, this.event("prequalification.requested", { providerId: ask.providerId, ...(ask.requestId ? { requestId: ask.requestId } : {}) },
      { prequalificationId: ask.id, level: ask.level, borrowers: ask.people.length, fetch: `${this.o.portalUrl}/prequalifications/${encodeURIComponent(ask.id)}` }));
    return [];
  }

  /**
   * The provider issues the prequalification (or preapproval) it was asked for, at the level asked or lower. Its basis
   * can't claim a credit pull the borrowers didn't authorize. The shopper is told.
   */
  issuePrequalification(input: z.input<typeof Prequalification>): string[] {
    const parsed = Prequalification.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const q = parsed.data, ask = this.prequalAsks.get(q.id);
    if (!ask) return ["no prequalification was asked for with that id"];
    if (ask.providerId !== q.providerId || ask.householdRef !== q.householdRef) return ["it isn't the prequalification asked of this provider"];
    if (q.people.some((x) => !ask.people.includes(x))) return ["it covers someone who didn't ask"];
    if (ask.level === "prequalified" && q.level === "preapproved") return ["a prequalification was asked for, not a preapproval"];
    if (q.basis.credit === "hard_pull" && q.people.some((x) => ask.pulls[x] !== "hard")) return ["a hard pull wasn't authorized by every borrower"];
    if (q.basis.credit === "soft_pull" && q.people.some((x) => !ask.pulls[x])) return ["a credit pull wasn't authorized by every borrower"];
    this.prequalifications.set(q.id, q);
    this.prequalAsks.delete(q.id);
    if (q.requestId) this.tellShopper("prequalification.issued", q.requestId, { lender: this.institutions.get(q.providerId)?.legalName, onlyPersonIds: q.people });
    return [];
  }

  /** The provider withdraws a prequalification (credit changed, say); letters from it stop fitting it. */
  withdrawPrequalification(id: string, providerId: string): string[] {
    const q = this.prequalifications.get(id);
    if (!q || q.providerId !== providerId) return ["no such prequalification from this provider"];
    q.status = "withdrawn";
    return [];
  }

  /**
   * The shopper asks for a letter for one offer: a property (or to be determined) and a price, with a loan amount, up
   * to what they're approved for. The provider gets letter.requested.
   */
  requestLetter(letterId: string, prequalificationId: string, offer: { purchasePriceCents: number; loanAmountCents: number; property: unknown }, householdRef?: string): string[] {
    const q = this.prequalifications.get(prequalificationId);
    if (!q) return ["no such prequalification"];
    if (q.status !== "active" || q.expiresAt <= this.o.now()) return [`the prequalification is ${q.status === "active" ? "expired" : q.status}`];
    if (offer.loanAmountCents > q.maxLoanAmountCents) return ["the loan amount is over what's approved"];
    if (q.maxPurchasePriceCents != null && offer.purchasePriceCents > q.maxPurchasePriceCents) return ["the price is over what's approved"];
    if (offer.loanAmountCents > offer.purchasePriceCents) return ["the loan can't exceed the price"];
    // a letter id is one letter: an ask can't replace another prequalification's, or one already issued
    if (this.letters.has(letterId)) return [`letter ${letterId} has already been issued`];
    const asked = this.letterAsks.get(letterId);
    if (asked && asked.prequalificationId !== prequalificationId) return [`letter ${letterId} was asked for under another prequalification`];
    if (householdRef !== undefined && q.householdRef !== householdRef) return ["the prequalification is another household's"];
    this.letterAsks.set(letterId, { prequalificationId, ...offer, askedAt: this.o.now() });
    const p = this.profiles.get(q.providerId);
    if (p) this.dispatch(p, this.event("letter.requested", { providerId: q.providerId }, { letterId, prequalificationId, purchasePriceCents: offer.purchasePriceCents, loanAmountCents: offer.loanAmountCents }));
    return [];
  }

  /**
   * The provider issues a signed letter: it verifies against the provider's keys (or its managed host's, where the
   * host may sign letters), matches what was asked, and fits the prequalification. The shopper is told.
   */
  issueLetter(input: z.input<typeof PrequalLetter>): string[] {
    const parsed = PrequalLetter.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const l = parsed.data, ask = this.letterAsks.get(l.id), q = this.prequalifications.get(l.prequalificationId);
    if (!ask || ask.prequalificationId !== l.prequalificationId) return ["no letter was asked for with that id"];
    if (!q) return ["no such prequalification"];
    const k = this.o.providerKeys?.[l.providerId];
    if (!k) return [`no keys on file for ${l.providerId}`];
    const issues = [...verifyLetter(l, k.keys, k.host, this.o.now()), ...letterFitsIssues(l, q, this.o.now())];
    if (l.purchasePriceCents !== ask.purchasePriceCents || l.loanAmountCents !== ask.loanAmountCents) issues.push("the letter's amounts aren't the ones asked for");
    if (issues.length) return issues;
    this.letters.set(l.id, l);
    this.letterAsks.delete(l.id);
    if (q.requestId) this.tellShopper("letter.issued", q.requestId, { lender: l.lender.name, onlyPersonIds: q.people });
    return [];
  }

  // ---------------------------------------------------------------- underwriting

  /** The provider an application was shared with, if it was (and still is). */
  private sharedWith(applicationId: string, providerId: string) {
    const s = this.shared.get(`${applicationId}|${providerId}`);
    return s && !s.revokedAt ? s : undefined;
  }

  /** A borrower authorizes a provider to pull their credit (credit_authorization; a hard pull with the person present). */
  authorizeCredit(mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify the authorization"];
    const v = this.check(mandate);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["credit_authorization"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "credit_authorization") return problems;
    if (c.pull === "hard" && !c.humanPresent) return ["a hard pull needs the person present"];
    { const taken = this.claimConsent(c); if (taken) return [taken]; } this.creditAuths.set(c.id, c);
    return [];
  }

  /**
   * A provider records a credit report it pulled. Each person on it needs their own authorization among the report's,
   * for this provider, covering the pull (a hard pull needs a hard authorization), unexpired and unwithdrawn when pulled,
   * and for this application or prequalification. The household can list every pull (creditInquiries).
   */
  recordCreditReport(input: z.input<typeof CreditReport>): string[] {
    const parsed = CreditReport.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const r = parsed.data, problems: string[] = [];
    if (r.applicationId && !this.sharedWith(r.applicationId, r.providerId)) return [`${r.applicationId} wasn't shared with ${r.providerId}`];
    { const taken = this.takenBy(this.creditReports, r.id, r.providerId, r.applicationId); if (taken) return [taken]; }
    if (r.prequalificationId && !this.prequalifications.has(r.prequalificationId) && !this.prequalAsks.has(r.prequalificationId)) return ["no such prequalification"];
    for (const person of r.people) {
      const ok = r.authorizationIds.map((id) => this.creditAuths.get(id)).some((a) => a && a.personId === person && a.providerId === r.providerId && !this.revokedMandates.has(a.id)
        && (r.pull === "soft" || a.pull === "hard") && Date.parse(a.issuedAt) <= Date.parse(r.pulledAt) && Date.parse(r.pulledAt) < Date.parse(a.expiresAt)
        && (!a.applicationId || a.applicationId === r.applicationId) && (!a.prequalificationId || a.prequalificationId === r.prequalificationId));
      if (!ok) problems.push(`${person} didn't authorize a ${r.pull} pull by ${r.providerId} for this`);
    }
    if (problems.length) return problems;
    this.creditReports.set(r.id, r);
    this.audit(r.providerId, "credit_pulled", { ...(r.applicationId ? { applicationId: r.applicationId } : {}), actor: { role: "provider", id: r.providerId }, refs: { reportId: r.id, pull: r.pull, pulledAt: r.pulledAt, authorizations: r.authorizationIds.join(" ") } });
    return [];
  }

  /** Every credit pull on a household's people, for them to see. */
  creditInquiries(householdRef: string) {
    const people = new Set([...this.creditAuths.values()].filter((a) => a.subject === householdRef).map((a) => a.personId));
    return [...this.creditReports.values()].filter((r) => r.people.some((p) => people.has(p))).map((r) => ({ id: r.id, providerId: r.providerId, pull: r.pull, bureaus: r.bureaus, pulledAt: r.pulledAt, people: r.people }));
  }

  /** A provider records how it verified something about a borrower on an application shared with it, under that borrower's consent. */
  recordVerification(input: z.input<typeof Verification>): string[] {
    const parsed = Verification.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const v = parsed.data, s = this.sharedWith(v.applicationId, v.providerId);
    if (!s) return [`${v.applicationId} wasn't shared with ${v.providerId}`];
    { const taken = this.takenBy(this.verifications, v.id, v.providerId, v.applicationId); if (taken) return [taken]; }
    if (s.application.applicants && !s.application.applicants.some((a) => a.personId === v.personId)) return [`${v.personId} isn't an applicant`];
    if (s.application.applicants && !s.consentIds.some((id) => this.consentBy.get(id) === v.personId)) return [`${v.personId} hasn't consented to sharing their data with ${v.providerId}`];
    this.verifications.set(v.id, v);
    return [];
  }

  /** Automated underwriting findings for an application shared with the provider; each run numbered after the last for that system. */
  recordFindings(input: z.input<typeof UnderwritingFindings>): string[] {
    const parsed = UnderwritingFindings.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const f = parsed.data;
    if (!this.sharedWith(f.applicationId, f.providerId)) return [`${f.applicationId} wasn't shared with ${f.providerId}`];
    { const taken = this.takenBy(this.findings, f.id, f.providerId, f.applicationId); if (taken) return [taken]; }
    const last = Math.max(0, ...[...this.findings.values()].filter((x) => x.applicationId === f.applicationId && x.system === f.system).map((x) => x.submission));
    if (f.submission !== last + 1) return [`the next ${f.system} submission is ${last + 1}`];
    this.findings.set(f.id, f);
    return [];
  }

  /** Problems with conditions that say they came from automated underwriting: the findings exist, for this application, with that condition. */
  conditionSourceIssues(applicationId: string, conditions: { key: string; source?: { kind: string; findingsId?: string; conditionKey?: string } }[]): string[] {
    return conditions.filter((c) => c.source?.kind === "automated_underwriting").flatMap((c) => {
      const f = this.findings.get(c.source!.findingsId!);
      if (!f || f.applicationId !== applicationId) return [`${c.key} points to findings this application doesn't have`];
      return f.conditions.some((x) => x.key === c.source!.conditionKey) ? [] : [`${c.key} points to a condition the findings don't raise`];
    });
  }

  /**
   * The provider records the appraisal's progress. An electronic copy names E-SIGN consents the borrowers gave this
   * provider. Ordering and receiving it are transaction milestones.
   */
  updateAppraisal(input: z.input<typeof Appraisal>): string[] {
    const parsed = Appraisal.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const a = parsed.data;
    if (!this.sharedWith(a.applicationId, a.providerId)) return [`${a.applicationId} wasn't shared with ${a.providerId}`];
    { const taken = this.takenBy(this.appraisals, a.id, a.providerId, a.applicationId); if (taken) return [taken]; }
    if (a.copyDelivered?.method === "electronic" && a.copyDelivered.esignConsentIds!.some((id) => this.esignConsents.get(id)?.providerId !== a.providerId))
      return ["an electronic copy goes only under E-SIGN consents the borrowers gave this provider, still in force"];
    const prev = this.appraisals.get(a.id);
    this.appraisals.set(a.id, a);
    if (a.status === "ordered" && !prev) this.milestoneFor(a.applicationId, "appraisal_ordered", "provider");
    if (["received", "reviewed"].includes(a.status) && !["received", "reviewed"].includes(prev?.status ?? "")) this.milestoneFor(a.applicationId, "appraisal_received", "provider");
    return [];
  }

  /** Adds a milestone to every transaction using an application, and tells the borrowers. */
  private milestoneFor(applicationId: string, kind: (typeof MILESTONES)[number], by: "shopper" | "provider" | "participant") {
    for (const t of this.transactions.values()) if (t.applicationId === applicationId) {
      this.addMilestone(t.id, kind, by);
      if (t.requestId) this.tellShopper("application.status_changed", t.requestId, { step: kind.replace(/_/g, " "), onlyPersonIds: t.buyers.map((b) => b.personId) });
    }
  }

  /**
   * The provider reports an application's status (processing, submitted to underwriting, conditionally approved, clear
   * to close, closing scheduled, closed, funded...). Statuses that are transaction milestones become milestones.
   */
  updateApplicationStatus(applicationId: string, providerId: string, status: z.infer<typeof ApplicationStatus>): string[] {
    if (!ApplicationStatus.safeParse(status).success) return [`${status} isn't an application status`];
    if (!this.sharedWith(applicationId, providerId)) return [`${applicationId} wasn't shared with ${providerId}`];
    this.applicationStatus.set(applicationId, [...(this.applicationStatus.get(applicationId) ?? []), { status, at: this.o.now(), providerId }]);
    this.audit(providerId, "status_changed", { applicationId, actor: { role: "provider", id: providerId }, refs: { status } });
    const asMilestone = ({ submitted_to_underwriting: "application_submitted", conditionally_approved: "conditionally_approved", clear_to_close: "clear_to_close",
      closing_scheduled: "closing_scheduled", closed: "closed", funded: "funded" } as Record<string, (typeof MILESTONES)[number]>)[status];
    if (asMilestone) this.milestoneFor(applicationId, asMilestone, "provider");
    return [];
  }

  /** The provider records a lock the borrower accepted. */
  recordLock(input: z.input<typeof RateLock>): string[] {
    const parsed = RateLock.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const l = parsed.data;
    if (l.applicationId && !this.sharedWith(l.applicationId, l.providerId)) return [`${l.applicationId} wasn't shared with ${l.providerId}`];
    { const taken = this.takenBy(this.locks, l.id, l.providerId, l.applicationId); if (taken) return [taken]; }
    // one live lock per application, as the shopper's side holds: a loan closes on one rate
    const now = this.o.now(), live = l.applicationId && l.status === "active" ? [...this.locks.values()].find((x) => x.id !== l.id && x.applicationId === l.applicationId && x.status === "active" && Date.parse(x.expiresAt) > Date.parse(now)) : undefined;
    if (live) return [`${l.applicationId} already has a live lock (${live.id}, until ${live.expiresAt}): record its expiry or cancellation first`];
    this.locks.set(l.id, l);
    this.audit(l.providerId, "lock_recorded", { ...(l.applicationId ? { applicationId: l.applicationId } : {}), actor: { role: "provider", id: l.providerId }, refs: { lockId: l.id, noteRate: l.noteRate, expiresAt: l.expiresAt } });
    return [];
  }

  /**
   * A change to a lock. One that costs the borrower, moves points, or changes the rate (an extension with a fee, a
   * float-down, a relock) needs a borrower's lock_change mandate with exactly those terms; a free extension doesn't.
   * Expiry and cancellation are recorded as they happen.
   */
  changeLock(lockId: string, providerId: string, change: RateLockT["changes"][number], mandate?: z.infer<typeof SignedMandate>, householdRef?: string): string[] {
    const l = this.locks.get(lockId);
    if (!l || l.providerId !== providerId) return ["no such lock from this provider"];
    if (l.status !== "active") return [`the lock is ${l.status}`];
    const needsConsent = (change.costCents ?? 0) > 0 || (change.pointsChange ?? 0) !== 0 || change.noteRate != null;
    if (["extended", "relocked"].includes(change.kind) && !change.expiresAt) return [`a ${change.kind} lock has a new expiry`];
    if (needsConsent) {
      if (!mandate || !householdRef || !this.liveKeyring()) return ["this change costs the borrower or changes the rate: it needs their lock_change mandate"];
      const v = this.check(mandate, providerId);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["lock_change"], householdRef, this.o.now()).map((m) => m.content);
      if (basics.length || c.type !== "lock_change") return basics;
      if (this.spentMandates.has(c.id)) return ["that lock change mandate was already used"];
      if (c.lockId !== lockId || c.change !== change.kind || c.newExpiresAt !== change.expiresAt || c.noteRate !== change.noteRate || (c.costCents ?? 0) !== (change.costCents ?? 0) || (c.pointsChange ?? 0) !== (change.pointsChange ?? 0))
        return ["the borrower agreed to different terms"];
      change = { ...change, mandateId: c.id };
      this.spentMandates.add(c.id);
    }
    l.changes.push({ ...change, at: change.at ?? this.o.now() });
    if (change.expiresAt) l.expiresAt = change.expiresAt;
    if (change.noteRate != null) l.noteRate = change.noteRate;
    if (change.kind === "expired") l.status = "expired";
    if (change.kind === "cancelled") l.status = "cancelled";
    this.audit(providerId, "lock_changed", { ...(l.applicationId ? { applicationId: l.applicationId } : {}), actor: { role: "provider", id: providerId }, refs: { lockId, change: change.kind, ...(change.mandateId ? { mandateId: change.mandateId } : {}) } });
    return [];
  }

  /** Everything the borrowers can see about where their application is. */
  /**
   * A record id already held by another provider, or used for another application, can't be taken over by writing a
   * record with the same id: the second writer would replace the first's record. Undefined when the id is free or the
   * caller's own record for the same application.
   */
  private takenBy(map: Map<string, { providerId: string; applicationId?: string }>, id: string, providerId: string, applicationId?: string): string | undefined {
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

  underwritingView(applicationId: string) {
    const t = [...this.transactions.values()].find((x) => x.applicationId === applicationId);
    return {
      applicationId, status: this.applicationStatus.get(applicationId)?.at(-1)?.status, statusHistory: this.applicationStatus.get(applicationId) ?? [],
      creditReports: [...this.creditReports.values()].filter((r) => r.applicationId === applicationId).map((r) => ({ id: r.id, pull: r.pull, bureaus: r.bureaus, pulledAt: r.pulledAt })),
      verifications: [...this.verifications.values()].filter((v) => v.applicationId === applicationId).map((v) => ({ personId: v.personId, kind: v.kind, method: v.method, result: v.result, verifiedAt: v.verifiedAt })),
      findings: [...this.findings.values()].filter((f) => f.applicationId === applicationId).map((f) => ({ system: f.system, submission: f.submission, recommendation: f.recommendation, conditions: f.conditions.length })),
      appraisals: [...this.appraisals.values()].filter((a) => a.applicationId === applicationId).map((a) => ({ id: a.id, kind: a.kind, status: a.status, copyDelivered: a.copyDelivered ?? null, copy: appraisalCopyDue(a, t?.contract?.closingDate) })),
      // a lock past its expiry with nothing recorded since reads as expired; the record keeps "active", so a relock or
      // extension can still be recorded against it
      locks: [...this.locks.values()].filter((l) => l.applicationId === applicationId)
        .map((l) => (l.status === "active" && Date.parse(l.expiresAt) <= Date.parse(this.o.now()) ? { ...l, status: "expired" as const, expiredBy: "time" as const } : l)),
    };
  }

  // ---------------------------------------------------------------- person keys

  /** The keys mandates are checked against: those configured, plus every binding valid now. Undefined if there are none. */
  private liveKeyring(): Record<string, KeyObject | PersonKey | HostKey> | undefined {
    const now = this.o.now();
    // a host key outside its validity window (retired, or reported compromised) attests nothing
    const hosts = Object.entries(this.o.attestingHosts ?? {}).flatMap(([host, keys]) => Object.entries(keys).flatMap(([kid, k]) => { const key = k instanceof KeyObject ? k : k.key; return key instanceof KeyObject && !windowIssue(k, kid, now) ? [[kid, { key, host, kind: "host" as const }]] : []; }));   // consents are ES256
    const live = [...this.keyBindings.values()].filter((b) => !(b.revokedAt && b.revokedAt <= now) && !(b.validUntil && b.validUntil <= now)
      && ![...this.keyBindings.values()].some((x) => x.supersedes === b.id && !(x.revokedAt && x.revokedAt <= now)));
    if (!this.o.personKeys && !live.length && !hosts.length) return undefined;
    return { ...(this.o.personKeys ?? {}), ...Object.fromEntries(live.map(personKeyFromBinding)), ...Object.fromEntries(hosts) };
  }

  /**
   * Verifies a consent (a person-key signature, a passkey, or a host's attestation). A host-attested one must also meet
   * the provider's minimum assurance for that kind of consent; it's logged for the person to see, and the person is told
   * on every channel, so consents recorded by a breached host can't go unnoticed.
   */
  /** Verifies a mandate; `forProvider` names the provider it's for when its claims don't (a lock change, a signature). */
  private check(m: z.infer<typeof SignedMandate>, forProvider?: string): ReturnType<typeof verifyMandate> {
    const v = verifyMandate(m, this.liveKeyring() ?? {});
    if (!v.ok || v.assurance !== "host_attested") return v;
    const providerId = (v.claims as { providerId?: string }).providerId ?? forProvider;
    const c = v.claims as { type: string; ssn?: boolean; transactions?: unknown; pull?: string };
    const keys = [c.type, ...(c.ssn ? ["ssn"] : []), ...(c.transactions ? ["transactions"] : []), ...(c.type === "credit_authorization" && c.pull === "hard" ? ["hard_pull"] : [])];
    const levels = ["email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"];
    for (const k of keys) {
      const min = providerId ? this.profiles.get(providerId)?.minimumAssurance?.[k] : undefined;
      if (!min || min === "host_attested") continue;
      const what = k.replace(/_/g, " ");
      if (min === "person_key") return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires the person's own key (a passkey or wallet) for ${what}.` }) };
      if (min.verifiedAtLeast && levels.indexOf(v.attestation!.verifiedBy) < levels.indexOf(min.verifiedAtLeast)) return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires the person verified at least by ${min.verifiedAtLeast.replace(/_/g, " ")} for ${what}.` }) };
      // a step-up is fresh: within STEP_UP_WINDOW_MINUTES before the attested action, not any step-up at all
      const gap = v.attestation!.stepUp ? (Date.parse(v.attestation!.at) - Date.parse(v.attestation!.stepUp.at)) / 60000 : Infinity;
      if (min.stepUp && !(gap >= 0 && gap <= STEP_UP_WINDOW_MINUTES)) return { ok: false, message: msg("mandate.scope_mismatch", { content: `${providerId} requires a fresh authentication (step-up) for ${what}.` }) };
    }
    if (!this.consentLog.some((x) => x.consentId === v.claims.id)) {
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
  private alertChannels = new Map<string, { kind: string; to: string }[]>();
  /**
   * Where a person's security alerts go (a new or removed signing key, a consent recorded for them), set by their own
   * household's agent or by the enroller when they sign in. Replaces any earlier setting for that person.
   */
  setAlertChannels(personId: string, householdRef: string, channels: z.input<typeof ShopperChannel>[]): string[] {
    const parsed = z.array(ShopperChannel).min(1).safeParse(channels);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    this.alertChannels.set(`${householdRef}|${personId}`, parsed.data.map((c) => ({ kind: c.kind, to: c.kind === "webhook" ? c.url : c.to })));
    return [];
  }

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

  /** A security alert to a person, at once, on every channel they have (texts still honour STOP; a text can have its own wording). */
  private alertPerson(personId: string, householdRef: string, subject: string, body: string, smsBody = body) {
    const now = this.o.now();
    for (const c of this.channelsOf(personId, householdRef)) {
      if (c.kind === "sms" && this.textOptOuts.has(c.to)) continue;
      if (c.kind === "webhook") { const id = `key_${String(++this.seq).padStart(6, "0")}`; this.sendShopperWebhook(c.to, JSON.stringify({ id, type: "person_key.changed", occurredAt: now, personId, subject, body }), id, 0, personId); }
      else this.o.notify(c.kind as "email" | "sms", c.to, subject, c.kind === "sms" ? smsBody : body);
      this.keyAlerts.push({ personId, kind: c.kind, to: c.to, at: now, body: c.kind === "sms" ? smsBody : body });
    }
  }

  /**
   * An enroller registers a person-key binding (signed with a key its domain lists), or revokes one by sending it again
   * with revokedAt. A key already bound to someone else is refused. The person is told at once on every channel: a new
   * key ("if this wasn't you...") or a removed one.
   */
  registerKeyBinding(input: z.input<typeof PersonKeyBinding>): string[] {
    const parsed = PersonKeyBinding.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const b = parsed.data, keys = this.o.enrollerKeys?.[b.enroller.domain];
    const issues = verifyKeyBinding(b, keys, undefined, this.o.now());
    if (issues.length) return issues;
    const prev = this.keyBindings.get(b.id);
    if (b.revokedAt) {
      // A revocation is the same binding with revokedAt added, from the same enroller: it can't carry another key or household.
      const same = (x: PersonKeyBindingT) => canonicalHash({ ...x, revokedAt: undefined, signature: undefined });
      if (!prev || same(prev) !== same(b) || prev.enroller.domain !== b.enroller.domain) return ["no such binding to revoke"];
      if (Date.parse(b.revokedAt) > Date.parse(this.o.now()) + 5 * 60_000) return ["a revocation takes effect when it's sent: revokedAt can't be in the future"];
      this.keyBindings.set(b.id, b);
      this.alertPerson(b.personId, b.householdRef, "A signing key was removed from your account", `${b.enroller.name} removed a signing key (${b.key.format === "webauthn-es256" ? "a passkey" : "a key"}) from your account. It can't sign anything for you now.`);
      return [];
    }
    if (prev) return ["a binding with that id exists; a new one supersedes it"];
    const clash = [...this.keyBindings.values()].find((x) => x.key.kid === b.key.kid && x.personId !== b.personId && !x.revokedAt);
    if (clash) return ["that key is already bound to someone else"];
    if (b.supersedes && this.keyBindings.get(b.supersedes)?.personId !== b.personId) return ["it supersedes a binding of someone else's"];
    this.keyBindings.set(b.id, b);
    this.alertPerson(b.personId, b.householdRef, "A new signing key was added to your account",
      `${b.enroller.name} added a ${b.key.format === "webauthn-es256" ? "passkey" : "signing key"} that can sign consents for you (identity check: ${b.identityCheck.level.replace(/_/g, " ")}). If this wasn't you, contact ${b.enroller.name} at once, at a number you already have.`);
    return [];
  }

  // ---------------------------------------------------------------- watches

  /** Products a scenario isn't ruled out of now (eligible, or eligible pending details), of its own family: what routing matches on too. */
  private eligibleFor(scenario: RateWatchT["scenario"]): Set<string> {
    const s = scenario as never;
    const list = scenario.family === "deposit" ? this.depositProducts.filter((p) => screenDepositProduct(p, { scenario: s }).decision !== "ineligible").map((p) => p.id)
      : this.products.filter((p) => screenFinancingProduct(p, { scenario: s }).decision !== "ineligible").map((p) => p.id);
    return new Set(list);
  }

  /** Who set each watch (the caller's subject), when the caller said: a watch names no owner, so the router keeps it. */
  private watchOwners = new Map<string, string>();

  /**
   * A shopper sets a watch: a threshold on a rate, APY, payment or premium, or eligibility, for an anonymous scenario.
   * `owner` is who is setting it (the caller's subject): only they can then change its status through setWatchStatus.
   */
  createWatch(input: z.input<typeof RateWatch>, owner?: string): string[] {
    const parsed = RateWatch.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    // the router's clock, not the caller's, starts the watch: the year a watch may last is counted from now
    const now = this.o.now(), w = { ...parsed.data, createdAt: now, status: "active" as const };
    if (this.watches.has(w.id)) return ["a watch with that id exists"];
    if (!(w.expiresAt > now)) return ["expiresAt: a watch expires after now"];
    if (Date.parse(w.expiresAt) - Date.parse(now) > 366 * 86400_000) return ["expiresAt: a watch lasts at most a year from now; renew it"];
    this.watches.set(w.id, w);
    if (owner !== undefined) this.watchOwners.set(w.id, owner);
    if (w.watch.kind === "eligibility") this.watchEligible.set(w.id, this.eligibleFor(w.scenario));
    return [];
  }

  /**
   * Pause, resume, or stop a watch. With `by` (the caller's subject), only whoever set it may: a watch set without an
   * owner can then be changed only by a caller that names none (the watch's own signed link, say).
   */
  setWatchStatus(id: string, status: "active" | "paused" | "cancelled", by?: string): string[] {
    const w = this.watches.get(id);
    if (!w) return ["unknown watch"];
    if (by !== undefined && this.watchOwners.get(id) !== by) return [WATCH_NOT_YOURS];
    if (w.status === "expired" || w.status === "cancelled") return [`the watch is ${w.status}`];
    w.status = status;
    return [];
  }

  private watchSeen = new Set<string>();   // watch|observation hash: alerted (or kept for a digest) already
  private watchLive(w: RateWatchT) {
    if (w.status === "active" && w.expiresAt <= this.o.now()) w.status = "expired";
    return w.status === "active";
  }

  /** Sends a watch's alert on each of its channels: texts respect STOP and quiet hours; webhooks carry the whole alert. */
  private sendWatch(w: RateWatchT, subject: string, body: string, payload: Record<string, unknown>) {
    const now = this.o.now();
    for (const c of w.channels) {
      if (c.kind === "email") { this.o.notify("email", c.to, subject, body); this.watchSent.push({ watchId: w.id, kind: "email", to: c.to, at: now, body }); continue; }
      if (c.kind === "webhook") {
        const id = `wch_${String(++this.seq).padStart(6, "0")}`;
        this.sendShopperWebhook(c.url, JSON.stringify({ id, type: "watch.triggered", occurredAt: now, watchId: w.id, ...payload }), id, 0, w.id);
        this.watchSent.push({ watchId: w.id, kind: "webhook", to: c.url, at: now, body }); continue;
      }
      if (this.textOptOuts.has(c.to)) continue;
      const quiet = quietUntil(now, w.quietHours);
      if (quiet) {
        // one held text per watch and number: a later alert overnight replaces it, so the morning brings one text, the latest
        const held = this.timers.find((t) => t.kind === "shopper_text" && t.watchId === w.id && t.text?.to === c.to);
        if (held) held.text = { to: c.to, subject, body, type: "response.quoted" };
        else this.timers.push({ at: quiet, kind: "shopper_text", requestId: w.id, providerId: "", watchId: w.id, text: { to: c.to, subject, body, type: "response.quoted" } });
        continue;
      }
      this.o.notify("sms", c.to, subject, body); this.watchSent.push({ watchId: w.id, kind: "sms", to: c.to, at: now, body });
    }
    this.watchSentAt.set(w.id, now);
    if (w.once) w.status = "triggered";
  }

  private alertFor(w: RateWatchT, o: RateObservationT) {
    const { subject, body } = watchAlert(w, o, watchLink(this.o.replySecret, this.o.portalUrl, w.id, w.expiresAt));
    this.sendWatch(w, subject, body, { observation: o });
  }

  /**
   * Prices seen for watches' scenarios (from estimates, quotes, or rate sheets). Each is checked against the watches it
   * names: an immediate watch alerts at once; a daily watch keeps the best seen for its next digest.
   */
  observeRates(input: z.input<typeof RateObservation>[]): string[] {
    const problems: string[] = [];
    for (const raw of input) {
      const parsed = RateObservation.safeParse(raw);
      if (!parsed.success) { problems.push(...parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)); continue; }
      const o = parsed.data;
      if (o.asOf > addSeconds(this.o.now(), 300)) { problems.push(`asOf: an observation can't be dated after now (${o.asOf})`); continue; }
      if (!this.institutions.has(o.institutionId)) { problems.push(`institutionId: ${o.institutionId} isn't in the registry`); continue; }
      const seen = canonicalHash({ ...o, watchIds: [] });
      for (const id of o.watchIds) {
        const w = this.watches.get(id);
        // only prices seen since the watch began, and the same observation alerts once however often it arrives
        if (!w || !this.watchLive(w) || o.asOf < w.createdAt || !observationMeets(w, o)) continue;
        const key = `${w.id}|${seen}`;
        if (this.watchSeen.has(key)) continue;
        this.watchSeen.add(key);
        if (w.frequency === "immediate") this.alertFor(w, o);
        else { const prev = this.watchBest.get(w.id); this.watchBest.set(w.id, prev ? better(w, o, prev) : o); }
      }
    }
    return problems;
  }

  /** Sends the daily digests that are due: one a day per watch, with the best seen. Called from tick(). */
  private sendDigests() {
    const now = this.o.now();
    for (const [id, o] of this.watchBest) {
      const w = this.watches.get(id);
      if (!w || !this.watchLive(w)) { this.watchBest.delete(id); continue; }
      const last = this.watchSentAt.get(id);
      if (last && Date.parse(now) - Date.parse(last) < 24 * 3600_000) continue;
      this.watchBest.delete(id);
      this.alertFor(w, o);
    }
  }

  /** The products changed (a new rate sheet, a registry update): eligibility watches are checked again, and alert on newly eligible products. */
  updateProducts(financing: FinancingProductT[], deposit?: z.input<typeof DepositProduct>[]) {
    this.products = financing.map((p) => FinancingProduct.parse(p));
    if (deposit) this.depositProducts = deposit.map((p) => DepositProduct.parse(p));
    for (const w of this.watches.values()) {
      if (w.watch.kind !== "eligibility" || !this.watchLive(w)) continue;
      const before = this.watchEligible.get(w.id) ?? new Set<string>(), now = this.eligibleFor(w.scenario);
      const fresh = [...now].filter((id) => !before.has(id));
      this.watchEligible.set(w.id, now);
      if (!fresh.length) continue;
      const names = fresh.map((id) => { const p = [...this.products, ...this.depositProducts].find((x) => x.id === id) as { programName?: string; name?: string; id: string }; return p?.programName ?? p?.name ?? id; });
      const link = watchLink(this.o.replySecret, this.o.portalUrl, w.id, w.expiresAt);
      this.sendWatch(w, "Your watch: you may now qualify", `You may now qualify for ${fresh.length === 1 ? "a product" : `${fresh.length} products`}: ${names.join(", ")}. A lender may still need details, eligibility isn't approval, and these aren't quotes. See them or stop this watch: ${link}`, { eligible: fresh });
    }
  }

  // ---------------------------------------------------------------- closing (under review: facts and indicative dates, not compliance)

  /** A Closing Disclosure for an application shared with the provider: numbered in order; electronic delivery under the borrowers' E-SIGN consents. */
  issueClosingDisclosure(input: z.input<typeof ClosingDisclosure>): string[] {
    const parsed = ClosingDisclosure.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const c = parsed.data;
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.closingDisclosures, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    const last = Math.max(0, ...[...this.closingDisclosures.values()].filter((x) => x.applicationId === c.applicationId).map((x) => x.version));
    if (c.version !== last + 1) return [`the next Closing Disclosure is version ${last + 1}`];
    if (c.delivery.method === "electronic" && c.delivery.esignConsentIds!.some((id) => this.esignConsents.get(id)?.providerId !== c.providerId)) return ["electronic delivery goes only under E-SIGN consents the borrowers gave this provider, still in force"];
    this.closingDisclosures.set(c.id, c);
    this.audit(c.providerId, "closing_disclosure_issued", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { closingDisclosureId: c.id, version: c.version, delivery: c.delivery.method } });
    return [];
  }

  /** A changed circumstance, and the revised Loan Estimate it led to, for an application shared with the provider. */
  recordChangedCircumstance(input: z.input<typeof ChangedCircumstance>): string[] {
    const parsed = ChangedCircumstance.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const c = parsed.data;
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.changedCircumstances, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    this.changedCircumstances.set(c.id, c);
    this.audit(c.providerId, "changed_circumstance_recorded", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { changedCircumstanceId: c.id, reason: c.reason, learnedAt: c.learnedAt } });
    return [];
  }

  /** The closing: scheduled, rescheduled, completed, cancelled; funded. Scheduling, closing and funding are milestones. */
  scheduleClosing(input: z.input<typeof Closing>): string[] {
    const parsed = Closing.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const c = parsed.data, prev = this.closings.get(c.id);
    if (!this.sharedWith(c.applicationId, c.providerId)) return [`${c.applicationId} wasn't shared with ${c.providerId}`];
    { const taken = this.takenBy(this.closings, c.id, c.providerId, c.applicationId); if (taken) return [taken]; }
    this.closings.set(c.id, c);
    this.audit(c.providerId, "closing_updated", { applicationId: c.applicationId, actor: { role: "provider", id: c.providerId }, refs: { closingId: c.id, status: c.status, scheduledAt: c.scheduledAt } });
    if (!prev || prev.scheduledAt !== c.scheduledAt) this.milestoneFor(c.applicationId, "closing_scheduled", "provider");
    if (c.status === "completed" && prev?.status !== "completed") this.milestoneFor(c.applicationId, "closed", "provider");
    if (c.fundedAt && !prev?.fundedAt) this.milestoneFor(c.applicationId, "funded", "provider");
    return [];
  }

  /**
   * Wire instructions from the transaction's settlement agent (or escrow officer, or closing attorney), signed with a
   * key of its institution. The buyers are told; a new version that changes where the money goes is flagged to them
   * as a warning, at once, on every channel.
   */
  issueWireInstructions(input: z.input<typeof WireInstructions>): string[] {
    const parsed = WireInstructions.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const w = parsed.data, t = this.transactions.get(w.transactionId);
    if (!t) return ["unknown transaction"];
    const party = t.parties.find((x) => x.id === w.issuedBy.partyId);
    if (!party || !["settlement_agent", "escrow_officer", "closing_attorney"].includes(party.role) || party.institutionId !== w.issuedBy.institutionId)
      return ["wire instructions come only from the transaction's settlement agent, escrow officer, or closing attorney"];
    const issues = verifyWireInstructions(w, this.o.providerKeys?.[w.issuedBy.institutionId]?.keys, this.o.now());
    if (issues.length) return issues;
    const history = this.wires.get(t.id) ?? [], prev = history.at(-1);
    if (prev && w.version !== prev.version + 1) return [`the next version is ${prev.version + 1}`];
    if (!prev && w.version !== 1) return ["the first version is 1"];
    this.wires.set(t.id, [...history, w]);
    const changed = prev && (prev.beneficiary.accountNumber !== w.beneficiary.accountNumber || prev.beneficiary.routingNumber !== w.beneficiary.routingNumber || prev.beneficiary.name !== w.beneficiary.name);
    if (t.requestId) this.tellShopper(changed ? "wire_instructions.changed" : "wire_instructions.issued", t.requestId, { lender: w.issuedBy.name, onlyPersonIds: t.buyers.map((b) => b.personId) });
    return [];
  }

  /**
   * The closing as the borrowers see it, with indicative dates (counted in the specific business days of 1026.2(a)(6))
   * and warnings. Not a compliance determination.
   */
  closingView(applicationId: string, o: { loanEstimateDeliveredAt?: string; loanEstimateFees?: { key: string; tolerance: "zero" | "ten_percent" | "unlimited"; amountCents: number }[] } = {}) {
    const cds = [...this.closingDisclosures.values()].filter((c) => c.applicationId === applicationId).sort((a, b) => a.version - b.version);
    const ccs = [...this.changedCircumstances.values()].filter((c) => c.applicationId === applicationId);
    const closing = [...this.closings.values()].find((c) => c.applicationId === applicationId && c.status !== "cancelled");
    const revised = ccs.flatMap((c) => (c.revisedLoanEstimate ? [c.revisedLoanEstimate.delivery] : []));
    const earliest = earliestConsummation({ loanEstimateDeliveredAt: o.loanEstimateDeliveredAt, revisedLoanEstimates: revised, closingDisclosures: cds, timeZone: closing?.timeZone });
    const warnings: string[] = [];
    if (closing && earliest.date && closing.scheduledAt.slice(0, 10) < earliest.date) warnings.push(`the closing is scheduled for ${closing.scheduledAt.slice(0, 10)}, before the waiting periods allow (${earliest.date})`);
    const firstCd = cds[0];
    for (const c of ccs) if (c.revisedLoanEstimate && firstCd && c.revisedLoanEstimate.delivery.at.slice(0, 10) >= firstCd.issuedAt.slice(0, 10)) warnings.push(`a revised Loan Estimate (${c.id}) was provided on or after the Closing Disclosure (1026.19(e)(4)(ii))`);
    const latest = cds.at(-1);
    const cure = latest && o.loanEstimateFees ? toleranceCure(o.loanEstimateFees, latest.fees) : undefined;
    for (const m of cure?.bucketMismatches ?? []) warnings.push(`${m.key} is a ${m.loanEstimate} fee on the Loan Estimate and a ${m.closingDisclosure} fee on the Closing Disclosure; judged as ${m.judgedAs}`);
    if (cure && cure.totalCents > 0) warnings.push(`fees exceed the tolerances by ${cure.totalCents} cents: a refund may be owed within 60 days after consummation (1026.19(f)(2)(v))`);
    // the right to rescind runs from the notice: with none recorded, no end is reported, and the gap is a warning
    const rescindable = closing?.consummatedAt && closing.primaryResidence && closing.purpose !== "purchase";
    if (rescindable && !closing!.rescissionNoticeAt) warnings.push("no rescission notice is recorded, so the right to rescind hasn't started running");
    const rescission = rescindable && closing!.rescissionNoticeAt
      ? rescissionEnds({ consummatedAt: closing!.consummatedAt!, rescissionNoticeAt: closing!.rescissionNoticeAt, materialDisclosuresAt: closing!.materialDisclosuresAt }, closing!.timeZone) : undefined;
    const t = closing?.transactionId ? this.transactions.get(closing.transactionId) : undefined;
    return { underReview: true, applicationId, closingDisclosures: cds.map((c) => ({ id: c.id, version: c.version, apr: c.apr, cashToCloseCents: c.cashToCloseCents, revision: c.revision ?? null })),
      changedCircumstances: ccs.map((c) => ({ id: c.id, reason: c.reason, learnedAt: c.learnedAt, revisedLoanEstimate: !!c.revisedLoanEstimate })),
      closing: closing ?? null, earliestConsummation: earliest, ...(cure ? { toleranceCure: cure } : {}), ...(rescission ? { rescissionEnds: rescission } : {}),
      wireInstructions: t ? (this.wires.get(t.id) ?? []).map((w) => ({ version: w.version, issuedBy: w.issuedBy.name, validUntil: w.validUntil })) : [], warnings };
  }

  // ---------------------------------------------------------------- transactions and participants

  /** The shopper records a purchase (or refinance) and its parties. Replaces an earlier version of the same transaction. */
  putTransaction(input: z.input<typeof PurchaseTransaction>): string[] {
    const parsed = PurchaseTransaction.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const t = parsed.data, prior = this.transactions.get(t.id);
    if (prior && prior.householdRef !== t.householdRef) return ["a transaction with that id belongs to another household"];
    if (t.prequalificationId && this.prequalifications.get(t.prequalificationId)?.householdRef !== t.householdRef) return ["the prequalification isn't this household's"];
    // an application the router knows must be this household's: its milestones and views would otherwise reach another's buyers
    const known = [...this.shared.values()].filter((x) => x.application.id === t.applicationId);
    if (t.applicationId && known.length && !known.some((x) => x.application.householdRef === t.householdRef)) return ["the application isn't this household's"];
    this.transactions.set(t.id, { ...t, milestones: prior?.milestones.length && !t.milestones.length ? prior.milestones : t.milestones });
    return [];
  }

  /** A milestone in the transaction, from the shopper, a provider, or a participant. */
  addMilestone(transactionId: string, kind: (typeof MILESTONES)[number], by: "shopper" | "provider" | "participant"): string[] {
    const t = this.transactions.get(transactionId);
    if (!t) return ["unknown transaction"];
    if (!MILESTONES.includes(kind)) return [`${kind} isn't a milestone`];
    t.milestones.push({ kind, at: this.o.now(), by });
    if (kind === "closed") t.status = "closed";
    if (kind === "cancelled") t.status = "cancelled";
    return [];
  }

  /**
   * Buyers grant a participant access, each with their own participant_access mandate. Milestones, letters and the
   * contract need one buyer's grant; each document needs a grant from every person whose data it holds. The participant
   * is sent a link to their view, at the email the transaction gives for them.
   */
  grantParticipant(transactionId: string, mandates: z.infer<typeof SignedMandate>[]): string[] {
    const t = this.transactions.get(transactionId);
    if (!t) return ["unknown transaction"];
    if (!this.liveKeyring()) return ["no person keys to verify the grant"];
    const grants: Extract<MandateClaimsT, { type: "participant_access" }>[] = [];
    for (const m of mandates) {
      const v = this.check(m);
      if (!v.ok) return [v.message.content];
      const c = v.claims, basics = mandateBasics(c, ["participant_access"], t.householdRef, this.o.now()).map((x) => x.content);
      if (basics.length || c.type !== "participant_access") return basics;
      if (c.transactionId !== t.id) return ["the grant is for another transaction"];
      if (!t.buyers.some((b) => b.personId === c.personId)) return [`${c.personId} isn't a buyer in this transaction`];
      if (this.revokedMandates.has(c.id)) return ["that grant was withdrawn"];
      { const taken = this.claimConsent(c); if (taken) return [taken]; } grants.push(c);
    }
    const pids = new Set(grants.map((g) => g.participantId));
    if (pids.size !== 1) return ["grant one participant at a time"];
    const pid = [...pids][0], party = t.parties.find((x) => x.id === pid);
    if (!party) return [`${pid} isn't a party to this transaction`];
    const docIds = new Set(grants.flatMap((g) => g.documentIds ?? []));
    for (const id of docIds) {
      const held = this.documents.get(id);
      if (!held || held.householdRef !== t.householdRef) return [`${id} isn't one of this household's documents`];
      const people = held.doc.people ?? (held.doc.subject?.personId ? [held.doc.subject.personId] : []);
      const missing = people.filter((person) => !grants.some((g) => g.personId === person && g.documentIds?.includes(id)));
      if (missing.length) return [`${id} holds ${missing.join(", ")}'s data, who hasn't granted it`];
    }
    const key = `${t.id}|${pid}`, prev = this.participantGrants.get(key);
    const expiresAt = grants.map((g) => g.expiresAt).sort()[0];
    this.participantGrants.set(key, { transactionId: t.id, participantId: pid, scopes: new Set([...(prev && !prev.revokedAt ? prev.scopes : []), ...grants.flatMap((g) => g.scopes)]),
      documentIds: new Set([...(prev && !prev.revokedAt ? prev.documentIds : []), ...docIds]), mandateIds: [...(prev && !prev.revokedAt ? prev.mandateIds : []), ...grants.map((g) => g.id)], expiresAt });
    // a participant is recorded under a record id of its own, participant:<transaction>:<party>, in grants and the audit trail
    const holder = `participant:${t.id}:${pid}`;
    for (const id of docIds) this.documentGrants.set(`${holder}|${id}`, { providerId: holder, documentId: id, consentIds: grants.filter((g) => g.documentIds?.includes(id)).map((g) => g.id), expiresAt, updates: "none" });
    if (party.email) this.o.notify("email", party.email, "You've been given access to a transaction", `The buyers gave you access to their ${t.kind}. See it: ${participantLink(this.o.replySecret, this.o.portalUrl, t.id, pid, expiresAt)}`);
    return [];
  }

  /** What a participant sees: only the scopes the buyers granted, while the grant lasts. */
  participantView(transactionId: string, participantId: string) {
    const g = this.participantGrants.get(`${transactionId}|${participantId}`), t = this.transactions.get(transactionId);
    if (!g || !t || g.revokedAt || g.expiresAt <= this.o.now()) return undefined;
    const party = t.parties.find((x) => x.id === participantId)!;
    return {
      transactionId, kind: t.kind, status: t.status, you: { id: party.id, role: party.role }, ...(t.property ? { property: t.property } : {}),
      ...(g.scopes.has("milestones") ? { milestones: t.milestones } : {}),
      ...(g.scopes.has("contract") && t.contract ? { contract: t.contract, sellers: t.sellers } : {}),
      ...(g.scopes.has("letters") ? { letters: [...this.letters.values()].filter((l) => l.prequalificationId === t.prequalificationId) } : {}),
      ...(g.scopes.has("documents") ? { documents: [...g.documentIds].map((id) => ({ documentId: id, kind: this.documents.get(id)?.doc.kind, fetch: this.documentLink(id) })) } : {}),
    };
  }

  /** A participant fetches a document the buyers granted them, through the holder; logged like any fetch. */
  participantFetchDocument(transactionId: string, participantId: string, documentId: string) {
    const g = this.participantGrants.get(`${transactionId}|${participantId}`);
    if (!g || g.revokedAt || !g.scopes.has("documents") || !g.documentIds.has(documentId)) return undefined;
    return this.fetchDocument(`participant:${transactionId}:${participantId}`, documentId);
  }

  // ---------------------------------------------------------------- shared documents

  /**
   * Keeps a shopper's document (the 1003 as a PDF or MISMO file, a pay stub, a statement): its record, with the bytes at
   * storageRef. A new version names the one it supersedes, in the same household, with the next version number; where
   * a grant on the earlier version asked for updates, the provider gets the new one too (document.updated).
   */
  holdDocument(input: z.input<typeof Document>, householdRef: string): string[] {
    const parsed = Document.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const doc = parsed.data;
    if (this.documents.has(doc.id)) return ["a document with that id is held; a new version has its own id and supersedes it"];
    const prev = doc.supersedes ? this.documents.get(doc.supersedes) : undefined;
    if (doc.supersedes && (!prev || prev.householdRef !== householdRef)) return ["it supersedes a document this household doesn't hold"];
    if (prev && doc.version !== prev.doc.version + 1) return [`the next version of ${prev.doc.id} is ${prev.doc.version + 1}`];
    this.documents.set(doc.id, { doc, householdRef });
    if (prev) {
      const now = this.o.now();
      for (const g of [...this.documentGrants.values()].filter((x) => x.documentId === prev.doc.id && x.updates === "share" && !x.revokedAt && x.expiresAt > now)) {
        this.documentGrants.set(`${g.providerId}|${doc.id}`, { ...g, documentId: doc.id });
        const p = this.profiles.get(g.providerId);
        const ev = this.event("document.updated", { providerId: g.providerId }, { documentId: doc.id, supersedes: prev.doc.id, version: doc.version, kind: doc.kind, sha256: doc.sha256, fetch: this.documentLink(doc.id) });
        if (p) this.dispatch(p, ev);
      }
    }
    return [];
  }

  private documentLink(id: string) { return `${this.o.portalUrl}/documents/${encodeURIComponent(id)}`; }

  /**
   * Shares documents with a provider under data-sharing consents that name it and the documents by id. A document
   * holding several people's data (a joint 1003) needs each of their consents, given in person. The provider gets
   * documents.shared with a link to each, never the bytes; it fetches each through the holder while the consents last.
   */
  /** Why these verified consents can't share their documents with a provider ([] when they can): checked, nothing shared. */
  private documentShareIssues(providerId: string, signed: Extract<MandateClaimsT, { type: "data_sharing_consent" }>[], householdRef: string): string[] {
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

  shareDocuments(providerId: string, consents: z.infer<typeof SignedMandate>[], householdRef: string): string[] {
    const p = this.profiles.get(providerId);
    if (!p) return [`${providerId} has no profile`];
    const signed = this.verifyConsents(consents, householdRef);
    if (typeof signed === "string") return [signed];
    const problems = this.documentShareIssues(providerId, signed, householdRef);
    if (problems.length) return problems;
    const ids = [...new Set(signed.flatMap((c) => c.documents!.ids!))];
    const shared = [];
    for (const id of ids) {
      const covering = signed.filter((c) => c.documents!.ids!.includes(id)), doc = this.documents.get(id)!.doc;
      this.documentGrants.set(`${providerId}|${id}`, { providerId, documentId: id, consentIds: covering.map((c) => c.id), expiresAt: covering.map((c) => c.expiresAt).sort()[0],
        updates: covering.every((c) => c.documents!.updates === "share") ? "share" : "none" });
      shared.push({ documentId: id, kind: doc.kind, version: doc.version, sha256: doc.sha256, ...(doc.contentType ? { contentType: doc.contentType } : {}), fetch: this.documentLink(id) });
    }
    this.dispatch(p, this.event("documents.shared", { providerId }, { documents: shared }));
    this.audit(providerId, "documents_shared", { actor: { role: "shopper" }, refs: { documents: shared.length, documentIds: shared.map((d) => d.documentId).join(" ") } });
    return [];
  }

  /** A provider fetches a shared document through the holder: its record and where to get the bytes, while the grant lasts. Logged. */
  fetchDocument(providerId: string, documentId: string): { document: DocumentT; url: string } | undefined {
    const g = this.documentGrants.get(`${providerId}|${documentId}`), held = this.documents.get(documentId);
    if (!g || !held || g.revokedAt || g.expiresAt <= this.o.now()) return undefined;
    this.documentAccess.push({ providerId, documentId, householdRef: held.householdRef, at: this.o.now() });
    this.audit(providerId, "document_fetched", { actor: { role: "provider", id: providerId }, refs: { documentId, sha256: held.doc.sha256 } });
    return { document: held.doc, url: this.documentLink(documentId) };
  }

  /** Who fetched which of a household's documents, and when. */
  documentAccessLog(householdRef: string) { return this.documentAccess.filter((a) => a.householdRef === householdRef); }

  // ---------------------------------------------------------------- signatures

  /**
   * A provider asks borrowers to sign documents. For an application, the provider must be one it was shared with, and
   * the applicants it lists must be among the signers' people. Signers are told on their notification channels.
   */
  requestSignatures(input: z.input<typeof SignatureRequest>): string[] {
    const parsed = SignatureRequest.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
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
  }

  private openSignatureRequest(id: string): SignatureRequestT | string {
    const r = this.signatureRequests.get(id);
    if (!r) return "unknown signature request";
    if (r.status === "sent" && r.expiresAt <= this.o.now()) r.status = "expired";
    return r.status === "sent" ? r : `the signature request is ${r.status}`;
  }

  /** A person consents to E-SIGN with a provider (their own signed mandate). Withdrawn with a signed revocation. */
  consentToEsign(mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify consent"];
    const v = this.check(mandate);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["esign_consent"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "esign_consent") return problems;
    if (!c.humanPresent) return ["E-SIGN consent is given by the person, present"];
    if (this.revokedMandates.has(c.id)) return ["that consent was withdrawn"];
    { const taken = this.claimConsent(c); if (taken) return [taken]; } this.esignConsents.set(c.id, c);
    return [];
  }

  /** The person's E-SIGN consent that covers this request, if any. */
  private esignConsentFor(personId: string, r: SignatureRequestT) { return this.esignConsentsFor(personId, r)[0]; }
  /** Every E-SIGN consent of the person's that covers this request. */
  private esignConsentsFor(personId: string, r: SignatureRequestT) {
    return [...this.esignConsents.values()].filter((c) => c.personId === personId && c.providerId === r.providerId && c.expiresAt > this.o.now()
      && c.disclosure.sha256 === r.esignDisclosure.sha256 && (!c.records || r.documents.every((d) => c.records!.includes(d.kind)))
      && (c.scope.kind === "provider" || (c.scope.kind === "signature_request" && c.scope.signatureRequestId === r.id) || (c.scope.kind === "application" && c.scope.applicationId === r.applicationId)));
  }

  /**
   * A native signature: the person's document_signature mandate over a document's pre-signing hash, after E-SIGN
   * consent. In sequential routing, everyone earlier must have finished. When every signer has signed every document
   * they have fields on, the request completes and the provider gets documents.signed with the signed mandates.
   */
  signDocument(mandate: z.infer<typeof SignedMandate>, householdRef: string): string[] {
    if (!this.liveKeyring()) return ["no person keys to verify the signature"];
    const v = this.check(mandate);
    if (!v.ok) return [v.message.content];
    const c = v.claims, problems = mandateBasics(c, ["document_signature"], householdRef, this.o.now()).map((m) => m.content);
    if (problems.length || c.type !== "document_signature") return problems;
    if (!c.humanPresent) return ["a document is signed by the person, present"];
    const r = this.openSignatureRequest(c.signatureRequestId);
    if (typeof r === "string") return [r];
    const signer = r.signers.find((x) => x.personId === c.personId);
    if (!signer) return [`${c.personId} isn't a signer`];
    const doc = r.documents.find((d) => d.id === c.documentId);
    if (!doc) return ["no such document"];
    if (c.preSigningSha256 !== doc.sha256) return ["signed a different version of the document from the one requested"];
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
  }

  /** Completes a request whose signers have all signed natively (or declined, where that ends only their part). */
  private completeIfNativeDone(r: SignatureRequestT) {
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
  }

  /**
   * Evidence from an e-signature service: signed by the service with a key it lists at its domain, checked against
   * the request, then applied. Completed goes to the provider as documents.signed; declined applies each decline (and
   * any E-SIGN withdrawal); voided and expired end the request. A standing PFP consent the service honoured must be one
   * the router holds, from that person, still valid, and covering the request.
   */
  receiveSignatureEvidence(input: z.input<typeof SignatureEvidence>): string[] {
    const parsed = SignatureEvidence.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const e: SignatureEvidenceT = parsed.data;
    const extra = unsignedFields(input, e);   // the schema drops unknown members before hashing: none can ride along unsigned
    if (extra.length) return [`the evidence carries fields the service's signature doesn't cover (${extra.join(", ")})`];
    const sigIssues = evidenceSignatureIssues(e, this.o.signingServices?.[e.service.domain]);
    if (sigIssues.length) return sigIssues;
    const r = this.openSignatureRequest(e.signatureRequestId);
    if (typeof r === "string") return [r];
    // a provider whose profile names the signing services it takes evidence from takes it from no other
    const from = this.profiles.get(r.providerId)?.features?.signatures?.evidenceFrom ?? [];
    if (from.length && !from.includes(e.service.domain)) return [`${r.providerId}'s profile takes signing evidence from ${from.join(", ")}, not ${e.service.domain}`];
    const issues = evidenceIssues(r, e);
    for (const s of e.signers) {
      if (s.consentMandateId && !this.esignConsentsFor(s.personId, r).some((c) => c.id === s.consentMandateId)) issues.push(`${s.personId}'s standing E-SIGN consent ${s.consentMandateId} doesn't cover this request, or was withdrawn`);
      for (const m of s.mandates) {
        const v = this.liveKeyring() ? this.check(m) : undefined;
        const c = v?.ok && v.claims.type === "document_signature" ? v.claims : undefined;
        if (!c || c.personId !== s.personId || c.signatureRequestId !== r.id || r.documents.find((d) => d.id === c.documentId)?.sha256 !== c.preSigningSha256)
          issues.push(`${s.personId}'s native signature doesn't verify for this request`);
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
  }

  /**
   * A signer declines, with a reason. Under ends_for_all the request ends; under ends_for_signer it goes on for the
   * others (and ends if everyone has declined). With `esignWithdrawnAt` (the signer wanted paper, recorded by the
   * signing service), the person's E-SIGN consents with that provider end too: the provider gets consent.revoked (kind
   * esign) and nothing more is signed or delivered to them electronically. Ending them takes the person's signed
   * revocation (`withdrawal`, for `householdRef`): naming one of their E-SIGN consents with that provider, or the provider.
   */
  declineSignature(id: string, personId: string, reason: string, esignWithdrawnAt?: string, withdrawal?: z.infer<typeof SignedMandate>, householdRef?: string): string[] {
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
  }

  private applyDecline(r: SignatureRequestT, personId: string, reason: string, at: string, esignWithdrawnAt?: string) {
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
  }

  /** The provider withdraws a request before it completes. */
  voidSignatureRequest(id: string, providerId: string, reason: string): string[] {
    const r = this.openSignatureRequest(id);
    if (typeof r === "string") return [r];
    if (r.providerId !== providerId) return ["only the provider that sent it can void it"];
    r.status = "voided"; r.voided = { reason, at: this.o.now() };
    return [];
  }

  /** Processes everything due by now: retries and deadlines. */
  /**
   * The shopper asks a lender they chose to beat a Loan Estimate. The lender must take offers to beat, and must hold the
   * shopper's application or receive it now, under the same consents (pass the application to share it). A whole Loan
   * Estimate must be one the holder keeps for the household, with the hash given, shared under those consents too.
   * The issuing lender isn't told; the applicants are told who now has their Loan Estimate.
   */
  requestToBeat(input: unknown, consents: z.infer<typeof SignedMandate>[], application?: z.input<typeof Application>): string[] {
    const parsed = CompetingOfferRequest.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const r = parsed.data, p = this.profiles.get(r.providerId);
    if (!p) return [`${r.providerId} has no profile`];
    if (!p.accepts.some((a) => (a.requestType as string) === "competing_offer")) return [`${this.nameOf(r.providerId)} doesn't take offers to beat`];
    if (this.competing.has(r.id)) return [`${r.id} was already sent`];
    if (Date.parse(r.respondBy) <= Date.parse(this.o.now())) return ["the deadline has passed"];
    const signed = this.verifyConsents(consents, r.householdRef);
    if (typeof signed === "string") return [signed];
    const problems: string[] = [];
    for (const c of signed) {
      if (c.providerId !== r.providerId || c.applicationId !== r.applicationId) problems.push(`${c.personId}'s consent names a different lender or application`);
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
    if (!this.getApplication(r.providerId, r.applicationId)) {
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
    const people = (this.getApplication(r.providerId, r.applicationId)?.applicants ?? []).map((a) => a.personId);
    this.competing.set(r.id, { request: r, provenance, status: "open", people: people.length ? people : signed.map((c) => c.personId) });
    this.offerShares.push({ householdRef: r.householdRef, requestId: r.id, providerId: r.providerId, ...(r.offer.documentId ? { documentId: r.offer.documentId } : {}), redacted: r.offer.redacted, at: this.o.now() });
    this.timers.push({ at: r.respondBy, kind: "competing_deadline", requestId: r.id, providerId: r.providerId });
    this.audit(r.providerId, "competing_offer_received", { applicationId: r.applicationId, actor: { role: "shopper" }, refs: { competingOfferId: r.id, provenance, redacted: r.offer.redacted, ...(r.offer.sha256 ? { sha256: r.offer.sha256 } : {}) } });
    this.dispatch(p, this.event("competing_offer.requested", { applicationId: r.applicationId, providerId: r.providerId }, {
      competingOfferId: r.id, ask: r.ask, respondBy: r.respondBy, figures: r.offer.figures, provenance,
      ...(r.offer.redacted ? { redacted: true, note: "Figures only: the shopper withheld the issuing lender and the document, so these can't be checked." }
        : { issuer: r.offer.issuer, documentId: r.offer.documentId, sha256: r.offer.sha256, fetch: this.documentLink(r.offer.documentId!) }),
      fetchApplication: `${this.o.portalUrl}/applications/${encodeURIComponent(r.applicationId)}`,
    }));
    const from = r.offer.redacted ? "the figures from a Loan Estimate" : `your Loan Estimate from ${r.offer.issuer!.name}`;
    for (const person of this.competing.get(r.id)!.people) this.alertPerson(person, r.householdRef, `${this.nameOf(r.providerId)} now has ${from}`,
      `You asked ${this.nameOf(r.providerId)} to ${r.ask === "beat" ? "beat" : "match or beat"} ${from}, and shared it with them. They have until ${r.respondBy} to answer.${r.offer.redacted ? "" : ` ${r.offer.issuer!.name} isn't told.`}`);
    return [];
  }

  /** The lender asked answers: its own Loan Estimate, a revised quote, or a decline, before the deadline. The applicants are told. */
  respondToBeat(input: unknown): string[] {
    const parsed = CompetingOfferResponse.safeParse(input);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const res = parsed.data, c = this.competing.get(res.requestId);
    if (!c) return [`no request ${res.requestId}`];
    if (c.status === "expired" || Date.parse(this.o.now()) >= Date.parse(c.request.respondBy)) return ["the deadline has passed"];
    if (c.status === "answered") return ["already answered"];
    const leHash = (q: NonNullable<CompetingOfferResponseT["quote"]>) => q.disclosures.find((d) => d.documentId === q.loanEstimate?.documentId)?.contentHash?.replace(/^sha256:/, "");
    const issues = competingResponseIssues(c.request, res, { shared: c.request.offer.sha256, answer: res.quote ? leHash(res.quote) : undefined });
    if (issues.length) return issues;
    c.status = "answered"; c.response = res;
    this.audit(res.providerId, "competing_offer_answered", { applicationId: c.request.applicationId, actor: { role: "provider", id: res.providerId }, refs: { competingOfferId: c.request.id, outcome: res.outcome } });
    const who = this.nameOf(res.providerId);
    const what = res.outcome === "decline" ? `declined (${res.declineReason!.replace(/_/g, " ")})` : `answered with ${res.outcome === "loan_estimate" ? "a Loan Estimate" : "a revised quote"} at ${res.figures!.noteRate}% (APR ${res.figures!.apr}%)`;
    for (const person of c.people) this.alertPerson(person, c.request.householdRef, `${who} ${res.outcome === "decline" ? "declined to beat" : "answered"} your offer`, `${who} ${what}. Compare the two section by section: ${this.o.portalUrl}/competing-offers/${encodeURIComponent(c.request.id)}`);
    return [];
  }

  /** The offer shared and the answer, side by side, for the shopper. */
  competingComparison(requestId: string) {
    const c = this.competing.get(requestId);
    if (!c) return undefined;
    return { status: c.status, provenance: c.provenance, ask: c.request.ask, providerId: c.request.providerId, issuer: c.request.offer.issuer?.name ?? "withheld",
      outcome: c.response?.outcome, ...(c.response?.figures ? { comparison: compareLoanEstimates(c.request.offer.figures, c.response.figures) } : {}) };
  }

  private nameOf(institutionId: string) { return this.institutions.get(institutionId)?.legalName ?? institutionId; }

  /** Every lender a household's Loan Estimates were shared with, and when. */
  loanEstimateShares(householdRef: string) { return this.offerShares.filter((s) => s.householdRef === householdRef); }

  // ---------------------------------------------------------------- audit and examination (under review)

  private audit(providerId: string, action: AuditEntryT["action"], f: { applicationId?: string; actor: AuditEntryT["actor"]; refs?: AuditEntryT["refs"]; occurredAt?: string }) {
    const trail = this.trails.get(providerId) ?? [];
    trail.push(AuditEntry.parse(chainEntry(trail.at(-1), { at: this.o.now(), providerId, action, ...f })));   // checked: no personal data in refs
    this.trails.set(providerId, trail);
    return trail.at(-1)!;
  }

  /**
   * The lender records what it did outside the protocol, for its own trail: a Loan Estimate delivered, a notice of
   * action taken sent, intent to proceed received, data deleted. When it happened is the lender's statement; when it
   * was recorded is the router's.
   */
  recordComplianceEvent(providerId: string, applicationId: string, action: (typeof LENDER_ACTIONS)[number], occurredAt: string, refs: AuditEntryT["refs"] = {}): string[] {
    if (!(LENDER_ACTIONS as readonly string[]).includes(action)) return [`${action} isn't something a lender records`];
    if (!this.trails.get(providerId)?.some((e) => e.applicationId === applicationId && e.action === "application_shared")) return [`${applicationId} wasn't shared with ${providerId}`];
    if (Date.parse(occurredAt) > Date.parse(this.o.now())) return ["that hasn't happened yet"];
    const trail = this.trails.get(providerId) ?? [];
    const candidate = AuditEntry.safeParse(chainEntry(trail.at(-1), { at: this.o.now(), providerId, action, applicationId, actor: { role: "provider", id: providerId }, occurredAt, refs }));
    if (!candidate.success) return candidate.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    this.audit(providerId, action, { applicationId, actor: { role: "provider", id: providerId }, occurredAt, refs });
    return [];
  }

  /**
   * A lender's trail, for its compliance staff (finance:audit), whole or for one application with its indicative
   * timeline. The read is recorded too, with who read it.
   */
  auditTrail(providerId: string, by: string, applicationId?: string) {
    this.audit(providerId, "audit_read", { ...(applicationId ? { applicationId } : {}), actor: { role: "provider", id: by } });
    const trail = this.trails.get(providerId) ?? [];
    const entries = applicationId ? trail.filter((e) => e.applicationId === applicationId) : [...trail];
    return { entries, ...(applicationId ? { timeline: complianceTimeline(trail, applicationId, this.o.now()) } : {}) };
  }

  /**
   * An exam package, for an examiner who asked: every entry in the period, signed with the lender's registry key. The
   * export is then recorded, so the next package shows it. The examiner checks it with verifyExamPackage.
   */
  exportExamPackage(meta: { id: string; schemaVersion: string; providerId: string; by: string; request: ExamPackageT["request"]; period: ExamPackageT["period"]; applicationIds?: string[] }, key: SignKey, kid: string, also: Signer[] = []): ExamPackageT {
    const { by, ...m } = meta;
    const pkg = buildExamPackage(this.trails.get(meta.providerId) ?? [], { ...m, generatedAt: this.o.now() }, key, kid, also);
    this.audit(meta.providerId, "exam_exported", { actor: { role: "provider", id: by }, refs: { packageId: pkg.id, authority: pkg.request.authority, reference: pkg.request.reference, entries: pkg.entries.length, headSeq: pkg.head.seq } });
    return pkg;
  }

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
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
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
        if (stated !== canonicalHash(all.get(id)) && !declared) return [`priced ${id} differently from the request: declare the differences as assumptions`];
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
    // quotes borrowers forwarded and confirmed, against the base scenario, always labelled as forwarded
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
    const problems = fulfil(req, { at: this.o.now(), by: { kind: "agent", id: by }, values }, { consent: true }, this.o.now(), by);
    if (problems.length) return problems;
    this.event("response.needs_info", { requestId, providerId: resp.providerId, responseId }, { answered: key });
    return [];
  }

  /**
   * The shopper chose a response: release contact details to that provider only, under a signed data-sharing consent
   * that names the provider and this request and includes "contact". The provider receives contact.released.
   */
  releaseContact(requestId: string, providerId: string, consents: z.infer<typeof SignedMandate>[], subject: string, release: z.input<typeof ContactRelease>): string[] {
    const rel = ContactRelease.safeParse(release);
    if (!rel.success) return rel.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    const owner = this.requests.get(requestId)?.scenario.householdRef;
    if (owner && owner !== subject) return ["the request is another household's"];
    const signed = this.verifyConsents(consents, subject);
    if (typeof signed === "string") return [signed];
    const problems: string[] = [];
    for (const person of rel.data.people) {
      const c = signed.find((x) => x.personId === person.personId);
      if (!c) { problems.push(`${person.personId} hasn't consented to releasing their own contact details`); continue; }
      if (c.providerId !== providerId || c.requestId !== requestId) problems.push(`${person.personId}'s consent names a different provider or request`);
      if (!c.fields.includes("contact")) problems.push(`${person.personId}'s consent doesn't include contact details`);
      if (!c.humanPresent) problems.push(`releasing ${person.personId}'s contact details needs them present`);
    }
    if (!this.visibleResponses(requestId).some((x) => x.providerId === providerId)) problems.push("that provider hasn't responded");
    if (problems.length) return problems;
    const contact = rel.data;
    const p = this.profiles.get(providerId)!;
    const req = this.requests.get(requestId)!;
    // the router's log and pull queues keep a reference; the details go only to this provider (webhooks add them, a pull fetches them)
    this.contacts.set(`${requestId}|${providerId}`, contact);
    const ev = this.event("contact.released", { requestId, providerId }, { contactReleased: true, fetchContact: `${this.o.portalUrl}/quote-requests/${encodeURIComponent(requestId)}/contact`, scenario: anonymous(req.scenario),
      ...(req.attribution ? { referralId: req.attribution.referralId, engagement: { basis: "shopper_selected", placement: req.attribution.placements.find((x) => x.providerId === providerId) } } : {}) });
    this.dispatch(p, ev);
    for (const c of signed) this.contactReleases.set(c.id, [...(this.contactReleases.get(c.id) ?? []), { requestId, providerId }]);
    return [];
  }
}
