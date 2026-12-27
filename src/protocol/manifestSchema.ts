/**
 * The manifest (0.95.0, from protocol.ts): what a publisher serves at /.well-known/personal-finance.json, the
 * capabilities it can list, and the rules between them. It imports no crypto and no operation schemas, so a Worker
 * without nodejs_compat can build and check its own manifest with personal-finance-protocol/manifest. protocol.ts
 * re-exports all of it.
 */
import { z } from "zod";
import { Hostname, RecordId, writtenFor, SINCE_0_67 } from "../core/primitives";
import { ManagedHost, PUBLISHABLE, RecordKey, KeyChange } from "./registryRecords";
import { ServiceRoles } from "../core/institution";

export const PROTOCOL_NAME = "personal-finance";
export const CAPABILITY_VERSION = "2026-11-18";   // capabilities are versioned by date, independently of the schema

export const CAPABILITIES = {
  "org.personalfinanceprotocol.products": "Search and screen products for a scenario, with explanations.",
  "org.personalfinanceprotocol.estimates": "Publisher estimates for a scenario and product. Never commitments.",
  "org.personalfinanceprotocol.applications": "Create, consent, submit, and track applications to one provider.",
  "org.personalfinanceprotocol.quotes": "Retrieve provider quotes for an application.",
  "org.personalfinanceprotocol.locks": "Accept a quote's rate lock under a signed mandate.",
  "org.personalfinanceprotocol.watches": "Alerts when a rate, APY, payment, or premium crosses a shopper's threshold, or when they may newly qualify, for any product family.",
  "org.personalfinanceprotocol.requests": "Send anonymous quote requests to providers and collect their responses.",
  "org.personalfinanceprotocol.responses": "For providers: acknowledge, quote, ask for information, or decline a quote request.",
  "org.personalfinanceprotocol.providers": "Publish a provider's public profile: what it accepts, delivery, response channels, commitments.",
  "org.personalfinanceprotocol.registry": "Publish signed records (products, profiles, licenses) to a registry, and read them with their full history.",
  "org.personalfinanceprotocol.discovery": "Find providers by what they accept, and products a scenario qualifies for, across a registry.",
  "org.personalfinanceprotocol.notifications": "Keep a request's borrowers informed by email, text, or their own agent, and take quotes they forward.",
  "org.personalfinanceprotocol.prequalification": "Prequalify or preapprove borrowers under consent, and issue signed letters for an offer anyone can check.",
  "org.personalfinanceprotocol.signatures": "Ask borrowers to sign documents after E-SIGN consent, and take native signatures or a signing service's evidence.",
  "org.personalfinanceprotocol.documents": "Share a shopper's documents with providers by grant, fetched through the holder and logged.",
  "org.personalfinanceprotocol.transactions": "Record a purchase and its parties, and give participants scoped access.",
  "org.personalfinanceprotocol.closing": "Under review: Closing Disclosures, changed circumstances, the closing and funding, waiting periods and tolerances as indicative facts, and wire instructions anyone can check.",
  "org.personalfinanceprotocol.audit": "Under review: a lender's audit trail, a hash chain its compliance staff read under finance:audit, and signed exam packages it gives an examiner who asks.",
  "org.personalfinanceprotocol.underwriting": "Record credit reports, verifications, automated underwriting findings, the appraisal, application status, and rate-lock changes.",
} as const;
export type Capability = keyof typeof CAPABILITIES;

/**
 * What each capability's operations need (0.95.0): credentials (any operation that isn't open) and mandates (any that
 * takes one). The manifest's rules read this instead of the operations table, which pulls in every operation's schema
 * and node:crypto. test/package.test.ts derives it again from OPERATIONS and OPERATION_ACCESS and fails if they differ.
 */
export const CAPABILITY_NEEDS: Record<Capability, { credentialed: boolean; mandate: boolean }> = {
  "org.personalfinanceprotocol.products": { credentialed: false, mandate: false },
  "org.personalfinanceprotocol.estimates": { credentialed: false, mandate: false },
  "org.personalfinanceprotocol.applications": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.quotes": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.locks": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.watches": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.requests": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.responses": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.providers": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.registry": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.discovery": { credentialed: false, mandate: false },
  "org.personalfinanceprotocol.notifications": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.prequalification": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.signatures": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.documents": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.transactions": { credentialed: true, mandate: true },
  "org.personalfinanceprotocol.closing": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.audit": { credentialed: true, mandate: false },
  "org.personalfinanceprotocol.underwriting": { credentialed: true, mandate: true },
};

/** Where a capability's specification is published: SPEC_BASE, then its version (CAPABILITY_VERSION unless given), then the capability's last name. */
export const SPEC_BASE = "https://personalfinanceprotocol.org/spec";
/**
 * The `spec` URL a manifest lists for a capability (0.104.0), so a publisher builds it instead of typing it:
 * capabilitySpecUrl("org.personalfinanceprotocol.quotes") is https://personalfinanceprotocol.org/spec/2026-11-18/quotes.
 */
export function capabilitySpecUrl(capability: Capability, version: string = CAPABILITY_VERSION): string {
  if (typeof capability !== "string" || !Object.hasOwn(CAPABILITIES, capability)) throw new Error(`${String(capability).slice(0, 60)} isn't one of the protocol's capabilities`);
  if (typeof version !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(version)) throw new Error("a capability version is a date, YYYY-MM-DD");
  return `${SPEC_BASE}/${version}/${capability.split(".").at(-1)}`;
}

/** Served at /.well-known/personal-finance.json. Agents read it before calling anything. */
export const Manifest = z.object({
  protocol: z.literal(PROTOCOL_NAME),
  schemaVersion: z.string(),
  publisher: z.object({ name: z.string(), url: z.url(), institutionId: RecordId.optional() }),
  /** 0.109.1: what the publisher does for others, as Institution.serviceRoles: for a keys-only service (a signing service) with no institution record, so a directory can group it. */
  serviceRoles: ServiceRoles.optional(),
  capabilities: z.array(z.object({
    name: z.enum(Object.keys(CAPABILITIES) as [Capability, ...Capability[]]),
    version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    spec: z.url(),
  })).default([]),
  /**
   * Where the protocol is served, and whether sign-in is needed there: none (open operations only), optional (open
   * operations for anyone, and credentialed ones for a signed-in caller), or required.
   */
  bindings: z.array(z.object({ transport: z.enum(["rest", "mcp", "a2a"]), endpoint: z.url(), auth: z.enum(["none", "optional", "required"]).optional() })).default([]),
  /** Required once a listed capability has an operation that needs credentials (see the manifest rules below). */
  auth: z.object({
    poppy: z.url().optional(),                  // /.well-known/poppy.json: how a personal agent signs a person in
    /** An OAuth 2.1 authorization server that issues this publisher's access tokens; its metadata is at /.well-known/oauth-authorization-server. Any compliant issuer. */
    issuer: z.url().optional(),
    scopes: z.array(z.string()),
  }).optional(),
  /** Required once a listed capability has an operation that takes a mandate. */
  mandates: z.object({ formats: z.array(z.enum(["jws", "webauthn", "host-attested"])).min(1), keyDiscovery: z.string() }).optional(),
  /** Required once a listed capability has an operation that needs credentials and a REST binding is listed. */
  requestSigning: z.object({ standard: z.literal("rfc9421"), algorithms: z.array(z.string()) }).optional(),
  policies: z.object({ listingPolicy: z.url().optional(), ratingMethodology: z.url().optional(), disclosures: z.url().optional() }).default({}),
  /** Keys this publisher signs records with. Serving them from its own domain is what proves the domain to a registry. */
  recordKeys: z.array(RecordKey).optional(),
  /**
   * When this manifest adds or widens signing keys (record keys or a managed host): the publisher's statement, signed by
   * the keys a registry has pinned for it, that they authorize the new set. See keyPinning.ts and PROTOCOL section 11a.
   */
  keyChange: KeyChange.optional(),
  /**
   * Where a registry alerts this publisher when a change to its keys is held or adopted (0.71.0): an https webhook it
   * posts a notice to, signed with the registry's delivery key (RFC 9421). Pinned with the keys, so changing it is a key change.
   */
  keyAlerts: z.object({ webhook: z.url().refine((u) => u.startsWith("https://"), "the alert webhook is https") }).strict().optional(),
  /** A managed host that serves this manifest and may sign the listed kinds of record for the publisher, with its own keys. */
  host: ManagedHost.optional(),
  /**
   * 0.89.0: served at the publisher's domain itself, the subdomain its manifest is served from. A registry moves a
   * registration to a subdomain only when the domain's own manifest names it here: a subdomain can copy the domain's
   * public keys, so the keys alone don't show the domain chose it.
   */
  manifestHost: Hostname.optional(),
  /** A provider: where its signed provider profile (a published record) is hosted, on its own domain. 0.90.0: https. */
  profile: z.url().refine((u) => u.startsWith("https://"), "the profile URL is https").optional(),
  /**
   * A publisher: where it hosts its own signed records, as a JSON array of published records (schema: published-record),
   * or from 0.81.0 an index of pages (schema: hosted-record-index), on its own domain or a subdomain of it. A registry or agent can fetch them from there instead of waiting for them to
   * be pushed; each is checked against the keys in this manifest, as a pushed one is.
   */
  records: z.url().optional(),
  /** A router or publisher: keys it signs webhook deliveries with (RFC 9421), so providers can verify them without a shared secret. */
  deliveryKeys: z.array(RecordKey).optional(),
  /** Where this publisher's Universal Commerce Protocol profile is, when it also speaks UCP (it declares PFP there too). */
  ucp: z.url().optional(),
  /** Where this publisher's A2A Agent Card is (usually /.well-known/agent-card.json), when it also describes itself to A2A agents. */
  a2a: z.url().optional(),
  /** Registries this publisher publishes to. Its own manifest and records take precedence over their copies. */
  registries: z.array(z.url()).optional(),
  /** For a registry: what it hosts and the terms every record is under. */
  registry: z.object({
    hosts: z.array(z.enum(PUBLISHABLE)).min(1),
    listing: z.literal("every_valid_signed_record"),   // nothing is filtered at intake
    history: z.literal("append_only"),
    license: z.string().min(1),                         // SPDX id of the license records are published under, e.g. CC-BY-4.0
    snapshots: z.url().optional(),                      // where a full copy can be downloaded, for mirrors
  }).optional(),
}).superRefine((m, ctx) => {
  // A manifest lists at least one capability and where it's served. From 0.67.0 a manifest may instead only publish
  // keys, for a publisher that serves no operations, such as a signing service whose evidence routers verify.
  if (!m.capabilities.length && writtenFor(m.schemaVersion, SINCE_0_67)) {
    if (m.bindings.length) ctx.addIssue({ code: "custom", path: ["bindings"], message: "a manifest with no capabilities serves no operations: list no bindings" });
    // 0.101.0: or relies on a managed host's keys, as a manifest with capabilities may (PROTOCOL 11b)
    if (!m.recordKeys?.length && !m.host) ctx.addIssue({ code: "custom", path: ["recordKeys"], message: "a manifest with no capabilities publishes keys: list recordKeys, or a managed host" });
  } else {
    if (!m.capabilities.length) ctx.addIssue({ code: "custom", path: ["capabilities"], message: "list at least one capability" + (writtenFor(m.schemaVersion, SINCE_0_67) ? "" : " (a manifest that only publishes keys is valid from 0.67.0)") });
    if (!m.bindings.length) ctx.addIssue({ code: "custom", path: ["bindings"], message: "say where the listed capabilities are served (bindings)" });
  }
  // what the listed capabilities need: credentials for any non-open operation, mandates for any that take one,
  // request signing for credentialed operations over REST (MCP clients use the OAuth bearer instead)
  // 0.95.0: read from CAPABILITY_NEEDS, which test/package.test.ts holds to OPERATIONS and OPERATION_ACCESS
  const needs = m.capabilities.map((c) => CAPABILITY_NEEDS[c.name]);
  const credentialed = needs.some((n) => n.credentialed);
  if (credentialed && !m.auth) ctx.addIssue({ code: "custom", path: ["auth"], message: "a listed capability has operations that need credentials: say how to get them (auth)" });
  if (m.bindings.some((b) => b.auth === "optional" || b.auth === "required") && !m.auth) ctx.addIssue({ code: "custom", path: ["auth"], message: "a binding takes sign-in: say how to get credentials (auth)" });
  if (needs.some((n) => n.mandate) && !m.mandates) ctx.addIssue({ code: "custom", path: ["mandates"], message: "a listed capability takes mandates: say which formats and how person keys are found" });
  if (credentialed && m.bindings.some((b) => b.transport === "rest") && !m.requestSigning) ctx.addIssue({ code: "custom", path: ["requestSigning"], message: "credentialed operations over REST need request signing" });
  // a key id names one key within each list: a lookup by kid must not depend on which duplicate it finds (0.70.0)
  for (const [path, keys] of [["recordKeys", m.recordKeys], ["host", m.host?.keys], ["deliveryKeys", m.deliveryKeys]] as const) {
    const kids = (keys ?? []).map((k) => k.kid);
    if (new Set(kids).size !== kids.length) ctx.addIssue({ code: "custom", path: path === "host" ? ["host", "keys"] : [path], message: "each key has its own kid" });
  }
  const own = new Set(m.recordKeys?.map((k) => k.kid));
  if (m.host?.keys.some((k) => own.has(k.kid))) ctx.addIssue({ code: "custom", path: ["host", "keys"], message: "a host key can't share a kid with the publisher's own record keys" });
});
export type Manifest = z.infer<typeof Manifest>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type ManifestInput = z.input<typeof Manifest>;
