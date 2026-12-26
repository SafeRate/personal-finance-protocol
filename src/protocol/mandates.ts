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
export * from "./mandatesSchema";
import { HostAttestation, HostAttestedMandate, IntentMandate, MandateClaims, STEP_UP_WINDOW_MINUTES, SignedMandate, type Assurance, type HostAttestationT, type MandateClaimsT } from "./mandatesSchema";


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

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
