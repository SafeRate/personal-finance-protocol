/**
 * The operations the reference provider hands to the reference router and registry: one adapter each, which reads the
 * operation's (already validated) request, acts as the authenticated caller, and returns the response the operation
 * declares, or why it was refused. The provider has already checked headers, the signature, the caller's role and
 * scope, idempotency and the request's schema; an adapter checks what only the router's records can tell: that the
 * caller is the household or provider the thing belongs to.
 */
import type { KeyObject } from "node:crypto";
import type { ReferenceRouter } from "../router";
import type { ReferenceRegistry } from "../registry";
import type { Principal } from "../security";
import type { OperationName } from "../protocol";
import type { Signer } from "../signatures";

export type Routing = {
  router: ReferenceRouter;
  registry?: ReferenceRegistry;
  /** The provider's audit key, which signs exam packages (export_exam_package), and its ML-DSA cosigner (`also`), which 0.68.0 requires. */
  examKey?: { key: KeyObject; kid: string; also?: Signer[] };
};

export type RoutedCtx = Routing & {
  /** Who is calling. Undefined only on an open operation called without credentials. */
  principal: Principal | undefined;
  body: Record<string, unknown>;
  /** The body as sent, before the schema dropped unknown members: for checks that a signature covers every field. */
  raw: unknown;
  now: () => string;
};

/**
 * ok: the response's data, which must match the operation's response schema. refused: why, in plain words (a 200 with
 * status "rejected", as the provider's own operations answer). forbidden: not the caller's (403). notFound: 404.
 */
export type RoutedResult =
  | { ok: Record<string, unknown> }
  | { refused: string[] }
  | { forbidden: string }
  | { notFound: string };

export type Adapter = (ctx: RoutedCtx) => RoutedResult;
export type Adapters = Partial<Record<OperationName, Adapter>>;

/** A router method's string[] of problems as a result: none means ok with `data`. */
export const done = (issues: string[], data: () => Record<string, unknown>): RoutedResult => (issues.length ? { refused: issues } : { ok: data() });
