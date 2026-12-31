/**
 * Reference provider: an in-memory implementation of the Personal Finance Protocol operations for the mortgage flow.
 * It is the executable specification of how operations behave; production servers bind the same logic to HTTP and MCP.
 */
import type { LimitTableT } from "../core/limits";
import type { z } from "zod";
import { KeyObject } from "node:crypto";
import { FinancingProduct, type FinancingProductT } from "../core/financingProduct";
import { Household, Scenario, Application } from "../core/shopper";
import { Quote } from "../core/quote";
import { msg, type MessageT } from "../core/messages";
import { screenFinancingProduct } from "../engine/evaluate";
import { screenDepositProduct } from "../engine/deposits";
import { DepositProduct, type DepositProductT } from "../core/depositProduct";
import { OPERATIONS, DEPRECATED_OPERATIONS, CAPABILITY_VERSION, PROTOCOL_NAME, HEADERS, type OperationName } from "./protocol";
import { canonicalHash, quoteTermsMatch, verifyMandate, mandateBasics, intentConstraintIssues, type MandateClaimsT, type PersonKey } from "./mandates";
import { InfoRequest, fulfill, review } from "../core/infoRequests";
import { accessIssue, OPERATION_ACCESS, verifyRequest, type Principal } from "./security";
import { ROUTED, type Routing } from "./routed";
import { zodIssues, sameDigest } from "../core/primitives";
import { propertyFactsIssues } from "./propertyFacts";
import type { SigningKey } from "./registry";
import { instant } from "../core/primitives";

type Json = Record<string, unknown>;
type Result = { httpStatus: number; body: Json };
type AppT = z.infer<typeof Application>;
type QuoteT = z.infer<typeof Quote>;

export type ProviderOptions = {
  products: FinancingProductT[];
  households: z.input<typeof Household>[];
  /**
   * Keys that sign mandates for the people we serve: bound to a person and household (PersonKey), which every mandate
   * must then name, or bare, which are bound to the person and household of the first mandate they sign.
   */
  personKeys: Record<string, KeyObject | PersonKey>;
  now: () => string;
  estimate?: (scenario: z.infer<typeof Scenario>, product: FinancingProductT) => z.input<typeof Quote> | undefined;
  identityVerificationRequired?: boolean;                    // send the person to verify identity before delivery
  verifyRequestSignature?: (headers: Record<string, string>, body: unknown) => boolean;   // custom verifier (overridden by agentKeys)
  agentKeys?: Record<string, { key: KeyObject; agentId: string }>;   // RFC 9421 request-signature keys, by key id
  /**
   * Request signing (RFC 9421) is required by default: a credentialed operation is refused unless its signature verifies
   * (against agentKeys, or the custom verifier). "off" turns it off, for a deployment that authenticates calls another
   * way (behind an MCP server's OAuth, in a test). Open operations never need one.
   */
  requestSigning?: "required" | "off";
  authenticate?: (headers: Record<string, string>) => Principal | null;   // who is calling: role, subject, scopes (e.g. from an OAuth token)
  deletionDays?: number;                                     // after revocation, by when the provider must delete: 45 by default, the protocol's own choice, not a legal deadline; set what the applicable law requires
  humanStepUrl?: string;
  limits?: LimitTableT[];                                    // published loan limits, for products whose amounts refer to them
  depositProducts?: z.input<typeof DepositProduct>[];        // checking, savings, money market, and CDs, searched for deposit scenarios
  /**
   * The reference router and registry, for every operation this provider doesn't hold itself (quote requests,
   * signatures, documents, transactions, closing, underwriting, audit, registry records...). Without them those
   * operations answer 501. They go through the same checks as the rest: headers, signature, role, scope, idempotency.
   */
  routing?: Routing;
  /** Data services whose signed property facts this provider accepts (0.78.0): by domain, the keys each lists at its own domain. */
  dataServices?: Record<string, Record<string, SigningKey>>;
};

/** A dotted path's value in a body ("closing.id"). */
const at = (body: unknown, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), body);

/** The key id a mandate names: its JWS header's kid, or a passkey's credential id. */
function keyIdOf(m: unknown): string | undefined {
  const x = m as { format?: string; token?: string; credentialId?: string };
  if (x?.format?.startsWith("webauthn")) return x.credentialId;
  try { return x?.token ? (JSON.parse(Buffer.from(x.token.split(".")[0], "base64url").toString()) as { kid?: string }).kid : undefined; } catch { return undefined; }
}

export class ReferenceProvider {
  products = new Map<string, FinancingProductT>();
  depositProducts = new Map<string, DepositProductT>();
  households = new Map<string, z.infer<typeof Household>>();
  /** Scenarios seen, keyed by the household of the shopper who sent them (or "anonymous") and the scenario id. */
  scenarios = new Map<string, z.infer<typeof Scenario>>();
  /** Where a scenario is kept: under the calling shopper's household, so no other caller can replace the copy a lock reads. */
  private scenarioKey(id: string, household = this.principal?.role === "shopper" ? this.principal.subjectId : "anonymous") { return `${household}|${id}`; }
  applications = new Map<string, AppT>();
  quotes = new Map<string, QuoteT>();
  quotesByApplication = new Map<string, string[]>();
  idempotency = new Map<string, { hash: string; result: Result }>();
  /** People who have verified their identity, as "<householdRef> <personId>": each applicant verifies for themselves, not the household. */
  verifiedIdentity = new Set<string>();
  revokedMandates = new Set<string>();
  /** Documents consents given in fulfill_request, by mandate id → the application they were given on, so they can be withdrawn. */
  private documentConsents = new Map<string, string>();
  /** 1.1.0: each quote's standing intent to proceed, by the mandate that gave it, and what was withdrawn (kept for the record). */
  private intents = new Map<string, string>();
  readonly withdrawnIntents: { quoteId: string; mandateId: string; indicatedAt: string; withdrawnAt: string }[] = [];
  /** The people who have signed a verified mandate for each household: its borrowers, whatever the household record lists. */
  private signers = new Map<string, Set<string>>();
  /** The agent making the current call (its Agent-Id): a mandate delegated to one agent works only for that agent. */
  private callerAgent: string | undefined;
  private seq = 0;

  constructor(private o: ProviderOptions) {
    for (const p of o.products) this.products.set(p.id, FinancingProduct.parse(p));
    for (const p of o.depositProducts ?? []) { const d = DepositProduct.parse(p); this.depositProducts.set(d.id, d); }
    for (const h of o.households) { const hh = Household.parse(h); this.households.set(hh.id, hh); }
  }

  /** Provider side: a quote arrives for an application (e.g. after underwriting). */
  receiveProviderQuote(q: z.input<typeof Quote>) {
    const quote = Quote.parse(q);
    // a disclosure the person must be shown is acknowledged by its content's hash: without one it could never be
    const unhashed = quote.disclosures.filter((d) => d.mustPresent && !d.contentHash).map((d) => d.code);
    if (unhashed.length) throw new Error(`disclosures the person must be shown need a contentHash: ${unhashed.join(", ")}`);
    this.quotes.set(quote.id, quote);
    if (quote.applicationId) this.quotesByApplication.set(quote.applicationId, [...(this.quotesByApplication.get(quote.applicationId) ?? []), quote.id]);
    const app = quote.applicationId && this.applications.get(quote.applicationId);
    // a quote moves an application the provider has received to quoted; a draft or a decided one keeps its status
    if (app && ["delivered", "acknowledged", "in_review"].includes(app.status)) this.transition(app, "quoted", "provider");
  }

  /** A person finished a human-only step (identity verification) via the continue URL. It counts for that person only. */
  completeIdentityVerification(householdId: string, personId: string) { this.verifiedIdentity.add(`${householdId} ${personId}`); }

  /**
   * Handles one call. `body` is the request body: its raw text as received (a string), which is what a signature's
   * content digest covers, or an already-parsed value from an in-process caller. `target` is the method and path the
   * request was sent to, its path with any query (?a=1), and the host it was sent to when known; with agent keys, an
   * operation whose path has an id in it needs it, since the signature covers the real path and query, not the template.
   */
  handle(op: string, headers: Record<string, string>, rawBody: unknown, target?: { method: string; path: string; authority?: string }): Result {
    // the caller, its agent and its body are this call's alone: put back whatever was there before, even when the call
    // throws or a hook makes a call of its own, so one call's caller never carries into the next
    const saved = { principal: this.principal, callerAgent: this.callerAgent, rawBody: this.rawBody };
    this.principal = undefined; this.callerAgent = undefined; this.rawBody = undefined;
    try { return this.handleCall(op, headers, rawBody, target); }
    finally { this.principal = saved.principal; this.callerAgent = saved.callerAgent; this.rawBody = saved.rawBody; }
  }

  private handleCall(op: string, headers: Record<string, string>, rawBody: unknown, target?: { method: string; path: string; authority?: string }): Result {
    // 0.89.0: values trimmed, as a signature covers them (RFC 9421 2.1), so " abc" and "abc" are one idempotency key
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), typeof v === "string" ? v.trim() : v]));
    const requestId = h["request-id"];
    const err = (httpStatus: number, code: string, detail: string): Result => ({ httpStatus, body: { error: { code, detail }, requestId } });
    // an operation's old name, from before a rename, is answered as the operation it became, at its old route
    const legacy = Object.hasOwn(DEPRECATED_OPERATIONS, op) ? DEPRECATED_OPERATIONS[op] : undefined;
    if (legacy) op = legacy.now;
    const def = Object.hasOwn(OPERATIONS, op) ? OPERATIONS[op as OperationName] : undefined;   // own names only: not "constructor"
    if (!def) return err(404, "protocol.unknown_operation", op);
    const rest = legacy?.rest ?? def.rest;
    // an open operation (a registry read) needs no credentials: only the request id and version; a signature sent is still checked
    const open = !!OPERATION_ACCESS[op as OperationName]?.open, signed = !!(h["signature-input"] || h["signature"]);
    const signing = this.o.requestSigning ?? "required";
    // with signing off, an unsigned call needs no signature headers (one that's sent is still checked, as on an open operation)
    const unsigned = open || signing === "off";
    for (const k of (unsigned && !signed ? (open ? ["request-id", "protocol-version"] : ["agent-id", "request-id", "protocol-version"]) : ["agent-id", "signature-input", "signature", "request-id", "protocol-version"]) as (keyof typeof HEADERS)[])
      if (!h[k]) return err(400, "protocol.missing_header", k);
    if (def.mutating && !h["idempotency-key"]) return err(400, "protocol.missing_header", "idempotency-key");
    if (h["protocol-version"] !== CAPABILITY_VERSION) return err(400, "protocol.unsupported_version", `supported: ${CAPABILITY_VERSION}`);
    let body: unknown = rawBody;
    if (typeof rawBody === "string") { try { body = rawBody === "" ? {} : JSON.parse(rawBody); } catch { return err(400, "protocol.invalid_request", "the body isn't JSON"); } }
    if (signing === "required" && !open && !this.o.agentKeys && !this.o.verifyRequestSignature)
      // the server's own setup, not the caller's signature: a 500, so a correct caller isn't told its signature is wrong
      return err(500, "protocol.internal", "request signing is required and no agent keys are configured to check it (requestSigning: \"off\" turns it off)");
    if (this.o.agentKeys && (!unsigned || signed)) {
      if (!target && rest.includes("{")) return err(400, "protocol.invalid_request", `the request's method and path are needed to check its signature (${rest} has an id in it)`);
      const [method, path] = target ? [target.method, target.path] : rest.split(" ");
      const bad = verifyRequest({ method, path, ...(target?.authority ? { authority: target.authority } : {}), headers: h, body: typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody) }, this.o.agentKeys, Math.floor(Date.parse(this.o.now()) / 1000));
      if (bad.length) return err(401, "protocol.invalid_signature", bad.join("; "));
    } else if (this.o.verifyRequestSignature && (!unsigned || signed) &&!this.o.verifyRequestSignature(h, body)) return err(401, "protocol.invalid_signature", "request signature");
    let principal: Principal | undefined;
    if (this.o.authenticate) {
      const p = this.o.authenticate(h);
      const why = accessIssue(op as OperationName, p);
      if (why) return err(p ? 403 : 401, p ? "protocol.forbidden" : "protocol.unauthorized", why);
      principal = p!;
    }
    this.principal = principal;
    this.callerAgent = h["agent-id"];
    if (legacy && body && typeof body === "object")   // members renamed with the operation, checked under their new names (the signature covered the body as sent)
      body = Object.fromEntries(Object.entries(body as Record<string, unknown>).map(([k, v]) => [legacy.renamed[k] ?? k, v]));
    const parsed = def.request.safeParse(body);
    if (!parsed.success) return err(400, "protocol.invalid_request", zodIssues(parsed.error).join("; "));
    this.rawBody = body;
    // an id in the path is the request field it names ({closing.id}): a body about something else is refused
    if (target) {
      const names = [...rest.matchAll(/\{([A-Za-z.]+)\}/g)].map((m) => m[1]);
      const re = new RegExp(`^${rest.split(" ")[1].replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[A-Za-z.\\]+\}/g, "([^/]+)")}$`);   // the dot in {closing.id} was escaped just before, so a placeholder may hold a backslash
      const m = re.exec(target.path.split("?")[0]);
      if (names.length && !m) return err(400, "protocol.invalid_request", `the path doesn't match ${rest}`);
      for (const [i, name] of names.entries()) {
        const inBody = at(parsed.data, name), inPath = decodeURIComponent(m![i + 1]);
        if (inBody !== undefined && String(inBody) !== inPath) return err(400, "protocol.invalid_request", `the path's ${name} is ${inPath}, the body's is ${String(inBody)}`);
      }
    }

    if (def.mutating) {
      // A key is the caller's own (its role and subject as well as its Agent-Id, which a caller sets), so another caller's
      // replay neither returns that caller's result nor poisons it. The hash covers what the operation reads.
      const key = `${principal?.role ?? "anonymous"}|${principal?.subjectId ?? ""}|${h["agent-id"]}|${h["idempotency-key"]}`, hash = canonicalHash({ op, body: parsed.data });
      const prior = this.idempotency.get(key);
      if (prior) return prior.hash === hash ? prior.result : err(409, "protocol.idempotency_conflict", "key reused with a different request");
      const result = this.dispatch(op as OperationName, parsed.data as Json, requestId);
      this.idempotency.set(key, { hash, result });
      return result;
    }
    return this.dispatch(op as OperationName, parsed.data as Json, requestId);
  }

  private env(op: OperationName, requestId: string, status: "ok" | "needs_human" | "rejected", data?: Json, messages: MessageT[] = [], requiresHuman?: Json): Result {
    return { httpStatus: 200, body: {
      protocol: { name: PROTOCOL_NAME, capability: OPERATIONS[op].capability, version: CAPABILITY_VERSION },
      requestId, status, ...(data ? { data } : {}), messages, ...(requiresHuman ? { requiresHuman } : {}) } };
  }

  private human(reason: string) {
    const expiresAt = new Date(Date.parse(this.o.now()) + 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    return { reason, continueUrl: `${this.o.humanStepUrl ?? "https://provider.example/continue"}/${reason}`, expiresAt };
  }

  private transition(app: AppT, status: AppT["status"], by: "shopper" | "publisher" | "provider") {
    app.status = status; app.events.push({ status, at: this.o.now(), by });
  }

  private bareKeyOwners = new Map<string, { personId: string; householdRef: string }>();

  private ctxFor(scenario: z.infer<typeof Scenario>) {
    return { scenario, household: scenario.householdRef ? this.households.get(scenario.householdRef) : undefined, asOf: scenario.asOf, limits: this.o.limits };
  }

  private verify(m: unknown, types: MandateClaimsT["type"][], subject: string): { claims?: MandateClaimsT; messages: MessageT[] } {
    const v = verifyMandate(m as never, this.o.personKeys, this.o.now());
    if (!v.ok) return { messages: [v.message] };
    // a bare key isn't tied to anyone until it signs: from then on it signs only for that person and household
    const kid = keyIdOf(m), entry = kid && Object.hasOwn(this.o.personKeys, kid) ? this.o.personKeys[kid] : undefined;
    if (kid && entry instanceof KeyObject) {
      const seen = this.bareKeyOwners.get(kid);
      if (seen && (seen.personId !== v.claims.personId || seen.householdRef !== v.claims.subject))
        return { messages: [msg("mandate.scope_mismatch", { content: "This key already signs for another person or household." })] };
      if (!seen) this.bareKeyOwners.set(kid, { personId: v.claims.personId, householdRef: v.claims.subject });
    }
    if (v.claims.subject === subject) this.signers.set(subject, (this.signers.get(subject) ?? new Set()).add(v.claims.personId));
    // withdrawn mandates are the household's own: another household's mandate with the same id isn't touched
    if (this.revokedMandates.has(`${subject}|${v.claims.id}`)) return { claims: v.claims, messages: [msg("mandate.revoked")] };
    return { claims: v.claims, messages: mandateBasics(v.claims, types, subject, this.o.now()) };
  }

  private principal: Principal | undefined;
  /** The current call's body before parsing (routed adapters check signed records against it). */
  private rawBody: unknown;
  /** Ownership: a shopper's agent acts only for its household; a provider only on its own applications. */
  private ownsApp(app: AppT | undefined): boolean {
    const p = this.principal;
    if (!p || !app) return true;
    return p.role === "shopper" ? app.householdRef === p.subjectId : p.role === "provider" ? app.providerId === p.subjectId : true;
  }

  private dispatch(op: OperationName, b: Json, requestId: string): Result {
    const fail = (httpStatus: number, code: string, detail: string): Result => ({ httpStatus, body: { error: { code, detail }, requestId } });
    const forbidden = (what: string) => fail(403, "protocol.forbidden", `not yours: ${what}`), notFound = (what: string) => fail(404, "protocol.not_found", what);
    const appIdIn = (b.applicationId as string | undefined) ?? (b.quoteId ? this.quotes.get(b.quoteId as string)?.applicationId : undefined);
    if (appIdIn && !this.ownsApp(this.applications.get(appIdIn))) return forbidden("application");
    if (op === "create_application" && this.principal?.role === "shopper" && b.householdRef !== this.principal.subjectId) return forbidden("household");
    // A scenario that names a household reads that household's facts, so only its own shopper may name it, even on an open operation.
    const named = (b.scenario as { householdRef?: string } | undefined)?.householdRef;
    if (named && !(this.principal?.role === "shopper" && this.principal.subjectId === named)) return forbidden("household");
    switch (op) {
      case "search_products": {
        const scenario = b.scenario as z.infer<typeof Scenario>;
        this.scenarios.set(this.scenarioKey(scenario.id), scenario);
        if (scenario.family === "deposit") {   // deposit scenarios search deposit products, with what each pays and its minimums
          const ids = (b.productIds as string[] | undefined) ?? [...this.depositProducts.keys()];
          const results = ids.flatMap((id) => { const p = this.depositProducts.get(id); if (!p) return [];
            const e = screenDepositProduct(p, this.ctxFor(scenario));
            return [{ productId: p.id, institutionId: p.institutionId, decision: e.decision, messages: e.messages, fieldsUsed: e.fieldsUsed, ...(e.deposit ? { deposit: e.deposit } : {}) }]; });
          return this.env(op, requestId, "ok", { results });
        }
        const ids = (b.productIds as string[] | undefined) ?? [...this.products.keys()];
        const results = ids.flatMap((id) => { const p = this.products.get(id); if (!p) return [];
          const e = screenFinancingProduct(p, this.ctxFor(scenario));
          return [{ productId: p.id, institutionId: p.institutionId, decision: e.decision, messages: e.messages, fieldsUsed: e.fieldsUsed }]; });
        return this.env(op, requestId, "ok", { results });
      }
      case "estimate": {
        const scenario = b.scenario as z.infer<typeof Scenario>, p = this.products.get(b.productId as string);
        if (!p) return notFound("product");
        this.scenarios.set(this.scenarioKey(scenario.id), scenario);
        const e = screenFinancingProduct(p, this.ctxFor(scenario));
        const screening = { productId: p.id, institutionId: p.institutionId, decision: e.decision, messages: e.messages, fieldsUsed: e.fieldsUsed };
        const est = e.decision === "eligible" && this.o.estimate?.(scenario, p);
        if (est) { const q = Quote.parse(est); if (q.kind !== "estimate") throw new Error("estimates only"); this.quotes.set(q.id, q); return this.env(op, requestId, "ok", { screening, estimate: q }); }
        return this.env(op, requestId, e.decision === "ineligible" ? "rejected" : "ok", { screening }, e.messages);
      }
      case "create_application": {
        const id = `provider:app-${++this.seq}`;
        const app = Application.parse({ id, householdRef: b.householdRef, scenarioRef: b.scenarioId, providerId: b.providerId,
          status: "draft", events: [{ status: "draft", at: this.o.now(), by: "shopper" }] });
        this.applications.set(id, app);
        return this.env(op, requestId, "ok", { application: app });
      }
      case "submit_application": {
        const app = this.applications.get(b.applicationId as string);
        if (!app) return notFound("application");
        if (app.status !== "draft" && app.status !== "consented")
          return this.env(op, requestId, "rejected", { application: app }, [msg("application.invalid_transition", { content: `Can't submit from ${app.status}.` })]);
        const v = this.verify(b.consent, ["data_sharing_consent"], app.householdRef);
        const c = v.claims as Extract<MandateClaimsT, { type: "data_sharing_consent" }> | undefined;
        const issues = [...v.messages];
        if (c && (c.providerId !== app.providerId || c.applicationId !== app.id)) issues.push(msg("mandate.scope_mismatch", { content: "Consent names a different provider or application." }));
        if (c?.ssn && !c.humanPresent) issues.push(msg("mandate.human_required", { content: "Sharing an SSN needs the person present." }));
        if (c && c.fields.includes("transactions") !== (c.transactions != null))
          issues.push(msg("mandate.scope_mismatch", { content: "Raw transactions need a transactions scope (months and accounts), and a scope needs the transactions field." }));
        if (c?.transactions && !c.humanPresent) issues.push(msg("mandate.human_required", { content: "Sharing raw transactions needs the person present." }));
        // 0.78.0: signed property facts, checked at receipt against the service's own keys, on this provider's clock
        const facts = (b.propertyFacts ?? []) as unknown[];
        for (const [i, f] of facts.entries())
          for (const p of propertyFactsIssues(f, (d) => (Object.hasOwn(this.o.dataServices ?? {}, d) ? this.o.dataServices![d] : undefined), this.o.now()))
            issues.push(msg("operation.refused", { content: `propertyFacts[${i}]: ${p}` }));
        if (issues.length) return this.env(op, requestId, "rejected", { application: app }, issues);
        if (facts.length) app.propertyFacts = facts as Record<string, unknown>[];
        app.consent = { fields: c!.fields, grantedAt: c!.issuedAt, ssn: c!.ssn, expiresAt: c!.expiresAt, mandateId: c!.id, transactions: c!.transactions,
          ...(c!.dateOfBirth ? { dateOfBirth: true } : {}), ...(c!.governmentMonitoring ? { governmentMonitoring: true } : {}) };
        if (app.status === "draft") this.transition(app, "consented", "shopper");
        // each applicant verifies their own identity: the applicants named, or else the person who consented
        const unverified = this.o.identityVerificationRequired ? (app.applicants?.map((a) => a.personId) ?? [c!.personId]).filter((p) => !this.verifiedIdentity.has(`${app.householdRef} ${p}`)) : [];
        if (unverified.length)
          return this.env(op, requestId, "needs_human", { application: app }, [msg("human.required", { type: "info", severity: "advisory", content: `${unverified.join(", ")} must verify their identity with the provider.` })], this.human("identity_verification"));
        app.deliveredAt = this.o.now(); app.export = { format: "mismo_3_4", documentRef: `provider:doc-${app.id}` };
        this.transition(app, "delivered", "publisher");
        // The router serving routed operations (underwriting, closing, e-signing) holds the application under the same
        // consent, for this provider only, as revoke_consent already withdraws it there. Delivery has happened either way;
        // a router that can't take it is reported, since routed operations then won't find the application.
        const routed = this.o.routing?.router.shareApplication(app, app.providerId, b.consent as never) ?? [];
        const notShared = routed.length ? [msg("operation.refused", { type: "warning", severity: "advisory",
          content: `Delivered, but the router wasn't given the application, so routed operations can't see it: ${routed.join("; ")}` })] : [];
        return this.env(op, requestId, "ok", { application: app }, notShared);
      }
      case "get_application": {
        const app = this.applications.get(b.applicationId as string);
        return app ? this.env(op, requestId, "ok", { application: app }) : notFound("application");
      }
      case "list_quotes": {
        const quotes = (this.quotesByApplication.get(b.applicationId as string) ?? []).map((id) => this.quotes.get(id)!);
        return this.env(op, requestId, "ok", { quotes });
      }
      case "request_lock": {
        const quote = this.quotes.get(b.quoteId as string);
        if (!quote) return notFound("quote");
        const app = quote.applicationId ? this.applications.get(quote.applicationId) : undefined;
        if (quote.kind !== "provider_quote" || !app) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "Only a provider's quote on an application can be locked." })]);
        if (app.consent?.revokedAt) return this.env(op, requestId, "rejected", undefined, [msg("consent.revoked", { content: "The consent behind this application was withdrawn." })]);
        if (instant(quote.expiresAt) <= instant(this.o.now())) return this.env(op, requestId, "rejected", undefined, [msg("quote.expired")]);
        // Only a live financing quote locks, and only once: changing a lock goes through change_lock, not a second lock.
        if (quote.status !== "active" || quote.detail.family !== "financing") return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: `A ${quote.detail.family} quote that's ${quote.status} can't be locked.` })]);
        if (quote.commitment?.kind === "lock" && quote.commitment.status === "locked" && (!quote.commitment.expiresAt || instant(quote.commitment.expiresAt) > instant(this.o.now())))
          return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: `This quote is already locked until ${quote.commitment.expiresAt}.` })]);
        const lockEnds = new Date(Date.parse(this.o.now()) + (b.lockDays as number) * 86400_000);
        if (Number.isNaN(lockEnds.getTime())) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "That lock period can't be represented as a date." })]);
        // 1. Required disclosures reached the person, exactly as hashed.
        const required = quote.disclosures.filter((d) => d.mustPresent);
        if (required.length) {
          const ack = b.disclosureAcknowledgment ? this.verify(b.disclosureAcknowledgment, ["disclosure_acknowledgment"], app.householdRef) : undefined;
          const a = ack?.claims as Extract<MandateClaimsT, { type: "disclosure_acknowledgment" }> | undefined;
          const covered = a && a.humanPresent && a.quoteId === quote.id && ack!.messages.length === 0
            && required.every((d) => a.disclosures.some((x) => x.code === d.code && sameDigest(x.contentHash, d.contentHash)));
          if (!covered) return this.env(op, requestId, "needs_human", undefined, [msg("disclosure.must_present", { content: `Show and acknowledge: ${required.map((d) => d.code).join(", ")}.` })], this.human("disclosure_acknowledgment"));
        }
        // 2. The person accepted this exact quote, or delegated within limits.
        const v = this.verify(b.acceptance, ["lock_acceptance", "intent"], app.householdRef);
        const issues = [...v.messages];
        const c = v.claims;
        if (c?.type === "lock_acceptance") {
          if (!c.humanPresent) issues.push(msg("mandate.human_required"));
          // the terms the person accepted: what the provider records on the quote later (intent to proceed) doesn't change them
          if (c.quoteId !== quote.id || !quoteTermsMatch(c.quoteHash, quote)) issues.push(msg("mandate.scope_mismatch", { content: "Accepted a different version of this quote." }));
          if (c.lockDays !== b.lockDays) issues.push(msg("mandate.scope_mismatch", { content: `The person accepted a ${c.lockDays}-day lock, not ${b.lockDays} days.` }));
        } else if (c?.type === "intent") {
          const parties = [quote.provider.institutionId, quote.lenderOfRecordId].filter(Boolean) as string[];
          if (c.scope.providerIds && !parties.some((p) => c.scope.providerIds!.includes(p))) issues.push(msg("mandate.scope_mismatch", { content: "Neither the quoting provider nor the lender of record is covered by the intent mandate." }));
          if (c.scope.productIds && (!quote.productId || !c.scope.productIds.includes(quote.productId))) issues.push(msg("mandate.scope_mismatch", { content: "The intent mandate doesn't cover this product." }));
          if (c.agentId !== this.callerAgent) issues.push(msg("mandate.scope_mismatch", { content: `The intent mandate was given to ${c.agentId}, not ${this.callerAgent}.` }));
          const scenario = this.scenarios.get(this.scenarioKey(quote.scenarioId, app.householdRef));   // the household's own copy
          issues.push(...intentConstraintIssues(c, "request_lock", { quote, scenario, inputs: { lockDays: b.lockDays } }));   // a limit may name the lock period asked for
        }
        if (issues.length) return this.env(op, requestId, "rejected", undefined, issues);
        // One live lock per application: a loan closes on one rate. Switching quotes means canceling the lock first (or
        // letting it expire); another lender's application is a different application and keeps its own.
        const live = (this.quotesByApplication.get(app.id) ?? []).map((id) => this.quotes.get(id)).find((q) => q && q.id !== quote.id
          && q.commitment?.kind === "lock" && ["locked", "extended", "float_down"].includes(q.commitment.status) && (!q.commitment.expiresAt || instant(q.commitment.expiresAt) > instant(this.o.now())));
        if (live) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: `This application already has a live lock, on quote ${live.id} until ${live.commitment!.kind === "lock" ? live.commitment!.expiresAt : "?"}: cancel it or let it expire before locking another quote.` })]);
        const lockedAt = this.o.now(), expiresAt = lockEnds.toISOString().replace(/\.\d{3}Z$/, "Z");
        quote.commitment = { kind: "lock", status: "locked", lockedAt, lockDays: b.lockDays as number, expiresAt, extensions: [] };
        return this.env(op, requestId, "ok", { quoteId: quote.id, lock: { status: "locked", lockedAt, expiresAt } });
      }
      case "open_conditions": {
        const app = this.applications.get(b.applicationId as string);
        if (!app) return notFound("application");
        if (app.consent?.revokedAt) return this.env(op, requestId, "rejected", undefined, [msg("consent.revoked", { content: "The consent behind this application was withdrawn." })]);
        if (!app.deliveredAt) return this.env(op, requestId, "rejected", undefined, [msg("request.invalid_transition", { content: "Conditions follow delivery: this application hasn't been delivered." })]);
        // A condition starts open and empty, by the provider: nothing pre-filled in the borrower's name, no status skipped ahead.
        const incoming = (b.conditions as unknown[]).map((c) => InfoRequest.parse({ ...(c as object), status: "open", fulfillments: [], thread: [], history: [{ status: "open", at: this.o.now(), by: "provider" }] }));
        const issues: MessageT[] = [];
        const keys = incoming.map((c) => c.key);
        for (const k of new Set(keys.filter((k, i) => keys.indexOf(k) !== i))) issues.push(msg("request.invalid_transition", { content: `${k}: two conditions with this key` }));
        for (const c of incoming) {
          if (c.stage === "pre_quote") issues.push(msg("request.invalid_transition", { content: `${c.key}: application conditions are prior_to_approval, prior_to_docs, or prior_to_funding` }));
          if (app.conditions.some((x) => x.key === c.key)) issues.push(msg("request.invalid_transition", { content: `${c.key}: a condition with this key already exists` }));
        }
        if (issues.length) return this.env(op, requestId, "rejected", undefined, issues);
        app.conditions.push(...incoming);
        return this.env(op, requestId, "ok", { conditions: app.conditions });
      }
      case "fulfill_request": {
        const app = this.applications.get(b.applicationId as string);
        const cond = app?.conditions.find((x) => x.key === b.key);
        if (!app || !cond) return notFound("condition");
        if (app.consent?.revokedAt) return this.env(op, requestId, "rejected", { condition: cond }, [msg("consent.revoked")]);
        const f = b.fulfillment as { documentIds?: string[]; values?: Record<string, unknown>; explanation?: { textHash: string } };
        const issues: MessageT[] = [];
        let consentOk = false, attestationHash: string | undefined;
        if (b.consent) {
          const v = this.verify(b.consent, ["data_sharing_consent"], app.householdRef);
          const c = v.claims as Extract<MandateClaimsT, { type: "data_sharing_consent" }> | undefined;
          issues.push(...v.messages);
          if (c) {
            if (c.providerId !== app.providerId || c.applicationId !== app.id) issues.push(msg("mandate.scope_mismatch", { content: "Consent names a different provider or application." }));
            // documents are covered by kind (on a document request, whose kind is known) or by id; a field or other request has no kind to go by
            const byKind = !!cond.document && !!c.documents?.kinds?.includes(cond.document.kind), byId = !!f.documentIds?.every((id) => c.documents?.ids?.includes(id));
            if (f.documentIds?.length && (!c.documents || (!byKind && !byId))) issues.push(msg("mandate.scope_mismatch", { content: "Consent doesn't cover these documents." }));
            if (f.documentIds?.length && !issues.length) this.documentConsents.set(c.id, app.id);
            if (f.documentIds?.length && !c.humanPresent) issues.push(msg("mandate.human_required", { content: "Sharing documents needs the person present." }));
            if (f.values && Object.keys(f.values).some((k) => !c.fields.includes(k))) issues.push(msg("mandate.scope_mismatch", { content: "Consent doesn't cover these fields." }));
            consentOk = !issues.length;
          }
        }
        if (b.attestation) {
          const v = this.verify(b.attestation, ["attestation"], app.householdRef);
          const a = v.claims as Extract<MandateClaimsT, { type: "attestation" }> | undefined;
          issues.push(...v.messages);
          if (a && (!a.humanPresent || a.requestKey !== cond.key || a.applicationId !== app.id)) issues.push(msg("mandate.scope_mismatch", { content: "The attestation is for a different request, or the person wasn't present." }));
          else if (a) attestationHash = a.textHash;
        }
        if (issues.length) return this.env(op, requestId, "rejected", { condition: cond }, issues);
        const problems = fulfill(cond, b.fulfillment as never, { consent: consentOk, attestationHash }, this.o.now(), "borrower");
        if (problems.length) return this.env(op, requestId, "rejected", { condition: cond }, problems.map((p) =>
          msg(p.includes("attest") ? "request.attestation_required" : "request.not_fulfilled", { content: p })));
        return this.env(op, requestId, "ok", { condition: cond });
      }
      case "review_request": {
        const app = this.applications.get(b.applicationId as string);
        const cond = app?.conditions.find((x) => x.key === b.key);
        if (!app || !cond) return notFound("condition");
        const problems = review(cond, b.to as "cleared", this.o.now(), "provider", b.note as string | undefined);
        return problems.length ? this.env(op, requestId, "rejected", { condition: cond }, problems.map((p) => msg("request.invalid_transition", { content: p })))
          : this.env(op, requestId, "ok", { condition: cond });
      }
      case "post_message": {
        const app = this.applications.get(b.applicationId as string);
        const cond = app?.conditions.find((x) => x.key === b.key);
        if (!app || !cond) return notFound("condition");
        const m = b.message as { id: string; from: { kind: string; id: string; onBehalfOf?: string }; documentIds?: string[] };
        // who sent it is the caller: a shopper's agent for its household, the provider's people or system for the provider
        const p = this.principal;
        if (p?.role === "shopper" && (m.from.kind === "system" || (m.from.kind === "agent" && m.from.onBehalfOf !== app.householdRef)))
          return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "A shopper's message is from the person, or an agent acting for their household." })]);
        const borrowers = new Set([...(this.households.get(app.householdRef)?.people ?? []).map((x) => x.id), ...(this.signers.get(app.householdRef) ?? [])]);
        if (p?.role === "provider" && (m.from.kind === "agent" || (m.from.kind === "person" && borrowers.has(m.from.id))))
          return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "A provider's message is from its people or its system, not the borrower or the borrower's agent." })]);
        if (cond.thread.some((x) => x.id === m.id)) return this.env(op, requestId, "rejected", undefined, [msg("request.invalid_transition", { content: `A message ${m.id} is already on this thread.` })]);
        if (m.documentIds?.length && p?.role !== "provider") {
          if (app.consent?.revokedAt) return this.env(op, requestId, "rejected", undefined, [msg("consent.revoked")]);
          if (!app.consent?.fields.includes("documents")) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "Documents go to the lender under a consent that covers documents (fulfill_request)." })]);
        }
        cond.thread.push(b.message as never);
        return this.env(op, requestId, "ok", { condition: cond });
      }
      case "indicate_intent_to_proceed": {
        const quote = this.quotes.get(b.quoteId as string);
        const app = quote?.applicationId ? this.applications.get(quote.applicationId) : undefined;
        if (!quote || !app || !quote.loanEstimate) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "Intent to proceed needs a provider quote with a Loan Estimate." })]);
        if (app.consent?.revokedAt) return this.env(op, requestId, "rejected", undefined, [msg("consent.revoked", { content: "The consent behind this application was withdrawn." })]);
        if (!quote.loanEstimate.deliveredAt) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "Intent to proceed follows delivery of the Loan Estimate." })]);
        if (instant(quote.expiresAt) <= instant(this.o.now())) return this.env(op, requestId, "rejected", undefined, [msg("quote.expired")]);
        if (quote.loanEstimate.intentToProceedAt) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: `Intent to proceed was already indicated at ${quote.loanEstimate.intentToProceedAt}.` })]);
        const v = this.verify(b.mandate, ["intent_to_proceed"], app.householdRef);
        const c = v.claims as Extract<MandateClaimsT, { type: "intent_to_proceed" }> | undefined;
        const issues = [...v.messages];
        const leHash = quote.disclosures.find((d) => d.documentId === quote.loanEstimate!.documentId)?.contentHash;
        if (c && (!c.humanPresent || c.quoteId !== quote.id || !sameDigest(c.loanEstimateHash, leHash))) issues.push(msg("mandate.scope_mismatch", { content: "The intent to proceed is for a different Loan Estimate, or the person wasn't present." }));
        // 1.1.0: a provider or application it also names must be this quote's, as a withdrawal's must
        else if (c && ((c.providerId && c.providerId !== quote.provider.institutionId) || (c.applicationId && c.applicationId !== app.id)))
          issues.push(msg("mandate.scope_mismatch", { content: "The intent to proceed names a different provider or application." }));
        if (issues.length) return this.env(op, requestId, "rejected", undefined, issues);
        quote.loanEstimate.intentToProceedAt = this.o.now();
        this.intents.set(quote.id, c!.id);
        return this.env(op, requestId, "ok", { quoteId: quote.id, intentToProceedAt: quote.loanEstimate.intentToProceedAt });
      }
      case "withdraw_intent_to_proceed": {
        // 1.1.0: the person withdraws their intent to proceed. The provider is told (this is its endpoint); nothing it has
        // already charged is undone, and the application and its consent stand. The person may state intent again later.
        const quote = this.quotes.get(b.quoteId as string);
        const app = quote?.applicationId ? this.applications.get(quote.applicationId) : undefined;
        const standing = quote ? this.intents.get(quote.id) : undefined;
        if (!quote || !app || !quote.loanEstimate?.intentToProceedAt || !standing) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "There's no intent to proceed on this quote to withdraw." })]);
        const v = this.verify(b.revocation, ["revocation"], app.householdRef);
        const c = v.claims as Extract<MandateClaimsT, { type: "revocation" }> | undefined;
        const issues = [...v.messages];
        if (c && (c.revokesMandateId !== standing || (c.applicationId && c.applicationId !== app.id) || (c.providerId && c.providerId !== quote.provider.institutionId)))
          issues.push(msg("mandate.scope_mismatch", { content: "The revocation names a different intent to proceed, application or provider." }));
        if (issues.length) return this.env(op, requestId, "rejected", undefined, issues);
        const withdrawnAt = this.o.now();
        this.withdrawnIntents.push({ quoteId: quote.id, mandateId: standing, indicatedAt: quote.loanEstimate.intentToProceedAt, withdrawnAt });
        this.revokedMandates.add(`${app.householdRef}|${standing}`);   // that mandate can't be presented again; a new intent is a new mandate
        this.intents.delete(quote.id);
        delete quote.loanEstimate.intentToProceedAt;
        return this.env(op, requestId, "ok", { quoteId: quote.id, withdrawnAt });
      }
      case "revoke_consent": {
        const app = this.applications.get(b.applicationId as string);
        if (!app?.consent) return this.env(op, requestId, "rejected", undefined, [msg("mandate.scope_mismatch", { content: "There's no consent on this application to revoke." })]);
        // once withdrawn, it stays withdrawn: a second revocation can't move the deletion deadline or undo the provider's confirmation
        if (app.consent.revokedAt) return this.env(op, requestId, "rejected", undefined, [msg("mandate.revoked", { content: `The consent was already withdrawn at ${app.consent.revokedAt}.` })]);
        const v = this.verify(b.revocation, ["revocation"], app.householdRef);
        const c = v.claims as Extract<MandateClaimsT, { type: "revocation" }> | undefined;
        const issues = [...v.messages];
        // a documents consent given on this application (in fulfill_request): withdrawn, so it shares nothing more
        if (c && !issues.length && c.revokesMandateId !== app.consent.mandateId && this.documentConsents.get(c.revokesMandateId) === app.id) {
          this.revokedMandates.add(`${app.householdRef}|${c.revokesMandateId}`);
          // the router serving routed operations withdraws it too: what it shared under it ends, not only new uses
          this.o.routing?.router.revokeConsent(b.revocation as never, app.householdRef);
          this.o.routing?.router.revokedMandates.add(c.revokesMandateId);
          return this.env(op, requestId, "ok", { revokedAt: this.o.now(), consentId: c.revokesMandateId });
        }
        if (c && (c.revokesMandateId !== app.consent.mandateId || (c.applicationId && c.applicationId !== app.id)))
          issues.push(msg("mandate.scope_mismatch", { content: "The revocation names a different consent or application." }));
        if (issues.length) return this.env(op, requestId, "rejected", undefined, issues);
        const now = this.o.now();
        const dueBy = new Date(Date.parse(now) + (this.o.deletionDays ?? 45) * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
        app.consent.revokedAt = now;
        app.consent.deletion = { requestedAt: now, dueBy, retained: [] };
        this.revokedMandates.add(`${app.householdRef}|${app.consent.mandateId!}`);
        // the router serving routed operations withdraws it too: what it shared under it ends, not only new uses
        this.o.routing?.router.revokeConsent(b.revocation as never, app.householdRef);
        this.o.routing?.router.revokedMandates.add(app.consent.mandateId!);
        return this.env(op, requestId, "ok", { revokedAt: now, deletionDueBy: dueBy });
      }
      case "confirm_deletion": {
        const app = this.applications.get(b.applicationId as string);
        if (!app?.consent?.revokedAt || !app.consent.deletion) return this.env(op, requestId, "rejected", undefined, [msg("application.invalid_transition", { content: "Deletion follows a revocation." })]);
        app.consent.deletion.confirmedAt = this.o.now();
        app.consent.deletion.retained = b.retained as never;
        return this.env(op, requestId, "ok", { confirmedAt: app.consent.deletion.confirmedAt });
      }
      default: {   // everything else, through the reference router and registry (src/protocol/routed)
        const adapter = ROUTED[op], routing = this.o.routing;
        if (!adapter || !routing) return fail(501, "protocol.not_implemented", `${op} is implemented by the reference router; configure routing to serve it`);
        if (!this.principal && !OPERATION_ACCESS[op].open) return fail(401, "protocol.unauthorized", `${op} acts for the caller, so it needs to know who is calling (authenticate)`);
        const r = adapter({ ...routing, principal: this.principal, body: b, raw: this.rawBody, now: this.o.now });
        if ("forbidden" in r) return forbidden(r.forbidden);
        if ("notFound" in r) return notFound(r.notFound);
        if ("refused" in r) return this.env(op, requestId, "rejected", undefined, r.refused.map((content) => msg("operation.refused", { content })));
        const out = OPERATIONS[op].response.safeParse(r.ok);   // what the operation declares, or a bug in the adapter
        if (!out.success) return { httpStatus: 500, body: { error: { code: "protocol.internal", detail: `${op}'s response doesn't match its schema: ${out.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }, requestId } };
        return this.env(op, requestId, "ok", r.ok);
      }
    }
  }
}
