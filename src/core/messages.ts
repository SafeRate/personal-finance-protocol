/**
 * Messages: how business outcomes are reported (HTTP 200 with messages[]), as opposed to protocol errors.
 * Codes are stable, dotted identifiers; content is for people; field and path say what it was about.
 */
import { SchemaVersionTag } from "./primitives";
import { z } from "zod";

export const MESSAGE_CODES = {
  // eligibility (screening and evaluation)
  "eligibility.state_not_offered": "The product isn't offered in this state.",
  "eligibility.occupancy_not_allowed": "The product doesn't allow this occupancy.",
  "eligibility.property_type_not_allowed": "The product doesn't allow this property type.",
  "eligibility.purpose_not_allowed": "The product doesn't allow this purpose.",
  "eligibility.residency_not_allowed": "The product doesn't allow this residency.",
  "eligibility.units_out_of_range": "The property has more or fewer units than the product allows.",
  "eligibility.credit_event_too_recent": "A credit event (bankruptcy, foreclosure, short sale...) is more recent than the product's waiting period allows.",
  "eligibility.housing_history_not_met": "More late housing payments than the product allows.",
  "eligibility.reserves_below_min": "Reserves are below the product's minimum.",
  "eligibility.interest_only_not_offered": "The shopper wants an interest-only period the product doesn't offer.",
  "eligibility.rate_type_not_offered": "The product has a different rate type (fixed, ARM, or variable) from the one the shopper wants.",
  "eligibility.score_below_min": "Credit score is below the product's minimum.",
  "eligibility.score_model_not_accepted": "The credit score is from a model the product doesn't accept.",
  "eligibility.dti_above_max": "Debt-to-income is above the product's maximum.",
  "eligibility.ltv_above_max": "Loan-to-value is above the product's maximum.",
  "eligibility.cltv_above_max": "Combined loan-to-value is above the product's maximum.",
  "eligibility.amount_out_of_range": "The amount is outside the product's range.",
  "eligibility.account_type_not_offered": "The product is a different kind of deposit account.",
  "eligibility.term_not_offered": "The product's term is different.",
  "eligibility.below_min_deposit": "The deposit is below the minimum to open the account.",
  "eligibility.not_checked": "A term the screener doesn't check: shown for information, never a reason to fail.",
  "eligibility.no_score_not_accepted": "A borrower has no credit score, and the product needs one.",
  "eligibility.no_score_conditions": "A borrower has no credit score; the product accepts that on its conditions (nontraditional credit or foreign credit letters).",
  "eligibility.qualifier_not_met": "The borrower doesn't meet a program requirement (profession, first-time buyer, veteran, age, business age, degree, enrollment).",
  "eligibility.collateral_not_eligible": "The collateral isn't a kind the product takes (type, condition, title, seller, registration, length, land, first lien).",
  "eligibility.collateral_too_old": "The collateral is older than the product allows.",
  "eligibility.mileage_above_max": "The vehicle's mileage is above the product's maximum.",
  "eligibility.line_not_offered": "The policy is a different line of insurance.",
  "eligibility.coverage_not_offered": "The policy doesn't offer a coverage the shopper wants.",
  "eligibility.coverage_out_of_range": "A coverage limit or deductible the shopper wants is outside what the policy offers.",
  "eligibility.subject_count_out_of_range": "The policy doesn't cover this many drivers or vehicles.",
  "eligibility.risk_not_accepted": "The carrier doesn't write this risk (property type, construction, roof age, claims).",
  "eligibility.membership_required": "Opening the product requires membership; the shopper should confirm they're eligible.",
  "eligibility.rule_ineligible": "A product rule makes this scenario ineligible.",
  "eligibility.rule_cap": "A product rule caps this scenario.",
  "eligibility.currency_mismatch": "The product is in a different currency from the scenario, so amounts can't be compared.",
  "eligibility.cap_exceeded": "The scenario exceeds a cap a product rule applies.",
  "eligibility.needs_field": "A value needed to decide is missing.",
  "eligibility.limit_unknown": "No published limit table covers this county, unit count, and date, so the amount can't be checked.",
  "eligibility.concessions_reduce_price": "Interested-party contributions above the product's limit were taken off the price before LTV was measured.",
  "eligibility.value_is_estimate": "A decision used an estimated value, not an appraisal.",
  "eligibility.third_party_terms": "The program's terms were published by someone other than the program's administrator, from its public information; confirm them with the administrator (0.84.0).",
  "eligibility.program_not_open": "The program isn't taking reservations now: it's paused, closed to new buyers, or its funds are spent (0.83.0).",
  // consent, mandates, humans
  "mandate.required": "This operation needs a signed mandate.",
  "mandate.invalid_signature": "The mandate's signature doesn't verify.",
  "mandate.expired": "The mandate has expired.",
  "mandate.wrong_type": "The mandate is the wrong type for this operation.",
  "mandate.scope_mismatch": "The mandate doesn't cover this provider, quote, or data.",
  "mandate.human_required": "This step needs the person present.",
  "mandate.constraint_violation": "The result is outside the limits the person set.",
  "mandate.revoked": "The person withdrew this consent.",
  "consent.revoked": "Consent for this application was withdrawn; no further data can be shared or used.",
  "disclosure.must_present": "Required disclosures must be shown to the person and acknowledged first.",
  "human.required": "A step must be completed by the person.",
  // sessions and quotes
  "quote.expired": "The quote's price is no longer valid.",
  "application.invalid_transition": "That status change isn't allowed from the current status.",
  "request.not_fulfilled": "The fulfillment doesn't satisfy the request.",
  "request.invalid_transition": "That request can't move to that status.",
  "request.attestation_required": "The person must attest to this exact explanation.",
  "operation.refused": "The operation was refused; the content says why.",
} as const;

export type MessageCode = keyof typeof MESSAGE_CODES;

export const Message = z.object({
  schemaVersion: SchemaVersionTag,            // the version it was written for (from 0.50.0; optional)
  type: z.enum(["error", "warning", "info"]),
  code: z.enum(Object.keys(MESSAGE_CODES) as [MessageCode, ...MessageCode[]]),
  content: z.string(),
  field: z.string().optional(),               // field dictionary id, when about a field
  path: z.string().optional(),                // where the value came from, or which input was wrong
  severity: z.enum(["blocking", "advisory"]).default("blocking"),
});
export type Message = z.infer<typeof Message>;
export type MessageT = z.infer<typeof Message>;

export const msg = (code: MessageCode, extra: Partial<MessageT> = {}): MessageT =>
  ({ type: "error", severity: "blocking", content: MESSAGE_CODES[code], ...extra, code });

// 0.102.0: every schema has an exported type (z.infer), and every record a z.input type for what a caller may pass
export type MessageInput = z.input<typeof Message>;
