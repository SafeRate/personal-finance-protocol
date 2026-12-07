/**
 * Builds and deploys the website app (apps/site), to staging or production.
 *
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-site.ts staging
 *   doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-site.ts production
 *
 * Steps: the content build (scripts/site/build.ts), then the app built for that environment (the Cloudflare Vite plugin
 * takes the environment at build time, from CLOUDFLARE_ENV), then `wrangler deploy` of the Worker it wrote: pfp-site,
 * or pfp-site-staging. The Worker has no route. workers/api reaches it over a service binding (SITE), and Cloudflare
 * won't deploy a binding to a Worker that doesn't exist yet, so scripts/deploy-data.ts runs this before it deploys
 * workers/api.
 *
 * It needs CLOUDFLARE_API_TOKEN from Doppler, the same token workers/api deploys with. It stops without it, and never
 * falls back to a personal wrangler or cf login.
 */
import { readFileSync } from "node:fs";

export type SiteTarget = "staging" | "production";

/** Runs a command, stopping the deploy if it fails. */
function step(what: string, cmd: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) {
  const r = Bun.spawnSync(cmd, { cwd: opts.cwd, stdout: "inherit", stderr: "inherit", env: { ...process.env, ...opts.env } });
  if (r.exitCode !== 0) { console.error(`${what} failed`); process.exit(1); }
}

/** Runs wrangler in the app's folder; when Cloudflare's API answers 5xx (an outage, not a mistake), tries again, up to `tries` times a minute apart. */
function wrangler(args: string[], tries = 4): string {
  for (let attempt = 1; ; attempt++) {
    const r = Bun.spawnSync(["bunx", "wrangler", ...args], { cwd: "apps/site", stdout: "pipe", stderr: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    if (r.exitCode === 0) return r.stdout.toString();
    const said = `${r.stderr.toString()}${r.stdout.toString()}`;
    if (attempt < tries && /-> 5\d\d /.test(said)) { console.log(`wrangler ${args[0]}: Cloudflare's API answered 5xx; trying again in a minute (${attempt}/${tries})`); Bun.sleepSync(60_000); continue; }
    console.error(`wrangler ${args.join(" ")} failed:\n${said}`); process.exit(1);
  }
}

/** The Worker a target deploys: the one workers/api's SITE binding names for that environment. */
export const siteWorker = (target: SiteTarget) => (target === "staging" ? "pfp-site-staging" : "pfp-site");

/** Builds the content and the app for `target`, and deploys the app's Worker. */
export function deploySite(target: SiteTarget) {
  if (!process.env.CLOUDFLARE_API_TOKEN) {
    console.error(`CLOUDFLARE_API_TOKEN is not set. Run under: doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-site.ts ${target}`);
    process.exit(1);
  }
  // PFP_SITE_DEPLOY: the content build shows only the published videos, never a render that is only on this machine
  step("the site's content build", ["bun", "run", "scripts/site/build.ts"], { env: { PFP_SITE_DEPLOY: "1" } });
  step("the app's build", ["bun", "run", "build"], { cwd: "apps/site", env: { WRANGLER_SEND_METRICS: "false", PFP_SITE_DEPLOY: "1", ...(target === "staging" ? { CLOUDFLARE_ENV: "staging" } : {}) } });
  // the build wrote the Worker's own configuration, named for the environment it was built for: check it before deploying
  const built = JSON.parse(readFileSync("apps/site/dist/server/wrangler.json", "utf8")) as { name: string };
  if (built.name !== siteWorker(target)) { console.error(`the app was built for ${built.name}, not ${siteWorker(target)}`); process.exit(1); }
  wrangler(["deploy"]);
  console.log(`deployed ${siteWorker(target)} (no route: workers/api reaches it as SITE)`);
}

if (import.meta.main) {
  const target = process.argv[2];
  if (target !== "staging" && target !== "production") { console.error("usage: bun run scripts/deploy-site.ts staging|production"); process.exit(1); }
  deploySite(target);
}
