/**
 * What a publisher signs on an attribution (0.117.0, moved from attribution.ts so the edge signer can sign one). No
 * node: imports.
 */
import { canonicalHash } from "../core/canonical";
import type { AttributionT } from "../core/attribution";

export const ATTRIBUTION_TYP = "pf-attribution+jwt";

/** What the publisher signs: everything that decides who gets credit, so none of it can be edited afterwards. */
export const attributionClaims = (a: AttributionT, subject: string) =>
  ({ referralId: a.referralId, subject, publisherId: a.originator.publisherId, originatorKind: a.originator.kind, placementsHash: canonicalHash(a.placements),
    touchesHash: canonicalHash(a.touches), campaign: a.campaign ?? null, firstTouchAt: a.firstTouchAt });

