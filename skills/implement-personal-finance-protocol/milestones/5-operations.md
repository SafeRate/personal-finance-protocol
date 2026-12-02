# Milestone 5: Operations

**Builds:** the operations the design's capabilities need, one capability at a time. Each operation has one request
and one response schema, bound to REST and to an MCP tool of the same name ([section 2](https://personalfinanceprotocol.org/spec/#2-operations)).

**Read first,** for each capability, the sections its page names under
[capabilities, 2026-11-18](https://personalfinanceprotocol.org/spec/2026-11-18/). The ones most providers build:

| Capability | Read | Operations a provider serves or calls |
| --- | --- | --- |
| `responses` | [9](https://personalfinanceprotocol.org/spec/#9-quote-requests-and-responses), [Honoring a response](https://personalfinanceprotocol.org/spec/#honoring-a-response), [13](https://personalfinanceprotocol.org/spec/#13-email-responses) | `list_open_requests`, `submit_quote_response`, `list_deliveries` |
| `applications`, `quotes` | [Choosing a provider](https://personalfinanceprotocol.org/spec/#choosing-a-provider), [Requests and conditions](https://personalfinanceprotocol.org/spec/#requests-and-conditions), [Loan Estimates](https://personalfinanceprotocol.org/spec/#loan-estimates), [Account openings](https://personalfinanceprotocol.org/spec/#account-openings) | `get_application`, `list_quotes`, `open_conditions`, `review_request`, `post_message` |
| `locks` | [6](https://personalfinanceprotocol.org/spec/#6-mandates), [8](https://personalfinanceprotocol.org/spec/#8-finance-specific-rules), [Underwriting](https://personalfinanceprotocol.org/spec/#underwriting) | `request_lock`, `record_lock`, `change_lock` |
| consent and deletion | [11](https://personalfinanceprotocol.org/spec/#11-provider-profiles) (notify, then fetch), [17](https://personalfinanceprotocol.org/spec/#17-withdrawing-consent-and-deletion) | the `consent.revoked` event, `confirm_deletion` |

## Steps

1. **Quote responses.** Respond with the statuses section 9 defines; each carries what its row says it must. Before
   an application, quotes are `indicative`, carry the not-binding disclosure, and can never be locked. Declare any
   assumption where you priced something different from the request. A quote for a lender of record or carrier other
   than the company names it in `onBehalfOf`, backed by an active relationship.
2. **Applications: notify, then fetch.** On `application.delivered`, fetch the application through the API while the
   consent lasts. It never arrives in a webhook, email or text. Use only the fields the consent names.
3. **Mandates.** Verify every mandate's signature, type, household, person, expiry and scope before acting on it
   ([section 6](https://personalfinanceprotocol.org/spec/#6-mandates)). A lock acceptance binds to the exact quote. A required disclosure is
   acknowledged against its content hash.
4. **People, not agents,** for what section 7 reserves to them: identity verification, an SSN, a hard credit pull,
   signing and acknowledging required disclosures. Answer `needs_human` with a `continueUrl`.
5. **Withdrawal and deletion.** On `consent.revoked`, stop fetching at once, delete by the date the application gives,
   and confirm with `confirm_deletion`, listing anything kept and its legal basis.
6. **Messages and errors** use the stable codes in [FIELDS.md, message codes](https://personalfinanceprotocol.org/fields/#message-codes).

## Check

- `bun run check --file` each response and record the company produces, with `--role <role>`.
- The reference simulator (`ReferenceProvider` and `ReferenceRouter`, entry `personal-finance-protocol/reference`) runs
  every operation in memory; `test/flow.test.ts` and `test/routing.test.ts` in the repository show the full mortgage
  flow and routing. Drive the company's staging endpoints through the same flow with fictional data.
- Live: `bun run check <staging-domain>`, including MCP if the design lists an MCP binding.

## Checklist sections

6, 7, 8, 9 and its subsections in scope, 11, 12, 13, 13b, 17, 18.
