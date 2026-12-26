/**
 * The DID id checks from did.ts (0.102.0), with nothing from node:, so personal-finance-protocol/schemas loads them in a
 * Worker or browser. did.ts re-exports them.
 */
import { getDomain } from "tldts";
/** did:plc: "did:plc:" and 24 base32 characters (did:plc v0.3.0). */
export const DID_PLC = /^did:plc:[a-z2-7]{24}$/;
/** did:web on a bare hostname: no port, no path. */
const DID_WEB = /^did:web:([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
/** How long a did:plc operation can be undone by a key that ranked above the one that made it. */
export const PLC_RECOVERY_HOURS = 72;
/** What a DID document fetch may be: at most 64 KB, answered within 5 seconds, never by a redirect. */
export const DID_FETCH_LIMIT_BYTES = 64 * 1024;
export const DID_FETCH_TIMEOUT_MS = 5000;

export const isDid = (id: string) => id.startsWith("did:");

/** The host of a did:web, or undefined when the id isn't a did:web this protocol accepts. */
export function didWebHost(did: string): string | undefined {
  const m = DID_WEB.exec(did);
  if (!m) return undefined;
  const host = m[1];
  if (host === "localhost" || host.endsWith(".localhost") || /^[0-9.]+$/.test(host)) return undefined;   // no loopback, no IP literal
  return getDomain(host) ? host : undefined;   // a registrable domain, under a public suffix
}

/** Why a person id that is a DID isn't one this protocol accepts, or undefined when it is. */
export function didIssue(did: string): string | undefined {
  if (DID_PLC.test(did) || didWebHost(did)) return undefined;
  if (did.startsWith("did:web:")) return "a did:web person id is a bare domain name under a public suffix: no port, path, IP address or localhost";
  if (did.startsWith("did:plc:")) return "a did:plc is \"did:plc:\" and 24 base32 characters";
  return "a person's DID is did:plc or did:web";
}

/**
 * Why a did:web can't be this person's id for this enroller: a DID on the custodian's own registrable domain names the
 * custodian forever and could never move with the person.
 */
export function didWebOnEnrollerDomain(did: string, enrollerDomain: string): boolean {
  const host = didWebHost(did);
  return !!host && getDomain(host) === getDomain(enrollerDomain);
}
