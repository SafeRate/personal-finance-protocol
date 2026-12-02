/**
 * The tools the project's public connector serves at https://api.personalfinanceprotocol.org/mcp, each with the schema
 * its arguments are checked against before the registry is called, and the schema of its structured result. The
 * connector (workers/api/src/mcp.ts) and its OpenRPC description (ucpOpenRpc in ./ucp) are both built from this list,
 * so the two can't disagree.
 */
import { z } from "zod";
import { DISCOVERABLE_PRODUCTS } from "./protocol";
import { RecordId } from "../core/primitives";

const RequestType = z.enum(["quote_request", "application", "prequalification", "preapproval", "competing_offer"]);
const Feature = z.enum(["letters", "native_signatures", "shared_documents", "participants"]);
const FindProvidersArgs = z.object({
  requestType: RequestType,
  vertical: z.string().min(1).describe("e.g. mortgage, heloc, auto, cd, savings"),
  state: z.string().length(2).describe("Two-letter state"),
  amountCents: z.number().int().min(0).optional(),
  creditScore: z.number().int().optional(),
  purpose: z.string().min(1).optional(),
  feature: Feature.optional(),
});
/** Open objects throughout: a result may carry more than the schema names, and it still conforms. */
const open = z.looseObject;
const FindProvidersResult = open({ providers: z.array(open({ institutionId: z.string(), accepts: z.array(z.unknown()) })) });

/**
 * The scenario as the protocol's Scenario defines it (json-schema/core/scenario.schema.json), checked here only for what
 * the tool needs to send it on: the registry checks the rest, and refuses one carrying identity. `vertical` is optional,
 * as it is there.
 */
const ScenarioArg = open({
  id: z.string().min(1),
  asOf: z.string().min(1),
  family: z.enum(["financing", "insurance", "deposit", "annuity", "equity_share"]),
  vertical: z.string().min(1).optional(),
  geo: open({ state: z.string().length(2) }),
}).describe("An anonymous scenario, as the protocol defines it (json-schema/core/scenario.schema.json): family, vertical, purpose, geo.state, amountCents, termMonths, creditScore, occupancy, collateral... No names or contact details.");

export type ConnectorTool = {
  name: string; title: string; description: string;
  /** Checks a call's arguments; what it returns is what the tool sends on. */
  args: z.ZodType<Record<string, unknown>>;
  result: z.ZodType;
  annotations: { readOnlyHint: true; openWorldHint: false };
};
const ro = { readOnlyHint: true, openWorldHint: false } as const;
const FIND = "Lenders and other providers that accept a kind of request (anonymous quote requests, applications, prequalification, preapproval) for a vertical in a state, optionally for an amount, a credit score, a purpose, or with a feature (letters, native signatures, shared documents, participants). From their own published profiles.";

export const CONNECTOR_TOOLS: ConnectorTool[] = [
  { name: "find_lenders", title: "Find lenders", description: FIND, args: FindProvidersArgs, result: FindProvidersResult, annotations: ro },
  { name: "find_providers", title: "Find providers", description: `The protocol's find_providers operation (find_lenders is the same tool). ${FIND}`, args: FindProvidersArgs, result: FindProvidersResult, annotations: ro },
  { name: "discover_products", title: "Discover products",
    description: "Screens an anonymous scenario against every loan, deposit account or insurance policy providers have published, eligible first, each with the reasons (what fits, what doesn't, what's needed to decide). By default it searches the scenario's family: financing products for loans, deposit products for savings, insurance products for insurance and annuities (give the line, e.g. homeowners or auto, as the vertical). Investment products aren't searched. Not approval, a quote, a premium, or a rate.",
    args: z.object({ scenario: ScenarioArg, kinds: z.array(z.enum(DISCOVERABLE_PRODUCTS)).min(1).optional(), limit: z.number().int().min(1).max(100).optional() }),
    result: open({ results: z.array(open({ productId: z.string(), institutionId: z.string(), kind: z.string(), decision: z.enum(["eligible", "needs_info", "ineligible"]), messages: z.array(z.unknown()) })), searched: z.number().int() }),
    annotations: ro },
  { name: "verify_letter", title: "Verify a prequalification letter",
    description: "Checks a prequalification or preapproval letter: signed by a key the lender's registered domain lists (or its managed host, if allowed), unaltered, and unexpired. For listing agents and sellers. Figures are echoed only for a valid letter.",
    args: z.object({ letter: open({}).describe("The letter record (schema prequal-letter), as the buyer shared it.") }),
    result: open({ valid: z.boolean(), issues: z.array(z.string()) }),
    annotations: ro },
  { name: "get_lender", title: "Get a lender",
    description: "A registered lender's registration (its proven domain, keys, managed host) and its published provider profile (what it accepts, how it responds, its commitments and features). Either is null when the registry holds none; a lender with neither is an error.",
    args: z.object({ institutionId: RecordId.describe("e.g. acme:inst_acme") }),
    result: open({ registration: open({ publisherId: z.string(), domain: z.string() }).nullable(), profile: open({ revision: z.number().int(), published: open({}) }).nullable() }),
    annotations: ro },
  { name: "find_person", title: "Find a loan officer or agent",
    description: "The signed profiles of the person an NMLS id or NPN names, from each employer that publishes one, with whether each is current and the licences the employer published for them. Give the scheme with the number: nmls:0000001 or npn:0000001.",
    args: z.object({ identifier: z.string().regex(/^(nmls|npn):\d{1,12}$/).describe("nmls:<digits> or npn:<digits>") }),
    result: open({ identifier: z.string(), people: z.array(open({ profile: open({}), current: z.boolean() })) }),
    annotations: ro },
  { name: "get_record", title: "Get a record",
    description: "A published record by id (a product, profile, institution, or license), the latest revision or a given one, with the lender's signature, so it can be checked against the lender's keys.",
    args: z.object({ id: z.string().min(1), revision: z.number().int().min(1).optional() }),
    result: open({ revision: z.number().int(), receivedAt: z.string(), published: open({}) }),
    annotations: ro },
];

/** A tool's argument schema as JSON Schema 2020-12 (an object at the root, as MCP requires). */
export const toolInputSchema = (t: ConnectorTool) => z.toJSONSchema(t.args, { io: "input", unrepresentable: "any" }) as { type: "object"; [k: string]: unknown };
/** A tool's structured result as JSON Schema 2020-12: what MCP calls its outputSchema. */
export const toolOutputSchema = (t: ConnectorTool) => z.toJSONSchema(t.result, { io: "output", unrepresentable: "any" }) as { type: "object"; [k: string]: unknown };
