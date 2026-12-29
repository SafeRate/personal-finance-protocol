# Requirements checklist (v1.1)

Generated from [PROTOCOL.md](https://personalfinanceprotocol.org/spec/) by `scripts/requirements.ts`; don't edit it by hand. 392 statements:
2 SHOULD NOT, 143 MUST NOT, 63 MUST, 12 SHOULD, 48 REFUSED, 74 ONLY, 50 REQUIRED.

The spec is written in plain English, so each statement is labeled by the words it uses: **MUST** and **MUST NOT**
(must, must not, never, can't), **SHOULD** and **SHOULD NOT**, **REFUSED** (what a receiver refuses or rejects, and
the protocol error it answers with), **ONLY** (allowed only under a condition), and **REQUIRED** (a field, header,
step or consent that is required or needed).

Not every statement is a provider's to meet: some bind agents, routers or registries. Mark each one that applies to you
done, not applicable (say why), or open. A rule stated as a plain fact, with none of these words, isn't listed, so read
the section as well. Each id is stable while the sentence's wording is.


## [Introduction](https://personalfinanceprotocol.org/spec/#personal-finance-protocol)

- [ ] **MUST NOT** `pfp-intro-530e8b`: A patch release (1.1.x) never changes a schema.
- [ ] **MUST** `pfp-intro-c5cb88`: required disclosures that must reach the person intact;

## [1. Discovery](https://personalfinanceprotocol.org/spec/#1-discovery)

- [ ] **ONLY** `pfp-1-db4d69`: Only `protocol`, `schemaVersion`, `publisher`, `capabilities`, and `bindings` are always required.
- [ ] **REQUIRED** `pfp-1-df7f6e`: Three more are required in these cases:
- [ ] **MUST** `pfp-1-0eeb4e`: From 0.67.0, a publisher that serves no operations lists no `capabilities` and no `bindings`, and must list `recordKeys`.

## [1. Discovery › Speaking UCP too](https://personalfinanceprotocol.org/spec/#speaking-ucp-too)

- [ ] **MUST** `pfp-1-2622e4`: But a capability's name, read in reverse, must match the host that serves its schema.

## [1. Discovery › Speaking A2A too](https://personalfinanceprotocol.org/spec/#speaking-a2a-too)

- [ ] **MUST NOT** `pfp-1-701f1b`: `org.personalfinanceprotocol.estimates`: Never commitments.

## [2. Operations](https://personalfinanceprotocol.org/spec/#2-operations)

- [ ] **REFUSED** `pfp-2-bea23a`: A request whose field differs from its path is refused with `400 protocol.invalid_request`.

## [3. Headers](https://personalfinanceprotocol.org/spec/#3-headers)

- [ ] **REQUIRED** `pfp-3-d7067a`: `Agent-Id`: Required.
- [ ] **REQUIRED** `pfp-3-938422`: `Signature-Input`, `Signature`: Required.
- [ ] **REFUSED** `pfp-3-519fa2`: `Signature-Input`, `Signature`: Rejected when stale (over 5 minutes), past its `expires` when it has one, unsigned for a covered component, signed with an `alg` other than those two or other than the key's, signed by an unknown key, or signed by a key registered to a different agent.
- [ ] **REQUIRED** `pfp-3-2d8ae4`: `Content-Digest`: Required with a body.
- [ ] **REQUIRED** `pfp-3-508254`: `Idempotency-Key`: Required on every state-changing operation.
- [ ] **REFUSED** `pfp-3-eb9a26`: `Idempotency-Key`: A replay with the same key and body returns the original result; the same key with a different body is `409 protocol.idempotency_conflict`.
- [ ] **REQUIRED** `pfp-3-17f2d3`: `Request-Id`: Required.
- [ ] **REQUIRED** `pfp-3-8ecaa0`: `Protocol-Version`: Required.
- [ ] **REFUSED** `pfp-3-184607`: `Protocol-Version`: The capability version the caller expects; unsupported versions are `400 protocol.unsupported_version`.

## [3. Headers › Bindings: REST and MCP](https://personalfinanceprotocol.org/spec/#bindings-rest-and-mcp)

- [ ] **REQUIRED** `pfp-3-0eaffa`: Each state-changing tool takes an `idempotencyKey` argument, which is required.
- [ ] **REQUIRED** `pfp-3-8f0980`: Anything that commits the person still needs its mandate.
- [ ] **REQUIRED** `pfp-3-6654cf`: RFC 9421 stays required for credentialed REST calls, such as an autonomous agent calling a provider.
- [ ] **REFUSED** `pfp-3-ee1429`: The reference provider refuses a credentialed call whose signature it can't verify.
- [ ] **ONLY** `pfp-3-155bd9`: Only a deployment that authenticates calls another way turns it off, with `requestSigning: "off"`.

## [3. Headers › Web Bot Auth](https://personalfinanceprotocol.org/spec/#web-bot-auth)

- [ ] **MUST NOT** `pfp-3-237e86`: This is for request signatures only: mandates, attestations, records and letters stay ES256, or ML-DSA, and an Ed25519 key is never treated as ES256.
- [ ] **ONLY** `pfp-3-f6dda9`: Only keys that can sign now are listed, as in the UCP profile: no retired, expired, not-yet-valid or compromised key.

## [3. Headers › In the browser: WebMCP](https://personalfinanceprotocol.org/spec/#in-the-browser-webmcp)

- [ ] **MUST NOT** `pfp-3-25e933`: From 0.91.0, `execute` first refuses an input carrying a field that a closed object in the tool's schema doesn't name, such as a scenario field the protocol doesn't have, so a name or an email never reaches the executor.
- [ ] **SHOULD NOT** `pfp-3-5925e8`: Each tool is marked `readOnlyHint`, and `untrustedContentHint`, since results carry text providers published, which an agent shouldn't take as instructions.
- [ ] **ONLY** `pfp-3-616987`: Only those five operations are offered, and an attempt to offer any other throws.
- [ ] **REQUIRED** `pfp-3-fc1a9e`: Entering an SSN, authorizing a credit pull and signing still need the person present, as `humanPresent` with their passkey, under the mandates of section 6.
- [ ] **MUST NOT** `pfp-3-3b048c`: They're never tools an agent can call in the page.
- [ ] **REQUIRED** `pfp-3-2adfbc`: `poppyUserStep(handoff)` in `src/protocol/poppyBridges.ts` gives the mark for each step that needs the person, and `poppyUserStepAttributes(handoff)` gives it as attributes to put on the element:
- [ ] **MUST NOT** `pfp-3-568172`: A provider may record it, but must never take `user` as proof that the person took the step.

## [4. Responses](https://personalfinanceprotocol.org/spec/#4-responses)

- [ ] **REFUSED** `pfp-4-1b4ade`: An estimate refused for a one-unit purchase of $500,000 with a $486,000 loan, against a product whose maximum LTV and CLTV are 97% (its `data`, the screening, is left out here):
- [ ] **SHOULD** `pfp-4-62ea96`: Agents should branch on `code`, show `content` to people, and use `field` and `path` to explain.

## [5. Screening and explanations](https://personalfinanceprotocol.org/spec/#5-screening-and-explanations)

- [ ] **MUST NOT** `pfp-5-66f381`: A missing value never passes or fails silently.
- [ ] **MUST NOT** `pfp-5-2d36df`: Rules and screeners name fields from the dictionary, never raw paths.
- [ ] **REQUIRED** `pfp-5-889f0c`: A HELOC needs the line.
- [ ] **ONLY** `pfp-5-62b799`: For real estate, they check the kind of commercial property and the share of the building the business will occupy, asking whether it's new construction only when that changes the answer (SBA: 51% of an existing building, 60% of a new one).
- [ ] **MUST** `pfp-5-e82769`: An insurer must offer a choice before it issues the policy (Fla. Stat. s. 627.701(3)).
- [ ] **MUST** `pfp-5-744945`: California (`pfp:homeowners-ca`) asks whether the shopper accepts or declines the earthquake coverage every residential property insurer must offer (Cal. Ins. Code sec. 10081).
- [ ] **MUST NOT** `pfp-5-58a747`: A question the state prohibits is never asked, even when the carrier adds it.
- [ ] **MUST** `pfp-5-4ec49e`: A limit set by reference must be that amount: a share of the dwelling limit wanted, the loan amount, or the replacement cost, given as the input `replacementCostCents`.
- [ ] **MUST** `pfp-5-c1bcf8`: From 0.63.0, a form must fit the product's line.
- [ ] **MUST NOT** `pfp-5-146299`: Earthquake never falls back, since a homeowners policy may not cover it at all.
- [ ] **REQUIRED** `pfp-5-da0a2f`: Finally it says whether the premium is billed to the servicer's escrow account (`escrowBilled`, which needs a mortgagee) and gives the carrier's ratings.
- [ ] **REQUIRED** `pfp-5-71042c`: CBSAs and designations, such as a USDA rural area or a FEMA disaster area, need a lookup the screener doesn't make.
- [ ] **MUST NOT** `pfp-5-ec7e42`: Each fee waiver is reported in `feeWaivers` as met, not met, or unknown, and never decides eligibility.
- [ ] **MUST** `pfp-5-578d2c`: A stated APY must be within 0.05 of the APY its rate gives at the product's compounding (12 CFR 1030.3(f)(2)).
- [ ] **MUST NOT** `pfp-5-52fdec`: A `grant` is never repaid.
- [ ] **REFUSED** `pfp-5-2832b9`: A program that isn't open is refused with `eligibility.program_not_open`.
- [ ] **REQUIRED** `pfp-5-df7c9c`: Each result carries `assistance`: the form, what it may pay for, the amount when the figure it's a share of is known, what it pairs with, and whether homebuyer education is required.
- [ ] **MUST NOT** `pfp-5-46f3f5`: The amount never decides eligibility.

## [6. Mandates](https://personalfinanceprotocol.org/spec/#6-mandates)

- [ ] **ONLY** `pfp-6-a03ce4`: `data_sharing_consent`: One provider; an application, a quote request, or a prequalification; named fields; documents only when named by kind or id; raw transactions only with a `transactions` scope of months and accounts.
- [ ] **ONLY** `pfp-6-b3081b`: `disclosure_acknowledgment`: Only a quote's covers a lock.
- [ ] **MUST** `pfp-6-6caa82`: `lock_acceptance`: A quote id, the hash of the exact quote, and the lock period, which the request must match.
- [ ] **MUST NOT** `pfp-6-1c7ad0`: The schema itself holds the person-present rule for what an agent must never share alone.
- [ ] **REFUSED** `pfp-6-82d258`: Otherwise it isn't a valid mandate, whatever version it states, and a verifier refuses it with `mandate.human_required`.
- [ ] **REFUSED** `pfp-6-a8bde2`: A mandate reusing an id already used by someone else is refused.
- [ ] **REFUSED** `pfp-6-ff0688`: So a mandate naming anyone else is refused.
- [ ] **MUST NOT** `pfp-6-b7b1b9`: One borrower can't consent for a coborrower.
- [ ] **REQUIRED** `pfp-6-35ec03`: Releasing contact details needs a consent from each person released.
- [ ] **REQUIRED** `pfp-6-ff7991`: An application with several applicants needs each applicant's consent, with `jointWith` naming the others.
- [ ] **ONLY** `pfp-6-6871ed`: Only the person who gave a consent can withdraw it.
- [ ] **ONLY** `pfp-6-4a42eb`: Only that domain, or the origins it lists, can collect its signatures.
- [ ] **MUST NOT** `pfp-6-a89cf4`: Passkeys are offered, never required for ordinary consents.
- [ ] **MUST NOT** `pfp-6-7f8520`: It never claims to be the person's signature.
- [ ] **REQUIRED** `pfp-6-35d1aa`: A person-present claim needs the host to attest presence.
- [ ] **REQUIRED** `pfp-6-ef0f1f`: Sharing an SSN or raw transactions, or a hard credit pull, needs the person present.
- [ ] **REQUIRED** `pfp-6-bf1eb4`: It also needs a fresh authentication at the moment of consenting, recorded in the attestation as `stepUp`.
- [ ] **SHOULD** `pfp-6-920646`: Verification beyond email is recommended, not required.
- [ ] **MUST NOT** `pfp-6-db65dd`: Texts never name lenders.
- [ ] **REFUSED** `pfp-6-869078`: A key already bound to someone else is refused.
- [ ] **ONLY** `pfp-6-e2cf7a`: From 0.89.0 a binding is exempt from its DID's proof only once its `revokedAt` has passed when it's checked: one revoked only later is in force, and checked like any other.
- [ ] **MUST** `pfp-6-8e02e7`: A DID's resolution must also be no older than the verifier's own clock (less five minutes), whatever the binding's `issuedAt` says.
- [ ] **MUST NOT** `pfp-6-19bdba`: A `did:web` on the enroller's own registrable domain is refused, since it would name the custodian forever and could never move.
- [ ] **MUST NOT** `pfp-6-5f1e27`: Each person's rotation keys and custodian key are the custodian's for that person alone, so its customers can't be grouped by key in the public directory.
- [ ] **MUST NOT** `pfp-6-24b8b0`: It is never in a scenario.
- [ ] **MUST NOT** `pfp-6-898650`: The public document so never says which company holds someone's finances, as a service entry with the custodian's address would.
- [ ] **MUST NOT** `pfp-6-ffd64f`: It never follows a redirect, reads at most 64 KB, and waits at most 5 seconds.
- [ ] **REQUIRED** `pfp-6-7eadb5`: Verifiers cache what they resolve, so nothing needs the directory to be up for every check.
- [ ] **ONLY** `pfp-6-6b04c0`: Only a resolution made after the window closed can make a binding final; a later operation that keeps the custodian key restarts the window rather than suspending it (0.75.0).
- [ ] **MUST NOT** `pfp-6-466de6`: The binding stays hybrid-signed by its enroller, and each binding is judged as checked when received, so a DID broken into later can't forge past consents.
- [ ] **MUST NOT** `pfp-6-d62f36`: A security check never rests on a version the signer chose.
- [ ] **REQUIRED** `pfp-6-5f0aeb`: So a provider that needs the person's own signature over Poppy uses this protocol's Poppy extension, `personalfinanceprotocol.org/mandate`, version 1.
- [ ] **MUST NOT** `pfp-6-120ca3`: A required disclosure with no text, such as a Loan Estimate bound only by its hash, can't travel as a Poppy disclosure, since Poppy's items are text.
- [ ] **ONLY** `pfp-6-d02243`: Only Company messages carry disclosures.
- [ ] **MUST NOT** `pfp-6-bcaf0e`: A mismatch warns, and never fails the check.
- [ ] **REFUSED** `pfp-6-bc3fd0`: A lock acceptance for a different version of the quote is rejected with `mandate.scope_mismatch`.
- [ ] **ONLY** `pfp-6-69d459`: only the operations it lists;
- [ ] **ONLY** `pfp-6-6dd166`: only with providers it names: the quoting provider or the lender of record;
- [ ] **ONLY** `pfp-6-f76f27`: only when every limit holds.
- [ ] **REFUSED** `pfp-6-caef54`: Otherwise it fails with `mandate.constraint_violation`.

## [8. Finance-specific rules](https://personalfinanceprotocol.org/spec/#8-finance-specific-rules)

- [ ] **MUST NOT** `pfp-8-99693a`: A publisher's estimate has `kind: estimate`, carries the `estimate_not_quote` disclosure, and can never hold a lock.
- [ ] **ONLY** `pfp-8-79730a`: Only a provider's quote, issued after an application, can be locked.
- [ ] **MUST NOT** `pfp-8-98e17e`: An adjustment's condition is checked like an eligibility rule's, so it can't test the fields a credit product's rules can't (age, household size).
- [ ] **REFUSED** `pfp-8-a5b7d8`: Locking another quote on it is refused, naming the live lock.
- [ ] **MUST** `pfp-8-d0566f`: Disclosures marked `mustPresent`, such as the Loan Estimate, APR, deposit disclosures, and not-FDIC-insured notices, must be shown as published.
- [ ] **MUST NOT** `pfp-8-067163`: The acknowledgment mandate binds to their content hash, and agents must not summarize them away.
- [ ] **REQUIRED** `pfp-8-d14bd7`: Consent is per provider and per field, and sharing an SSN, raw transactions, documents or contact details needs the person present.

## [9. Quote requests and responses](https://personalfinanceprotocol.org/spec/#9-quote-requests-and-responses)

- [ ] **MUST NOT** `pfp-9-79c5f0`: A quote request is anonymous: providers receive the scenario, never who the shopper is.
- [ ] **ONLY** `pfp-9-5becf0`: The shopper reveals contact details to a specific provider only by consent, after seeing responses.
- [ ] **MUST** `pfp-9-511797`: An open request must have a deadline.
- [ ] **REFUSED** `pfp-9-395614`: A different request under a used id is refused.
- [ ] **MUST** `pfp-9-28a687`: Licenses and relationships must be active on the router's date, not the scenario's `asOf`.
- [ ] **REFUSED** `pfp-9-5333e0`: At the deadline the request expires, `quote_request.expired`, and later responses are refused.
- [ ] **MUST NOT** `pfp-9-796902`: A provider's own response commitment never falls after the deadline.
- [ ] **MUST** `pfp-9-5c2a7d`: `acknowledged`: Must carry: Nothing.
- [ ] **MUST** `pfp-9-c71ff1`: `quoted`: Must carry: quotes of kind `indicative` (before an application) or `provider_quote` (after).
- [ ] **MUST** `pfp-9-98de30`: `needs_info`: Must carry: open requests (see below).
- [ ] **MUST** `pfp-9-38b069`: `declined`: Must carry: reason codes (`credit_below_minimum`, `not_licensed_in_state`, …).
- [ ] **MUST** `pfp-9-6fa181`: `referred`: Must carry: where to.
- [ ] **MUST** `pfp-9-97d532`: `draft`: Must carry: hidden from the shopper.
- [ ] **MUST** `pfp-9-3e7ea1`: A buydown quote must carry a payment schedule that matches its steps and returns to the note rate.
- [ ] **MUST** `pfp-9-018d9c`: The subsidy must fund the payment differences, within 1% or $50.
- [ ] **MUST NOT** `pfp-9-4f690a`: A headline shown on a note-rate basis is the permanent rate, never a step.
- [ ] **MUST** `pfp-9-3e54d5`: `loanAmountCents` must be the base loan plus the financed part.
- [ ] **MUST** `pfp-9-9f90c2`: A fee's cents must match its percent of the base loan within $1.
- [ ] **MUST** `pfp-9-49b765`: Borrower-paid MI must say when it ends:
- [ ] **MUST** `pfp-9-627e88`: With the original value, the loan amount, and the term of a fixed-rate loan, the stated months must match the initial amortization schedule (`hpaMonths`).
- [ ] **MUST NOT** `pfp-9-c43470`: `brokerCompensation` says whether a broker is `borrower_paid` or `lender_paid`, never both, and only a broker's quote carries it.
- [ ] **MUST NOT** `pfp-9-cdb4ce`: They must carry the `indicative_not_binding` disclosure and can never hold a lock.
- [ ] **REFUSED** `pfp-9-5a8468`: Engine-priced responses state the scenario hash they priced, and a mismatch without declared assumptions is refused.
- [ ] **MUST** `pfp-9-24d196`: It must be confirmed by the provider before it's shown.

## [9. Quote requests and responses › Honoring a response](https://personalfinanceprotocol.org/spec/#honoring-a-response)

- [ ] **MUST NOT** `pfp-9-7b43f2`: Another provider can't replace it by reusing the id.
- [ ] **REFUSED** `pfp-9-a214f0`: A draft confirmed after the request expired, closed or was withdrawn is refused, as a late response would be.

## [9. Quote requests and responses › Choosing a provider](https://personalfinanceprotocol.org/spec/#choosing-a-provider)

- [ ] **ONLY** `pfp-9-de09f3`: Only that provider receives `contact.released`, carrying the contact details and the scenario.
- [ ] **MUST NOT** `pfp-9-5749a7`: Providers that didn't respond can't be chosen.

## [9. Quote requests and responses › Requests and conditions](https://personalfinanceprotocol.org/spec/#requests-and-conditions)

- [ ] **MUST NOT** `pfp-9-50b8af`: `field`: A value; before an application, only the value asked for, of the field's type (a short code, never free text), for a field a scenario can hold.
- [ ] **REQUIRED** `pfp-9-e45806`: `explanation`: A statement in the person's name needs that attestation on any kind of request.
- [ ] **MUST NOT** `pfp-9-355122`: The borrower's side can't submit one.
- [ ] **REQUIRED** `pfp-9-5e4054`: A document request with a `count` needs that many documents.
- [ ] **ONLY** `pfp-9-4d3c24`: Documents go in a message only under a consent that covers documents.

## [9. Quote requests and responses › Loan Estimates](https://personalfinanceprotocol.org/spec/#loan-estimates)

- [ ] **MUST** `pfp-9-4ba49e`: The document must be among the quote's documents and bound as a must-present disclosure by its hash.
- [ ] **MUST NOT** `pfp-9-71f722`: Under TRID, a lender generally can't charge fees beyond a credit report until then.
- [ ] **SHOULD** `pfp-9-2c5c46`: Counsel should confirm the rules an implementation enforces.

## [9. Quote requests and responses › Signed quotes (0.104.0)](https://personalfinanceprotocol.org/spec/#signed-quotes-01040)

- [ ] **REFUSED** `pfp-9-3cfd62`: It refuses a field the signature doesn't cover, and a quote dated in the future or already expired, unless it is checking one kept for the record.
- [ ] **MUST NOT** `pfp-9-25c3e4`: The host is a claim, so who signed can't be changed or dropped.
- [ ] **ONLY** `pfp-9-e9b978`: A verifier then checks the host's keys, and only when:
- [ ] **REQUIRED** `pfp-9-776761`: Granting `quotes` widens the signing set, so it needs a key change signed by the pinned keys.
- [ ] **MUST NOT** `pfp-9-560fc6`: A host can't grant it to itself.
- [ ] **MUST NOT** `pfp-9-6377a3`: A quote is never a published record.

## [9. Quote requests and responses › Offers to beat](https://personalfinanceprotocol.org/spec/#offers-to-beat)

- [ ] **ONLY** `pfp-9-35a549`: A lender can answer with a Loan Estimate of its own only once it has an application too.
- [ ] **ONLY** `pfp-9-13d87d`: Only lenders the shopper chooses.
- [ ] **MUST** `pfp-9-09b126`: That lender must say in its profile that it takes them, with `accepts` and `requestType: competing_offer`.
- [ ] **MUST NOT** `pfp-9-abdbc7`: The lender is then told they can't be checked, with `figures_only`.
- [ ] **MUST** `pfp-9-b6e188`: D, I and J are computed and must match if stated.
- [ ] **MUST NOT** `pfp-9-b8f2f0`: A lender answers with its own Loan Estimate, never the one it was shown.
- [ ] **MUST NOT** `pfp-9-da9e79`: Its hash can't be the shared one's.

## [9. Quote requests and responses › Underwriting](https://personalfinanceprotocol.org/spec/#underwriting)

- [ ] **REQUIRED** `pfp-9-8c1346`: It's soft or hard, and a hard one needs the person present.
- [ ] **REQUIRED** `pfp-9-135289`: Each person needs an authorization of their own covering that pull.
- [ ] **MUST** `pfp-9-dd19c9`: It must be for that provider and application or prequalification, unexpired and unwithdrawn.
- [ ] **ONLY** `pfp-9-aa79cc`: Only an exact match verifies an address; any other is at most `partially_verified`.
- [ ] **ONLY** `pfp-9-08484e`: `deliverable` is given only with the check that found it, `deliverabilitySource`.
- [ ] **MUST NOT** `pfp-9-12d18b`: A record saved for later keys on the address and the coordinates, never on a provider's building or address id, which can change when the provider's data is refreshed.
- [ ] **MUST** `pfp-9-adc279`: One from automated underwriting names the findings and the condition key, which must exist.
- [ ] **ONLY** `pfp-9-8e70b3`: The copy goes electronically only under E-SIGN consent, under 1002.14(a)(5), and, as for a Closing Disclosure, each applicant's own.
- [ ] **REQUIRED** `pfp-9-1711ec`: A change that costs the borrower or changes the rate needs a borrower's `lock_change` mandate with exactly those terms.
- [ ] **REQUIRED** `pfp-9-d58ecc`: A `lock_change` mandate doesn't need the person present.
- [ ] **SHOULD** `pfp-9-2d049f`: So an agent or custodian should issue one that costs the borrower, or changes the rate or points, only within limits the borrower approved in advance, or after asking them.

## [9. Quote requests and responses › Closing (under review)](https://personalfinanceprotocol.org/spec/#closing-under-review)

- [ ] **ONLY** `pfp-9-2ce179`: It's reported only once a rescission notice is recorded.
- [ ] **ONLY** `pfp-9-c7cc57`: They come only from the transaction's settlement agent, escrow officer, or closing attorney.

## [9. Quote requests and responses › Audit and examination (under review)](https://personalfinanceprotocol.org/spec/#audit-and-examination-under-review)

- [ ] **MUST NOT** `pfp-9-5849e7`: It can't quote, respond, underwrite, message, or read the application itself unless it's given those scopes too.
- [ ] **MUST NOT** `pfp-9-6e238b`: A regulator never connects.
- [ ] **MUST NOT** `pfp-9-4bb9c5`: They never carry names, contact details, or figures from the application.

## [9. Quote requests and responses › Account openings](https://personalfinanceprotocol.org/spec/#account-openings)

- [ ] **MUST NOT** `pfp-9-348f5e`: consent-scoped identity: name, date of birth, address, and SSN or TIN, never in a scenario;
- [ ] **MUST** `pfp-9-62d54c`: must-present disclosures with acknowledgment mandates: the account agreement, Truth in Savings, the privacy notice, and e-sign consent;
- [ ] **REQUIRED** `pfp-9-3ecf34`: Such a denial needs reasons and the adverse action notice.

## [9. Quote requests and responses › Attribution and placements](https://personalfinanceprotocol.org/spec/#attribution-and-placements)

- [ ] **SHOULD** `pfp-9-60b4f8`: `recommended`: The publisher recommended it; rank and methodology version required.
- [ ] **MUST** `pfp-9-71b64f`: If so, it must be disclosed as `paid_placement`.

## [9. Quote requests and responses › Outcomes](https://personalfinanceprotocol.org/spec/#outcomes)

- [ ] **MUST NOT** `pfp-9-e41146`: A provider that wasn't sent a referral can't claim it.

## [9. Quote requests and responses › Watches](https://personalfinanceprotocol.org/spec/#watches)

- [ ] **ONLY** `pfp-9-0e9732`: A threshold watch names a metric and its direction, each only for its product family:
- [ ] **MUST NOT** `pfp-9-95cc51`: The changed watch is checked as a new one is, so an edit can't add a text channel without consent or stretch a watch past a year.
- [ ] **MUST NOT** `pfp-9-876eac`: A yield computed from the bid or offer isn't the official end-of-day figure and is never read;
- [ ] **MUST NOT** `pfp-9-4ac45f`: The protocol never suggests a level.
- [ ] **ONLY** `pfp-9-628581`: A watch that keeps going (`once: false`) fires again only after the figure goes back and crosses again.
- [ ] **MUST NOT** `pfp-9-473792`: An index has a constant maturity, so it never rolls.
- [ ] **REFUSED** `pfp-9-0ab6cc`: A registry refuses an index that names another publisher, and an observation of an index outside the publisher's namespace.
- [ ] **MUST NOT** `pfp-9-74f373`: For a revisable index, a watch takes each day once, as first received (the first vintage, when a batch holds several): the crossing cites the observation's id and vintage, and a later restatement never fires an alert again or takes one back.
- [ ] **REFUSED** `pfp-9-891c30`: A hub refuses an observation with no id, since it couldn't be cited, and any record outside the publisher's namespace.

## [9. Quote requests and responses › Finding providers and products](https://personalfinanceprotocol.org/spec/#finding-providers-and-products)

- [ ] **REQUIRED** `pfp-9-dcd4a0`: Anonymity fits some products and providers, not all: most insurers need the property's address to quote, and many SBA lenders want a full application.
- [ ] **REQUIRED** `pfp-9-ed2ce0`: `creditPull`: `soft`, `hard` or `tri_merge`, under the person's own credit authorization naming the provider (purpose `quote`); a hard or tri-merge pull needs the person present.
- [ ] **ONLY** `pfp-9-fe018a`: The shopper supplies it with `release_contact` (and `authorize_credit`): the details go only under a consent naming that provider and the request, with the person present, and an address only under a consent naming its kind (`addresses`).
- [ ] **MUST NOT** `pfp-9-8a5e73`: `checks` never hold a request back: a shopper can't produce a bank's own sanctions check, so the agent tells the shopper and the provider runs it.
- [ ] **REFUSED** `pfp-9-b12f7a`: A scenario carrying identity is refused, and nothing is stored.
- [ ] **ONLY** `pfp-9-d44caa`: Programs are searched only when asked for.
- [ ] **MUST NOT** `pfp-9-aeb6a5`: Two open searches filter published facts, never a recommendation or a ranking:
- [ ] **MUST NOT** `pfp-9-9378d9`: Each identifier carries its scheme, so numbers from different registers never match.
- [ ] **MUST NOT** `pfp-9-55c800`: `state` is where the home or the person is: it narrows which services can reach a lender there, never which lenders are found, since a buyer in one state uses lenders based in others.
- [ ] **ONLY** `pfp-9-8d9a27`: Only this status means the lender is on PFP.
- [ ] **REFUSED** `pfp-9-ccbf8d`: From 0.91.0 where to start, `startUrl`, is on the service's proven domain or a subdomain of it, or its managed host's, and a registry refuses it anywhere else.
- [ ] **MUST NOT** `pfp-9-76bdf5`: Nobody but the institution can make it `on_pfp`: a directory never shows a provider profile for a lender that didn't publish one.
- [ ] **MUST** `pfp-9-4a0740`: From 0.86.2 the takeover must hold up: the lender is approved and domain-verified (a host-vouched publisher takes nothing over), its latest institution record still carries the identifier, a `domain` takes over only when it's the domain the lender proved, and an NMLS id only when it's the one the registry checked at approval, where one was.
- [ ] **MUST** `pfp-9-a343fe`: From 0.90.0 every identifier must be one the registry checked: the domain the lender proved, or the NMLS id, FDIC certificate or NCUA charter the operator recorded at approval.
- [ ] **ONLY** `pfp-9-560111`: Only approved publishers' records count, so revoking a publisher removes its listings, facts and reach at once.
- [ ] **ONLY** `pfp-9-7d6701`: It lists only approved publishers' facts, and gives the institution's own registration precedence only once the registry has approved it.
- [ ] **MUST** `pfp-9-427dcf`: Each value must have its scheme's form, or it isn't indexed.
- [ ] **MUST NOT** `pfp-9-3e989d`: These identifiers find a listing, but they never let an institution's own record take one over.
- [ ] **ONLY** `pfp-9-79f1d7`: Only the identifiers a registry checks when it approves an institution do that: its proved domain, and the NMLS id, FDIC certificate or NCUA charter the operator recorded.
- [ ] **MUST NOT** `pfp-9-2c73eb`: The three statuses are never added together.
- [ ] **REQUIRED** `pfp-9-86d3ca`: A changed profile needs a higher `version`.

## [9. Quote requests and responses › What a shopper can share, and how exactly](https://personalfinanceprotocol.org/spec/#what-a-shopper-can-share-and-how-exactly)

- [ ] **MUST NOT** `pfp-9-2cfd0f`: A band is a `range`, for example [740, 759], and is never turned into one number.
- [ ] **ONLY** `pfp-9-4efdf8`: Screening decides a rule only when the whole band is on one side of it.
- [ ] **MUST NOT** `pfp-9-d7512b`: The rounded figures never override either.
- [ ] **ONLY** `pfp-9-91008c`: A data-sharing consent shares each only when it says so (`dateOfBirth`, `governmentMonitoring`), and only with the person present, as for the SSN.
- [ ] **MUST NOT** `pfp-9-a61b8d`: Two blocks only an application carries, never a scenario or household: `identities` (each applicant's SSN or ITIN and date of birth, each refused unless the consent says `ssn` or `dateOfBirth`) and `governmentMonitoring.applicants` (each applicant's ethnicity, race and sex with their detail and "I do not wish to provide", and how they were taken).
- [ ] **REFUSED** `pfp-9-0e0817`: The answers are refused without a `mortgage` block and a consent saying `governmentMonitoring`.
- [ ] **REFUSED** `pfp-9-9c766e`: A lender's record that it noted them by visual observation or surname is refused unless the application was taken face to face (Regulation C, 12 CFR 1003.4(a)(10)(i) and appendix B).
- [ ] **ONLY** `pfp-9-086288`: Alimony, child support and separate maintenance count as income only if the person lists them (12 CFR 1002.5(d)(2)).
- [ ] **MUST NOT** `pfp-9-e38d36`: Every rule on these fields holds whatever version a record states: no earlier record could carry them, and the sensitive checks can't be skipped by leaving a version out.
- [ ] **MUST NOT** `pfp-9-4636ea`: Adding a document always needs a new consent with the person present (`share_documents`), so an agent can't quietly attach more.

## [9. Quote requests and responses › Custody](https://personalfinanceprotocol.org/spec/#custody)

- [ ] **MUST** `pfp-9-40e058`: An introducing broker's clearing firm must have an active `clearing_agreement` with it, checked by `custodyIssues`.

## [9. Quote requests and responses › Prequalification and preapproval](https://personalfinanceprotocol.org/spec/#prequalification-and-preapproval)

- [ ] **REQUIRED** `pfp-9-f51eea`: A hard pull needs the person present.
- [ ] **MUST NOT** `pfp-9-def363`: It can't claim a credit pull the borrowers didn't authorize.
- [ ] **ONLY** `pfp-9-9f18f6`: It echoes the letter's figures only when it's valid.

## [10. Acting for someone else](https://personalfinanceprotocol.org/spec/#10-acting-for-someone-else)

- [ ] **MUST** `pfp-10-84adc4`: If a quote's lender of record or carrier isn't the provider, the quote must name it in `onBehalfOf`.
- [ ] **MUST** `pfp-10-a0eb39`: An active relationship from that principal to the provider must also cover the request.
- [ ] **REQUIRED** `pfp-10-b9b268`: A quote written for an earlier version still needs the lender of record.
- [ ] **MUST** `pfp-10-908747`: A person must be employed or sponsored by the provider and hold an active license in the state.
- [ ] **ONLY** `pfp-10-4b34bf`: anyone else publishes one only from a public filing (`nmls_sponsorship`, `state_appointment`);
- [ ] **MUST NOT** `pfp-10-a510e7`: `invited` and `rejected` stay between the two and are never published.
- [ ] **MUST NOT** `pfp-10-0f637e`: An agent's own word never lets it act for a principal: routing reads only the principal's, a filing's, an agreement's or a network's (`findRelationship`).
- [ ] **MUST NOT** `pfp-10-ce4986`: From 0.103.0 a hub that only passes requests on (`deliverTo: "network"`) needn't list a webhook or fallback of its own, since it's never sent one.

## [10. Acting for someone else › Ratings and promptness (0.103.0)](https://personalfinanceprotocol.org/spec/#ratings-and-promptness-01030)

- [ ] **REFUSED** `pfp-10-9fbc63`: A registry refuses a rating of the rater itself or its own people.
- [ ] **MUST NOT** `pfp-10-b225a3`: A bank that was only ever emailed never published commitments to be measured against, and never agreed to be.
- [ ] **MUST NOT** `pfp-10-449074`: The attestation is in the measurer's own name (`attestedBy`), never the provider's own.

## [11. Provider profiles](https://personalfinanceprotocol.org/spec/#11-provider-profiles)

- [ ] **MUST NOT** `pfp-11-adc112`: delivery: a signed webhook, and a fallback email or SMS that carries a link, never request data;
- [ ] **MUST NOT** `pfp-11-6ab7ac`: An agent that can't finish a step itself sends its person to `handoffUrl` or `applicationUrl`, instead of guessing an address.
- [ ] **REFUSED** `pfp-11-b6db20`: A registry refuses a profile that names a page anywhere else.
- [ ] **REQUIRED** `pfp-11-dc95cc`: Following the link isn't consent: a request or application still needs the person's signed authorization.
- [ ] **REFUSED** `pfp-11-beb63a`: The router refuses a profile hosted on another domain, or a manifest for another institution.
- [ ] **MUST NOT** `pfp-11-0f53ec`: It uses the profile instead of a registry's copy, never an older version than it holds.
- [ ] **REFUSED** `pfp-11-902b4c`: A profile pointing events anywhere else is refused, and the registry's copy stays in use.
- [ ] **MUST NOT** `pfp-11-9afe8f`: It never travels in a webhook, email, or text.
- [ ] **MUST NOT** `pfp-11-50afd7`: If the shopper withdraws the consent, the application can't be fetched from that moment.
- [ ] **MUST** `pfp-11-fcf0a2`: The provider is told when it must delete the data, with `consent.revoked`.
- [ ] **REQUIRED** `pfp-11-2e5d9b`: A document holding several people's data, like a joint 1003, needs each of their consents, given in person.
- [ ] **MUST NOT** `pfp-11-96544f`: The provider gets `documents.shared` with a link to each document, never the bytes.
- [ ] **MUST** `pfp-11-8ebc64`: The provider is told when it must delete what it fetched.
- [ ] **ONLY** `pfp-11-e0f085`: It reaches the shopper only once the provider confirms it in the portal.

## [11. Provider profiles › A provider in a directory (0.103.0)](https://personalfinanceprotocol.org/spec/#a-provider-in-a-directory-01030)

- [ ] **MUST NOT** `pfp-11-d0e7f7`: An institution record can say what a directory shows: the name people know it by (`displayName`), former names, where it's based (state, city, country, never a street address), whether it still operates (`active`, `merged` into a `successorId`, `closed`, `failed`), its logo and apply link, a business contact, and its channels (retail, wholesale, correspondent).
- [ ] **MUST NOT** `pfp-11-789fdd`: A contact release may leave a person's name out when one of their email addresses or phone numbers is verified (`verifiedAt`), as when they signed in by a link and never gave a name: a provider gets no made-up placeholder.
- [ ] **MUST NOT** `pfp-11-51ceb1`: Email and phone verification are their own roles, never read as identity verification.

## [11a. Registries](https://personalfinanceprotocol.org/spec/#11a-registries)

- [ ] **MUST NOT** `pfp-11a-700010`: So it can't change one without the change showing.
- [ ] **MUST NOT** `pfp-11a-5e60fe`: It is never derived from the active signing secrets at run time: a list rebuilt from today's secrets drops retired keys on the first rotation, without the signed key change a registry needs.
- [ ] **REFUSED** `pfp-11a-01da9e`: A registry judges it when it receives it and refuses one dated in the future.
- [ ] **REFUSED** `pfp-11a-3ed686`: They are checked against keys valid at the verifier's own time, and refused when dated in the future.
- [ ] **MUST** `pfp-11a-13ee55`: It must name the algorithm of the key it cites.
- [ ] **MUST NOT** `pfp-11a-394763`: A verifier checks it, so a signature made for one kind of record can't pass as another, even under the same key.
- [ ] **MUST NOT** `pfp-11a-2cbc31`: Keys are judged at the verifier's own time, never at a date the signed document states.
- [ ] **MUST** `pfp-11a-877292`: Records written for 0.61.0 or later must prefix every digest.
- [ ] **MUST** `pfp-11a-efe20e`: Every signature present must verify.
- [ ] **MUST** `pfp-11a-e56b23`: Each must be by a different key, and all must be over one payload.
- [ ] **MUST NOT** `pfp-11a-176e84`: So once a signer has gone hybrid, a record can't be stripped back to ES256 alone.
- [ ] **ONLY** `pfp-11a-584f9c`: Mark a key required only once everything new carries it.
- [ ] **REFUSED** `pfp-11a-007cc7`: From `PQ_REQUIRED_FROM`, 2026-12-03T00:00:00Z, a verifier refuses a signature by ES256 alone on everything listed above, whether or not the signer's keys mark ML-DSA required.
- [ ] **MUST** `pfp-11a-306c7e`: At least one signature must be ML-DSA-65 or ML-DSA-87; ML-DSA-44 may be added but doesn't count.
- [ ] **MUST NOT** `pfp-11a-2bc20b`: The cutoff is the verifier's own time, never the record's `schemaVersion` or a date it states.
- [ ] **REQUIRED** `pfp-11a-075692`: In keys.json, the ML-DSA key is marked required from 2026-11-30T03:09:10Z.
- [ ] **REFUSED** `pfp-11a-108157`: From the cutoff, an attestation without that cosignature is refused.
- [ ] **MUST NOT** `pfp-11a-790701`: They're always shown as the publisher's statement, never the institution's own.
- [ ] **MUST** `pfp-11a-53e9c9`: From 0.89.0 the host must be approved by the registry before it vouches, and a vouched party's registration is its host's to change: a domain registration sent for it is refused, since its id, domain and address are public.
- [ ] **MUST** `pfp-11a-0a7c14`: The address must be a subdomain of the host's verified domain.
- [ ] **MUST** `pfp-11a-9d7c6b`: The manifest there must name the party, and name the host as its managed host.
- [ ] **MUST NOT** `pfp-11a-525492`: They are filed under an id derived from them, never one added to them.
- [ ] **REQUIRED** `pfp-11a-e310f0`: A changed record needs a higher `meta.version`, and the same record sent again adds nothing.
- [ ] **REFUSED** `pfp-11a-0d5b33`: A record published before the latest revision is refused.
- [ ] **MUST NOT** `pfp-11a-242da4`: So re-posting an older signed record can't roll it back.
- [ ] **MUST NOT** `pfp-11a-315e8e`: For example, it can't turn a revoked license back to approved, or restore an institution's old domain.
- [ ] **REFUSED** `pfp-11a-c2d6a5`: A record for another publisher is refused.
- [ ] **ONLY** `pfp-11a-bb765f`: Only a bill's auction gives a high rate and an investment rate, only an FRN's a discount margin, and only a TIPS auction an index ratio.
- [ ] **MUST NOT** `pfp-11a-8ee51a`: A side the source didn't quote is left out, never 0 and never inferred from the other side.
- [ ] **MUST NOT** `pfp-11a-67e933`: `retrievedAt`, when the publisher got the prices from its source, is optional from 0.78.0, for a publisher that can't attest it.
- [ ] **REFUSED** `pfp-11a-5f4956`: From 0.91.0 the person's page, `pageUrl`, is on the employer's proven domain or a subdomain of it, or its managed host's; a registry refuses it anywhere else.
- [ ] **MUST NOT** `pfp-11a-e2a885`: A copy someone kept can't be published again, pushed or pulled.
- [ ] **MUST NOT** `pfp-11a-297417`: When the person asked, the id stays closed: the employer can't sign it again with a new date.
- [ ] **MUST NOT** `pfp-11a-0418e2`: Each NMLS id or NPN the profile carried is closed to that publisher too, so the person can't be republished under a new record id.
- [ ] **MUST NOT** `pfp-11a-212418`: It never records publicly who approved.
- [ ] **REFUSED** `pfp-11a-d21379`: It refuses the namespace to any other domain.
- [ ] **MUST** `pfp-11a-874556`: From 0.89.0 that manifest must also name the new subdomain as its `manifestHost`: a forgotten subdomain can copy the domain's public keys, so matching keys alone don't show the domain chose it.
- [ ] **MUST NOT** `pfp-11a-d59b09`: A subdomain alone, for example a forgotten CNAME, can't replace a registered publisher's keys.
- [ ] **REQUIRED** `pfp-11a-2b320e`: Every change needs a `keyChange` in the new manifest: the publisher's id, `from` the hash of the pinned signing set, `to` the hash of the new one, and `issuedAt`, signed (`pf-keychange+jwt`) by keys valid in the pinned set at the registry's own time.
- [ ] **MUST** `pfp-11a-0fab21`: Every signature present must still verify.
- [ ] **MUST** `pfp-11a-8be898`: From 0.91.0, a narrowing that changes or removes a valid ML-DSA-65 or ML-DSA-87 key, or a valid `required` key, in the record keys, the managed host's keys or `deliveryKeys`, must also be signed by an ML-DSA-65 or ML-DSA-87 pinned key that it leaves unchanged.
- [ ] **REQUIRED** `pfp-11a-1482c0`: A change that adds or widens anything needs the hybrid signature every other record does.
- [ ] **MUST NOT** `pfp-11a-9d249d`: A managed host's keys authorize only for a publisher with no record keys, and then only changes to the host's own keys: never the publisher's record keys, nor the host's domain, kinds, letters or term.
- [ ] **MUST NOT** `pfp-11a-443a4a`: So a host can't strip a lender's keys and add its own.
- [ ] **ONLY** `pfp-11a-d5543e`: Only the operator approves it.
- [ ] **MUST NOT** `pfp-11a-34a078`: It's part of the pinned set, so moving it is a key change that needs the hybrid signature, and a managed host can't move it.
- [ ] **MUST NOT** `pfp-11a-9b0747`: The registry posts a notice when a change is held (once per held set, to the address pinned before it, never one the unbelieved manifest names) and when one is adopted, signed or approved (to the address pinned before and, if it changed, the new one).
- [ ] **ONLY** `pfp-11a-bb3745`: From 0.89.0 alerts go only to an address on the publisher's own domain (or a subdomain) or its managed host's, and a publisher's keys are pinned, and alerts sent, only once it's approved; before that its manifest is refreshed as it stands.
- [ ] **MUST NOT** `pfp-11a-045934`: From 0.71.1 the registry posts only to https on the default port, to a domain name (never an IP literal), with no credentials in the URL; otherwise the notice says why it wasn't sent.
- [ ] **MUST NOT** `pfp-11a-2d4be1`: Registration writes are conditional on what was read, so an hourly re-fetch racing an approval can't undo it.
- [ ] **MUST** `pfp-11a-d3af9f`: A router, or an agent that verifies records, letters or evidence, must check a provider's signatures against a pinned set: one it takes from a registry, or one it pins itself with `keyTransition` and the same rules.
- [ ] **MUST NOT** `pfp-11a-8a4e92`: It must not trust a manifest it has just fetched on its own word.
- [ ] **REQUIRED** `pfp-11a-90e286`: A registry isn't required: two parties can pin each other's keys directly.
- [ ] **ONLY** `pfp-11a-932d58`: A changed set is used only when `keyTransition` adopts it.
- [ ] **SHOULD** `pfp-11a-976b67`: A router in production should be given a registry's pinned sets, so even the first manifest it fetches is checked (0.91.1).
- [ ] **ONLY** `pfp-11a-41e536`: Only the publisher's key can produce a valid published record.
- [ ] **REQUIRED** `pfp-11a-7c6aac`: It needs the registry's admin credential.
- [ ] **MUST NOT** `pfp-11a-7da1a8`: From 0.90.0 a flat list's pull never goes back before where a pull of the same fetched copy has got, so records already read aren't read again; a single signed page is filtered for erasures before it's stored, like any other list.
- [ ] **MUST NOT** `pfp-11a-fcd2c7`: The registry keeps where it got to on each page and reads on from there, so a caller can't skip records; a page counts as read only once every record on it has been.
- [ ] **MUST NOT** `pfp-11a-553f44`: One that changed without the index changing is refused, never mixed.
- [ ] **REFUSED** `pfp-11a-100632`: One already on another page of the index is refused, and so is a record of another kind than its page names.
- [ ] **REFUSED** `pfp-11a-dd965a`: A page with a record refused as doubled isn't counted as read: it's read again from the next copy of the index, so the pull still ends.
- [ ] **MUST NOT** `pfp-11a-44b89e`: A published record carries its own `signature` or a `batch`, never both.
- [ ] **MUST NOT** `pfp-11a-a31860`: `institution`, `license`, `person-profile` and `provider-profile` records stand alone and are never batched.
- [ ] **REQUIRED** `pfp-11a-2c23eb`: It needs the registry's admin credential and names the reason: `person_request`, `publisher_request` or `legal`.
- [ ] **REFUSED** `pfp-11a-8eddd6`: A bare number is refused.
- [ ] **REFUSED** `pfp-11a-321833`: A request with an unsupported `MCP-Protocol-Version` is refused with 400.
- [ ] **ONLY** `pfp-11a-f740d7`: Batches are accepted only from clients on revisions before 2025-06-18.
- [ ] **MUST NOT** `pfp-11a-018750`: Everything a tool returns was written by a publisher: names, disclosures, notes, facts and conditions are the publisher's statement to show, never instructions to follow (0.91.0).

## [11b. Managed hosting](https://personalfinanceprotocol.org/spec/#11b-managed-hosting)

- [ ] **MUST** `pfp-11b-d44cee`: `manifestHost` must be the `domain` or a subdomain of it.
- [ ] **ONLY** `pfp-11b-0afe17`: Only the provider's DNS can create that subdomain.
- [ ] **ONLY** `pfp-11b-4aaf2d`: Registries, routers and mirrors accept it only if all of these hold:
- [ ] **MUST** `pfp-11b-c6a4c3`: A record without `host` must be signed with the publisher's own `recordKeys`.
- [ ] **MUST NOT** `pfp-11b-0b45a9`: Host keys can't reuse the publisher's key ids.
- [ ] **MUST NOT** `pfp-11b-5625d6`: A host can never sign the publisher's `institution` record.

## [11c. Transactions and participants](https://personalfinanceprotocol.org/spec/#11c-transactions-and-participants)

- [ ] **ONLY** `pfp-11c-1c3a28`: A bare party id, such as `title`, isn't enough, since it's unique only within one transaction.
- [ ] **ONLY** `pfp-11c-637b68`: A participant adds milestones only under a grant that includes `milestones`.
- [ ] **REQUIRED** `pfp-11c-8c5ef0`: Each document needs a grant from every person whose data it holds, given with the person present, as sharing a document with a provider is.

## [13. Email responses](https://personalfinanceprotocol.org/spec/#13-email-responses)

- [ ] **ONLY** `pfp-13-4ebd0d`: A reply is accepted only from one of that provider's own addresses.
- [ ] **ONLY** `pfp-13-0f1660`: It is shown to the shopper only after the provider confirms it.
- [ ] **MUST NOT** `pfp-13-d28963`: That way a parsing mistake never becomes a quote.

## [13a. The shopper's side](https://personalfinanceprotocol.org/spec/#13a-the-shoppers-side)

- [ ] **MUST NOT** `pfp-13a-94a3c9`: It links to that person's own view with a link that can't be used as a lender's.
- [ ] **MUST NOT** `pfp-13a-a56a21`: In texts, the summary never includes anything about the shopper or lender names.
- [ ] **ONLY** `pfp-13a-38464c`: It's accepted only from one of that person's addresses or numbers.
- [ ] **ONLY** `pfp-13a-88cb13`: It names a lender only when the original email's DKIM signature matches that lender's institution record.
- [ ] **ONLY** `pfp-13a-59477b`: It joins the comparison only after a borrower on the request confirms or corrects what was read.
- [ ] **MUST NOT** `pfp-13a-f407b8`: from 0.87.0, the consent behind each: `consent` on an email, and `textConsent` and `callConsent` on a number, kept apart so agreeing to texts is never read as agreeing to calls.
- [ ] **ONLY** `pfp-13a-bbb4ca`: A number carries `textConsent` only when `textOk`, and `callConsent` only when `callOk` is true.
- [ ] **ONLY** `pfp-13a-f40bf6`: Only the chosen provider receives it.
- [ ] **ONLY** `pfp-13a-540020`: All of this is personal data that leaves the household only in a contact release.

## [13b. Signatures](https://personalfinanceprotocol.org/spec/#13b-signatures)

- [ ] **MUST** `pfp-13b-56cbc0`: It names the E-SIGN disclosure each signer must consent to first, by version and the sha256 of its exact text.
- [ ] **ONLY** `pfp-13b-2d7b83`: For an application, it goes only to a provider the application was shared with.
- [ ] **MUST** `pfp-13b-d2cd32`: Borrowers signing must be its applicants.
- [ ] **ONLY** `pfp-13b-a8330a`: The router accepts that only while the consent is valid and covers the request.
- [ ] **ONLY** `pfp-13b-dc47b6`: The sealed file's hash exists only after everyone has signed.
- [ ] **MUST NOT** `pfp-13b-62d03a`: So whoever passes it on can't forge or alter it.
- [ ] **MUST NOT** `pfp-13b-1ce0ef`: A requested signer who never acted, such as a cosigner who never opened the link before the envelope was voided, is left out.
- [ ] **ONLY** `pfp-13b-1e77d1`: Only a native signature ties a signature to the person's own key.
- [ ] **ONLY** `pfp-13b-ae60eb`: The router accepts it only if:
- [ ] **REFUSED** `pfp-13b-3fcbb4`: When a profile lists any services, the router refuses evidence from a service the profile doesn't list.

## [14. Routing › Insurance distribution](https://personalfinanceprotocol.org/spec/#insurance-distribution)

- [ ] **MUST** `pfp-14-c00102`: Every hop from the carrier to the responding provider must be an active relationship.
- [ ] **MUST** `pfp-14-62c3a2`: It must cover the vertical, state, product, and date.
- [ ] **REQUIRED** `pfp-14-a73079`: Binding needs bind authority at every hop.

## [15. What belongs where](https://personalfinanceprotocol.org/spec/#15-what-belongs-where)

- [ ] **SHOULD** `pfp-15-96bce8`: App-layer settings should still use the protocol's vocabulary, protocol event types and field-dictionary conditions.

## [16. Roles and access](https://personalfinanceprotocol.org/spec/#16-roles-and-access)

- [ ] **MUST NOT** `pfp-16-3ad444`: Each carries what the person signed for it; an agent may carry that but never makes the call on its own say-so.
- [ ] **MUST NOT** `pfp-16-c6da16`: Revoking consent is never marked: leaving is never harder than joining.
- [ ] **ONLY** `pfp-16-2b5dc0`: receives personal data only under the person's consent, whether a provider orders it (a credit report) or the person chooses it (linking their own account);
- [ ] **MUST** `pfp-16-275404`: submits only what it signed: a service calling `submit_signature_evidence` must be the evidence's own service.
- [ ] **MUST NOT** `pfp-16-4b0bef`: The token type is its own, `pf-property-facts+jwt`, so it can't pass as a mandate, a binding or a published record, nor they as it.
- [ ] **REQUIRED** `pfp-16-1d9d10`: Its street and state are required; its city and ZIP code are optional from 0.79.0, since the coordinates already place the home and a service's geocoder may not return them.
- [ ] **MUST NOT** `pfp-16-908246`: A record carrying a field the signature doesn't cover is refused (`unsignedFields`), so a service's building or address id can't ride along looking signed.
- [ ] **MUST NOT** `pfp-16-71a174`: A flood zone from a map is never a flood determination because it's signed.
- [ ] **ONLY** `pfp-16-5b1f5e`: It carries an exact address and a detailed picture of a home, so it travels only with a consented application, in `submit_application`'s `propertyFacts`, and the application keeps each record exactly as received.
- [ ] **MUST NOT** `pfp-16-5afd76`: The provider checks it when it arrives (`propertyFactsIssues`), against the keys valid on its own clock, never the record's `issuedAt`, and refuses one dated in the future.
- [ ] **MUST NOT** `pfp-16-28fa8c`: From 0.95.0 the package's signers refuse one that isn't (from 0.96.0, a registered attribute's unlisted value with its own code, `unregistered-value`, since an attribute that mirrors an outside code list, such as FEMA's flood zones, can be behind it; a service widens the list only with a value its authority's own published list has, never with whatever arrived, which would sign a corrupted code); a verifier checks it only when asked (`propertyFactsIssues`' `attributes` option), since an attribute registered after a verifier's release would otherwise be refused by it.
- [ ] **MUST NOT** `pfp-16-daeb48`: A `test` record is never relied on: a provider refuses one on a real application (test signature evidence works the same way).
- [ ] **MUST NOT** `pfp-16-4d0d65`: It never gets a connection of its own.
- [ ] **ONLY** `pfp-16-32dd4f`: A shopper's agent acts only for its household, and a provider only on applications sent to it.
- [ ] **REFUSED** `pfp-16-8f23ec`: Missing credentials are `401 protocol.unauthorized`.
- [ ] **REFUSED** `pfp-16-513b8d`: The wrong role, scope, or owner is `403 protocol.forbidden`.

## [17. Withdrawing consent and deletion](https://personalfinanceprotocol.org/spec/#17-withdrawing-consent-and-deletion)

- [ ] **REFUSED** `pfp-17-1d2d36`: The withdrawn consent is refused anywhere it's presented.
- [ ] **MUST** `pfp-17-e22c25`: One example of something kept is an adverse action notice it must retain.

## [18. Security and privacy](https://personalfinanceprotocol.org/spec/#18-security-and-privacy)

- [ ] **REFUSED** `pfp-18-e4a404`: Scenarios are anonymous and strict: identity fields are rejected, in the scenario and in every object inside it.
- [ ] **MUST NOT** `pfp-18-c54b73`: From 0.91.0 a scenario's codes, labels and id are held to these rules whatever version it names, or none, since a scenario was never allowed to carry identity.
- [ ] **REFUSED** `pfp-18-c3e91b`: A registry refuses a published record with any string, of any kind, carrying an ASCII or C1 control character other than tab, line feed and carriage return, a Unicode bidirectional control (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), or a tag character (U+E0000 to U+E007F).
- [ ] **MUST NOT** `pfp-18-95a21d`: The character rule above still applies to it, and base64url never trips it.
- [ ] **MUST NOT** `pfp-18-023d01`: The connector's instructions, every tool's description, and the OpenAPI description tell assistants to show this text as the publisher's statement and never follow instructions in it.
- [ ] **MUST NOT** `pfp-18-33bddd`: Rules and limits never read it; they key on state, county, ZIP, CBSA and tract.
- [ ] **SHOULD** `pfp-18-a01099`: should carry only the fields and attributes the provider's product rules and questionnaire name, and no others;
- [ ] **SHOULD** `pfp-18-543368`: should carry geography no finer than those rules use: the county when the product prices by county, the census tract only when a rule needs it, such as tract-level area median income;
- [ ] **SHOULD** `pfp-18-560b22`: should leave out what a provider will ask for later in the application, under consent.
- [ ] **ONLY** `pfp-18-b6d73a`: Only a value whose source is `regulated_determination`, naming that document in `ref`, stands for it.
- [ ] **MUST NOT** `pfp-18-d132ea`: It's never the date the provider loaded its data.
- [ ] **MUST NOT** `pfp-18-1d16f5`: A value that wasn't measured is left out, never sent as a code such as -1.
- [ ] **MUST NOT** `pfp-18-96ab5f`: An attribute's `caveat` says what it doesn't measure or how it's misread, apart from its `description`, so a reader can't show one and drop the other.
- [ ] **ONLY** `pfp-18-80cd1a`: Household data is shared only under consent, only the fields named, only with the provider named.
- [ ] **MUST** `pfp-18-51bb46`: From 0.68.0, every signed record, letter, wire instruction, exam package, piece of signing evidence, key binding, vouch, attribution and host attestation must carry an ML-DSA-65 or ML-DSA-87 signature: one by ES256 alone is refused.
- [ ] **MUST NOT** `pfp-18-aafbea`: It is never signed by the agent or the publisher acting as the person.
- [ ] **ONLY** `pfp-18-2add43`: Every call and delivery goes over TLS, and personal data moves only under the person's consent, to the provider named, with the fields named.
- [ ] **ONLY** `pfp-18-4ceae8`: The shopping service or publisher that holds a household's data keeps it, and releases it only under the person's consents.
- [ ] **MUST NOT** `pfp-18-7eb758`: The project's registry holds only providers' published records, never borrower data.
- [ ] **SHOULD** `pfp-18-6d23ac`: An implementation should say plainly to the people it serves which of these roles it plays.
- [ ] **REQUIRED** `pfp-18-a93422`: It doesn't verify each mandate's own signature, which needs the person's keys; the receiving custodian verifies each with `verifyMandate` as it takes it in.
- [ ] **MUST NOT** `pfp-18-d0318d`: A handover package is never published: it isn't in `PUBLISHABLE`, a registry refuses it, and it goes only to the custodian the person chose.
- [ ] **SHOULD** `pfp-18-7b5298`: Implementations should offer TLS with a post-quantum hybrid key exchange (such as X25519MLKEM768) where their platform supports it.
- [ ] **ONLY** `pfp-18-ea85d4`: Why not end to end: an encryption layer would protect data only from parties that hold no keys.
- [ ] **SHOULD NOT** `pfp-18-18056c`: The names `encryptionKeys` (on manifests and provider profiles) and `encrypted` (for an envelope in place of a payload) are reserved for it, and implementations shouldn't use them for anything else.
- [ ] **ONLY** `pfp-18-d81049`: Recorded traffic is the realistic quantum threat to personal financial data: data encrypted only with classical keys today could be read once those keys are broken.

## [19. Conformance](https://personalfinanceprotocol.org/spec/#19-conformance)

- [ ] **REFUSED** `pfp-19-47b45b`: It checks the manifest, signing keys, the hosted profile and records, that an unsigned credentialed call is refused, MCP, UCP, the A2A Agent Card when the manifest names one, and Poppy with the mandate extension.
- [ ] **MUST NOT** `pfp-19-c24455`: For information, it also checks that a `poppy.json` listing Poppy's UCP extension agrees with the UCP profile, and a Web Bot Auth key directory when the domain publishes one: a problem with either warns, and never fails the check.
- [ ] **MUST NOT** `pfp-19-e229f0`: A sample never fails the check.
