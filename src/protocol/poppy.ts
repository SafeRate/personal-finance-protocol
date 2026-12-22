/**
 * Carrying PFP mandates over the Personal Agent Protocol (Poppy) 1.0, as a third-party Poppy extension named
 * `personalfinanceprotocol.org/mandate`, version 1. Poppy maintains its own spec; this protocol only uses its extension
 * points (Poppy 1.0, section 3.3, and its Operations extension, version 3), checked 2026-12-01.
 *
 * Poppy 1.0 approvals aren't signed: an approval says who approved and when, and the Company relies on the agent's
 * word. Some actions need the person's own signature, which is what a PFP mandate is. So:
 *
 *   1. A provider that takes mandates this way lists the extension in its poppy.json.
 *   2. When an action needs a mandate, the provider's Poppy operation carries the mandate claims to sign, in its
 *      `terms` under the extension's name. Poppy leaves `terms` to the Company, and approving that revision approves them.
 *   3. The agent has the person sign those claims in any PFP mandate format and sends the signed mandate with the
 *      Poppy approval: as a member of the approval object over MCP (`_meta`), where Poppy ignores members it doesn't
 *      know; in a conversation message, under `extensions` by the extension's name, where Poppy's message schema puts
 *      third-party extension content (a provider also accepts it as an approval member there); or in the `PFP-Mandate`
 *      header beside `Poppy-Approval` on API calls.
 *   4. The provider checks the approval answers its operation, was the person's own, and that the mandate verifies and
 *      signs exactly the claims the operation offered.
 *
 * If Poppy adds signed approvals, a later version of this extension can carry the mandate inside them.
 */
import { z } from "zod";
import type { KeyObject } from "node:crypto";
import { HttpsUrl } from "../core/primitives";
import { MandateClaims, SignedMandate, verifyMandate, mandateBasics, canonicalHash, type MandateClaimsT, type PersonKey, type HostKey } from "./mandates";

/** The extension's name and version, as Poppy writes them: a domain this protocol controls, then a path. */
export const POPPY_MANDATE_EXTENSION = "personalfinanceprotocol.org/mandate";
export const POPPY_MANDATE_VERSION = "1";
/** The HTTP header that carries a signed mandate beside Poppy-Approval on an API call: base64url of the mandate's JSON. */
export const PFP_MANDATE_HEADER = "PFP-Mandate";

/** The provider's entry under "extensions" in its poppy.json: which mandate formats it takes, and its PFP manifest. */
export const PoppyMandateExtensionEntry = z.object({
  version: z.literal(POPPY_MANDATE_VERSION),
  formats: z.array(z.enum(["jws", "webauthn", "host-attested"])).min(1),
  /** The provider's PFP manifest, where its keys and mandate rules are. https, as Poppy requires of every URL in poppy.json. */
  manifest: HttpsUrl,
});

/**
 * The extension's content, as Poppy requires every extension to publish a schema for: in an operation's terms, the
 * claims to sign; in an approval or a conversation message, the signed mandate. One or the other, never both.
 */
export const PoppyMandateContent = z.union([
  z.object({ claims: MandateClaims }).strict(),
  z.object({ mandate: SignedMandate }).strict(),
]);
export type PoppyMandateContent = z.infer<typeof PoppyMandateContent>;

/** A Poppy operation, as the Operations extension (version 3) defines it; terms are the Company's own. */
export type PoppyOperation = { operation_id: string; revision: string; summary?: string; terms: Record<string, unknown>; expires_at: string };
/** A Poppy approval, as the Operations extension defines it, with any members other extensions add. */
export type PoppyApproval = { operation_id: string; revision: string; approver: "user" | "agent"; approved_at?: number; input_type?: string; reference?: string } & Record<string, unknown>;

/** Poppy ids (operation ids, revisions): 1 to 256 characters of the URL-safe base64 alphabet (Poppy 1.0, section 8.2). */
const POPPY_ID = /^[A-Za-z0-9_-]{1,256}$/;

/** A Poppy operation asking the person to sign these mandate claims. Other terms the provider sets go alongside. */
export function mandateOperation(o: { operationId: string; revision: string; claims: MandateClaimsT; expiresAt: string; summary?: string; terms?: Record<string, unknown> }): PoppyOperation {
  if (!POPPY_ID.test(o.operationId) || !POPPY_ID.test(o.revision)) throw new Error("Poppy operation ids and revisions are 1 to 256 characters of A-Z, a-z, 0-9, - and _");
  return { operation_id: o.operationId, revision: o.revision, ...(o.summary ? { summary: o.summary } : {}),
    terms: { ...(o.terms ?? {}), [POPPY_MANDATE_EXTENSION]: { claims: o.claims } }, expires_at: o.expiresAt };
}

/** The approval an agent sends back, with the signed mandate as a member under the extension's name. */
export function approvalWithMandate(approval: PoppyApproval, mandate: z.infer<typeof SignedMandate>): PoppyApproval {
  return { ...approval, [POPPY_MANDATE_EXTENSION]: { mandate } };
}

/** A Poppy conversation message carrying the signed mandate, under extensions by the extension's name (Poppy 1.0 message schema). */
export function messageWithMandate<M extends { extensions?: Record<string, unknown> }>(message: M, mandate: z.infer<typeof SignedMandate>): M {
  return { ...message, extensions: { ...(message.extensions ?? {}), [POPPY_MANDATE_EXTENSION]: { mandate } } };
}
/** The signed mandate a Poppy conversation message carries, from its extensions or, as agents may also send it, its approval. */
export function mandateFromMessage(message: { extensions?: Record<string, unknown>; approval?: Record<string, unknown> } & Record<string, unknown>): z.infer<typeof SignedMandate> | undefined {
  for (const c of [message.extensions?.[POPPY_MANDATE_EXTENSION], message.approval?.[POPPY_MANDATE_EXTENSION]]) {
    const p = PoppyMandateContent.safeParse(c);
    if (p.success && "mandate" in p.data) return p.data.mandate;
  }
  return undefined;
}

/** The PFP-Mandate header value for an API call, and reading it back. */
export const encodeMandateHeader = (m: z.infer<typeof SignedMandate>) => Buffer.from(JSON.stringify(m)).toString("base64url");
export function decodeMandateHeader(value: string): z.infer<typeof SignedMandate> | undefined {
  try { const p = SignedMandate.safeParse(JSON.parse(Buffer.from(value.trim(), "base64url").toString())); return p.success ? p.data : undefined; }
  catch { return undefined; }
}

/** Whether a Poppy-Extensions header (an RFC 9651 list of strings) declares this extension at this version. */
export function declaresMandateExtension(header: string | undefined): boolean {
  if (!header) return false;
  return header.split(",").some((item) => {
    const [name, ...params] = item.trim().split(";").map((x) => x.trim());
    return name === `"${POPPY_MANDATE_EXTENSION}"` && params.some((p) => p.replace(/\s/g, "") === `v="${POPPY_MANDATE_VERSION}"`);
  });
}

/**
 * Checks what a provider received against the operation it offered: the approval answers this operation and revision,
 * the person approved it (an agent can't approve a mandate for them), it arrived before the operation expired, and the
 * mandate verifies against the given keys and signs exactly the claims the operation carried. Returns the problems, or
 * the verified claims.
 */
export function checkPoppyMandate(operation: PoppyOperation, approval: PoppyApproval, mandate: z.infer<typeof SignedMandate> | undefined,
  keys: Record<string, KeyObject | PersonKey | HostKey>, now: string): { ok: true; claims: MandateClaimsT } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  if (approval.operation_id !== operation.operation_id || approval.revision !== operation.revision) issues.push("the approval is for a different operation or revision");
  if (approval.approver !== "user") issues.push("a mandate needs the person's own approval, not the agent's");
  if (Date.parse(now) > Date.parse(operation.expires_at)) issues.push(`the operation expired at ${operation.expires_at}`);
  const offered = PoppyMandateContent.safeParse(operation.terms[POPPY_MANDATE_EXTENSION]);
  if (!offered.success || !("claims" in offered.data)) issues.push(`the operation's terms carry no ${POPPY_MANDATE_EXTENSION} claims`);
  const carried = mandate ?? (PoppyMandateContent.safeParse(approval[POPPY_MANDATE_EXTENSION]).data as { mandate?: z.infer<typeof SignedMandate> } | undefined)?.mandate;
  if (!carried) issues.push("no signed mandate came with the approval");
  if (issues.length) return { ok: false, issues };
  const v = verifyMandate(carried!, keys, now);
  if (!v.ok) return { ok: false, issues: [v.message.content ?? "the mandate's signature doesn't verify"] };
  // in force now, by the provider's clock: issued, not in the future, and not expired
  const basics = mandateBasics(v.claims, [v.claims.type], v.claims.subject, now).map((m) => m.content);
  if (basics.length) return { ok: false, issues: basics };
  if (canonicalHash(v.claims) !== canonicalHash((offered.data as { claims: MandateClaimsT }).claims)) return { ok: false, issues: ["the mandate signs different claims from the ones the operation offered"] };
  return { ok: true, claims: v.claims };
}
