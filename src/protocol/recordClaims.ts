/**
 * What a publisher signs over a published record (pf-record+jwt). No node: imports, so the edge signer (src/signer)
 * signs exactly the claims verifyRecord checks (0.80.1).
 */
import { canonicalHash } from "../core/canonical";

export const RECORD_TYP = "pf-record+jwt";

/**
 * The id a registry files a record under: its own id, or for records that have none, one derived from what identifies
 * them: a provider profile by its institution (`<institutionId>/profile`), a license by holder, state, type and number.
 */
export function recordIdOf(kind: string, r: Record<string, unknown>): string {
  // Kinds whose records carry no id of their own ignore one added to them: it isn't part of the record's schema.
  if (kind !== "provider-profile" && kind !== "license" && typeof r.id === "string" && r.id) return r.id;
  if (kind === "provider-profile" && typeof r.institutionId === "string") return `${r.institutionId}/profile`;
  if (kind === "license") {
    const h = r.holder as { institutionId?: string; personId?: string } | undefined, holder = h?.institutionId ?? h?.personId;
    if (holder && r.state && r.type && r.number) return `${holder}/license/${String(r.state)}-${String(r.type)}-${String(r.number).replace(/[^A-Za-z0-9_.-]/g, "-")}`;
  }
  return "";
}

/** The claims over a published record: its kind, the id it's filed under, the hash of the record as published, who publishes it and when, and any managed host. */
export function publishedRecordClaims(p: { kind: string; record: Record<string, unknown>; publisherId: string; publishedAt: string; host?: string }) {
  return { kind: p.kind, recordId: recordIdOf(p.kind, p.record), recordHash: canonicalHash(p.record), publisherId: p.publisherId, publishedAt: p.publishedAt, ...(p.host ? { host: p.host } : {}) };
}
