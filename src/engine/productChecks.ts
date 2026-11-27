/**
 * The checks screening runs beyond the basics (state, residency, credit, DTI, property, amount): purpose for every
 * vertical, borrower qualifiers, revolving limits, and each kind of collateral a product names: vehicles, vessels,
 * manufactured homes, fixtures, and an equity investment's first lien. Student loans check degree, enrollment, and
 * who borrows. A value a check needs and doesn't have asks for it (needs_info); it never passes or fails silently.
 */
import type { z } from "zod";
import type { FinancingProduct } from "../core/financingProduct";
import type { FieldId } from "../core/fields";
import type { msg } from "../core/messages";
import type { FieldUse } from "./evaluate";
import type { LimitTableT } from "../core/limits";
import { lookupLimit } from "./limits";

type Product = z.infer<typeof FinancingProduct>;
type Code = Parameters<typeof msg>[0];
export type CheckKit = {
  get: (f: FieldId) => FieldUse;
  need: (u: FieldUse) => void;
  block: (code: Code, u: FieldUse, content: string) => void;
  note: (code: Code, content: string) => void;   // advisory, never changes the decision
  flag: (code: Code, content: string) => void;   // advisory, but the decision needs it resolved (needs_info)
  limits: LimitTableT[];                          // published limits, for income limits as a share of AMI
  asOf: string;
};

const label = (v: unknown) => String(v).replace(/_/g, " ");
const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function productChecks(p: Product, k: CheckKit) {
  const { get, need, block } = k;
  /** The value must be one of `allowed`; asks for it when missing. */
  const oneOf = (f: FieldId, allowed: readonly string[] | undefined, code: Code, what: string) => {
    if (!allowed) return;
    const u = get(f);
    if (u.value === undefined) return need(u);
    if (!allowed.includes(String(u.value))) block(code, u, `${label(u.value)} isn't an eligible ${what} (${allowed.map(label).join(", ")}).`);
  };
  const atMost = (f: FieldId, max: number | null | undefined, code: Code, what: string, unit = "") => {
    if (max == null) return;
    const u = get(f);
    if (u.value === undefined) return need(u);
    if ((u.value as number) > max) block(code, u, `${what} ${u.value}${unit} is above the ${max}${unit} maximum.`);
  };
  const atLeast = (f: FieldId, min: number | null | undefined, code: Code, what: string, unit = "") => {
    if (min == null) return;
    const u = get(f);
    if (u.value === undefined) return need(u);
    if ((u.value as number) < min) block(code, u, `${what} ${u.value}${unit} is below the ${min}${unit} minimum.`);
  };
  const e = p.extension;

  // ---- purpose, for every vertical that has one (a personal loan for "any" purpose takes all)
  const purposes: readonly string[] | undefined = e.vertical === "sba" ? e.useOfProceeds : e.vertical === "student" ? [e.segment]
    : "purposes" in e ? (e.purposes as readonly string[]) : undefined;
  if (purposes && !purposes.includes("any")) oneOf("purpose", purposes, "eligibility.purpose_not_allowed", "purpose");

  // ---- units, where the product limits them (a fact about the property, so asked for when missing)
  const rp = p.collateral.find((c) => c.kind === "real_property");
  if (rp?.kind === "real_property" && rp.units && (rp.units.min != null || rp.units.max != null)) {
    const u = get("units");
    if (u.value === undefined) need(u);
    else if ((rp.units.min != null && (u.value as number) < rp.units.min) || (rp.units.max != null && (u.value as number) > rp.units.max))
      block("eligibility.units_out_of_range", u, `${u.value} unit(s) is outside the product's ${rp.units.min ?? 1} to ${rp.units.max ?? "any"}.`);
  }

  // ---- rate type: a choice, not a fact about the shopper, so checked only when the scenario states one
  const rate = "rate" in p.terms ? (p.terms.rate as { type?: string } | undefined) : undefined;
  if (rate?.type) {
    const u = get("rateType");
    if (u.value !== undefined && u.value !== rate.type) block("eligibility.rate_type_not_offered", u, `The product is ${label(rate.type)} rate; the shopper wants ${label(u.value)}.`);
  }

  // ---- borrower qualifiers
  const q = p.borrower.qualifiers;
  if (q) {
    oneOf("profession", q.professions, "eligibility.qualifier_not_met", "profession");
    oneOf("careerStage", q.careerStages, "eligibility.qualifier_not_met", "career stage");
    if (q.firstTimeBuyer === "required" || q.firstTimeBuyer === "excluded") {
      const u = get("firstTimeBuyer");
      if (u.value === undefined) need(u);
      else if (u.value !== (q.firstTimeBuyer === "required"))
        block("eligibility.qualifier_not_met", u, q.firstTimeBuyer === "required" ? "The program is for first-time homebuyers." : "The program excludes first-time homebuyers.");
    }
    if (q.veteranRequired) {
      const u = get("veteran");
      if (u.value === undefined) need(u); else if (u.value !== true) block("eligibility.qualifier_not_met", u, "The program is for veterans and service members.");
    }
    atLeast("youngestBorrowerAge", q.minBorrowerAge, "eligibility.qualifier_not_met", "The youngest borrower's age");
    atLeast("businessAgeMonths", q.businessAgeMonths?.min, "eligibility.qualifier_not_met", "Business age", " months");
    atMost("businessAgeMonths", q.businessAgeMonths?.max, "eligibility.qualifier_not_met", "Business age", " months");
    atMost("financedProperties", q.maxFinancedProperties, "eligibility.qualifier_not_met", "Financed properties");
    if (q.incomeLimit) {
      // Income as a share of area median income, from the published AMI table for the county or census tract.
      const income = get("annualIncomeCents"), where = get(q.incomeLimit.basis === "census_tract" ? "censusTract" : "countyFips");
      if (income.value === undefined) need(income);
      if (where.value === undefined) need(where);
      if (income.value !== undefined && where.value !== undefined) {
        const tract = q.incomeLimit.basis === "census_tract" ? String(where.value) : undefined;
        const ami = lookupLimit(k.limits, "area_median_income", k.asOf, tract ? undefined : String(where.value), undefined, { keyedBy: q.incomeLimit.basis, tract, publisher: q.incomeLimit.publisher });
        if (!ami) k.flag("eligibility.limit_unknown", `No ${q.incomeLimit.publisher ? `${q.incomeLimit.publisher} ` : ""}area median income table covers ${q.incomeLimit.basis.replace("_", " ")} ${where.value} on ${k.asOf}.`);
        else {
          const pct = Math.round(((income.value as number) / ami.valueCents) * 100 * 1000) / 1000, r = q.incomeLimit.pctOfAmi;
          const of = `${dollars(income.value as number)} is ${pct}% of the ${dollars(ami.valueCents)} area median income (${ami.key}, ${ami.tableId})`;
          if (r.max != null && pct > r.max) block("eligibility.qualifier_not_met", income, `${of}, above the ${r.max}% limit.`);
          if (r.min != null && pct < r.min) block("eligibility.qualifier_not_met", income, `${of}, below the ${r.min}% minimum.`);
        }
      }
    }
    if (q.membershipRequired) k.note("eligibility.membership_required", `Membership required: ${q.membershipRequired}.`);
  }

  // ---- revolving lines: the line asked for must be within the product's limits (a HELOC needs it; a card may leave it to the issuer)
  if (p.terms.structure === "revolving") {
    const r = p.terms.creditLimitCents, amt = get("loanAmountCents");
    if (amt.value === undefined) { if (e.vertical === "mortgage") need(amt); }
    else if ((r.min != null && (amt.value as number) < r.min) || (r.max != null && (amt.value as number) > r.max))
      block("eligibility.amount_out_of_range", amt, `A line of ${dollars(amt.value as number)} is outside ${dollars(r.min ?? 0)}–${r.max != null ? dollars(r.max) : "no maximum"}.`);
  }

  // ---- collateral
  for (const c of p.collateral) {
    if (c.kind === "vehicle") {
      oneOf("vehicleType", c.vehicleTypes, "eligibility.collateral_not_eligible", "vehicle type");
      oneOf("vehicleCondition", c.condition, "eligibility.collateral_not_eligible", "vehicle condition");
      oneOf("vehicleTitleStatus", c.titleStatuses, "eligibility.collateral_not_eligible", "title status");
      oneOf("vehicleOwnership", c.ownership, "eligibility.collateral_not_eligible", "ownership");
      if (c.sellerTypes && get("purpose").value === "purchase") oneOf("vehicleSellerType", c.sellerTypes, "eligibility.collateral_not_eligible", "seller");
      atMost("vehicleAgeYears", c.maxAgeYears, "eligibility.collateral_too_old", "Vehicle age", " years");
      atMost("vehicleMileage", c.maxMileage, "eligibility.mileage_above_max", "Mileage");
      atMost("vehicleLtv", c.ltv.max, "eligibility.ltv_above_max", "LTV", "%");
    }
    if (c.kind === "vessel") {
      oneOf("vesselType", c.vesselTypes, "eligibility.collateral_not_eligible", "vessel type");
      oneOf("vesselCondition", c.condition, "eligibility.collateral_not_eligible", "vessel condition");
      oneOf("vesselRegistration", c.registrations, "eligibility.collateral_not_eligible", "registration");
      if (c.sellerTypes && get("purpose").value === "purchase") oneOf("vesselSellerType", c.sellerTypes, "eligibility.collateral_not_eligible", "seller");
      atLeast("vesselLengthFt", c.lengthFt?.min, "eligibility.collateral_not_eligible", "Length", " ft");
      atMost("vesselLengthFt", c.lengthFt?.max, "eligibility.collateral_not_eligible", "Length", " ft");
      atMost("vesselAgeYears", c.maxAgeYears, "eligibility.collateral_too_old", "Vessel age", " years");
      atMost("vesselLtv", c.ltv.max, "eligibility.ltv_above_max", "LTV", "%");
    }
    if (c.kind === "manufactured_home") {
      oneOf("titling", c.titling, "eligibility.collateral_not_eligible", "titling");
      oneOf("landArrangement", c.landArrangements, "eligibility.collateral_not_eligible", "land arrangement");
      oneOf("homeSections", c.sections, "eligibility.collateral_not_eligible", "home type");
      oneOf("homeSaleType", c.saleTypes, "eligibility.collateral_not_eligible", "sale type");
      oneOf("occupancy", c.occupancies, "eligibility.occupancy_not_allowed", "occupancy");
      atMost("homeAgeYears", c.maxAgeYears, "eligibility.collateral_too_old", "Home age", " years");
      atMost("homeLtv", c.ltv.max, "eligibility.ltv_above_max", "LTV", "%");
    }
    if (c.kind === "fixture") {
      oneOf("equipmentType", c.equipmentTypes, "eligibility.collateral_not_eligible", "equipment type");
      oneOf("occupancy", c.occupancies, "eligibility.occupancy_not_allowed", "occupancy");
    }
  }
  if (e.vertical === "home_equity_investment") oneOf("firstLienType", e.acceptedFirstLiens, "eligibility.collateral_not_eligible", "first lien");

  // ---- student loans: degree, enrollment, who borrows
  if (e.vertical === "student") {
    oneOf("degreeLevel", e.degreeLevels, "eligibility.qualifier_not_met", "degree level");
    oneOf("studentBorrowerType", [e.borrowerType], "eligibility.qualifier_not_met", "borrower");
    if (e.enrollment !== "not_required") {
      const rank: Record<string, number> = { full_time: 3, half_time_plus: 2, less_than_half_time: 1, not_enrolled: 0 };
      const u = get("enrollment");
      if (u.value === undefined) need(u);
      else if ((rank[String(u.value)] ?? 0) < rank[e.enrollment]) block("eligibility.qualifier_not_met", u, `The loan needs ${label(e.enrollment)} enrollment; the student is ${label(u.value)}.`);
    }
  }
}
