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
import { DERIVATIONS } from "./derivations";
import type { Context } from "./resolve";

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
  ctx: Context;                                   // for counts over windows the field dictionary doesn't name
};

const label = (v: unknown) => String(v).replace(/_/g, " ");
const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** The field holding the months since a credit event (or class of events: major, bankruptcy) a product's waiting period names. */
export const creditEventField = (e: string): FieldId => (e === "major" ? "monthsSinceCreditEvent" : e === "bankruptcy" ? "monthsSinceBankruptcy"
  : "monthsSince" + e.split("_").map((w) => /^ch\d+$/.test(w) ? "Ch" + w.slice(2) : w[0].toUpperCase() + w.slice(1)).join("")) as FieldId;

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

  // ---- credit history the product declares: waiting periods, late housing payments, reserves
  const b = p.borrower;
  for (const ev of b.creditEvents ?? []) {
    const u = get(creditEventField(ev.event));
    if (u.value === undefined) need(u);
    else if ((u.value as number) < ev.minMonthsSince) block("eligibility.credit_event_too_recent", u, `${label(ev.event)} ${u.value} months ago; the product needs ${ev.minMonthsSince}.`);
  }
  if (b.housingHistoryMaxLates) {
    const { days30, months } = b.housingHistoryMaxLates;
    const field = (`housingLates30In${months}`) as FieldId, known = ["housingLates30In12", "housingLates30In24"].includes(field);
    // A window with no field of its own (1x30x36): derived from the credit history, or a count the caller supplies.
    const given = k.ctx.inputs?.[field];
    const u = known ? get(field) : given != null ? { field, value: given, from: "inputs" }
      : { field, value: (DERIVATIONS.housingLates(() => ({ field: "", value: undefined, from: "" }), k.ctx, ["housing", "30", String(months)]))?.value, from: "derived" };
    if (u.value === undefined) need(u as FieldUse);
    else if ((u.value as number) > days30) block("eligibility.housing_history_not_met", u as FieldUse, `${u.value} late housing payment(s) in ${months} months; the product allows ${days30}.`);
  }
  atLeast("reservesMonths", b.reservesMonths, "eligibility.reserves_below_min", "Reserves of", " months");
  const io = get("interestOnly");
  if (io.value === true && p.terms.structure === "installment" && !p.terms.interestOnly) block("eligibility.interest_only_not_offered", io, "The product has no interest-only option.");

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
    // A HELOC with a fixed-rate lock option offers a fixed rate on part of the balance too.
    const lockable = p.terms.structure === "revolving" && p.terms.fixedRateLockOption === true && u.value === "fixed";
    if (u.value !== undefined && u.value !== rate.type && !lockable) block("eligibility.rate_type_not_offered", u, `The product is ${label(rate.type)} rate; the shopper wants ${label(u.value)}.`);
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
      const il = q.incomeLimit, income = get("annualIncomeCents");
      if (income.value === undefined) need(income);
      // Where the limit applies: a census tract, a county, or a HUD area (a county, or a town in New England).
      const basis = il.ref === "area_median_income" ? il.basis : "area";
      const where = get(basis === "census_tract" ? "censusTract" : "countyFips");
      if (where.value === undefined) need(where);
      const sub = basis === "area" ? get("countySubdivision").value as string | undefined : undefined;
      const size = il.ref === "area_median_income" ? undefined : get("householdSize");
      if (size && size.value === undefined) need(size);
      const place = basis === "census_tract" ? `census tract ${where.value}` : `county ${where.value}${sub ? `, subdivision ${sub}` : ""}`;
      if (income.value !== undefined && where.value !== undefined && (!size || size.value !== undefined)) {
        const tract = basis === "census_tract" ? String(where.value) : undefined;
        const lim = lookupLimit(k.limits, il.ref, k.asOf, tract ? undefined : String(where.value), undefined,
          { keyedBy: basis === "area" && il.ref !== "area_median_income" ? "area_household" : basis, tract, publisher: il.publisher, subdivision: sub, householdSize: size?.value as number | undefined });
        const who = il.publisher ? `${il.publisher} ` : "";
        if (!lim) {
          // HUD publishes household sizes 1 to 8; in New England its areas are towns, so a county alone may not be enough.
          const why = size && (size.value as number) > 8 ? " (published for households of 1 to 8)" : basis === "area" && !sub ? " (in New England, give the town as countySubdivision)" : "";
          k.flag("eligibility.limit_unknown", `No ${who}${il.ref.replace(/_/g, " ")} table covers ${place}${size ? ` for ${size.value} people` : ""} on ${k.asOf}${why}.`);
        } else if (il.ref === "area_median_income") {
          const pct = Math.round(((income.value as number) / lim.valueCents) * 100 * 1000) / 1000, r = il.pctOfAmi;
          const of = `${dollars(income.value as number)} is ${pct}% of the ${dollars(lim.valueCents)} area median income (${lim.key}, ${lim.tableId})`;
          if (r.max != null && pct > r.max) block("eligibility.qualifier_not_met", income, `${of}, above the ${r.max}% limit.`);
          if (r.min != null && pct < r.min) block("eligibility.qualifier_not_met", income, `${of}, below the ${r.min}% minimum.`);
        } else if ((income.value as number) > lim.valueCents) {
          block("eligibility.qualifier_not_met", income, `${dollars(income.value as number)} is above the ${dollars(lim.valueCents)} ${il.ref.replace(/_/g, " ")} for ${size!.value} people (${lim.key}, ${lim.tableId}).`);
        }
      }
    }
    if (q.residualIncome?.ref === "table") {
      // The lender's own residual income table, on gross income less total debt.
      const r = q.residualIncome, dti = r.atOrAboveDti != null ? get("dti") : undefined;
      if (dti && dti.value === undefined) need(dti);
      else if (!dti || (dti.value as number) >= r.atOrAboveDti!) {
        const res = get("grossResidualIncomeCents"), size = get("householdSize");
        for (const x of [res, size]) if (x.value === undefined) need(x);
        if (res.value !== undefined && size.value !== undefined) {
          const n = size.value as number, t = r.byHouseholdSizeCents;
          const min = n <= t.length ? t[n - 1] : t[t.length - 1] + (n - t.length) * r.perAdditionalPersonCents;
          if ((res.value as number) < min) block("eligibility.qualifier_not_met", res, `Residual income of ${dollars(res.value as number)} a month is below the ${dollars(min)} required for ${n} people${dti ? ` at ${dti.value}% DTI` : ""}.`);
        }
      }
    }
    if (q.residualIncome?.ref === "va_residual_income") {
      // VA's residual income: the borrower's monthly residual income against the table for the state, family size, and
      // loan size. VA counts family members up to seven ("the eighth person will not be considered").
      const r = q.residualIncome as Extract<NonNullable<typeof q.residualIncome>, { ref: "va_residual_income" }>, need4 = ["residualIncomeCents", "state", "householdSize", "loanAmountCents"] as const;
      const u = Object.fromEntries(need4.map((f) => [f, get(f)])) as Record<(typeof need4)[number], FieldUse>;
      const dti = r.aboveDti ? get("dti") : undefined;
      for (const x of [...Object.values(u), ...(dti ? [dti] : [])]) if (x.value === undefined) need(x);
      if (Object.values(u).every((x) => x.value !== undefined) && (!dti || dti.value !== undefined)) {
        const size = Math.min(u.householdSize.value as number, 7);
        const g = lookupLimit(k.limits, r.ref, k.asOf, undefined, undefined, { keyedBy: "state_household_loan_band", state: String(u.state.value), householdSize: size, loanAmountCents: u.loanAmountCents.value as number });
        if (!g) k.flag("eligibility.limit_unknown", `No VA residual income table covers ${u.state.value} on ${k.asOf}.`);
        else {
          const pct = r.aboveDti && (dti!.value as number) > r.aboveDti.dti ? r.aboveDti.minPctOfGuideline : r.minPctOfGuideline;
          // VA reduces the guideline by 5% for active duty or retired service members (Chapter 4, Topic 9.e). Unknown counts
          // as no reduction, and is asked for only when it would change the answer.
          const red = get("vaResidualReduction"), guide = red.value === true ? Math.round(g.valueCents * 0.95) : g.valueCents;
          const needCents = Math.ceil(guide * pct / 100), have = u.residualIncomeCents.value as number;
          if (have < needCents && red.value === undefined && have >= Math.ceil(Math.round(g.valueCents * 0.95) * pct / 100)) need(red);
          else if (have < needCents) block("eligibility.qualifier_not_met", u.residualIncomeCents,
            `Residual income of ${dollars(have)} a month is below ${pct}% of the ${dollars(guide)} guideline (${g.key}, ${g.tableId}${red.value === true ? ", less VA's 5% reduction" : ""})${pct !== r.minPctOfGuideline ? `, required above ${r.aboveDti!.dti}% DTI` : ""}.`);
        }
      }
    }
    if (q.vaGuarantyCoverage) {
      // The VA guaranty plus the down payment must cover a share of the loan (a lender's or investor's requirement).
      const g = get("vaAvailableGuarantyCents"), amt = get("loanAmountCents"), basis = get("ltvValueBasisCents");
      for (const x of [g, amt, basis]) if (x.value === undefined) need(x);
      if (g.value !== undefined && amt.value !== undefined && basis.value !== undefined) {
        const down = Math.max(0, (basis.value as number) - (amt.value as number)), have = (g.value as number) + down;
        const needCents = Math.ceil((amt.value as number) * q.vaGuarantyCoverage.minPct / 100);
        if (have < needCents) block("eligibility.qualifier_not_met", g,
          `The VA guaranty of ${dollars(g.value as number)} plus a down payment of ${dollars(down)} covers ${dollars(have)}, short of ${q.vaGuarantyCoverage.minPct}% of the loan (${dollars(needCents)}) by ${dollars(needCents - have)}.`);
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
  // A second-lien mortgage (HELOC, HELOAN) names the first liens it will sit behind.
  if (e.vertical === "mortgage" && e.lienPosition === "second" && e.homeEquity?.acceptedFirstLiens) oneOf("firstLienType", e.homeEquity.acceptedFirstLiens, "eligibility.collateral_not_eligible", "first lien");

  // ---- other terms the product states as limits
  // The term and the income documentation are the shopper's choices, like the rate type: checked when the scenario states them.
  const tr = "termMonths" in p.terms ? (p.terms as { termMonths?: { min?: number | null; max?: number | null } }).termMonths : undefined;
  if (tr && (tr.min != null || tr.max != null)) {
    const t = get("termMonths"), v = t.value as number | undefined;
    if (v !== undefined && ((tr.min != null && v < tr.min) || (tr.max != null && v > tr.max)))
      block("eligibility.term_not_offered", t, `A ${v}-month term is outside the product's ${tr.min ?? 1} to ${tr.max ?? "any"} months.`);
  }
  const doc = get("incomeDocType");
  if (doc.value !== undefined && !b.incomeDocs.some((d) => d.type === doc.value))
    block("eligibility.qualifier_not_met", doc, `${label(doc.value)} income documentation isn't accepted (${b.incomeDocs.map((d) => label(d.type)).join(", ")}).`);
  atLeast("dti", b.dti?.min, "eligibility.qualifier_not_met", "DTI of", "%");
  // An investor program that excludes first-time investors: a fact about the borrower, asked for on an investment purchase.
  if (q?.firstTimeInvestor === "excluded" && get("occupancy").value === "investment") {
    const u = get("firstTimeInvestor");
    if (u.value === undefined) need(u); else if (u.value === true) block("eligibility.qualifier_not_met", u, "The program excludes first-time investors.");
  }
  if (rp?.kind === "real_property") {
    atLeast("ltv", rp.ltv.min, "eligibility.amount_out_of_range", "LTV of", "%");
    if (get("purpose").value === "cash_out_refi") atMost("ltv", rp.maxCashOutLtv, "eligibility.ltv_above_max", "Cash-out LTV of", "%");
    atMost("acres", rp.maxAcres, "eligibility.collateral_not_eligible", "A lot of", " acres");
    // The property's status (existing, new, under construction) is rarely known at screening: checked when it is.
    const ps = get("propertyStatus");
    if (ps.value !== undefined && !(rp.propertyStatuses as string[]).includes(String(ps.value)))
      block("eligibility.collateral_not_eligible", ps, `${label(ps.value)} properties aren't eligible (${rp.propertyStatuses.map(label).join(", ")}).`);
    // A condo's warrantability: its non-warrantable reasons (none means warrantable) must be ones the product accepts.
    if (rp.condo && get("propertyType").value === "condo") {
      const u = get("condoReasons"), reasons = Array.isArray(u.value) ? (u.value as string[]) : undefined;
      const accepted = rp.condo.nonWarrantable === false ? [] : (rp.condo.nonWarrantable as string[]);
      if (reasons === undefined) need(u);
      else if (reasons.some((r) => !accepted.includes(r)))
        block("eligibility.collateral_not_eligible", u, `A non-warrantable condo (${reasons.map(label).join(", ")}) isn't eligible${accepted.length ? `: the product accepts ${accepted.map(label).join(", ")}` : ""}.`);
      else if (!reasons.length && !rp.condo.warrantable) block("eligibility.collateral_not_eligible", u, "The product is for non-warrantable condos.");
    }
  }
  // An equity investment: the amount asked for, against the investment's limits in dollars and as a share of the home's value.
  if (p.terms.structure === "equity_share") {
    const t = p.terms, amt = get("loanAmountCents"), basis = get("ltvValueBasisCents");
    if (amt.value === undefined) need(amt);
    else {
      const a = amt.value as number;
      if ((t.investmentCents.min != null && a < t.investmentCents.min) || (t.investmentCents.max != null && a > t.investmentCents.max))
        block("eligibility.amount_out_of_range", amt, `An investment of ${dollars(a)} is outside ${dollars(t.investmentCents.min ?? 0)}–${t.investmentCents.max != null ? dollars(t.investmentCents.max) : "no maximum"}.`);
      else if (basis.value === undefined) need(basis);
      else {
        const pct = Math.round((a / (basis.value as number)) * 100 * 1000) / 1000, r = t.investmentPctOfValue;
        if ((r.min != null && pct < r.min) || (r.max != null && pct > r.max))
          block("eligibility.amount_out_of_range", amt, `An investment of ${dollars(a)} is ${pct}% of the home's value, outside ${r.min ?? 0}% to ${r.max ?? 100}%.`);
      }
    }
  }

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
