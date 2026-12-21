/** What src/protocol/router.ts and its method modules share: helpers and types. */
import type { z } from "zod";
import type { QuoteRequest, QuoteResponse } from "../requests";
import type { ProviderProfile } from "../providers";

export type Req = z.infer<typeof QuoteRequest>;
export type Resp = z.infer<typeof QuoteResponse>;
export type Profile = z.infer<typeof ProviderProfile>;
export type Route = NonNullable<Profile["routes"]>[number];

/**
 * A scenario as providers see it: without the household it was priced for, or the household asset it names
 * (subjectAssetId, 0.91.0), either of which would link one shopper's requests.
 */
export const anonymous = <S extends { householdRef?: string; subjectAssetId?: string }>(s: S): Omit<S, "householdRef" | "subjectAssetId"> => { const { householdRef: _h, subjectAssetId: _a, ...rest } = s; return rest; };
/** The highest score a scenario's credit could be: exact, the top of a band, or anything when unknown (so it's routed and asked). */
export const scoreHigh = (c: unknown) => { const x = c as { score?: number; range?: [number, number]; unknown?: boolean } | undefined; return x?.score ?? x?.range?.[1] ?? (x?.unknown ? 900 : 0); };
export const addSeconds = (iso: string, s: number) => new Date(Date.parse(iso) + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
export const minutesBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;

/** A module's methods (each taking `this: ReferenceRouter`) as the class's own method signatures. */
export type Methods<T> = { [K in keyof T]: T[K] extends (this: never, ...a: infer A) => infer R ? (...a: A) => R : never };

/** What setWatchStatus answers a caller who didn't set the watch. */
export const WATCH_NOT_YOURS = "the watch belongs to someone else";
