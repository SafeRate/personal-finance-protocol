# Personal Finance Protocol

**Status: experimental, capability version `2026-11-18`, schema `0.9.0`.** Home: [personalfinanceprotocol.org](https://personalfinanceprotocol.org).

The Personal Finance Protocol lets a personal AI agent shop for financial products on a person's behalf: find products a scenario qualifies for, understand why, get estimates, apply under consent, receive provider quotes, and accept a rate lock, with every commitment backed by the person's signed authorization.

It follows the conventions of the agentic commerce protocols rather than inventing new ones:

| Layer | This protocol uses | Same idea as |
| --- | --- | --- |
| Sign-in and agent identity | Personal Agent Protocol (Poppy) | Poppy; this protocol is its financial companion |
| Discovery | `/.well-known/personal-finance.json` with independently versioned capabilities | UCP `/.well-known/ucp` |
| Transport | REST and MCP bindings of the same operations | UCP, ACP |
| Request integrity | Mandatory agent id, RFC 9421 signature, idempotency key, request id | UCP request headers |
| Outcomes | HTTP 200 with `messages[]`; HTTP errors only for protocol problems | UCP convention |
| Authorization | Signed mandates: intent (person not present) and specific (person present) | AP2 intent and cart mandates |
| Payloads | This schema | — |

What finance adds: required disclosures that must reach the person intact, consent scoped to one provider and specific fields, explanations for every eligibility decision, and a hard line between a publisher's estimate and a provider's quote.

## 1. Discovery

A provider or publisher serves a manifest at `/.well-known/personal-finance.json` (schema: `protocol-manifest`). It lists:

- **capabilities**, each with a date version and a spec URL;
- **bindings** (`rest`, `mcp`, `a2a`) and their endpoints;
- **auth**: the Poppy document for signing a person in, and OAuth scopes;
- **mandates**: accepted formats and how person keys are discovered;
- **requestSigning**: RFC 9421 algorithms;
- **policies**: links to the publisher's listing policy, rating methodology, and disclosures.

Example: `examples/well-known/personal-finance.json`.

| Capability | Purpose |
| --- | --- |
| `org.personalfinanceprotocol.products` | Search and screen products for a scenario, with explanations |
| `org.personalfinanceprotocol.estimates` | Publisher estimates. Never commitments |
| `org.personalfinanceprotocol.applications` | Create, consent, submit, and track applications to one provider |
| `org.personalfinanceprotocol.quotes` | Retrieve provider quotes for an application |
| `org.personalfinanceprotocol.locks` | Accept a quote's rate lock under a signed mandate |
| `org.personalfinanceprotocol.watches` | Alerts when products, quotes, or rates change (operations to follow) |
| `org.personalfinanceprotocol.requests` | Send anonymous quote requests and collect responses |
| `org.personalfinanceprotocol.responses` | For providers: acknowledge, quote, ask for information, decline, or refer |
| `org.personalfinanceprotocol.providers` | Publish a provider's public profile |

## 2. Operations

Each operation has one request and response schema, bound to REST and to an MCP tool of the same name.

| Operation | REST | Changes state | Requires |
| --- | --- | --- | --- |
| `search_products` | `POST /products/search` | no | — |
| `estimate` | `POST /estimates` | no | — |
| `create_application` | `POST /applications` | yes | idempotency key |
| `submit_application` | `POST /applications/{id}/submit` | yes | data-sharing consent mandate |
| `get_application` | `GET /applications/{id}` | no | — |
| `list_quotes` | `GET /applications/{id}/quotes` | no | — |
| `request_lock` | `POST /quotes/{id}/lock` | yes | lock acceptance or intent mandate; disclosure acknowledgment when the quote has required disclosures |
| `create_quote_request` | `POST /quote-requests` | yes | idempotency key |
| `list_quote_responses` | `GET /quote-requests/{id}/responses` | no | — |
| `submit_quote_response` | `POST /quote-requests/{id}/responses` | yes | the provider was sent the request |
| `confirm_quote_response` | `POST /quote-requests/{id}/responses/{responseId}/confirm` | yes | a draft parsed from email or a document |
| `put_provider_profile` | `PUT /providers/{id}/profile` | yes | the provider, or a registry hosting for it |

## 3. Headers

| Header | Rule |
| --- | --- |
| `Agent-Id` | Required. The calling agent; for personal agents, its Poppy agent id. |
| `Signature-Input`, `Signature` | Required. RFC 9421 HTTP Message Signatures over the method, path, and body digest. |
| `Idempotency-Key` | Required on every state-changing operation. A replay with the same key and body returns the original result; the same key with a different body is `409 protocol.idempotency_conflict`. Keys are scoped per agent. |
| `Request-Id` | Required. Echoed in every response. |
| `Protocol-Version` | Required. The capability version the caller expects; unsupported versions are `400 protocol.unsupported_version`. |

## 4. Responses

**Business outcomes** are HTTP 200 with an envelope:

```json
{ "protocol": { "name": "personal-finance", "capability": "org.personalfinanceprotocol.locks", "version": "2026-11-18" },
  "requestId": "req-42", "status": "ok | needs_human | rejected",
  "data": { },
  "messages": [{ "type": "error", "code": "eligibility.ltv_above_max", "severity": "blocking",
                 "content": "LTV 96.2% is above the 95% maximum.", "field": "ltv", "path": "derived(loanAmountCents, ltvValueBasisCents)" }],
  "requiresHuman": { "reason": "identity_verification", "continueUrl": "https://…", "expiresAt": "…" } }
```

**Protocol problems** (missing header, bad signature, unknown operation, invalid request, idempotency conflict) use HTTP 4xx with a `protocol-error` body.

Message codes are stable and listed in [FIELDS.md](FIELDS.md#message-codes). Agents should branch on `code`, show `content` to people, and use `field` and `path` to explain.

## 5. Screening and explanations

`search_products` and `estimate` screen each product against the scenario (and, when the person chooses, their household) using the [field dictionary](FIELDS.md). Every result includes:

- `decision`: `eligible`, `ineligible`, or `needs_info`. A missing value never passes or fails silently.
- `messages`: why, with the values used ("Minimum appraised value $100,000: appraisedValueCents = $95,000").
- `fieldsUsed`: each value and where it came from, a schema path, a derivation, or a caller input. For example, the appraised value came from the household's most recent full appraisal.

Rules and screeners name fields from the dictionary, never raw paths. The dictionary defines each field's type, MISMO term, and resolution. For example, `ltvValueBasisCents` is the lesser of purchase price and appraised value for a purchase, the appraised value for a refinance, and a flagged estimate before any appraisal.

## 6. Mandates

A mandate is a signed record of what a person authorized (schemas: `mandate`, `signed-mandate`). Wire format: compact JWS, ES256 (P-256), `typ: pf-mandate+jwt`, with the person's key id. This is a subset of SD-JWT VC, so selective disclosure can be added without changing claims.

| Type | Person present | Binds to | Used by |
| --- | --- | --- | --- |
| `intent` | No | Allowed operations, limits written as field conditions (e.g. `quoteNoteRate ≤ 6.0`), provider scope, expiry, the agent's restatement of the request | Delegated actions, e.g. "lock if 6% or lower" |
| `data_sharing_consent` | Yes if `ssn` is true or raw transactions are shared | One provider, one application, named fields; raw transactions only with a `transactions` scope (months, accounts) | `submit_application` |
| `disclosure_acknowledgment` | Yes | A quote and the content hash of each required disclosure | `request_lock` |
| `lock_acceptance` | Yes | A quote id and the hash of the exact quote | `request_lock` |

Every mandate is checked for signature, type, household, expiry, and scope. A lock acceptance for a different version of the quote is rejected (`mandate.scope_mismatch`). An intent mandate permits only the operations it lists, only with providers it names (the quoting provider or the lender of record), and only when every limit holds; otherwise `mandate.constraint_violation`.

## 7. Human handoff

Some steps belong to the person, not the agent: identity verification, e-signature, entering an SSN, and acknowledging required disclosures. The response is `status: needs_human` with `requiresHuman.reason` and a `continueUrl`. The agent sends the person there and retries the operation (with a new idempotency key) once the step is done.

## 8. Finance-specific rules

- **Estimates are not quotes.** A publisher's estimate has `kind: estimate`, carries the `estimate_not_quote` disclosure, and can never hold a lock. Only a provider's quote, issued after an application, can be locked.
- **Required disclosures reach the person intact.** Disclosures marked `mustPresent` (Loan Estimate, APR, deposit disclosures, not-FDIC-insured notices) must be shown as published; the acknowledgment mandate binds to their content hash. Agents must not summarize them away.
- **Consent is per provider and per field,** and sharing an SSN needs the person present. Transactions are shared as derived facts (average deposits, direct deposit, NSF count) unless the consent names the `transactions` field with a scope of months and accounts.
- **Decisions belong to providers.** Denials carry reasons and an adverse action notice for the person.
- **Neutrality is inspectable.** Each result says how it was decided; a publisher's listing policy and rating methodology are published separately from the schema.

## 9. Quote requests and responses

A **quote request** is anonymous: providers receive the scenario, never who the shopper is. Routing is `chosen` (providers the shopper picked), `matched` (the best matches, up to `maxProviders`), or `exclusive` (one provider). The shopper reveals contact details to a specific provider only by consent, after seeing responses (`contact.released`).

A **quote response** is the same object whatever the channel: API, portal, email, or a pricing engine.

| Status | Means | Must carry |
| --- | --- | --- |
| `acknowledged` | Received, working on it | — |
| `quoted` | One or more quotes (options such as rate versus points) | quotes of kind `indicative` (before an application) or `provider_quote` (after) |
| `needs_info` | Can't price without more | the fields needed, by field-dictionary id |
| `declined` | Won't quote | reason codes (`credit_below_minimum`, `not_licensed_in_state`, …) |
| `referred` | Try another product or provider | where to |
| `draft` | Parsed from email or a document, not yet confirmed | hidden from the shopper |

- **Indicative quotes** are a provider's real but non-binding pricing for a scenario. They must carry the `indicative_not_binding` disclosure and can never hold a lock; locking requires an application and a provider quote.
- **Assumptions:** where a provider priced something different from the request (a 760 score instead of 742), it declares the difference, and the shopper sees it. Engine-priced responses state the scenario hash they priced; a mismatch without declared assumptions is refused.
- **Entry** says how far to trust a response: `priced` (engine output), `manual` (typed by a person), or `extracted` (parsed from email or a document, which must be confirmed by the provider before it's shown).

## 10. Acting for someone else

A response names up to three parties:

| Party | Field | Examples |
| --- | --- | --- |
| Respondent | `respondedBy`: a person (`personId`, NMLS or NPN) or a system (`systemId`) | Jane Doe, NMLS 1000001; the broker's pricing engine |
| Provider | `providerId` | Example Mortgage Brokers; Example Insurance Agency |
| Principal | `onBehalfOf` | The wholesale lender of record; the carrier or franchise brand |

Each link is backed by a **relationship** record (`wholesale_approval`, `correspondent`, `carrier_appointment`, `franchise`, `employment`) scoped by vertical, product, and state, with a source: attested by the principal, NMLS sponsorship, a state appointment, or an agreement on file.

- A quote whose lender of record or carrier isn't the provider must name it in `onBehalfOf`, and an active relationship from that principal to the provider must cover the request.
- A person must be employed or sponsored by the provider *and* hold an active license in the state (loan originator or insurance producer).
- A system response is attributed to the company. Whether an automated response may stand in for a licensed individual at the application stage is a question for counsel; implementations can require a named person there.
- **Network routing:** a principal's profile can deliver to its network (`network.deliverTo: "network" | "both"`), so a request to a franchise brand reaches its licensed local franchisees, and a wholesale lender can let its approved brokers receive requests for its products. If no agent can serve the request, nobody is sent it.

## 11. Provider profiles

A provider's **public** settings: what it accepts (request types, verticals, purposes, states, loan sizes, minimum score), delivery (a signed webhook, and a fallback email or SMS that carries a link, never request data), response channels, commitments (acknowledge within N minutes, respond within N hours, business hours), capacity, languages, and network routing. Profiles are versioned. A provider's own manifest at `/.well-known/personal-finance.json` takes precedence over a copy a registry hosts for it.

## 12. Events and webhooks

Events (`quote_request.created`, `response.quoted`, `response.overdue`, `contact.released`, …) are delivered at least once and signed using the Standard Webhooks conventions: `webhook-id`, `webhook-timestamp`, and `webhook-signature` (`v1,` plus a base64 HMAC-SHA256 of `id.timestamp.body`). Receivers verify the signature, reject stale timestamps, and deduplicate by `webhook-id`.

A 2xx response is the provider's acknowledgment of receipt; the answer comes back as a quote response. Providers reached by fallback acknowledge by acting. Request events carry the anonymous scenario only.

## 13. Email responses

A request email carries a signed reply address bound to one request, one provider, and an expiry. A reply, or an attached Loan Estimate, becomes a **draft** quote response with `entry: "extracted"`. It is shown to the shopper only after the provider confirms it, so a parsing mistake never becomes a quote.

## 14. Routing

The reference router (`src/protocol/router.ts`):

1. matches each provider's public profile and products
2. requires an active license or exemption in the property's state, following network relationships where a principal delivers to its agents
3. applies capacity and the routing mode; matched requests prefer the most prompt providers
4. delivers by signed webhook with retries, then falls back to email or SMS
5. tracks the provider's own acknowledgment and response commitments, emitting `response.overdue` on a miss
6. accepts responses from any channel, checking relationships, employment, and licenses
7. measures promptness from the same events

A publisher's ranking, pricing, and exclusivity rules sit on top, privately.

## 15. What belongs where

| Layer | Test | Lender examples |
| --- | --- | --- |
| **Protocol** (public, interoperable) | Does another party need it to work with this provider, or is it a promise to shoppers? | What it accepts; delivery endpoint; response channels; commitments; relationships |
| **Publisher policy** (private) | Is it one publisher's business rule? | Ranking, exclusivity, lead and transfer pricing, how many providers get a request |
| **App layer** (private) | Is it how one organization runs its own inbox? | Which loan officer is notified, SMS or email, quiet hours, digests, auto-respond rules, templates, who confirms email drafts |

App-layer settings should still use the protocol's vocabulary, protocol event types and field-dictionary conditions, so they can move into the protocol or another system without translation. See the non-normative example in `examples/app-layer/lender-settings.json`.

## 16. Security and privacy

- Scenarios are anonymous and strict: identity fields are rejected.
- Household data is shared only under consent, only the fields named, only with the provider named.
- `x-sensitivity` in the JSON Schema marks personal and sensitive fields so agents can keep them out of logs and model context.
- Mandates are signed with keys held by the person (device or wallet), not by the agent.

## 17. Conformance

`test/flow.test.ts` runs the full mortgage flow against the reference provider (`src/protocol/reference.ts`). `test/routing.test.ts` routes requests to fake lenders and agencies through the reference router: signed delivery, retries and fallback, deadlines, responses from API, portal, and email, relationships, and franchise networks.

## Open items

- **SD-JWT VC** selective disclosure for mandates. The current format is the plain-JWS subset.
- **RFC 9421 verification** is a pluggable hook in the reference provider, not a built-in verifier.
- **Watch, order, deposit, and insurance application operations.**
- **Business hours** in deadline calculations (the reference router counts elapsed time).
- **A2A binding** details.
- **Registration with UCP's capability registry,** if its maintainers accept a financial-services namespace. Until then, the manifest mirrors UCP's shape at its own well-known path.
