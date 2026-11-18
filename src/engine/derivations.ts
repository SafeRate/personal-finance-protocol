/** Derived fields. Each returns undefined when its inputs are missing, so the rule becomes "unknown". */
import type { Context } from "./resolve";
import { resolvePath } from "./resolve";

type Get = (field: string) => { value: unknown };

export const DERIVATIONS: Record<string, (get: Get, ctx: Context, inputs: string[]) => { value: unknown; estimate?: boolean } | undefined> = {
  /** Purchase: lesser of price and appraisal. Refinance: appraisal. Before an appraisal: the estimate (flagged). */
  ltvValueBasis(get) {
    const purpose = get("purpose").value as string | undefined;
    const price = get("purchasePriceCents").value as number | undefined;
    const appraised = get("appraisedValueCents").value as number | undefined;
    const estimate = get("estimatedValueCents").value as number | undefined;
    if (purpose === "purchase" || purpose === "purchase_piggyback") {
      if (price != null && appraised != null) return { value: Math.min(price, appraised) };
      if (price != null) return { value: estimate != null ? Math.min(price, estimate) : price, estimate: true };
      if (appraised != null) return { value: appraised };
    } else if (appraised != null) return { value: appraised };
    return estimate != null ? { value: estimate, estimate: true } : undefined;
  },
  ltv(get) {
    const loan = get("loanAmountCents").value as number | undefined, basis = get("ltvValueBasisCents").value as number | undefined;
    return loan != null && basis ? { value: Math.round((loan / basis) * 100 * 1000) / 1000 } : undefined;
  },
  cltv(get) {
    const loan = get("loanAmountCents").value as number | undefined, basis = get("ltvValueBasisCents").value as number | undefined;
    const first = (get("firstLienBalanceCents").value as number | undefined) ?? 0;
    return loan != null && basis ? { value: Math.round(((loan + first) / basis) * 100 * 1000) / 1000 } : undefined;
  },
  ageYears(_get, ctx, inputs) {
    const year = resolvePath(ctx, inputs[0]) as number | undefined;
    const asOf = ctx.asOf ?? (resolvePath(ctx, "scenario.asOf") as string | undefined);
    return year != null && asOf ? { value: Number(asOf.slice(0, 4)) - year } : undefined;
  },
};
