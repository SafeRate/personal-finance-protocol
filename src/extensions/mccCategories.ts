/**
 * Starter map from spend categories to merchant category codes (MCC, ISO 18245).
 * Issuers classify differently; each card's EarnRule.excludes records its carve-outs.
 * Verify against issuer terms before using this for anything a shopper sees.
 */
import type { z } from "zod";
import type { SpendCategory } from "../core/financingProduct";

type Cat = z.infer<typeof SpendCategory>;
type McRange = [number, number];

export const MCC_MAP: Record<Cat, { mcc: McRange[]; note?: string }> = {
  dining:           { mcc: [[5811, 5814]] },
  groceries:        { mcc: [[5411, 5411], [5422, 5422], [5441, 5441], [5451, 5451], [5462, 5462], [5499, 5499]],
                      note: "superstores (5310/5311) and warehouse clubs (5300) usually excluded" },
  gas:              { mcc: [[5541, 5542]] },
  ev_charging:      { mcc: [[5552, 5552]] },
  airfare:          { mcc: [[3000, 3350], [4511, 4511]] },
  hotels:           { mcc: [[3501, 3999], [7011, 7011]] },
  travel_other:     { mcc: [[4411, 4411], [4722, 4722], [7512, 7512], [3351, 3500]], note: "cruise, agencies, car rental" },
  transit:          { mcc: [[4111, 4131], [4784, 4784], [7523, 7523]] },
  streaming:        { mcc: [[4899, 4899], [5815, 5818]] },
  drugstores:       { mcc: [[5912, 5912]] },
  online_retail:    { mcc: [], note: "not an MCC; issuers use card-not-present plus merchant lists" },
  home_improvement: { mcc: [[5200, 5200], [5211, 5211], [5231, 5231], [5251, 5251]] },
  utilities:        { mcc: [[4900, 4900]] },
  phone:            { mcc: [[4812, 4812], [4814, 4814]] },
  wholesale_clubs:  { mcc: [[5300, 5300]] },
  entertainment:    { mcc: [[7832, 7832], [7922, 7922], [7941, 7941], [7996, 7996]] },
  everything_else:  { mcc: [] },
};
