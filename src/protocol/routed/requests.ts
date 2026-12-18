/**
 * Quote requests and responses, contact release, notifications and forwarded quotes, offers to beat, provider profiles,
 * discovery, prequalification and letters: the reference router's methods behind the protocol's operations.
 *
 * Ownership. A shopper acts for its household (principal.subjectId); a provider as itself; a publisher for the quote
 * requests it sent. The router keeps no record of who sent a quote request, so the adapter keeps one per router (who
 * created each request through create_quote_request); a shopper also owns a request whose scenario names its household,
 * as the router's own releaseContact assumes. Actors the router takes as arguments (a provider id, who confirmed) are
 * the caller's own id, never a body field; a body naming someone else is forbidden.
 */
import type { z } from "zod";
import { FinancingProduct } from "../../core/financingProduct";
import { DepositProduct } from "../../core/depositProduct";
import { DownPaymentAssistance, type DownPaymentAssistanceT } from "../../core/downPaymentAssistance";
import { screenDownPaymentAssistance, offeredBy as programOffers, replacedPrograms } from "../../engine/downPaymentAssistance";
import { ProviderProfile, meetsMinimumScore } from "../providers";
import { verifyLetter, letterFitsIssues, PrequalLetter } from "../prequal";
import { recordIdOf } from "../registry";
import { screenFinancingProduct } from "../../engine/evaluate";
import { screenDepositProduct } from "../../engine/deposits";
import { screenInsuranceProduct } from "../../engine/insurance";
import { InsuranceProduct } from "../../extensions/insurance";
import { QuestionSet } from "../../extensions/questionSets";
import { defaultDiscoveryKinds } from "../protocol";
import type { SignedMandate } from "../mandates";
import { done, type Adapters, type RoutedCtx, type RoutedResult } from "./types";

type Mandates = z.infer<typeof SignedMandate>[];
type Body = Record<string, any>;   // already validated against the operation's request schema


/** Whether the caller may act on a quote request (as its shopper or the publisher that sent it). */
function ownsRequest(ctx: RoutedCtx, requestId: string): boolean {
  const p = ctx.principal, r = ctx.router.requests.get(requestId);
  if (!p || !r) return false;
  const by = ctx.router.requestSender(requestId);   // the router records who sent it
  if (by && by.role === p.role && by.subjectId === p.subjectId) return true;
  return p.role === "shopper" && r.scenario.householdRef === p.subjectId;
}

/** The caller's own quote request: notFound when there's none, forbidden when it's someone else's, else undefined. */
function requestCheck(ctx: RoutedCtx, requestId: string): RoutedResult | undefined {
  if (!ctx.router.requests.has(requestId)) return { notFound: `no quote request ${requestId}` };
  if (!ownsRequest(ctx, requestId)) return { forbidden: `quote request ${requestId}` };
  return undefined;
}

/** A request this provider was sent (or found and answered, for an open one): notFound or forbidden otherwise. */
function sentTo(ctx: RoutedCtx, requestId: string): RoutedResult | undefined {
  if (!ctx.router.requests.has(requestId)) return { notFound: `no quote request ${requestId}` };
  if (!(ctx.router.matched.get(requestId) ?? []).includes(ctx.principal!.subjectId)) return { forbidden: `quote request ${requestId} wasn't sent to ${ctx.principal!.subjectId}` };
  return undefined;
}

const me = (ctx: RoutedCtx) => ctx.principal!.subjectId;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const issuesOf = (e: { issues: { path: PropertyKey[]; message: string }[] }) => e.issues.map((i) => `${i.path.map(String).join(".")}: ${i.message}`);

export const REQUESTS: Adapters = {
  // ---------------------------------------------------------------- the shopper's (or publisher's) quote requests

  create_quote_request: (ctx) => {
    const p = ctx.principal!, request = (ctx.body as Body).request, router = ctx.router;
    if (p.role === "shopper" && request.scenario.householdRef && request.scenario.householdRef !== p.subjectId) return { forbidden: `the scenario is household ${request.scenario.householdRef}'s` };
    // the same id again is the owner's retry (the router answers it without delivering twice), or someone else's id
    if (router.requests.has(request.id) && !ownsRequest(ctx, request.id)) return { forbidden: `quote request ${request.id} is another caller's` };
    let result: { matched: string[] };
    try { result = router.submit(request, { role: p.role, subjectId: p.subjectId }); } catch (e) { return { refused: [message(e)] }; }
    return { ok: { requestId: request.id, matched: result.matched } };
  },

  list_quote_responses: (ctx) => {
    const { requestId } = ctx.body as Body;
    return requestCheck(ctx, requestId) ?? { ok: { responses: ctx.router.visibleResponses(requestId) } };
  },

  update_quote_request: (ctx) => {
    const { requestId, action, respondBy } = ctx.body as Body;
    const bad = requestCheck(ctx, requestId);
    if (bad) return bad;
    const issues = action === "extend" ? ctx.router.extend(requestId, respondBy) : ctx.router.withdraw(requestId);
    return done(issues, () => { const r = ctx.router.requests.get(requestId)!; return { requestId, status: r.status, ...(r.respondBy ? { respondBy: r.respondBy } : {}) }; });
  },

  release_contact: (ctx) => {
    const { requestId, providerId, householdRef, consents, contact } = ctx.body as Body;
    if (householdRef !== me(ctx)) return { forbidden: `household ${householdRef}` };
    const bad = requestCheck(ctx, requestId);
    if (bad) return bad;
    return done(ctx.router.releaseContact(requestId, providerId, consents as Mandates, me(ctx), contact), () => ({ released: true }));
  },

  set_notifications: (ctx) => {
    const { notifications } = ctx.body as Body;
    const bad = requestCheck(ctx, notifications.requestId);
    if (bad) return bad;
    return done(ctx.router.setShopperNotifications(notifications), () => ({ requestId: notifications.requestId }));
  },

  confirm_forwarded_quote: (ctx) => {
    const { requestId, forwardedId, personId, corrected } = ctx.body as Body;
    const bad = requestCheck(ctx, requestId);
    if (bad) return bad;
    const f = (ctx.router.forwarded.get(requestId) ?? []).find((x) => x.id === forwardedId);
    if (!f) return { notFound: `no forwarded quote ${forwardedId} on ${requestId}` };
    const fields = ["noteRate", "apr", "discountPoints", "lockDays"];
    const stray = Object.keys(corrected ?? {}).filter((k) => !fields.includes(k));
    if (stray.length) return { refused: [`only ${fields.join(", ")} can be corrected, not ${stray.join(", ")}`] };
    return done(ctx.router.confirmForwarded(requestId, forwardedId, personId, corrected), () => ({ forwardedId, confirmedAt: f.confirmedAt! }));
  },

  // ---------------------------------------------------------------- the provider's side of a quote request

  list_open_requests: (ctx) => ({
    ok: { requests: ctx.router.openRequestsFor(me(ctx)).map((r) => ({ requestId: r.requestId, scenario: r.scenario, variants: r.variants, ...(r.application ? { application: r.application } : {}), respondBy: r.respondBy, eligibleScenarioIds: r.eligibleScenarioIds })) },
  }),

  list_deliveries: (ctx) => {
    const { events, next } = ctx.router.pull(me(ctx), (ctx.body as Body).after);
    return { ok: { events, ...(next ? { next } : {}) } };
  },

  assign_quote_request: (ctx) => {
    const { requestId, personId, nmlsId } = ctx.body as Body;
    const bad = sentTo(ctx, requestId);
    if (bad) return bad;
    return done(ctx.router.assign(requestId, me(ctx), personId, nmlsId), () => ({ requestId, personId, assignedAt: ctx.router.assignments.get(`${requestId}|${me(ctx)}`)!.at }));
  },

  submit_quote_response: (ctx) => {
    const { response } = ctx.body as Body;
    if (response.providerId !== me(ctx)) return { forbidden: `a response from ${response.providerId}` };
    if (!ctx.router.requests.has(response.requestId)) return { notFound: `no quote request ${response.requestId}` };
    // whether this provider may answer (sent the request, or an open one it qualifies for) is the router's check
    return done(ctx.router.receive(response), () => {
      const held = (ctx.router.responses.get(response.requestId) ?? []).find((x) => x.id === response.id);
      return { responseId: response.id, visible: !!held && held.status !== "draft" };
    });
  },

  confirm_quote_response: (ctx) => {
    const { requestId, responseId } = ctx.body as Body;
    if (!ctx.router.requests.has(requestId)) return { notFound: `no quote request ${requestId}` };
    const resp = (ctx.router.responses.get(requestId) ?? []).find((x) => x.id === responseId);
    if (!resp) return { notFound: `no response ${responseId} on ${requestId}` };
    if (resp.providerId !== me(ctx)) return { forbidden: `response ${responseId}` };
    return done(ctx.router.confirm(requestId, responseId, me(ctx)), () => ({ responseId, visible: true }));
  },

  get_released_contact: (ctx) => {
    const { requestId } = ctx.body as Body;
    const bad = sentTo(ctx, requestId);
    if (bad) return bad;
    const contact = ctx.router.releasedContact(requestId, me(ctx));
    return contact ? { ok: { contact } } : { notFound: `no contact details released to ${me(ctx)} for ${requestId}` };
  },

  // ---------------------------------------------------------------- offers to beat

  request_competing_offer: (ctx) => {
    const { request, consents, application } = ctx.body as Body;
    if (request.householdRef !== me(ctx)) return { forbidden: `household ${request.householdRef}` };
    if (application && application.householdRef !== me(ctx)) return { forbidden: `household ${application.householdRef}'s application` };
    return done(ctx.router.requestToBeat(request, consents as Mandates, application), () => ({ competingOfferId: request.id, status: "open" }));
  },

  respond_competing_offer: (ctx) => {
    const { response } = ctx.body as Body;
    if (response.providerId !== me(ctx)) return { forbidden: `an answer from ${response.providerId}` };
    const c = ctx.router.competing.get(response.requestId);
    if (!c) return { notFound: `no offer to beat ${response.requestId}` };
    if (c.request.providerId !== me(ctx)) return { forbidden: `offer to beat ${response.requestId}` };
    return done(ctx.router.respondToBeat(response), () => ({ competingOfferId: response.requestId, status: "answered" }));
  },

  get_competing_offer: (ctx) => {
    const { competingOfferId } = ctx.body as Body;
    const c = ctx.router.competing.get(competingOfferId), p = ctx.principal!;
    if (!c) return { notFound: `no offer to beat ${competingOfferId}` };
    const mine = p.role === "shopper" ? c.request.householdRef === p.subjectId : p.role === "provider" && c.request.providerId === p.subjectId;
    if (!mine) return { forbidden: `offer to beat ${competingOfferId}` };
    const cmp = ctx.router.competingComparison(competingOfferId)!;
    return { ok: { status: cmp.status, provenance: cmp.provenance, ...(cmp.comparison ? { comparison: cmp.comparison } : {}) } };
  },

  // ---------------------------------------------------------------- provider profiles and discovery

  /**
   * A provider replaces its own profile, with the router's rules for a hosted one: never an older version, and events
   * only to HTTPS addresses on its own domain (so the router never POSTs to an arbitrary or internal address).
   */
  put_provider_profile: (ctx) => {
    const { profile } = ctx.body as Body, p = ctx.principal!;
    if (p.role !== "provider" || p.subjectId !== profile.institutionId) return { forbidden: `${profile.institutionId}'s profile: only the provider itself puts it` };
    const parsed = ProviderProfile.safeParse(profile);
    if (!parsed.success) return { refused: issuesOf(parsed.error) };
    const prof = parsed.data, domain = ctx.router.institution(prof.institutionId)?.domain;
    const hooks = [prof.delivery.webhook?.url, ...(prof.routes ?? []).flatMap((r) => r.channels.flatMap((c) => (c.kind === "webhook" ? [c.url] : [])))].filter(Boolean) as string[];
    for (const u of hooks) {
      let url: URL;
      try { url = new URL(u); } catch { return { refused: [`${u} isn't a URL`] }; }
      if (url.protocol !== "https:" || !domain || !(url.hostname === domain || url.hostname.endsWith(`.${domain}`)))
        return { refused: [`the profile sends events to ${url.host}, which isn't ${prof.institutionId}'s domain${domain ? ` (${domain})` : " (none on file)"} over HTTPS`] };
    }
    const known = ctx.router.profiles.get(prof.institutionId);
    if (known && prof.version < known.version) return { refused: [`version ${prof.version} is older than the ${known.version} already held`] };
    ctx.router.profiles.set(prof.institutionId, prof);
    return { ok: { institutionId: prof.institutionId, version: prof.version } };
  },

  /** Providers by what they accept, from the profiles the router holds (and, for others, the registry's signed copies). */
  find_providers: (ctx) => {
    const f = ctx.body as Body;
    const profiles = new Map(ctx.router.profiles);
    for (const e of ctx.registry?.list({ kind: "provider-profile" }) ?? []) {
      const pp = ProviderProfile.safeParse(e.published.record);
      if (pp.success && !profiles.has(pp.data.institutionId)) profiles.set(pp.data.institutionId, pp.data);
    }
    const providers = [];
    for (const p of profiles.values()) {
      const accepts = p.accepts.filter((a) => a.requestType === f.requestType && a.verticals.includes(f.vertical) && a.states.includes(f.state)
        && (!f.purpose || !a.purposes || a.purposes.includes(f.purpose))
        && (f.amountCents == null || ((a.loanAmountCents?.min ?? 0) <= f.amountCents && f.amountCents <= (a.loanAmountCents?.max ?? Infinity)))
        && (f.creditScore == null || meetsMinimumScore(a, f.creditScore, f.creditModel)));
      const feat = p.features;
      const has = !f.feature || (f.feature === "letters" ? feat.letters : f.feature === "native_signatures" ? feat.signatures.native : f.feature === "shared_documents" ? feat.sharedDocuments : feat.participants);
      if (accepts.length && has) providers.push({ institutionId: p.institutionId, accepts, responseChannels: p.responseChannels, commitments: p.commitments, features: feat });
    }
    return { ok: { providers } };
  },

  /**
   * Products a scenario qualifies for, eligible first: the router's products, then the registry's signed ones it lacks.
   * Insurance products come from the registry, screened with the question sets it hosts.
   */
  discover_products: (ctx) => {
    const { scenario, limit } = ctx.body as Body;
    const kinds: string[] = [...new Set<string>((ctx.body as Body).kinds ?? defaultDiscoveryKinds(scenario.family))];
    const v = ctx.router.catalog();
    // 0.83.0: a program's participating lenders are found among the financing products, searched for them or not
    const dpaAsked = kinds.includes("down-payment-assistance"), scanKinds = dpaAsked && !kinds.includes("financing-product") ? [...kinds, "financing-product"] : kinds;
    const financing = new Map(scanKinds.includes("financing-product") ? v.financing.map((p) => [p.id, p]) : []);
    const assistance = new Map<string, DownPaymentAssistanceT>();
    const deposit = new Map(kinds.includes("deposit-product") ? v.deposit.map((p) => [p.id, p]) : []);
    const insurance = new Map<string, z.infer<typeof InsuranceProduct>>();
    for (const kind of scanKinds) for (const e of ctx.registry?.list({ kind }) ?? []) {
      const id = recordIdOf(kind, e.published.record);
      if (kind === "financing-product" && !financing.has(id)) { const x = FinancingProduct.safeParse(e.published.record); if (x.success) financing.set(id, x.data); }
      if (kind === "deposit-product" && !deposit.has(id)) { const x = DepositProduct.safeParse(e.published.record); if (x.success) deposit.set(id, x.data); }
      if (kind === "insurance-product" && !insurance.has(id)) { const x = InsuranceProduct.safeParse(e.published.record); if (x.success) insurance.set(id, x.data); }
      if (kind === "down-payment-assistance" && !assistance.has(id)) { const x = DownPaymentAssistance.safeParse(e.published.record); if (x.success) assistance.set(id, x.data); }
    }
    // 0.84.0: a program someone else published gives way to the administrator's own record of it
    const replaced = replacedPrograms([...assistance].map(([id, record]) => ({ id, record })), (pub) => ctx.registry?.domainVerified(pub) ?? false);
    for (const id of replaced.keys()) assistance.delete(id);
    const offeredBy = programOffers(financing.values(), replaced);
    const sets = insurance.size ? (ctx.registry?.list({ kind: "question-set" }) ?? []).flatMap((e) => { const s = QuestionSet.safeParse(e.published.record); return s.success ? [s.data] : []; }) : [];
    const rank: Record<string, number> = { eligible: 0, needs_info: 1, ineligible: 2 };
    const dpaOf = (p: { extension?: unknown }) => { const e = p.extension as { vertical?: string; downPaymentAssistance?: string[] } | undefined; return e?.vertical === "mortgage" && e.downPaymentAssistance ? { downPaymentAssistance: e.downPaymentAssistance } : {}; };
    const results = [
      ...(kinds.includes("financing-product") ? [...financing.values()] : []).map((p) => ({ p, ev: screenFinancingProduct(p, { scenario }), extra: dpaOf(p) })),
      ...[...deposit.values()].map((p) => ({ p, ev: screenDepositProduct(p, { scenario }), extra: {} })),
      ...[...insurance.values()].map((p) => ({ p, ev: screenInsuranceProduct(p, { scenario }, sets), extra: {} })),
      ...[...assistance.values()].map((p) => { const ev = screenDownPaymentAssistance(p, { scenario }); return { p, ev, extra: { assistance: ev.assistance, participatingProducts: offeredBy.get(p.id) ?? [] } }; }),
    ].map(({ p, ev, extra }) => ({ productId: p.id, institutionId: p.institutionId, decision: ev.decision, messages: ev.messages, ...extra }))
      .sort((a, b) => (rank[a.decision] ?? 3) - (rank[b.decision] ?? 3));
    return { ok: { results: results.slice(0, limit) } };
  },

  // ---------------------------------------------------------------- prequalification and letters

  request_prequalification: (ctx) => {
    const { prequalificationId, providerId, householdRef, people, level, requestId, consents } = ctx.body as Body;
    if (householdRef !== me(ctx)) return { forbidden: `household ${householdRef}` };
    if (requestId) { const bad = requestCheck(ctx, requestId); if (bad) return bad; }
    return done(ctx.router.requestPrequalification({ id: prequalificationId, providerId, householdRef, people, level, ...(requestId ? { requestId } : {}) }, consents as Mandates),
      () => ({ prequalificationId, status: "requested" }));
  },

  issue_prequalification: (ctx) => {
    const { prequalification } = ctx.body as Body;
    if (prequalification.providerId !== me(ctx)) return { forbidden: `a prequalification from ${prequalification.providerId}` };
    // that it was asked of this provider, for this household and these people, is the router's check
    return done(ctx.router.issuePrequalification(prequalification), () => ({ prequalificationId: prequalification.id }));
  },

  request_letter: (ctx) => {
    const { letterId, prequalificationId, purchasePriceCents, loanAmountCents, property } = ctx.body as Body;
    const q = ctx.router.prequalifications.get(prequalificationId);
    if (!q) return { notFound: `no prequalification ${prequalificationId}` };
    if (q.householdRef !== me(ctx)) return { forbidden: `prequalification ${prequalificationId}` };
    // the router refuses a letter id already issued or asked under another prequalification, and another household's
    return done(ctx.router.requestLetter(letterId, prequalificationId, { purchasePriceCents, loanAmountCents, property }, me(ctx)), () => ({ letterId }));
  },

  issue_letter: (ctx) => {
    const { letter } = ctx.body as Body;
    if (letter.providerId !== me(ctx)) return { forbidden: `a letter from ${letter.providerId}` };
    const q = ctx.router.prequalifications.get(letter.prequalificationId);
    if (!q) return { notFound: `no prequalification ${letter.prequalificationId}` };
    if (q.providerId !== me(ctx)) return { forbidden: `prequalification ${letter.prequalificationId}` };
    return done(ctx.router.issueLetter(((ctx.raw as { letter?: unknown } | undefined)?.letter ?? letter) as never), () => ({ letterId: letter.id }));   // as received
  },

  /**
   * Anyone checks a letter: signed with a key the router holds for its lender (or its managed host's, where the lender
   * lets the host sign letters), unaltered and unexpired; and, where the router holds the prequalification it comes
   * from, that it still fits it (a withdrawn prequalification stops its letters).
   */
  verify_letter: (ctx) => {
    const { letter } = ctx.body as Body, now = ctx.now();
    const k = ctx.router.letterKeys(letter.providerId);
    if (!k) return { ok: { valid: false, issues: [`no keys on file for ${letter.providerId}`] } };
    // the letter as sent: the schema drops members a signature doesn't cover, which verifyLetter must see to refuse
    const issues = verifyLetter((ctx.raw as { letter?: unknown } | undefined)?.letter ?? letter, k.keys, k.host, now);
    const q = ctx.router.prequalifications.get(letter.prequalificationId);
    if (!issues.length && q && q.providerId === letter.providerId) issues.push(...letterFitsIssues(PrequalLetter.parse(letter), q, now));
    return { ok: { valid: issues.length === 0, issues } };
  },
};
