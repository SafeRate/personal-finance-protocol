import { type FormEvent, useEffect, useState } from "react";

// The directory, read live from the registry in the reader's browser: who is live on PFP, how many institutions it
// knows by category and status, and a lookup by name. Nothing here is the site's own claim: each label is the
// registry's (workers/api/src/registry.ts, GET /publishers, /directory/stats and /lenders).

const api = () =>
  location.hostname.startsWith("staging.")
    ? "https://api-staging.personalfinanceprotocol.org"
    : "https://api.personalfinanceprotocol.org";

const CATEGORIES: [string, string][] = [
  ["depository", "Banks and credit unions"],
  ["mortgage", "Mortgage lenders and brokers"],
  ["sba", "SBA and small business lenders"],
  ["insurance", "Insurers and agencies"],
  ["investment", "Investment firms"],
  ["service", "Data and verification services"],
  ["other", "Other"],
];
const categoryName = (c: string) => CATEGORIES.find(([k]) => k === c)?.[1] ?? c;
const STATUS: Record<string, string> = {
  on_pfp: "On PFP",
  reachable_via_service: "Reachable through a service",
  listed: "Listed",
};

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
const capNames = (p: Publisher) =>
  (p.capabilities ?? []).map((c) => c.replace(/^org\.personalfinanceprotocol\./, "")).map((c) => CAPS[c] ?? c);
const roleNames = (p: Publisher) => (p.serviceRoles ?? []).map((r) => ROLES[r] ?? r);

type Publisher = {
  publisherId: string;
  domain?: string;
  manifestHost?: string | null;
  serviceRoles?: string[] | null;
  capabilities?: string[] | null;
  trust: { level: string; host?: string };
  approval: { status: string; legalName?: string; approvedAt?: string };
};
type Counts = { onPfp: number; reachableViaService: number; listed: number };
type Stats = { builtAt: string; institutions: number; total: Counts; categories: Record<string, Counts> };
type Result = {
  institutionId: string;
  name: string;
  identifiers?: string[];
  state?: string;
  status: string;
  category?: string;
  institutionStatus?: string;
};

const n = (x: number) => x.toLocaleString("en-US");
const getJson = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`${api()}${path}`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
};

function Live() {
  const [pubs, setPubs] = useState<Publisher[] | "error" | null>(null);
  useEffect(() => {
    getJson<{ publishers: Publisher[] }>("/v1/registry/publishers")
      // grouped by what each does for others: services by their first role, then everyone who names none
      .then((b) =>
        setPubs(
          b.publishers
            .filter((p) => p.approval.status === "approved")
            .sort(
              (x, y) =>
                (roleNames(x)[0] ?? "~").localeCompare(roleNames(y)[0] ?? "~") ||
                x.publisherId.localeCompare(y.publisherId),
            ),
        ),
      )
      .catch(() => setPubs("error"));
  }, []);
  if (pubs === null) return <p className="check-wait">Reading the registry…</p>;
  if (pubs === "error") return <p className="check-error">The registry couldn't be reached. Try again in a moment.</p>;
  if (!pubs.length) return <p>No publisher is approved on this registry yet.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Publisher</th>
          <th>Does for others</th>
          <th>Serves</th>
          <th>Domain</th>
          <th>Checked as</th>
          <th>Approved</th>
        </tr>
      </thead>
      <tbody>
        {pubs.map((p) => (
          <tr key={p.publisherId}>
            <td>
              <code>{p.publisherId}</code>
            </td>
            <td>{roleNames(p).join(", ")}</td>
            <td>{capNames(p).join(", ")}</td>
            <td>
              {p.domain ? (
                // the manifest is where the registry fetched it: a managed host's subdomain when the publisher named one
                <a
                  href={`https://${p.manifestHost ?? p.domain}/.well-known/personal-finance.json`}
                  rel="noopener nofollow"
                >
                  {p.domain}
                </a>
              ) : p.trust.host ? (
                `through ${p.trust.host}`
              ) : (
                ""
              )}
            </td>
            <td>{p.approval.legalName ?? ""}</td>
            <td>{p.approval.approvedAt?.slice(0, 10) ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Coverage() {
  const [stats, setStats] = useState<Stats | "error" | null>(null);
  useEffect(() => {
    getJson<Stats>("/v1/registry/directory/stats")
      .then(setStats)
      .catch(() => setStats("error"));
  }, []);
  if (stats === null) return <p className="check-wait">Counting…</p>;
  if (stats === "error") return <p className="check-error">The counts couldn't be read. Try again in a moment.</p>;
  const rows = CATEGORIES.filter(([k]) => stats.categories[k]);
  return (
    <>
      <p>
        {n(stats.institutions)} institutions, counted {stats.builtAt.slice(0, 16).replace("T", " ")} UTC.
      </p>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>On PFP</th>
            <th>Reachable through a service</th>
            <th>Listed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, label]) => (
            <tr key={k}>
              <td>{label}</td>
              <td>{n(stats.categories[k].onPfp)}</td>
              <td>{n(stats.categories[k].reachableViaService)}</td>
              <td>{n(stats.categories[k].listed)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <th>{n(stats.total.onPfp)}</th>
            <th>{n(stats.total.reachableViaService)}</th>
            <th>{n(stats.total.listed)}</th>
          </tr>
        </tfoot>
      </table>
    </>
  );
}

function Lookup() {
  const [q, setQ] = useState(""),
    [category, setCategory] = useState(""),
    [found, setFound] = useState<{ results: Result[]; incomplete?: boolean } | "error" | "wait" | null>(null);
  useEffect(() => {
    const c = new URLSearchParams(location.search).get("category");
    if (c && CATEGORIES.some(([k]) => k === c)) setCategory(c);
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = q.trim();
    if (name.length < 2) return;
    setFound("wait");
    // an identifier (nmls:12345, fdic_cert:..., lei:..., domain:...) is looked up exactly; anything else is a name
    const byId = /^(nmls|fdic_cert|ncua_charter|rssd|lei|sba_lender_id|naic|crd|domain):\S+$/i.test(name);
    const qs = new URLSearchParams({
      ...(byId ? { identifier: name } : { q: name }),
      limit: "25",
      ...(category ? { category } : {}),
    });
    getJson<{ results: Result[]; incomplete?: boolean }>(`/v1/registry/lenders?${qs}`)
      .then(setFound)
      .catch(() => setFound("error"));
  };
  return (
    <>
      <form className="check-form" onSubmit={submit}>
        <label htmlFor="dir-q">Name or identifier</label>
        <input
          id="dir-q"
          type="search"
          autoComplete="off"
          placeholder="First National, or nmls:12345"
          minLength={2}
          required
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label htmlFor="dir-category">Category</label>
        <select id="dir-category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Any</option>
          {CATEGORIES.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit">Look up</button>
      </form>
      {found === "wait" ? <p className="check-wait">Looking…</p> : null}
      {found === "error" ? (
        <p className="check-error">The lookup couldn't reach the registry. Try again in a moment.</p>
      ) : null}
      {found && typeof found === "object" ? (
        found.results.length ? (
          <table>
            <thead>
              <tr>
                <th>Institution</th>
                <th>Category</th>
                <th>State</th>
                <th>Status</th>
                <th>Identifiers</th>
              </tr>
            </thead>
            <tbody>
              {found.results.map((r) => (
                <tr key={r.institutionId}>
                  <td>
                    {r.name}
                    {r.institutionStatus && r.institutionStatus !== "active" ? ` (${r.institutionStatus})` : ""}
                  </td>
                  <td>{r.category ? categoryName(r.category) : ""}</td>
                  <td>{r.state ?? ""}</td>
                  <td>{STATUS[r.status] ?? r.status}</td>
                  <td>
                    <code>{(r.identifiers ?? []).join(", ")}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No institution matches.</p>
        )
      ) : null}
      {found && typeof found === "object" && found.incomplete ? (
        <p>More may match. Narrow the name or pick a category.</p>
      ) : null}
    </>
  );
}

/** The directory's live parts, after the page's text. */
export function DirectoryLive() {
  return (
    <section>
      <h2 id="live-on-pfp">Live on PFP</h2>
      <Live />
      <h2 id="coverage">Coverage</h2>
      <Coverage />
      <h2 id="look-up">Look up an institution</h2>
      <Lookup />
    </section>
  );
}
