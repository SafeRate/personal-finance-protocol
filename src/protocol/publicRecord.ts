/**
 * Public-record facts: what a publisher states about an institution from public sources (HMDA, NMLS Consumer Access,
 * FFIEC call reports, FDIC BankFind, NCUA), each with its citation and retrieval date. They let a registry describe
 * lenders that haven't joined. They're the publisher's statement, never the institution's own: every view labels them
 * so, and an institution's own records take precedence over anything said about it.
 */
import { z } from "zod";
import { IsoDateTime, PlainText, RecordId, SchemaVersion } from "../core/primitives";

export const PUBLIC_SOURCES = ["hmda_lar", "nmls_consumer_access", "ffiec_call_report", "fdic_bankfind", "ncua", "sec_edgar", "state_regulator", "sba_foia", "other"] as const;   // sba_foia: 0.101.0, SBA's public loan data

export const PublicRecord = z.object({
  id: RecordId,                                         // in the publisher's own namespace
  schemaVersion: SchemaVersion,
  subjectInstitutionId: RecordId,                       // the institution the facts are about; any namespace
  facts: z.array(z.object({
    key: z.string().regex(/^[a-z][a-z0-9_]*$/),         // e.g. hmda_originations_2025, nmls_id, fdic_cert, total_assets_cents
    value: z.union([PlainText(500, 1), z.number(), z.boolean()]),   // 0.91.0: bounded, plain text
    unit: PlainText(50).optional(),                     // e.g. "loans", "cents"
    period: PlainText(50).optional(),                      // e.g. "2025", "2026-Q2"
  }).strict()).min(1),
  source: z.object({
    kind: z.enum(PUBLIC_SOURCES),
    ref: PlainText(200, 1),                             // e.g. "HMDA 2025 LAR", "NMLS Consumer Access"
    url: z.url().optional(),
    retrievedAt: IsoDateTime,
  }),
  meta: z.object({ version: z.number().int().min(1) }),
}).superRefine((r, ctx) => {
  if (new Set(r.facts.map((f) => `${f.key}|${f.period ?? ""}`)).size !== r.facts.length) ctx.addIssue({ code: "custom", path: ["facts"], message: "each fact (key and period) once" });
});
export type PublicRecord = z.infer<typeof PublicRecord>;
export type PublicRecordT = z.infer<typeof PublicRecord>;

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type PublicRecordInput = z.input<typeof PublicRecord>;
