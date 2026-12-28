/**
 * 0.112.0: the custodian handover package. When a person moves to another custodian (PROTOCOL section 11b), the one
 * they leave hands over everything it holds for them in this protocol's own formats: the household, every
 * application, the signed mandates exactly as received, and a list of the documents with each one's size and SHA-256.
 * The exporting custodian signs the package with the keys its manifest lists (pf-handover+jwt, hybrid), so the
 * receiving custodian can check who sent it, that nothing changed, and, with the files, that none is missing or
 * altered.
 *
 * Not a published record: it is never in PUBLISHABLE, never goes to a registry, and carries the person's most
 * sensitive data, so it travels only to the custodian the person chose. It is archive-agnostic: the documents' bytes
 * travel beside it however the two custodians agree (a zip, a tarball, HTTPS), each found by its `path`.
 *
 * Nothing from node:, so the edge signer and the edge verifier hash exactly what Node does.
 */
import { z } from "zod";
import { canonicalHash } from "../core/canonical";
import { IsoDateTime, PlainText, RecordId, SchemaVersion } from "../core/primitives";
import { Application, Household } from "../core/shopper";
import { SignedMandate } from "./mandatesSchema";

export const HANDOVER_TYP = "pf-handover+jwt";

/** A compact JWS, as protocol/jws.ts's Jws. */
const HandoverJws = z.object({ format: z.literal("jws"), token: z.string().min(1) });

/** Whether a document path stays inside the package on every system (0.112.1: also no empty or `.` segment, no colon). */
export const safePath = (p: string) => !p.includes("\\") && !p.includes(":") && p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");

/** One document in the package: where its bytes are, what it is, and its exact size and SHA-256. */
export const HandoverDocument = z.strictObject({
  id: RecordId,
  /**
   * Where the bytes are, relative to the package, as segments joined by "/": no leading slash, no empty, `.` or `..`
   * segment, and no backslash or colon (0.112.1), so no extractor on any system puts a file outside the package.
   */
  path: PlainText(500, 1).refine(safePath, "a relative path inside the package: segments joined by /, none empty, . or .., no backslash or colon"),
  mediaType: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/i, "a media type, e.g. application/pdf"),
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, "the SHA-256 of the bytes, 64 lowercase hex digits"),
  /** The document's kind, as the custodian stored it (loan_application, pay_stub, bank_statement, ...). */
  kind: PlainText(60, 1).optional(),
  /** Whose personal data it holds. */
  people: z.array(RecordId).optional(),
  /** The applications it was shared with or belongs to. */
  applicationIds: z.array(RecordId).optional(),
});
export type HandoverDocument = z.infer<typeof HandoverDocument>;

const b64uJson = (s: string): unknown => {
  try {
    const b = s.replace(/-/g, "+").replace(/_/g, "/"), pad = b + "=".repeat((4 - (b.length % 4)) % 4);
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0))));
  } catch { return undefined; }
};
/**
 * A signed mandate's id, read without checking its signature (the receiving custodian verifies each mandate against
 * the person's keys on its own): a JWS's or host attestation's payload, or a passkey mandate's claims. Undefined when
 * it can't be read.
 */
export function mandateIdOf(m: SignedMandate): string | undefined {
  const raw = m.format === "webauthn" || m.format === "webauthn-es256" ? b64uJson(m.claims) : b64uJson((m as { token: string }).token.split(".")[1] ?? "");
  const r = raw as { id?: unknown; claims?: { id?: unknown } } | undefined;
  const id = r?.claims?.id ?? r?.id;
  return typeof id === "string" ? id : undefined;
}

export const HandoverPackage = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** The exporting custodian: the publisher whose manifest keys sign the package. */
  custodian: RecordId,
  /** The receiving custodian, when the person named one. */
  recipient: RecordId.optional(),
  createdAt: IsoDateTime,
  /** The people who asked for the handover: each is in the household. */
  requestedBy: z.array(RecordId).min(1),
  household: Household,
  applications: z.array(Application).default([]),
  /** Every signed mandate the custodian holds for these people, exactly as received, so each can still be verified. */
  mandates: z.array(SignedMandate).default([]),
  documents: z.array(HandoverDocument).default([]),
  /** The exporting custodian's signature over the package's canonical hash, and its other signatures (hybrid). */
  signature: HandoverJws.optional(),
  cosignatures: z.array(HandoverJws).min(1).max(3).optional(),
}).superRefine((p, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const people = new Set(p.household.people.map((x) => x.id));
  p.requestedBy.forEach((x, i) => { if (!people.has(x)) issue(["requestedBy", i], `${x} isn't in the household`); });
  const appIds = p.applications.map((a) => a.id);
  for (const a of new Set(appIds.filter((x, i) => appIds.indexOf(x) !== i))) issue(["applications"], `the application ${a} is listed twice`);
  p.applications.forEach((a, i) => { if (a.householdRef !== p.household.id) issue(["applications", i, "householdRef"], `the application is for ${a.householdRef}, not this household`); });
  const docIds = p.documents.map((d) => d.id), paths = p.documents.map((d) => d.path);
  for (const d of new Set(docIds.filter((x, i) => docIds.indexOf(x) !== i))) issue(["documents"], `the document ${d} is listed twice`);
  for (const d of new Set(paths.filter((x, i) => paths.indexOf(x) !== i))) issue(["documents"], `two documents at ${d}`);
  const apps = new Set(appIds);
  p.documents.forEach((d, i) => {
    (d.people ?? []).forEach((x) => { if (!people.has(x)) issue(["documents", i, "people"], `${x} isn't in the household`); });
    (d.applicationIds ?? []).forEach((x) => { if (!apps.has(x)) issue(["documents", i, "applicationIds"], `no application ${x} in the package`); });
  });
  // an application's consent names its signed mandates: each is in the package. 0.112.1: checked against every id
  // that can be read; a mandate whose id can't be read could be any one missing id, so only more missing ids than
  // unreadable mandates are refused (each missing one named)
  const ids = p.mandates.map(mandateIdOf), have = new Set(ids.filter((x): x is string => x !== undefined)), unreadable = ids.length - have.size;
  const missing: [number, string][] = [];
  p.applications.forEach((a, i) => { for (const m of new Set([a.consent?.mandateId, ...(a.consent?.mandateIds ?? [])])) if (m && !have.has(m)) missing.push([i, m]); });
  if (new Set(missing.map(([, m]) => m)).size > unreadable) for (const [i, m] of missing) issue(["applications", i, "consent"], `the mandate ${m} isn't in the package`);
});
export type HandoverPackage = z.infer<typeof HandoverPackage>;
export type HandoverPackageInput = Omit<z.input<typeof HandoverPackage>, "signature" | "cosignatures">;

/** What the hash covers: the package as the schema reads it, defaults filled in, without its signatures. */
export const handoverBody = (p: Omit<HandoverPackage, "signature" | "cosignatures">) => ({ ...p, signature: undefined, cosignatures: undefined });
/** The claims the exporting custodian signs: the package's id, the custodian, the recipient, when, and the hash. */
export const handoverClaims = (p: Omit<HandoverPackage, "signature" | "cosignatures">) =>
  ({ typ: "pf-handover", packageId: p.id, custodian: p.custodian, ...(p.recipient ? { recipient: p.recipient } : {}), createdAt: p.createdAt, packageHash: canonicalHash(handoverBody(p)) });
/** A package to sign, read as the schema reads it, so the signer hashes exactly what a verifier will. Throws if it isn't valid. */
export function normalHandover(p: HandoverPackageInput): Omit<HandoverPackage, "signature" | "cosignatures"> {
  const { signature: _s, cosignatures: _c, ...normal } = HandoverPackage.parse({ ...p, signature: undefined, cosignatures: undefined });
  return normal;
}

/**
 * What sensitive data a package holds, by path, so the receiving custodian knows before it stores anything: taxpayer
 * ids, dates of birth, government monitoring answers, full account numbers, raw transactions and signed mandates.
 */
export function handoverSensitiveFields(p: Pick<HandoverPackage, "household" | "applications" | "mandates">): string[] {
  const out: string[] = [];
  p.applications.forEach((a, i) => {
    (a.identities ?? []).forEach((x, j) => {
      if (x.taxpayerId) out.push(`applications[${i}].identities[${j}].taxpayerId (${x.taxpayerId.kind})`);
      if (x.dateOfBirth) out.push(`applications[${i}].identities[${j}].dateOfBirth`);
    });
    if (a.governmentMonitoring?.applicants?.length) out.push(`applications[${i}].governmentMonitoring.applicants`);
    if (a.mortgage?.borrowers.some((b) => b.maritalStatus || b.dependents)) out.push(`applications[${i}].mortgage.borrowers (marital status, dependents)`);
  });
  p.household.accounts.forEach((a, i) => { if (a.accountNumber) out.push(`household.accounts[${i}].accountNumber`); });
  if (p.household.transactions.length) out.push(`household.transactions (${p.household.transactions.length})`);
  if (p.mandates.length) out.push(`mandates (${p.mandates.length})`);
  return out;
}
