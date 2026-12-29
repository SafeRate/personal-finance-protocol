// The registry's public API, read in the reader's browser by the directory and each listing's own page
// (workers/api/src/registry.ts). Nothing here is the site's own claim.

const api = () =>
  location.hostname.startsWith("staging.")
    ? "https://api-staging.personalfinanceprotocol.org"
    : "https://api.personalfinanceprotocol.org";

const ROLES: Record<string, string> = {
  market_data: "Market data",
  property_data: "Property data",
  flood_data: "Flood data",
  esign: "E-signatures",
  managed_host: "Managed hosting",
  credit: "Credit",
  identity: "Identity",
  income_assets: "Income and assets",
  appraisal: "Appraisal",
  settlement: "Settlement",
  quote_routing: "Quote routing",
  shopper_custodian: "Shopper profiles and applications",
  ratings: "Ratings and promptness",
  directory: "Institution directory",
  email_verification: "Email verification",
  phone_verification: "Phone verification",
  pricing_engine: "Pricing engine",
  agent_platform: "AI agent platform",
};
// what a publisher's manifest says it serves, by capability (org.personalfinanceprotocol.<name>): its callable APIs
const CAPS: Record<string, string> = {
  products: "products",
  estimates: "rate estimates",
  applications: "applications",
  quotes: "quotes",
  locks: "rate locks",
  watches: "rate tracking",
  requests: "quote requests",
  responses: "quote responses",
  providers: "provider profiles",
  registry: "registry",
  discovery: "discovery",
  notifications: "notifications",
  prequalification: "prequalification",
  signatures: "e-signatures",
  documents: "documents",
  transactions: "transactions",
  closing: "closing",
  audit: "audit",
  underwriting: "underwriting",
};
export const capNames = (p: Publisher) =>
  (p.capabilities ?? []).map((c) => c.replace(/^org\.personalfinanceprotocol\./, "")).map((c) => CAPS[c] ?? c);
export const roleNames = (p: Publisher) => (p.serviceRoles ?? []).map((r) => ROLES[r] ?? r);

export type Publisher = {
  publisherId: string;
  domain?: string;
  manifestHost?: string | null;
  serviceRoles?: string[] | null;
  capabilities?: string[] | null;
  trust: { level: string; host?: string };
  approval: { status: string; legalName?: string; nmlsId?: string; approvedAt?: string; checkedAt?: string };
};
export class RegistryError extends Error {
  constructor(readonly status: number) {
    super(`the registry answered ${status}`);
  }
}
export const getJson = async <T>(path: string): Promise<T> => {
  const r = await fetch(`${api()}${path}`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new RegistryError(r.status);
  return (await r.json()) as T;
};

/** Every publisher, page by page. A registry sends 100 at a time; the bound keeps a bad cursor from looping. */
export async function getPublishers(): Promise<Publisher[]> {
  const all: Publisher[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page++) {
    const qs: string = cursor ? `?${new URLSearchParams({ cursor })}` : "";
    const b = await getJson<{ publishers: Publisher[]; cursor?: string | null }>(`/v1/registry/publishers${qs}`);
    all.push(...b.publishers);
    cursor = b.cursor ?? null;
    if (!cursor) break;
  }
  return all;
}

/**
 * Whether a publisher has a page of its own here: approved, and the domain is one it proved is its own. A publisher a
 * host vouched for carries the host's domain, so it has none.
 */
export const listedDomain = (p: Publisher) =>
  p.approval.status === "approved" && p.trust.level === "domain_verified" && !!p.domain;

/** A host name with at least one dot, in lower case: the only thing the address of a listing's page may hold. */
export const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
