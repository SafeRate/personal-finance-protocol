/**
 * Approves a publisher on a registry, after a person has checked who it is: its legal name and NMLS id against NMLS
 * Consumer Access (or another public source), and that the domain it registered from is really its own. Approval binds
 * its namespace to that domain; until then its records aren't published, it isn't listed, and its letters don't check.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/approve-publisher.ts production \
 *     --publisher acme:inst_acme --domain acme.example --legal-name "Acme Bank, N.A." --nmls 123456 \
 *     --method nmls_consumer_access --checked 2026-12-01 --by <your approver label>
 *   (0.90.2) --fdic-cert and --ncua-charter record the FDIC certificate or NCUA charter checked, which lets the
 *   institution's own record take over a directory listing that names it by them
 *
 *   ... --publisher acme:inst_acme --domain acme.example --by <label> --revoke      withdraws an approval
 *
 * Needs REGISTRY_ADMIN_TOKEN from Doppler (only those who may approve can read it); the --by label must be one the
 * registry lists in REGISTRY_APPROVERS. The token is sent to the registry and printed nowhere.
 */
const env = process.argv[2];
const API = ({ staging: "https://api-staging.personalfinanceprotocol.org", production: "https://api.personalfinanceprotocol.org" } as const)[env as "staging"];
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const revoke = process.argv.includes("--revoke");
const body = { publisherId: arg("publisher"), domain: arg("domain"), approvedBy: arg("by"), ...(revoke ? { revoke: true }
  : { legalName: arg("legal-name"), ...(arg("nmls") ? { nmlsId: arg("nmls") } : {}), ...(arg("fdic-cert") ? { fdicCert: arg("fdic-cert") } : {}), ...(arg("ncua-charter") ? { ncuaCharter: arg("ncua-charter") } : {}), method: arg("method") ?? "nmls_consumer_access", checkedAt: arg("checked") ?? new Date().toISOString().slice(0, 10), ...(arg("note") ? { note: arg("note") } : {}) }) };
if (!API || !body.publisherId || !body.domain || !body.approvedBy || (!revoke && !("legalName" in body && body.legalName))) {
  console.error("usage: bun run scripts/approve-publisher.ts staging|production --publisher <id> --domain <host> --legal-name <name> [--nmls <id>] [--fdic-cert <digits>] [--ncua-charter <digits>] [--method <how>] [--checked <date>] --by <label> [--revoke]");
  process.exit(1);
}
if (!process.env.REGISTRY_ADMIN_TOKEN) { console.error("REGISTRY_ADMIN_TOKEN is not set: run under doppler run -p personal-finance-protocol-api -c prd --"); process.exit(1); }
const r = await fetch(`${API}/v1/registry/publishers/approve`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.REGISTRY_ADMIN_TOKEN}` }, body: JSON.stringify(body) });
console.log(r.status, JSON.stringify(await r.json(), null, 2));
process.exit(r.ok ? 0 : 1);

export {};
