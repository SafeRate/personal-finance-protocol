/**
 * Mandates: signed, verifiable records of what a person authorized, following the AP2 pattern
 * (intent mandates for delegated tasks; specific mandates when the person is present).
 *
 * Wire format: a compact JWS signed with ES256 (ECDSA P-256), typ "pf-mandate+jwt", key id in the header.
 * This is a strict subset of SD-JWT VC: an issuer can later add selective disclosure without changing the claims.
 */
import { SchemaVersionTag, CreditPull, Digest, digestOf, digestMatches, digestsNameAlgorithm, digestProblem, writtenFor, SINCE_0_61, type DigestAlg } from "../core/primitives";
import { z } from "zod";
import { canonicalJson, canonicalHash, canonicalHashMatches } from "../core/canonical";
export { canonicalJson, canonicalHash, canonicalHashMatches };
import { JwsMandate } from "./jws";
export { JwsMandate };
import { b64u } from "./es256";
import { signWith, verifyWith, keyObjectAlg, signJws, canonicalB64u, pqRequiredAt, PQ_ACCEPTED, PQ_REQUIRED_FROM, ML_DSA, type MlDsaAlg, type MlDsaPublicKey, type MlDsaSecretKey, type SignatureAlg } from "./signatures";
import { createHash, createVerify, KeyObject } from "node:crypto";
import { Condition, ConditionGroup, IsoDateTime, RecordId } from "../core/primitives";
import { evaluateRules } from "../engine/evaluate";
import { msg, type MessageT } from "../core/messages";
import { PARTICIPANT_SCOPES } from "./transaction";

const Base = {
  schemaVersion: SchemaVersionTag,            // the version it was written for (from 0.50.0; optional)
  id: z.string(),
  subject: RecordId,                          // the household the person acts for
  personId: RecordId,                         // the person who signed: consent covers their own data, not the rest of the household's
  agentId: z.string().optional(),             // the agent the person authorized, if any
  issuedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  humanPresent: z.boolean(),                  // signed by the person in real time
};

/** Delegated task with limits: "lock a 30-year fixed if the rate is 6% or lower, before Dec 31". */
export const IntentMandate = z.object({ ...Base, type: z.literal("intent"),
  allowedOperations: z.array(z.enum(["search_products", "estimate", "submit_application", "request_lock", "place_order"])).min(1),
  constraints: z.array(z.object({ when: z.union([Condition, ConditionGroup]), note: z.string().optional() })).default([]),   // all must hold
  scope: z.object({ providerIds: z.array(RecordId).optional(), productIds: z.array(RecordId).optional() }).default({}),
  promptPlayback: z.string().optional(),      // the agent's restatement of the request, as the person approved it
});

/**
 * Consent to share specific fields with one provider. Sharing an SSN, raw transactions, documents or contact details
 * needs the person present (PROTOCOL section 6), whatever version the consent states: an agent acting alone can't give it.
 */
export const DataSharingConsent = z.object({ ...Base, type: z.literal("data_sharing_consent"),
  providerId: RecordId,
  applicationId: RecordId.optional(),        // an application, or
  requestId: RecordId.optional(),            // a quote request whose response the shopper chose (releasing contact details)
  prequalificationId: RecordId.optional(),   // or a prequalification the shopper asked for
  fields: z.array(z.string()).min(1), ssn: z.boolean(),
  /**
   * For an application with more than one applicant: this person intends to apply jointly with these others, stated
   * when applying (Regulation B comment 7(d)(1)-3). Each applicant signs their own.
   */
  jointWith: z.array(RecordId).min(1).optional(),
  /** Documents, only when named here, by kind (for fulfilling requests and conditions). */
  documents: z.object({
    kinds: z.array(z.string()).min(1).optional(),
    /** Specific documents, by id: shared now, fetched through the holder while the consent lasts. */
    ids: z.array(RecordId).min(1).optional(),
    /** When the shopper replaces a shared document with a new version: share it too and tell the provider, or not. */
    updates: z.enum(["share", "none"]).default("none"),
  }).refine((d) => d.kinds || d.ids, { message: "name documents by kind or by id" }).optional(),
  /** Raw transactions, only when named here: how many months, which accounts. Without it, providers get derived facts. */
  transactions: z.object({ months: z.number().int().min(1).max(24), accountIds: z.array(z.string()).optional() }).optional(),
}).superRefine((c, ctx) => {
  if (c.humanPresent) return;
  const what = [c.ssn && "an SSN", c.transactions && "raw transactions", c.documents && "documents", c.fields.includes("contact") && "contact details"].filter(Boolean);
  if (what.length) ctx.addIssue({ code: "custom", path: ["humanPresent"], message: `sharing ${what.join(", ")} needs the person present` });
});

/**
 * The person saw these required disclosures, exactly as hashed: a quote's, or (0.101.0) a provider's before any quote,
 * such as an affiliated business arrangement disclosure at referral (12 CFR 1024.15). Only a quote's covers a lock.
 */
export const DisclosureAcknowledgment = z.object({ ...Base, type: z.literal("disclosure_acknowledgment"),
  quoteId: RecordId.optional(), providerId: RecordId.optional(),
  disclosures: z.array(z.object({ code: z.string(), contentHash: z.string() })).min(1),
}).refine((m) => (m.quoteId == null) !== (m.providerId == null), { path: ["quoteId"], message: "an acknowledgment names a quote or, before one, a provider" });

/**
 * Consent to receive records and sign electronically (E-SIGN, 15 U.S.C. 7001(c)): the disclosure the person saw, by
 * version and the hash of its text, and that they showed they can open the documents. Withdrawn with a revocation.
 */
export const EsignConsent = z.object({ ...Base, type: z.literal("esign_consent"),
  providerId: RecordId,
  /** `sha256` is the disclosure text's digest: the name is historical, the value names its algorithm (bare hex, sha256, only before 0.61.0). */
  disclosure: z.object({ version: z.string().min(1), sha256: Digest }),
  accessDemonstrated: z.literal(true),                // 7001(c)(1)(C)(ii): consent given in a way that shows the person can access the records
  /** What it covers: one signature request, one application, or everything with this provider until withdrawn. */
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("signature_request"), signatureRequestId: RecordId }),
    z.object({ kind: z.literal("application"), applicationId: RecordId }),
    z.object({ kind: z.literal("provider") }),
  ]),
  /** Which kinds of record it covers; absent, every kind within the scope. How long: until expiresAt, or withdrawal. */
  records: z.array(z.enum(["loan_estimate", "disclosure", "authorization", "application", "agreement", "other"])).min(1).optional(),
});
/**
 * The person signs a document: their key over the document's pre-signing hash (the exact file they were shown), naming
 * the fields they filled. The sealed file's hash can't be signed, since it exists only once everyone has signed.
 */
export const DocumentSignature = z.object({ ...Base, type: z.literal("document_signature"),
  signatureRequestId: RecordId, documentId: z.string().min(1),
  preSigningSha256: Digest,                           // the name is historical: the value names its algorithm (bare hex, sha256, only before 0.61.0)
  fieldKeys: z.array(z.string().min(1)).min(1),
  values: z.record(z.string(), z.union([z.string(), z.boolean()])).default({}),   // what the person entered in text, date, and checkbox fields
});
/**
 * The person authorizes one provider to pull their credit: soft (no effect on their score) or hard, and for what. A
 * hard pull needs the person present.
 */
export const CreditAuthorization = z.object({ ...Base, type: z.literal("credit_authorization"),
  providerId: RecordId,
  pull: CreditPull,
  purpose: z.enum(["prequalification", "preapproval", "application"]),
  prequalificationId: RecordId.optional(),
  applicationId: RecordId.optional(),
});
/**
 * A buyer lets a participant in a transaction (a buyer's agent, a settlement agent) see parts of it: milestones,
 * letters, the contract, and named documents. Documents also need the consent of each person whose data they hold,
 * given with the person present, as sharing documents with a provider is.
 */
export const ParticipantAccess = z.object({ ...Base, type: z.literal("participant_access"),
  transactionId: RecordId,
  participantId: z.string().min(1),                  // the party's id within the transaction
  scopes: z.array(z.enum(PARTICIPANT_SCOPES)).min(1),
  documentIds: z.array(RecordId).min(1).optional(),
}).refine((m) => !m.scopes.includes("documents") || m.documentIds, { path: ["documentIds"], message: "name the documents a participant may see" })
  .refine((m) => !m.scopes.includes("documents") || m.humanPresent, { path: ["humanPresent"], message: "granting documents needs the person present" });
/** The borrower agrees to a change to their rate lock that costs them something or changes the rate: an extension, a float-down, a relock. */
export const LockChange = z.object({ ...Base, type: z.literal("lock_change"),
  lockId: RecordId,
  change: z.enum(["extended", "float_down", "relocked"]),
  newExpiresAt: IsoDateTime.optional(),             // the lock's new expiry (the mandate's own expiry is expiresAt)
  noteRate: z.number().optional(),
  costCents: z.number().int().nonnegative().optional(),
  pointsChange: z.number().optional(),
});
/** Accept a specific quote's lock, bound to the quote's hash. */
export const LockAcceptance = z.object({ ...Base, type: z.literal("lock_acceptance"),
  quoteId: RecordId, quoteHash: z.string(), lockDays: z.number().int().positive(),
});

/** The person stands behind this exact text (an explanation an agent may have drafted). */
export const Attestation = z.object({ ...Base, type: z.literal("attestation"),
  applicationId: RecordId.optional(), requestId: RecordId.optional(), requestKey: z.string(), textHash: z.string(),
});

/** After receiving a Loan Estimate, the person intends to proceed with it (bound to the Loan Estimate's hash). */
export const IntentToProceed = z.object({ ...Base, type: z.literal("intent_to_proceed"),
  quoteId: RecordId, loanEstimateHash: z.string(),
});

/** The person withdraws an earlier consent. Signed by the person; they needn't be present for an agent to deliver it. */
export const Revocation = z.object({ ...Base, type: z.literal("revocation"),
  revokesMandateId: z.string(), applicationId: RecordId.optional(), providerId: RecordId.optional(), reason: z.string().optional(),
});

/** Every digest a mandate can carry: from 0.61.0 each names its algorithm ("sha256:<hex>"). */
const MANDATE_DIGESTS = ["disclosures[].contentHash", "disclosure.sha256", "preSigningSha256", "quoteHash", "textHash", "loanEstimateHash"];
export const MandateClaims = z.discriminatedUnion("type", [IntentMandate, DataSharingConsent, DisclosureAcknowledgment, LockAcceptance, Attestation, IntentToProceed, Revocation, EsignConsent, DocumentSignature, CreditAuthorization, ParticipantAccess, LockChange])
  .superRefine((c, ctx) => digestsNameAlgorithm(c, MANDATE_DIGESTS, ctx));
export type MandateClaimsT = z.infer<typeof MandateClaims>;
export type MandateClaims = z.infer<typeof MandateClaims>;

/** JwsMandate, the signed token a request carries, is in ./jws. */
/**
 * A mandate signed with a passkey (WebAuthn, ES256). The claims are carried as canonical JSON (base64url); their sha256
 * is the WebAuthn challenge, so the passkey's signature over authenticatorData || sha256(clientDataJSON) commits to
 * exactly these claims. User verification (Face ID, a fingerprint, a PIN) proves the person was present.
 */
export const WebAuthnMandate = z.object({
  schemaVersion: SchemaVersionTag,
  format: z.enum(["webauthn", "webauthn-es256"]),
  claims: z.string().min(1),                  // base64url of the claims' canonical JSON
  credentialId: z.string().min(1),            // the passkey, as bound to the person (person-key-binding)
  authenticatorData: z.string().min(1),       // base64url
  clientDataJSON: z.string().min(1),          // base64url
  signature: z.string().min(1),               // base64url, DER as WebAuthn returns it
});
/**
 * A consent the host attests to: the publisher or enroller signs, as itself, that the person did this in its signed-in
 * session, with how they were verified and the hash of exactly what they were shown. It never claims to be the
 * person's own signature, and carries the assurance level host_attested so everyone can see which it is.
 */
export const HostAttestedMandate = z.object({ schemaVersion: SchemaVersionTag, format: z.enum(["host-attested", "host-attested-es256"]), token: z.string(),
  /** The host's ML-DSA signatures over the same attestation, as compact JWSs (0.68.0: required from PQ_REQUIRED_FROM). */
  cosignatures: z.array(z.string()).min(1).max(3).optional() });
export const SignedMandate = z.discriminatedUnion("format", [JwsMandate, WebAuthnMandate, HostAttestedMandate]);
export type SignedMandate = z.infer<typeof SignedMandate>;

/** How the person was verified in the host's session, from weakest to strongest. */
export const ATTESTED_VERIFICATION = ["email_verified", "phone_verified", "bank_account_verified", "document_and_selfie", "in_person"] as const;
export const HostAttestation = z.object({
  host: z.object({ domain: z.string().min(1), name: z.string().min(1) }),
  sessionId: z.string().min(1),                       // the host's authenticated session
  verifiedBy: z.enum(ATTESTED_VERIFICATION),
  at: IsoDateTime,
  personPresent: z.boolean(),
  screenSha256: Digest,   // the exact screen and disclosure text the person agreed to; the name is historical, the value names its algorithm
  /**
   * A fresh authentication at the moment of consenting ("confirm it's you"): how, and when. The sign-in itself counts
   * when it falls within the window, so a shopper who signs in and shares straight away isn't asked again.
   */
  stepUp: z.object({ method: z.enum(["email_code", "magic_link", "sms_code", "totp", "passkey", "password"]), at: IsoDateTime }).optional(),
});
/** How recent a step-up must be, before the consent it supports. */
export const STEP_UP_WINDOW_MINUTES = 15;
export type HostAttestationT = z.infer<typeof HostAttestation>;
export type Assurance = "person_key" | "host_attested";


/** The WebAuthn challenge for a mandate: base64url of sha256 over its canonical claims. */
export function mandateChallenge(claims: unknown): string {
  return createHash("sha256").update(canonicalJson(claims)).digest("base64url");
}

/**
 * What a lock acceptance's `quoteHash` covers: canonicalHash of the quote as the person was shown it. Indicating intent
 * to proceed records a time on the quote's Loan Estimate afterwards; that isn't a change to the terms, so it's left out
 * and an acceptance signed before it still holds. (A lock needs the quote active and unlocked, as it was shown.)
 */
type QuoteForHash = { loanEstimate?: { intentToProceedAt?: unknown } & Record<string, unknown> } & Record<string, unknown>;
const quoteTerms = (quote: QuoteForHash): unknown => {
  if (!quote.loanEstimate?.intentToProceedAt) return quote;
  const { intentToProceedAt: _i, ...le } = quote.loanEstimate;
  return { ...quote, loanEstimate: le };
};
export function quoteTermsHash(quote: QuoteForHash, alg: DigestAlg = "sha256"): string {
  return canonicalHash(quoteTerms(quote), alg);
}
/** Whether a lock acceptance's `quoteHash` covers this quote, by the algorithm the hash names. */
export const quoteTermsMatch = (quoteHash: unknown, quote: QuoteForHash): boolean => canonicalHashMatches(quoteHash, quoteTerms(quote));

export function signMandate(claims: MandateClaimsT, privateKey: KeyObject, kid: string): z.infer<typeof JwsMandate> {
  const header = b64u(JSON.stringify({ alg: "ES256", typ: "pf-mandate+jwt", kid }));
  const payload = b64u(JSON.stringify(claims));
  const { sig } = signWith(`${header}.${payload}`, privateKey);   // ES256 only: any other KeyObject throws (keyObjectAlg)
  return { format: "jws", token: `${header}.${payload}.${b64u(sig)}` };
}

/**
 * A person's mandate key, bound to that person and their household. Mandates signed with it must name both, so one
 * borrower's key can't consent for a coborrower. A bare key (no binding) is only for single-person reference setups.
 */
/** A host's attestation key, from the host's manifest: it signs as the host, never as a person. */
/** ES256 signs the attestation; an ML-DSA key of the same host cosigns it. */
/** 0.90.0: required, when the host's keyring marks the key so: its algorithm must cosign every attestation. */
/**
 * 0.91.0: `hostRequires`, the algorithms every key the host has valid now requires, gathered before keys from different
 * sources are merged by kid: a kid another host or a person's binding also claims drops out of the merged keyring, and
 * mustn't take the host's requirement with it.
 */
export type HostKey = { key: KeyObject | MlDsaPublicKey; host: string; kind: "host"; required?: boolean; hostRequires?: MlDsaAlg[] };

export type PersonKey = { key: KeyObject; personId: string; householdRef: string;
  /** For a passkey: the relying party it was registered with, the origins allowed to collect signatures, and its binding. */
  format?: "jws" | "webauthn"; rpId?: string; origins?: string[]; bindingId?: string };

/**
 * Where host attestation isn't enough, or needs more: a delegated action (an intent mandate) needs the person's own key,
 * since nobody is present to click; a person-present claim needs the person present; sharing an SSN or raw
 * transactions, or a hard credit pull, needs the person present and a fresh step-up authentication (within
 * STEP_UP_WINDOW_MINUTES before the consent). Verification beyond email is recommended, not required. Lenders can
 * require more (provider profile `minimumAssurance`).
 */
export function attestationIssue(c: MandateClaimsT, a: HostAttestationT): string | undefined {
  if (c.type === "intent") return "A delegated action needs the person's own key, not a host's attestation.";
  if (c.humanPresent && !a.personPresent) return "The consent says the person was present; the host's attestation doesn't.";
  // the attestation is of this consent: made when it was issued, so an old attested moment (and its old step-up) can't be paired with a new consent
  if (Math.abs(Date.parse(a.at) - Date.parse(c.issuedAt)) > 5 * 60_000) return `The host's attestation is from ${a.at}, not when the consent was issued (${c.issuedAt}).`;
  const sensitive = (c.type === "data_sharing_consent" && (c.ssn || !!c.transactions)) || (c.type === "credit_authorization" && c.pull === "hard");
  if (sensitive && !a.personPresent) return "Sharing an SSN or raw transactions, or a hard credit pull, needs the person present.";
  if (sensitive) {
    const gap = a.stepUp ? (Date.parse(a.at) - Date.parse(a.stepUp.at)) / 60000 : Infinity;
    if (!(gap >= 0 && gap <= STEP_UP_WINDOW_MINUTES)) return `Sharing an SSN or raw transactions, or a hard credit pull, needs a fresh authentication (step-up) within ${STEP_UP_WINDOW_MINUTES} minutes before consenting.`;
  }
  return undefined;
}

/** A host signs an attested consent, as itself, with a key its domain lists; `also` cosigns it with the host's ML-DSA keys. */
export function signHostAttested(claims: MandateClaimsT, attestation: HostAttestationT, key: KeyObject, kid: string, also: { key: MlDsaSecretKey; kid: string }[] = []): z.infer<typeof HostAttestedMandate> {
  const header = b64u(JSON.stringify({ alg: "ES256", typ: "pf-attested+jwt", kid }));
  const body = JSON.stringify({ claims, attestation }), payload = b64u(body);
  const cosignatures = also.map((a) => signJws({ typ: "pf-attested+jwt", kid: a.kid }, body, a.key));
  return { format: "host-attested", token: `${header}.${payload}.${b64u(signWith(`${header}.${payload}`, key).sig)}`, ...(cosignatures.length ? { cosignatures } : {}) };
}

/** Why claims that don't parse were refused: the person not present where the step needs them, or malformed. */
const claimsRefused = (e: z.ZodError, fallback: string) => {
  const absent = e.issues.find((i) => i.code === "custom" && i.path.length === 1 && i.path[0] === "humanPresent");
  return { ok: false as const, message: absent ? msg("mandate.human_required", { content: `The mandate says the person wasn't present: ${absent.message}.` }) : msg("mandate.invalid_signature", { content: fallback }) };
};

/** Verifies the signature against the subject's keys and parses the claims: a JWS, or a passkey (WebAuthn) mandate. */
/** `at` is the verifier's time, which decides whether a host attestation must carry an ML-DSA cosignature (PQ_REQUIRED_FROM). */
export function verifyMandate(m: z.infer<typeof SignedMandate>, keys: Record<string, KeyObject | PersonKey | HostKey>, at: string = new Date().toISOString()):
  { ok: true; claims: MandateClaimsT; assurance: Assurance; attestation?: HostAttestationT } | { ok: false; message: MessageT } {
  const bad = (content?: string) => ({ ok: false as const, message: msg("mandate.invalid_signature", content ? { content } : undefined) });
  const bound = (entry: KeyObject | PersonKey, claims: MandateClaimsT) => ("personId" in entry && (claims.personId !== entry.personId || claims.subject !== entry.householdRef))
    ? { ok: false as const, message: msg("mandate.scope_mismatch", { content: "The mandate names a different person or household from the key that signed it." }) } : { ok: true as const, claims, assurance: "person_key" as Assurance };
  // a compact JWS is exactly three segments; a key id is looked up only among the ring's own keys
  // 0.91.0: each in canonical base64url, as checkJws requires, so one signature has one spelling
  const segments = (token: string) => { const t = token.split("."); if (t.length !== 3 || !t.every((x) => x && canonicalB64u(x))) throw new Error("not a compact JWS"); return t as [string, string, string]; };
  const keyFor = (kid: unknown) => (typeof kid === "string" && Object.hasOwn(keys, kid) ? keys[kid] : undefined);
  try {
    if (m.format === "host-attested" || m.format === "host-attested-es256") {
      const [h, p, s] = segments(m.token);
      const header = JSON.parse(Buffer.from(h, "base64url").toString()), entry = keyFor(header.kid);
      if (!entry || !("kind" in entry) || entry.kind !== "host" || header.alg !== "ES256" || header.typ !== "pf-attested+jwt") return bad("Not signed with an attesting host's key.");
      if (!(entry.key instanceof KeyObject) || !verifyWith("ES256", `${h}.${p}`, Buffer.from(s, "base64url"), entry.key)) return bad();   // refuses a key that isn't P-256
      // the host's ML-DSA cosignatures: each by a key of the same host, over the same attestation
      const pqAlgs: SignatureAlg[] = [], kids = new Set<string>([header.kid]);
      if ((m.cosignatures?.length ?? 0) > 3) return bad("An attestation carries at most three cosignatures.");
      for (const token of m.cosignatures ?? []) {
        const [ch, cp, cs] = segments(token), cheader = JSON.parse(Buffer.from(ch, "base64url").toString()), centry = keyFor(cheader.kid);
        if (kids.has(cheader.kid)) return bad("Each signature on an attestation is by a different key.");
        kids.add(cheader.kid);
        if (!centry || !("kind" in centry) || centry.kind !== "host" || centry.host !== entry.host || centry.key instanceof KeyObject || cheader.typ !== "pf-attested+jwt"
          || !(ML_DSA as readonly string[]).includes(cheader.alg) || cheader.alg !== centry.key.alg) return bad("A cosignature isn't by one of the attesting host's ML-DSA keys.");
        if (cp !== p) return bad("A cosignature is over a different attestation.");
        if (!verifyWith(cheader.alg, `${ch}.${cp}`, Buffer.from(cs, "base64url"), centry.key)) return bad("A cosignature doesn't verify.");
        pqAlgs.push(cheader.alg);
      }
      if (pqRequiredAt(at) && !pqAlgs.some((a) => PQ_ACCEPTED.includes(a))) return bad(`An attestation signed by ES256 alone is refused from ${PQ_REQUIRED_FROM}: the host must cosign it with ML-DSA-65 or ML-DSA-87.`);
      // 0.90.0: and with every algorithm the host's keyring requires (a host that requires ML-DSA-87 isn't satisfied by 65)
      const requiredAlgs = [...(entry.hostRequires ?? []), ...Object.values(keys).flatMap((e) => ("kind" in e && e.kind === "host" && e.host === entry.host && e.required && !(e.key instanceof KeyObject)) ? [e.key.alg] : [])];
      const unmet = requiredAlgs.find((a) => !pqAlgs.includes(a as SignatureAlg));
      if (unmet) return bad(`The attesting host requires an ${unmet} cosignature.`);
      const body = JSON.parse(Buffer.from(p, "base64url").toString());
      const claims = MandateClaims.safeParse(body.claims), att = HostAttestation.safeParse(body.attestation);
      if (!claims.success) return claimsRefused(claims.error, "Attested consent is malformed.");
      if (!att.success) return bad("Attested consent is malformed.");
      // 0.61.0: an attestation of a consent written for 0.61.0 or later names its screen digest's algorithm
      if (writtenFor(claims.data.schemaVersion, SINCE_0_61) && digestProblem(att.data.screenSha256, true)) return bad("The attestation's screen digest doesn't name its algorithm.");
      if (att.data.host.domain !== entry.host) return bad("The attestation names a different host from the key that signed it.");
      const issue = attestationIssue(claims.data, att.data);
      if (issue) return { ok: false, message: msg("mandate.scope_mismatch", { content: issue }) };
      return { ok: true, claims: claims.data, assurance: "host_attested", attestation: att.data };
    }
    if (m.format === "webauthn" || m.format === "webauthn-es256") {
      const entry = keyFor(m.credentialId);
      if (!entry || !("personId" in entry) || entry.format !== "webauthn" || !entry.rpId) return bad("The passkey isn't bound to a person.");
      const rawClaims = JSON.parse(Buffer.from(m.claims, "base64url").toString()), claims = MandateClaims.safeParse(rawClaims);
      if (!claims.success) return claimsRefused(claims.error, "Mandate claims are malformed.");
      const clientRaw = Buffer.from(m.clientDataJSON, "base64url"), client = JSON.parse(clientRaw.toString());
      if (client.type !== "webauthn.get") return bad("Not a WebAuthn assertion.");
      // the challenge is over the claims as signed, not as parsed with defaults filled in
      if (client.challenge !== mandateChallenge(rawClaims)) return bad("The passkey signed a different mandate.");
      if (!(entry.origins ?? [`https://${entry.rpId}`]).includes(client.origin)) return bad(`Signatures for this passkey are collected only at ${(entry.origins ?? [`https://${entry.rpId}`]).join(", ")}.`);
      const auth = Buffer.from(m.authenticatorData, "base64url");
      if (auth.length < 37 || !auth.subarray(0, 32).equals(createHash("sha256").update(entry.rpId).digest())) return bad("The passkey belongs to another site.");
      const flags = auth[32];
      if (!(flags & 0x01)) return bad("The person wasn't present.");
      if (claims.data.humanPresent && !(flags & 0x04)) return bad("The person wasn't verified (no Face ID, fingerprint, or PIN).");
      const signed = Buffer.concat([auth, createHash("sha256").update(clientRaw).digest()]);
      if (keyObjectAlg(entry.key) !== "ES256") return bad("A passkey mandate is ES256: the passkey isn't a P-256 key.");
      if (!createVerify("SHA256").update(signed).verify(entry.key, Buffer.from(m.signature, "base64url"))) return bad();
      return bound(entry, claims.data);
    }
    if (m.format !== "jws" && m.format !== "jws-es256") return bad();
    const [h, p, s] = segments(m.token);
    const header = JSON.parse(Buffer.from(h, "base64url").toString());
    const entry = keyFor(header.kid);
    if (!entry || header.alg !== "ES256" || header.typ !== "pf-mandate+jwt") return bad();
    if ("personId" in entry && entry.format === "webauthn") return bad("A passkey signs WebAuthn mandates, not JWS.");
    if ("kind" in entry) return bad("A host's key attests; it doesn't sign as a person.");
    const key = "personId" in entry ? entry.key : entry;
    if (!verifyWith("ES256", `${h}.${p}`, Buffer.from(s, "base64url"), key)) return bad();
    const claims = MandateClaims.safeParse(JSON.parse(Buffer.from(p, "base64url").toString()));
    if (!claims.success) return claimsRefused(claims.error, "Mandate claims are malformed.");
    return bound(entry, claims.data);
  } catch { return bad(); }
}

/** Common checks: in force now (issued, with up to five minutes of clock skew, and not expired), the expected type, the right household. */
export function mandateBasics(c: MandateClaimsT, types: MandateClaimsT["type"][], subject: string, now: string): MessageT[] {
  const out: MessageT[] = [];
  const t = Date.parse(now), issued = Date.parse(c.issuedAt), expires = Date.parse(c.expiresAt);
  if (!types.includes(c.type)) out.push(msg("mandate.wrong_type", { content: `Expected ${types.join(" or ")}, got ${c.type}.` }));
  if (!(expires > issued)) out.push(msg("mandate.expired", { content: `The mandate expires (${c.expiresAt}) no later than it was issued (${c.issuedAt}).` }));
  else if (!(expires > t)) out.push(msg("mandate.expired"));
  if (!(issued <= t + 5 * 60_000)) out.push(msg("mandate.invalid_signature", { content: `The mandate is dated ${c.issuedAt}, in the future.` }));
  if (c.subject !== subject) out.push(msg("mandate.scope_mismatch", { content: "The mandate is for a different household." }));
  return out;
}

/** An intent mandate's constraints hold for this result (e.g. the quote's rate is within the person's limit). */
export function intentConstraintIssues(c: z.infer<typeof IntentMandate>, op: string, ctx: Parameters<typeof evaluateRules>[1]): MessageT[] {
  if (!c.allowedOperations.includes(op as never)) return [msg("mandate.scope_mismatch", { content: `The intent mandate doesn't allow ${op}.` })];
  const rules = c.constraints.map((k, i) => ({ key: `limit-${i + 1}`, when: k.when, effect: "ineligible" as const, note: k.note }));
  // a constraint holds when its condition is true; evaluate each as "violated when NOT true"
  const out: MessageT[] = [];
  for (const [i, r] of rules.entries()) {
    const res = evaluateRules([{ ...r }], ctx);
    const matched = res.messages.some((m) => m.code === "eligibility.rule_ineligible");
    const unknown = res.messages.some((m) => m.code === "eligibility.needs_field");
    if (unknown) out.push(msg("mandate.constraint_violation", { content: `Can't confirm limit ${i + 1}: a value is missing.` }));
    else if (!matched) out.push(msg("mandate.constraint_violation", { content: `${r.note ?? `Limit ${i + 1}`} isn't met.` }));
  }
  return out;
}
