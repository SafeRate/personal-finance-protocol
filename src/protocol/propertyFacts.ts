/**
 * Property facts (0.78.0): what a data service (PROTOCOL section 16), such as a property data service, says about one
 * address, signed by the service, so a provider can check the facts came from it and weren't changed on the way.
 *
 * The signature proves origin, not standing: each fact keeps its own source, so an estimate signed by a service is still
 * an estimate, and only a fact whose source is regulated_determination, naming its document, stands for one. The record
 * names an address and coordinates, never a service's building or address id, which can change when its data is
 * refreshed. It carries an exact address and a detailed picture of a home, so it travels only with a consented
 * application, never in an anonymous scenario or quote request (section 18).
 */
import type { z } from "zod";
import { canonicalHashMatches } from "../core/canonical";
import { checkSigned, signClaims, signedIssue, unsignedFields, type SignKey, type Signer } from "./signatures";
import type { SigningKey } from "./registry";
import { PropertyFacts, PROPERTY_FACTS_TYP, propertyFactsBody, propertyFactsClaims, normalPropertyFacts, type PropertyFactsT } from "./propertyFactsRecord";
export * from "./propertyFactsRecord";

/** The service signs the record with one of its keys; `also` cosigns it with more (a hybrid record: ES256 and ML-DSA). */
export function signPropertyFacts(r: Omit<z.input<typeof PropertyFacts>, "signature" | "cosignatures">, key: SignKey, kid: string, also: Signer[] = []): PropertyFactsT {
  // hash the record as the schema reads it (defaults filled in), so the checker hashes the same thing
  const normal = normalPropertyFacts(r);
  return { ...normal, ...signClaims(PROPERTY_FACTS_TYP, propertyFactsClaims(normal), { key, kid }, also) };
}

/**
 * Problems with property facts as received, or []: they parse, carry no field the signature doesn't cover, and are signed
 * by the service they name with its keys valid at `at`, the verifier's own time (never the record's issuedAt), covering
 * every algorithm the keys require, hybrid from 0.68.0 (checkSigned). `serviceKeys` are the keys the named service lists
 * at its own domain, pinned like any publisher's. A test record is never relied on: it's refused unless `allowTest` is set,
 * as a test harness would.
 */
export function propertyFactsIssues(received: unknown, serviceKeys: (domain: string) => Record<string, SigningKey> | undefined, at: string, opts: { allowTest?: boolean } = {}): string[] {
  const p = PropertyFacts.safeParse(received);
  if (!p.success) return p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const r = p.data;
  if (r.test && !opts.allowTest) return ["test property facts can't be relied on in a real application"];
  const extra = unsignedFields(received, r);
  if (extra.length) return [`the property facts carry fields the signature doesn't cover (${extra.join(", ")})`];
  const keys = serviceKeys(r.service.domain);
  if (!keys) return [`${r.service.domain} isn't a data service whose keys are known`];
  const s = checkSigned({ format: "jws", token: r.signature.token }, r.cosignatures, keys, at, `${r.service.domain}'s`, PROPERTY_FACTS_TYP);
  if (!s.ok) return [signedIssue(s.issue, "the property facts", r.service.domain, "the data service's")];
  const got = s.primary.claims;
  if (Date.parse(r.issuedAt) > Date.parse(at) + 5 * 60_000) return ["the property facts are dated in the future"];
  return canonicalHashMatches(got.factsHash, propertyFactsBody(r)) && got.id === r.id && got.service === r.service.domain ? [] : ["the property facts changed after the service signed them"];
}
