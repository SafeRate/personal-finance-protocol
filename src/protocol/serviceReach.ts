/**
 * Service reach (0.85.0, experimental): a service saying which institutions it can reach on a person's behalf that
 * aren't on the protocol themselves, and how: a concierge that contacts lenders by hand, for one. It's the service's own
 * statement, signed in its own namespace, never the institution's: a directory shows it as "not on PFP; this service
 * can reach them", and an institution's own approved provider profile takes its place.
 *
 * One record covers many institutions: the states the service works in (a hard limit, so a service can claim only the
 * states it may operate in), the verticals and request types, and either a list of institutions or every institution
 * the directory lists, less any it excludes.
 */
import { z } from "zod";
import { Cents, HttpsUrl, IsoDateTime, PlainText, RecordId, SchemaVersionTag, UsState } from "../core/primitives";

export const REACH_MODES = ["manual_outreach"] as const;

/**
 * 0.86.0: what the service charges, structured so an assistant can say it plainly: nothing, or a flat amount, who pays
 * it (the person, or the institution reached), what it's per, and whether it depends on a loan closing.
 */
export const ReachFee = z.discriminatedUnion("structure", [
  z.strictObject({ structure: z.literal("none") }),
  z.strictObject({
    structure: z.literal("flat"),
    amountCents: Cents.positive(),
    paidBy: z.enum(["person", "institution"]),
    per: z.enum(["application", "request"]),
    contingentOnClosing: z.boolean(),
  }),
]);

export const ServiceReach = z.object({
  id: RecordId,                                          // in the service's own namespace
  schemaVersion: SchemaVersionTag,
  /** The service, which publishes this: institutionId is the publisher. */
  institutionId: RecordId,
  serviceName: PlainText(200, 1),                     // 0.91.0: bounded, plain text
  /** How it reaches an institution: manual_outreach is a person contacting the institution and relaying its answer. */
  mode: z.enum(REACH_MODES),
  /** The states it works in: where the home or the person is. A hard scope. */
  states: z.array(UsState).min(1),
  verticals: z.array(z.string().min(1)).min(1),
  /** What it can carry to an institution. */
  requestTypes: z.array(z.enum(["quote_request", "application"])).min(1),
  /** The institutions it can reach, by record id; absent, every institution the directory lists. */
  institutions: z.array(RecordId).min(1).max(5000).optional(),
  /** Institutions it can't reach, by record id. */
  excludes: z.array(RecordId).min(1).max(5000).optional(),
  /** Where a person starts: the service's own page. */
  startUrl: HttpsUrl,
  /** What the person should know before using it, in the service's words: who it is, what it does and doesn't do, what it's paid. */
  disclosure: PlainText(2000, 1),
  /** 0.86.0: what it charges, structured; the disclosure still says it in words. */
  fee: ReachFee.optional(),
  meta: z.object({ version: z.number().int().min(1), recordedAt: IsoDateTime, status: z.enum(["active", "paused", "withdrawn"]) }),
}).superRefine((r, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (r.id.split(":")[0] !== r.institutionId.split(":")[0]) issue(["id"], "a service's reach is in its own namespace");
  if (new Set(r.states).size !== r.states.length) issue(["states"], "each state once");
  if (r.institutions && r.excludes) issue(["excludes"], "excludes goes with a reach over every listed institution, not with a list");
  if (r.institutions?.includes(r.institutionId)) issue(["institutions"], "a service doesn't reach itself");
});
export type ServiceReach = z.infer<typeof ServiceReach>;
export type ServiceReachT = z.infer<typeof ServiceReach>;

/**
 * The facts a directory reads from public-record facts, by key: an institution's name, where it's based, its
 * identifiers and domain. A data publisher states them like any other fact, with its source.
 *
 * 0.108.0: also its Federal Reserve RSSD id, LEI, SBA lender id, NAIC company code and CRD number, its kind (an
 * Institution kind), and whether it still operates (`institution_status`: active, merged, closed or failed, with the
 * `successor_id` it merged into). Looking up by these finds a listing; only the identifiers a registry checks when it
 * approves an institution (domain, NMLS id, FDIC certificate, NCUA charter) let the institution's own record take one over.
 */
export const DIRECTORY_FACT_KEYS = { name: "legal_name", state: "hq_state", nmls: "nmls_id", fdic: "fdic_cert", ncua: "ncua_charter", domain: "domain", kind: "institution_kind",
  rssd: "rssd_id", lei: "lei", sba: "sba_lender_id", naic: "naic_code", crd: "crd_number", status: "institution_status", successor: "successor_id" } as const;

/** 0.108.0: the identifier schemes a directory looks up, each with the form its value takes. */
export const DIRECTORY_ID_FORMS = {
  nmls: /^\d{1,12}$/, fdic_cert: /^\d{1,12}$/, ncua_charter: /^\d{1,12}$/, rssd: /^\d{1,12}$/, naic: /^\d{1,12}$/, crd: /^\d{1,12}$/,
  lei: /^[A-Z0-9]{20}$/, sba_lender_id: /^[A-Za-z0-9-]{1,20}$/,
} as const;

/**
 * 0.108.0: the directory's categories, each a set of Institution kinds, so a reader can ask for lenders without data
 * services or the other way round. A listing without a kind, or with one not here, is `other`.
 */
export const DIRECTORY_CATEGORIES = {
  depository: ["bank", "credit_union"],
  mortgage: ["independent_mortgage_bank", "mortgage_broker", "nonbank_lender", "wholesale_broker"],
  sba: ["certified_development_company", "small_business_lending_company"],
  insurance: ["insurer", "captive_agency", "independent_agency", "insurance_broker", "managing_general_agent", "agency_network"],
  investment: ["broker_dealer", "fund_sponsor", "investment_adviser"],
  service: ["data_publisher"],
} as const;
export type DirectoryCategory = keyof typeof DIRECTORY_CATEGORIES | "other";
/** The category of an Institution kind: `other` for none or one no category lists. */
export function directoryCategory(kind: string | undefined): DirectoryCategory {
  for (const [c, kinds] of Object.entries(DIRECTORY_CATEGORIES)) if ((kinds as readonly string[]).includes(kind ?? "")) return c as DirectoryCategory;
  return "other";
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type ReachFee = z.infer<typeof ReachFee>;
