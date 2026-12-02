# Milestone 4: Request signing and access

**Builds:** the credentialed side of the company's REST and MCP endpoints: required headers, RFC 9421 signature
verification, idempotency, roles, scopes and ownership. Skip it if the design has no credentialed operation.

**Read first:** [section 2, Operations](https://personalfinanceprotocol.org/spec/#2-operations) (the table of operations and what each requires);
[section 3, Headers](https://personalfinanceprotocol.org/spec/#3-headers), including "Bindings: REST and MCP";
[section 4, Responses](https://personalfinanceprotocol.org/spec/#4-responses); [section 16, Roles and access](https://personalfinanceprotocol.org/spec/#16-roles-and-access).
Schemas: `protocol-error`, `protocol-manifest` (`requestSigning`, `auth`).

## Steps

1. **Headers.** Require `Agent-Id`, `Request-Id`, `Protocol-Version` and, on every state-changing operation,
   `Idempotency-Key`; echo `Request-Id`. Answer a missing or unsupported one with the protocol error section 3 and
   section 4 name.
2. **Signatures.** Verify the RFC 9421 signature on every credentialed REST call: the covered components, the
   `Content-Digest` of the body, the key's algorithm, and freshness. Refuse a call whose signature you can't verify.
   Over MCP, a user-delegated OAuth bearer stands in for the signature; everything else still holds.
3. **Idempotency.** A replay with the same key and body returns the original result; the same key with a different
   body is a conflict. Keys are scoped per agent.
4. **Access.** Check role and scope per operation (`OPERATION_ACCESS` in `src/protocol/security.ts` lists them), and
   ownership: a provider acts only on applications sent to it. Missing credentials and the wrong role, scope or owner
   get different errors.
5. **Outcomes.** Business outcomes are HTTP 200 with `messages[]`; HTTP errors are for protocol problems only.

## Check

- Live: "Unsigned calls refused" passes: an unsigned call to a credentialed operation is refused for the signature,
  not for the empty body.
- Write tests that send a correctly signed call, a stale one, one with a changed body, and a replay. `signRequest` and
  `verifyRequest` in `src/protocol/security.ts` are reference code for both sides.

## Checklist sections

2, 3, 4, 16.
