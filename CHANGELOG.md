# Changelog

## Unreleased

- **Evaluator fixtures** (`conformance/evaluator.json`): screening and rule decisions, with the message codes, missing fields, and caps each case must produce. The conformance suite runs them.
- Fixed: screening returned `eligible` when DTI, residency, or property type was missing. It now returns `needs_info` naming the field, as it already did for credit score and occupancy. Residency is asked for only when the product does not accept every residency.
- Fixed: a value given as `null` was compared as if it were zero, so a null credit score failed a minimum and a null DTI passed a maximum. `null` now counts as missing.
- **Breaking:** `Range` and `CentsRange` reject any key other than `min` and `max`. Before, a misspelt bound such as `{ "maximum": 80 }` was dropped and read as unbounded. This is a deliberate exception to ignoring unknown fields: a range key added in a later version would change what the range means, so an older consumer should reject it rather than guess.
- **Breaking:** a rule's `caps` rejects names other than the five caps, so `maxLTV` is an error instead of a cap that never applies. In a product's `rules`, a rule with `effect: "cap"` must name at least one cap (`ProductRule`). Deposit fee waivers and bonus requirements keep the plain `EligibilityRule`, since `effect` has no meaning there.
- Fixed: `schemaVersion` accepted only the exact current version, so a record written against an earlier patch (0.12.0 under 0.12.1) failed although a patch changes no record shapes. It now accepts any patch of the current minor version (`0.13.x`); the JSON Schemas carry a `pattern` instead of a `const`.
- **Guidelines** (`Guideline`, experimental): a program's standard terms, such as an agency's conventional eligibility, as facts at paths in a financing product. Each term says which way a product can be stricter (`min`, `max`, `subset`, or `exact`) and cites the document, section, and date checked. Guidelines the protocol maintains will use the `pfp:` namespace.
- **`basedOn`** on financing products names the guideline and version the terms follow. The product still states every term. `compareToGuideline` reports each term as the same, stricter (an overlay, such as a 580 score floor where the guideline sets none), looser (such as a jumbo product allowing what the guideline doesn't), or different; `overlays` lists the departures and `guidelineIssues` checks the claim.
- **Credit policy:** more score models (`fico_8`, `fico_9`, `fico_10`, `vantage_3` alongside `classic_fico`, `fico_10t`, and `vantage_4`), single-bureau pulls (`merge: "single"`), accepted `bureaus`, and `modelMinimums` for a different floor per model. Checks: model minimums name accepted models, and a tri- or bi-merge accepts enough bureaus. Scenario credit scores can name their model.
- **Breaking:** credit scoring is two explicit steps. `borrowerScore` chooses each borrower's score from their bureau scores: `middle` (of three; when only two report, the lower), `lowest`, or `highest`. `loanScore.eligibility` and `loanScore.pricing` combine the borrowers' scores: `lowest`, `highest`, `average`, `primary_wage_earner`, or `highest_income`. They replace `perBorrower`, `eligibilityMethod`, and `pricingMethod` (`average_median` is now `average`, `highest_of_borrower_or_cosigner` is `highest`).
- **Screening applies the product's credit policy** to the household's scores: the latest score per accepted bureau, `borrowerScore` per borrower, then `loanScore.eligibility` across borrowers, on the first accepted model every borrower has. A borrower whose role has a floor in `roleMinimums` (a non-QM coborrower at 400, say) is checked against that floor and left out of the loan's score. A scenario's stated score is used as given; one from a model the product doesn't accept gives `needs_info` with the new message `eligibility.score_model_not_accepted`. With several borrowers, `primary_wage_earner` and `highest_income` ask for `creditScore`, since screening doesn't yet compare incomes.
- **Withdrawing consent in the router** (`ReferenceRouter.revokeConsent`): a signed revocation naming the consent stops every application shared under it from being fetched at once, tells each provider (`consent.revoked`, by route or default delivery) when it must delete the data, and the withdrawn consent can't be used to share again.
- **Fetching hosted profiles:** `Institution.domain` says where a provider's manifest lives. With `RouterOptions.fetch`, the router fetches the manifest and the signed profile it points to before routing, refuses a profile on another domain or a manifest for another institution, keeps a fetched profile for its max-age (`profileTtlSeconds`, default an hour), and falls back to the registry's copy when the domain can't be reached (`refreshProvider`).
- **Sharing applications** (`ReferenceRouter.shareApplication`, `getApplication`): under a signed data-sharing consent naming the provider and the application, the provider is notified (`application.delivered`) with a signed link and fetches the application through the API while the consent lasts. Nothing from the application travels by webhook, email, or text.
- **Replying by text:** `sms` is a response channel. Texts about a quote request to a provider that replies by text carry a reply code (`replyCode`); `receiveSms` ties a reply to its request by the code, accepts it only from a number the text went to, and keeps it unconfirmed (`textReplies`) with the rate, APR, and points it seems to state, until the provider confirms it in the portal. Fallback emails now carry the signed link too.
- **Routes on provider profiles** (`ProviderProfile.routes`): per event type, with an optional condition on the scenario, channels tried in order: `webhook` (retried, then the next channel), `email`, `sms`, `portal`, or `pull`. Email and text carry a signed link (`signedLink`, `verifySignedLink`) and no request data, unless an email route for anonymous quote-request events opts into the details; the profile refuses details on any other event. Status changes (`quote_request.withdrawn`, `.expired`, `.closed`, `.extended`) now reach providers whose routes ask for them. Deliveries record the route and channel. Fallback texts now carry a signed link too.
- **Pull delivery:** `list_deliveries` (providers, `finance:respond`) returns queued events after the last one seen; taking a quote request acknowledges it.
- **Profiles hosted on the provider's domain:** the manifest's new `profile` points to a provider profile published as a signed record with the manifest's `recordKeys`; `ReferenceRouter.loadHostedProfile` verifies it and replaces a registry's copy, never with an older version.
- **Signed webhook deliveries:** a route's webhook can use `rfc9421` signing with the router's key (`RouterOptions.deliveryKey`), listed in its manifest's new `deliveryKeys`, so providers verify deliveries with no shared secret.
- **Published loan limits** in `registry/limits/`: FHFA's conforming limits for 2026 and 2027 and HUD's FHA forward limits for 2026, by county FIPS and unit count, in cents, each citing its source file and the date checked (2026-11-25). `scripts/build-limit-tables.ts` builds them from the agencies' files (`research/fetch.sh`), checking the rules the sources state: the high-cost ceiling at 150% of the baseline, Alaska, Hawaii, Guam, and the U.S. Virgin Islands from 150% to 225% (FHFA, 2027 release), and the FHA floor at 65% of the conforming baseline with a higher ceiling in those areas (Mortgagee Letter 2025-23). `REGISTRY_LIMITS` loads them for screening.
- **`registry/index.json`** lists every registry record with a sha256 of its canonical JSON; `bun run build` rebuilds it and the suite checks it.
- **Insurance question sets** (`QuestionSet`, experimental): national sets per line and state sets that list a state's differences, questions it removes (prohibited or not applicable) and requires, each with its source, the date checked, and a review status (`sourced` or `needs_counsel_review`). The protocol's national sets are `pfp:homeowners` and `pfp:auto` in `registry/question-sets/`; they leave out questions some states prohibit. No state sets are published yet; one is added only with a cited source.
- **Breaking:** a questionnaire can follow a set (`basedOn`), `omit` its questions, and add its own `items`; it needs a set or items. `resolveQuestionnaire` gives the questions asked in a state, dropping any the state prohibits even when the carrier adds them, and reporting a product that follows an old version. `planQuestions` and `checkStateUse` take question sets; `Attribute.jurisdictions` is removed, so state prohibitions live in one cited place per state.
- **The attribute registry is data:** `registry/attributes.json`, read at load time and shipped in the package. New attribute `claims_5y`.
- **Insurance screening** (`screenInsuranceProduct`): line, state, risk appetite (property types, construction, roof age, claims), rules, and unanswered required questions as asked in the state; the result lists the questions the state prohibits. New messages `eligibility.line_not_offered` and `eligibility.risk_not_accepted`. Insurance products can be published to registries.
- **Breaking:** income limits point to area median income: `qualifiers.incomeLimit` is `{ ref: "area_median_income", basis: "county" | "census_tract", pctOfAmi }`, replacing `amiPct`. Limit tables gain `area_median_income` and `keyedBy` (`county_units` for loan limits; `county` or `census_tract` for AMI), with keys checked against it. Screening divides the shopper's income by the AMI in force for the county or tract and compares the percentage; a missing income, county, or tract asks for it, and no table gives `eligibility.limit_unknown`. New: scenario `annualIncomeCents` and `geo.tract`; fields `annualIncomeCents` (stated, or the borrowers' household income × 12) and `censusTract`. The AMI fixtures are illustrative.
- **Screening for every financing vertical** (`src/engine/productChecks.ts`): purpose for every vertical (SBA use of proceeds, student segment), borrower qualifiers (profession, career stage, first-time buyer, veteran, minimum age, business age, financed properties), revolving credit limits, and collateral: vehicles (type, condition, title, ownership, seller, age, mileage, LTV), vessels (type, condition, registration, seller, length, age, LTV), manufactured homes (titling, land, sections, sale type, occupancy, age, LTV), fixtures (equipment, occupancy), and a home equity investment's accepted first liens. Student loans check degree level, enrollment, and borrower type, and federal student loans skip credit. Membership requirements give the advisory message `eligibility.membership_required`. New messages: `eligibility.qualifier_not_met`, `eligibility.collateral_not_eligible`, `eligibility.collateral_too_old`, `eligibility.mileage_above_max`.
- **Scenario fields** for these checks: a vehicle's `condition`, `sellerType`, and `ownership` (and `vehicleType` is now an enum); a vessel's `vesselType`, `condition`, `sellerType`, `make`, and `model`; a manufactured home's `sections` and `saleType` (and `landArrangement` is now an enum); `borrower` (first-time buyer, veteran, profession, career stage, youngest age, financed properties); and `student` (degree level, enrollment, borrower type). New fields in the dictionary, including `vehicleLtv`, `vesselLtv`, and `homeLtv`, derived from the loan amount and the collateral's value.
- Fixed: a rule's `maxLtv` cap was checked against the property LTV even on a vehicle, vessel, or manufactured-home loan, so it never applied there. It now applies to the LTV of the collateral the product lends against.
- **Deposit screening** (`screenDepositProduct`): checking, savings, money market, and CDs are screened for account type (the new field `depositAccountType`, a deposit scenario's vertical), term, state, residency, the minimum to open, and a rate tier for the amount, with new messages `eligibility.account_type_not_offered`, `eligibility.term_not_offered`, and `eligibility.below_min_deposit`. Results carry `deposit`: APY, promotion, `minDepositCents`, minimum for the APY, interest over the term (12 months otherwise), and a CD's early-withdrawal penalty. `depositEarningsCents` and `earlyWithdrawalPenaltyCents` compute them from the APY; the fixtures' figures are computed independently. `search_products` in the reference provider screens deposit products for deposit scenarios (`ProviderOptions.depositProducts`).
- **Breaking:** a deposit quote's detail requires `minDepositCents`, the minimum to open.
- **Deposit routing:** a deposit quote request goes to insured banks (an FDIC certificate) and credit unions (an NCUA charter) without a state license check, profiles filter by the new `accepts.depositAmountCents`, and deposit staff responding by name need employment but no originator license. Before, deposit requests were checked for a mortgage license.
- **Open quote requests:** `routing.mode: "open"` reaches every provider licensed in the state whose profile and products fit, with no cap on deliveries; `list_open_requests` lets a qualifying provider find one later, and `providerIds` become invitations (placement `shopper_selected`; others get the new placement basis `open`). Open requests need a deadline.
- **Enforced deadlines:** `respondBy` must give providers at least an hour (`MIN_RESPONSE_WINDOW_MINUTES`). The router expires a request at its deadline (`quote_request.expired`), refuses later responses, never sets a provider's response deadline after it, and lets the shopper extend or withdraw (`update_quote_request`; event `quote_request.extended`).
- **`routing.maxResponses`** (default 10): once that many providers have quoted, the request closes to new providers (`quote_request.closed`); providers that already quoted can still revise.
- **Registries** (PROTOCOL.md section 11a): a provider publishes signed records (products, profiles, institutions, licenses, guidelines, limit tables) to any registry. `PublishedRecord` (experimental) carries the record and the publisher's ES256 signature over its hash, with a key from the new `recordKeys` in the manifest on its own domain; `signRecord` and `verifyRecord` sign and check one. A registry lists every valid, signed record its publisher owns, keeps an append-only history, needs no credentials to read, and names its licence in the new manifest `registry` block, so anyone can mirror and verify. New capability `org.personalfinanceprotocol.registry` with `publish_record` (scope `finance:publish`), `get_record`, `list_records`, and `record_history`; operations can now be `open` to callers without credentials. `ReferenceRegistry` implements the rules, and `test/registry.test.ts` is a new suite.
- **Breaking:** a loan amount range's ends can each be cents or a published limit: `{ "max": { "ref": "county_conforming" } }` for a conforming product, `{ "min": { "ref": "county_conforming", "exclusive": true }, "max": 300000000 }` for a jumbo. A bare `{ "ref": … }` amount is now `{ "max": { "ref": … } }`, and an amount range rejects other keys. Guideline terms can hold a published limit too; conforming compares below high-balance, and cents against a limit is `different`, since it depends on the county.
- **Limit tables** (`LimitTable`, experimental): one published limit (`county_conforming`, `county_high_balance`, `county_fha`, or `hecm_national_limit`) from one publisher (FHFA, HUD) for one period, with its source and the date checked. County amounts are keyed by county FIPS and unit count, `17031-1`. `lookupLimit` finds the one in force. The fixtures are illustrative; FHFA's and HUD's actual tables aren't loaded yet.
- **Screening checks amounts against published limits** from `limits` in its context (and `ProviderOptions.limits` in the reference provider), using the new field `countyFips` and `units`. A missing county or unit count asks for it; a county no table covers gives `needs_info` with the new message `eligibility.limit_unknown`. `county_va_none` is no limit; limits based on the shopper's own figures (cost of attendance, installed system cost) aren't checked yet.
- **Breaking:** an attribution touch's `channel` no longer accepts `chatgpt_plugin`. A channel says how a touch arrived, not whose product it came through, and one value per vendor would mean a schema change for each new one. Use `mcp` (or whichever channel applies) and name the agent platform in the new optional `platform`, a lowercase slug such as `chatgpt`.
- The fixture generator and the 0.8 key migration are TypeScript (`scripts/gen-transaction-fixtures.ts`, `scripts/migrate-0.8-keys.ts`), run with `bun run`, replacing the Python scripts. The generator produces the same fixtures; it now replaces its three households where they stand in `household.json` instead of moving them to the end.
## 0.13.0 — access, signatures, consent withdrawal, business hours

- **Roles and scopes:** `OPERATION_ACCESS` names the roles (`shopper`, `provider`, `publisher`) and OAuth scope for every operation. The reference server authenticates (`authenticate` hook), checks role, scope, and ownership, and answers `401 protocol.unauthorized` or `403 protocol.forbidden`.
- **RFC 9421 request signatures:** `signRequest` and `verifyRequest` (`ecdsa-p256-sha256`, RFC 9530 content digest), covering method, path, digest, agent id, and idempotency key, with replay and agent-binding checks. Enabled in the reference server with `agentKeys`.
- **Withdrawing consent:** `revocation` mandate and `revoke_consent`; withdrawn consents are refused everywhere; `consent.revokedAt` and `consent.deletion` (due date, confirmation, retained categories with legal basis); `confirm_deletion`. Events `consent.revoked`, `data.deletion_confirmed`; messages `mandate.revoked`, `consent.revoked`.
- **Business hours:** deadlines and promptness count business time when a provider publishes hours (`addBusinessMinutes`, `businessMinutesBetween`).
- New test suite: `test/security.test.ts`.

## 0.12.1 — buydowns made explicit

- `buydown.steps` (reduced rate by month range) and a `custom` schedule; standard schedules imply their steps (`buydownSteps`).
- Buydown quotes must carry a payment schedule matching the steps and returning to the note rate; the subsidy must fund the payment differences; a note-rate headline must be the permanent rate (`buydownIssues`).
- Comparison grid rows carry `rateSteps` ("5.25% for months 1–12, then 6.25%").
- Fixed example data: the 2-1 example's subsidy was overstated ($10,848 versus the $10,644 its schedule requires); the PITI example no longer carries a buydown its schedule didn't show.

## 0.12.0 — options and variants

- **Quote options:** `Quote.option` with the provider's own `label` and an optional standard `strategy` (`lowest_rate`, `par`, `no_points`, `lender_credit`, `buydown`, `lowest_payment`, `lowest_cash_to_close`, `other`).
- **Break-even:** `breakEvenMonths` (points versus the no-points option), `monthlyPrincipalAndInterestCents`, `baseOption`.
- **Variants:** `QuoteRequest.variants` (up to three, same state, family, vertical, and household). Router screens each, delivers once with `eligibleScenarioIds`, and checks each quote's scenario and engine pricing per variant.
- **Per-variant declines:** `QuoteResponse.declinedScenarios`; `pricing.scenarioHashes`; assumptions may name their `scenarioId`.
- **`compare`:** the shopper's grid of variants, providers, and options, with break-evens and declines.

## 0.11.0 — account openings, attribution, and outcomes

- **Account openings:** `Application.kind` (`loan` or `account_opening`) with `accountOpening` (deposit product, applicants with one primary, membership basis, funding, bonus enrollment). Outcomes `opened` (with `accountId`), `pending_review`, `denied`; `usedConsumerReport` on decisions. `bonusProgress` evaluates bonus requirements from transactions.
- **Attribution** (`Attribution`, on quote requests, applications, and actions): referral id, originator, touches, campaign, and a **placement** per provider: recommended (rank and methodology required), shopper-selected, matched, agent-selected, exclusive, or provider-direct, with paid, compensation-affected (must be disclosed as `paid_placement`), and affiliated flags. Signed by the originating publisher (`signAttribution`, `verifyAttribution`); the router refuses attribution signed for another subject.
- **Outcomes:** event types `application.decided`, `account.opened`, `account.funded`, `bonus.earned`, `loan.funded`, `loan.withdrawn`; router `recordOutcome` (only for referrals sent to that provider) and `attributionReport`.
- Deliveries carry each provider's own placement; `contact.released` records the engagement.
- Disclosure codes: `paid_placement`, `account_agreement`, `privacy_notice`, `esign_consent`.

## 0.10.0 — honoring responses, Loan Estimates, and conditions

- **Honoring a response:** `supersedes` on responses (the shopper sees the latest from each provider); `basedOnQuoteId` and `varianceReasons` on quotes; `quoteVariance` (rate, APR, points, fees by Loan Estimate section; within tolerance, explained, or unexplained) and `quoteFidelity`.
- **Choosing a provider:** `release_contact`, under a data-sharing consent that names the provider and the quote request. `DataSharingConsent.applicationId` is now optional, with `requestId` as the alternative.
- **One request model** (`InfoRequest`) for pre-quote questions and underwriting conditions: field, document, explanation, verification, or signature; statuses with history; fulfilments; message threads. `QuoteResponse.needsInfo` is replaced by `requests`; `Application.conditions` added. Operations `open_conditions`, `fulfil_request`, `review_request`, `post_message`; router method `answerRequest` for pre-quote field values.
- **Mandates:** `attestation` (the person stands behind this exact text) and `intent_to_proceed` (bound to the Loan Estimate's hash). Data-sharing consent can name document kinds.
- **Loan Estimates:** a `loanEstimate` block on provider quotes, required to be a quote document bound as a must-present disclosure. Operation `indicate_intent_to_proceed`.

## 0.9.0 — requests, responses, routing, and relationships

- **Quote requests** (`QuoteRequest`): anonymous scenarios routed as chosen, matched, or exclusive.
- **Quote responses** (`QuoteResponse`): one format from API, portal, email, or a pricing engine. Statuses: acknowledged, quoted, needs info (by field), declined (reason codes), referred, draft. Declared pricing assumptions; how the response was entered; email drafts hidden until confirmed.
- **`indicative` quote kind:** a provider's non-binding pricing before an application; never lockable; carries `indicative_not_binding`.
- **Three parties on a response:** the respondent (a person or a system), the provider, and the principal (`onBehalfOf`: wholesale lender, carrier, franchise brand). A quote whose lender of record or carrier isn't the provider must name it.
- **`Relationship`:** wholesale approvals, correspondents, carrier appointments, franchises, and employment, scoped by vertical, product, and state.
- **`ProviderProfile`:** a provider's public settings: what it accepts, delivery, response channels, commitments, capacity, and network routing for principals.
- **Events** (`Event`) signed per Standard Webhooks conventions, with a verifier; a 2xx is the acknowledgment.
- **Email binding:** signed reply addresses and a reference reply parser.
- **Reference router:** profile and product matching, license checks, network routing, capacity, signed delivery with retries and fallback, deadline timers, response checks (relationships, employment, licenses), and promptness from events.
- **Protocol docs:** what belongs in the protocol, a publisher's policy, or an app, with a non-normative example of app-layer lender settings.

## 0.8.0 — identity and references

- **Household children have namespaced ids.** People, assets, accounts, and businesses use `<namespace>:<local>`, like records, so every reference in the schema has one format. Households check that their ids are unique and that holders, secured and covered assets, income, holdings, transactions, business owners, and business assets resolve inside them.
- **`referenceIssues`** also checks `personId`, `assetId`, `businessId`, `subjectRef`, `subjectAssetId`, and id lists (`holderIds`, `securesAssetIds`, `coversAssetIds`, `assetIds`, `programBanks`).
- **Product terms have keys.** `key` is required on rules (`EligibilityRule`, including fee waivers and bonus requirements), coverages, card earn rules, and deposit bonuses, and on a product's own fees; keys are unique in their list. Quote coverages may carry the key of the product coverage they price.
- **Explanations reference rules by key** (`rules[key=…]`), not position. **`termChanges`** compares two versions of a product by key: reordering is no change; each added, removed, or edited term is one.
- **Which asset is the subject:** scenario collateral has a `role` (`subject` by default, `additional`, `existing`), at most one subject per kind; `Scenario.subjectAssetId` names the household asset. Property fields resolve to the subject, and are unknown when a household has several properties and none is named.
- **Path selectors:** `[only]`, `[key=$path]`, and `_` for a missing value.
- Migration script for keys: `scripts/migrate-0.8-keys.py`.

## 0.7.0 — transactions

- **`Transaction`** (core): bank, card, and investment transactions, aligned to FDX, with positive `amountCents` and a `direction`; type, fee kind, merchant and MCC, counterparty, category scheme (`mcc`, `fdx`, `plaid_pfc`, `publisher`), recurring groups, running balance, and source. `Household.transactions`.
- **Derived fields:** `avgMonthlyDepositsCents`, `spendByCategoryCents` (a map for calculators, not rules), `nsfCount12mo`, `recurringDebtPaymentsCents`, `balanceLowCents`; `directDepositCents` is now derived from transactions rather than supplied. Windows are whole calendar months before the as-of date.
- **`estimateCardRewards`:** a card's annual rewards for a spending pattern, with caps per period.
- **Mappings:** `fromFdxTransaction`, `fromPlaidTransaction`.
- **Consent scope:** `transactions: { months, accountIds }` on data-sharing consent mandates and applications. Naming the field requires the scope, and sharing raw transactions requires the person present.
- **Fixtures:** a W-2 earner, a self-employed borrower with 24 months of statements, and a card spender, with expected values computed independently in `scripts/gen-transaction-fixtures.py`.

## 0.6.1 — Personal Finance Protocol

- **Renamed** to the Personal Finance Protocol, home [personalfinanceprotocol.org](https://personalfinanceprotocol.org); package `personal-finance-protocol`.
- Capabilities `com.saferate.fsp.*` → `org.personalfinanceprotocol.*`; manifest at `/.well-known/personal-finance.json` (schema `protocol-manifest`); envelope `protocol.name` is `personal-finance`; header `FSP-Version` → `Protocol-Version`; mandate `typ` → `pf-mandate+jwt`; OAuth scopes `finance:read`, `finance:apply`, `finance:lock`.
- JSON Schema `$id`s move to `https://personalfinanceprotocol.org/schema/v0.6.1/`.
- No changes to record shapes.

## 0.6.0 — agentic shopping protocol

- **Financial Shopping Protocol (FSP)** ([PROTOCOL.md](PROTOCOL.md)): `/.well-known/fsp.json` discovery with date-versioned capabilities; operations bound to REST and MCP; mandatory agent id, RFC 9421 signature, idempotency key, request id, and version headers; HTTP 200 envelopes with `messages[]` for business outcomes and HTTP errors only for protocol problems; human handoff via `requiresHuman`.
- **Signed mandates** (ES256 JWS): intent (person not present, with limits), data-sharing consent, disclosure acknowledgment, and lock acceptance bound to the quote's hash.
- **Field dictionary** (`src/core/fields.ts`, [FIELDS.md](FIELDS.md)) replaces `QuoteField`: every field has a type, resolution paths with selectors, derivations, and MISMO terms. `QuoteField` remains as a deprecated alias.
- **Typed rules:** product, deposit fee-waiver, and bonus rules are checked against field types (integer cents, valid enums, known fields).
- **Evaluator** (`screenFinancingProduct`, `evaluateRules`): decisions with explanations and the source of every value; missing values yield `needs_info`.
- **MISMO-aligned valuations:** `Valuation` has `effectiveDate`, `method` (MISMO valuation methods), `provider`, `formType`, `appraisalDocumentId`, replacing `source` and `asOf`. Property assets carry `purchasePriceCents`; scenario property descriptions carry `estimatedValueCents`, `purchasePriceCents`, `appraisedValueCents` (replacing `valueCents`).
- **Must-present disclosures:** `Disclosure.mustPresent`, `contentHash`, `documentId`.
- **Message model** with stable codes (`Message`, published as JSON Schema).
- `Application.consent` and `export` are optional in draft and required once past it.
- Reference provider (`src/protocol/reference.ts`) and an end-to-end mortgage flow test.

## 0.5.0 — first public draft

- **Money is integer cents.** Every money field is an integer in the currency's minor unit and ends in `Cents` (for example `amountCents`, `premiumAnnualCents`, `minDepositCents`). Par and notional order quantities are `par_cents` and `notional_cents`.
- **Package layout:** `src/core` (stable) and `src/extensions` (experimental). Publisher policy and rating methodologies are no longer part of the schema.
- **Record ids** are publisher-scoped (`<namespace>:<local>`). Added `referenceIssues` for checking references within a bundle.
- **Regulatory reference rules** (FHA residency, the Section 25D credit, HECM rules) moved out of structural validation into opt-in, dated, sourced rules.
- **Conformance suite** as language-neutral JSON fixtures; unknown fields in valid fixtures now fail the suite.
- **JSON Schema** carries `$id`, title, description, `x-stability`, a description for every core top-level field, and `x-sensitivity` on shopper fields.
- **schema.org mapping** for financing, deposit, and fund records.
- `QUOTE_FIELD_SOURCES`: every field a rule can test declares where its value comes from.
- Fixed: insurance coverage limits given as a reference (`replacement_cost`, `pct_of_dwelling`) were silently dropped.
- Fixed: CD early-withdrawal penalties are days or percent (`value`), not money.
- Every record carries `schemaVersion`.
- Neutral enum values: `publisher_derived`, `publisher_estimate`, `publisher_agent`, `publisher_avm`, and the `publisher` role replace values that named one company.

## 0.4.1 and earlier

Internal drafts.
