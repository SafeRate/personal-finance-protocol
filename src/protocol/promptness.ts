/**
 * Promptness attestations (0.103.0): a publisher's honest accounting of how a provider it routed requests to answered
 * them over a period. The counts come with their denominators and the time window, so a reader sees "answered 2 of 2
 * in 30 days" and weighs a small sample itself; there's no minimum sample and no grade. Times are minutes, counted in
 * the provider's published business hours when it publishes them, measured against its own published commitments.
 *
 * Only about a provider that joined the protocol (it publishes a provider profile, and so its commitments): a registry
 * refuses an attestation about anyone else, such as a bank that was only ever emailed. Scoring formulas built on these
 * stay in a rating methodology. No node: imports, so personal-finance-protocol/schemas carries it.
 */
import { z } from "zod";
import { IsoDate, IsoDateTime, RecordId, SchemaVersion } from "../core/primitives";

const Minutes = z.strictObject({ mean: z.number().nonnegative(), median: z.number().nonnegative(), p90: z.number().nonnegative() })
  .refine((m) => m.median <= m.p90, { message: "the median is at most the 90th percentile" });
const Count = z.number().int().nonnegative();

export const PromptnessAttestation = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  /** Who measured it: the publisher that delivered the requests, which publishes and signs this record. */
  attestedBy: RecordId,
  /** The provider measured, and optionally one person at it (a loan officer or agent, in its namespace). */
  institutionId: RecordId,
  personId: RecordId.optional(),
  period: z.strictObject({ from: IsoDate, to: IsoDate }),
  /** Requests delivered in the period, and how many of them were acknowledged and answered, and how many on time. */
  delivered: Count,
  acknowledged: Count,
  answered: Count,
  acknowledgedOnTime: Count,
  answeredOnTime: Count,
  /** Minutes from delivery to acknowledgment and to answer, over the requests that were: present when there were any. */
  acknowledgeMinutes: Minutes.optional(),
  answerMinutes: Minutes.optional(),
  /** The commitments on time is measured against, as the provider published them during the period. */
  commitments: z.strictObject({ acknowledgeWithinMinutes: z.number().int().positive(), respondWithinHours: z.number().positive() }),
  /** True when minutes were counted in the provider's published business hours; false when elapsed. */
  businessHours: z.boolean(),
  /**
   * 1.0.0: true when the provider is affiliated with the attesting publisher (common ownership or an affiliated
   * business arrangement), as a quote's provider.affiliated says. Disclosed inside the signed record. A provider still
   * never attests to itself.
   */
  affiliated: z.boolean().optional(),
  computedAt: IsoDateTime,
}).superRefine((a, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (a.period.to < a.period.from) issue(["period", "to"], "the period ends on or after it starts");
  if (Date.parse(a.period.to) - Date.parse(a.period.from) > 366 * 86400_000) issue(["period"], "a period is at most a year");
  if (a.acknowledged > a.delivered) issue(["acknowledged"], "no more acknowledged than delivered");
  if (a.answered > a.delivered) issue(["answered"], "no more answered than delivered");
  if (a.acknowledgedOnTime > a.acknowledged) issue(["acknowledgedOnTime"], "no more on time than acknowledged");
  if (a.answeredOnTime > a.answered) issue(["answeredOnTime"], "no more on time than answered");
  if ((a.acknowledged > 0) !== (a.acknowledgeMinutes != null)) issue(["acknowledgeMinutes"], "acknowledgment times are given exactly when something was acknowledged");
  if ((a.answered > 0) !== (a.answerMinutes != null)) issue(["answerMinutes"], "answer times are given exactly when something was answered");
  if (a.personId && a.personId.split(":")[0] !== a.institutionId.split(":")[0]) issue(["personId"], "a person is in their institution's namespace");
  if (a.attestedBy === a.institutionId) issue(["attestedBy"], "a provider doesn't attest to its own promptness");
  if (a.computedAt.slice(0, 10) < a.period.to) issue(["computedAt"], "computed after the period ends");
});
export type PromptnessAttestation = z.infer<typeof PromptnessAttestation>;
export type PromptnessAttestationInput = z.input<typeof PromptnessAttestation>;

/** Mean, median and 90th percentile (nearest rank) of some minutes, to one decimal; undefined for none. */
export function minuteStats(xs: readonly number[]): { mean: number; median: number; p90: number } | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b), r = (x: number) => Math.round(x * 10) / 10;
  const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { mean: r(s.reduce((a, b) => a + b, 0) / s.length), median: r(mid), p90: r(s[Math.ceil(0.9 * s.length) - 1]) };
}
