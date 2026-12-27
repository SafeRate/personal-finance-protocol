/**
 * The institution layer every family shares: who a provider is (charter), how deposits are insured,
 * and where it and its people may do business (licenses). License checks run on every quote.
 */
import { writtenFor, SINCE_0_50, SINCE_0_103, CityName } from "./primitives";
import { z } from "zod";
import { UsState, Country, Hostname, IsoDate, IsoDateTime, LanguageTag, SchemaVersion, RecordId, HttpsUrl, PlainText } from "./primitives";

export const Charter = z.object({
  type: z.enum([
    "national_bank", "state_member_bank", "state_nonmember_bank", "federal_savings", "state_savings",
    "federal_credit_union", "state_credit_union", "industrial_loan_company", "trust_company", "nonbank",
  ]),
  charteringAuthority: z.string(),                          // OCC, NCUA, or the state agency
  primaryFederalRegulator: z.enum(["occ", "fed", "fdic", "ncua"]).optional(),
});

export const DepositInsurance = z.object({
  insurer: z.enum(["fdic", "ncua", "private_share_insurance", "none"]),
  certOrCharterNumber: z.string().optional(),
  status: z.enum(["active", "terminated"]),
  since: IsoDate.optional(),
  source: z.enum(["fdic_bankfind", "ncua", "insurer", "self_reported"]),
  verifiedAt: IsoDateTime,
});

export const LicenseActivity = z.enum([
  "mortgage_lender", "mortgage_broker", "mortgage_loan_originator", "consumer_lender", "sales_finance",
  "insurance_company", "insurance_producer", "broker_dealer", "investment_adviser", "money_transmitter",
  "real_estate_broker", "real_estate_salesperson", "title_insurance_agent", "escrow_agent", "appraiser", "appraisal_management_company", "attorney",
  "insurance_broker", "surplus_lines_broker", "managing_general_agent",
]);

export const License = z.object({
  schemaVersion: SchemaVersion,
  holder: z.object({ institutionId: z.string().optional(), personId: z.string().optional() })
    .refine((h) => (h.institutionId == null) !== (h.personId == null), { message: "a license belongs to one institution or one person" }),
  state: UsState,
  regulator: z.string(),
  type: LicenseActivity,
  linesOfAuthority: z.array(z.enum(["property", "casualty", "personal_lines", "life", "health", "variable_life_annuity"])).optional(),
  number: z.string(),
  status: z.enum(["approved", "pending", "inactive", "suspended", "revoked", "expired"]),
  source: z.enum(["nmls_consumer_access", "nipr", "state_doi", "finra_brokercheck", "sec_iapd",
    "state_real_estate_commission", "state_bar", "state_appraiser_board", "asc_national_registry", "state_escrow_regulator"]),
  verifiedAt: IsoDateTime,
  expiresAt: IsoDate.optional(),
});
export type License = z.infer<typeof License>;

/**
 * Federally chartered depositories are generally exempt from state mortgage licensing; their loan officers are
 * NMLS-registered. 0.90.0: insured_depository covers any FDIC- or NCUA-insured depository, state-chartered included,
 * whose loan officers the SAFE Act likewise has register federally rather than hold a state license (12 U.S.C. 5102,
 * its definition of a registered loan originator, and 5103; checked as the statute's structure, not against an agency's
 * reading of each charter type).
 */
export const Exemption = z.object({
  activity: LicenseActivity,
  states: z.union([z.literal("all"), z.array(UsState)]),
  reason: z.enum(["federally_chartered_depository", "insured_depository", "state_exemption"]),
  registration: z.object({ system: z.literal("nmls"), number: z.string() }).optional(),
});

/** 0.109.0: what an institution or a keys-only service does for others, for a directory to group it. */
export const SERVICE_ROLES = ["market_data", "property_data", "flood_data", "esign", "managed_host", "credit", "identity", "income_assets", "appraisal", "settlement",
  // 0.110.0. email_verification and phone_verification stay apart from identity, so confirming an address or number is
  // never read as identity or KYC verification. An open registry says so in its manifest's registry entry, not here.
  "quote_routing", "shopper_custodian", "ratings", "directory", "email_verification", "phone_verification", "pricing_engine", "agent_platform"] as const;
export const ServiceRoles = z.array(z.enum(SERVICE_ROLES)).min(1).max(SERVICE_ROLES.length).refine((r) => new Set(r).size === r.length, { message: "each role is listed once" });

export const Institution = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  legalName: PlainText(200),                     // 0.91.0: bounded, plain text
  country: Country.default("US"),
  languagesSupported: z.array(LanguageTag).min(1).default(["en-US"]),   // languages it serves customers in
  kind: z.enum([
    "bank", "credit_union", "independent_mortgage_bank", "mortgage_broker", "nonbank_lender",
    "insurer", "captive_agency", "independent_agency", "broker_dealer", "fund_sponsor", "government",
    "real_estate_brokerage", "title_company", "escrow_company", "law_firm", "appraisal_management_company",
    "insurance_broker", "managing_general_agent", "wholesale_broker", "agency_network",
    "investment_adviser",                                   // 0.73.0: a registered investment adviser (SEC or state)
    "data_publisher",                                       // 0.77.0: publishes market, reference or property data and offers no financial product
    "nonprofit",                                            // 0.83.0: a nonprofit, such as one that runs down payment assistance
    "certified_development_company",                        // 0.101.0: an SBA certified development company, which makes 504 loans
    "small_business_lending_company",                       // 0.101.0: a nondepository lender SBA licenses to make 7(a) loans
  ]),
  identifiers: z.array(z.object({
    scheme: z.enum(["nmls", "lei", "rssd", "fdic_cert", "ncua_charter", "naic", "npn", "crd", "sec_file", "sba_lender_id"]),   // sba_lender_id: 0.101.0, the id SBA gives a participating lender
    value: z.string(),
  })),
  /** Required for every kind but data_publisher (0.77.0), an ordinary company with no charter to name, government (0.78.0), and nonprofit (0.83.0). */
  charter: Charter.optional(),
  depositInsurance: DepositInsurance.optional(),
  exemptions: z.array(Exemption).default([]),
  parentId: z.string().optional(),                          // holding company (FFIEC NIC)
  /** Where its protocol manifest lives: https://<domain>/.well-known/personal-finance.json. */
  domain: Hostname.optional(),
  /**
   * Where its manifest is served when not at the domain itself: a subdomain the institution controls, such as one it
   * points at a managed host. Only the institution's own DNS can create it, so it proves the domain the same way.
   */
  manifestHost: Hostname.optional(),
  /** Its website, for people: where a shopper the protocol sends it lands. */
  website: HttpsUrl.optional(),
  // 0.103.0: what a directory shows. A registry takes logoUrl and applyUrl only on the publisher's proven domain.
  /** The name people know it by, when it isn't the legal name. */
  displayName: PlainText(120, 1).optional(),
  /** Names it went by before: after a rebrand or a merger, so a shopper who knew the old name finds it. */
  formerNames: z.array(PlainText(200, 1)).max(10).optional(),
  /** Where it's based: no street address. */
  headquarters: z.strictObject({ state: UsState.optional(), city: CityName.optional(), country: Country.optional() }).optional(),
  /** Whether it still operates: merged (into successorId), closed, or failed (a bank or credit union a regulator closed). */
  status: z.enum(["active", "merged", "closed", "failed"]).optional(),
  /**
   * 0.109.0: what it does for others as a service or platform, so a directory can group it: market, property or flood
   * data, e-signatures, managed hosting, credit, identity, income and assets, appraisal, settlement.
   */
  serviceRoles: ServiceRoles.optional(),
  statusDate: IsoDate.optional(),
  successorId: RecordId.optional(),
  logoUrl: HttpsUrl.optional(),
  /** Where a shopper starts an application with it. */
  applyUrl: HttpsUrl.optional(),
  /** How the public reaches it: a business address, never a person's own. */
  publicContact: z.strictObject({ email: z.email().optional(), phone: z.string().regex(/^\+?[0-9][0-9 ().-]{6,19}$/, "a phone number").optional(), url: HttpsUrl.optional() }).optional(),
  /** How it does business: with shoppers directly (retail), through brokers (wholesale), or buying closed loans (correspondent). */
  businessChannels: z.array(z.enum(["retail", "wholesale", "correspondent"])).min(1).max(3).optional(),
}).superRefine((i, ctx) => {
  if (writtenFor(i.schemaVersion, SINCE_0_50)) {   // 0.50.0: an NMLS id is its digits (records written for an earlier version keep its rules)
    i.identifiers.forEach((x, n) => { if (x.scheme === "nmls" && !/^\d{1,12}$/.test(x.value)) ctx.addIssue({ code: "custom", path: ["identifiers", n, "value"], message: "an NMLS id is digits" }); });
  }
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (i.kind === "data_publisher") {   // 0.77.0
    if (i.depositInsurance && i.depositInsurance.insurer !== "none") issue(["depositInsurance"], "a data publisher holds no deposits");
    if (i.exemptions.length) issue(["exemptions"], "a data publisher offers no product a licensing exemption would cover");
  } else if (i.kind === "nonprofit") {   // 0.83.0
    if (i.depositInsurance && i.depositInsurance.insurer !== "none") issue(["depositInsurance"], "a nonprofit holds no insured deposits");
  } else if (writtenFor(i.schemaVersion, SINCE_0_103)) {
    // 0.103.0: a broker, an agency, a development company or another non-depository needn't name a charter; a bank, a
    // credit union and an insurer still do. Licenses are separate records, checked as before.
    if (!i.charter && ["bank", "credit_union", "insurer"].includes(i.kind)) issue(["charter"], `a ${i.kind.replace("_", " ")} names its charter`);
  } else if (!i.charter && i.kind !== "government") issue(["charter"], "an institution names its charter (only a data publisher, a government or a nonprofit may leave it out)");
  if (i.successorId && i.status !== "merged") issue(["successorId"], "a successor goes with status merged");
  if (i.successorId && i.successorId === i.id) issue(["successorId"], "an institution doesn't succeed itself");
  if (i.statusDate && !i.status) issue(["statusDate"], "a status date goes with a status");
  if (i.businessChannels && new Set(i.businessChannels).size !== i.businessChannels.length) issue(["businessChannels"], "each channel once");
  const charterType: string = i.charter?.type ?? "";
  if (i.manifestHost && (!i.domain || (i.manifestHost !== i.domain && !i.manifestHost.endsWith(`.${i.domain}`))))
    issue(["manifestHost"], "the manifest host is the domain or one of its subdomains");
  const depository = ["national_bank", "state_member_bank", "state_nonmember_bank", "federal_savings", "state_savings",
    "federal_credit_union", "state_credit_union", "industrial_loan_company"].includes(charterType);
  if (charterType === "federal_credit_union" && i.depositInsurance?.insurer !== "ncua")
    issue(["depositInsurance"], "federal credit unions are NCUA-insured");
  if (i.depositInsurance?.insurer === "private_share_insurance" && charterType !== "state_credit_union")
    issue(["depositInsurance"], "private share insurance is only for state-chartered credit unions");
  if (["national_bank", "federal_savings", "state_member_bank", "state_nonmember_bank", "state_savings", "industrial_loan_company"].includes(charterType)
      && i.depositInsurance?.insurer !== "fdic")
    issue(["depositInsurance"], "deposit-taking banks are expected to show FDIC insurance (verify via BankFind)");
  if (!depository && i.depositInsurance && i.depositInsurance.insurer !== "none")
    issue(["depositInsurance"], "non-depositories don't hold deposit insurance; sweep products name their program banks");
  if (i.exemptions.some((e) => e.reason === "federally_chartered_depository") && !["national_bank", "federal_savings", "federal_credit_union"].includes(charterType))
    issue(["exemptions"], "the federal-charter exemption needs a federal charter; a state-chartered insured depository uses insured_depository");
  if (i.exemptions.some((e) => e.reason === "insured_depository") && !(depository && ["fdic", "ncua"].includes(i.depositInsurance?.insurer ?? "") && i.depositInsurance?.status === "active"))
    issue(["exemptions"], "the insured-depository exemption needs a depository charter and active FDIC or NCUA insurance");
  if (i.kind === "credit_union" && !charterType.endsWith("credit_union")) issue(["kind"], "credit unions hold a credit union charter");
});
export type Institution = z.infer<typeof Institution>;

export type InstitutionT = z.infer<typeof Institution>;
export type LicenseT = z.infer<typeof License>;

/**
 * May this institution (and person, if any) do this activity in this state on this date?
 * Returns why not, or [] when allowed. Activities: a broker quote needs mortgage_broker; a lender quote mortgage_lender;
 * the individual loan officer needs mortgage_loan_originator (license or NMLS registration under a federal-charter exemption).
 */
export function licenseIssues(
  inst: InstitutionT, activity: z.infer<typeof LicenseActivity>, state: string, onDate: string,
  licenses: LicenseT[], person?: { id: string; activity: z.infer<typeof LicenseActivity>; lines?: string[] },
  lines?: string[],
): string[] {
  const out: string[] = [];
  const active = (l: LicenseT) => l.status === "approved" && (!l.expiresAt || l.expiresAt >= onDate) && l.state === state;
  const exempt = (a: string) => inst.exemptions.some((e) => e.activity === a && (e.states === "all" || e.states.includes(state)));
  const firmOk = exempt(activity) || licenses.some((l) => l.holder.institutionId === inst.id && l.type === activity && active(l)
    && (!lines || lines.every((x) => l.linesOfAuthority?.includes(x as never))));
  if (!firmOk) out.push(`${inst.id} lacks an active ${activity} license in ${state}${lines ? ` with ${lines.join(", ")} authority` : ""}`);
  if (person) {
    // 0.90.0: a depository's loan officer needs no state license, but is NMLS-registered: an approved registration from
    // NMLS Consumer Access (in any state; federal registration isn't per state), not the employer's exemption alone
    const federallyRegistered = person.activity === "mortgage_loan_originator" && inst.exemptions.some((e) => e.reason === "federally_chartered_depository" || e.reason === "insured_depository")
      && licenses.some((l) => l.holder.personId === person.id && l.type === "mortgage_loan_originator" && l.source === "nmls_consumer_access" && l.status === "approved" && (!l.expiresAt || l.expiresAt >= onDate));
    const personOk = licenses.some((l) => l.holder.personId === person.id && l.type === person.activity && active(l)
      && (!person.lines || person.lines.every((x) => l.linesOfAuthority?.includes(x as never)))) || federallyRegistered;
    if (!personOk) out.push(`${person.id} lacks an active ${person.activity} license in ${state}`);
  }
  return out;
}

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type Charter = z.infer<typeof Charter>;
export type DepositInsurance = z.infer<typeof DepositInsurance>;
export type LicenseActivity = z.infer<typeof LicenseActivity>;
export type LicenseInput = z.input<typeof License>;
export type Exemption = z.infer<typeof Exemption>;
export type InstitutionInput = z.input<typeof Institution>;
