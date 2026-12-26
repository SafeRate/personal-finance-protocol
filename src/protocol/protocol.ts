/**
 * Personal Finance Protocol: the operations, discovery manifest, envelopes, and headers that carry the
 * schema between personal agents and financial providers. Follows the conventions of the agentic commerce
 * protocols: well-known discovery of independently versioned capabilities, transport-agnostic operations
 * (REST and MCP), mandatory agent, signature, idempotency, and request-id headers, business outcomes as
 * 200 + messages[], and signed mandates for anything that commits the person.
 */
import { z } from "zod";
import { OPERATION_ACCESS } from "./security";

// PROTOCOL_NAME, CAPABILITY_VERSION, CAPABILITIES and Manifest live in manifestSchema.ts (0.95.0).
import { PROTOCOL_NAME, CAPABILITY_VERSION, CAPABILITIES, CAPABILITY_NEEDS, Manifest, SPEC_BASE, capabilitySpecUrl, type Capability, type ManifestInput } from "./manifestSchema";
export * from "./protocolSchema";
export { PROTOCOL_NAME, CAPABILITY_VERSION, CAPABILITIES, CAPABILITY_NEEDS, Manifest, SPEC_BASE, capabilitySpecUrl, type Capability, type ManifestInput };
export { kidForPublicKey } from "./thumbprint";

// The operations moved to operationsSchema.ts (0.104.0), which imports nothing from node:, for personal-finance-protocol/schemas.
import { OPERATIONS, type OperationName } from "./operationsSchema";
export * from "./operationsSchema";

/** MCP tool definitions derived from the operations: same names, same request schemas. */
export function mcpTools() {
  return Object.entries(OPERATIONS).map(([name, op]) => {
    const schema = z.toJSONSchema(op.request, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown>; required?: string[] };
    // what REST carries in headers, MCP carries as arguments: an idempotency key on every state-changing tool
    if (op.mutating) schema.properties = { ...(schema.properties ?? {}), idempotencyKey: { type: "string", minLength: 8, description: "Replays with the same key and arguments return the original result." } },
      schema.required = [...(schema.required ?? []), "idempotencyKey"];
    // the call's own id, echoed in the result, unless the operation already has a requestId (a quote request's id): that one stays
    if (!schema.properties?.requestId) schema.properties = { ...(schema.properties ?? {}), requestId: { type: "string", description: "Echoed in the result." } };
    // 0.103.0: MCP tool annotations, and the person's own acts marked so a client asks them first
    const access = OPERATION_ACCESS[name as OperationName] as { humanOnly?: true };
    return { name, description: `${CAPABILITIES[op.capability as Capability]}${op.mutating ? " Changes state: send an idempotency key." : ""}${access.humanOnly ? " The person's own act: ask them before calling, and send what they signed for it." : ""}`, inputSchema: schema,
      annotations: { readOnlyHint: !op.mutating, destructiveHint: name === "revoke_consent", idempotentHint: true, openWorldHint: true },
      ...(access.humanOnly ? { _meta: { "org.personalfinanceprotocol/humanOnly": true } } : {}) };
  });
}
