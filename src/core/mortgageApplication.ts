/**
 * 0.111.0: a US mortgage application, natively. Every question on the Uniform Residential Loan Application (the
 * 1003, the form Fannie Mae and Freddie Mac publish together) has a home in PFP, in three layers:
 *   - the household (shopper.ts) gains what every product can use: structured addresses, where a person has lived,
 *     employment, income by type, other assets, obligations and the real estate they own;
 *   - an application gains a mortgage block (this file) that only a dwelling-secured loan carries: marital status
 *     under Regulation B, dependents, the declarations, homeownership education, the subject property and its
 *     refinance, other new mortgages and gifts;
 *   - and two blocks no scenario or household ever holds: a person's taxpayer id and date of birth, and the
 *     government monitoring (HMDA) answers, each shared only under that person's consent with them present.
 *
 * Fair lending: nothing here is in the field dictionary (fields.ts), so no eligibility or pricing rule can read
 * marital status, dependents, age, language, prior names or demographic answers (test/urla.test.ts checks it).
 * The field names are this protocol's own. Checked against the form from memory on 2026-12-27: the form's site
 * refused an automated fetch, so the lists below were not compared with the printed form that day.
 */
import { z } from "zod";
import { Cents, Country, IsoDate, PlainText, RecordId, UsState } from "./primitives";

// ---------------------------------------------------------------- shared shapes

/**
 * A postal address. Inside the US it has a state and a ZIP code (the same fields a contact release's address uses);
 * elsewhere, a region and postal code as written there. URLA asks for one for each residence, employer and property.
 */
export const PostalAddress = z.strictObject({
  line1: PlainText(200, 1),
  line2: PlainText(200, 1).optional(),
  city: PlainText(100, 1),
  state: UsState.optional(),
  region: PlainText(100, 1).optional(),
  postalCode: PlainText(20, 1),
  country: Country.default("US"),
}).superRefine((a, ctx) => {
  if (a.country === "US") {
    if (!a.state) ctx.addIssue({ code: "custom", path: ["state"], message: "a US address has a state" });
    if (!/^\d{5}(-\d{4})?$/.test(a.postalCode)) ctx.addIssue({ code: "custom", path: ["postalCode"], message: "a US address has a ZIP code, 12345 or 12345-6789" });
    if (a.region) ctx.addIssue({ code: "custom", path: ["region"], message: "a US address uses state, not region" });
  } else if (a.state) ctx.addIssue({ code: "custom", path: ["state"], message: "state is for a US address; elsewhere use region" });
});
export type PostalAddress = z.infer<typeof PostalAddress>;

/** A name a person has used before, for finding their credit (URLA 1a, alternate names). */
export const AlternateName = z.strictObject({ given: PlainText(100, 1), middle: PlainText(100, 1).optional(), family: PlainText(100, 1), suffix: PlainText(20, 1).optional() });

// ---------------------------------------------------------------- taxpayer id and date of birth

/**
 * Whether nine digits could be an issued SSN: never area 000, 666 or 900 to 999, group 00 or serial 0000 (SSA's
 * description of SSN randomization, 2011). It checks shape, never that the number belongs to the person.
 */
export const ssnShapeOk = (s: string) => /^\d{9}$/.test(s) && !/^(000|666|9)/.test(s) && s.slice(3, 5) !== "00" && s.slice(5) !== "0000";
/** Whether nine digits could be an ITIN: it begins with 9, and its fourth and fifth digits are 50 to 65, 70 to 88, 90 to 92 or 94 to 99 (IRS). */
export const itinShapeOk = (s: string) => {
  if (!/^9\d{8}$/.test(s)) return false;
  const g = Number(s.slice(3, 5));
  return (g >= 50 && g <= 65) || (g >= 70 && g <= 88) || (g >= 90 && g <= 92) || g >= 94;
};

/**
 * One applicant's taxpayer id and date of birth. Only on an application, and each only when that person's consent
 * says so (consent.ssn, consent.dateOfBirth): never in a scenario or a household. Digits only, no dashes.
 */
export const ApplicantIdentity = z.strictObject({
  personId: RecordId,
  taxpayerId: z.strictObject({ kind: z.enum(["ssn", "itin"]), value: z.string() }).optional(),
  dateOfBirth: IsoDate.optional(),
}).superRefine((x, ctx) => {
  const t = x.taxpayerId;
  if (t?.kind === "ssn" && !ssnShapeOk(t.value)) ctx.addIssue({ code: "custom", path: ["taxpayerId", "value"], message: "an SSN is nine digits that could have been issued (no 000, 666 or 9xx area, 00 group or 0000 serial)" });
  if (t?.kind === "itin" && !itinShapeOk(t.value)) ctx.addIssue({ code: "custom", path: ["taxpayerId", "value"], message: "an ITIN is nine digits beginning with 9, its fourth and fifth digits in an IRS range" });
  if (!t && !x.dateOfBirth) ctx.addIssue({ code: "custom", path: ["taxpayerId"], message: "an identity entry carries a taxpayer id or a date of birth" });
});
export type ApplicantIdentity = z.infer<typeof ApplicantIdentity>;

// ---------------------------------------------------------------- government monitoring (HMDA)

export const HMDA_ETHNICITIES = ["hispanic_or_latino", "not_hispanic_or_latino", "not_provided"] as const;
export const HMDA_HISPANIC_ORIGINS = ["mexican", "puerto_rican", "cuban", "other_hispanic_or_latino"] as const;
export const HMDA_RACES = ["american_indian_or_alaska_native", "asian", "black_or_african_american", "native_hawaiian_or_other_pacific_islander", "white", "not_provided"] as const;
export const HMDA_ASIAN = ["asian_indian", "chinese", "filipino", "japanese", "korean", "vietnamese", "other_asian"] as const;
export const HMDA_PACIFIC_ISLANDER = ["native_hawaiian", "guamanian_or_chamorro", "samoan", "other_pacific_islander"] as const;
export const HMDA_SEXES = ["female", "male", "not_provided"] as const;
/** How the answers were taken (Regulation C, 12 CFR 1003.4(a)(10)(i) and appendix B); a video call counts as face to face. */
export const HMDA_COLLECTION = ["face_to_face", "telephone", "fax_or_mail", "email_or_internet"] as const;

const unique = <T extends z.ZodTypeAny>(t: T) => z.array(t).min(1).refine((xs) => new Set(xs).size === xs.length, "each value once");

/**
 * One applicant's answers to the government monitoring questions (URLA section 8), for a dwelling-secured loan
 * only. `not_provided` is the applicant's "I do not wish to provide this information". `observed` is the lender's
 * own record that it noted ethnicity, race or sex by visual observation or surname, which Regulation C asks for
 * only when the application is taken face to face, so it is refused for any other way of taking it.
 */
export const GovernmentMonitoringAnswers = z.strictObject({
  personId: RecordId,
  ethnicity: z.strictObject({
    values: unique(z.enum(HMDA_ETHNICITIES)),
    hispanicOrigins: unique(z.enum(HMDA_HISPANIC_ORIGINS)).optional(),
    otherHispanicOrigin: PlainText(100, 1).optional(),
  }),
  race: z.strictObject({
    values: unique(z.enum(HMDA_RACES)),
    americanIndianTribe: PlainText(100, 1).optional(),
    asian: unique(z.enum(HMDA_ASIAN)).optional(),
    otherAsian: PlainText(100, 1).optional(),
    pacificIslander: unique(z.enum(HMDA_PACIFIC_ISLANDER)).optional(),
    otherPacificIslander: PlainText(100, 1).optional(),
  }),
  sex: z.strictObject({ values: unique(z.enum(HMDA_SEXES)) }),
  /** How the answers were taken, when recorded: an application a shopper fills in online is email_or_internet. */
  collection: z.enum(HMDA_COLLECTION).optional(),
  observed: z.strictObject({ ethnicity: z.boolean(), race: z.boolean(), sex: z.boolean() }).optional(),
}).superRefine((g, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const e = g.ethnicity, r = g.race;
  if ((e.hispanicOrigins || e.otherHispanicOrigin) && !e.values.includes("hispanic_or_latino")) issue(["ethnicity", "hispanicOrigins"], "a Hispanic or Latino origin goes with hispanic_or_latino");
  if (e.otherHispanicOrigin && !e.hispanicOrigins?.includes("other_hispanic_or_latino")) issue(["ethnicity", "otherHispanicOrigin"], "the written origin goes with other_hispanic_or_latino");
  if (r.americanIndianTribe && !r.values.includes("american_indian_or_alaska_native")) issue(["race", "americanIndianTribe"], "a tribe goes with american_indian_or_alaska_native");
  if ((r.asian || r.otherAsian) && !r.values.includes("asian")) issue(["race", "asian"], "an Asian detail goes with asian");
  if (r.otherAsian && !r.asian?.includes("other_asian")) issue(["race", "otherAsian"], "the written race goes with other_asian");
  if ((r.pacificIslander || r.otherPacificIslander) && !r.values.includes("native_hawaiian_or_other_pacific_islander")) issue(["race", "pacificIslander"], "a Pacific Islander detail goes with native_hawaiian_or_other_pacific_islander");
  if (r.otherPacificIslander && !r.pacificIslander?.includes("other_pacific_islander")) issue(["race", "otherPacificIslander"], "the written race goes with other_pacific_islander");
  if (g.observed && g.collection !== "face_to_face" && (g.observed.ethnicity || g.observed.race || g.observed.sex))
    issue(["observed"], "visual observation or surname is recorded only for an application taken face to face");
});
export type GovernmentMonitoringAnswers = z.infer<typeof GovernmentMonitoringAnswers>;

// ---------------------------------------------------------------- the mortgage block

/** URLA 5a and 5b, each borrower's own answers. A detail goes only with a yes to its question. */
export const Declarations = z.strictObject({
  /** A: will occupy the property as a primary residence; and if so, owned any property in the past three years. */
  occupyAsPrimaryResidence: z.boolean().optional(),
  ownedPropertyInPast3Years: z.boolean().optional(),
  priorPropertyUse: z.enum(["primary_residence", "fha_secondary_residence", "second_home", "investment"]).optional(),
  priorPropertyTitle: z.enum(["sole", "joint_with_spouse", "joint_with_other"]).optional(),
  /** B: for a purchase, a family or business relationship with the seller. */
  relationshipWithSeller: z.boolean().optional(),
  relationshipWithSellerDescription: PlainText(300, 1).optional(),
  /** C: borrowing money for the transaction (closing costs or down payment) not otherwise disclosed, and how much. */
  undisclosedBorrowedFunds: z.boolean().optional(),
  undisclosedBorrowedFundsCents: Cents.positive().optional(),
  /** D1, D2: applying for another mortgage, or for new credit, before closing that isn't disclosed here. */
  otherMortgageApplicationPending: z.boolean().optional(),
  newCreditPending: z.boolean().optional(),
  /** E: the property will be subject to a lien that could take priority over the mortgage, such as a clean energy (PACE) lien. */
  priorityLienPending: z.boolean().optional(),
  /** F to I: a co-signer or guarantor on undisclosed debt; outstanding judgments; delinquent or in default on federal debt; party to a lawsuit with possible personal liability. */
  undisclosedCosignedDebt: z.boolean().optional(),
  outstandingJudgments: z.boolean().optional(),
  delinquentFederalDebt: z.boolean().optional(),
  partyToLawsuit: z.boolean().optional(),
  /** J to M, in the past seven years: a deed in lieu of foreclosure; a short sale; a foreclosure; a bankruptcy, and its chapters. */
  deedInLieuPast7Years: z.boolean().optional(),
  shortSalePast7Years: z.boolean().optional(),
  foreclosurePast7Years: z.boolean().optional(),
  bankruptcyPast7Years: z.boolean().optional(),
  bankruptcyChapters: unique(z.enum(["7", "11", "12", "13"])).optional(),
  /** When the bankruptcy was discharged or dismissed, and when a foreclosure, deed in lieu or short sale was completed, for waiting periods. */
  bankruptcyEndedOn: IsoDate.optional(),
  foreclosureCompletedOn: IsoDate.optional(),
  deedInLieuCompletedOn: IsoDate.optional(),
  shortSaleCompletedOn: IsoDate.optional(),
}).superRefine((d, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (d.ownedPropertyInPast3Years !== undefined && d.occupyAsPrimaryResidence !== true) issue("ownedPropertyInPast3Years", "asked only of a borrower who will occupy the property as a primary residence");
  if ((d.priorPropertyUse || d.priorPropertyTitle) && d.ownedPropertyInPast3Years !== true) issue("priorPropertyUse", "the prior property's use and title go with ownedPropertyInPast3Years: true");
  if (d.undisclosedBorrowedFundsCents !== undefined && d.undisclosedBorrowedFunds !== true) issue("undisclosedBorrowedFundsCents", "an amount goes with undisclosedBorrowedFunds: true");
  if (d.bankruptcyChapters && d.bankruptcyPast7Years !== true) issue("bankruptcyChapters", "chapters go with bankruptcyPast7Years: true");
  if (d.bankruptcyEndedOn && d.bankruptcyPast7Years !== true) issue("bankruptcyEndedOn", "a date goes with bankruptcyPast7Years: true");
  if (d.foreclosureCompletedOn && d.foreclosurePast7Years !== true) issue("foreclosureCompletedOn", "a date goes with foreclosurePast7Years: true");
  if (d.deedInLieuCompletedOn && d.deedInLieuPast7Years !== true) issue("deedInLieuCompletedOn", "a date goes with deedInLieuPast7Years: true");
  if (d.shortSaleCompletedOn && d.shortSalePast7Years !== true) issue("shortSaleCompletedOn", "a date goes with shortSalePast7Years: true");
  if (d.relationshipWithSellerDescription && d.relationshipWithSeller !== true) issue("relationshipWithSellerDescription", "a description goes with relationshipWithSeller: true");
});

const Education = z.strictObject({
  completed: z.boolean(),
  completedOn: IsoDate.optional(),
  format: z.enum(["face_to_face", "internet", "telephone", "hybrid"]).optional(),
  /** The HUD-approved agency's id, when one gave it. */
  agencyId: PlainText(20, 1).optional(),
});

/**
 * One borrower's mortgage-only answers. Marital status takes only Regulation B's three values (12 CFR 1002.5(d)(1)),
 * which a creditor may ask for secured credit; the unmarried addendum asks whether a relationship other than
 * marriage gives the other person property rights, as the community property and similar states recognize.
 */
export const MortgageBorrower = z.strictObject({
  personId: RecordId,
  maritalStatus: z.enum(["married", "separated", "unmarried"]).optional(),
  unmarriedAddendum: z.strictObject({
    relationshipWithPropertyRights: z.boolean(),
    type: z.enum(["civil_union", "domestic_partnership", "registered_reciprocal_beneficiary", "other"]).optional(),
    otherType: PlainText(100, 1).optional(),
    state: UsState.optional(),
  }).optional(),
  /** Dependents not listed by another borrower: how many, and their ages. */
  dependents: z.strictObject({ count: z.number().int().min(0).max(30), ages: z.array(z.number().int().min(0).max(120)).max(30).optional() }).optional(),
  homeownershipEducation: Education.optional(),
  housingCounseling: Education.optional(),
  declarations: Declarations.optional(),
  /** The past 12 months of rent, as FHA asks: all on time, any late, or not renting. */
  rentHistory12Months: z.enum(["on_time", "late", "not_renting"]).optional(),
  /** Years of school completed, where a lender still asks (the 2021 form dropped it). */
  yearsOfSchool: z.number().int().min(0).max(30).optional(),
}).superRefine((b, ctx) => {
  const u = b.unmarriedAddendum;
  if (u && b.maritalStatus !== "unmarried") ctx.addIssue({ code: "custom", path: ["unmarriedAddendum"], message: "the unmarried addendum goes with maritalStatus: unmarried" });
  if (u && !u.relationshipWithPropertyRights && (u.type || u.state)) ctx.addIssue({ code: "custom", path: ["unmarriedAddendum", "type"], message: "a relationship's type and state go with relationshipWithPropertyRights: true" });
  if (u?.otherType && u.type !== "other") ctx.addIssue({ code: "custom", path: ["unmarriedAddendum", "otherType"], message: "otherType goes with type: other" });
  for (const k of ["homeownershipEducation", "housingCounseling"] as const) { const e = b[k];
    if (e && !e.completed && (e.completedOn || e.format || e.agencyId)) ctx.addIssue({ code: "custom", path: [k], message: "a date, format or agency goes with completed: true" }); }
  if (b.dependents?.ages && b.dependents.ages.length !== b.dependents.count) ctx.addIssue({ code: "custom", path: ["dependents", "ages"], message: "one age for each dependent" });
});
export type MortgageBorrower = z.infer<typeof MortgageBorrower>;

/** URLA 4d: a gift or grant toward the loan, whose it is, and whether it is already deposited. */
export const GiftOrGrant = z.strictObject({
  /** The borrower receiving it, when known. */
  personId: RecordId.optional(),
  type: z.enum(["cash_gift", "gift_of_equity", "grant", "other"]),
  source: z.enum(["relative", "unmarried_partner", "employer", "religious_nonprofit", "community_nonprofit", "federal_agency", "state_agency", "local_agency", "lender", "other"]).optional(),
  /** The donor's relationship as given, such as "parent", or what an other source is. */
  donorRelationship: PlainText(100, 1).optional(),
  deposited: z.boolean().optional(),
  valueCents: Cents.positive(),
});

/** URLA 4b: another mortgage on this property, closing with this one (a second lien, for example). */
export const OtherNewMortgage = z.strictObject({
  creditorName: PlainText(200, 1).optional(),
  lienPosition: z.enum(["first", "subordinate"]),
  monthlyPaymentCents: Cents.nonnegative(),
  /** The amount drawn at closing, or for a line of credit, the amount drawn. */
  amountCents: Cents.nonnegative(),
  creditLimitCents: Cents.positive().optional(),
});

/**
 * The subject property and loan beyond what the scenario prices (URLA 4a and the lender's sections L1 to L4).
 * The scenario keeps the loan amount, purpose, occupancy, property type and units, so nothing here repeats them.
 */
export const SubjectProperty = z.strictObject({
  address: PostalAddress.optional(),
  /** A purchase before the borrower has chosen a home. */
  toBeDetermined: z.boolean().optional(),
  yearBuilt: z.number().int().min(1600).max(2100).optional(),
  mixedUse: z.boolean().optional(),
  construction: z.enum(["site_built", "manufactured", "other"]).optional(),
  attachment: z.enum(["detached", "attached", "attached_end_unit", "attached_interior_unit"]).optional(),
  project: z.enum(["condominium", "cooperative", "planned_unit_development", "none"]).optional(),
  projectName: PlainText(200, 1).optional(),
  legalDescription: PlainText(4000, 1).optional(),
  estate: z.enum(["fee_simple", "leasehold"]).optional(),
  leaseholdExpiresOn: IsoDate.optional(),
  /** Whose name title will be held in, and how. */
  titleHeldIn: PlainText(500, 1).optional(),
  mannerOfTitle: z.enum(["sole_ownership", "joint_tenancy_with_right_of_survivorship", "tenancy_in_common", "tenancy_by_the_entirety", "life_estate", "other"]).optional(),
  trust: z.enum(["inter_vivos", "land_trust"]).optional(),
  trustName: PlainText(200, 1).optional(),
  trustRevocable: z.boolean().optional(),
  /** The homeowners or condominium association and its dues. */
  association: z.strictObject({ name: PlainText(200, 1).optional(), duesCents: Cents.nonnegative(), frequency: z.enum(["monthly", "quarterly", "semiannually", "annually"]) }).optional(),
  /** A manufactured home's sections, size and make (the household's manufactured-home asset holds its serial and titling). */
  manufacturedHome: z.strictObject({ sections: z.enum(["single", "multi"]).optional(), widthFt: z.number().positive().optional(), lengthFt: z.number().positive().optional(),
    make: PlainText(100, 1).optional(), model: PlainText(100, 1).optional(), year: z.number().int().min(1950).max(2100).optional() }).optional(),
  /** A clean energy (PACE) lien already on the property, or one that will be paid off with this loan. */
  existingEnergyLien: z.enum(["none", "remains", "paid_off_by_this_loan"]).optional(),
}).superRefine((p, ctx) => {
  if (p.toBeDetermined && p.address) ctx.addIssue({ code: "custom", path: ["address"], message: "a property to be determined has no address yet" });
  if (p.leaseholdExpiresOn && p.estate !== "leasehold") ctx.addIssue({ code: "custom", path: ["leaseholdExpiresOn"], message: "an expiry goes with estate: leasehold" });
  if ((p.trustName || p.trustRevocable !== undefined) && !p.trust) ctx.addIssue({ code: "custom", path: ["trustName"], message: "a trust's name and kind go with trust" });
  if (p.manufacturedHome && p.construction !== "manufactured") ctx.addIssue({ code: "custom", path: ["manufacturedHome"], message: "manufactured home details go with construction: manufactured" });
  if (p.projectName && (!p.project || p.project === "none")) ctx.addIssue({ code: "custom", path: ["projectName"], message: "a project name goes with a condominium, cooperative or PUD" });
});

/** For a refinance: when and for how much the property was acquired, what's owed on it, and improvements. */
export const RefinanceDetails = z.strictObject({
  refinanceType: z.enum(["no_cash_out", "limited_cash_out", "cash_out"]).optional(),
  program: z.enum(["full_documentation", "interest_rate_reduction", "streamlined_without_appraisal", "other"]).optional(),
  cashOutPurpose: z.enum(["debt_consolidation", "home_improvement", "other_real_estate", "personal_use", "other"]).optional(),
  cashOutPurposeDescription: PlainText(300, 1).optional(),
  yearAcquired: z.number().int().min(1800).max(2100).optional(),
  originalCostCents: Cents.nonnegative().optional(),
  existingLiensCents: Cents.nonnegative().optional(),
  /** The household account (a held mortgage) being refinanced. */
  existingLoanAccountId: RecordId.optional(),
  improvements: z.strictObject({ status: z.enum(["made", "to_be_made"]), costCents: Cents.positive().optional(), description: PlainText(500, 1).optional() }).optional(),
}).superRefine((r, ctx) => {
  if (r.cashOutPurposeDescription && !r.cashOutPurpose) ctx.addIssue({ code: "custom", path: ["cashOutPurposeDescription"], message: "a description goes with cashOutPurpose" });
  if (r.cashOutPurpose && r.refinanceType !== "cash_out") ctx.addIssue({ code: "custom", path: ["cashOutPurpose"], message: "a cash-out purpose goes with refinanceType: cash_out" });
});

/** A dwelling-secured loan's own application data, beside the household and scenario it points to. */
export const MortgageApplication = z.strictObject({
  /** The mortgage type the borrowers apply for (URLA L2). A program such as a jumbo or an affordable conventional loan is the product's. */
  mortgageType: z.enum(["conventional", "fha", "va", "usda_rural_development", "other"]).optional(),
  /** The subject loan's lien position. */
  lienPosition: z.enum(["first", "subordinate"]).optional(),
  borrowers: z.array(MortgageBorrower).min(1).max(8),
  property: SubjectProperty.optional(),
  refinance: RefinanceDetails.optional(),
  otherNewMortgages: z.array(OtherNewMortgage).max(10).optional(),
  /** URLA 4c: for a two-to-four unit primary residence or an investment property, the expected monthly rent; the net is the lender's to figure. */
  rentalIncome: z.strictObject({ expectedMonthlyCents: Cents.nonnegative(), netMonthlyCents: Cents.optional() }).optional(),
  gifts: z.array(GiftOrGrant).max(20).optional(),
}).superRefine((m, ctx) => {
  const ids = m.borrowers.map((b) => b.personId);
  for (const p of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) ctx.addIssue({ code: "custom", path: ["borrowers"], message: `${p} is listed twice` });
  (m.gifts ?? []).forEach((g, i) => { if (g.personId && !ids.includes(g.personId)) ctx.addIssue({ code: "custom", path: ["gifts", i, "personId"], message: `${g.personId} isn't one of this application's borrowers` }); });
});
export type MortgageApplication = z.infer<typeof MortgageApplication>;
