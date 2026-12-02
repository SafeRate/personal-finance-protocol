/**
 * Describing a PFP publisher to A2A agents with an Agent Card, as ucp.ts describes it to UCP platforms. Written against
 * the A2A specification 1.0.0, the latest released version (https://a2a-protocol.org/latest/specification/, read
 * 2026-12-02).
 *
 * A2A's rules that shape this:
 *  - The card is served at /.well-known/agent-card.json (section 8.2). Its required members are name, description,
 *    supportedInterfaces, version, capabilities, defaultInputModes, defaultOutputModes and skills (section 4.4.1).
 *  - Each interface is { url, protocolBinding, protocolVersion } (section 4.4.6); the first is the preferred one, and a
 *    client takes the first binding it supports. The bindings A2A defines are "JSONRPC", "GRPC" and "HTTP+JSON"; any
 *    other is identified by a URI that changes when it breaks. A2A versions are Major.Minor ("1.0").
 *  - capabilities are streaming, pushNotifications, extendedAgentCard and extensions (section 4.4.3); a skill is
 *    { id, name, description, tags, examples?, inputModes?, outputModes? } (section 4.4.5).
 *
 * The card is derived from the PFP manifest: one skill per long-running workflow the manifest's capabilities support
 * (product discovery, quote requests, prequalification, underwriting conditions, closing, and the registry's records),
 * naming the operations behind it. A manifest's a2a bindings become A2A interfaces; its REST and MCP bindings are listed
 * after them under PFP's own binding URIs, so an A2A client skips them unless it knows PFP, and a PFP-aware one finds
 * the endpoints. PFP's own manifest stays the authority for PFP; the card points A2A agents at it, through the
 * A2A_PFP_EXTENSION entry in capabilities.extensions.
 *
 * Not done: securitySchemes and securityRequirements (A2A's sign-in description) and card signatures. A skill whose
 * operations need sign-in says so in its description and names the PFP scopes; the manifest's auth says how.
 */
import { z } from "zod";
import { Manifest, OPERATIONS, CAPABILITIES, CAPABILITY_VERSION, type Capability, type OperationName } from "./protocol";
import { OPERATION_ACCESS } from "./security";

export const A2A_PROTOCOL_VERSION = "1.0";
export const A2A_AGENT_CARD_PATH = "/.well-known/agent-card.json";
const SPEC = `https://personalfinanceprotocol.org/spec/${CAPABILITY_VERSION}`;
/** PFP's REST and MCP bindings, as A2A protocolBinding URIs: they carry the capability version, so they change when a binding breaks. */
export const A2A_PFP_BINDINGS = { rest: `${SPEC}/bindings/rest`, mcp: `${SPEC}/bindings/mcp` } as const;
/** The A2A extension entry that points an agent at the publisher's PFP manifest. */
export const A2A_PFP_EXTENSION = `${SPEC}/`;

const cap = (s: string) => `org.personalfinanceprotocol.${s}` as Capability;
/** The long-running workflows a card offers as skills, each with the capabilities whose operations carry it. */
export const A2A_WORKFLOWS: { id: string; name: string; description: string; capabilities: Capability[]; tags: string[]; examples: string[] }[] = [
  { id: "product_discovery", name: "Product discovery",
    description: "Screens an anonymous scenario against published loans, deposit accounts and insurance policies, with the reasons each fits or doesn't, finds providers that accept a kind of request, and gives publisher estimates. Never a quote, an approval or a rate commitment.",
    capabilities: [cap("products"), cap("discovery"), cap("estimates")], tags: ["personal-finance", "discovery", "mortgage", "deposits", "insurance", "anonymous"],
    examples: ["Which 30-year fixed mortgages fit a $400,000 purchase in Illinois with 20% down and a 740 credit score?", "Find lenders that take anonymous quote requests for a HELOC in Texas."] },
  { id: "quote_requests", name: "Quote requests",
    description: "Sends an anonymous quote request to the providers a shopper chooses and collects their responses: acknowledgements, quotes, requests for information and declines. Long-running: providers answer within the hours their profiles commit to.",
    capabilities: [cap("requests"), cap("responses"), cap("quotes"), cap("notifications")], tags: ["personal-finance", "quotes", "long-running"],
    examples: ["Ask three lenders to quote a $320,000 refinance of a primary residence in Ohio, and tell me when they answer."] },
  { id: "prequalification", name: "Prequalification",
    description: "Requests prequalification or preapproval under the shopper's consent, and verifies signed prequalification letters for listing agents and sellers.",
    capabilities: [cap("prequalification")], tags: ["personal-finance", "prequalification", "letters"],
    examples: ["Get me preapproved with this lender for up to $450,000.", "Is this prequalification letter genuine and unexpired?"] },
  { id: "underwriting_conditions", name: "Underwriting conditions",
    description: "Follows an application through underwriting: the lender's conditions, the documents and answers that fulfill them, verifications, findings, the appraisal and status changes. Long-running: conditions open and close over days.",
    capabilities: [cap("applications"), cap("underwriting"), cap("documents")], tags: ["personal-finance", "applications", "underwriting", "long-running"],
    examples: ["What conditions are still open on my application, and what does each need?"] },
  { id: "closing", name: "Closing",
    description: "Under review in PFP: the Closing Disclosure, changed circumstances, the closing and funding, signatures after E-SIGN consent, and wire instructions anyone can check. Long-running, and signing needs the person present.",
    capabilities: [cap("closing"), cap("signatures")], tags: ["personal-finance", "closing", "signatures", "long-running"],
    examples: ["When is my closing scheduled, and has the Closing Disclosure been issued?"] },
  { id: "records", name: "Published records",
    description: "Reads signed records providers publish (products, provider profiles, institutions, licenses) with their full history, so each can be checked against the provider's keys.",
    capabilities: [cap("registry")], tags: ["personal-finance", "registry", "records", "signed"],
    examples: ["Show the current published terms of this lender's jumbo product, with its signature."] },
];

export type A2aInterface = { url: string; protocolBinding: string; protocolVersion: string };
export type A2aSkill = { id: string; name: string; description: string; tags: string[]; examples?: string[]; inputModes?: string[]; outputModes?: string[] };
export type A2aAgentCard = {
  name: string; description: string; supportedInterfaces: A2aInterface[]; provider?: { organization: string; url: string }; version: string; documentationUrl?: string;
  capabilities: { streaming?: boolean; pushNotifications?: boolean; extendedAgentCard?: boolean; extensions?: { uri?: string; description?: string; required?: boolean; params?: Record<string, unknown> }[] };
  defaultInputModes: string[]; defaultOutputModes: string[]; skills: A2aSkill[];
};

export type A2aCardOptions = {
  /** The A2A binding the manifest's a2a endpoints speak: JSONRPC (default), GRPC or HTTP+JSON. */
  protocolBinding?: string;
  /** What the A2A endpoint supports; all false by default, and only true when it really does. */
  streaming?: boolean; pushNotifications?: boolean; extendedAgentCard?: boolean;
  /** List the manifest's REST and MCP bindings after its A2A ones, under PFP's binding URIs (default true). */
  pfpBindings?: boolean;
  /** Where the publisher's PFP manifest is; by default /.well-known/personal-finance.json at the publisher's URL's origin. */
  manifestUrl?: string;
  description?: string; version?: string; documentationUrl?: string;
};

/**
 * The A2A Agent Card for a PFP manifest: its interfaces, the workflows its capabilities support as skills (with the
 * operations each runs, and whether they need sign-in), JSON in and out, and the PFP extension naming the manifest.
 * A card needs an interface: a manifest with no binding the card can list throws.
 */
export function a2aAgentCard(input: z.input<typeof Manifest>, opts: A2aCardOptions = {}): A2aAgentCard {
  const m = Manifest.parse(input);
  const listed = new Set<string>(m.capabilities.map((c) => c.name));
  const binding = opts.protocolBinding ?? "JSONRPC";
  const supportedInterfaces: A2aInterface[] = [
    ...m.bindings.filter((b) => b.transport === "a2a").map((b) => ({ url: b.endpoint, protocolBinding: binding, protocolVersion: A2A_PROTOCOL_VERSION })),
    ...(opts.pfpBindings === false ? [] : m.bindings.filter((b) => b.transport !== "a2a").map((b) => ({ url: b.endpoint, protocolBinding: A2A_PFP_BINDINGS[b.transport as "rest" | "mcp"], protocolVersion: A2A_PROTOCOL_VERSION }))),
  ];
  if (!supportedInterfaces.length) throw new Error("an Agent Card lists at least one interface, and this manifest gives none the card can list");
  const skills = A2A_WORKFLOWS.flatMap((w): A2aSkill[] => {
    const ops = (Object.entries(OPERATIONS) as [OperationName, { capability: string }][]).filter(([, o]) => listed.has(o.capability) && (w.capabilities as string[]).includes(o.capability)).map(([n]) => n);
    if (!ops.length) return [];
    const gated = ops.filter((n) => !OPERATION_ACCESS[n].open), scopes = [...new Set(gated.map((n) => OPERATION_ACCESS[n].scope))];
    const access = !gated.length ? "Open: no sign-in." : gated.length === ops.length ? `Needs sign-in (${scopes.join(", ")}).` : `Open for ${ops.filter((n) => OPERATION_ACCESS[n].open).join(", ")}; the rest need sign-in (${scopes.join(", ")}).`;
    return [{ id: w.id, name: w.name, description: `${w.description} PFP operations: ${ops.join(", ")}. ${access}`, tags: w.tags, examples: w.examples, inputModes: ["application/json"], outputModes: ["application/json"] }];
  });
  const manifestUrl = opts.manifestUrl ?? `${new URL(m.publisher.url).origin}/.well-known/personal-finance.json`;
  return {
    name: m.publisher.name,
    description: opts.description ?? `Speaks the Personal Finance Protocol: ${m.capabilities.map((c) => CAPABILITIES[c.name].replace(/\.$/, "").toLowerCase()).join("; ")}.`,
    supportedInterfaces,
    provider: { organization: m.publisher.name, url: m.publisher.url },
    version: opts.version ?? m.schemaVersion,
    documentationUrl: opts.documentationUrl ?? `${SPEC}/`,
    capabilities: { streaming: opts.streaming ?? false, pushNotifications: opts.pushNotifications ?? false, extendedAgentCard: opts.extendedAgentCard ?? false,
      extensions: [{ uri: A2A_PFP_EXTENSION, description: "Personal Finance Protocol: the manifest lists its capabilities, bindings, sign-in, mandates and keys.", required: false,
        params: { manifest: manifestUrl, capabilities: m.capabilities.map((c) => ({ name: c.name, version: c.version })) } }] },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills,
  };
}

/** Problems with an Agent Card under A2A 1.0's required members and shapes; [] when it has them. */
export function a2aAgentCardIssues(card: unknown): string[] {
  const c = card as Partial<Record<string, unknown>> | null;
  if (!c || typeof c !== "object" || Array.isArray(c)) return ["an Agent Card is a JSON object"];
  const out: string[] = [];
  const str = (v: unknown) => typeof v === "string" && v.length > 0;
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
  const https = (u: unknown) => { try { return typeof u === "string" && new URL(u).protocol === "https:"; } catch { return false; } };
  for (const k of ["name", "description", "version"]) if (!str(c[k])) out.push(`${k} is required`);
  const ifaces = c.supportedInterfaces;
  if (!Array.isArray(ifaces) || !ifaces.length) out.push("supportedInterfaces lists at least one interface");
  else ifaces.forEach((i, n) => {
    const x = i as Partial<A2aInterface>;
    if (!https(x?.url)) out.push(`supportedInterfaces[${n}].url is an https URL`);
    if (!str(x?.protocolBinding)) out.push(`supportedInterfaces[${n}].protocolBinding is required`);
    if (typeof x?.protocolVersion !== "string" || !/^\d+\.\d+$/.test(x.protocolVersion)) out.push(`supportedInterfaces[${n}].protocolVersion is Major.Minor, e.g. 1.0`);
  });
  if (!c.capabilities || typeof c.capabilities !== "object" || Array.isArray(c.capabilities)) out.push("capabilities is required (an object)");
  for (const k of ["defaultInputModes", "defaultOutputModes"]) if (!strings(c[k])) out.push(`${k} is a list of media types`);
  if (c.provider !== undefined) { const p = c.provider as Partial<{ organization: unknown; url: unknown }>; if (!str(p?.organization) || !str(p?.url)) out.push("provider has organization and url"); }
  if (!Array.isArray(c.skills)) out.push("skills is required (a list)");
  else {
    const ids = new Set<string>();
    c.skills.forEach((s, n) => {
      const x = s as Partial<A2aSkill>;
      for (const k of ["id", "name", "description"] as const) if (!str(x?.[k])) out.push(`skills[${n}].${k} is required`);
      if (!strings(x?.tags)) out.push(`skills[${n}].tags is a list of strings`);
      if (x?.examples !== undefined && !strings(x.examples)) out.push(`skills[${n}].examples is a list of strings`);
      if (typeof x?.id === "string") { if (ids.has(x.id)) out.push(`skills[${n}].id ${x.id} is repeated`); ids.add(x.id); }
    });
  }
  return out;
}
