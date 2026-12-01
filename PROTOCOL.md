# Personal Finance Protocol

**Status: draft, capability version `2026-11-18`, schema `0.52.0`.** Home: [personalfinanceprotocol.org](https://personalfinanceprotocol.org).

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
| Payloads | This schema | |

What finance adds: required disclosures that must reach the person intact, consent scoped to one provider and specific fields, explanations for every eligibility decision, and a hard line between a publisher's estimate and a provider's quote.

## 1. Discovery

A provider or publisher serves a manifest at `/.well-known/personal-finance.json` (schema: `protocol-manifest`). It lists:

- **capabilities**, each with a date version and a spec URL;
- **bindings** (`rest`, `mcp`, `a2a`), their endpoints, and whether each takes sign-in (`auth`: `none`, open operations only; `optional`, open operations for anyone and credentialed ones for a signed-in caller; or `required`);
- **auth**: the Poppy document for signing a person in, the OAuth 2.1 `issuer` whose tokens the publisher accepts (any compliant authorization server, with its metadata at `/.well-known/oauth-authorization-server`), and OAuth scopes;
- **mandates**: accepted formats and how person keys are discovered;
- **requestSigning**: RFC 9421 algorithms;
- **policies**: links to the publisher's listing policy, rating methodology, and disclosures;
- **recordKeys**: the keys a provider signs published records with, and **registries**: where it publishes them;
- **host**: a managed host that serves the manifest and may sign the listed kinds of record for the provider (section 11b);
- **profile**: for a provider, where its signed provider profile is hosted on its own domain; **deliveryKeys**: for a router or publisher, the keys it signs webhook deliveries with;
- **registry**: for a registry, what it hosts and the terms its records are under (section 11a).

Only `protocol`, `schemaVersion`, `publisher`, `capabilities`, and `bindings` are always required. `auth` is required once a listed capability has an operation that needs credentials; `mandates` once one takes a mandate; `requestSigning` once one needs credentials and a REST binding is listed. A publisher listing only products and estimates (open operations) needs none of the three.

Example: `examples/well-known/personal-finance.json`.

### Speaking UCP too

A publisher can speak the Universal Commerce Protocol (UCP) and PFP from one place: UCP for commerce, PFP for personal finance. In its UCP business profile at `/.well-known/ucp` it declares PFP as the service `org.personalfinanceprotocol.finance`, with a transport for each of its PFP bindings (REST with an OpenAPI schema, MCP with an OpenRPC schema), each PFP capability it supports as `org.personalfinanceprotocol.finance.<capability>` at its PFP capability version, empty `payment_handlers` (PFP moves no payments), and its record and delivery keys in `keys` with RFC 7638 thumbprint ids. Its PFP manifest names the profile (`ucp`). UCP needs no registration for a vendor namespace, but binds a capability's schema to the host its name reverses to, so PFP's capability schemas are served from `https://personalfinanceprotocol.org/ucp/<UCP version>/`, without redirects. **Sign-in under UCP.** UCP lists one entry per transport and has no way to mark an endpoint as needing sign-in; it gates operations by scope instead, through its identity-linking capability, and leaves ungated operations open. So the profile lists one endpoint per transport, preferring one where sign-in is `optional` (it serves everyone, and signed-in callers too), then an open one, then one that requires sign-in. The cleanest design for a publisher is a single endpoint per transport with sign-in optional: open operations for anyone, credentialed ones once the caller signs in, with a 401 (`identity_required`) on a credentialed call without a token and a 403 (`insufficient_scope`) on one without the scope. When a binding takes sign-in, the profile declares `dev.ucp.common.identity_linking` with one scope per PFP OAuth scope each listed capability's credentialed operations need (e.g. `org.personalfinanceprotocol.finance.applications:apply`); open operations get none. Platforms then sign in through the publisher's own authorization server, found by RFC 9728 protected-resource metadata and RFC 8414 metadata at its domain, with the authorization code flow and PKCE (S256), and present the token as a bearer; the publisher serves that metadata, and the profile names no providers (UCP identity linking, https://ucp.dev/2026-08-25/specification/common/identity-linking/, read 2026-11-29).

`ucpProfile` in `src/protocol/ucp.ts` builds the profile from a PFP manifest and `ucpProfileIssues` checks it, written against UCP 2026-08-25 (https://ucp.dev/2026-08-25/specification/overview/, read 2026-11-29). PFP's own manifest stays the authority for PFP.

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
| `org.personalfinanceprotocol.registry` | Publish signed records to a registry, and read them with their full history |

## 2. Operations

Each operation has one request and response schema, bound to REST and to an MCP tool of the same name. A `{placeholder}` in a REST path names the request field it carries, dotted when the id is inside a record (`{closing.id}`); a request whose field differs from its path is refused (`400 protocol.invalid_request`).

| Operation | REST | Changes state | Requires |
| --- | --- | --- | --- |
| `search_products` | `POST /products/search` | no | — (open) |
| `estimate` | `POST /estimates` | no | — (open) |
| `create_application` | `POST /applications` | yes | idempotency key |
| `submit_application` | `POST /applications/{applicationId}/submit` | yes | data-sharing consent mandate |
| `get_application` | `GET /applications/{applicationId}` | no | — |
| `list_quotes` | `GET /applications/{applicationId}/quotes` | no | — |
| `request_lock` | `POST /quotes/{quoteId}/lock` | yes | lock acceptance or intent mandate; disclosure acknowledgment when the quote has required disclosures |
| `create_quote_request` | `POST /quote-requests` | yes | idempotency key |
| `list_quote_responses` | `GET /quote-requests/{requestId}/responses` | no | — |
| `submit_quote_response` | `POST /quote-requests/{response.requestId}/responses` | yes | the provider was sent the request |
| `confirm_quote_response` | `POST /quote-requests/{requestId}/responses/{responseId}/confirm` | yes | a draft parsed from email or a document |
| `release_contact` | `POST /quote-requests/{requestId}/contact` | yes | data-sharing consent naming the provider and request, including contact |
| `get_released_contact` | `GET /quote-requests/{requestId}/contact` | no | — (the provider chosen, while the consent stands) |
| `assign_quote_request` | `PUT /quote-requests/{requestId}/assignment` | yes | the provider the request was sent to |
| `update_quote_request` | `PATCH /quote-requests/{requestId}` | yes | the shopper or publisher that sent it (extend or withdraw) |
| `list_deliveries` | `GET /deliveries` | no | the provider (events its routes queue for pulling) |
| `list_open_requests` | `GET /quote-requests/open` | no | the provider (requests still open to it) |
| `open_conditions` | `POST /applications/{applicationId}/conditions` | yes | the provider |
| `fulfil_request` | `POST /applications/{applicationId}/conditions/{key}/fulfil` | yes | data-sharing consent for documents or values; attestation for explanations |
| `review_request` | `POST /applications/{applicationId}/conditions/{key}/review` | yes | the provider |
| `post_message` | `POST /applications/{applicationId}/conditions/{key}/messages` | yes | — |
| `indicate_intent_to_proceed` | `POST /quotes/{quoteId}/intent-to-proceed` | yes | intent-to-proceed mandate bound to the Loan Estimate's hash |
| `revoke_consent` | `POST /applications/{applicationId}/consent/revoke` | yes | revocation mandate naming the consent (section 17) |
| `confirm_deletion` | `POST /applications/{applicationId}/consent/deletion` | yes | the provider, under `finance:privacy`; anything kept with its legal basis |
| `put_provider_profile` | `PUT /providers/{profile.institutionId}/profile` | yes | the provider, or a registry hosting for it |
| `find_providers` | `GET /registry/providers` | no | — (open) |
| `discover_products` | `POST /registry/products/search` | no | — (open); an anonymous scenario |
| `publish_record` | `POST /records` | yes | the record signed with a key the publisher's registered domain lists (section 11a) |
| `get_record` | `GET /records/{recordId}` | no | — (open) |
| `list_records` | `GET /records` | no | — (open) |
| `record_history` | `GET /records/{recordId}/history` | no | — (open) |
| `set_notifications` | `PUT /quote-requests/{notifications.requestId}/notifications` | yes | each text channel's consent time |
| `confirm_forwarded_quote` | `POST /quote-requests/{requestId}/forwarded/{forwardedId}/confirm` | yes | a borrower on the request |
| `request_prequalification` | `POST /prequalifications` | yes | each borrower's data-sharing consent; credit authorization for a pull |
| `issue_prequalification` | `PUT /prequalifications/{prequalification.id}` | yes | the provider asked |
| `request_letter` | `POST /prequalifications/{prequalificationId}/letters` | yes | an active prequalification covering the amounts |
| `issue_letter` | `PUT /letters/{letter.id}` | yes | signed with the provider's key (or its host's, if allowed) |
| `request_competing_offer` | `POST /applications/{request.applicationId}/competing-offers` | yes | each applicant's data-sharing consent naming the lender, the application and the Loan Estimate; the person present |
| `respond_competing_offer` | `POST /competing-offers/{response.requestId}/response` | yes | — |
| `get_competing_offer` | `GET /competing-offers/{competingOfferId}` | no | — |
| `verify_letter` | `POST /letters/verify` | no | — (open) |
| `request_signatures` | `POST /signature-requests` | yes | the application was shared with the provider |
| `give_esign_consent` | `POST /esign-consents` | yes | E-SIGN consent mandate, person present |
| `sign_document` | `POST /signature-requests/{signatureRequestId}/signatures` | yes | document-signature mandate over the pre-signing hash, naming the request in the path; E-SIGN consent |
| `decline_signature` | `POST /signature-requests/{signatureRequestId}/decline` | yes | a signer, with a reason; withdrawing E-SIGN consent with it takes the person's signed `revocation` (`withdrawal`) |
| `void_signature_request` | `POST /signature-requests/{signatureRequestId}/void` | yes | the provider that sent it |
| `submit_signature_evidence` | `POST /signature-requests/{evidence.signatureRequestId}/evidence` | yes | evidence signed by the signing service |
| `share_documents` | `POST /documents/shares` | yes | data-sharing consents naming the documents, from each person whose data they hold |
| `fetch_document` | `GET /documents/{documentId}` | no | an active grant; logged |
| `list_document_access` | `GET /documents/access` | no | the household |
| `put_transaction` | `PUT /transactions/{transaction.id}` | yes | the household |
| `add_milestone` | `POST /transactions/{transactionId}/milestones` | yes | the household, a provider on the transaction, or a participant granted `milestones` |
| `grant_participant` | `POST /transactions/{transactionId}/participants` | yes | participant-access mandates from buyers (and from each person for documents) |
| `get_transaction` | `GET /transactions/{transactionId}` | no | the household, or a granted participant (its scopes only) |
| `register_key_binding` | `POST /person-key-bindings` | yes | signed by the enroller's published key; alerts the person |
| `create_watch` | `POST /watches` | yes | text channels' consent times; an anonymous scenario; `finance:apply` |
| `update_watch` | `PATCH /watches/{watchId}` | yes | the shopper or publisher that created the watch; `finance:apply` |
| `observe_prices` | `POST /watches/observations` | yes | the publisher or provider pricing the watches' scenarios |
| `issue_closing_disclosure` | `POST /applications/{closingDisclosure.applicationId}/closing-disclosures` | yes | versions in order; E-SIGN consents for electronic delivery (under review) |
| `record_changed_circumstance` | `POST /applications/{changedCircumstance.applicationId}/changed-circumstances` | yes | the provider (under review) |
| `schedule_closing` | `PUT /closings/{closing.id}` | yes | the provider (under review) |
| `issue_wire_instructions` | `POST /transactions/{wireInstructions.transactionId}/wire-instructions` | yes | the settlement agent, escrow officer, or closing attorney; signed with its institution's key (under review) |
| `get_closing` | `GET /applications/{applicationId}/closing` | no | the household or the provider; the Loan Estimate's delivery and fees, when given, for the waiting period and tolerance cure (under review) |
| `authorize_credit` | `POST /credit-authorizations` | yes | credit-authorization mandate; hard pulls with the person present |
| `record_credit_report` | `POST /credit-reports` | yes | each person's authorization covering the pull |
| `record_verification` | `POST /applications/{verification.applicationId}/verifications` | yes | the application shared with the provider; the person's consent |
| `record_findings` | `POST /applications/{findings.applicationId}/findings` | yes | the next submission number for that system |
| `update_appraisal` | `PUT /appraisals/{appraisal.id}` | yes | E-SIGN consents for an electronic copy |
| `update_application_status` | `POST /applications/{applicationId}/status` | yes | the provider the application was shared with |
| `record_lock` | `POST /locks` | yes | the provider |
| `change_lock` | `POST /locks/{lockId}/changes` | yes | lock-change mandate when it costs the borrower or changes the rate |
| `get_underwriting` | `GET /applications/{applicationId}/underwriting` | no | the household or the provider |
| `record_compliance_event` | `POST /applications/{applicationId}/compliance-events` | yes | the provider the application was shared with (under review) |
| `get_audit_trail` | `GET /audit/entries` | no | the provider's own trail, under `finance:audit`; the read is recorded (under review) |
| `export_exam_package` | `POST /audit/exam-packages` | yes | the provider's own trail, under `finance:audit`; signed with its registry key (under review) |

## 3. Headers

| Header | Rule |
| --- | --- |
| `Agent-Id` | Required. The calling agent; for personal agents, its Poppy agent id. |
| `Signature-Input`, `Signature` | Required. RFC 9421 HTTP Message Signatures (`ecdsa-p256-sha256`) covering `@method`, `@path`, `content-digest`, `agent-id`, and `idempotency-key` when present, with `created` and `keyid`. Rejected when stale (over 5 minutes), unsigned for a covered component, signed by an unknown key, or signed by a key registered to a different agent. |
| `Content-Digest` | Required with a body. RFC 9530 SHA-256 of the body; a changed body fails the signature. |
| `Authorization` | OAuth bearer token: the caller's role, subject, and scopes. |
| `Idempotency-Key` | Required on every state-changing operation. A replay with the same key and body returns the original result; the same key with a different body is `409 protocol.idempotency_conflict`. Keys are scoped per agent. |
| `Request-Id` | Required. Echoed in every response. |
| `Protocol-Version` | Required. The capability version the caller expects; unsupported versions are `400 protocol.unsupported_version`. |

An **open** operation (marked "— (open)" in section 2: anonymous search and estimates, provider discovery, product discovery, letter checks, registry reads) needs no credentials: only `Request-Id` and `Protocol-Version`. A signature sent with one is still checked.

### Bindings: REST and MCP

The headers above are the REST binding. Over **MCP**, clients can't sign HTTP requests, so a user-delegated OAuth bearer stands in for `Agent-Id` and the RFC 9421 signature: the token already says who is calling and for whom. Everything else holds: each state-changing tool takes an `idempotencyKey` argument (required), `requestId` is an optional argument echoed in the result (except on the tools whose operation has its own `requestId`, a quote request's id, which keeps that meaning), and anything that commits the person still needs its mandate. Open operations (search, estimates, discovery, registry reads, letter checks) need no credentials on either transport, so an anonymous MCP endpoint and a signed-in one can sit side by side. RFC 9421 stays required for credentialed REST calls, such as an autonomous agent calling a provider (`callIssues` in `src/protocol/security.ts`). It's on by default: the reference provider refuses a credentialed call whose signature it can't verify, and only a deployment that authenticates calls another way turns it off (`requestSigning: "off"`).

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

**Beyond mortgages.** Screening checks each product's own terms: purpose for every vertical (an SBA loan's use of proceeds, a student loan's in-school or refinance segment; a personal loan for any purpose takes all), borrower qualifiers (profession and career stage, first-time buyer, veteran, the youngest borrower's age, business age, financed properties), a revolving line within its limits (a HELOC needs the line; a card may leave it to the issuer), and the collateral a product names: a vehicle's type, condition, title, ownership, seller, age, mileage, and LTV; a vessel's type, condition, registration, seller, length, age, and LTV; a manufactured home's titling, land, sections, sale type, occupancy, age, and LTV; financed equipment; and the first liens a home equity investment accepts. Student loans check degree level, enrollment, and who borrows; federal student loans don't check credit. A rule's LTV cap applies to the LTV of the collateral the product lends against. Membership requirements are shown, not decided. The scenario carries these facts without identifying anyone: no VIN, hull number, parcel number, or address.

**Insurance.** Screening checks the line and state, the carrier's risk appetite (property types, construction, roof age, claims), its rules, and its risk questions as asked in the shopper's state. Questions come from a shared question set the product follows (`registry/question-sets/`: national sets such as `pfp:homeowners` and `pfp:auto`, and state sets that remove questions a state prohibits or add ones it requires, each with its source and review status), less the set's questions the product omits, plus its own. A question the state prohibits is never asked, even when the carrier adds it; the result lists it in `questions.notPermitted`. Questions are asked of each subject they're about, from the household's answers: each driver, each vehicle, the home; a missing answer names its subject (`attr:years_licensed@<driver>`), and a rule about drivers or vehicles runs for each one, so one driver's record can decline the policy. Screening also checks the number of drivers and vehicles against the policy's limits and each coverage the scenario wants (`coverages`: kind, limit, deductible) against the policy's coverages, resolving a share of the dwelling limit. Across several carriers, `planQuestions` asks each question once per home, vehicle, or driver.

**Deposits.** A deposit scenario (`family: "deposit"`, its `vertical` the account type wanted, `amountCents` the deposit, and `termMonths` for a CD) screens deposit products for account type, term, state, residency, the minimum to open, and a rate tier for the amount. Each result carries `deposit`: the APY for the amount, any promotional APY, the minimum to open (`minDepositCents`) and to earn the APY, the interest over the term (12 months for accounts without one), and a CD's early-withdrawal penalty in cents. Deposit quotes state their minimum to open too. A deposit quote request goes only to insured banks (FDIC) and credit unions (NCUA), which take deposits under their charter rather than a state license, and profiles filter it by `depositAmountCents`.

## 6. Mandates

A mandate is a signed record of what a person authorized (schemas: `mandate`, `signed-mandate`). Wire format: compact JWS, ES256 (P-256), `typ: pf-mandate+jwt`, with the person's key id. This is a subset of SD-JWT VC, so selective disclosure can be added without changing claims.

| Type | Person present | Binds to | Used by |
| --- | --- | --- | --- |
| `intent` | No | Allowed operations, limits written as field conditions (e.g. `quoteNoteRate ≤ 6.0`), provider and product scope, expiry, the agent's restatement of the request; it works only for the agent it names (`agentId`) | Delegated actions, e.g. "lock if 6% or lower" |
| `data_sharing_consent` | Yes if `ssn` is true or raw transactions are shared | One provider, one application, named fields; raw transactions only with a `transactions` scope (months, accounts) | `submit_application` |
| `disclosure_acknowledgment` | Yes | A quote and the content hash of each required disclosure | `request_lock` |
| `lock_acceptance` | Yes | A quote id, the hash of the exact quote, and the lock period, which the request must match | `request_lock` |
| `esign_consent` | Yes | One provider, the E-SIGN disclosure by version and hash, a demonstration that the person can open the records, and a scope (one signature request, one application, or the provider) | Signing and electronic delivery (section 13b) |
| `document_signature` | Yes | One document's pre-signing hash in one signature request, and the fields the person filled | Signing (section 13b) |

Every mandate names the household (`subject`) and the person who signed it (`personId`), and its `id` is that person's: a mandate reusing an id already used by someone else is refused, so nobody can take over (or withdraw) another person's consent by naming it. A person's mandate key is bound to that person and household, so a mandate naming anyone else is refused: one borrower can't consent for a coborrower. Consent covers the signer's own data. Releasing contact details needs a consent from each person released, and an application with several applicants needs each applicant's consent with `jointWith` naming the others, which records each person's intent to apply jointly at the time of application (Regulation B, 12 CFR 1002.7(d)(1), comment 7(d)(1)-3; checked 2026-11-29). Only the person who gave a consent can withdraw it.

**Formats.** A mandate is a compact JWS (`jws-es256`), or a passkey assertion (`webauthn-es256`) for people without a wallet: the mandate's canonical claims travel with it, their sha256 is the WebAuthn challenge, and the passkey signs authenticatorData and the hash of clientDataJSON, so its signature commits to exactly those claims. A verifier checks the challenge, that the client data's origin is one the passkey's binding allows (by default `https://<rpId>`; an enroller can list others under WebAuthn related origins), that authenticatorData is for that relying party, that the person was present, and, for a person-present mandate, verified (Face ID, a fingerprint, a PIN), and the signature. A passkey belongs to one relying party: only that domain, or the origins it lists, can collect its signatures, so other agents hand the person off to the enroller's page to sign. A key held by anyone but the person, the publisher included, doesn't meet section 18.

**Host-attested consents, and assurance levels.** Passkeys are offered, never required for ordinary consents. A host (the publisher or enroller the person signed in with) can attest to a consent instead (`host-attested-es256`): it signs, as itself, with a key its domain lists, that the person agreed in its authenticated session, with the session, how the person was verified (email, phone, bank account, document and selfie, in person), when, whether they were present, and the sha256 of the exact screen and disclosure text they agreed to. It never claims to be the person's signature. Every verified mandate carries an **assurance** level, `person_key` (a JWS from the person's key, or a passkey) or `host_attested`, so providers and agents can see which they have. The protocol requires `person_key` only where nobody is present to click: delegated actions (`intent`). A person-present claim needs the host to attest presence. Sharing an SSN or raw transactions, or a hard credit pull, needs the person present and a **fresh authentication at the moment of consenting** (a step-up: an emailed or texted code, a single-use magic link, an authenticator app, a passkey, or the password, within 15 minutes before the consent; the sign-in itself counts when it falls within that window, so a shopper who signs in and shares straight away isn't asked again), recorded in the attestation (`stepUp`): the same bar as typing an SSN on a lender's own signed-in site. Verification beyond email is recommended, not required. When an agent rather than the host's own page starts a sensitive share, the server asks for that re-authentication with the OAuth step-up challenge (RFC 9470: `insufficient_user_authentication` with `max_age` or `acr_values`), and the agent sends the person back through sign-in. Everything else (data-sharing consent, contact release, documents, coborrower consent, E-SIGN consent) takes either level. A provider can require more (`minimumAssurance` in its profile), by kind of consent or by what's shared (`ssn`, `transactions`, `hard_pull`): `person_key`, or for host-attested consents a verification level and/or a step-up, e.g. `{ "ssn": { "verifiedAtLeast": "phone_verified" } }`. Every host-attested consent a router accepts is logged with the host's evidence for the household to see, and the person is told on every channel, so consents recorded by a dishonest or breached host are loud. Consents from one attested action (the same session and screen) are announced together, within a minute: one email naming the providers, and one text with the count and a link (texts never name lenders). This is the evidence model of electronic signatures generally (intent and attribution, 15 U.S.C. 7006(5)); whether a given consent binds is for counsel.

**Person keys and who vouches for them.** A verifier trusts that a key speaks for a person only because whoever enrolled it says so, so the enroller signs a **person-key binding** (schema: `person-key-binding`) with a key its domain lists: the key (a passkey's credential and public key, or a raw P-256 key), the person and household, the relying party and allowed origins, the identity check behind it (none, email, phone, bank account, document and selfie, in person), when, and optionally an expiry or the binding it supersedes. Bindings are revoked by sending them again with `revokedAt`. A key already bound to someone else is refused. Because a binding links a person to a household, it isn't published to a public registry: it travels with the mandates it vouches for, and the enroller answers for its status. Every new or revoked binding is announced to the person at once on every channel they have, so a key bound by a dishonest or breached enroller is loud. The manifest's `mandates.keyDiscovery` says how a publisher's verifiers get bindings.

Other protocols can carry a mandate. When an agent asks a person to approve something through Poppy's operations extension, or any other approval flow, the approval collects the person's signature on the PFP mandate and carries it. Providers verify the mandate, not the carrier, so one format works with every agent.

Every mandate is checked for signature, type, household, person, expiry, and scope. A lock acceptance for a different version of the quote is rejected (`mandate.scope_mismatch`). An intent mandate permits only the operations it lists, only with providers it names (the quoting provider or the lender of record), and only when every limit holds; otherwise `mandate.constraint_violation`.

## 7. Human handoff

Some steps belong to the person, not the agent: identity verification, e-signature, entering an SSN, and acknowledging required disclosures. The response is `status: needs_human` with `requiresHuman.reason` and a `continueUrl`. The agent sends the person there and retries the operation (with a new idempotency key) once the step is done.

## 8. Finance-specific rules

- **Estimates are not quotes.** A publisher's estimate has `kind: estimate`, carries the `estimate_not_quote` disclosure, and can never hold a lock. Only a provider's quote, issued after an application, can be locked.
- **One live lock per application.** A loan closes on one rate, so an application holds one live lock at a time (locked, extended, or floated down, and not past its expiry). Locking another quote on it is refused, naming the live lock: cancel it or let it expire first. Shopping several lenders is several applications, each with its own lock.
- **An averaged credit score is rounded as the product says.** A product that judges a joint loan on the borrowers' average score says how the average is rounded (`loanScore.averageRounding`: none, nearest, up, or down, with its guide among the product's sources). When it doesn't say, the exact average is used, and an average that rounding would carry over the minimum (639.5 against 640) is flagged rather than decided silently.
- **Required disclosures reach the person intact.** Disclosures marked `mustPresent` (Loan Estimate, APR, deposit disclosures, not-FDIC-insured notices) must be shown as published; the acknowledgment mandate binds to their content hash. Agents must not summarize them away.
- **Consent is per provider and per field,** and sharing an SSN needs the person present. Transactions are shared as derived facts (average deposits, direct deposit, NSF count) unless the consent names the `transactions` field with a scope of months and accounts.
- **Decisions belong to providers.** Denials carry reasons and an adverse action notice for the person.
- **Neutrality is inspectable.** Each result says how it was decided; a publisher's listing policy and rating methodology are published separately from the schema.

## 9. Quote requests and responses

A **quote request** is anonymous: providers receive the scenario, never who the shopper is. Routing is `chosen` (providers the shopper picked), `matched` (the best matches, up to `maxProviders`), `exclusive` (one provider), or `open`. The shopper reveals contact details to a specific provider only by consent, after seeing responses (`contact.released`).

- **Open requests** reach every provider licensed in the property's state whose profile and products fit, with no cap on deliveries; providers that qualify later can find them (`list_open_requests`). Nobody else sees them. `providerIds` on an open request invites providers by name (their placement is `shopper_selected`; the rest are `open`), and others may still respond. An open request must have a deadline.
- **Deadlines.** `respondBy` gives providers at least an hour, counted from when the router receives the request. The router sets a request's status and creation time itself, a request sent again unchanged is a retry (delivered once), and a different request under a used id is refused. Licences and relationships must be active on the router's date, not the scenario's `asOf`. At the deadline the request expires (`quote_request.expired`) and later responses are refused; a provider's own response commitment never falls after it. The shopper can extend the deadline or withdraw the request (`update_quote_request`).
- **People, not just companies.** A request goes to a company; which of its people handles it is the company's decision, made in its own systems. Two things cross the protocol. A request can name `preferredOriginators`, such as the loan officer whose link the shopper followed; that provider receives the preference along with whether the person works for it and is licensed in the state. And a provider can report who has its copy (`assign_quote_request`, event `quote_request.assigned`), checked the same way, so the shopper and publisher know who's handling it. The person then answers under their own name. A wholesale lender, carrier, or franchise brand reaches separate companies (brokers, agencies, franchisees) through network routing (section 10); a lender reaches its own loan officers through assignment.
- **Enough quotes.** Once `maxResponses` providers have quoted (10 unless the shopper says otherwise), the request closes to new providers (`quote_request.closed`); those that already quoted can still revise.

A **quote response** is the same object whatever the channel: API, portal, email, or a pricing engine.

| Status | Means | Must carry |
| --- | --- | --- |
| `acknowledged` | Received, working on it | — |
| `quoted` | One or more quotes (options such as rate versus points) | quotes of kind `indicative` (before an application) or `provider_quote` (after) |
| `needs_info` | Can't price without more | open requests (see below) |
| `declined` | Won't quote | reason codes (`credit_below_minimum`, `not_licensed_in_state`, …) |
| `referred` | Try another product or provider | where to |
| `draft` | Parsed from email or a document, not yet confirmed | hidden from the shopper |

- **Several options per scenario.** A response can carry several quotes for the same scenario: the lowest rate with points, no points, a lender credit, a 1/0 buydown. Each carries an `option` with the provider's own `label` ("Seller-paid 1/0 buydown") and, optionally, a standard `strategy` (`lowest_rate`, `par`, `no_points`, `lender_credit`, `buydown`, `lowest_payment`, `lowest_cash_to_close`, `other`) so agents can line options up across providers. `breakEvenMonths` says how long points take to pay for themselves against the provider's no-points option; buydowns are compared on their payment schedule instead.
- **Temporary buydowns state what the rate will be, and when.** `noteRate` is the permanent rate and the rate the borrower qualifies at. `buydown.steps` gives each reduced rate by month range; the standard schedules (`1-0`, `2-1`, `1-1`, `3-2-1`) imply their steps (a 2-1 on 6.25% is 4.25% for months 1–12, then 5.25% for 13–24), and `custom` schedules state them. A buydown quote must carry a payment schedule that matches its steps and returns to the note rate; the subsidy must fund the payment differences (within 1% or $50); and a headline shown on a note-rate basis is the permanent rate, never a step. The comparison grid spells it out: "5.25% for months 1–12, then 6.25%."
- **Variants.** A quote request can carry up to three variants besides its base scenario: a different down payment, amount, term, product type, or purchase price, for the same shopper, state, family, and vertical. The router screens each variant and delivers once, telling each provider which variants it can serve (`eligibleScenarioIds`). Providers quote some variants and decline others with reason codes (`declinedScenarios`); engine pricing states a hash per variant. `compare` gives the shopper's grid: variant by provider by option, with labels, strategies, break-evens, and declines.
- **Indicative quotes** are a provider's real but non-binding pricing for a scenario. They must carry the `indicative_not_binding` disclosure and can never hold a lock; locking requires an application and a provider quote.
- **Assumptions:** where a provider priced something different from the request (a 760 score instead of 742), it declares the difference, and the shopper sees it. Engine-priced responses state the scenario hash they priced; a mismatch without declared assumptions is refused.
- **Entry** says how far to trust a response: `priced` (engine output), `manual` (typed by a person), or `extracted` (parsed from email or a document, which must be confirmed by the provider before it's shown).

### Honoring a response

Indicative quotes are non-binding; honoring means deviations are visible and measured, not forbidden.

- A revised response names the one it `supersedes`; the shopper sees only the latest from each provider. A response id is its provider's: another provider can't replace it by reusing the id. A draft confirmed after the request expired, closed or was withdrawn is refused, as a late response would be.
- A later quote, whether a revision or the Loan Estimate, names the quote it's `basedOnQuoteId`, and gives `varianceReasons` when it differs: `scenario_changed`, `market_moved`, `appraisal_value`, `credit_different`, `lock_expired`, `program_changed`, `fees_corrected`.
- `quoteVariance` compares the two: rate, APR, points, and fees by Loan Estimate section. Each difference is within tolerance, explained, or unexplained. `quoteFidelity` summarizes a provider's record, an input to ratings.

### Choosing a provider

The shopper picks a response and calls `release_contact` with a data-sharing consent from each person whose details are released (each releases only their own), naming that provider and the request and including `contact`, with the person present, along with the household and the details themselves. Only that provider receives `contact.released`, carrying the contact details and the scenario. Providers that didn't respond can't be chosen.

### Requests and conditions

"The provider needs something from you" is one model at every stage. Before a quote, a response's open requests are at the `pre_quote` stage. After an application, underwriting conditions are requests at `prior_to_approval`, `prior_to_docs`, or `prior_to_funding`.

| Kind | Asks for | Fulfilled by |
| --- | --- | --- |
| `field` | A field-dictionary value | A value; before an application, only the value asked for, of the field's type (a short code, never free text), for a field a scenario can hold |
| `document` | A document kind (pay stubs, bank statements, the homeowners policy…) | Documents, under a consent that names those kinds, with the person present |
| `explanation` | A letter of explanation on a topic | Text the person attests to; an agent may draft it, but the `attestation` mandate binds to its exact hash, which the receiver computes from the text itself. A statement in the person's name needs that attestation on any kind of request |
| `verification` | Something a third party confirms (employer, bank, insurer, title, appraiser) | The third party |
| `signature` | A signed document | The person |

Statuses run `open` → `submitted` → `under_review` → `cleared`, or `rejected` with a note saying what's still needed (then resubmitted), or `waived` (at any point before it's cleared). A verification is answered by the third party to the lender, who records the outcome straight from `open`; the borrower's side can't submit one. A condition opens empty and `open`, and a document request with a `count` needs that many documents. A message is from whoever posts it: the borrower or an agent acting for their household on one side, the lender's people or system on the other; documents go in a message only under a consent that covers documents, and nothing more is shared once the consent is withdrawn. Each request has a message thread, and every message says who sent it: a person, an agent (with whom it acts for), or a system. Events (`request.opened`, `request.submitted`, `request.cleared`) feed the same deadline and promptness measures in both directions.

### Loan Estimates

A provider quote on an application can carry a `loanEstimate` block: the Loan Estimate document, issue and delivery dates. The document must be among the quote's documents and bound as a must-present disclosure by its hash. The quote's fields (rate, APR, points, fees by section, totals, cash to close) make it comparable to the indicative quote it's based on; the document stays authoritative.

A Loan Estimate says how it was delivered (`delivery`: `electronic`, `mail`, or `in_person`); an electronic one names the E-SIGN consents it went under (`esignConsentIds`, section 13b). A Loan Estimate a borrower forwards (section 13a) is recorded as a `loan_estimate` document when the router's document reader recognizes it, with its figures read from the document rather than the email; from a verified lender holding the household's shared application, it's tied to that application.

After receiving it, the person can sign an `intent_to_proceed` mandate bound to the Loan Estimate's hash, with the person present. Under TRID, a lender generally can't charge fees beyond a credit report until then; counsel should confirm the rules an implementation enforces.

### Offers to beat

After one lender's Loan Estimate, the shopper can ask another lender to beat it (schemas: `competing-offer-request`, `competing-offer-response`; operations `request_competing_offer`, `respond_competing_offer`, `get_competing_offer`).

- **Not anonymous.** A Loan Estimate follows an application, and a lender can answer with a Loan Estimate of its own only once it has an application too (Regulation Z 1026.2(a)(3)(ii): name, income, SSN, property address, estimated value, loan amount). So the request goes to a lender that holds the shopper's application, or receives it with the request, under the same consents: each applicant's data-sharing consent names the lender, the application, and the Loan Estimate, with the person present. Before an application, shopping stays anonymous (scenarios, de-identified applications, estimates).
- **Only lenders the shopper chooses.** A request names one lender, which must say in its profile that it takes them (`accepts` with `requestType: competing_offer`). Routing it to matched lenders would share an identified application with lenders the shopper didn't pick, so it isn't offered.
- **Whole and checkable by default.** The Loan Estimate the holder keeps for the household goes whole, with its hash and its issuer, shared through the holder like any document; when the holder received it from the issuer, the lender is told it matches (`provenance: matches_issuer`). The shopper may instead send the figures only, with the issuer and the document withheld (`redacted`), and the lender is told they can't be checked (`figures_only`).
- **Comparable figures** (`LoanEstimateFigures`): loan amount, term, product, loan type, purpose, rate, APR, monthly principal and interest, the lock, page 2's sections A to H, lender credits, and cash to close; D, I and J are computed and must match if stated.
- **A structured answer by a deadline** (an hour to seven days): the lender's own Loan Estimate, a revised quote, or a decline with a reason (`cannot_beat`, `not_eligible`, `needs_more_information`, `capacity`, `other`). The answer is a provider quote of the answering lender's, on the shopper's application, whose rate and APR are the figures'; a lender answers with its own Loan Estimate, never the one it was shown (its hash can't be the shared one's). An unanswered request expires and the shopper is told.
- **Side by side** (`compareLoanEstimates`): line by line, lower is better except lender credits. Lines the lender controls (rate, A to D, credits, J) are marked apart from taxes, prepaids and escrow (E to G), which mostly depend on the closing date and the property. Loans that differ (amount, term, type, purpose, locked against floating) are flagged as not comparable, and a lower rate bought with points is called mixed, not better.
- **Who knows.** The issuing lender isn't told. The applicants are told at once who now has their Loan Estimate, and the holder keeps a record of every lender each Loan Estimate went to.

### Underwriting

Between submission and closing a provider records what happens, so the borrowers, and the participants they grant milestones, can see where the loan is. The protocol records facts and dates; compliance judgements stay with the provider.

- **Status.** The application's status moves through `processing`, `submitted_to_underwriting`, `suspended`, `resubmitted`, `conditionally_approved`, `clear_to_close`, `closing_scheduled`, `closed`, and `funded` (beside approval, counteroffer, denial, and withdrawal). Submission to underwriting, conditional approval, clear to close, scheduling, closing, and funding become milestones of every transaction using the application, and the borrowers are told.
- **Credit** (schema: `credit-report`). Each borrower authorizes pulls with their own `credit_authorization` (soft or hard; hard with the person present). A report says whose credit, soft or hard, single, bi-merge or tri-merge with its bureaus, the vendor's reference for reissue, when, the scores, and the authorizations it rests on; each person needs one of their own covering that pull, for that provider and application or prequalification, unexpired and unwithdrawn. Withdrawing an authorization stops further pulls and tells the provider. The household can list every pull.
- **Verifications** (schema: `verification`): income, employment, assets, or identity, by payroll or bank connection, an employment database, a tax transcript, written or verbal verification, or documents, with the result (including a discrepancy), for an applicant who consented.
- **Automated underwriting** (schema: `underwriting-findings`): Desktop Underwriter, Loan Product Advisor, GUS, FHA TOTAL Scorecard, or another system; runs numbered in order; the recommendation as the system states it; the conditions it raised. An application's condition can name its `source`, and one from automated underwriting names the findings and the condition key, which must exist.
- **Appraisal** (schema: `appraisal`): a full, exterior-only, desktop, or hybrid appraisal, or a waiver; ordered, scheduled, inspected, received (with the value), reviewed, waived, or cancelled. Ordering and receiving it are milestones. It records the right-to-a-copy notice (Regulation B, 12 CFR 1002.14(a)(2): by the third business day after application), the copy given to the borrowers, electronically only under E-SIGN consent (1002.14(a)(5)), and any waiver of the copy's timing (1002.14(a)(1)); checked 2026-11-29. The copy is due promptly on completion or three business days before consummation, whichever is earlier, or at consummation when the timing was waived at least three business days before; `appraisalCopyDue` gives an indicative date counted in weekdays, since section 1002.14 doesn't define business days and the provider applies its own.
- **Rate lock** (schema: `rate-lock`): after acceptance, every change: extension, float-down, relock, expiry, or cancellation, with any cost or change in points. A change that costs the borrower or changes the rate needs a borrower's `lock_change` mandate with exactly those terms; a free extension doesn't. A lock past its expiry with nothing recorded since reads as expired (`expiredBy: "time"`) and can still be relocked or extended. The router doesn't track the 10-business-day window for intent to proceed (1026.19(e)(3)(iv)(E)): those are the creditor's business days, so the creditor records a changed circumstance when it applies.

### Closing (under review)

**Under review.** This part records facts and computes indicative dates and amounts from Regulation Z (12 CFR 1026.19, 1026.2(a)(6), 1026.23; checked 2026-11-29). It isn't a compliance determination: the creditor decides what its disclosures say and when, applies its own business days where a rule uses them, and judges changed circumstances and tolerances. Its schemas carry `x-stability: "under_review"` and may change in any version (VERSIONING.md).

- **Closing Disclosure** (schema: `closing-disclosure`): numbered versions; delivery in person, by mail, or electronically under the borrowers' E-SIGN consents; the scheduled consummation date; loan amount, rate, APR, product, and prepayment penalty; fees by section and tolerance (`zero`, `ten_percent`, `unlimited`, 1026.19(e)(3)); cash to close; and for a revision, why. APR that became inaccurate, a changed product, or an added prepayment penalty start a new three-day wait (1026.19(f)(2)(ii)).
- **Changed circumstances** (schema: `changed-circumstance`): the reason, one of the six in 1026.19(e)(3)(iv)(A)-(F) (settlement charges, eligibility, the borrower's request, an unlocked rate, intent to proceed after 10 business days, new construction), when the creditor learned of it, and the revised Loan Estimate's delivery.
- **The closing** (schema: `closing`): when, in person, by remote online notarization, or hybrid; the settlement agent; scheduled, rescheduled, completed, or cancelled; consummation, the rescission notice, the material disclosures when they were delivered after consummation (`materialDisclosuresAt`; the right to rescind runs from the last of the three, and without that date the end assumes they came by consummation), funding, and disbursement. Scheduling, closing, and funding are milestones.
- **Indicative dates and amounts** (`closingView`), counted in the specific business days of 1026.2(a)(6) (every day but Sundays and the legal public holidays of 5 U.S.C. 6103(a), on their statutory dates; an observed Friday is a business day, comment 2(a)(6)-2; the comment doesn't address a Sunday holiday, and its Monday observance is counted as a business day by the same reading, an interpretation, not verified): the earliest consummation the waits allow (seven business days after the Loan Estimate was delivered or mailed, (e)(1)(iii)(B); four after a revised Loan Estimate is received, (e)(4)(ii); three after the Closing Disclosure that started the current wait is received, (f)(1)(ii)(A)), with mailed or electronic disclosures counted as received three business days after delivery unless receipt is known ((f)(1)(iii)); warnings when the closing is scheduled earlier, or a revised Loan Estimate came on or after the Closing Disclosure ((e)(4)(ii)); the tolerance cure (increases in zero-tolerance fees, and the 10% bucket above 110% of the Loan Estimate, refundable within 60 days after consummation, (f)(2)(v)); and for a refinance or home equity loan on the principal dwelling, when the right to rescind ends (midnight of the third business day after the last of consummation, the notice, and the material disclosures, 1026.23(a)(3)). The lender's own three-business-day clocks for the first Loan Estimate and a revised one ((e)(1)(iii)(A), (e)(4)(i)) use its own business days and aren't computed. Days are counted where the property is: the closing's `timeZone` (an IANA zone; UTC if it's missing), so a 4:30 p.m. Friday closing in California counts as Friday. The rescission period's end is an instant (the end of that local day), and it's reported only once a rescission notice is recorded.
- **Wire instructions anyone can check** (schema: `wire-instructions`): only from the transaction's settlement agent, escrow officer, or closing attorney, signed with a key its institution's domain lists, with a checksummed routing number and an expiry. The buyers are told, with a reminder to confirm by phone at a number they already have; a new version that changes where the money goes is sent at once on every channel as a warning. A buyer's agent checks instructions with `verifyWireInstructions` against the settlement agent's registered keys (`GET /v1/registry/publishers/{id}`), without sending the account details anywhere.

### Audit and examination (under review)

**Under review**, like closing: it records facts and computes indicative dates, and isn't a compliance determination. Whether an application was complete, which days are the creditor's business days, and whether a notice was adequate are the lender's judgement and the examiner's. Schemas: `audit-entry`, `exam-package`; capability `org.personalfinanceprotocol.audit`.

Two readers, kept apart, and neither is a new role:

- **A lender's compliance staff** use a provider credential with the `finance:audit` scope. It reads the lender's audit trail and exports exam packages, and can't quote, respond, underwrite, message, or read the application itself unless it's given those scopes too. Every read is recorded in the trail, with who read it.
- **A regulator never connects.** When an examiner asks, the lender exports an exam package and hands it over by the examination's own process. A lender may disclose to a regulator with jurisdiction for examination without the shopper's consent (15 U.S.C. 6802(e)(8), checked 2026-11-30). A standing government connection into shoppers' data isn't something the protocol offers.

**The audit trail** is a hash chain per lender (`AuditEntry`): each entry names the hash of the one before, so an entry altered, dropped or reordered breaks every hash after it. The router records what happens as it happens: an application shared, a consent withdrawn (with when deletion is due), documents shared and fetched, credit pulled, status changes, locks, Closing Disclosures, changed circumstances, the closing, offers to beat received and answered, audit reads and exports. The lender records what it did outside the protocol (`record_compliance_event`): a Loan Estimate delivered, a notice of action taken sent, intent to proceed received, data deleted, each with when it happened by the lender's account and when it was recorded by the router's. Entries carry ids, hashes, statuses and dates, never names, contact details, or figures from the application.

**Timelines** (`complianceTimeline`), recomputed from the entries, indicative and counted in weekdays, with their sources (Cornell LII copies of the eCFR, checked 2026-11-30):

- the Loan Estimate, due by the third business day after the creditor receives the application (12 CFR 1026.19(e)(1)(iii)(A)); this clock uses the general business day of 1026.2(a)(6), the creditor's own, so weekdays are only a prompt;
- notice of approval, counteroffer or adverse action, within 30 days after receiving a completed application (12 CFR 1002.9(a)(1)(i)); the 30 days run from the application as received, since completeness is the lender's call;
- records kept 25 months after the notice (12 CFR 1002.12(b)(1));
- a consent withdrawn, and whether deletion was confirmed by its due date.

What looks late or missing comes back as `warnings`: prompts to look, not findings.

**Exam packages** (`ExamPackage`): who asked (the authority, its reference, when), the period, the loans the examiner sampled, every audit entry recorded in the period (all of them, not a selection, so a gap shows), the trail's head, signed with the lender's registry key and cosigned where the lender requires ML-DSA. Loan files go separately by the examination's process. The examiner checks a package with `verifyExamPackage` against the lender's keys from the registry: the signatures, every entry in the period and the lender's own, an unbroken chain, and, given the lender's previous package, that the trail still extends it rather than having been rewritten. Each export is itself an entry, so the next package shows it. The examiner recomputes the timelines from the entries rather than taking the lender's.

Not verified: what any particular state's examiners ask for, or in what format. This gives them a record they can check; it doesn't replace the exam request or the loan files.

### Account openings

Opening a deposit account is an application of kind `account_opening`. It reuses the loan machinery: consent-scoped identity (name, date of birth, address, SSN or TIN, never in a scenario), the deposit product's required identity checks, must-present disclosures (account agreement, Truth in Savings, privacy notice, e-sign consent) with acknowledgment mandates, human handoff for document or selfie verification, and conditions.

`accountOpening` names the deposit product, the applicants (exactly one primary), credit union membership basis, funding (ACH from an external account, internal transfer, card, check, or not yet), and any keyed bonus being enrolled in. Outcomes are `opened` (naming the new account), `pending_review`, or `denied`. A denial that relied on a consumer report, such as a deposit-account screening report, needs reasons and the adverse action notice.

`bonusProgress` judges a bonus from the household's transactions through the field dictionary: met, in progress, needs data, or expired after its window.

### Attribution and placements

Requests, applications, and actions can carry an **attribution**: an opaque referral id, the originator (a publisher, an agent platform, or the provider directly), the chain of touches (for example an AI assistant, then a comparison site; each touch says how it arrived, such as `mcp` or `web`, and an agent's touch can name its `platform`), an optional campaign, and a **placement** for each provider:

| Basis | Means |
| --- | --- |
| `recommended` | The publisher recommended it; rank and methodology version required |
| `shopper_selected` | The shopper picked it |
| `matched` | The router matched it |
| `agent_selected` | An agent picked it under an intent mandate |
| `exclusive` | Sent to this provider only |
| `provider_direct` | The shopper came from the provider |

Each placement says whether the provider pays for this kind of placement, whether payment **affected** the placement (then it must be disclosed as `paid_placement`), and whether the provider is affiliated (then it carries `affiliated_lender`). That record is what makes a neutral recommendation provable. How placements are paid for, especially for mortgages under RESPA Section 8, is for counsel.

The originating publisher signs the referral id, the subject, and hashes of the touches and placements, with a key listed in its manifest. Routers and providers verify it, so no one else can claim the referral and no placement can be edited afterwards. Each delivery tells the provider its own placement; choosing a provider (`release_contact`) records the engagement.

### Outcomes

Providers report outcomes with the referral id they were sent: `application.decided`, `account.opened`, `account.funded`, `bonus.earned`, `loan.funded`, `loan.withdrawn`. A provider that wasn't sent a referral can't claim it. `attributionReport` assembles one referral's trail, from placement through engagement to outcome. Which touch gets credit, and any fee, is the publisher's own policy, outside the protocol.

### Watches

A shopper can watch for a price or for eligibility, in any product family (schema: `watch`): a 30-year fixed at 6% or less, a 12-month CD paying 4.5% or more, a homeowners premium under $1,800, or "tell me when I may qualify". A threshold watch names a metric and its direction (rate, APR, payment, or points below; APY above; premium below, each only for its product family) and can be narrowed to products, providers, or a program. It holds an anonymous scenario and the shopper's channels (email, text with consent, or their own agent's webhook), alerts immediately or as a daily digest of the best seen, once or until it expires (at most a year), with quiet hours for texts and `STOP` honoured.

Rates live with whoever prices them: a publisher's estimates, providers' quotes, published rate sheets. They feed **price observations** in (schema: `price-observation`): the watches whose scenario was priced, the product and provider (with its NMLS id and whether it's affiliated with the publisher), the program, whether it's an estimate, a quote, or a published rate, as of when, and the figures. Each alert says what was seen, from whom, as of when, what it is (an estimate or published rate is not a quote), and whether the provider is affiliated, with a link to manage the watch. An eligibility watch is checked again whenever the products change, and alerts when a product stops ruling the scenario out (the same test routing matches on), saying a lender may still need details and that eligibility isn't approval.

### Finding providers and products

A provider's profile says what it accepts (`accepts`): anonymous quote requests (`quote_request`), applications, prequalification, or preapproval, for which verticals, purposes, states, amounts, and minimum score. Its `features` say what else it supports: signed letters, native signatures and the signing services whose evidence it takes, shared documents, and transaction participants. A provider's manifest lists the capabilities it implements, including `discovery`, `notifications`, `prequalification`, `signatures`, `documents`, and `transactions`.

A registry can answer both questions across everyone it hosts. The project's registry offers `GET /v1/registry/providers?requestType=&vertical=&state=` (with `amountCents`, `creditScore`, `purpose`, and `feature` to narrow it), returning each matching provider's accepted terms, response channels, commitments, and features; and `POST /v1/registry/products/search`, which screens an anonymous scenario against every published financing or deposit product and returns each product's decision (`eligible`, `needs_info`, `ineligible`) with the reasons, eligible first. A scenario carrying identity is refused, and nothing is stored. Provider profiles are filed under `<institutionId>/profile` and licenses under their holder, state, type, and number, since neither has an id of its own; a changed profile needs a higher `version`.

### What a shopper can share, and how exactly

- **Credit as a band.** A self-reported score can be an exact score, a band (`range`, e.g. [740, 759]), or `unknown`. A band is never turned into one number: screening decides a rule only when the whole band is on one side of it (a band wholly above a 640 minimum passes it, wholly below fails it), and otherwise asks for the score; routing sends a request to a lender whose minimum the band could meet.
- **The de-identified application** (schema: `deidentified-application`) can ride on an anonymous quote request beside the scenario (`application`): the shape of a full application (income by job, other income, assets, debts, properties owned, declarations, the subject property) with nothing identifying. It's an allowlist of strict objects, so no other field can ride along and anyone can check it holds no personal data by validating it: no names, contact details, identifiers, addresses, employers, account numbers, dates, or free text; location no finer than a county; income rounded to $100 a month, payments to $10, balances to $1,000, and property values to $5,000. Coarsening lowers re-identification risk but can't remove it for every household, so it travels under the same rules as a scenario. Rounding can move a ratio across a pricing threshold, so pricing uses the scenario's exact amounts, and the application can carry exact `ratios` (LTV, CLTV, DTI, housing DTI) computed before coarsening; the rounded figures never override either.
- **Market estimates.** An estimate of the market, rather than of any lender's product, names no product: it carries a `basis` (`market`, the program, and where the figures come from, such as wholesale rate sheets). Indicative and provider quotes always name the product.

### Custody

An investment product says who actually holds the customer's assets (`custody`): the firm itself (`self_clearing`), a clearing firm behind an app that's an introducing broker (`introducing_broker`, naming `clearingFirmId`), a bank custodian, a fund's transfer agent (`fund_direct`), the Treasury (`treasurydirect`), or a digital-asset custodian. It says how assets are held (street name, direct registration, Fed book entry, the fund's transfer agent, TreasuryDirect, segregated or omnibus digital), which SIPC member carries the accounts, any excess coverage bought privately (its underwriter and limits as the firm states them), and whether fully paid securities are lent out. An introducing broker's clearing firm must have an active `clearing_agreement` with it (`custodyIssues`). Accounts name their `custodianId` and holdings say how each position is held (`heldVia`).

### Prequalification and preapproval

A shopper asks a provider to prequalify them (`requestPrequalification`). Each borrower shares their own data with a data-sharing consent naming the provider and the prequalification (`prequalificationId`), and authorizes any credit pull with a `credit_authorization` mandate: soft or hard, for prequalification, preapproval, or an application; a hard pull needs the person present. The provider gets `prequalification.requested` with a link and fetches the data under the consents.

The provider returns a **prequalification** (schema: `prequalification`): `prequalified` or `preapproved`, what it rests on (self-reported credit, a soft or hard pull, whether income, assets and employment were verified, and any automated underwriting recommendation), the most it would lend and the highest price, the programs, the assumptions priced in, conditions, and expiry. A preapproval rests on a credit report and verified income. It's issued at the level asked or lower, it can't claim a credit pull the borrowers didn't authorize, and it isn't a commitment to lend. The provider can withdraw it.

For a home purchase, the shopper asks for a **letter** for one offer (`requestLetter`): a property, or `to_be_determined`, and a price and loan amount up to what they're approved for, so a seller sees the offer rather than the ceiling. The provider issues it (schema: `prequal-letter`) signed with a key its own domain lists, or by its managed host where the provider's manifest sets `host.letters`. The router checks that it verifies, matches what was asked, and fits the prequalification (same level and occupancy, within its amounts, not outlasting it). Anyone can check a letter: the project's registry offers `POST /v1/registry/letters/verify`, which checks the signature against the lender's registered keys and the expiry, and echoes the letter's figures only when it's valid.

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

- **Routes.** A profile can say how each kind of event reaches it: quote requests to a pricing engine's webhook, jumbo requests to a loan officer by text, withdrawals into a queue it pulls. A route lists events (`quote_request.created`, `.withdrawn`, `.expired`, `.closed`, `.extended`, `contact.released`, `application.delivered`, `lock.requested`, `consent.revoked`), an optional condition in field-dictionary terms on the scenario, and channels tried in order: `webhook` (retried, then the next channel), `email`, `sms`, `portal`, or `pull` (`list_deliveries`). The first matching route wins; an event no route matches goes by `delivery` (quote requests and released contacts) or not at all (status changes). Email and text carry a signed link to that request and nothing else, except that an email route for anonymous quote-request events can opt into the request's details. Who on a team is notified, quiet hours, and templates stay in the provider's own app (section 15).
- **Hosted on the provider's domain.** A provider can host its profile itself: its institution record names its `domain`, its manifest there names the profile (`profile`) and lists the keys it's signed with (`recordKeys`), and the profile is a published record (section 11a). A router fetches both from `https://<domain>/.well-known/personal-finance.json` (or from the subdomain the record names as its `manifestHost`, section 11b), refuses a profile hosted on another domain or a manifest for another institution, verifies the signature, and uses the profile instead of a registry's copy, never an older version than it holds. It keeps a fetched profile for its max-age (an hour by default) and, when the domain can't be reached, goes on using the registry's copy. A provider without its own setup is hosted by a registry, as before. Every webhook a hosted profile names, for its default delivery and its routes, is HTTPS on that domain or its managed host's; a profile pointing events anywhere else is refused, and the registry's copy stays in use.
- **Applications: notify, then fetch.** When a shopper shares an application under a signed data-sharing consent naming the provider and the application, the provider is notified (`application.delivered`) by its route or default delivery with a signed link. The application itself is fetched through the API by that provider while the consent lasts; it never travels in a webhook, email, or text. If the shopper withdraws the consent, the application can't be fetched from that moment, and the provider is told (`consent.revoked`) when it must delete the data.
- **Shared documents.** A shopper keeps documents with a holder (the publisher they shop with): the 1003 they built (`loan_application`, as a PDF or MISMO file), pay stubs, statements, and so on. Each `document` record gives its hash, its media type, whose personal data it holds (`people`), and its `version`; the bytes stay with the holder at `storageRef`. A shopper grants a provider access with data-sharing consents that name it and the documents by id (`documents.ids`), and a document holding several people's data, like a joint 1003, needs each of their consents, given in person. The provider gets `documents.shared` with a link to each document, never the bytes; it fetches each through the holder, checks the hash, and every fetch is logged where the shopper can see it. A new version names the document it supersedes; where the grant asked for updates (`documents.updates: share`), the provider gets `document.updated` and access to the new version, and keeps the old one for its records. Access ends when a consent expires or is withdrawn, and the provider is told when it must delete what it fetched.
- **Replying by text.** A provider that lists `sms` among its response channels gets a six-character reply code with each quote request it's texted. A reply carrying the code, from a number the text went to, is tied to that request and kept with what it seems to state, like an email reply: it reaches the shopper only once the provider confirms it in the portal.
- **Signed both ways.** A webhook route can use `rfc9421` signing: the router signs each delivery with a key listed in its own manifest (`deliveryKeys`), so the provider verifies it from the router's domain with no shared secret. `standard-webhooks` with a privately exchanged secret remains available.
## 11a. Registries

A **registry** hosts records that providers publish: financing and deposit products, provider profiles, institutions, licenses, and the protocol's own guidelines and limit tables. The protocol defines the role, and any party can run one. A provider can publish to several, and its own manifest and records take precedence over any registry's copy.

- **Signed by the publisher.** A published record (schema: `published-record`) carries its kind, the record, the publishing institution, when, and a signature (ES256, or ML-DSA; see below) over the record's hash with a key listed in `recordKeys` in the publisher's manifest. Fetching that manifest from the publisher's own domain is how a registry verifies the domain. A registry stores the record exactly as signed, so it can't change one without the change showing.
- **Rotating and revoking keys.** A record key can carry `validFrom` and `validUntil`. To rotate, the publisher adds the new key and gives the old one a `validUntil`, keeping it listed so what it signed still verifies. A key that may have leaked is marked `compromised`, with `validUntil` set to when the leak may have started. A record is judged by a trusted time, not its own `publishedAt` (which a thief could backdate): a registry judges it when it receives it and refuses one dated in the future, and a mirror judges each revision by when the registry received it. The same goes for everything else signed with a listed key: the registry index, letters, wire instructions, key bindings, vouches and host attestations are checked against keys valid at the verifier's own time, and refused when dated in the future. So a retired or leaked key signs nothing new, and what was received while it was valid stays valid. `deliveryKeys` follow the same rules.
- **Algorithms, and hybrid signatures.** A record key is ES256 (an EC P-256 JWK) or ML-DSA, the post-quantum signature standard (FIPS 204), as an `AKP` JWK naming `ML-DSA-44`, `ML-DSA-65` or `ML-DSA-87` with its raw public key in `pub`, following the IETF draft for ML-DSA in JOSE. Each signature's header names its algorithm, and must name the algorithm of the key it cites. Format `jws-es256` still means ES256 only; format `jws` names any of these. Published records, prequalification letters, wire instructions and the project's registry index may carry `cosignatures`: the same claims signed by the signer's other keys. ES256 plus ML-DSA is a hybrid signature: it holds as long as either algorithm does, so a future quantum computer able to forge ES256 couldn't forge the record. Every signature present must verify, each by a different key and all over one payload. A key marked `required` makes its algorithm mandatory for everything judged while that key is valid, so once a signer has gone hybrid a record can't be stripped back to ES256 alone; records from before the required key's `validFrom` are unaffected. Mark a key required only once everything new carries it. The project's own registry index is hybrid: signed with ES256 (`index-2026-11`) and cosigned with ML-DSA-65 (`index-pq-2026-11`), which keys.json marks required from 2026-11-30T03:09:10Z, so an index published after that without the ML-DSA signature fails. Mandates, passkeys, host attestations and webhook signatures stay ES256, because passkeys and the platforms they run on don't offer ML-DSA yet.
- **Facts about others** (schema: `public-record`). A publisher may state facts about another institution from public sources (HMDA, NMLS Consumer Access, call reports, FDIC, NCUA), each with its citation and retrieval date, filed in its own namespace and naming the subject (`subjectInstitutionId`). They let a registry describe lenders that haven't joined, and they're always shown as the publisher's statement, never the institution's own; an institution's own records take precedence (`GET /v1/registry/institutions/{id}/facts`).
- **Host-vouched publishers.** A small broker or loan officer who can't prove a domain can be registered by a domain-verified host that vouches for it (`POST /v1/registry/publishers/vouched`): the host signs a vouch saying how it checked them (an NMLS check, a manual review of the claim, a state license, in person), the party is registered in the host's namespace with trust `host_vouched`, and the host signs its records on its behalf. Registrations and discovery results show each publisher's trust level, `domain_verified` or `host_vouched` with the host and method.
- **Owned by the publisher.** A record's id is in the publisher's namespace, and a record that names an institution names the publisher. A licence is its holder's: an institution's own, or a person's in the institution's namespace. Records with no id of their own (provider profiles, licences) are filed under an id derived from them, never one added to them.
- **Everything valid is listed.** A registry lists every valid, signed record its publisher owns (`listing: every_valid_signed_record`). It doesn't curate, rank, or charge for listing; recommendations, rankings, and paid placement belong to a publisher's own policy, with the disclosures in section 9.
- **History is append-only.** A new version adds a revision; earlier ones stay readable. A changed record needs a higher `meta.version`, and the same record sent again adds nothing. A record published before the latest revision is refused, so re-posting an older signed record can't roll it back (a revoked licence to approved, an institution's old domain); for kinds with no version number, that is the only ordering.
- **Hosted by the publisher, pulled by a registry.** A publisher can host its own signed records instead of pushing each one: its manifest names `records`, a JSON array of published records on its own domain or a subdomain of it. A registry or agent fetches the list from there and checks each record exactly as a pushed one. A record for another publisher is refused. A record missing from the list stays, because history is append-only. To withdraw a product, publish a new version of it.
- **Links for people.** An institution can name its `website`. A financing, deposit or insurance product can name its `applyUrl`, the page where a person applies, opens the account or starts a quote. Both are https URLs, signed with the rest of the record.
- **Open to read and mirror.** `get_record`, `list_records`, and `record_history` need no credentials. A registry names the licence its records are under (an SPDX id) and may offer snapshots, and a mirror checks each signature against the publisher's keys without trusting the registry.

- **The registry's operator approves each publisher.** Proving a domain shows only that a publisher controls it, not who it is: anyone could register `bigbank:` from their own domain and name themselves "Big Bank, N.A." in a letter. So a registration waits for the operator's approval (`POST /v1/registry/publishers/approve`, with the registry's admin credential): a person checks the publisher's legal name and NMLS id against NMLS Consumer Access or another public source, and that the domain is its own, and the approval records what was checked and when (never who approved, publicly). Until then the registry publishes none of its records, lists it nowhere, and reports its letters as not valid; once approved, letters are checked against the name and NMLS id the operator checked, not the ones a letter states. A host-vouched publisher counts as approved while its host is.
- **A namespace belongs to one domain.** A registry binds a namespace to a domain when it approves a publisher there, and refuses the namespace to any other domain, so nobody can publish as `acme:` from their own domain, and a squatter who registers first claims nothing.
- **Registration and freshness.** A publisher registers with its institution id, its domain, and the subdomain serving its manifest if not the domain itself, and accepts the registry's licence. The registry fetches the manifest there and keeps its keys and managed host. Once registered, moving the manifest to another subdomain takes the domain itself: it is the new manifest host, or it serves a manifest with the same record keys and managed host. A subdomain alone (a forgotten CNAME) can't replace a registered publisher's keys, and listing the current public keys proves nothing. It fetches it again when the copy is over an hour old, so rotated keys and ended grants take effect, and keeps using a copy under a day old if the domain can't be reached.
- **The signature is the credential.** Only the publisher's key can produce a valid published record, so a registry may accept one without any other credential, as long as it rate-limits.

Operations: `publish_record` (providers and publishers, scope `finance:publish`, or the record's own signature), `get_record`, `list_records`, and `record_history`. The reference registry is `src/protocol/registry.ts`; `test/registry.test.ts` exercises it.

**The project's registry** runs at `https://api.personalfinanceprotocol.org/v1/registry` (staging: `api-staging`). It hosts providers' own records (financing, deposit and insurance products, provider profiles, institutions, licenses) under CC BY 4.0: `POST /publishers` registers, `POST /records` publishes, `POST /publishers/{id}/pull` fetches a publisher's hosted records and publishes them (at most once every five minutes per publisher, 100 records per call, resuming at `?from=`), `GET /records`, `/records/{id}` (`?revision=`), `/records/{id}/history`, `/publishers` and `/publishers/{id}` read, and `GET /snapshot` returns every revision as NDJSON for mirrors. Each signed record is stored once in R2, named by the hash of its canonical JSON, and each record id keeps an append-only list of revisions (`workers/api/src/registry.ts`; `test/registry-api.test.ts`).

**The public connector.** The registry is also an MCP server at `https://api.personalfinanceprotocol.org/mcp` (streamable HTTP, JSON responses, stateless, no sign-in), so any assistant that takes MCP connectors can use it: `find_lenders` (by request type, vertical, state, amount, score, purpose, feature), `discover_products` (an anonymous scenario screened against every published product, with reasons), `verify_letter`, `get_lender` (registration and signed profile), and `get_record`. Every tool is read-only and calls the registry's own endpoints. A batch (for clients on MCP versions before 2025-06-18) carries at most ten messages, each counted against the address's rate limit. It sends nothing to lenders and stores nothing: quote requests and applications go through a shopping service. Its instructions tell assistants that a listing isn't an endorsement, results aren't ranked or paid, screening isn't approval or a quote, lenders are named with their NMLS ids, and scenarios stay anonymous. A lender that registers and publishes is findable through it, with no integration of its own (`workers/api/src/mcp.ts`).

## 11b. Managed hosting

A provider that doesn't want to run its own endpoints can use a **managed host**: a service that serves its manifest, profile and records, receives its deliveries, and may sign some records for it. The provider stays the one whose domain and keys say what the host may do.

- **On the provider's own domain.** The provider points a subdomain it controls (for example `pfp.lender.example`) at the host and names it as `manifestHost` in its institution record; it must be the `domain` or a subdomain of it. Routers and registries then fetch the manifest from `https://<manifestHost>/.well-known/personal-finance.json`, and a profile there passes the same-domain check. Only the provider's DNS can create that subdomain, so serving the manifest there proves the domain as well as serving it at the root. A subdomain of the host's own domain (`lender.host.example`) proves nothing about the provider: it can carry a portal or branding, but a router treats records served there as the host's.
- **Delegated signing, visible in every record.** The manifest names the host (`host`: its name, its own `domain`, its keys, and the record kinds it may sign). A record the host signs carries the host's domain as `host` and is signed with one of the host's keys; registries, routers and mirrors accept it only if the publisher's manifest names that host, the kind is one it lists, and the key is one of its keys. A record without `host` must be signed with the publisher's own `recordKeys`. Host keys can't reuse the publisher's key ids, and a host can never sign the publisher's `institution` record, so who the provider is and where its domain is stay under its own key. A provider may rely on its host alone and list no keys of its own.
- **Revoked by the provider.** Setting `validUntil` on the `host` entry ends the grant at that time, and what the host signed before still verifies, for registries and mirrors alike. Removing `host` from the manifest also ends it, but then the host's earlier records can no longer be checked against the manifest. Either way, once a registry or router fetches the new manifest, nothing more the host signs is accepted.
- **Acting only for the provider.** A host that also lends, brokers, ranks, or routes keeps the hosted provider's requests, applications and responses apart from that business, uses them only to deliver and answer for the provider, and says so in its hosting terms. It's a processor for the provider, not a party to the request.

The checks are in `src/protocol/registry.ts` (`verifyPublished`) and `src/protocol/router.ts` (`refreshProvider`, `loadHostedProfile`); `test/registry.test.ts` and `test/routing.test.ts` exercise them.

## 11c. Transactions and participants

A shopper records a purchase or refinance (schema: `purchase-transaction`): the buyers in the household and whether each is borrowing (a cash buyer isn't; a non-occupant coborrower may not be a buyer), the sellers by name, the property, the contract's price and dates, the prequalification and application it uses, and its parties: the buyer's and listing agents with their brokerages and licenses, the settlement agent, escrow officer, closing attorney, title insurer, appraiser, lender, and others. Real estate brokerages, title and escrow companies, law firms, and appraisal management companies are institutions; real estate, title, escrow, appraiser, and attorney licenses are licenses. Milestones (offer accepted, preapproved, application submitted, appraisal ordered and received, conditionally approved, clear to close, closing scheduled, closed, funded, cancelled) are added by the shopper, providers, or participants.

Parties other than the shopper and providers are **participants**. A participant calling an operation is identified as `participant:<transaction id>:<party id>`, or by the party's own `personId` or `institutionId`; a bare party id (`title`) isn't enough, since it's unique only within one transaction. A participant adds milestones only under a grant that includes `milestones`. A buyer grants one access with a `participant_access` mandate naming the transaction, the party, and the scopes: `milestones`, `letters`, `contract`, and `documents` (by id). One buyer's grant is enough for milestones, letters, and the contract; each document needs a grant from every person whose data it holds. The participant is emailed a link to its view, sees only its scopes while the grant lasts, and fetches granted documents through the holder, logged like any fetch. Withdrawing a grant ends access at once.

## 12. Events and webhooks

Events (`quote_request.created`, `response.quoted`, `response.overdue`, `contact.released`, …) are delivered at least once and signed using the Standard Webhooks conventions: `webhook-id`, `webhook-timestamp`, and `webhook-signature` (`v1,` plus a base64 HMAC-SHA256 of `id.timestamp.body`). Receivers verify the signature, reject stale timestamps, and deduplicate by `webhook-id`.

A 2xx response is the provider's acknowledgment of receipt; the answer comes back as a quote response. Providers reached by fallback acknowledge by acting. Request events carry the anonymous scenario only. `contact.released` carries the contact details to the provider the shopper chose, in its webhook and nowhere else: the router's own log and pull queues keep a reference (`fetchContact`), a provider that pulls fetches the details, and the router deletes its copy when the consent is withdrawn.

## 13. Email responses

A request email carries a reply address bound to one request, one provider, and an expiry: `respond+` and a 32-character lower-case code, so it fits SMTP's 64 octets and survives a change of case. A reply is accepted only from one of that provider's own addresses and kept with what it seems to state (it acknowledges the request). The reply, or an attached Loan Estimate, becomes a **draft** quote response with `entry: "extracted"`, linked to the reply it came from; text replies work the same way. It is shown to the shopper only after the provider confirms it, so a parsing mistake never becomes a quote.

## 13a. The shopper's side

The router keeps a request's borrowers informed and takes quotes they forward. None of this reaches providers.

- **Notifications** (schema: `shopper-notifications`). For each borrower on the request, their own channels: any number of email addresses, text numbers (each with the time the person consented to texts), and a `webhook` to the person's own agent (Poppy or any other), signed with the router's `deliveryKeys` and retried like provider webhooks. The events are a new quote, a lender needing information, a decline, the deadline an hour away, the request expiring or closing, and a forward arriving. Each message says what happened, adds a short summary when `summaries` is on (how many quotes, the lowest rate and its APR, never anything about the shopper or lender names in texts), and links to that person's own view with a link that can't be used as a lender's.
- **Texts are restrained.** At most one text per request every `textEveryMinutes` (15 by default), carrying the latest summary; a lender needing information, the deadline, and expiry aren't held back. In `quietHours` (in the person's time zone) texts wait until morning; email and webhooks don't. `STOP` from any number stops every text the router sends it, borrowers' and providers' alike, with one confirmation; `START` resumes.
- **Forwarding** (schema: `forwarded-quote`). Each borrower gets a forwarding address for the request, open until 30 days after its deadline: `fwd+` and a 32-character lower-case code, so the local part fits SMTP's 64 octets and survives a change of case. A borrower who hears from a lender directly forwards the email (or texts the quote or a screenshot from their number), and it's accepted only from one of that person's addresses or numbers. It names a lender only when the original email's DKIM signature matches the domain or manifest host on that lender's institution record (forwarding the original as an attachment keeps its signature); otherwise the lender is unverified. Rate, APR, points, and lock are read from it and attachments kept. It joins the comparison only after a borrower on the request confirms or corrects what was read, and always labelled as forwarded.
- **Releasing contact details** (schema: `contact-release`). When the shopper chooses a provider, each person released appears with their name, their emails and phones (marking the preferred ones and the numbers cleared for texts), and how they prefer to be reached, each under their own consent (section 6). Only the chosen provider receives it.

People in a household carry their name and contacts (`contacts`: emails and phones, each with a label, preferred flag, verification time, and for phones the person's text consent), all personal data that leaves the household only in a contact release.

## 13b. Signatures

A provider asks borrowers to sign documents with a **signature request** (schema: `signature-request`), and gets back proof they did. The protocol doesn't favour a signing service: any service can collect signatures, including the protocol's own.

- **The request** binds each document by the hash of the exact file the signers see and sign, the **pre-signing hash**. When the provider's upload was changed to prepare it (scripts removed, form fields flattened), it also gives the uploaded file's hash and what changed. It lists the signers (each with a role, and an order for `sequential` routing), people who only get the completed copy (`cc`), and the fields: signature, initials, date signed, text, checkbox, or attachment, each for one signer and placed as fractions of the page. It names the E-SIGN disclosure each signer must consent to first, by version and the sha256 of its exact text (UTF-8, LF line endings, no byte-order mark), with a URL serving that text so anyone can check the hash, and when it expires. It states what one signer declining does (`onDecline`: `ends_for_all` or `ends_for_signer`); the protocol doesn't choose, since that's for the provider and its counsel. A `test` request isn't a legal record. For an application, it goes only to a provider the application was shared with, and borrowers signing must be its applicants. Signers are told on their notification channels (section 13a).
- **E-SIGN consent comes first.** Before signing or receiving required records electronically, each person signs an `esign_consent` mandate for that disclosure, scoped to one signature request, one application, or everything from the provider, optionally limited to kinds of record (`records`), and lasting until it expires or is withdrawn. A signing service may honour a standing consent instead of collecting its own, naming it in its evidence (`consentMandateId`); the router accepts that only while the consent is valid and covers the request, which is how a withdrawal reaches the service. Each consent is given in a way that shows they can open the records (15 U.S.C. 7001(c)(1)(C)(ii), after the statement 7001(c)(1)(B) requires, including the right to withdraw; checked 2026-11-29). Withdrawal is explicit: a signed revocation, after which nothing more is signed or delivered electronically under that consent, and the provider is told (`consent.revoked`, kind `esign`).
- **Native signatures.** A person with a mandate key signs a `document_signature` mandate over the document's pre-signing hash, naming the fields they filled and any values they entered. Anyone can verify it from the person's key without trusting a service. A signer can only sign the pre-signing hash: the sealed file's hash exists only after everyone has signed. An electronic signature is any electronic sound, symbol or process attached to or logically associated with a record and adopted with intent to sign (15 U.S.C. 7006(5)); whether a given signature binds is for counsel, and the protocol records the facts.
- **Evidence from a signing service** (schema: `signature-evidence`), signed by the service with a key it lists at its own domain (a JWS over the evidence's canonical hash), so whoever passes it on can't forge or alter it. It reports the `outcome` (`completed`, `declined`, `voided`, or `expired`) and whether it's a `test`; test evidence completes only a test request. For each document, the uploaded, pre-signing, and sealed files' hashes and how it was prepared; for each signer, how they were authenticated, when they consented (to which disclosure, or under which standing consent), signed or declined (with a reason and any E-SIGN withdrawal), any native signatures, and attachment hashes. A signer's `personId` is what the requester told the service; the service identified the signer its own way, and only a native signature ties a signature to the person's own key. It also gives the seal over the completed file (for example PAdES with an RFC 3161 timestamp) and when it was applied; and the audit trail as the head of a hash chain. The router accepts it only if the service's signature verifies, every signer who hasn't declined (where a decline ends only their part) signed, every pre-signing hash is the request's, every signer consented to the request's disclosure, sequential signers signed in order, and any native signature verifies.
- **Ending.** The request completes when every signer has signed every document they have fields on; the provider gets `documents.signed` with the signatures or the evidence. A signer declining (with a reason) ends it for everyone or only for that signer, as `onDecline` says; the provider is told which (`signature.declined`, `endsFor`), and under `ends_for_signer` the request completes when everyone else has signed, listing who declined. A signer who wants paper withdraws E-SIGN consent as they decline: through `decline_signature`, with their signed `revocation` of it (`withdrawal`); or as recorded by the signing service in its signed evidence, with its time (`esignWithdrawnAt`). Either way the person's E-SIGN consents with that provider end, the provider is also told `consent.revoked` (kind `esign`, source `signing_service`), and nothing more is signed or delivered to them electronically until they consent again. The provider can void it, and nothing is signed after it expires.

A provider's profile says whether it takes native signatures and which signing services' evidence it accepts (`features.signatures`); registries filter discovery by them (`find_providers` with `feature`), and the router refuses evidence from a service a profile doesn't list when it lists any.

The reference router implements it (`requestSignatures`, `consentToEsign`, `signDocument`, `receiveSignatureEvidence`, `declineSignature`, `voidSignatureRequest`); `test/signing.test.ts` exercises it.

## 14. Routing

The reference router (`src/protocol/router.ts`):

1. matches each provider's public profile and products
2. requires an active license or exemption in the property's state, following network relationships where a principal delivers to its agents
3. applies capacity and the routing mode; matched requests prefer the most prompt providers (a provider with no record yet is tried first for its first three requests, and equals take turns), and open requests go to every provider that qualifies
4. delivers by signed webhook with retries, then falls back to email or SMS
5. tracks the provider's own acknowledgment and response commitments in **business time** when its profile publishes hours (a 30-minute commitment made Friday night falls due Monday morning), emitting `response.overdue` on a miss; no commitment falls after the request's `respondBy`, when the request expires
6. accepts responses from any channel, checking relationships, employment, and licenses
7. measures promptness from the same events

A publisher's ranking, pricing, and exclusivity rules sit on top, privately.


### Insurance distribution

Carriers rarely sell straight to every agency. A carrier gives a **managing general agent** delegated authority (`delegated_authority`, with its lines and whether it may quote, underwrite, and bind), the MGA or a **wholesale broker** lets retail agencies sell under its appointment (`producer_agreement`), agencies belong to **agency networks** (`network_membership`), and carriers still appoint agencies directly (`carrier_appointment`). A response quoting for a carrier names the carrier (`onBehalfOf`) and the intermediaries in order (`chain`); every hop from the carrier to the responding provider must be an active relationship covering the vertical, state, product, and date, and binding needs bind authority at every hop (`chainIssues` in `src/protocol/relationships.ts`). Lenders' one-hop approvals use the same check. An agent represents the carrier; an **insurance broker** represents the buyer (`provider.represents`), and a producer representing the buyer discloses how it's paid (`provider.compensation`: commission, fee, or both). A broker or MGA may hold its own license type (insurance broker, surplus lines broker, MGA) or a producer license.
## 15. What belongs where

| Layer | Test | Lender examples |
| --- | --- | --- |
| **Protocol** (public, interoperable) | Does another party need it to work with this provider, or is it a promise to shoppers? | What it accepts; delivery endpoint; response channels; commitments; relationships |
| **Publisher policy** (private) | Is it one publisher's business rule? | Ranking, exclusivity, lead and transfer pricing, how many providers get a request |
| **App layer** (private) | Is it how one organization runs its own inbox? | Which loan officer is notified, SMS or email, quiet hours, digests, auto-respond rules, templates, who confirms email drafts |

App-layer settings should still use the protocol's vocabulary, protocol event types and field-dictionary conditions, so they can move into the protocol or another system without translation. See the non-normative example in `examples/app-layer/lender-settings.json`.

## 16. Roles and access

Each operation names the roles that may call it and the scope it needs (`OPERATION_ACCESS`):

| Role | Acts for | Examples |
| --- | --- | --- |
| `shopper` | The person, or an agent with their authorization | search, apply, fulfil conditions, accept a lock, revoke consent |
| `provider` | A lender, bank, insurer, broker, or agency | respond to quote requests, open and review conditions, confirm deletion |
| `publisher` | A shopping service for personal finance products, or a registry | search, send quote requests, maintain provider profiles, publish records |
| `participant` | A party to a shopper's transaction: a real estate agent, a settlement agent, a closing attorney | see the milestones, letters, contract, and documents the buyers granted it |

Scopes: `finance:read`, `finance:apply`, `finance:sign`, `finance:participate`, `finance:lock`, `finance:message`, `finance:respond`, `finance:underwrite`, `finance:profile`, `finance:privacy`, `finance:publish`, `finance:audit`.

There's no regulator or auditor role. A lender's compliance staff act as the `provider`, under `finance:audit` alone, which reads the lender's audit trail and exports exam packages and does nothing else. A regulator gets a signed exam package from the lender when it asks, and never a connection of its own (section 9, "Audit and examination"). Registry reads need no credentials. Servers also check **ownership**: a shopper's agent acts only for its household, and a provider only on applications sent to it. Missing credentials are `401 protocol.unauthorized`; the wrong role, scope, or owner is `403 protocol.forbidden`.

## 17. Withdrawing consent and deletion

The person can withdraw a data-sharing consent at any time with a signed `revocation` mandate naming it (`revoke_consent`); the person needn't be present, so an agent can deliver it. From then on, nothing more can be shared on that application, and the withdrawn consent is refused anywhere it's presented. The application records when deletion is due (45 days by default, the protocol's own choice and not a legal deadline; the applicable law sets the real one). The provider confirms deletion (`confirm_deletion`), listing anything it keeps and the legal basis (`legal_retention`, `legal_hold`, `regulatory_reporting`), such as an adverse action notice it must retain.

## 18. Security and privacy

- Scenarios are anonymous and strict: identity fields are rejected.
- Household data is shared only under consent, only the fields named, only with the provider named.
- `x-sensitivity` in the JSON Schema marks personal and sensitive fields so agents can keep them out of logs and model context.
- Signatures are algorithm-agile (section 11a): the records that would matter most if ES256 were ever broken (published records, the registry index, letters, wire instructions) can carry an ML-DSA signature beside the ES256 one, and a signer can require it.
- A mandate is signed with a key held by the person (a passkey on their device, or a wallet), never by the agent or the publisher acting as the person; or a host attests, as itself and labelled `host_attested`, to what the person did in its session. The enroller vouches for each person key with a signed, revocable binding, and the person is told whenever their keys change or a host records a consent for them (section 6).

## 19. Conformance

`test/flow.test.ts` runs the full mortgage flow against the reference provider (`src/protocol/reference.ts`). `test/routing.test.ts` routes requests to fake lenders and agencies through the reference router: signed delivery, retries and fallback, deadlines, responses from API, portal, and email, relationships, and franchise networks. `test/registry.test.ts` publishes signed records to the reference registry and checks what it refuses, its history, and that a mirror can verify every revision.

## Open items

- **SD-JWT VC** selective disclosure for mandates. The current format is the plain-JWS subset.
- **RFC 9421 verification** is built into the reference provider (`agentKeys`, checked by `verifyRequest`); a deployment can plug in its own instead (`verifyRequestSignature`). What isn't specified is how agents' keys are registered (see token issuance below).
- **Order, deposit, and insurance application operations.**
- **Token issuance and key distribution:** the reference implementation verifies roles, scopes, and signatures; tokens come from the OAuth 2.1 issuer the manifest names, and how agent and person keys are registered belongs to the sign-in layer (Poppy, OAuth).
- The full MISMO Loan Estimate and Closing Disclosure datasets are out of scope; the closing records (section 9) are under review.
- **A2A binding** details.
- **UCP:** UCP 2026-08-25 needs no central registration for a vendor namespace, so PFP is declared in UCP profiles as `org.personalfinanceprotocol.finance` (section 1). Recognition by UCP's maintainers, or a UCP extension for finance, remains to be discussed with them.
