# Changelog

## 1.1.0 — Loan Estimates delivered outside the protocol, and withdrawing intent to proceed

Published 2026-12-30. Minor: additions only. Every record valid in 1.0.0 is still valid. `bun add personal-finance-protocol@^1.1.0`.

- **`intent_to_proceed` for a Loan Estimate delivered outside the protocol** (`mandate`, stable). It may name the provider (`providerId`), and optionally the application (`applicationId`), instead of a quote, with the Loan Estimate's hash. It names a quote or a provider. One that names no quote needs the person present (`humanPresent: true`), so an agent never states it alone. `indicate_intent_to_proceed` still requires the quote it's called on. TypeScript note: `IntentToProceed["quoteId"]` is now optional; code that reads it should handle a mandate that names a provider instead.
- **Withdrawing an intent to proceed**: the new operation `withdraw_intent_to_proceed`, `POST /quotes/{quoteId}/intent-to-proceed/withdraw`, takes the person's signed `revocation` naming the intent mandate. An agent may deliver it. The provider is told by that call. It doesn't undo what the provider has already charged, and it doesn't withdraw the application or its consent (that's `revoke_consent`). The withdrawn mandate can't be presented again; the person may state intent again with a new one. The reference provider keeps the withdrawn intent (`withdrawnIntents`) and now allows intent again after a withdrawal. An intent to proceed on a quote that also names a provider or application must name that quote's.
- **A stated receipt on `disclosure_acknowledgment`** (`mandate`, stable): each disclosure may carry `receivedAt` and `method` (`electronic`, `mail` or `in_person`, as a Loan Estimate's `delivery` names them). It's the person's own signed statement of when and how they received a disclosure delivered outside the protocol, never the creditor's delivery determination. A method needs a date, and the date can't be after the acknowledgment.
- PROTOCOL.md section 9 describes both steps for a Loan Estimate delivered outside the protocol.

## 1.0.0 — Version 1.0

Published 2026-12-29. Major: the first stable release. Records marked stable now change only by adding until 2.0; experimental and under-review parts may still change in a minor release, each with a migration note. **A caret range now takes every 1.x release**: `bun add personal-finance-protocol@^1.0.0`. If you rely on an experimental part, pin the minor with `~1.0.0`.

**Every record written for 0.49.0 or later is still valid**, judged by the rules of the version it names. The one change that refuses something applies only to records written for 1.0.0 or later.

- **Title lending is out of the protocol** for records written for 1.0.0 or later: an auto loan with the `title_equity` purpose or `titleLoan` terms, and a card with `cardType: "vehicle_secured"`. It was deprecated in 0.119.0. A record written before 1.0 that lists one stays valid. Home-equity investments stay.
- **Competing offers in two steps** (`competing-offer-request`, experimental):
  - **An anonymous first step** names the scenario (`scenarioRef`) or quote request (`requestId`) instead of an application, and shares figures only (`offer.redacted: true`). Its consents name the lender and no application, and no application or document goes with it. The lender is told it's anonymous and answers with an indicative quote (outcome `revised_quote`) or declines. A Loan Estimate, and a provider quote, follow only the identified step, which names the application as before.
  - **`ask: "quote"`** asks a lender to quote the same loan, with no ask to beat it, alongside `beat` and `match_or_beat`.
  - `competing-offer-response` accepts an indicative quote; `competingResponseIssues` says which kind a request takes: a provider quote on the application for the identified step, an indicative one for the anonymous step.
- **`compareLoanEstimates(offered, answer, { judge: false })`** gives the lines and deltas with no `better` and no `summary`, for a neutral shopping tool. Without the option it judges, as before.
- **`promptness-attestation` gains `affiliated`** (optional): true when the provider is affiliated with the attesting publisher, disclosed inside the signed record. A provider still never attests to itself.
- **`personal-finance-protocol/verify/webcrypto`**: `verifyRequestAsync`, `webBotAuthIssuesAsync`, `verifyHttpSignatureAsync` and `verifyWebhookAsync`, which check signed requests and webhooks on Web Crypto (ECDSA P-256, Ed25519, HMAC-SHA256) with no curve code. Keys are JWKs. It imports nothing at all (no `@noble`, no zod, no `node:`), 3.9 KB gzipped, and the build refuses it if that changes. Every decision before the bytes are verified (parsing, required components, algorithm, dates, key and window, agent, digest, Web Bot Auth's tag, expiry and Signature-Agent) is the same code as the synchronous checks, now in `src/protocol/httpSigBase.ts`, so the two can't drift. The tests require identical answers on every case, in Bun and inside workerd.
- **Wording.** The status lines, README, VERSIONING.md, the site and llms.txt say 1.0, not draft, and give 1.x semver guidance. Schema addresses are under `/schema/v1.0/`. Every 0.x address stays served.

## 0.119.0 — Fourteen parts stable, and title lending deprecated

Published 2026-12-28. Minor: stability and deprecation only. No validation changes; every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.119.0`.

The owner settled two of the questions open before 1.0.

- **Fourteen parts are stable** (`x-stability: "stable"`), so from now on a minor release only adds to them; removing, renaming or tightening waits for a major version:
  - publishing and the wire: `protocol-manifest`, `protocol-error`, `published-record`, `hosted-record-index`, `signed-page`;
  - records partners publish or exchange: `instrument-price`, `property-facts`, `signature-evidence`, `public-record`, `service-reach`, `person-profile`;
  - shopping and identity: `contact-release`, `prequal-letter`, `person-key-binding`.

  Several were promoted on the owner's review rather than production use, which VERSIONING.md now allows before 1.0. Their descriptions no longer start "Experimental."
- **Title lending is deprecated and leaves the protocol in 1.0.0.** That covers an auto loan with the `title_equity` purpose and its `titleLoan` terms, and a card with `cardType: "vehicle_secured"`. They're still valid in this version, since financing products are stable and lose nothing before a major version. 1.0.0 will refuse them in records written for 1.0 or later; records written before stay valid. The JSON Schema marks `titleLoan` `deprecated`.
- **Home-equity investments stay** (`vertical: "home_equity_investment"`).
- Migration: none needed. A publisher listing title loans should plan to stop before 1.0.

## 0.118.0 — A smaller verifier for requests, and the body under a Web Bot Auth signature

Published 2026-12-28. Minor: new functions and entry, and one stricter check. No schema change; every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.118.0`.

- **`webBotAuthIssues` checks a signed Content-Digest against the body.** Before, a body could be swapped under a signed `content-digest` header and the check still passed. Now a mismatch is refused, in Node, `/verify/edge` and the new entry. A request whose signature doesn't cover `content-digest` is judged as before. It still requires no protocol headers (`agent-id`, idempotency key): `verifyRequest` checks those, and the digest, for protocol calls.
- **`requestKeyFromJwk(jwk)`** loads an Ed25519 (OKP) or P-256 (EC) public JWK as the key `verifyRequest` and `verifyHttpSignature` take, typed, so a Worker needs no cast. It throws for any other key or a point off its curve. In `/verify`, `/verify/edge` and the new entry.
- **`personal-finance-protocol/verify/edge/requests`**: `verifyRequest`, `verifyHttpSignature`, `webBotAuthIssues`, `signatureAgentUrl`, `httpMessageSignaturesDirectoryIssues`, `jwkThumbprint`, `requestKeyFromJwk`, `contentDigest` and `verifyWebhook`, without the record schemas. It carries no zod: 16 KB gzipped, against 144 KB for `/verify/edge` (measured with Bun). The build refuses it if anything it reaches imports zod.
- To get there, request signatures use the ES256 helpers directly (`keyObjectAlg` moves to `es256.ts`, re-exported where it was), and `signWebhook`/`verifyWebhook` move to `webhookSig.ts`, re-exported from the events module. Node's results are unchanged.

## 0.117.0 — Webhooks, request signatures and runtime signing in a Worker

Published 2026-12-28. Minor: new functions, no schema change. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.117.0`.

A lender, broker, insurer or managed host running in a Cloudflare Worker, without `nodejs_compat`, can now send and check everything it exchanges at runtime.

- **Checking in a Worker (`/verify/edge`).** It gains `verifyRequest`, `verifyHttpSignature`, `webBotAuthIssues`, `signatureAgentUrl`, `httpMessageSignaturesDirectoryIssues`, `jwkThumbprint`, `contentDigest`, `verifyWebhook`, `verifyAttribution` and `verifyVouch`, plus the `Vouch` and `PrequalLetter` schemas. They are Node's functions, built for the edge, not a second implementation.
- **Ed25519 in `/verify/edge`.** Ed25519 public keys now load and verify (`@noble/curves`, already a dependency, MIT; strict RFC 8032, as OpenSSL is). Before, an Ed25519 request or Web Bot Auth signature failed in a Worker. The RFC 9421 appendix B.2.6 signature verifies.
- **Signing requests and webhooks in a Worker (`/signer` and `/signer/records`).**
  - `createRequestSigner({ kid, jwk })` takes a P-256 or Ed25519 delivery key and gives `signRequest` and `signWebBotAuth`, on Web Crypto. A Worker's signatures verify in Node and the reverse; an Ed25519 signature is Node's, byte for byte.
  - `signWebhook(secret, id, timestamp, body)` signs Standard Webhooks with Web Crypto's HMAC. Its headers are Node's, byte for byte.
  - New SignerError codes: `bad-key` and `bad-request`.
- **Runtime signing on `createEdgeSigner`.** `signLetter` (prequalification and preapproval letters), `signAttribution(attribution, subject)` and `signVouch` (a host vouching for a provider it hosts), hybrid, over the same claims Node signs. Each refuses what doesn't parse: `bad-letter`, `bad-attribution`, `bad-vouch`.
- **One signature-base builder.** The RFC 9421 base and Signature-Input are built in `src/protocol/httpSigBase.ts`, which needs no crypto, for both Node's `signRequest` and the Worker's. `letterClaims`, `attributionClaims` and the `Vouch` schema move to modules with no `node:` imports, and are re-exported where they were.
- **A compromised delivery key verifies no registry notice**, whatever its window (`verifyRegistryNotice`), as the auditor suggested.
- New test suite: `test/edge-webhooks.test.ts`.

## 0.116.0 — Checking the registry's key alerts in a Worker

Published 2026-12-28. Minor: new verifier functions, no schema change. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.116.0`.

- **`verifyRegistryNotice(request, { deliveryKeys, publisherId? })`** checks a `registry.key_change` notice where it arrives, in `/verify` and `/verify/edge`. It takes a Fetch `Request` (a Worker's, Bun's or Node's) or its parts, and returns the notice or why it isn't one the registry sent. It uses the same `verifyRequest` either way:
  - the RFC 9421 signature (ecdsa-p256-sha256), by a delivery key the registry lists and whose window is open;
  - `content-digest` against the body, `created` within five minutes, and `agent-id` `registry.personalfinanceprotocol.org`;
  - `@authority` and `@path` as where it arrived, so a notice signed for another receiver doesn't verify;
  - the body as a key-change notice, about your publisher when you pass `publisherId`, its signed `idempotency-key` naming its status and set, and `keys` pointing at that publisher's key history.
- **`registryNoticeIssues`** is the same check, synchronous, given the body as text. `RegistryKeyNotice` is the body's schema.
- `REGISTRY_DELIVERY_KEYS_URL` names where the registry lists its delivery keys, `deliveryKeys` in the project's manifest at `https://personalfinanceprotocol.org/.well-known/personal-finance.json`.
- A notice that passes says something changed. The public list at its `keys` link stays the record.
- New test suite: `test/registry-notice.test.ts`.

## 0.115.0 — Watching a fitted curve

Published 2026-12-28. Minor: an instrument watch may target a reference index, and a publisher's own indexes and observations become publishable. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.115.0`.

- **Index targets.** An instrument watch's target may be `{ indexId }`, watched by `measure: "value"` (an index by its value, and only an index). Use it for one tenor of a publisher's fitted yield curve, which has a constant maturity and never rolls.
- **First published, never restated.** A watch takes each day once, as first received (the first vintage, when a batch holds several). The crossing cites the observation's `observationId` and `vintage`. A later restatement, or an earlier day arriving late, never fires an alert again or takes one back.
- **A reference index may be a publisher's own**, under a record id in its namespace (`example:fitted-curve-10y`). Bare public ids (`sofr_30d_avg`) stay valid.
- **An observation may carry its own `id`**, one per vintage.
- **`reference-index` and `observation` are publishable.** A registry refuses an index that names another publisher, a bare id (it's in no publisher's namespace), an observation of an index outside the publisher's namespace, and an observation with no id.
- **Publisher binding.** A hub's `observe_instrument_prices` now also takes `observations` and `indexes`. It refuses an observation with no id (it couldn't be cited) and any price or observation outside the publisher's namespace. `instrumentCrossingIssues` checks an index crossing against both days' observations (id, index, day, vintage, value) and that both records are the named publisher's.
- **The registry Worker hosts `instrument-benchmark`.** 0.114.0 made it publishable but the hosted list missed it. It also hosts `reference-index` and `observation`.
- `instrument-benchmark`'s `name` and `rule` are `PlainText`, as the auditor suggested.

## 0.114.0 — Watching the 10-year, or any instrument

Published 2026-12-28. Minor: a new watch kind, two new record kinds and one operation. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.114.0`.

The owner reversed 0.103.0's deferral of Treasury watches, as one generic kind rather than a Treasury-only one.

- **An instrument watch** (`watch.kind: "instrument"`) watches an instrument's official end-of-day `yield` or `price`, from one publisher's signed `instrument-price` records, crossing the person's own `level` (`crosses_above` or `crosses_below`). It targets an `instrumentId` or a `benchmarkId`, has no scenario, and is `immediate`. Like every watch it lasts at most a year and is created, renewed and stopped through `create_watch` and `update_watch`. The protocol never suggests a level.
  - **It fires once per crossing**, comparing each day with the last day seen, not every day the figure stays past the level. The first day seen is where it starts. A day no later than the last seen is passed over, so prices sent twice fire once. A yield computed from the bid or offer is never read.
  - **Across a benchmark's roll** a yield carries on, and the alert says it rolled; a price starts over.
- **`instrument-benchmark`** (publishable): a benchmark such as the on-the-run 10-year, whose id is the alias people watch (`us-treasury:on-the-run:10y`). Its `rule` says how it resolves, and `members` lists every instrument it has resolved to, contiguous, each from the day it took over. `benchmarkMemberOn(benchmark, day)` resolves it.
- **`instrument-crossing`**: what a watch fired on, carried in the webhook. It gives the day it crossed and the day before, each with the instrument, figure and the publisher's price record id. `instrumentCrossingIssues(crossing, { previous, current }, benchmark?)` checks it against those records, in `/verify` and `/verify/edge`, with `endOfDayFigure`, `crossed`, `InstrumentCrossing`, `InstrumentBenchmark` and `InstrumentPrice`.
- **`observe_instrument_prices`** (`POST /watches/instrument-prices`, `finance:publish`): a publisher's signed end-of-day prices, and the benchmarks they resolve by, for instrument watches. A provider reports only its own; a hub feeds what it pulled and checked from a registry.
- `watch.scenario` is optional in the JSON Schema: an instrument watch has none, and every other watch still needs one.
- New test suite: `test/instrument-watch.test.ts`.

## 0.113.0 — Consents and passkeys in a Worker

Published 2026-12-28. Minor: new functions on the edge signer and in `verify/edge`. No schema or rule changes, and every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.113.0`.

- **The edge signer** (`personal-finance-protocol/signer`, a Worker without `nodejs_compat`) gains:
  - `signHostAttested(claims, attestation)`: a host-attested consent, ES256 with an ML-DSA cosignature, the same payload Node's `signHostAttested` signs. It refuses claims or an attestation that don't parse, and anything `verifyMandate` would refuse together: an intent mandate, a present person the attestation doesn't show, an attestation not made when the consent was issued, or an SSN, raw-transaction or hard-pull consent with no fresh step-up. Each refusal is a `SignerError` `bad-attestation`.
  - `signKeyBinding(binding)`: a person-key binding, hybrid, the same claims as Node's. A binding that isn't valid is a `SignerError` `bad-binding`.
- **`/verify` and `/verify/edge`** gain:
  - `verifyMandate`: a person's JWS and passkey mandates, and a host's attestations.
  - `mandateChallenge`: a passkey's challenge for a consent.
  - `attestationIssue` and `verifyKeyBinding`.
  - `hostKeyRing(host, keysFromManifest(recordKeys), at)`: a host's keys as `verifyMandate` takes them, leaving out keys outside their window and requiring the algorithms its keys mark required, as the reference router does.
  - `personKeyFromJwk(jwk, { personId, householdRef, format?, rpId?, origins? })`: a person's key from its public JWK.
- `attestationIssue` moves to `mandatesSchema` and the binding claims (`bindingBody`, `bindingClaims`) to `keyBindingsSchema`, with no `node:` import. Both are still exported where they were.
- New test suite: `test/edge-mandates.test.ts`. Whatever either runtime signs, the other verifies.

## 0.112.1 — Handover paths that stay inside the package

Published 2026-12-27. Patch: two handover-package rules, as the auditor suggested. No JSON Schema changes. `bun add personal-finance-protocol@^0.112.1`.

- **A document's path is refused if any extractor could put it outside the package.** That means an empty segment (`documents//a.pdf`, or a trailing slash), a `.` segment, or a colon (`C:/a.pdf`, `a:b.pdf`), besides the leading slash, `..` and backslash refused before. The check is exported as `safePath`.
- **Consent references are checked even when a mandate can't be read.** 0.112.0 skipped the check that each application's consent mandates are in the package whenever any mandate's id was unreadable. Now each reference is checked against every id that can be read. A mandate that can't be read could be any one missing id, so a package is refused only when more ids are missing than there are unreadable mandates.
- Both rules apply whatever version a package states: handover packages are hours old, and a path that escapes is never safe.

## 0.112.0 — Moving to another custodian, in one signed package

Published 2026-12-27. Minor: a new record kind and the functions to sign and check it. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.112.0`.

- **`handover-package`** (experimental): what a custodian hands the custodian a person moves to (PROTOCOL section 18, "A person can take their data to another custodian"). It holds the household, every application, every signed mandate exactly as received, and each document's path, media type, size in bytes and SHA-256. It names the exporting custodian, the receiving one when the person named one, and the people who asked. The schema checks the references inside: each requester is in the household; each application is for it; each consent's mandates are in the package (read from each mandate's payload); each document's people and applications exist; and paths are unique and stay inside the package.
- **Signing:** `signHandover` in Node (`protocol`), and `signHandover` on the edge signer (`personal-finance-protocol/signer`, a Worker without `nodejs_compat`). Both sign the same `pf-handover+jwt` claims (package id, custodian, recipient, created at and the canonical hash), hybrid. A package that doesn't parse is a `SignerError` `bad-handover`.
- **Checking:** `handoverIssues(pkg, custodianKeys, at, { files })` in `personal-finance-protocol/verify` and `/verify/edge`. It checks the signature against the exporting custodian's pinned keys at the verifier's time, and that nothing changed or was added. Given the documents' bytes as a `Map<string, Uint8Array>` or a lookup function, it also checks that each document is present at its stated size and SHA-256 and that no unlisted file came with it. It returns `{ issues, sensitive, package }`: `sensitive` lists the taxpayer ids, dates of birth, HMDA answers, marital status and dependents, full account numbers, transactions and mandates inside.
- No archive format is built in, so the package stays small and runs in browsers, Workers, Node and Bun: zip it, tar it or send it over HTTPS.
- Each mandate's own signature is left to `verifyMandate` with the person's keys.
- Never publishable: not in `PUBLISHABLE`, so a registry refuses it.
- Out of scope, as decided: a per-field edit history, which stays the custodian's own audit trail.
- New test suite: `test/handover.test.ts`.

## 0.111.1 — The mortgage application, exported

Published 2026-12-27. Patch: the package's exports and one rule loosened. 0.111.0 was never published to npm; install this. `bun add personal-finance-protocol@^0.111.1`.

- **The mortgage application's schemas are exported** from the main and `schemas` entries: `MortgageApplication`, `MortgageBorrower`, `Declarations`, `SubjectProperty`, `RefinanceDetails`, `GiftOrGrant`, `OtherNewMortgage`, `PostalAddress`, `ApplicantIdentity`, `GovernmentMonitoringAnswers`, the `HMDA_*` lists, `ssnShapeOk` and `itinShapeOk`. 0.111.0 defined them but left them out of the package's entries.
- **A home the owner lives in may carry net rental income.** 0.111.0 refused `netMonthlyRentalIncomeCents` on real estate owned whose intended occupancy is primary, but a two-to-four unit home the owner lives in, or one with an accessory dwelling unit, earns rent.
- "I do not wish to provide" may still be selected beside an ethnicity, race or sex: the record keeps what the applicant checked, and Regulation C has the lender report what was selected. (Checked from memory: the regulation's text couldn't be fetched on 2026-12-27.)

## 0.111.0 — A mortgage application, natively

Published 2026-12-27. Minor: new optional fields and blocks on the household and application, and three looser fields. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.111.0`.

The owner reversed the 0.103.0 decision against a structured URLA (2026-12-27): every question on the Uniform Residential Loan Application now has a home in PFP, so a shopper's custodian can hand over or deliver a full mortgage application in this protocol's own formats, with no JSON of its own. The names are this protocol's; no MISMO mapping is published. PROTOCOL section 9, "What a shopper can share", has the layers.

- **Household** (any product can use these):
  - `PostalAddress`: an address in parts, US (state and ZIP code) or foreign (region and postal code).
  - On a person: `residences` (current, former and mailing, with housing, monthly payment and how long), `alternateNames`, `languagePreferences`, `militaryService` (served, statuses, dates, when active duty ends).
  - `employment`: current and former jobs, with employer, position, address, phone, dates, months in the line of work or at the employer, whether employed by a party to the transaction, and self-employment (ownership share and percent, business type, name and age).
  - Income gains `id`, `employmentId`, the URLA's `subtype`s (base, overtime, bonus, commission, military entitlements and the 21 other-income types), `stated` (the amount and how often, as given), `since` and `description`.
  - `obligations`: alimony, child support, separate maintenance, job-related expenses.
  - An `other_asset` asset for what isn't an account: earnest money, stock options, a trust account, sale proceeds, borrowed funds, credits such as sweat or trade equity, and more.
  - Real estate owned: `postalAddress`, `holderIds`, `ownershipPct`, `status` (retained, pending sale, sold), `intendedOccupancy`, monthly insurance, taxes and dues, gross and net rent. A valuation may be the `owner_estimate`.
  - Accounts: `institutionName` for one typed in by hand, `accountNumberLast4`, `accountNumber` (sensitive), `monthlyPaymentCents`, `monthsRemaining`, `paidOffAtClosing`, `nonBorrowerOwnerName`; wrappers `installment`, `lease`, `charge_card`, `other_liability`.
  - **Looser:** an account's `institutionId` and `sync` are optional (one of `institutionId` and `institutionName` is required), and a property's `fips` and text `address` are optional (one of `address` and `postalAddress` is required).
- **An application's `mortgage` block**, for a loan only: per borrower, marital status in Regulation B's three values and the unmarried addendum, dependents and their ages, homeownership education and housing counseling (completed or not, date, format, agency), 12 months of rent, years of school, and the declarations (5a and 5b) with their follow-ups and dates. Then the mortgage type, lien position, the subject property (address or to be determined, year built, mixed use, construction, attachment, project, legal description, estate, title, trust, association dues, manufactured home details, an existing clean energy lien), refinance details, other new mortgages, expected rent, and gifts and grants.
- **`identities`** on an application: each applicant's SSN or ITIN and date of birth, refused unless the consent says `ssn` or `dateOfBirth`. Shapes only: an SSN that was never issuable and an ITIN outside the IRS's ranges are refused.
- **`governmentMonitoring.applicants`**: each applicant's ethnicity, race and sex, with Hispanic origin, Asian and Pacific Islander detail, tribe, "I do not wish to provide", and how they were taken. Refused without a `mortgage` block and a consent saying `governmentMonitoring`; a visual-observation record is refused unless the application was taken face to face. `{ collected }` alone stays valid.
- **Fair lending:** none of these is in the field dictionary, so no rule reads marital status, dependents, age, language, prior names or demographics. A test checks it.
- These rules hold whatever version a record states, since no earlier record could carry the fields.
- Not verified: the lists were written from the form as known on 2026-12-27; Fannie Mae's site refused an automated fetch of the printed form that day.
- Fixtures: `urlaHousehold` and seven invalid households; `urlaMortgageApplication` and thirteen invalid applications. New test suite: `test/urla.test.ts`.

## 0.110.1 — A large page checks in milliseconds

Published 2026-12-27. Patch: the package's page check and the registry Worker. No schema or rule changes. `bun add personal-finance-protocol@^0.110.1`.

- **`expandPage` builds a page's Merkle tree once.** It took each record's proof from `inclusionPath`, which rehashes the sibling subtrees every time: about 215,000 hashes for a page of 464 records, over the registry Worker's 600 ms CPU limit, so a pull of such a page failed with Cloudflare's error 1102. The new `allInclusionPaths` gives the root and every proof together with one hash per node (1.3 ms for 464 records), the same proofs byte for byte. Anyone expanding signed pages with the package gets the same speedup.
- **Treasury search reads a pointer per result.** The registry keeps, for each instrument and publisher, its newest price (`asOf`), updated as prices are published or pulled, so `search_instruments` no longer lists every price ever published. An instrument with no pointer yet is found by listing at most 5,000 price index entries, and the answer says `incomplete` if that wasn't enough.

## 0.110.0 — Searching Treasuries and investment accounts

Published 2026-12-27. Minor: two operations, a newly publishable kind and new service roles. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.110.0`.

- **`search_instruments`** (`POST /v1/registry/instruments/search`, and the MCP connector): instruments from approved publishers by asset class, Treasury kind (bill, note, bond, TIPS, FRN), maturity range or CUSIP, ordered by maturity (matured ones left out unless asked for), each with its latest signed price from the same publisher (buy, sell, end of day and the yield it computed, with the day and source). The registry indexes an instrument's facts and a price's instrument and date, so a search reads only what fits.
- **`search_investment_products`** (`POST /v1/registry/investment-products/search`, and MCP): investment accounts by wrapper, opening amount, kind, the most advisory fee, Treasury auction access and fractional shares, ordered by name. **`investment-product` records are publishable.**
- Both filter published facts: no advice, no ranking. They're open, like `discover_products`, and in `/openapi.json`. `InstrumentSearch`, `InvestmentProductSearch` and their filters are exported from `protocol`.
- **Eight more `serviceRoles`**: `quote_routing`, `shopper_custodian`, `ratings`, `directory`, `email_verification`, `phone_verification`, `pricing_engine`, `agent_platform`. Email and phone verification are their own roles, never identity verification. An open registry isn't a role; its manifest's `registry` entry says so.
- **Publisher listings give `capabilities`**, the capability names in the manifest the registry holds, beside `serviceRoles`. `/directory/` shows both: what each publisher does for others and the APIs it serves.
- Site: the ecosystem page and llms.txt name the new searches; the quickstart lists ten connector tools.
- Fixtures: `verificationServiceRoles`, `registryIsNotARole` (manifest).

## 0.109.3 — One publisher says its roles too

Published 2026-12-27. Patch: the registry Worker. No schema or rule changes. `bun add personal-finance-protocol@^0.109.3`.

- **`GET /v1/registry/publishers/:id` gives `serviceRoles`**, or null, as the list has since 0.109.2. Before, one publisher's registration left the field out, so a reader checking one publisher could take a publisher with roles for one without.
- A test pins that an approved publisher registering again on the same domain with unchanged keys stays approved, its keys as pinned (re-registering is how a publisher has its manifest read afresh).

## 0.109.2 — Who's on PFP

Published 2026-12-27. Patch: the website and the registry Worker. No schema or rule changes. `bun add personal-finance-protocol@^0.109.2`.

- **`/directory/`**, read live from the registry in the reader's browser:
  - **Live on PFP:** approved publishers, grouped by what they do for others, with the domain where the registry fetched their manifest and the legal name its operator checked.
  - **Coverage:** institutions by category, with on PFP, reachable through a service and listed counted separately, and a total row for each.
  - **Look up an institution** by name, or exactly by an identifier such as `nmls:12345`, `fdic_cert:`, `lei:` or `domain:`, optionally within a category.
  - It's in the header, on the home page, and linked from each provider page, filtered to its category (`/directory/?category=mortgage`).
- **`GET /v1/registry/publishers`** gives each publisher's `serviceRoles`, from the manifest the registry already holds, or null.
- The static site's link check reads a link with a query as the page it names.

## 0.109.1 — Four fixes to what a provider needs first

Published 2026-12-27. Patch: fixes to 0.109.0, which wasn't published to npm. `bun add personal-finance-protocol@^0.109.1`.

- **A held request is delivered only while it's open.** `release_contact` on a request held for a provider refuses one that expired, was withdrawn or closed, so the provider never gets `quote_request.created` for it.
- **A stricter variant can't slip past.** The router holds a request for what every scenario and variant the provider takes needs: the union of contact details and addresses, with the strictest identity level and credit pull (tri-merge, then hard, then soft).
- **`serviceRoles` on the manifest**, as on Institution, for a keys-only service such as a signing service that publishes no institution record.
- **An address alone.** A contact release may carry only an address, with no email, phone or name, under a consent naming the address. A provider that needs only the property address gets only that.
- Fixtures: `addressOnly` (contact release); `keysOnlySigningServiceWithRole`, `serviceRoleTwice` (manifest).

## 0.109.0 — What a provider needs first

Published 2026-12-27. Minor: new optional fields and one new enum value. Every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.109.0`.

Anonymity fits some products and providers, not all: most insurers need the property's address to quote, and many SBA lenders want a full application. A provider can now say what it needs before it answers, and a shopper's agent can tell the shopper before they choose.

- **`accepts[].requires`** on a provider profile (`ProviderRequirements`): `contact` (`name`, `email`, `verified_email`, `phone`, `verified_phone`), `address` (`property`, `residential`), `identity.verifiedAtLeast` (the `minimumAssurance` levels), `creditPull` (`soft`, `hard`, `tri_merge`), `checks` (the product identity-check codes), and `checksFrom` and `creditFrom`, the services whose signed checks and reports it accepts. Empty or absent means anonymous.
- **The reference router holds a request** for a provider that needs contact details, an address, a verified identity or a credit pull, and says so in `submit`'s `awaiting`. `release_contact` supplies them before a quote; once everything is there, `quote_request.created` reaches the provider, then `contact.released`. A provider's own `checks` never hold a request back.
- **Addresses, under their own consent.** `ContactRelease` people may carry `addresses` (a property and a home address, one of each). `DataSharingConsent.addresses` names which kinds it shares, and sharing one needs the person present. The router never releases an address under a consent for email and phone alone.
- **A credit authorization for a quote.** `CreditAuthorization.purpose` gains `quote`, for a pull a provider makes before it answers.
- **`Institution.serviceRoles`**: what an institution does for others (market, property or flood data, e-signatures, managed hosting, credit, identity, income and assets, appraisal, settlement), so a directory can group services.
- **Registry: a record that moved between pages is taken.** "Already on another page" is judged against that page as it is now, so a feed that re-splits its pages, or a refresh that shifts records along, no longer has records refused as doubled. A page with a refused record is read again from the next copy of the index, and the pull still ends. A pull state from before this release is read again from the start once.
- Site: the lenders, insurers and SBA pages say a provider can list what it needs first; the ecosystem page says investment products and Treasury bills, notes, bonds, TIPS and FRNs (`instrument`) are in the protocol, with no product screening for investments yet.
- Fixtures: `insurerNeedsAddressAndVerifiedEmail`, `lenderNeedsSoftPullAndChecks`, `requiresAnAddressTwice`, `checksFromWithoutChecks`, `unknownCreditPull` (provider profile); `propertyAndHomeAddresses`, `twoPropertyAddresses` (contact release); `propertyDataService`, `unknownServiceRole` (institution); `propertyAddressWithPersonPresent`, `addressWithoutPersonPresent` (mandate).

## 0.108.2 — Anonymous where it fits, and large pages pulled

Published 2026-12-27. Patch: the registry Worker and the website. No schema, rule or registry record changes. `bun add personal-finance-protocol@^0.108.2`.

- **Large record pages pull without running out of time.** The pull call that fetches and checks a page of more than one batch (100 records) now stops there and answers `next` for the same page, before verifying any record. The next call verifies the first batch from the checked copy. A page of hundreds of records checked and then ingested in one call ran past a Worker's CPU limit. Each call still verifies every record it ingests against the publisher's current keys.
- **Anonymity is the provider's choice, and the site says so.** The home, lenders, insurers and SBA pages say a provider states up front what it takes: anonymous quote requests where they fit, or full applications where it needs more, as most insurers (who need the address) and many SBA lenders do.
- The quickstart points a provider to `/join/`, to host PFP itself or go live through a managed host.

## 0.108.1 — A page for each kind of provider

Published 2026-12-27. Patch: the website and docs only. No schema, rule or registry record changes. `bun add personal-finance-protocol@^0.108.1`.

- **Join as a provider** (`/join/`): the two ways onto PFP, hosting it yourself (keys and manifest, registering a domain, the operator's identity check, profile and products, the integration check) or through a managed host on the provider's own subdomain and grant, with the managed hosts we know of.
- **A page for each kind of provider**, each saying what arrives and what the provider does with it, starting with the quote request: mortgage and consumer lenders (`/lenders/`), banks and credit unions (`/banks-and-credit-unions/`), insurers and agencies (`/insurers/`), and SBA and small business lenders (`/small-business/`).
- **Contact details, and whether they're verified** (on `/lenders/`): what `contact.released` carries, each email and phone with its `verifiedAt` and the channels the person agreed to. The home page no longer lists verified contact details among what a provider can require up front, since a profile's `accepts` can't ask for them.
- **Web Bot Auth, named:** the home page, `/lenders/` and `/ecosystem/` say an agent can sign with RFC 9421 and IETF Web Bot Auth so a lender's edge can check which agent is calling, and that an agent's signature never stands for the person's approval.
- **The ecosystem** (`/ecosystem/`): data and verification services (credit, identity and KYC/AML, income, property and market data, e-signature, appraisal and settlement), AI platforms, registries, directories and managed hosts.
- The docs list gains a "For providers" group, llms.txt lists the new pages, and the home page links to them. Questions about joining go to join@personalfinanceprotocol.org.
- VERSIONING.md: in a workspace, change the range in every package.json that declares the package.

## 0.108.0 — A directory of every US institution

Published 2026-12-27. Minor: the registry's lender directory reads more from listings, and it gains a coverage endpoint. No record rule changes, and every record valid before is still valid. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.108.0`.

The directory can now hold thousands of institutions listed from public filings, such as FDIC and NCUA call reports, the FFIEC HMDA panel and SBA's loan data, and still say plainly which ones are on PFP.

- **More identifiers.** The directory reads `rssd_id`, `lei`, `sba_lender_id`, `naic_code` and `crd_number` from public records, and the same schemes from an institution's own record. `lookup_lender` takes `rssd:`, `lei:` (uppercased), `sba_lender_id:`, `naic:` and `crd:`. A value without its scheme's form isn't indexed, and a lookup with a malformed one is refused.
  - They find a listing but never let an institution's own record take one over. That still needs the domain it proved, or the NMLS id, FDIC certificate or NCUA charter the operator recorded at approval.
- **Kinds and categories.** `lookup_lender` narrows by `kind` (an Institution kind) or `category`: `depository`, `mortgage`, `sba`, `insurance`, `investment`, `service` or `other`. Data and verification services are their own category, apart from lenders. Each result says its `kind` and `category`. `DIRECTORY_CATEGORIES` and `directoryCategory` are exported.
- **Whether it still operates.** Results carry `institutionStatus` (active, merged, closed or failed) and `successorId`, read from the institution's own record first, then from `institution_status` and `successor_id` in a listing.
- **`GET /v1/registry/directory/stats`** counts institutions by category and status: `onPfp`, `reachableViaService` and `listed`, labeled as the lookup labels them. A listing an institution's own record took over counts once, and the statuses are never added together.
- **Republishing refreshes the directory.** Republishing an unchanged record now updates what the directory reads from it, so listings published before this release pick up their kind and status on their next pull.
- **Publishing at that size needs nothing new:** a hosted record index (0.81.0) of signed pages (0.82.0), pulled page by page. PROTOCOL's "A directory of every US institution" says how.
- llms.txt mentions the new identifiers, filters and coverage counts.

## 0.107.2 — Telling AI assistants when to call

Published 2026-12-27. Patch: the website only. No schema, rule or registry record changes. `bun add personal-finance-protocol@^0.107.2`.

- **llms.txt says when to call PFP instead of reading pages:** the public MCP connector and REST API for screening a scenario (`eligible`, `ineligible` or `needs_info`, with reasons), finding and looking up lenders and licensed people, and checking letters and records against their signers' keys.
- **The site describes itself in schema.org JSON-LD:** the website, the package and its repository, the public API, and the founding member.
- **The home page names Safe Rate** as founding member and reference implementer, as GOVERNANCE.md does, beside the open, royalty-free licensing.

## 0.107.1 — The home page tells the whole story

Published 2026-12-26. Patch: documentation only. No schema, rule or registry record changes. `bun add personal-finance-protocol@^0.107.1`.

- **The home page and the README open with what PFP is for:** the handoff between people, their AI agents and financial institutions. They also cover profiles people own and take with them, records signed with classical and post-quantum keys, a person present for the acts that matter, and the standards PFP works with (MCP, WebMCP, A2A, UCP, OpenAPI 3.1, OAuth 2.1, Poppy, WebAuthn, W3C DIDs, RFC 9421, JSON Schema 2020-12, FDX and schema.org).
- The home page links the provider kit and the checker.

## 0.107.0 — Half-stories are real

Published 2026-12-26. Minor: a new unit value for attributes, and the attribute registry changes. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.107.0`.

- **`stories` is no longer a count.** It now has its own unit, `stories`, and keeps its range of 1 to 10. 0.106.0's whole-number rule refused 1.5 or 2.5 stories, but half-stories are ordinary assessor and insurance classifications (a Cape Cod, a Victorian), not mistakes. The rule still applies to the four attributes that count discrete events or objects, where a fraction can't mean anything: `claims_5y`, `violations_3y`, `at_fault_accidents_5y` and `roof_face_count`.
  - The rule reads an attribute's unit from the registry the checker holds. A signer or verifier still on 0.106.0 keeps refusing half-stories until it upgrades, or until it's given this release's attributes through its `attributes` option.
- `Attribute.unit` gains `stories`.

## 0.106.0 — A count is a whole number

Published 2026-12-26. Minor: a new rule for property facts written for 0.106.0. Records written for earlier versions keep the earlier rule. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.106.0`.

- **A count is a whole number.** Five registered attributes have unit `count`: `claims_5y`, `violations_3y`, `at_fault_accidents_5y`, `stories` and `roof_face_count`. Before this release, a value like 2.5 prior claims passed every check, even though no real count can be a fraction. Three of them feed insurance pricing.
  - Signers (`signPropertyFacts` and the edge signer) refuse a fractional count on a 0.106.0 record (`bad-attribute`). A verifier refuses one when it checks attributes (`propertyFactsIssues`' `attributes` option). Both judge the rule by the record's `schemaVersion`.
  - `propertyFactAttributeProblems` and `propertyFactAttributeIssues` take an optional `schemaVersion`. Without one, facts are judged as a record written now.
  - `checkAttributeValue` refuses a fractional count in a registered attribute's answer.
  - `AttributeDef` gains an optional `unit`.
- The attribute registry itself is unchanged. No maximum was added to `roof_face_count`: what counts as a plausible value is the publisher's job to check.

## 0.105.0 — A managed host signs quotes for its providers

Published 2026-12-26. Minor: a new optional field on quotes and on a manifest's managed host. The new rule applies to quotes written for 0.105.0. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.105.0`.

Signed quotes now follow prequalification letters for managed hosts. A host that serves a lender or broker can sign that provider's quotes, and anyone can check the host was allowed to.

- **`ManagedHost.quotes`** (default false), beside `letters`, lets the host sign quotes for the publisher.
  - Pinning: granting it widens the signing set, so it needs a keyChange signed by the pinned keys, and a host's own keys can't grant it.
  - A grant without `quotes` hashes as before, so no existing pin changes.
- **`Quote.host`**: the domain of the managed host that signed the quote.
  - It is a claim (`host` in `quoteClaims`), so who signed can't be swapped or stripped.
  - A quote its provider signs carries no `host` claim, so quotes signed under 0.104.0 still verify.
  - From 0.105.0 a quote names a host only when signed.
- **`quoteSignatureIssues(quote, providerKeys, at, { providerHost })`**: `providerHost` gives the provider's host grant (`hostFromManifest`). A quote naming `host` verifies against the host's keys only when it names that grant's domain, the grant has `quotes`, and the grant hasn't ended at `at`. Otherwise it is checked against the provider's own keys, as before. `allowExpired` is unchanged.
- `signQuote` and the edge signer's `signQuote` take a quote with `host`. The host signs with its own keys.
- TypeScript: `ManagedHostT`, the parsed type, now has `quotes: boolean`, as it has `letters`. Code that writes a parsed grant by hand adds `quotes: false`; `ManagedHostInput` leaves it optional.
- The edge signer's `signQuote` and `normalQuote` read a quote with a placeholder signature, as letters do, so a host-named quote passes the new rule while it is signed. The hash and claims are unchanged.

## 0.104.0 — Signed quotes, and a manifest's keys kept as a history

Published 2026-12-26. Minor: new optional quote fields and new entry points. Rules that are new apply to quotes written for 0.104.0. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.104.0`.

- **A manifest's `recordKeys` is a key history, never derived from live secrets.** Publishers have built `recordKeys` from the signing secrets loaded at startup. That drops retired keys on the first rotation, with no `validUntil` and no signed keyChange, so registries hold the update and old signatures stop verifying. It also makes a leak impossible to mark `compromised`, and turns the edge signer's stale-key check into a comparison of the keys with themselves.
  - The provider kit now says so in what a provider must never do, in keys.md's common mistakes, and as a milestone 1 check.
  - PROTOCOL section 11a, the README, `createEdgeSigner` and `kidsFromManifest` say it too.
- **`initialRecordKeysFromSecrets`**, on the new entry `personal-finance-protocol/keygen/setup`, gives the public halves of keys already held, with the `validFrom` the set took effect. It is for a setup script that writes the committed key file once, and for tests. The entry has only `node` and `bun` conditions, so a Worker bundle can't import it. It checks that the ES256 private key belongs to its public point.
- **`kidForPublicKey(jwk, prefix?)`** on `/keygen` and `/manifest`: a key's RFC 7638 thumbprint.
  - It hashes `crv`, `kty`, `x` and `y` for EC, or `alg`, `kty` and `pub` for ML-DSA, with SHA-256, in base64url.
  - It refuses private members and malformed keys.
  - For an EC key it equals the thumbprint request signing already uses.
- **`capabilitySpecUrl(capability, version?)`** and `SPEC_BASE` on `/manifest`: the `spec` URL a manifest lists.
- `/manifest` exports the types `ManifestInput`, `RecordKeyInput` and `ManagedHostInput`.
- **`/schemas` carries the operations.** `protocol.OPERATIONS` (every operation's request and response schemas), `protocol.Screening` and the quote claims. The operations moved to `src/protocol/operationsSchema.ts`, which imports nothing from `node:`. The main entry exports the same objects as before, and `Screening` is now exported there too.
- **Signed quotes** (`typ` `pf-quote+jwt`). A quote may carry `signature` and `cosignatures` by keys its provider's manifest lists. They follow the prequalification letter and property facts pattern:
  - the claims are the quote id, the provider's institution, `expiresAt` and the canonical hash of the quote with defaults filled in;
  - `signQuote` is in the main entry and on the edge signer, which refuses an invalid quote with `bad-quote`;
  - `quoteSignatureIssues` is in `/verify` and `/verify/edge`. It judges keys at the verifier's time and refuses fields the signature doesn't cover. It also refuses a key retired before the quote was made, a quote dated in the future, and an expired quote unless `allowExpired` is set;
  - a quote is not in `PUBLISHABLE` and never goes to a registry. A signature shows origin; it doesn't make an estimate or indicative quote binding;
  - from 0.104.0 `cosignatures` need a `signature`;
  - `conformance/signing.json` adds a signed quote and four refusals. Its other signatures were regenerated with it: they're randomized, and the claims are unchanged.

## 0.103.1 — An expired watch stays expired

Published 2026-12-25. Patch, released before 0.103.0 reached npm. From the audit of 0.103.0.

- A watch past its expiry, but not yet marked expired by the router's tick, could be edited (`update_watch`) or resumed. Both now mark it expired first and refuse it. A paused watch expires too, so resuming one after its expiry can't bring it back.

## 0.103.0 — Directories, ratings and promptness, relationships from either side, and the person's own acts

Published 2026-12-25. Minor: new record kinds, fields and enum values. Rules that are new apply to records written for 0.103.0, apart from registry checks on new kinds and fields. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.103.0`.

These are the owner's calls on the integrator audit's open items, with the auditor's guardrails.

- **Relationships publish from either side, labeled by who says so.** `relationship` is a published kind.
  - The principal publishes its own. A broker or agent publishes its own only as the new source `agent_self_reported`, which readers show as unverified. Anyone else publishes one only from a public filing.
  - New statuses `invited` and `rejected` are never published.
  - `relationshipsInForce` picks, per principal, agent and kind, the principal's latest record, then a filing's, then the agent's. So a principal's terminated record overrides a broker's claim.
  - `findRelationship` never lets an agent's own word authorize acting for a principal.
- **Ratings are published as the rater's opinion.** `rating` and `rating-methodology` are published kinds. A registry takes a rating only:
  - under the rater's own namespace and methodology;
  - marked publishable, with its sample size;
  - never of the rater itself or its own people.

  A rating may rate one person (`personId`) and carry a score and a tier, on a dimension that has both.
- **Promptness attestations** (new kind `promptness-attestation`) are an honest accounting with no minimum sample and no grade:
  - delivered, acknowledged and answered counts, and how many were on time;
  - mean, median and 90th-percentile minutes;
  - the period, and the commitments measured against.

  A registry publishes one only about a provider with a provider profile there, and only in the measurer's own name. The reference router's `promptnessAttestation` builds one, and `promptness` adds medians and percentiles. A provider's business hours can list `holidays`, which don't count against it. New decline reason: `channel_refusal`.
- **Watches:**
  - weekly and monthly digests;
  - a `digest` watch with no threshold, which keeps going;
  - refinance metrics `monthly_savings_cents` and `upfront_cost_cents`;
  - `rateSheetAsOf` on observations;
  - `list_watches`;
  - `update_watch` changes channels, cadence, quiet hours and expiry, each checked as at creation.
- **Sharing:**
  - a data-sharing consent shares the date of birth and the government monitoring answers only when it says so (`dateOfBirth`, `governmentMonitoring`), and only with the person present;
  - `narrow_document_share` takes documents out of a share without revoking the consent (adding one still needs a new, human-present consent), and the provider gets `documents.unshared`;
  - an application can be exported as a `package`.
- **Insurance applications:** Application `kind` gains `insurance`.
- **Directories:**
  - Institutions gain `displayName`, `formerNames`, `headquarters` (state, city, country), `status` with `statusDate` and `successorId`, `logoUrl` and `applyUrl` (a registry takes both only on the publisher's proven domain), `publicContact` and `businessChannels`.
  - From 0.103.0 only a bank, credit union or insurer must name a charter.
  - A person's `applyUrl` is held to the publisher's domain too, for profiles written for 0.103.0.
  - Person roles add real estate and insurance agents and brokers.
  - The registry's directory reads an institution's headquarters state.
- **Contact releases:** a person's name may be left out when one of their contacts is verified.
- **A hub that only routes to its network** needn't list delivery channels of its own.
- **The person's own acts are marked `humanOnly`** in `OPERATION_ACCESS`. MCP tools carry the mark and standard annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). Revoking consent is never marked.
- **City:** `geo.city` on a scenario: letters, spaces and `. ' -`, no digits. Rules and limits never read it, and PROTOCOL section 18 says to leave it out in a small town.

Declined, as the owner decided:
- a structured URLA, and the 300 fields that would mirror it (MISMO is named as an export format only);
- storefront content: testimonials, photos, video, social links and third-party reviews;
- OAuth, RFC 8414 and 9728, and Poppy discovery schemas;
- Treasury watches (deferred);
- a state license field on a person profile, since a state license is already a license record of its own.

## 0.102.0 — Types for every schema, a schemas entry for the edge

Published 2026-12-25. Minor, for TypeScript and Workers: no record's rules change, and the JSON Schema is the same apart from the version in each `$id`. **Before 1.0 a caret range stops at the next minor**: `bun add personal-finance-protocol@^0.102.0`.

- **Every schema has an exported type.** 180 schemas that had none now export `type X = z.infer<typeof X>`, and every record kind exports `XInput` (`z.input`: what a caller may pass before defaults are filled in).
- **`validateRecord` is typed by kind.** With a kind named in code, `validateRecord("quote", x)` returns a `Quote` with no cast; with a string it works as before. New: `RecordKind`, `RecordOf<K>`, `RecordInputOf<K>` and `ValidateRecordResult<K>`.
- **`personal-finance-protocol/schemas`**: every record's schema and type, `ROOTS`, `validateRecord` and `validateWith`, with nothing from `node:`. It exports the same schema objects as the main entry, under the same names and namespaces. To get there, the schemas of mandates, the protocol envelope, shopper notifications, watches, events, key bindings, Poppy mandates, prequalification, signing, closing and audit moved into their own modules (`mandatesSchema` and so on), which their old modules re-export. Every import path that worked still works.
- **`verify/edge` has its own declarations.** Its types used to be `verify`'s, which import `KeyObject` from `node:crypto`, so a project without `@types/node` (a Worker, a browser app) failed to type-check against it. The build now writes `dist/verify-edge/` with an opaque key type in place of node's, and a test type-checks against it without `@types/node` or `skipLibCheck`.
- **Types that said less than the schema:**
  - `RecordKey`'s input type was `unknown`, so a manifest's keys type-checked as anything. Its runtime is unchanged.
  - `PinnedSet` checked its keys and host as `unknown`, against a hand-written `PinnedSetT`. It now checks them as `RecordKey` and `ManagedHost`, and `PinnedSetT` is the schema's type.
  - Key pinning is exported from the `protocol` namespace.
  - The loose slots in `OPERATIONS` (an events page, a transaction, a lock change, a provider's commitments, the compliance timeline, submitted property facts) are typed. They are as loose as before at run time; signed property facts stay unparsed so their signature still covers them.
  - `FactVerification` and `UnderwritingVerification` name the two schemas called `Verification`: the fact-level status in core, and the underwriting record.
  - A cast in the quote's buydown check is gone.

Not in this release: generic types for the rule context and the WebMCP executor (`unknown` already accepts the typed records), and edge signing for vouches, key changes and attributions, which needs its own release and test vectors.

## 0.101.1 — Scenario attributes carry codes, not identity

Published 2026-12-25. Patch, released before 0.101.0 reached npm. From an audit of 0.101.0.

- **`Scenario.attributes` follows the scenario's anonymity rule.** A scenario's open strings are codes or short labels, and 0.101.0's new attribute values weren't checked like the rest. A string value now refuses an email address, a link, a run of seven or more digits or nine digits with separators (a phone, Social Security or account number) and hidden characters. Codes, dates and labels such as `0.2 PCT ANNUAL CHANCE` still pass.
- **One value per attribute.** An `attributeId` given twice is refused; before, a rule read whichever came first.
- Fixtures: `attributeDateAndFloodLabel` (valid); `attributeValueEmail`, `attributeValueSsn`, `attributeIdTwice` (invalid).

## 0.101.0 — What quotes, scenarios and SBA and insurance records were missing

Published 2026-12-25. Minor: new optional fields and enum values; nothing that was valid stops being valid. **Before 1.0 a caret range stops at the next minor**, so `^0.100.0` never reaches this release: take it with `bun add personal-finance-protocol@^0.101.0`.

From an integrator's audit against the protocol. Each item was checked against the code and PROTOCOL.md first; what was declined, and why, is at the end.

- **Quotes**
  - `detail.pricedLockDays`: the lock period a price assumes. It isn't a lock: an indicative quote still never holds one.
  - `detail.sellerCreditCents`, and a plain-text `note` from the provider (disclosures stay in `disclosures`).
  - Mortgage insurance: `coveragePct` and `insurer`.
  - SBA: `sba_guaranty_fee` as a financed fee, and `detail.sba` with the guaranteed amount and a 504 loan's third-party loan, debenture and borrower contribution. The program, guaranty share and fee schedule stay on the product.
  - Insurance: `termMonths`, `installments` (monthly premium and installment fee) and `waitingPeriodDays`.
  - A market estimate's basis can be `rate_filings`.
  - A fee can be a range (`rangeCents`) before it's known exactly.
- **Scenarios** (still anonymous and strict)
  - `geo.cbsa`, which CBSA-offered products now read.
  - `firstLien` gains `rate`, `monthlyPaymentCents` and `remainingTermMonths`, with fields `firstLienRate`, `firstLienMonthlyPaymentCents` and `firstLienRemainingTermMonths`.
  - `lockDays` (the `lockDays` field now resolves from it), `housingCosts`, and an `insurance` block (policy form, dwelling valuation, effective date).
  - `attributes`: registered attribute values without saying whose, read by rules as `attr:<id>`. A caller's input still wins. Like the rest of a scenario, it carries only what the product's rules and questionnaire name.
  - SBA: `business.franchise`, `jobsCreatedOrRetained`, `sba504Goal`, `useOfProceeds` and `equityInjectionCents`.
  - A property can say whether its solar panels are owned, leased or under a power purchase agreement.
- **Disclosures and acknowledgments**
  - A `disclosure_acknowledgment` can name a provider instead of a quote, for a disclosure acknowledged before any quote exists, such as an affiliated business arrangement disclosure at referral (12 CFR 1024.15). It names one or the other, and only a quote's covers a lock.
  - A disclosure can carry its `version`, and an `affiliation`: the affiliate, the relationship in plain words, and any ownership share.
- **Documents:** `homeowners_policy`, `purchase_contract` and `gift_letter` are document kinds, as they already were in information requests. `periodOrDate` is optional, since an upload can come before anyone reads its date.
- **Institutions and sources:** kinds `certified_development_company` and `small_business_lending_company`, identifier `sba_lender_id`, public source `sba_foia`, insurance line `dic` (difference in conditions), peril `wildfire`, and `npn` on a request's preferred originators. A request can name the one it renews (`previousRequestId`).
- **Managed hosting:** a manifest with no operations may rely on a managed host's keys, as one with operations already could. The registry's publisher listing now names the kinds a host signs for a host-vouched publisher, instead of "everything" (it never signed the institution record).
- **The README's install section** says how caret ranges behave before 1.0.

Declined, because they conflict with the protocol's rules:
- A host signing the publisher's `institution` record, a host subdomain as proof of the publisher's domain, or records fetched from the host's domain: each would let a host speak for the publisher's identity (PROTOCOL 11b).
- Indicative quotes without a product id: mandate scoping and the authority checks key on it.
- More than three variants, or variants in several states (PROTOCOL 9); a city, coordinates or a franchise code on a scenario (PROTOCOL 18); a service's parcel id in signed property facts.
- An acknowledgment without a person, and IP address, user agent or email stored on mandates: every mandate names the person who signed, and the signature is the record.
- Application-layer encryption, which waits for 1.0 (PROTOCOL 18).

## 0.100.0 — Price adjustments, and fields pricing tests

Published 2026-12-25. Minor: new fields, scenario values and an experimental price adjustment schema. Records written for earlier versions are unaffected.

- **Price adjustments (experimental).** Base rate sheets stay private, but many adjustments are published, and a lender may choose to show its own so an agent can explain a price.
  - `PriceAdjustmentRule`, on a financing product's new `priceAdjustments`: a key, an optional plain-text label, a source (`agency`, `investor`, `lender`), a condition (`when`), and `pointsDelta`, `rateDelta` or `waives` (`"agency"`, or adjustment keys). Published ones can cite their document, section and check date.
  - `PriceAdjustment`, on a financing quote's new `detail.priceAdjustments`: what applied, with `waived` and `waivedBy` for those a waiver took off.
  - Signs are the borrower's, like `discountPoints`: positive points cost more, and positive rate raises the note rate.
  - Keys are unique; a waiver names adjustments in the list, never itself; and conditions get the same checks as a credit product's eligibility rules, so an adjustment can't test age or household size. Labels and notes are plain text.
  - `priceAdjustmentsFor(rules, ctx)` lists what applies to a scenario, what's waived, what can't be decided yet (with the fields to ask for), and the totals.
- **`evaluateCondition(when, ctx, cache?)`** decides one condition or condition group the way rules are decided: true, false, or `"unknown"`, with the fields it read. Share one cache across a table so each field resolves once.
- **Types for conditions:** `ConditionT`, `CheckT` and `CheckOp` are exported, for code that imports types only.
- **New fields:**
  - `selfEmployed`: stated in `scenario.borrower.selfEmployed`, or derived from any borrower's self-employment income in the household.
  - `vaFirstUse` and `vaFundingFeeExempt`, in `scenario.borrower`: the VA funding fee depends on both (38 U.S.C. 3729). A subsequent use pays the higher fee even when the entitlement was restored.
  - `incomePctOfAmiFannieMae` and `incomePctOfAmiFreddieMac`: qualifying income as a percentage of that agency's tract AMI. Each agency publishes its own AMI, so each field names whose it divides by, and with no table from that agency it's unknown, never another agency's. The agencies' tables can't be republished, so the caller supplies them in the context's limits, or supplies the percentage in inputs.
- **Documentation:**
  - A product's `borrower.residencies` listing all six residencies accepts any, and screening never asks for residency; a shorter list asks when the scenario doesn't say.
  - `SCHEMA_VERSION` is the installed package's version, not the version to stamp on documents: a document keeps the version it was written for.

## 0.99.0 — USDA's income limits, and HUD's 2027 limits

Published 2026-12-22. Minor: one new limit kind (`usda_guaranteed_income`). The registry gains three tables.

- **USDA's guaranteed loan income limits** are in the registry as `pfp:usda-guaranteed-income-2026`, from HB-1-3555 Appendix 5 (FY 2026, PN 657, effective July 13, 2026).
  - The table holds the moderate income limit by HUD area and household size, 1 to 8 people, keyed like HUD's income limits (`1703199999-4`). USDA adds 8% of the 4-person limit for each person over 8.
  - USDA names its areas as HUD does, so HUD's FY2026 file gives each area's counties and New England towns. 78 exception areas (Connecticut towns, Puerto Rico municipios, Westchester County) carry their own limits.
  - Left out: Alaska, whose limits depend on whether a place is on the road system, which no field says; and Kalawao County, Hawaii, which USDA doesn't list.
  - USDA compares the limit with the household's adjusted annual income: every adult member's income, less USDA's deductions. No field holds that, so the limit isn't a product `incomeLimit`. The caller compares and gives the answer as `usdaIncomeEligible`, as before. The `usda-guaranteed` guideline and the field's description now point to the table.
  - rd.usda.gov refuses scripted downloads, so the PDF is downloaded by hand (`research/README.md`). The table builder reads it with `pdftotext`, and checks:
    - one limit for 1 to 4 people and another for 5 to 8;
    - very low < low < moderate;
    - moderate is at least 115/80ths of the area's low limit;
    - the $122,800 floor;
    - every USDA area matches a HUD area;
    - every HUD area outside Alaska is covered.
- **HUD's 2027 FHA forward and HECM limits** (`pfp:hud-fha-forward-2027`, `pfp:hud-hecm-2027`), announced in FHA INFO 2026-29 (December 2, 2026). They were published on 2026-12-22 ahead of this release, and the weekly refresh now downloads them.
- **The table builder no longer restamps unchanged tables.** A table that differs only in `schemaVersion` is left alone, so a release doesn't change the published hashes of tables whose data didn't change.

## 0.98.0 — How brokering works

Published 2026-12-22. Minor: two new values in a quote's provider, and one rule relaxed. From Safe Rate's broker integration.

- **A broker's indicative quote may leave out the lender of record.** A broker sets indicative pricing before it places the loan with a wholesale lender, so it may not know the lender yet.
  - A broker's provider quote, which comes with the Loan Estimate after an application, must still name it (`lenderOfRecordId`). A quote response still names that lender in `onBehalfOf`.
  - An indicative quote without one names no principal, so its response leaves `onBehalfOf` out. A broker that does know the lender can still name it, and the relationship checks still apply.
  - The same holds for a broker's estimate.
  - A quote written for an earlier version keeps the old rule, so 0.97 validators and 0.98 validators agree on it.
- **A data publisher can be a market estimate's provider.** A provider now takes `kindAtQuote: "data_publisher"` and `role: "publisher"`. Use them on an estimate with a market `basis`, with `channel: "direct"`.
  - Before this, a publisher of market figures had to borrow a broker's or a lender's role, and then name a lender of record it didn't have.
  - Only a data publisher takes the publisher role. It makes no other kind of quote.
  - `pfp check --file` checks such a quote as a data publisher's.
- **New conformance fixtures** in `conformance/quote.json`:
  - valid: `brokerIndicativeBeforePlacing` and `dataPublisherMarketEstimate`;
  - invalid: `brokerIndicativeNoLenderWrittenFor097`, `publisherRoleNotDataPublisher` and `dataPublisherIndicative`.

## 0.97.0 — A misspelt key window, refused everywhere

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`, and one new rule. The auditor's suggestion after clearing 0.96.4.

- **`RecordKey` refuses a key field that looks like a known one misspelt**: `valid_until` or `ValidUntil` for `validUntil`, `compromized`, `KID`. Since `RecordKey` is what a registry reads a manifest with, the registry now refuses such a manifest. 0.96.4 caught it only in `pfp check` and `recordKeyIssues`.
  - Every reader drops an unknown field, so a dropped `validUntil` leaves a retired key valid forever.
  - A genuinely new field (`use`, `compromisedAt`) is still accepted and dropped, so a later version's fields don't break this one. Don't make `RecordKey` strict.
  - The check reads the key before parsing, since parsing removes the field. The JSON Schemas are unchanged.
  - Record keys carry no schemaVersion, so the rule applies to every manifest. A key that misspells its window has never meant what it says.
  - A new invalid fixture, `recordKeyWindowMisspelt`, is in `conformance/protocol-manifest.json`.
- **The edge signer won't start** on a manifest whose keys carry a misspelt field, with a new `SignerError` code, `misspelt-key-field`.
- **0.96.4 on npm differs from its tag.** It was built while this release's changes were uncommitted in the working tree. So the 0.96.4 package already refuses a misspelt key field in `RecordKey` and at signer startup, without these docs, tests or CHANGELOG. Its tag has none of it. Take 0.97.0.

## 0.96.4 — A misspelt key window fails

Published 2026-12-22. Patch: no schema changes. From saferate-sign and Markets adopting 0.96.2.

- **A record key field that looks like a known one misspelt now fails** in `recordKeyIssues`, `pfp check --file` and `pfp check <domain>`. Examples are `valid_until` or `ValidUntil` for `validUntil`, `compromized`, `KID`: anything that matches a known field once case and separators are ignored, or is within two letters of it.
  - Every reader drops an unknown field, so a hand-edited rotation with `valid_until` left the retired key valid forever. Before, `pfp check --file` only warned.
  - A genuinely new field (`use`, `compromisedAt`) is still allowed, as `RecordKey` allows it, so a newer version's fields aren't refused. `recordKeyIssues(keys, { unknownFields: "refuse" })` refuses those too.
  - The check covers `recordKeys`, `deliveryKeys` and `host.keys`. `recordKeyFieldIssues` gives the lists. `RecordKey` itself is unchanged: refusing there would be a new protocol rule.
- **The `signPages` docs say a kept page's signature isn't verified again.** Its kids, hash and claims are compared, which catches a changed record or page, but not a signature replaced by one from other keys under the same kids. If you don't trust your store, check what you serve with `expandPage` and `checkPublish` first. Markets noted it.

## 0.96.3 — Two sentences from OKLocate's migration

Published 2026-12-22. Patch: docs only. From OKLocate replacing its copied, strict `RecordKey` with the package's.

- **Strict at the key, open at the top** (the kit's keys.md, and the `/manifest` entry's comment). `RecordKey` and `Manifest` accept fields they don't model at the top level, for forward compatibility. The key itself (`jwk`) refuses private members (`d`, `priv`, `seed`), where a leaked secret would sit. A partner whose copy was strict needn't keep it as a leak guard. Reading "loose" as loose everywhere nearly stopped OKLocate's migration.
- **A manifest's `schemaVersion` is the version it was written for.** Don't set it from the package's `SCHEMA_VERSION`: a package upgrade would then silently claim conformance the document was never checked against. Two reviewers at one partner proposed exactly that.

## 0.96.2 — When to widen, corrected

Published 2026-12-22. Patch: docs only, no schema or code changes. From OKLocate, on 0.96.0's advice.

- **0.96.0's advice for `unregistered-value` was wrong**, and the kit (keys.md) and PROTOCOL now say otherwise. The advice was to sign with `attributes` widened by the value that arrived.
  - That can't tell a new code from a corrupted one, because the widening is driven by the value under suspicion. It turns the value check off, and a signed corrupted code is a stronger false claim than an unsigned answer.
  - Widen only with a value the authority's own published list has (for flood zones, FEMA's D_Zone domain), and tell us so the registry catches up.
  - A value outside that list is a broken ingest: don't sign it, and raise an alarm.

## 0.96.1 — The auditor's nit

Published 2026-12-22. Patch: no schema changes. The auditor cleared 0.95.0 with one nit.

- **`mlDsaFromSeed`** in `personal-finance-protocol/keygen` looks the algorithm up by its own name only (`Object.hasOwn`), so `constructor` or `toString` is refused as an unknown algorithm. Every caller passes a fixed name, so nothing was affected. A test covers it.

## 0.96.0 — FEMA's AREA NOT INCLUDED

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`, and one registry change, which a patch can't carry. 0.95.0 was tagged but never published to npm; 0.96.0 carries all of it. From OKLocate testing 0.95.0 against its real flood data before upgrading.

- **`flood_zone` lists AREA NOT INCLUDED** (attribute version 3), FEMA's code (`ANI`) for an area its flood hazard data doesn't include, as FEMA's data writes it. The source is FEMA's *Domain Tables Technical Reference*, November 2024, D_Zone, page 68, checked 2026-12-22. `research/fetch.sh` records it as a hand download, since FEMA's site refuses scripted ones. `NP` (not populated) is for FEMA's flood risk database only, not its flood maps, so it isn't listed.
  - Under 0.95.0 the signers would have refused it. A partner that passes FEMA's code through verbatim, as it should, would have caught the refusal and served the facts unsigned.
- **`unregistered-value`**, a new `SignerError` code: a registered attribute whose value is outside its listed values or range. Before, that was `bad-attribute`, which now means an unregistered attribute or a value of the wrong type.
  - An attribute that copies an outside authority's code list can be behind it. On this code, sign with `attributes` widened by the value, and report it, rather than serving facts unsigned.
  - `propertyFactAttributeProblems` gives each problem's kind: `unknown-attribute`, `wrong-type` or `unregistered-value`.

## 0.95.0 — What partners stopped copying

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`. From OKLocate, saferate-sign and Markets, each of which had copied a piece of the protocol by hand, and two of whose copies caused real bugs.

- **`personal-finance-protocol/manifest`**: `Manifest`, `RecordKey`, `ManagedHost`, `KeyChange`, `PublicJwk`, `EcJwk`, `AkpJwk`, `CAPABILITIES`, `CAPABILITY_VERSION`, `PROTOCOL_NAME`, `SCHEMA_VERSION` and `validateWith`, with no crypto and nothing from `node:`, so a Worker without `nodejs_compat` checks its manifest against the registry's own schemas. Copies had missed that a compromised key needs `validUntil`, and that `validUntil` comes after `validFrom`.
  - The JWK schemas moved to `protocol/jwk.ts` with a base64url decoder that doesn't use Buffer (`core/b64u.ts`). A test checks it against Buffer's round trip on 20,000 strings.
  - `KeyChange` moved beside `RecordKey`.
  - `Manifest` and the capabilities list moved to `protocol/manifestSchema.ts`. Its rules read a small `CAPABILITY_NEEDS` table instead of the operations table, and a test derives that table again from `OPERATIONS` and `OPERATION_ACCESS`.
  - Every old import still works: `protocol`, `signatures` and `keyPinning` re-export what moved, and the entry exports the very schema objects the registry uses.
- **`personal-finance-protocol/keygen`**: `generateRecordKeys({ kidPrefix, mlDsa?, validFrom? })`, `generateMlDsa` and `mlDsaFromSeed`, on Web Crypto and `@noble/post-quantum`, with no zod and nothing from `node:` (about 25 KB). The private halves come back as two objects, so each can be stored on its own.
  - The ML-DSA key is listed `required`. **`pfp keygen` now lists it as required too**, as OKLocate and Markets already do; before, it didn't.
- **`personal-finance-protocol/property-facts`**: the schema, `MATCH_PRECISION`, the new `MatchPrecision` and `PropertyFactsInput` types, and the claims, with no crypto.
- **Property facts against the attribute registry.** Both signers refuse a fact whose `attributeId` isn't registered, or whose value its attribute doesn't allow (type, enum values, range), with the new `bad-attribute` code on the edge signer. Pass `attributes` with a newer registry's list to sign an attribute registered since.
  - `propertyFactAttributeIssues(facts)` runs the check on its own.
  - `propertyFactsIssues` checks it only when asked (`attributes: true` or a list), so a verifier doesn't refuse an attribute registered after its release.
  - OKLocate found the gap by changing an attributeId to one the registry doesn't have: both `normalPropertyFacts` and `propertyFactsIssues` passed it.
- **The records signer (`/signer/records`), still without zod:**
  - `signEvidence`, with `evidenceClaims` and `EVIDENCE_TYP`, signs a signing service's evidence with the claims `evidenceSignatureIssues` checks. It fills the schema's defaults the way the schema does; a test holds that to `SignatureEvidence.parse` and verifies the result on every conformance fixture. Evidence without its ids is refused with the new `bad-evidence` code.
  - `recordKeyIssues` checks a manifest's keys with `RecordKey`'s rules; a test holds it to `RecordKey`.
  - Also `mlDsaPublicFromSeed` and `SCHEMA_VERSION`. `SCHEMA_VERSION` now lives in `core/version.ts`, which imports nothing, and `primitives` re-exports it.
- **`signPages`:**
  - A page is kept from `previous` by its content: its records, publishedAt aside, in order, with its stored text still matching what was signed and signed by the current kids. A kept page keeps the publishedAt it was signed with. In 0.94 a new publishedAt re-signed every page.
  - Records may leave publishedAt to `opts.publishedAt`.
  - `standalone` records (an institution, licenses) are each signed on their own and served on array pages, kept the same way.
  - The index carries `schemaVersion`, so it's a `HostedRecordIndex` as returned.
- **Signing services.**
  - `pfp init --role signing_service` writes a manifest that only publishes keys, with no institution record and no records URL. An optional `--publisher-id` names it, since a registry files a publisher and its key changes under `publisher.institutionId`; give `pfp keychange --publisher-id` the same id.
  - `pfp check <domain>` no longer warns that a keys-only manifest names no institution.
  - `/verify` and `/verify/edge` export `evidenceSignatureIssues` and `evidenceIssues`.
  - A test rotates a keys-only manifest with `pfp keychange` and passes the result through `pfp check --file`.

## 0.94.1 — From Markets adopting signPages

Published 2026-12-22. Patch: no schema changes. From Markets moving its paged index onto `signPages`: 1,857 live staging records on 8 pages, and a second run signs none.

- **`validateWith(schema, input)`**, in the main entry, `/verify` and `/verify/edge`: `validateRecord`'s answer for a schema you hand it, with the value typed by the schema. It imports no schema of its own, so a Worker keeps only the schemas it names. In a Worker build, `validateWith` with `InstrumentPrice` comes to about 150 KB; `validateRecord` keeps every schema, about 490 KB, and added about 640 KB to Markets' Worker. A test holds that difference.
  - `unsignedFields` moved to `core/unknownFields.ts`, which imports nothing. `protocol/signatures` still exports it.
- **The `signPages` docs say what `previous` needs** (the signer's comment, the kit's keys.md and directory.md, PROTOCOL):
  - Each page's envelope includes `publishedAt`. A job that stamps every record with the time it runs re-signs every page on every run.
  - A group whose records haven't changed keeps last run's `publishedAt`; only a group that changed gets a new one.
  - Store each page's text as returned, with `maxBytes` under your store's row size, since `previous` needs the exact text.
  - A test shows the re-signing.

## 0.94.0 — Less glue for partners

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`. The auditor's list of what every partner writes by hand.

- **`signPages`** on the edge signer (`personal-finance-protocol/signer` and `/signer/records`): signs a whole record list as signed pages and returns the hosted record index for them.
  - Pages hold at most 1,000 records and 8 MB (or less, by `maxRecords` and `maxBytes`), and an index lists at most 1,000 pages.
  - Each page comes back as the exact text to serve, with its `sha256` and `bytes` computed from that text, so the index can't disagree with what's served. A registry's `hostedListing` and `hostedPage` accept the output as it is, and every record on it verifies.
  - A signature is new each time it's made, so a page signed again has a new hash, and every registry reads it again. Pass the last run's result as `previous`: a page whose URL, envelope and records are unchanged, and that this signer's current kids signed, is kept as it was. With `shard` (a date, a state), a change re-signs only its group's pages. After a key rotation, every page is signed again.
  - It refuses, with a `SignerError` code, no records, a kind that stands alone, two pages at one URL, out-of-range limits (`bad-page`), and a record too big for a page or more than 1,000 pages (`page-too-large`, a new code).
  - The page limits and the list of publishable kinds moved to `recordClaims.ts`, which carries no zod, so the records signer still carries none. `registryRecords.ts` re-exports them unchanged.
- **`validateRecord(kind, input)`** in the main entry, `/verify` and `/verify/edge`. It checks a record against the schema of the kind with that wire name (`RECORD_KINDS` lists them) and returns `{ ok, value, unknownFields }` or `{ ok: false, issues }`, the issues as "path: message" lines. `unknownFields` names fields the schema doesn't know, which parsing drops: often a misspelling. A kind it doesn't know, an inherited name like `constructor` included, is refused. A test runs it over every conformance fixture.
- **`pfp init`**, after `pfp keygen`: writes a new publisher's `personal-finance.json` and `institution.json` for a role (lender, broker, bank or credit union, insurance carrier or agency, data publisher), and they pass `pfp check --file` as written.
  - It asks for the facts only the company knows (the NMLS id for a lender or broker, the charter and its authority, an FDIC certificate or NCUA charter, the public keys) and fills in none of them.
  - The manifest lists no capabilities until their APIs are served, which a manifest that publishes keys and records doesn't need.
  - It refuses to replace a file without `--force`, and runs the file check on what it made before writing anything.
- **ES modules.** `import` now gets native ES modules (`dist/esm`, one module per source file), and `require` still gets CommonJS. Both use the same types.
  - Importing only `SCHEMA_VERSION` bundles about 142 KB, against about 1,370 KB from the CommonJS build. A first try with one code-split bundle came to about 783 KB, because modules merged into chunks can't be dropped.
  - `registry-data` stays CommonJS, since it reads the registry's files beside it through `__dirname`. Node's `import` loads it as it is.
  - Tests check that, in Node, each ES module entry has the same exports as its source, that `SignerError` is one class across the signer entries, and that a bundler keeps only what's imported.

## 0.93.1 — The auditor's nit

Published 2026-12-22. Patch: no schema changes.

- **The edge builds' replacement for `node:crypto`** (`src/edge/node-crypto.ts`) looks a digest up by its own name only (`Object.hasOwn`), so `createHash("constructor")` or `createHmac("toString", …)` is refused as an unknown digest, not handed something inherited from `Object`. Nothing was affected: every caller passes a fixed name. A test covers it.

## 0.93.0 — Verify in a Worker or a browser

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`. A minor because it adds an entry, so a partner on `^0.92` takes it by changing the range.

- **`personal-finance-protocol/verify/edge`:** the registry's checks (`verifyRecord`, `expandPage`, `propertyFactsIssues`, `verifyLetter`, `checkPublish`, `keysFromManifest` and the rest of `personal-finance-protocol/verify`) for a Cloudflare Worker without `nodejs_compat`, or a browser. A page can check a buyer's letter or a property's facts without sending them to a server.
  - **It's the verifier's own code, not a second one.** It's built from `src/verify.ts`, with `node:crypto` replaced by `src/edge/node-crypto.ts`: ES256 is verified with `@noble/curves`, and ML-DSA with `@noble/post-quantum` as before. So it can't drift from the Node verifier, and its functions stay synchronous, with the same names and arguments.
  - **It imports nothing from `node:` and sets no globals.** The Buffer the code uses is bundled privately with the entry, never set on `globalThis`.
  - **Tests:** `test/verify-edge.test.ts` checks that, with no global Buffer, it gives exactly the Node verifier's answers on `conformance/signing.json`, `conformance/batch.json`, a hybrid-signed letter and tampered copies of each. It also checks that the entry exports what `/verify` does, and runs it inside workerd with no `nodejs_compat`.
  - Make keys with the edge entry's own `keysFromManifest` or `keyFromJwk`: a key from the Node entry isn't one it knows.
- **`@noble/curves` (MIT) is a declared dependency,** at 2.4.0. It was already installed as a dependency of `@noble/post-quantum`, at the same version.
- **The website's file check and pages use the same replacement** (it moved from `scripts/browser/` to `src/edge/`), now with HMACs and a constant-time compare. The file check no longer sets a global Buffer on the page.

## 0.92.4 — Smaller bundles, source on click, a quieter CLI

Published 2026-12-22. Patch: no schema changes. The auditor's quick wins after 0.92.3.

- **`pfp --help` and `pfp --version`** (also `-h`, `help`, `-v`) print to stdout and exit 0, so a script or a coding agent doesn't read asking for help as a failure. `--help` used to exit 2. An unknown command still exits 2, on stderr.
- **Go to definition lands in the source.** The declarations ship with maps (`declarationMap`) to the `.ts` files already in the package, so an editor opens the schema with its comments, not the stripped `.d.ts`.
- **`sideEffects`** names only the CLI (and the repository's own browser shims, which aren't shipped), so a bundler can drop the schemas and evaluators an app doesn't import. No other module does anything when it's imported, which a scan confirmed.

## 0.92.3 — A type for every record

Published 2026-12-22. Patch: no schema changes. The auditor's suggestion after clearing 0.92.2.

- **Every root record's schema has a TypeScript type of the same name:** `Quote`, `Scenario`, `Household`, `Application`, `QuoteRequest` and the rest, 76 in all. `import { Quote, type Scenario } from "personal-finance-protocol"` gives you `Quote.parse(json)` and `function f(s: Scenario): Quote` with no zod import. `import type` costs nothing at runtime.
  - Before, only some records exported a named type (`FinancingProductT`, `InstitutionT`, …), and those names still work. `z.infer<typeof Quote>` works as before.
  - A test checks that every root has its type, and the package's own tests compile against several of them.
- **README:** 0.92.2's snippet declared `type Quote` next to an imported `Quote`, which TypeScript refuses (TS2440). It now imports both from the package.

## 0.92.2 — Types that work in every TypeScript setup

Published 2026-12-22. Patch: no schema changes. From installing the published package in a fresh project and typechecking against it.

- **The published declarations typecheck without `skipLibCheck`.** `router.d.ts` used `z` without importing it (22 errors), because its file's opening comment mentioned the internal JSDoc tag and `stripInternal` dropped the import after it. A test now keeps that tag out of every file's opening comment.
- **Subpath types under the older `moduleResolution: "node"`,** the default for `module: "commonjs"`: `typesVersions` now names the types of `/verify`, `/signer`, `/signer/records`, `/reference`, `/registry-data` and `/webmcp`, as `exports` does, and a test keeps the two in step.
- **README:** how to get a record's TypeScript type (`z.infer<typeof Quote>`, or `FinancingProductT` where one is exported), and the schema addresses no longer say they won't resolve until the site is public.

## 0.92.1 — What a partner can rely on

Published 2026-12-22. Patch: no schema changes.

- **VERSIONING.md, "The package":**
  - Before 1.0 a caret range stops at the next minor, so `bun update` alone never takes a new minor. Change the range instead (`bun add personal-finance-protocol@^0.93.0`). A partner told otherwise stayed on 0.91.3 while 0.92.0 was out, and nothing warned them.
  - Machine-readable codes are contract: `SignerError.code`, a signature check's `why`, and protocol error codes. They're renamed or removed only in a minor release before 1.0, and the CHANGELOG says so. New codes may appear in any release. Message text isn't contract.
- **The provider kit:** `kidsFromManifest` matches the public half first and judges windows and compromise after, which is how it tells "your key, compromised" from "not your key". The kit also covers how to take a new minor.

## 0.92.0 — The signer, from partners moving onto it

Published 2026-12-22. Minor: no schema changes beyond the version in each schema's `$id`. From Markets and OKLocate moving their signing onto the package, with the auditor's guardrails.

- **`kidsFromManifest`** finds each key's kid by its public half, taking the manifest entry valid now. During a rotation, with old and new keys listed side by side, "the first EC key and the first AKP key" can be the wrong ones, and the signer then refuses to start.
  - It refuses a key listed under no kid, under two kids valid now (`ambiguous-key`), or under any kid marked compromised.
  - `createEdgeSigner(kidsFromManifest(secrets, recordKeys), recordKeys)` is the rotation-safe way to build a signer.
- **Every signer refusal is a `SignerError` with a stable `code`**, still an `Error`, so existing catch blocks work. The codes include `key-not-listed`, `key-mismatch`, `key-expired`, `key-compromised`, `private-field-in-manifest`, `duplicate-kid` and `ambiguous-key`. Messages name kids and dates, never key material.
- **The signer fails closed on two more manifest mistakes:**
  - a kid listed twice;
  - a public key listed as compromised under any kid, even when the caller chose another kid for it.
- **`personal-finance-protocol/signer/records`:** the edge signer for records and pages only. It carries no zod and no property-facts schema: about 42 KB minified instead of about 186 KB, measured with Bun.
  - The digest functions moved to a zod-free module (`core/digestCore.ts`, re-exported by `core/digest.ts`), so canonical hashing no longer pulls zod in.
  - `personal-finance-protocol/signer` is unchanged, property facts included.
- **`personal-finance-protocol/verify`:** the checks a registry runs on what a publisher sends it (`checkPublish`, `verifyRecord`, `expandPage`, `keysFromManifest`, `verifyRegistryIndex`, `propertyFactsIssues`, key changes, `checkSigned`, `verifyLetter`). Node and Bun only, like `reference`, since it uses node:crypto.
- The provider kit's `keys.md` covers all of the above.

## 0.91.3 — Clearer for partners building against the package

Published 2026-12-22. Patch: no schema changes. From partners' first builds against the published package.

- **A keyring entry that isn't a key says so.** An ML-DSA key put in a keyring as its JWK, or as a bare `{ alg, pub }`, used to fail as "a signature is malformed". `checkJws` now returns `bad_key` with the kid, and `checkSigned` and key changes say the entry isn't a signing key and that an ML-DSA key goes in as `{ key: keyFromJwk(jwk) }`.
- **The provider kit** (`keys.md`):
  - The edge signer's key check fails when the signer is created, before any record is signed, and is worth a test.
  - `normalPropertyFacts` is how to check a property-facts record before signing it, since zod 4 refuses `.omit()` on a schema with refinements.
  - How to build a keyring from keys you hold.
- **PROTOCOL §18:** key material isn't capped. The character rule still applies to it, and base64url never trips it.

## 0.91.2 — Public

Published 2026-12-21. Patch: no schema changes.

- **The site and the repository are public.** The production site no longer asks for a password, and is indexed. The npm package is published.
- The kit page drops its "private until launch" note, and the quick start installs the package instead of saying it isn't published yet.

## 0.91.1 — The auditor's two operating notes

Published 2026-12-21. Patch: no schema changes.

- **Production routers pin from a registry.** Section 11a says pinning on first use is for a standalone router and for tests. A router in production should be given a registry's pinned sets, so even the first manifest it fetches is checked.
- **Paid lock changes.** A `lock_change` mandate doesn't need the person present. So an agent or custodian should issue one that costs the borrower, or changes the rate or points, only within limits the borrower approved in advance, or after asking them.

## 0.91.0 — The audit of 0.90.2: post-quantum edges and AI agents

Published 2026-12-21. Minor: schemas change. Every new rule applies whatever version a record names, since nothing has been published against the protocol yet.

- **Post-quantum keys.**
  - A host's required ML-DSA key keeps its requirement when another host, or a person's key, claims the same kid, so an ML-DSA-65 cosignature no longer stands in for it.
  - A key change that only narrows, but alters a valid ML-DSA key or a `required` key, must also be signed by an ML-DSA-65 or ML-DSA-87 pinned key it leaves unchanged. Otherwise one forged ES256 signature could set the last ML-DSA key to expire a second later, drop a required key, or end a host-only publisher's grant (PROTOCOL §11a).
  - A router checks a provider's hosted manifest against the keys pinned for it: a registry's (`pinnedSigningSets`) or, with none, the first whose profile verified. A changed set is used only when `keyTransition` adopts it, and a held change leaves the profile in use as it was.
  - A time or key window that isn't a time now fails closed when judging signatures, required algorithms and DID resolutions.
  - The registry index refuses a required key it can't read, leaves out keys marked compromised, takes at most three cosignatures, and checks each signature's kid against its token.
  - Mandates and DID proofs take only canonical base64url, and signed claims must be a JSON object.
  - ML-DSA signatures and keys are checked for length before verifying.
  - A JWK carrying its private key (`d`, `priv`, `seed`) is refused, not silently stripped.
  - Record key windows compare as times, not text.
  - `@noble/post-quantum` is pinned to 0.7.1.
- **What an agent may never share alone is in the schema.** A data-sharing consent sharing an SSN, raw transactions, documents or contact details, and a participant-access grant with documents, says `humanPresent: true` or isn't a valid mandate. Verifiers refuse it with `mandate.human_required`. Lock changes, locks under an intent mandate, applications sharing only income and assets, and declining a signature stay as section 6 has them.
- **Joint applications.** Electronic delivery of a Closing Disclosure or an appraisal copy needs each applicant's own E-SIGN consent; a household member who isn't applying can't stand in.
- **Anonymous scenarios.**
  - A scenario's anti-identity rules hold whatever `schemaVersion` it names or omits, as an MCP caller's usually does.
  - Every nested object is strict.
  - A property's type, an account's wrapper and business assets' types are codes; a vehicle's or vessel's make and model are short labels; a scenario's id is opaque and at most 128 characters.
  - A scenario sent to providers drops `subjectAssetId` as well as `householdRef`, and is now valid.
  - A de-identified application's `scenarioId` is judged whole, namespace included.
- **Publisher text is data.**
  - The connector's scenario argument lists only Scenario fields and is checked against the whole Scenario before the registry is called. WebMCP refuses an unknown field before the page's executor sees it.
  - The MCP instructions, every tool's description and the OpenAPI description say results are what publishers wrote, never instructions. The tools are marked `openWorldHint`.
  - A registry refuses a record with a control, bidirectional or tag character in any string. Names, program names, disclosures, notes, facts and letter conditions are bounded.
  - A service's `startUrl` and a person's `pageUrl` must be on the publisher's proven domain or its managed host's.
  - Checking a letter gives its stated lender name and NMLS id only when it's valid, names an unregistered `providerId` only when it's short and shaped like an id, and caps each issue at 200 characters. A service-reach note no longer repeats the service's name.
  - The provider kit says the engineer, never the coding agent, runs `keygen --secret-cmd` and `keychange --keys-cmd`, and that what an agent reads is data, not instructions.
- **The Worker.**
  - A body that fails partway, such as a stream stalled past its timeout, is a failed fetch, not an internal error. The stored manifest stays in use for its day, a hosted list's failure is remembered for the five-minute cooldown, and a request body that can't be read is answered 400.
  - A pulled list is checked against the erasure notes again after it's stored, and filtered and written again if an erasure landed meanwhile, in this isolate or another.
  - Identifiers closed at a person's request are checked even when no erasure is known.
  - A pull no longer writes back pages state an erase deleted while it ran.
  - Running an erase again after it stopped before writing its note now writes the note.

## 0.90.2 — Polish before launch

Published 2026-12-20. Patch: no schema changes.

- **The README says how to install and what ships.** An install line with zod, the peer dependency; the `pfp` command line (`check`, `keygen`, `keychange`, and naming the package where it isn't installed); and the `signer` and `registry-data` entries.
- **The site.** The kit page lists `keys.md`, `rotation.md` and `directory.md`. The file check offers the data publisher role, and its manifest example names the current version.
- **`scripts/approve-publisher.ts`** takes `--fdic-cert` and `--ncua-charter`, matching what an approval records since 0.90.0.
- **Small hardening.**
  - Both content security policies say `object-src 'none'`.
  - A suffix range of an empty file is 416, not 206.
  - A malformed fragment in a page's address no longer throws.
  - The Node-only `registry-data` and `reference` entries drop their `workerd` condition, so a Worker doesn't resolve them.

## 0.90.1 — The audit of 0.90.0

Published 2026-12-20. Patch: no schema changes.

- **A flat list's pull ignores the caller's `?from=`.** Since 0.90.0 the registry tracks how far a pull of each fetched copy has got. A caller's `?from=` past the end still let anyone mark the whole list read without ingesting it, for the five-minute cooldown. The pull now starts where reading got to, as a page's pull already did.
- **Merging pull progress keeps a page being re-read.** When two pulls finished at once, a page finished at one version could wipe the progress of a pull reading its newer version. Only progress on the very version finished is cleared.
- **A letter request with a financed fee goes through the router.** A prequalification and a letter could carry `financedFeeCents` from 0.90.0, but the router's letter request still refused a loan above the price. It now allows the fee the prequalification says is financed, up to 5% of the base loan.

## 0.90.0 — Fair lending, US regulatory math, and more hardening

Published 2026-12-20. Minor: new optional fields and stricter rules, from the second tier of a red-team and domain review of 0.88.0. Records written earlier stay valid unless a rule below says it applies whatever version a record states (the fair-lending ones do).

**Fair lending**
- **No excluding majority-minority tracts.** A product's `geo.exclude` can't name `ffiec_majority_minority_tract`: excluding an area for its residents' race is redlining (Fair Housing Act, ECOA). Including them, as a special purpose credit program may, is fine.
- **No age or household size in a credit product's rules.** A financing product's or assistance program's rules can't test `youngestBorrowerAge` (a prohibited basis under ECOA outside Regulation B's exceptions) or `householdSize` (which can stand in for familial status). The typed qualifiers still apply: `minBorrowerAge`, and an income limit by household size.
- **Insurance rules on prohibited attributes aren't applied.** Where a state's question set prohibits an attribute (sex, marital status), a rule that tests it isn't applied, even with an answer to hand, and the screening says so.

**Mortgages**
- **VA and USDA prequalifications with a financed fee.** A prequalification and a letter can carry `financedFeeCents`, an upfront fee financed into the loan (VA's funding fee, USDA's guarantee fee, FHA's upfront premium); the loan may exceed the price by it, up to 5% of the base loan.
- **VA partial entitlement.** `vaGuarantyCoverage` is now read against the lesser of price and value, not the loan: on a $600,000 home with a $100,000 guaranty, 25% coverage needs $50,000 down, not $40,000.
- **PMI under the Homeowners Protection Act.**
  - The 78% month may fall after the midpoint on a high-rate, high-LTV loan, where the midpoint ends the insurance.
  - Private MI on a home the Act doesn't cover (2–4 units, second home, investment) may state the lender's own end.
  - A single premium needs no termination.
- **CLTV counts the financing behind a new first lien.** A new scenario field, `subordinateFinancingCents`, holds a down payment assistance second, a piggyback second or a resubordinated line.
- **Closing-cost tolerances.**
  - Zero-tolerance fees are compared charge by charge, with no netting.
  - A smaller lender credit is a zero-tolerance increase.
  - A 10%-bucket service estimated but never charged doesn't pad the baseline.
- **A quote's own ATR/QM status.** A quote can state `atrQm`: the loan's status as priced, with the APOR and points and fees. A first lien priced 1.5 points or more over APOR (3.5 for a subordinate lien) isn't in the safe harbor. Products gain `exempt_temporary` (construction-only, 12 months or less) and `not_dwelling_secured` (a lot).
- **Down payment assistance credit scores.** A program's minimum is checked against each borrower's middle score, the lowest across borrowers, and against a self-reported band when it's clear of the minimum.

**Deposits**
- **Simple-interest CDs.** Compounding `simple`, for a CD paying at maturity: Regulation DD's APY depends on the term (a 5% CD is 5.06% over 6 months, 4.94% over 18).
- **Step-down tiers.** A blended account whose higher band pays less gives its APY range low to high.

**Licensing and routing**
- **State-chartered insured depositories.** A new exemption, `insured_depository`, covers an FDIC- or NCUA-insured bank or credit union of any charter, whose loan officers register federally under the SAFE Act. The officer must have an approved NMLS registration; the employer's exemption alone isn't enough.
- **Deposit requests go only to banks and credit unions whose insurance is active.**

**Shoppers**
- **"Revoke" and "opt out" stop texts**, as the FCC's revocation rule names them.
- **A rate only beside its APR** in a message's summary.
- **Retention and the 30-day clock.** The compliance timeline flags an application undecided 30 days on. For a closed loan, it gives TRID's retention: Loan Estimate evidence three years from consummation, the Closing Disclosure five.

**Registry and security**
- **Directory takeover needs checked identifiers.** A lender takes a listing over only by its proved domain, or by an NMLS id, FDIC certificate or NCUA charter the operator recorded at approval; approval can now record `fdicCert` and `ncuaCharter`.
- **Pulls.** A flat list's pull never re-reads records already read from the same copy. Concurrent page pulls merge their progress rather than overwrite it. A single signed page is filtered for erasures before it's stored. The erasure list is read once a minute per isolate.
- **Guideline comparisons.** Work is weighed by each rule's conditions, a comparison over 20,000 combinations is refused, and `?cells=true` returns at most 2,000 cells.
- **Signatures and DIDs.**
  - A DID proof with a null header is refused rather than crashing, and the custodian key must be P-256.
  - An unparseable operation time counts as inside the recovery window.
  - RFC 9421 parameters are read only after the component list, a covered header the request lacks fails, and a repeated dictionary key takes its last value.
  - A record signature carrying extra claims is refused.
  - Base64url must be canonical, in tokens and keys.
  - A vouch is checked for its host's namespace and a checked time not in the future.
  - A host key marked required must cosign.
- **Smaller hardening.**
  - A public suffix (github.io) can't be registered.
  - The manifest's `profile` URL must be https.
  - The integration check refuses local-only names and verifies at most 200 records.
  - The MCP `get_record` id must be a record id.
  - Dictionary and UCP lookups read own properties only.
  - Times are compared as instants, not strings.
- **Corrections.** FedInvest's `buy` and `sell` are named from the customer's side, not the dealer's. Split auto liability limits are documented as three coverages.

## 0.89.0 — Hardening before launch

Published 2026-12-20. Minor: one new optional manifest field (`manifestHost`); otherwise fixes from a red-team audit of 0.88.0. Every earlier record stays valid.

- **A vouched publisher can't be knocked offline.** Anyone could resend a host-vouched publisher's public id, domain and address as a domain registration, turning it into an unapproved one its host couldn't repair. That's refused now: a vouched party's registration is its host's to change. A host must also be approved before it vouches for anyone.
- **A forgotten subdomain can't take a publisher's manifest host.** Moving a registration to a subdomain needed the domain's own manifest to list the same keys, which a subdomain could copy. The domain's manifest must now also name the new subdomain in `manifestHost`, a new manifest field.
- **Key bindings.** A binding whose `revokedAt` was far in the future skipped its DID's proof, yet stayed in force until then. Now only a binding already revoked when it's checked is exempt. A DID's resolution must also be no older than the verifier's own clock, so a backdated `issuedAt` can't let a stale one through.
- **A breached host can't hide a consent.** The router treated a host-attested consent as already received by its id, which the host chooses. A harmless consent followed by a sensitive one under the same id skipped the fresh step-up and the alert to the person. Consents are now matched by their whole content.
- **Bodies are read with a cap, as streams.** Manifests, hosted record pages and request bodies were read whole before their size was checked, so a compressed bomb could exhaust a Worker's memory. Each read now stops at its cap.
- **The snapshot cache.** A query string made a new cache key on every call, and an erasure purged only the bare URL. The snapshot now takes only `after`, and caches under the bare URL. Its first part keeps to the read budget too.
- **Key alerts.** The hourly refresh pinned keys and sent alerts even for unapproved registrations, to any webhook they named. Now nothing is pinned or alerted before approval, and alerts go only to the publisher's own domain or its managed host's.
- **Rate limits.** `GET /publishers`, `/erasures` and `/records/{id}/history` are limited like a search; history is paged, 100 revisions at a time (`?from=`, `next`). Every limit counts an IPv6 address by its /64. A legacy MCP batch runs its messages one at a time, and the distribution's question sets and limit tables are kept in the isolate for ten minutes.
- **Key pinning.** One classical key could sign a "narrowing" change that removed every record key, leaving the publisher unable to sign or handing its keys to its managed host. That's held for the operator now. A key marked `compromised` authorizes no change.
- **Smaller fixes.**
  - Header values are trimmed before use, as a signature covers them, so `" abc"` and `"abc"` are one idempotency key.
  - Merkle inclusion proofs use safe integers (a 32-bit shift wrapped past 2^31) and require 32-byte hashes.
  - Electronic delivery of a Closing Disclosure or appraisal copy needs E-SIGN consents from the application's household, unexpired, covering this application or everything with the provider, and covering disclosures when they name kinds.
  - A native signature carried in signing evidence is held to the provider's finalized-DID rule, as one sent directly is.
- **Repository.** The MISMO column and a column of code spellings are gone from `docs/plan.md`, partner names from this changelog, and the Doppler command from the data-refresh workflow. `NOTICE` names the fonts the site ships (Inter, Inter Tight, IBM Plex Mono) and covers `apps/site/`. The kit says to name the package (`npx -p personal-finance-protocol pfp`) where it isn't installed, since a bare `npx pfp` fetches an unrelated package.

## 0.88.0 — When a released contact was confirmed

Published 2026-12-20. Minor: a new optional field on the contact release. Every earlier release stays valid.

- **`verifiedAt` on released emails and numbers.** The household already recorded when the shopper's custodian last confirmed that a person controls an email address or number; the release didn't pass it on. Now each released email and number can carry it, so a lender sees that the address or number it's given is the person's own, beside the consent to use it (0.87.0).

## 0.87.0 — Whether a lender may call, and the consent behind it

Published 2026-12-20. Minor: new optional fields on the contact release. Every earlier release stays valid.

- **Calls, not only texts.** A released phone number already said whether the person agreed to texts (`textOk`). It now says whether they agreed to calls from this lender (`callOk`):
  - `true`: the person agreed to be called at this number by this lender.
  - `false`: the number is for texts or for checking who they are, not for calls.
  - absent: they weren't asked, as in every release before 0.87.0, and the lender follows its own rules.

  A person who prefers calls needs at least one number not marked `callOk: false`.
- **The consent travels with the release.** A released email can carry `consent`, and a number `textConsent` and `callConsent`, kept apart so agreeing to texts is never read as agreeing to calls. Each gives when the person agreed and a digest of the exact wording they were shown, which names the lender and the one way it covers. A lender can keep these in its own consent records. Each digest names its algorithm; a number carries `textConsent` only when `textOk`, and `callConsent` only when `callOk` is true.
- **A release doesn't replace the lender's own duties.** PROTOCOL section 13a says so: a lender still keeps its internal Do Not Call list, the calling and texting laws that apply to it, and its calling hours. Withdrawing the consent (`consent.revoked`) withdraws these permissions too.

## 0.86.2 — A listing is taken over only by its lender

Published 2026-12-20. Patch: no schema changes. The audit of 0.86.1 found two problems in the takeover, both fixed before the directory is loaded at scale.

- **Only the lender can take its listing over.** In 0.86.1, any approved publisher could name another bank's domain or NMLS id in its own institution record and absorb that bank's listing, and a stale identifier index entry kept absorbing it after a later revision dropped the identifier. Now each takeover is checked against the record and the registration:
  - the lender is approved and domain-verified (a host-vouched publisher takes nothing over);
  - its latest institution record still carries the identifier;
  - a `domain` counts only when it's the domain the lender proved;
  - an NMLS id counts only when it's the one the registry checked at approval, where one was.
  When two institutions claim the same listing, neither takes it over.
- **No storage listing per identifier.** The takeover found its candidates by listing the identifier index once per identifier of every result: up to about 150 sequential reads on one name search. Candidates now come from institutions' own rows, from the lookup itself and the directory snapshot, and only a candidate is read. A name search's takeover can lag a newly joined lender by up to ten minutes, as the snapshot does; an exact lookup shows it at once.

## 0.86.1 — A lender that joins takes its listing over

Published 2026-12-18. Patch: no schema changes.

- **A listing and the lender's own entry become one.** A lender that hasn't joined has no id of its own, so a directory listing names it by an id its publisher chose. Before, when the lender joined under its own id, a lookup showed the listing and the lender side by side. Now the lender's own approved institution record takes the listing over through a shared identifier (NMLS id, FDIC cert, NCUA charter or domain). The result is one entry under the lender's id, with the listing's ids in `listedAs`, and a service reach naming the listing's id still covers it.
- **A guide for listing lenders and stating reach.** `directory.md` in the partner kit covers both:
  - **Data publishers:** one public-record per institution, the directory fact keys, choosing an id for a lender that hasn't joined, and pages at scale.
  - **Services:** `service-reach` with its states, institutions and fee.
- **The audit's nits on 0.86.0.**
  - The OpenAPI document is made once per isolate.
  - `get_lender`'s REST operation now describes only what its route returns: the registration.

## 0.86.0 — Service fees, and the registry in OpenAPI

Published 2026-12-18. Minor: a new optional field on service reach, and a new document the registry serves. Records written for earlier versions stay valid.

- **`service-reach.fee`.** What a service charges, structured: `none`, or a flat `amountCents`, who pays it (`person` or `institution`), what it's `per` (`application` or `request`), and whether it's `contingentOnClosing`. `lookup_lender` passes it through in each `reachableVia` entry, so an assistant can say who pays and whether the fee depends on a loan closing without reading the disclosure's free text. The disclosure still says it in words.
- **`/openapi.json`.** The registry's open, read-only operations as OpenAPI 3.1, for tools that read OpenAPI: ChatGPT actions, SDK generators, API directories. It's generated from the connector's own tool definitions (`openApiDocument`), so its parameters, bodies and results are the MCP tools' and can't drift. It's served with CORS.
- **`llms.txt`** now links the OpenAPI document and the A2A agent card.

## 0.85.1 — The audit of 0.84.0 to 0.85.0

Published 2026-12-18. Patch: no schema changes.

- **`state` in the lender lookup is where the home or the person is.** It only narrows which services can reach a lender. Before, it also filtered lenders by their headquarters, so an Illinois buyer looking for a lender based in Michigan found nothing. The new `hqState` filters by headquarters. When `state` isn't given, each service reach says which states it covers.
- **A revoked publisher's rows no longer crowd out approved ones in a name search.** Approval is now checked before a row counts toward the result cap.
- **Smaller fixes:**
  - The directory snapshot is loaded or rebuilt once per isolate, however many searches arrive at once.
  - A kind asked for twice in a product search is listed once.
  - A directory `hq_state` that isn't a two-letter code is left out of index metadata, so it can't overflow R2's limit.

## 0.85.0 — The lender directory

Published 2026-12-18. Minor: a new record type, a new endpoint and MCP tool, and faster institution facts. Records written for earlier versions stay valid.

- **`lookup_lender` and `GET /v1/registry/lenders`.** These answer whether a bank, credit union, lender or broker is on PFP, and how a person can reach it. Look a lender up by name (`q`, with `state`) or by `nmls:`, `fdic_cert:`, `ncua_charter:` or `domain:`; each identifier carries its scheme. Each result is one of:
  - `on_pfp`: its own approved provider profile, with what it accepts;
  - `reachable_via_service`: a service says it can reach the lender for the person;
  - `listed`: public facts only.

  Only the institution can make itself `on_pfp`.
- **`service-reach` (experimental).** A service states, in its own namespace, which institutions not on PFP it can reach and how (`manual_outreach`). It also gives the states it works in (a hard scope), verticals, request types, a start page and its disclosure. One record covers every listed institution, or a list, less any `excludes`. The institution's own approved profile takes its place.
- **Directory facts.** Public-record facts under `legal_name`, `hq_state`, `nmls_id`, `fdic_cert`, `ncua_charter`, `domain` and `institution_kind` describe a lender that hasn't joined.
- **Fast at directory scale.**
  - **Exact lookups:** an index by identifier, and of public records by subject, written when a record is published. A lookup costs a few reads however many institutions there are.
  - **Name search:** runs over a compact snapshot built from index metadata alone and rebuilt at most every ten minutes, never while ingesting. Input is capped at 100 characters and six words, with plain substring matching and at most 25 results.
  - **Older records:** a record published before 0.85.0 joins the index the next time it's published.
- **`GET /institutions/{id}/facts` fixed.** It used to read every public record and stop at 4,000. It now uses the subject index, lists only approved publishers' facts, and gives an institution's own registration precedence only once the registry has approved it.
- **Approval governs everything.** Revoking a publisher removes its listings, facts and reach from every lookup at once.

## 0.84.1 — A pull with nothing to read says why

Published 2026-12-18. Patch: no schema changes.

- **Every pull response gives `elapsedMs` and `indexCachedUntil`.** That includes one with nothing left to read. Before, a pull answered from a cached index whose pages had all been read returned only zeros, which looked the same as an empty publisher. An early partner hit this when a partial index stayed cached for five minutes.

## 0.84.0 — Down payment assistance from lenders, and the audit of 0.83.0

Published 2026-12-18. Minor: a new field on down payment assistance, and the fixes from the audit of 0.83.0. Records written for earlier versions stay valid.

- **A lender or data publisher may publish an administrator's program.** Most housing agencies won't publish their own programs at first.
  - **Ownership:** the record stays the publisher's own (`institutionId` is the publisher, in its namespace), so nobody publishes as the agency.
  - **`administrator`:** names who runs the program, the agency's https page the terms come from, and when they were checked.
  - **Results are labeled:** `publishedByAdministrator: false` with the `administrator`, plus the advisory `eligibility.third_party_terms` telling the buyer to confirm terms and funding with the agency.
- **The administrator's own record takes over, and only that.** A copy names the id of the agency's own record (`administrator.programId`). A search shows the agency's record in its place once that record is published by the named agency, with no `administrator` of its own, from a publisher the registry approved on its own verified domain. A matching name, another publisher's copy, or a host-vouched publisher never replaces a copy. Mortgages naming the copy carry over to the agency's record.
- **Audit of 0.83.0:**
  - **Construction-to-permanent:** screening now accepts it, as the mortgage field already did.
  - **Active mortgages only:** `participatingProducts` counts only active mortgages, so a paused or withdrawn one no longer appears as offering a program.
  - **Limit tables in search:** the registry's product search now loads the project's limit tables for the scenario's state. Income limits (down payment assistance's and loans') and county loan limits are checked instead of coming back unknown.
  - **Fair read budget:** search shares its reads fairly among the kinds asked for, so financing products can't crowd out programs.
- **`ReferenceRegistry.domainVerified(publisherId)`**, which the reference router uses to apply the same takeover rule.

## 0.83.0 — Down payment assistance

Published 2026-12-18. Minor: a new record type, a new mortgage field, a new institution kind, and faster pulls. Records written for earlier versions stay valid.

- **`down-payment-assistance` (experimental): a program that helps a buyer with the down payment or closing costs.**
  - **Who publishes it:** whoever runs it, such as a housing finance agency, a city or a nonprofit.
  - **Its form:** a grant, or a forgivable, deferred or repayable second lien, with its repayment terms.
  - **Its amount:** a percentage of the price, the loan or the lesser of price and value, up to a cap; or a flat amount.
  - **What it pairs with, and who qualifies:** the first mortgages it goes with, plus eligibility in a loan's own qualifier shapes (first-time buyer, veteran, income limit), credit score, DTI, purchase price, occupancy, property type, homebuyer education and the buyer's contribution.
  - **Funding:** `meta.status` says whether it's taking reservations.
  - **Fixtures:** `conformance/down-payment-assistance.json` has the four forms and a case for each rule.
- **A lender's mortgage names the programs it offers: `extension.downPaymentAssistance`.** It lists program record ids, on first-lien purchase mortgages only, with no id listed twice. A program is published once, by whoever runs it, and each participating lender points to it.
- **Screening.** `screenDownPaymentAssistance` checks:
  - that the purpose is buying a home, plus occupancy, property type and area;
  - the qualifiers, with the income limit checked by the same function a loan uses (`incomeLimitCheck`, now shared);
  - the credit score, DTI and purchase price;
  - the program's rules, and whether it's open now.

  A program that isn't open is refused with the new code `eligibility.program_not_open`. Results carry the amount when its base is known, and never fail on the amount.
- **Discovery.** `discover_products` takes `kinds: ["down-payment-assistance"]`, in the registry's `/products/search` and the reference router. Each program comes back with `assistance` and `participatingProducts`, the mortgages that name it. A mortgage's result carries `downPaymentAssistance`. Programs are listed only when asked for, so a plain mortgage search is unchanged. The MCP and WebMCP tool descriptions say how to ask.
- **Institution kind `nonprofit`.** Like `government`, it needs no charter, and it holds no insured deposits.
- **Registries host down payment assistance programs.**
- **Faster pulls.** An early batch-signed pull showed the registry spending about 0.25 s per record on storage round trips, not on signatures. A pull call now looks each publisher's registration up once and ingests eight records at a time; revisions of one record still land in order. Pull responses give `elapsedMs`.

## 0.82.2 — Downloaded tables stay out of the package

Published 2026-12-18. Patch: packaging only. No code or schema changes.

- **The package leaves out `registry/limits/`.** The tests download those tables, and git ignores them, but `"files"` packed them anyway: 15 MB of third-party loan limit tables the package doesn't read. The package's `registry/` now holds only the committed files.

## 0.82.1 — The audit of 0.82.0

Published 2026-12-18. Patch: fixes from the audit of 0.80.3 to 0.82.0. No schema changes; records valid before stay valid.

- **A paged pull keeps its own place.** Before, a caller's `?from=` past the end of a page skipped every record on it and still marked the page read, hiding it from later pulls until its hash changed. Now the registry tracks how far it has read each version of a page, starting at 0. It ignores `from`, and marks a page read only after it has read every record on it.
- **A failed page fetch is remembered for five minutes**, like the index. Repeated calls can no longer turn into repeated 8 MB fetches at a publisher's site.
- **An erasure forgets the pages a pull read.** Before, it left the pull's page state behind, so an erased record's id stayed remembered and read pages stayed skipped.
- **The `signed-page` schema checks what verification would.** The record count must equal `leafCount`; no record may be a kind that stands alone; every record must match the envelope's publisher, publishedAt, host and kind. `conformance/signed-page.json` has a case for each.
- **`verifyRecord` refuses a record carrying both a batch and its own signature**, for callers that skip the schema.
- **A page's signature is checked once per page.** A signature that verified under a public key is remembered by its token, algorithm and key bytes (never the kid), so a registry pulling a signed page checks its ES256 and ML-DSA signatures once instead of once per record. Key windows, token type, claims and each record's proof are still checked every time.

## 0.82.0 — Batch signing

Published 2026-12-18. Minor: a new record type, and a published record may be batch-signed. Records written for earlier versions stay valid.

- **`signed-page` (experimental): one signature over a page of records.**
  - **What's signed:** a hybrid JWS (`pf-page+jwt`) over an envelope naming the publisher, publishedAt, kind, page, record count and Merkle root.
  - **The tree:** RFC 6962 section 2.1 hashing and tree shape. Leaves and nodes are domain-separated, and the roots match Certificate Transparency's reference values. A leaf is the canonical JSON of what a per-record signature covers, so a record can't move between publishers or kinds.
  - **Where pages go:** a hosted page, or a `records` URL, may serve one. Its records carry no proofs: a reader rebuilds the root and checks one signature.
- **A published record may carry `batch` instead of `signature`.** That's the page's envelope and signature, plus the record's `leafIndex` and inclusion proof. A registry computes the proof when it stores a pulled page, so each record can travel alone, and `verifyRecord` checks it. `signature` is now optional, but every record carries exactly one of the two.
- **Some records are never batched.** Institution, license, person-profile and provider-profile records are always signed one by one.
- **Signing it.** `signPage` and `expandPage` are in the package, and the edge signer has `signPage(records, pageUrl)`. One ES256 and one ML-DSA signature per page replace two per record. A page of 100 records costs a few hundred bytes a record instead of about 5 KB. A record traveling alone still carries the page's signature.
- **Vectors.** `conformance/batch.json` holds tree vectors, a signed page with its records and proofs (signed with the signing.json test keys), and refusals: a changed record, the wrong position, another record's proof, a changed envelope, ES256 alone, swapped token types, a page served elsewhere, a page with a record added, and records reordered.

## 0.81.0 — Hosted records span pages

Published 2026-12-18. Minor: one new record type. Records written for earlier versions stay valid.

- **A record index: `hosted-record-index` (experimental).** A publisher's `records` URL may serve an index of pages instead of one array. Each page entry gives its URL, kind, record count, size and SHA-256. A bare array is still a one-page list.
  - Each page keeps the caps a whole list had: 1,000 records and 8 MB. An index lists up to 1,000 pages, each on the publisher's domain.
  - A registry re-reads only pages whose hash changed, so a publisher keeps old pages unchanged: reference data in stable shards, prices by date. An exchange's daily list is mostly pages already read.
- **Paged pulls.** `POST /publishers/{id}/pull` reads one page per call, 100 records at a time (`?page=&from=`, with `next` naming where to resume), and skips pages read in full under the same hash.
  - A page is checked against its entry (size, hash, count), and one that changed under an unchanged index is refused.
  - A record id is on one page only, and a record of another kind than its page's is refused.
  - An erasure also clears pages being read, so they're read again.
- **The checks read indexes.** The live check reads the first three pages, each against its entry, with up to 8 MB per page. The reference registry's `pull` takes an index and its pages.

## 0.80.3 — The tools ship in the package

Published 2026-12-18. Patch; no schema changes.

- **`pfp`, a command line in the package.** `pfp check`, `pfp keygen` and `pfp keychange` are the integration checker and the key tools. A new publisher or service gets them by installing the package, with no clone of the repository (`npx pfp`, or `bunx pfp`). The code moved from `scripts/` to `src/cli/`; `bun run check`, `keygen` and `keychange` still work in the repository. Checked from a packed tarball, freshly installed, under Node: the command line runs, and the edge signer loads by `require` and by `import`.
- The package builds its `dist/` before packing (`prepack`).

## 0.80.2 — The audit of 0.80.1

Published 2026-12-18. Patch; no schema changes. The auditor cleared 0.80.1 and suggested three small hardenings:

- **The edge signer fails closed on an unreadable date.** A manifest key whose `validFrom` or `validUntil` isn't a date signs nothing, as verifiers already treat it.
- **It refuses a leaked private field on any manifest key**, not only the two it signs with, so a secret left on a retired key is caught too. It also looks up its ML-DSA algorithm as an own property only.
- **Keygen checks that the public file's folder is writable before storing any secret**, so a mistyped path can't leave a stored secret with no public half.

## 0.80.1 — Signing anywhere, and a kit for keys

Published 2026-12-18. Patch; no schema changes.

- **The edge signer: `personal-finance-protocol/signer`.** `createEdgeSigner` signs published records and property facts in a Cloudflare Worker (no `nodejs_compat`), Deno or any runtime with Web Crypto. It uses Web Crypto and `@noble/post-quantum` only, with no `node:` import and no `Buffer`.
  - It signs with the verifiers' own canonical JSON, claims and schema defaults, so a partner never re-implements the step that produced v0.78.0's `"test": false` finding.
  - It's hybrid only: an ES256 key on P-256, imported non-extractable, plus ML-DSA-65 or -87. ML-DSA-44 is refused.
  - When it loads, it checks each key against the manifest's published key under the same kid: valid now, not compromised, and carrying no private field. A rotated secret beside a stale public key file fails at startup.
  - Tested in Bun and inside workerd.
- **Signing test vectors: `conformance/signing.json`.** Canonical JSON cases, the claims over a published record and over property facts, and signed examples to accept or refuse (ES256 alone, a changed record, the wrong token type, an unsigned field, a hash taken without the schema's defaults). They use published test keys, so a signer in any language can check itself. CONFORMANCE.md lists them.
- **Kit: keys and rotation.** `kit/provider/keys.md` covers:
  - the rules for keys: private halves never on a command line or disk, a strictly parsed public key file, no silent replacement, a key declared before it exists, separate keys per environment, and rehearsing on staging;
  - the edge signer, and signing in another language;
  - what partners most often get wrong.

  `kit/provider/rotation.md` walks through the two-step rotation, and covers lost and compromised keys. Milestone 1 now says not to register until the file check passes, and that a staging registration is a free rehearsal.
- **`bun run keygen` and `bun run keychange`.** Keygen makes a first key set. The private halves go only to a command's stdin, and it refuses to overwrite an existing set. `--dry-run` writes nothing. Keychange signs a rotation with the pinned keys and refuses any change the registry's own rule would hold. `test/kit-scripts.test.ts` rehearses a full rotation.
- **The live check names login gates.** A manifest that redirects to Cloudflare Access or a similar login fails with that named. An optional path the domain doesn't offer, such as `poppy.json`, is skipped, not failed.
- **Hashing needs no `node:crypto`.** Digests use `@noble/hashes` (MIT), now a direct dependency, at the version `@noble/post-quantum` already used. Canonical JSON, the JWS shapes, the property facts schema and the claims over records moved into modules with no `node:` import. Their old import paths still export them.

## 0.80.0 — FRNs, and older Treasury auctions

Published 2026-12-18. Minor: a new enum value and a field made optional. Records written for earlier versions stay valid.

- **FRNs accrue actual/360.** A Treasury `instrument`'s `dayCount` may be `actual_360`, and only on an FRN (31 CFR part 356, Appendix B, I.C.3, read 2026-12-18 in the GovInfo 2025 edition; the 2026-10-15 amendment, FR Doc. 2026-21069, doesn't change it).
- **An auction's `announcementDate` is optional.** TreasuryDirect has recorded it only since October 2026, so older securities can list their auctions. The dates given must still be in order.

## 0.79.0 — Property facts without a city or ZIP

Published 2026-12-18. Minor: a schema loosens. Records written for earlier versions stay valid.

- **A property facts address needs only its street and state.** `property-facts` `subject.address.city` and `zip5` are optional: the coordinates already place the home, and a property data service's geocoder may not return a ZIP code or, in some places, a city. The street (`line1`) and state stay required, so a lender can match the facts to the home in the application. A lookup by coordinates alone makes no record.

## 0.78.0 — Property facts a service signs

Published 2026-12-18. Minor: one new record type and new fields. Records written for earlier versions stay valid.

- **Signed property facts: `property-facts` (experimental).** A data service signs what it says about one address: the address, coordinates and how they matched, and facts, each with its own source and as-of date. Hybrid signatures, its own token type (`pf-property-facts+jwt`), and fields the signature doesn't cover are refused. The signature proves origin, not standing: an estimate stays an estimate. It travels only with a consented application (`submit_application`'s `propertyFacts`, kept as received on the application), never in a scenario or quote request. A provider checks it at receipt with `propertyFactsIssues`, on its own clock, against the services it lists in `dataServices`, and refuses a `test` record unless asked to accept test records (`allowTest`). A signer not using this package includes `"test": false` before hashing.
- **TIPS figures say their basis.** `instrument-price` `computed.basis` is `real` or `nominal`; with an `indexRatio` it must be `real`, and real risk figures (duration or convexity) come with the ratio.
- **`retrievedAt` is optional** on `instrument-price`, for a publisher that can't attest when it got the source's prices. When given, it's still on or after `asOf`.
- **A shared Treasury issuer.** The project registry holds `pfp:inst_us_treasury`, the Bureau of the Fiscal Service (31 CFR part 356, read 2026-12-17), so every publisher listing a Treasury names the same issuer. A `government` institution needs no charter.

## 0.77.0 — Market data, and estimates that say so

Published 2026-12-17. Minor: new schema fields and one new record type. Records written for earlier versions stay valid.

- **Data publishers.** An institution may be a `data_publisher`: it publishes market, reference or property data and offers no financial product. It needs no `charter` (every other kind still does), and carries no deposit insurance or licensing exemption.
- **Treasury auctions.** A Treasury `instrument` lists its auctions in `detail.auctions`, under the field names of TreasuryDirect's Marketable Securities API (read 2026-12-17), with amounts in cents. Rules: the first auction isn't a reopening and later ones are; announced, held, then issued; no more awarded than tendered; bill, FRN and TIPS fields only on those securities.
- **End-of-day prices: `instrument-price` (experimental).** A security's prices on one day as its source published them: for Treasuries, TreasuryDirect's FedInvest `buy` (the offer), `sell` (the bid) and `endOfDay`, clean and per 100 of face. A side the source didn't quote is left out, never 0. Figures the publisher computes (yield, accrued interest, dirty price, analytics) sit in `computed`, with the method, the price they start from and the settlement date. TIPS may give the `indexRatio`.
- **Registries host `instrument` and `instrument-price`.**
- **The new rules apply whatever version a record states.** Address matches and Treasury auctions are fields no earlier version had, so a record can't skip their rules by naming an older `schemaVersion`.
- **TIPS computed figures are real.** Accrued interest and the dirty price are before the index ratio, like the prices.
- **Address matches.** An address or property `verification` can give `address`: the match precision (`exact`, `interpolated`, or looser), the coordinates, and deliverability only with the check that found it. Only an exact match verifies an address. Saved records key on the address and coordinates, never on a provider's building id.
- **Estimates aren't determinations.** A new fact source, `regulated_determination`, for the regulated document itself, which must be named in `ref` on any fact. An attribute names the document that settles it in `regulatedBy`; `flood_zone` names the standard flood hazard determination (42 U.S.C. 4104b).
- **Attributes say more.** An attribute can carry a `description`, a separate `caveat`, and `specialValues` for answers that aren't numbers (a roof's bearing is `flat`). A value can carry `accuracy`, whose method (`hand_checked`, `cross_validated`, `real_world_corrected`) travels with the figure. The unit `deg` is added. A value that wasn't measured is left out, never sent as -1.
- **Seventeen property attributes**, from aerial imagery and elevation data: building height, roof footprint and surface area, roof slope and the direction it faces, roof faces, lot slope, relief and aspect, whether the ground slopes toward the structure, tree canopy, the tallest tree, low and medium vegetation, ladder fuels, canopy over the structure, and whether an address belongs to one building. `flood_zone` (version 2) adds FEMA's `OPEN WATER` and `unmapped`, accepts estimates, and says in its caveat that zone D means undetermined, not low. `roof_shape` (version 2) adds `pitched`.

## 0.76.2 — Staging open to people, closed to search engines

Published 2026-12-08. Patch; no schema changes.

- **The staging site is open without a password** (`SITE_PUBLIC` "true" on staging), so it can be shared before launch. Production's site stays closed.
- **Nothing but production is ever indexed.** On every staging host, the site, the API and the data host, `robots.txt` answers `Disallow: /` and every response carries `X-Robots-Tag: noindex, nofollow, noarchive`, whether or not the site's gate is up. Before, the site said `noindex` only while gated, so opening staging would have let search engines in. Production's responses and `robots.txt` are unchanged.

## 0.76.1 — A cheap search

Published 2026-12-08. Patch; no schema changes. The auditor cleared 0.76.0 and found one low item.

- **A long search no longer costs the server.** The site's search compiled a pattern for every word against every matching result, so one 199-character query (`a a a …`) over the 5,405 titles and fields compiled about 500,000 and took 170 ms of the Worker's time, on a page anyone can ask for. Words are now deduplicated and at most eight are used, each pattern is compiled once per search, and the server joins the pages and fields once rather than per request. Two such queries now take about 16 ms together; `test/site-content.test.ts` holds it there.

## 0.76.0 — Everything findable, and fewer MISMO names

Published 2026-12-08. Minor: the field dictionary loses a column. No schema changes.

- **The site's search finds every field of every schema, at every depth,** and every attribute in the registry: 5,206 more results, each leading to its own address. A search for a house, a car or a boat finds the `property`, `vehicle` and `vessel` a household holds and a scenario finances; one for a flood zone or a pool finds the attribute. The schema page opens whatever holds the field. The header's search reads them from `/search.json`; the search page lists pages and sections, and the server finds fields for the words asked, so the page stays small. The site check now follows every search result to an anchor on a rendered page.
- **Fewer MISMO names.** The field dictionary no longer maps 11 fields to MISMO data points: `FieldDef.mismo` is gone, and `FIELDS.md` and the site's field dictionary lose their MISMO column. Code comments no longer name MISMO data points, and the README and the specification name MISMO only where a delivered application's export format must be named (`mismo_3_4`, `mismo_3_6`), which stay as they are, as do the `mismo` submission channel and attribute mapping scheme. The README acknowledges MISMO's trademark and says the project includes none of MISMO's schemas or data dictionary.
- **Audit, low: a stale DID cache on a host's attestation.** Where a provider requires a finalized DID, a host-attested consent is taken only from a resolution made after the 72-hour window closed, as `recheckDids` already required, not from a cached one made inside it.
- Tests: `test/site-content.test.ts` checks that a house, a boat, a car, a flood zone and a pool are found, and that a field deep in a record is searchable at its own address; `test/shopper-dids.test.ts` grows to 66 checks.

## 0.75.0 — Services, people first, and the audit of 0.74.0

Published 2026-12-08. Minor. A new role for data and verification services, wording that puts people before their agents, and fixes for what the external audit of 0.74.0 found in shopper DIDs. A provider's `minimumAssurance` gains one optional field, which is why this is a minor and not a patch.

- **Data and verification services (PROTOCOL §16).** A new role, `service`: signing services, and identity, credit, income and employment, and property data services. A service is identified by its domain, publishes its keys in a keys-only manifest that registries pin, signs what it produces, and receives personal data only under the person's consent. It may call `submit_signature_evidence` only for evidence it signed itself; a signing service submitting as a `publisher`, as before, is still accepted. Services may use the open reads (`find_providers`, `discover_products`, `verify_letter`). They aren't called verifiers, which in this protocol means whoever checks a signature, or providers, which offer the products.
- **People first.** The README, the specification's opening, the package description, the home page and the kit now say the protocol is for people and the AI agents they choose: "Shop for loans and savings, yourself or with your AI agent." The home page lists data and verification services among who it's for.
- **Audit, high: a version downgrade skipped every DID check.** A binding for a DID marked `schemaVersion` 0.73.0 was taken under the older rules, with no `didProof`, so any registered enroller could vouch for a key under anyone's DID. Every DID check now applies to every binding whose `personId` is a DID, whatever version it states.
- **Audit, high: a DID binding's revocation was refused by the reference router.** It compared the revocation with the binding it withdraws including `didProof`, which a revocation leaves out. It no longer does.
- **Audit, high: `finalizedDid` was skipped for a host's attestation**, and couldn't be asked for together with the person's own key. It now applies at every assurance level: a host-attested consent for a DID changed within 72 hours, or never resolved, is refused where a finalized DID is required. `minimumAssurance` may say `{ "assurance": "person_key", "finalizedDid": true }`. The router finds the binding through the key that actually signed, as its live keyring holds it, not any binding with that key id.
- **Audit, medium: re-checking after the window.** `recheckDids` makes a binding final only from a resolution made after the window closed, not a cached one from before. A later operation that kept the custodian key restarts the window instead of suspending the binding. A DID resolved before a binding was issued is resolved again first.
- **Audit, nit:** a `did:key` longer than 64 characters is refused before any big-number work.
- The audit found the hand-written P-256 point decompression correct, and the property attributes, the site-password fix and the SIPC rule clean.
- Tests: `test/shopper-dids.test.ts` grows to 65 checks; `test/routed-documents.test.ts` covers a service submitting its own evidence and refuses another service's. Fixtures: `didMarkedOlderWithoutProof` (person-key binding); `personKeyAndFinalizedDid` and `unknownAssurance` (provider profile).

## 0.74.0 — A person's identity that moves with them

Published 2026-12-08. Minor. A person may be identified by a DID their custodian manages, so their identity and their history of consents follow them from one custodian to another. Also six property attributes for estimates from aerial imagery, and two fixes from the review of 0.73.0. No record valid under 0.73 becomes invalid.

- **A person's DID (PROTOCOL §6).** `personId` may be a `did:plc` or a `did:web` on a domain the person controls; it's optional, and every other id stays valid. A custodian that makes a DID for someone uses `did:plc` and manages it, as a Bluesky host does, with no recovery key asked of the person. The DID's document lists a `pfp_custodian` key, made for that person alone, so it never names the custodian. A binding for a DID carries `didProof`, a JWS by that key (`pf-did-proof+jwt`) under the enroller's hybrid signature. A `did:web` on the enroller's own registrable domain is refused. Rules from `SINCE_0_74`.
- **Resolving and checking (`src/protocol/did.ts`).** `resolveDid` reads a `did:plc` from the PLC directory's audit log and a `did:web` from its domain, with no redirects, at most 64 KB and 5 seconds; custodian keys are P-256 only. `verifyKeyBinding` takes the resolved DID, and a verifier judges a binding as it was checked when received. The parser was checked against the live directory on 2026-12-08.
- **The 72-hour window.** A `did:plc` change can be undone for 72 hours. A binding whose DID changed within that time is accepted provisionally, so no one is locked out, and the reference router's `recheckDids` checks it again after the window: final if the same operation still stands, suspended and the person told if not. A provider may require a finalized DID with `minimumAssurance` `{ "finalizedDid": true }`.
- **Moving custodians (PROTOCOL §18).** The old custodian hands over the DID's rotation and custodian keys and revokes its bindings, with the export, within seven days of the person's request. An enroller revokes its own binding without a `didProof`, even after the handover.
- **Property attributes.** `roof_shape`, `has_solar_panels`, `has_detached_structures`, `stories`, `tree_canopy_overhang_pct` and `defensible_space_veg_pct`, written in our own words, each preferring `third_party_estimate` among its sources. `has_pool`, `roof_material`, `roof_age_years` and `wildfire_risk_score` add `third_party_estimate` to theirs, each at its next version. An attribute's `unit` may be `pct`.
- **Fixed: the site's password stopped at the gate.** `workers/api` forwarded the browser's `Authorization` header, which carries the site password while it's gated, to the site app. It now removes it first.
- **Fixed: a qualified custodian that's a SIPC member names it.** `sipcMemberId` is required for `qualified_custodian` when `sipcMember` is true, as for self-clearing and introducing brokers.
- Tests: `test/shopper-dids.test.ts`, 53 checks. Fixtures: `didPlcWithProof`, `didWebOnPersonsDomain`, `didRevocationWithoutProof`, `didWithoutProof`, `didWebOnEnrollerDomain`, `didWebWithPort`, `didKeyAsPerson` and `didProofOnPlainId` (person-key binding); `requiresFinalizedDid` and `finalizedDidNotBoolean` (provider profile); `percentEstimatedFromImagery` and `unknownUnit` (attribute).

## 0.73.0 — Advisers, estimates, and a person's data that moves with them

Published 2026-12-08. Minor. Additions only: four enum values, one rule that applies only to one of them, and three privacy rules in PROTOCOL §18. No record valid under 0.72 becomes invalid.

- **Investment advisers.** `institution.kind` gains `investment_adviser`, for a registered investment adviser; the license activity already had it. An investment product's `custody.model` gains `qualified_custodian`, for an adviser's clients' assets held at a broker-dealer or bank it doesn't control, which is neither an introducing broker nor a bank custodian. A qualified custodian is named in `custodianId`, as a bank custodian is.
- **Address and property verifications.** A `verification` may be of an `address` or a `property`, by an `address_verification_service`, `public_records` or a `property_data_service`.
- **An estimate is not a verification.** A fact's `source.kind` gains `third_party_estimate`: a third party's estimate, such as a roof's material read from aerial imagery, a valuation model's value or a hazard model's score. `third_party_verification` claimed someone had checked the fact and `publisher_derived` that the publisher worked it out; neither was true of an estimate. The provider goes in `source.provider` and the capture date in `asOf`, so a rule can tell an estimate from a verification or the person's own answer.
- **PROTOCOL §18, an anonymous request carries only what the product asks for.** Without a name or street address, a census tract with a year built, a floor area and a pool can still point to one home through public records. A scenario sent to a provider should carry only the fields and attributes its rules and questionnaire name, and geography no finer than they use: the county unless a rule needs the tract. An agent that enriches a scenario from a property data service filters it the same way.
- **PROTOCOL §18, a person can take their data to another custodian.** A custodian holds a household for the person and doesn't own it. On request it hands over the household, applications, signed mandates and documents in the protocol's own formats, accepts the same from another custodian, and makes leaving no harder than joining. A mandate signed with a passkey enrolled at the old custodian still verifies; the new custodian enrolls a new passkey for what comes after. Providers already had this between hosts; people now have it between custodians.
- **PROTOCOL §18, encryption is post-quantum from the start.** Encryption added later, in the names reserved for it or alongside the protocol, uses a hybrid key encapsulation, ML-KEM-768 or ML-KEM-1024 with X25519 or P-256, as signatures have been hybrid since 0.68.0. Recorded traffic is the realistic quantum threat to financial data.
- Fixtures: `addressByVerificationService`, `propertyByPublicRecords` and `unknownKind` (verification); `adviserWithQualifiedCustodian` and `qualifiedCustodianNotNamed` (investment product); `investmentAdviser` (institution); `propertyFactsEstimatedFromAerialImagery` (household).

### The website, after the design research

No schema changes. Deploying this release creates `pfp-site` in production, and `workers/api` serves the site's pages from it, as staging already does. Production's site stays closed until launch.

- **The last of the design references' ideas for the pages.** The header keeps four links, Spec, Schemas, Demos and Registry; the field dictionary, the changelog and the check are in the menu and the footer, and the schema version stands beside the name as a link to the changelog. Every block of code in the documents says what it is, by its fence or its language (TypeScript, JSON, Terminal, Prompt), and has a Copy button, where 9 had neither. In dark a code block is a step lighter than the page with a hairline, where it was darker than the page. On the home page "For builders" is a list split by lines, each row a name and one sentence, where it was five cards. Each schema field's type carries its limits in words, "number, 0 to 100", "string, not empty", "array of string, at least one": 715 of 4,912 fields have one. The list and the code colors are in the stylesheet the live site shares, so they reach it with its next build. README's commands block is marked as shell.
- **Schemas list by subject.** The 69 records are under eight subjects a reader looks for them by, from products to the protocol itself, where they were under their stability; each has its stability as a label, and a key at the top says what each label promises. What the list says of each record is now what it is: for 45 of them it said only "Experimental." or "Under review", the sentence their descriptions open with. `llms.txt` lists the same sentences. The subjects are in `scripts/site/subjects.ts`, and the content build stops when a record is under none or two.
- **Every schema in one file:** `/schema/v0.72/bundle.json`, and `/schema/v0.71/bundle.json` for 0.71, linked from the schemas list and `llms.txt`. It is a bundle as JSON Schema 2020-12 describes one (core, section 9.3): each of the 69 schemas whole under `$defs`, keyed by its record type's name, with its own `$id`, so a validator loads the file once and checks a record by the `$id` of its type. 1.8 MB, 164 KB gzipped. Each minor from 0.71 on gets one; older minors' folders stay as published. `scripts/site/bundle.ts` makes it, the build stops if it isn't served, and a test loads it in Ajv: every type's valid examples pass, and 54 types refuse an invalid one by the schema alone. The live site doesn't serve it until the app replaces the old build.
- **Footer theme choice:** the small print ends with the theme choice, System, Light and Dark with their words, so it is in reach at the end of every page and on a phone without opening the menu. It follows the header's, and isn't shown without scripts, since it couldn't work there.
- **Specification filter:** a field over the specification's "On this page" narrows its 25 sections and their parts to the titles that say what is typed, in the wide column and in the phone's list. A part that matches shows under its section. It isn't shown without scripts.
- **Message cards:** each of the 93 messages in the stories has the same header, From, To, Carried by, Signed and When, each label before its value. Signed says what was signed, from what was recorded: the request, the delivery, the record inside, or no; the card used to say "Signed request" only for the first, and a "Signed" chip under the title for the third, which the header now replaces. A story with every step shown is about a tenth longer (Three quotes: 7.9 to 8.6 laptop screens).
- **The Developer view puts the wire beside the conversation.** Stepping on a wide screen, the step's message as sent and answered, request line, headers, body and answer, stays in view on the right where "Who knows what" is in the other views, and the cards no longer open in full under each step. A message card in that view went from about 1,140px tall to under 600. On a phone, with every step shown, or without scripts, the full message is under each card as before.
- **Story toggles on a phone:** a card's "Show the full message" and a "What if" question were 24px tall, under the design standard's 44px; they are 45px now. The pass on 2026-12-04 found them: the earlier one opened a story on a step with no card. The old build's story pages share the fix.
- **Two repeats the pass found:** the home page said "Draft" and the schema version just under the header's version, and now says "Draft". A schema page for an experimental or under-review record opened its description with "Experimental." or "Under review: …" beside the label that says so; it now starts with what the record is, and an under-review record's note on where its facts come from follows the description.
- **Registry filter:** a field over the registry's catalog narrows its 52 records as you type, by id, name, publisher and source: "fha" finds the HUD FHA tables and the FHA guidelines, "texas" the Texas homeowners set and its catastrophe-area attribute. A kind with no match says so. No date filter: every fact was checked within the same week. The schemas list's count now reads "1 of 69 records matches".
- **Search:** a field in the header (first in the menu on a phone) finds pages and sections by title as you type: every page, and the sections of the documents, the field dictionary and the registry, 199 in all. The arrow keys and Enter choose, Escape clears, and "/" brings the field from anywhere. Its index, 11 KB compressed, loads the first time the field is used. The field is a form for a new `/search/` page, which the server answers, so it works without scripts; with nothing asked, that page lists every page and its sections. Titles only: a word in a page's text is for the browser's find. The app's security policy now lets a form go to the site itself (`form-action 'self'`, where it was `'none'`), which the search form needs; checked on the production build.

- **Switch-over, ready but not deployed.** `workers/api` gains a service binding, `SITE`, to the app (`pfp-site`, `pfp-site-staging` on staging) and serves the bare domain's pages from it, keeping its gate, CORS, HSTS, `nosniff` and gated headers and passing the app's own security policy through; `SITE_SOURCE` `"files"` serves the old build instead. `scripts/deploy-site.ts` builds and deploys the app, and `scripts/deploy-data.ts` runs it before it deploys `workers/api`. Checked with both Workers on one machine: the gate, every header, the project's JSON documents, schema files with CORS, a missing page's 404, in-app navigation, the search, the Developer view and the link check over all 122 pages; seven new tests in `test/api.test.ts`. The link check asks for HTML, as a browser does. Nothing is deployed.
- **Videos hosted in R2.** `scripts/deploy-videos.ts staging|production` uploads the rendered videos to the data bucket under `media/`, and records each in `site/videos/published.json`: its files, named with the start of their content's SHA-256, and its length, sound and caption times. The file is committed, so a site built on any machine shows the published videos without having their files. `workers/api` serves them on the bare domain at `/media/<name>`, behind the site's password until launch, with byte ranges so a player can seek, and cached for a year once the site is open. `data.` still serves the registry only. `scripts/deploy-data.ts` uploads any published file the bucket lacks before it deploys, and stops when a file is neither in the bucket nor on the machine. A build to deploy shows only published videos; a build on this machine also shows a render not yet published. Six new tests in `test/api.test.ts`.
- **Videos from the app.** `scripts/build-videos.ts` takes its frames from the app in `apps/site`, built and served on this machine, where it took them from the old build. A video's frames now look as the app's story pages do: the message cards' From and To header, and a blank cell where a party doesn't know a fact. Three quotes renders from it in 2:42, 24 frames, from schema 0.72.1. The title, cast and end cards are unchanged.

## 0.72.1 — The website app, hardened

Published 2026-12-04. Patch; no schema changes. A review of the new app in `apps/site` found three things to fix before it goes live. It is still not deployed, so the live site is unchanged.

- **A page is looked up by the content build's own keys only.** An address such as `/schemas/constructor/` or `/demos/toString/` found a function on `Object.prototype` and answered 500, and `/schemas/__proto__/` answered 200; each now answers 404. The server functions also check at run time that what they were given is a string, since they can be called with anything.
- **Headers:** the app sends `strict-transport-security` and `x-content-type-options: nosniff`, as workers/api does.
- **Record validator:** it fetches an example or a validator only for a record in its list. The check page's placeholder names the current schema version, not 0.66.0.

## 0.72.0 — The website as an app

Published 2026-12-04. Minor, because `FIELDS.md` changes (the fix below); no schema changes and no new rules. The live site is unchanged: it is still built by `scripts/build-site.ts` and served by `workers/api`.

- **A new app in `apps/site`.** The whole website on TanStack Start (MIT), with React, Vite, Tailwind and Cloudflare's Vite plugin (all MIT), built to run as a Cloudflare Worker. It is not deployed and has no route.
  - **Every page is a route, rendered by components,** at the address it has today: the home page, the documents, the schemas, the capabilities, the demos and their eleven stories, the eligibility explorer, the record validator, the integration check and the videos page.
  - **Stories:** stepping, the three views and the ledger are components. The view and the step are in the address, as before, and so is the video frame the video script asks for.
  - **Tools:** the explorer imports the screening engine directly, and its code is 198 KB where the bundle it replaces is 740 KB. The validator and the file check load the same compiled checks as before.
  - **Without scripts,** every page still reads in full. A story no longer shows its stepping controls there, which did nothing without scripts.
  - **Security policy:** the live site's policy, with a nonce made for each response, since the server writes each page's starting data into it as a script.
  - **Development:** `bun run dev` in `apps/site` serves it on this machine only. A change to a component or a stylesheet shows at once. A change to a document or a story rebuilds the content in about a second and reloads the page.
- **Improvements to the site, in the app only.** Found by comparing its pages with other documentation sites.
  - **Phone menu:** at phone width the header kept two links and gave no way to the other five. It now has a menu with every link, which opens without scripts.
  - **Documents:** every document is listed on the left of each, and the page's sections moved to the right. Under a document are the ones before and after it.
  - **The specification says where you are.** "On this page" marks the section being read and lists its parts under it. On a phone it is a bar that stays at the top of the screen and names that section. "Back to top" is always in reach. The page is headed "Specification", with its status and scope as one line, and every document has a link to itself as markdown beside its heading.
  - **Tables and code read cleanly.** A name in a table breaks after an underscore or a dot and never in the middle of a word. A long line of code wraps under the line it belongs to, so no block scrolls sideways. A document's text is a little wider.
  - **Changelog:** every release is one line, with its number, title, date and kind, and opens to what it changed. Only the newest release that is out arrives open, so it is on the first screen; the page was 31 laptop screens and is 10. "On this page" lists the 65 minor versions and opens each to its patches, and on a phone it is the bar that names the version being read. A release no longer opens by repeating the date it was published, which sits beside it, and one with no recorded date says so. `?show=minor` and `?show=patch` keep one kind, and `/changelog.xml` is an Atom feed.
  - **Schema pages:** the fields sit beside an example that stays in view. A field that holds an object opens to that object's fields. A record of several shapes, such as a mandate, lists each: its page showed an empty table before.
  - **Schema pages, finished.** On a phone the example is shut behind a button that says how long it is: a 162-line example stood four screens deep in front of the fields. Its long lines wrap, and it can be copied. Each field has an address, and its name is the link to it. It lists the values it may take, and shows its value in the example. Toggles say what they do: "Show 8 fields", "Hide fields". A filter and "Open all" stand over the fields.
  - **Field dictionary:** its 166 fields are under the eight headings their source file sorts them by, listed in "On this page" with the message codes, which were 33 screens down with no way to them. Each field has an address, and its name is the link. A filter and chips for the types narrow the list. An entry no longer repeats "Type:", "Source:" and "Meaning:". A field named in a story's decision or in the explorer links to its entry.
  - **A pass over every kind of page,** at laptop and phone width in both themes. On a phone every button, toggle, filter and field is now at least 44px tall, as the design standard asks: the list of documents, a schema's field toggles, "Show the working", a story's views and "About this story", the type chips, the filters and their buttons, the check page's file picker, checkbox and role, and a video's times. The list of documents is a bar of the same kind as the bar for a page's sections, so a document opens with two matching rows. A long address in code, or in the registry's text, breaks after a slash and not inside a name. Each video's narration is folded again behind "Read the narration", with its parts and times inside, which brings the videos page back from 8.7 laptop screens to 5.4.
  - **Videos:** what the page says of a built video now comes from its files. It said "no sound yet", but the videos have a synthetic voice; it gave lengths from the script, 6 to 26 seconds short of the files; and it named the current schema, where the files were made from an earlier one, which their last frame names. The page opens with the four videos, each with its length and one line. Each narration is in the story's named parts, every line with its start time from the captions, and with a script a time plays the video from there. Under each video are its story and the records it shows. The demos page's row for the videos no longer says "no sound yet".
  - **Not found:** the page says why an address may be missing (schema and capability addresses carry a version, with the changelog linked), lists six places a reader most likely wanted, each with a line, offers a link to report a broken link, and the tab says "Not found".
  - **Eligibility explorer:** the figures the screening engine worked out, loan-to-value, combined loan-to-value and the loan's size against the county's limits, sit above the products, each linked to its field, and the loan-to-value also sits under the loan amount as it is typed. A line under the fields counts the decisions and links to them, which on a phone are a screen further down.
  - **Record validator:** each problem says where it is, the validator's words, what was expected and what was found; a missing field comes first, a problem repeated across a list is one row, and where a value may be one of several shapes only the closest shape's problems are shown. A quote request whose only fault is one field of its property's collateral now shows 1 problem, where it listed all 41 the validator gave, most of them about a vehicle's fields. After the JSON Schema, the reference code checks the same record, which also catches a field the schema doesn't define at the record's top level, and a missing `schemaVersion`. The result links the schema it was checked against, and Reset empties the page.
  - **Integration check:** a result leads with its failures and warnings, in the tally and the list, says when it was checked, says so in a line when nothing failed, and can be downloaded as JSON in the checker's own order. The file check's results are under a heading for each document, its kind and id, with what the role needs after them, and the tally links to the documents that failed; no title repeats its document's name. Under the domain field, a line names the exact address the check reads first. A failure is in the error color, where it had the color for "under review". The heading has its markdown link. On a phone, a document's link to its markdown now has its own line under the heading: beside it, it could fit until the heading's font loaded and then wrap, moving the page.
  - **Quickstart:** each block of code says what it is, "Terminal", a file's name, "URL" or "Response", and a command or file has a Copy button, shown only where a script runs. After each command is what it answers: the manifest, shortened, the connector's seven tools, and `valid`. The content build checks those against the code that gives them, the API Worker run in-process and the page's own check, and stops if they differ. Each of the three ways opens with what it takes, the page lists its sections in "On this page", and it ends with "Next steps". A block in any document can be named the same way, by its fence's info line.
  - **Capabilities:** each operation shows its method and path, whether it changes state, and what it requires in the specification's words, and opens to the fields of its request and response, a whole record linking to its schema page. The specification's table of operations and the code are checked against each other when the site is built. A capability page is headed by its short name ("Applications") with its id under it, links back to the list and to the capabilities either side, and has its markdown link. The list says how many operations each capability has and how many change state, labels the two under review, and lists all 75 operations with a filter, so one can be found by name or path. A path on a phone breaks only after a slash.
  - **Registry:** the page was one table of long paragraphs that named 5 of its 14 rows and gave one link. It now lists what the registry holds, from the registry's own files: 12 limit tables, 8 guidelines, 5 question sets and 27 attributes, under a heading for each kind. A record shows who publishes it, when it is in effect and the day it was checked, and opens to its source. A guideline opens to its terms and rules, each with its document, section, link and check date. "Get the data" names the lookup API, the published files and the repository, and each kind lists the lookup API's requests from that API's own README. What the README says of a kind or a record is beside it. The markdown twin is the README, then the same records.
  - **Schemas list:** a filter narrows the 69 records as you type. On a phone a row no longer repeats "What it is:".
  - **Home page: plain, for a reader who is only curious.** A heading and three actions, with the mark on a canopy card beside them on a wide screen. Who it is for comes first, each audience with a link to its side of the protocol, then "How it works" as five steps in words with a link to a story that shows them happen. On a wide screen the steps run across the page, with a line from each number to the next. "Start here" is now "For builders": it names its reader, opens with the quickstart, and no longer lists the changelog, which the header and footer link to. It has nothing to press and no JSON: the example quote request that stood beside the steps is on the schema page and in the demos. The "Built on what already works" list is gone from the page, and the specification says each of its facts.
  - **Smaller:** the demos page marks the story to start with, and the footer lists every section.
  - **Demos page:** the eleven stories are rows across the page under three headings, by what they teach: shopping without a name, consent and signatures, checking what you were told. Each row says the records the story shows and how long it is.
  - **Stories:** each story's steps fall into a few named parts, listed as links, and under the step just read "Next" says where it leads. In "Who knows what" only what is known is written, so the few cells that fill in stand out and the table fits the screen. A toggle that is open says "Hide". On a phone the story starts on the first screen: the details about it are behind a button.
  - **Footer:** the mark and name, one sentence that says what the project is and the link to the source now stand beside the three lists, so the footer spans the page where its right half was empty. The small print sits under a line, smaller than the links: the status and schema version, linked to the changelog, the licenses, the cookies line and the page's forms for a machine.
  - **Theme:** three choices, System, Light and Dark, with the one in force marked. Each is a picture with its word: a screen, a sun and a moon. The header shows the pictures and keeps the words for a screen reader, and the menu shows both. It was one button that named the other theme, and gave no way back to following the system. The browser's own bars take the theme's color.
  - **The header stays at the top of every screen.** The links, the menu and the theme are in reach from anywhere in a page. What already stayed in view now sits under it: the lists beside a document, the bar that names its section, a schema's example, a story's stepper and ledger. A link into a page lands below it. On a phone a story's stepper is one row under it, so the two take 129 pixels where they would have taken 180: its button reads "All steps", and with every step shown the two buttons that have nothing to step to give up their room.
  - **Menu:** below 1100px the menu spans the page and holds every section in three lists, the source link and the theme. Escape or a press outside closes it.
  - **Tables fit.** On a phone a table of two columns becomes blocks, as wider ones did. A table of five or more columns, such as the field dictionary, is blocks at every width. A long path in a cell wraps. No table on the site is now wider than its frame at 390, 800 or 1280 pixels.
  - **Lighthouse:** the theme is set by a few lines in the page, under the policy's nonce, where a script file held up the first paint. The explorer no longer trips the security policy: Zod is told not to try compiling code. The videos page uses a WebP poster a sixth the weight, which `scripts/build-videos.ts` now writes beside the PNG.
- **Fixed: 34 fields in `FIELDS.md` had lost their meaning.** A source path with a `|` in it, such as `[role=subject|_]`, ended its table cell, so the row gained cells and a renderer dropped the last ones. `scripts/build-docs.ts` now escapes it.
- **A content build for the app, `scripts/site/build.ts`.** It writes every page as data, from the same sources the site build reads, and the files the site serves as they are. `scripts/site/model.ts` says what each kind of page holds, and `scripts/site/check.ts` checks a running copy of the site: every link, every anchor, and that nothing is loaded from another origin.
  - `test/site-content.test.ts` covers the content build.
- **Brand:** two colors on the site now match `site/BRAND.md`. The dark theme's page is night, where it was a shade darker, and its cards stay one step above it. Text on the primary button is paper on canopy, and night on leaf in the dark theme. Every text pair still reaches 4.5 to 1.
  - **The guide names the site's tint.** `site/BRAND.md` gains the sprout tint and, for the dark theme, the sprout shade, with their contrast figures. Sprout itself is 3.27 to 1 under canopy text, so the guide now says it never sits under it.
- **The repository is a bun workspace**, so the app shares the one lockfile. `bun run typecheck` checks the app too.
- **Site build:** the old schema versions are read from their tags by one git process, where there was one for each file at each tag. The build takes about 3 seconds where it took about 9, and writes the same files.
- **Demos and videos:** `demoPages`, `videos` and `videosPage` take the stories already played, so one playing serves every page made from them.
- **Fixed: the router's `publisherKeys` option accepts ML-DSA keys.** It was typed as ES256 keys only, so a TypeScript caller couldn't pass the post-quantum key that attribution has needed since 0.68.0 without a cast. The type is now the same `SigningKey` that `verifyAttribution` takes; nothing changes at run time.

## 0.71.1 — Alert polish

Published 2026-12-03. Patch; no schema changes. The auditor cleared v0.71.0 and noted three small things.

- **Which webhooks get alerts.** The registry now posts only to https on the default port, to a domain name (never an IP literal, which could reach an internal address), with no credentials in the URL. For any other address the notice says why it wasn't sent, and credentials are never shown. The manifest schema is unchanged, so a record written for 0.71.0 stays valid. PROTOCOL section 11a notes that the address is public and receivers rely on the signature.
- **Response bodies are closed:** after an alert is posted, the response body is cancelled, since only the status is read.
- **Staging links:** a staging alert's link to the key history now points at the staging API.

## 0.71.0 — Key-change alerts, and how an approval was verified

Published 2026-12-03. Minor. Two of the auditor's follow-up suggestions, chosen by the owner.

- **Key-change alerts.** A manifest may name `keyAlerts.webhook`, an https address. The registry posts a notice there when a change to the publisher's keys is held, and when one is adopted (narrowed, signed or approved).
  - The address is part of the pinned set, so moving it needs the hybrid keyChange, and a managed host can't move it.
  - A held change is alerted once, at the address pinned before it, never at one the unbelieved manifest names. An adoption is alerted at the old address and, if it changed, the new one. So a forged manifest, or an approval obtained by deceiving the operator, is loud.
  - Notices are JSON (`type` `registry.key_change`), signed with RFC 9421 by the registry's delivery key (`agent-id` `registry.personalfinanceprotocol.org`).
  - The key is listed in `deliveryKeys` in the project's manifest when `REGISTRY_DELIVERY_KEY` is set. Without it, notices are recorded as not sent.
  - Each alert, where it went and what happened, is listed under `notices` at `GET /v1/registry/publishers/{id}/keys`.
  - One try per address.
- **How the operator verified an approval.** `POST /v1/registry/publishers/{id}/keys/approve` now requires `method` (for example a callback to the NMLS-listed number) and `checkedAt`. Both are published in the history entry's `verification`, beside `note`; the approver stays private.
- **Pinned set:** `keyAlerts` joins it, so signing-set hashes change for a manifest that names one.
- **Kit:** the manifest step names `keyAlerts` and how to verify alerts.
- **Tests:**
  - Pinning unit tests check that moving or removing the webhook is never narrowing, needs the hybrid signature, and can't be done by a host.
  - Registry API tests check that alerts are signed and verify, that a held change is alerted once, that a forged move of the webhook is held and alerted at the pinned address, that notices are public, that an approval needs its verification fields, and that the manifest lists only the public key.
  - Fixtures: `keyAlertsWebhook` (valid) and `keyAlertsNotHttps` (invalid).
- **Operations:** a new Worker secret, `REGISTRY_DELIVERY_KEY` (a P-256 private JWK with its `kid`), per environment. The Worker now makes outbound requests to publishers' alert webhooks.

## 0.70.1 — The audit's follow-ups

Published 2026-12-03. Patch; no schema changes. The auditor confirmed every v0.70.0 fix is closed, and noted two small things and an answer to question 3.

- **A host-only publisher can't remove its last post-quantum key.** When a managed host is the publisher's only signer, a change that leaves the host's keys without a valid ML-DSA-65/87 key is held, even when signed, as it already was for record keys. This was a mistake a publisher could make on its own, not something an attacker could use.
- **The registry keeps a pre-0.69.0 registration's history** when it's revoked and registered again. It now starts from the keys it registered with, instead of from nothing.
- **Verifiers pin too.** PROTOCOL section 11a now requires a router, or an agent that verifies, to check a provider's signatures against a pinned set: one from a registry, or one it pins itself with `keyTransition`. It must not trust a manifest it has just fetched. A registry stays optional.

## 0.70.0 — Key pinning, after the audit

Published 2026-12-03. Minor. Fixes what the external audit of v0.67.0 to v0.69.0 found in key pinning. No publisher outside the project had registered, so no pinned set needed migrating.

- **Critical: a managed host could take over a lender's record keys** in two requests (reported by the auditor).
  - Removing the record keys counted as narrowing and was adopted unsigned.
  - With no record keys left, the host's own keys became the authorizers and could sign a keyChange adding the host's keys as the lender's.
  - Now no change is adopted unsigned. A managed host's keys authorize only for a publisher with no record keys, and then only changes to the host's own keys: never the publisher's record keys, nor the host's domain, kinds, letters or term.
- **High: unsigned narrowing could lock a lender out** (reported by the auditor).
  - A forged manifest could mark keys compromised, or delete the required ML-DSA key. The registry adopted that at once, and the lender couldn't recover without the operator.
  - Now every change to the signing set needs a keyChange. A change that only narrows may be signed by any one valid pinned key, so a lender that has lost its ML-DSA key can still revoke. A change that widens needs the hybrid signature.
  - No change may leave record keys without a valid ML-DSA-65 or ML-DSA-87 key.
- **`deliveryKeys` are pinned too**, so a forged manifest can't swap the keys webhooks are checked against.
- **Registry fixes** (reported by the auditor):
  - A held change now leaves the registration exactly as it was, manifest and manifest host included.
  - A revoked and re-registered publisher keeps its key history, append-only.
  - Key approvals record the approver and note, and the approver isn't published.
  - Every registration write is conditional on the copy that was read, so an hourly re-fetch racing an approval can't undo it. A request that loses the race gets 409 and can try again.
- **Hardening** (reported by the auditor):
  - A host attestation carries at most three cosignatures, each by a different key.
  - A manifest refuses a duplicate kid within `recordKeys`, `host.keys` or `deliveryKeys`.
  - The file check and integration check judge the publisher's own keys and its managed host's keys separately for a valid ML-DSA key. The file check now ignores expired keys.
- **Spec:** PROTOCOL section 11a's key pinning section is rewritten. Retiring or revoking a key is now signed too.
- **Tests:**
  - 31 pinning unit tests, including the host takeover, the lockout, deleting the required key, a narrowing signed by the ML-DSA key alone, and a narrowing with a forged extra signature.
  - Registry API tests run the auditor's attacks end to end against the Worker, and check that history is kept across a revoke.
  - Fixtures: `duplicateKidInRecordKeys` in protocol-manifest, and `hostAttestedTooManyCosignatures` in signed-mandate.

## 0.69.0 — Registries pin publishers' keys

Published 2026-12-03. Minor. Closes the gap 0.68.0 left: someone able to forge a TLS certificate could serve a manifest listing their own keys, ML-DSA included, and a registry fetching it would have believed it. Nothing published needs migrating.

- **Key pinning** (`src/protocol/keyPinning.ts`). A registry keeps the signing set (record keys and managed host) it verified for a publisher.
  - **Narrowing is adopted at once:** a key removed, given an earlier `validUntil`, marked `compromised` or `required`, or a host's grant cut back or ended.
  - **Widening needs a `keyChange`:** a new manifest field holding the publisher id, `from` the pinned set's hash, `to` the new set's hash, and `issuedAt`, signed hybrid (`pf-keychange+jwt`) by keys valid in the pinned set at the registry's time. A host-only publisher's change is signed by its host's pinned keys. `signKeyChange`, `signingSetHash`, `keyChangeIssues`, `narrows`, `keyTransition` and `pinnedAt` are exported.
  - **Otherwise the change is held.** The registry keeps the pinned keys and takes the rest of the manifest.
- **The project's registry** applies it on every hourly re-fetch and on re-registration of an approved publisher, which answers 202 with the held change.
  - `GET /v1/registry/publishers/{id}/keys` shows the append-only history: each set, when it was adopted and how (`registered`, `narrowed`, `signed`, `approved`), and any held change.
  - `POST /v1/registry/publishers/{id}/keys/approve` lets the operator adopt a held change after checking it out of band. It needs the admin token, a listed approver, and the held set's hash.
  - `GET /v1/registry/publishers/{id}` adds `pinnedSet` and `keyChangePending`.
  - Registrations from before 0.69.0 start their history with the keys they registered with.
- **Spec:** PROTOCOL section 11a gains "Key pinning", and the rotation steps say to sign the change. The 0.68.0 note on key substitution now points to it.
- **Not covered:** pinning protects what a registry accepts. An agent or router that fetches keys straight from a provider's manifest should take them from a registry, or pin them itself with `keyTransition`. The first set is still trusted on first use, anchored by the operator's approval of the publisher.
- **Fixtures:** `keyChangeSignedByPinnedKeys` (valid), and `keyChangeWithUnsignedField` and `keyChangeUnsigned` (invalid) in protocol-manifest. `test/key-pinning.test.ts` covers the rules (24 tests). The registry API tests cover a held rotation, a signed rotation, and an operator-approved move.

## 0.68.0 — Every signature is hybrid

Published 2026-12-03. Minor. A breaking change for signers: from 2026-12-03T00:00:00Z, a signature by ES256 alone is refused. No records from outside the project had been published, so nothing published needs migrating; the project's registry index was already hybrid.

- **ML-DSA is required, whatever the signer's keys say.** `checkSigned` refuses any signature set without an ML-DSA-65 or ML-DSA-87 signature when judged at or after `PQ_REQUIRED_FROM` (src/protocol/signatures.ts). ML-DSA-44 may be added but doesn't count. It covers published records (including those a managed host signs), prequalification letters and MCP `verify_letter`, wire instructions, exam packages, signing evidence, person-key bindings, vouches, attributions, and the registry index.
  - The cutoff is the verifier's own time, never the record's version or a date it states: a forger able to make ES256 signatures could write any of those.
  - Before, ML-DSA was required only once the signer's keyring marked an ML-DSA key `required`. That rule still applies, and still protects a signer from verifiers on older versions.
- **Host attestations are cosigned.** A `host-attested` mandate gains `cosignatures`: the host's ML-DSA signatures over the same attestation. `signHostAttested` takes them as `also`, and `verifyMandate` takes the verifier's time and, from the cutoff, refuses an attestation without one by the same host. A host's ML-DSA keys go in its keyring like its ES256 key; the reference router now passes them through.
- **The checks:** the file check and the integration check fail a manifest whose record keys (and managed host's keys) include no ML-DSA-65 or ML-DSA-87 key. The file check also recognizes a manifest that only publishes keys (0.67.0).
- **Reference provider:** `routing.examKey` takes `also`, the audit key's ML-DSA cosigner.
- **Not covered:** passkey and person-key mandates (authenticators don't offer ML-DSA yet; a mandate is short-lived and bound to one action), and RFC 9421 request, webhook and Web Bot Auth signatures (they authenticate a live call). Key substitution over TLS isn't covered either: pinning publishers' keys in the registry is planned.
- **Spec:** PROTOCOL section 11a says all of this, with the migration path for a publisher without an ML-DSA key: generate one with `generateMlDsa`, or have a managed host sign for it. Section 17 is updated, and the kit's key steps now create both keys.
- **Fixtures:** `hostAttestedWithPqCosignature` (valid) and `hostAttestedCosignatureNotAString` (invalid) in signed-mandate. Tests sign hybrid throughout, with new tests that ES256 alone is refused after the cutoff and accepted before it.

## 0.67.1 — Demos: recorded stories, tools and videos

Published 2026-12-03. Patch; no schema changes and no new rules: every record written for an earlier version stays valid.

- **Fixed: signed calls to an operation whose path takes an id from inside a record.**
  - A request signed under RFC 9421 covers the real method and path. For a route such as `/quote-requests/{response.requestId}/responses`, the reference provider never matched the path it was sent, and answered HTTP 400 with "the path doesn't match".
  - Sixteen operations were affected, among them `submit_quote_response`, `issue_letter` and `respond_competing_offer`. A caller that gave no method and path was not affected.
  - `test/routed-requests.test.ts` covers it.
- **Demos.** `/demos/` has eleven stories. Each is played against the reference code when the site is built, with a fixed clock, and every message on the page is one that code produced. Requests are signed, as the protocol asks by default.
  - **The stories:** three quotes with no name; the same request at a lender's desk; why a loan doesn't fit; applying with consent; two borrowers who each sign for themselves; a consent without a passkey; a mandate carried over Poppy; a Loan Estimate held against the first quote; an offer to beat; a prequalification letter anyone can check; and withdrawing consent.
  - **Who knows what:** a table of what each party has learned, computed from the messages it received or sent.
  - **What-ifs:** 31 attempts that could have been sent in a step's place. Each is played on the side and shown with the reasons the reference code gave.
  - **View as:** a shopper, a lender or a developer.
  - **The build stops** when a story no longer plays as its lines say, when a what-if is turned away for a different reason than its question is about, or when a link into the specification no longer resolves.
  - **On every page:** a notice that it is a simulation, and a markdown twin. The companies are fictional, and their rates are examples.
- **Tools that run in the browser.** Nothing entered leaves the page.
  - **Eligibility explorer** (`/demos/explorer/`): the screening engine, on a loan the reader describes, against four example products.
  - **Record validator** (`/demos/validator/`): a pasted record against the published JSON Schema for its type, with the checks compiled when the site is built.
- **Videos.** `scripts/build-videos.ts` renders a video from a recorded story and a narration script in `site/videos/`, with captions and no sound. `/videos/` lists them and plays the ones whose files are present.
  - The video files are not in the repository, and where they are hosted is not decided. Four of the eleven stories have a narration script.
  - It needs a Chromium and ffmpeg on the machine. Neither is a dependency of the package.
- **Design standard.** `site/DESIGN.md` sets out the site's identity, its writing rules and its components. The site build now checks part of it: colors only as tokens, contrast of 4.5 to 1 in both themes, and no dashes or inflated words in hand-written copy.
- **Site build.** The header gains Demos. `scripts/build-site.ts --serve` listens on this machine only unless `HOST` is set, and sends the site's content security policy.
- **Spelling check:** `aria-labeledby` is allowed, as a name the HTML standard fixes.
- **Plan:** `docs/simulator-and-demos.md` records what was considered, what is built and what is not.
- **Brand.** The project has a mark: two leaves on one stem, with a hole where they meet. `site/BRAND.md` has its story, its drawing, the colors and the type, and `site/brand/` has the files.
  - **The site** takes it on: the mark and the lowercase wordmark in the header, a favicon, an app icon and a link preview image.
  - **Colors:** canopy green replaces teal as the one accent, on paper and ink, and leaf green on night in the dark theme. Every text pair still reaches 4.5 to 1 in both themes. The "stable" label is blue, so it can't be mistaken for a link.
  - **Type:** Inter for text and Inter Tight for headings and the wordmark, in place of IBM Plex Sans. IBM Plex Mono stays for code.
- **Specification, section 14:** says what a router is, and that any company may run one. The protocol names no central router. No rule changes.
- **Dependencies:** `@fontsource/inter` and `@fontsource/inter-tight` are added, both under the SIL Open Font License 1.1. `@fontsource/ibm-plex-sans` is removed. These are build-time fonts only; the package itself gains no dependency.

## 0.67.0 — Manifests that only publish keys, and evidence no one took part in

Published 2026-12-02. Minor. Both changes loosen a rule, for records written for 0.67.0 or later. A record written for an earlier version is judged as before, and every record that was valid stays valid.

- **A manifest may only publish keys.** A publisher that serves no operations, such as a signing service whose evidence routers verify, lists no `capabilities` and no `bindings`, and must list `recordKeys`. `capabilities` and `bindings` are no longer required fields; a manifest that lists capabilities still needs at least one binding. PROTOCOL section 1 describes it, and the signing section says where a service's keys are.
  - The integration check reports such a manifest as publishing keys only, and skips the operation checks.
  - Fixtures: `keysOnlySigningService` (valid), and `keysOnlyBefore067`, `keysOnlyWithoutKeys` and `keysOnlyWithBindings` (invalid).
- **Evidence for a voided or expired envelope may list no signers.** Evidence lists the signers who took part. When no one did before the envelope was voided or expired, the service can now still report it. Completed and declined evidence still lists at least one signer.
  - Fixtures: `voidedNoOneTookPart` (valid), and `noSignersBefore067` and `completedNoSigners` (invalid).
- **`SINCE_0_67`** gates both.

## 0.66.3 — WebMCP on navigator too

Published 2026-12-02. Patch; no schema changes.

- **`navigator.modelContext` fallback:** `registerWebMcpTools` and the website's WebMCP script use `navigator.modelContext` when `document.modelContext`, the draft's place for it, isn't there. Some early browser previews put it on navigator.

## 0.66.2 — WebMCP on the project's website

Published 2026-12-02. Patch; no schema changes.

- **The project's website offers WebMCP tools.** On a browser with `document.modelContext`, every page registers `find_providers`, `discover_products` and `verify_letter`, answered by the public MCP connector. Elsewhere the script does nothing.
  - **Size:** about 7 KB, built from `scripts/browser/webmcp-site.ts` with the package's own WebMCP helper.
  - **Privacy:** the tools are anonymous and read-only. Nothing about the visitor is sent, and no cookie or storage is used.

## 0.66.1 — File check polish

Published 2026-12-02. Patch; no schema changes.

- **Clear files:** the check page's file form has a Clear button, so another set can be checked without reloading the page.
- **Sample state:** sample screens run in a state the product serves. A nationwide product that excludes the default state, or a listed state that is also excluded, is screened in the next state it doesn't exclude, instead of showing an ineligible sample.

## 0.66.0 — Onboarding: file check, implementation kit, Poppy bridges

Published 2026-12-02. Minor; records name `schemaVersion` 0.66.0. No schema changes and no new rules: every record written for an earlier version stays valid.

- **Check files before deploying.** `verifyFiles` (`src/check/files.ts`) checks the JSON a provider means to publish without a deployed domain.
  - **Each document:** its type is detected, or given with `--type`, and it's checked against its schema with exact paths. Unknown fields, a missing or newer `schemaVersion`, rules and attribute references are flagged.
  - **Its role:** what a lender, broker, bank or credit union, insurance carrier or agency, or managed host needs to ship. For example:
    - an NMLS id for a mortgage company;
    - FDIC or NCUA insurance, and the identifier routers deliver deposit requests by;
    - licenses in each state served;
    - the lenders a broker works for, and the carriers an agency sells for;
    - a host's vouches and keys.
    A gap the spec requires fails. Where the spec is silent, it warns.
  - **Across documents:** institutions and namespaces agree, signed records verify against the given manifest's keys or managed host, a hosted profile's webhooks are on the institution's domain, and quotes are backed by relationships.
  - **Optional:** US regulatory rules can be run as warnings, each with its id and source.
  - **Sample screens:** each product is run against a few anonymous sample shoppers, for information only.
  - **Command line:** `bun run check --file <path>` takes files, directories or a JSON array, with `--role`, `--type` and `--regulatory`, and exits non-zero on a failure.
  - **Website:** the check page gains a "Check files" form. It runs entirely in the browser, signatures included, and nothing is uploaded.
- **Provider implementation kit.** `kit/provider/` is a skill for a company's own coding agent.
  - **What it does:** it surveys what the company has, writes a design and waits for the engineer's approval before any code, builds by milestone, checks files and then a staging domain, and drafts an implementation report.
  - **What it says:** it points into the spec rather than restating it, and says plainly what a provider must never do: put a person's data in a public record, sign as the person, or skip consent.
  - **Getting it:** `bun run build` writes the installable copy to `skills/implement-personal-finance-protocol/`. `.claude-plugin/marketplace.json` offers it as a Claude Code plugin once the repository is public. The site serves it at /kit/, and as /kit/provider.zip with the spec and every JSON Schema for offline use.
  - **License:** the kit is text, so it's under CC BY 4.0.
- **Requirements checklist.** `scripts/requirements.ts` pulls 238 normative statements from PROTOCOL.md into the kit's checklist, each with its section, anchor and a stable id.
  - **Kept current:** a test fails when the checklist falls behind the spec.
  - **What it misses:** rules stated as plain facts, so the kit also sends readers to each section.
- **Issue forms.** There are forms for spec feedback, implementation reports, vertical or schema proposals (with a source for every fact), and site or docs issues. Security reports go to SECURITY.md.
- **Poppy bridges** (Poppy 1.0, checked 2026-12-02).
  - **Disclosures:** `poppyDisclosures` carries a quote's or product's disclosures as Disclosures extension content, word for word, must-present first. `poppyDisclosureIssues` checks every `mustPresent` disclosure arrived intact.
  - **Placing them:** `messageWithDisclosures` uses `extensions.disclosures` for agents that declared the extension, and the message text otherwise. `operationWithDisclosures` puts them in an operation's terms; that key is this protocol's convention, since Poppy leaves terms to the Company.
  - **Browser control:** `poppyUserStep` gives the Browser Control mark (`data-poppy-user-step`, `interaction` or `submission`) for each step that needs the person.
  - **UCP:** `poppyUcpExtension` gives the poppy.json `ucp` entry and the UCP profile to serve at the domain's `/.well-known/ucp`. The integration checker adds `poppy-ucp`, which can warn but never fails.
- **Spec examples can't drift.** A new test validates every complete record or envelope in the docs' JSON blocks, and fails on unmarked JSON that looks like PFP. PROTOCOL.md's envelope example in section 4 wasn't valid. It is now a refused estimate, whose messages the engine computes, and a lock waiting on a disclosure acknowledgment.
- **New dev dependencies:** `@noble/hashes` and `@noble/curves` (MIT), for checking signatures in the browser.

## 0.65.0 — US English

Published 2026-12-02. Minor; records name `schemaVersion` 0.65.0. Every record written for an earlier version stays valid, and callers using the old operation name keep working. Migration:
- call `fulfill_request` (`POST /applications/{applicationId}/conditions/{key}/fulfill`) with `fulfillment`;
- write `InfoRequest.fulfillments`.

- **Renamed for US spelling.** The protocol covers US financial products, so it now spells like one.
  - **Operation:** `fulfil_request` is `fulfill_request`. Its route ends in `/fulfill`, and its request member is `fulfillment`.
  - **The old operation name keeps working:** a provider answers `fulfil_request`, its old route and the old member as the new operation (`DEPRECATED_OPERATIONS`), and the signature is checked over the body as sent.
  - **Record field:** `InfoRequest.fulfilments` is `fulfillments`.
    - Records written before 0.65.0 keep the old name, and `fulfillmentsOf` reads either.
    - From 0.65.0 the old name is refused.
    - Fulfilling a condition moves an older record's entries to the new name.
  - **Code exports:** `Fulfillment` and `fulfill` replace `Fulfilment` and `fulfil`, which remain as deprecated aliases.
  - **Unchanged:** the `cancelled` status values stay, since US APIs use that spelling too.
- **Prose, messages and code use US spelling throughout:**
  - license, modeled, labeled, honor, judgment, favor, color, enrollment, behavior, recognize, catalog;
  - validation messages and three JSON Schema descriptions changed wording only;
  - the website's license page moves to `/license/`;
  - a new test flags British spellings, so they don't come back.
- **Trademarks:** NOTICE, the README and the license page say neither license covers the name Personal Finance Protocol, its logo, or the design of the website. Apache 2.0 section 6 and CC BY 4.0 section 2(b)(2) already leave trademarks out.
- **Integration check page:** it lists the A2A and Web Bot Auth checks, and Poppy's requirements.
- **Registry:** guideline notes republished with US spelling; no facts changed.

## 0.64.1 — Poppy 1.0 interop

Published 2026-12-02. Patch; no schema changes. Checked against Poppy 1.0's published JSON Schemas on 2026-12-02.

- **https only:** the mandate extension's `manifest` in `poppy.json` must be an https URL, as Poppy requires of every URL there.
- **Integration checker:**
  - **`poppy.json` itself:** fails a document without `organization.name`, or with none of `agent`, `apis` and `web`, as Poppy 1.0 requires.
  - **The mandate extension:** fails when it is listed without the Operations extension, version 3, which carries the claims to sign.
- **Conversations:** a signed mandate can ride in a Poppy conversation message's `extensions`, where Poppy's message schema puts third-party extension content. A provider also accepts it as an approval member. `messageWithMandate` and `mandateFromMessage` are new.

## 0.64.0 — feePct

Published 2026-12-02. Minor; records name `schemaVersion` 0.64.0. Every record written for an earlier version stays valid. Migration: a HELOC's `fixedRateConversion` states a percentage fee as `feePct`, not `feePercent`.

- **`feePct`:** `fixedRateConversion.feePercent`, added in 0.63.0, is renamed `feePct`, matching every other percentage field in the schema.
  - **Records written for 0.63.x** keep `feePercent`, and `conversionFee` reads it as `feePct`.
  - **Records written for 0.64.0 or later** are refused if they use it.
  - **At most one fee:** a conversion fee is still at most one of `feeCents` and `feePct`.

## 0.63.1 — Who sees personal data, and no application-layer encryption in 1.0

Published 2026-12-02. Patch; no schema changes.

- **Section 18 says plainly who can read personal data:**
  - the custodian where the person builds their application;
  - a managed host that holds a provider's keys;
  - a router that relays a delivery.
  It also says what protects the person: consent by provider and field, signed records of each release, lenders' audit trails, anonymous scenarios, and deletion on withdrawal and erasure.
- **No application-layer encryption in 1.0.** The plan in 0.63.0's spec for an encryption envelope before 1.0 is withdrawn. In the deployments the protocol expects, the parties in the middle hold keys, so encryption wouldn't change who can read the data. Implementations should offer TLS with a post-quantum hybrid key exchange.
- **Reserved names:** `encryptionKeys` and `encrypted` are kept for a later, optional and additive encryption layer, for data passing through an independent router.

## 0.63.0 — Phase 2, wave 2: homeowners, SBA, mortgage quotes, deposits, and agent standards

Published 2026-12-02. Minor; records name `schemaVersion` 0.63.0. Every record written for an earlier version stays valid. Migration:
- mirrors that read `publisherId` from `GET /erasures` read `publisherIdHash` instead, or ask with `?publisher=`;
- a HELOC's `fixedRateConversion` states `feeCents` or `feePercent` instead of `fee`;
- a 504 product states `sba504`;
- an insurance form fits its line.

- **Homeowners insurance goes deeper** (still an early preview).
  - **Deductibles by peril:** products and quotes can state deductibles for all other perils, wind and hail, named storms, hurricanes and earthquakes. Each is a flat amount, or a percentage of the dwelling limit (Coverage A) with an optional minimum.
  - **Screening against a maximum:** a scenario can give the most the shopper will pay for each peril (`maxDeductibles`). Screening converts a percentage deductible against the dwelling limit wanted, in whole cents (`deductibleCents`), and asks for that limit only when it needs it.
  - **Valuation:** products and quotes can say how the dwelling is valued: replacement cost, actual cash value, extended replacement cost (with the share above the limit it pays) or guaranteed replacement cost. They can also say how the roof is valued: replacement cost, actual cash value, or a schedule by roof age.
  - **Endorsements and exclusions:** each can be a code, a name and an optional limit in cents. Plain endorsement names still work.
  - **Mortgagees and documents:** a quote can name its mortgagees by lien position, with the lender, the ISAOA/ATIMA clause, its address and the loan number. It can also say whether the premium is billed to escrow. Documents gain `evidence_of_insurance` and `insurance_binder`.
  - **Carrier ratings:** products and quotes can carry the carrier's financial-strength ratings, checked against AM Best's scale (A++ to D) or Demotech's (A'' to L).
  - **Forms:** HO-2, HO-8, DP-1 and DP-2 are new. For records written for 0.63.0, a form must fit the product's line; HO-6 is for condos, for example.
  - **State question sets:** new homeowners sets for Florida (the hurricane deductible chosen, Fla. Stat. §627.701), Texas (whether the home is in a windstorm catastrophe area, and its certificate of compliance, Tex. Ins. Code ch. 2210) and California (whether the shopper accepts the earthquake coverage insurers must offer, Cal. Ins. Code §10081). Each awaits counsel review. A state set can mark a question it adds as `material`: state law makes the answer matter, though no statute says to ask it.
- **SBA** (still an early preview).
  - **504 structure:** a 504 product states its structure (`sba504`): the lender's first-lien share, the CDC debenture and the borrower's contribution, as percentages of the project that sum to 100. It can also state the higher contributions for a new business or a limited or single purpose building, the public-policy goals it finances, debenture dollars per job, and its debenture limits. From 0.63.0, a 504 product must state it.
  - **7(a) guaranty:** guaranty tiers by loan amount (`guarantyTiers`), and an upfront guaranty fee schedule for one fiscal year (`guarantyFees`), with the lender's annual service fee.
  - **Helpers:** `sbaUpfrontFee` prices only loans approved in the schedule's own fiscal year, so a schedule is never taken as current. `sbaGuaranty`, `sbaFiscalYear` and `sba504Contribution` are new.
  - **Products** can state:
    - their size standard tests (`sizeStandard`: the industry standard, or the alternative test on tangible net worth and net income);
    - the commercial property types they finance and the share of the building the business must occupy (`realEstate`);
    - the ownership share at which owners guarantee (`ownerGuarantyMinPct`).
  - **Scenarios** can carry eight new facts about the business, each in the field dictionary:
    - its employees;
    - whether it meets its industry size standard;
    - its tangible net worth and net income;
    - the share of the building it occupies;
    - whether it is new construction;
    - the commercial property type;
    - whether the property is special purpose.
  - **Screening** checks the size standard, the property type, owner occupancy (51% of an existing building, 60% of a new one), and a 504 borrower's own funds against the contribution required. The owner guaranty is shown, not decided.
  - **Registry:** new guidelines `pfp:sba-7a` and `pfp:sba-504`, from 13 CFR parts 120 and 121 and SBA's 2025 job creation notice (90 FR 47117), checked 2026-12-02.
    - SBA SOP 50 10 and the fiscal year 2027 guaranty fee notice couldn't be retrieved. So no SOP-only rule and no fee figure is published.
    - Reference rules cover the 7(a) maximum and guaranty, the 504 structure, and owner occupancy.
- **Mortgage quotes state their terms as data.**
  - **Loan amount:** a financing quote can carry `termMonths`, `baseLoanAmountCents` and `financedFee` (FHA's upfront MIP, the VA funding fee or USDA's guarantee fee), with its percent and how much is financed. `loanAmountCents` must be the base plus the financed part.
  - **ARM terms:** `arm` carries the index, margin, first reset and reset period, the initial, periodic and lifetime caps, and the qualifying rate.
  - **Mortgage insurance:** `mortgageInsurance` gives its program, who pays, the premium and when it ends.
    - Ending under the Homeowners Protection Act states the 80% and 78% LTVs and their months. On a fixed-rate loan, the months are checked against the amortization schedule (`hpaMonths`).
    - The other endings are a fixed number of years or the life of the loan.
  - **Ratios, brokers and liens:** a quote can state `housingDti` beside `dti`, `ltv` beside `cltv`, `brokerCompensation` (`borrower_paid` or `lender_paid`, on broker quotes only), and on a refinance the `subordinateLiens` it keeps.
  - **Rules from law:** `quoteRegulatoryIssues` runs opt-in, dated and sourced rules:
    - the HPA's 80% and 78% (12 USC 4901 and 4902);
    - FHA's annual MIP for 11 years or the loan term (Mortgagee Letter 2013-04);
    - Regulation Z's bar on a lender-paid broker also taking the borrower's money (12 CFR 1026.36(d)(2)(i)).
    The FHA and Regulation Z rules await counsel review.
- **Deposits.**
  - **Interest rate beside the APY:** deposit tiers and quotes state the interest rate beside the APY, as Regulation DD requires. A stated APY must be within 0.05 of the APY its rate gives (12 CFR 1030.3(f)(2)).
  - **Blended tiers:** `rate.tierMethod` is `whole_balance` (the default) or `blended`, where each rate applies only to the part of the balance in its band. The engine's APY and earnings, and `blendedApyRange`, reproduce the example figures in 12 CFR 1030 Appendix A, Part I.D.
  - **Compounding:** quarterly, semiannual and annual compounding are new.
- **A HELOC's conversion fee has a unit.** `fixedRateConversion.feeCents` or `feePercent` (at most one) replaces `fee`, whose unit was never settled. Records written before 0.63.0 keep `fee`, and `conversionFee` reads 0 as no fee; a record written for 0.63.0 that uses it is refused.
- **Web Bot Auth.**
  - **Ed25519:** request signatures can use Ed25519 as well as P-256 (RFC 9421 §3.3.6). Mandates, attestations, records and letters stay ES256 or ML-DSA, and an Ed25519 key is never treated as ES256.
  - **Stricter checks:** a signature's `alg` must match its key, and a signature is refused after its `expires`.
  - **Signing and checking:** `signWebBotAuth` signs as draft-ietf-webbotauth-httpsig-protocol-01 describes, with `tag="web-bot-auth"`, a thumbprint `keyid` and a covered `Signature-Agent` header. `webBotAuthIssues` checks one the way a website's edge would.
  - **Key directory:** `httpMessageSignaturesDirectory` builds the key directory for `/.well-known/http-message-signatures-directory`. The project signs no outgoing requests, so it publishes none.
  - **Tested:** RFC 9421's own Ed25519 example is a test.
- **A2A.**
  - `a2aAgentCard` builds an A2A 1.0 Agent Card from a manifest. Product discovery, quote requests, prequalification, underwriting conditions, closing and published records become skills, and `a2aAgentCardIssues` checks a card. Manifests gain an optional `a2a` field.
  - The registry serves its own card at `/.well-known/agent-card.json`, with one open, read-only skill.
- **WebMCP.** A new entry with no dependencies, `personal-finance-protocol/webmcp`. It offers discover_products, search_products, estimate, verify_letter and find_providers to an agent in the page through `document.modelContext`, described exactly as the MCP connector describes them. Entering an SSN, authorizing credit and signing are never tools.
- **Integration checker.** It validates a manifest's A2A card. When a domain publishes a Web Bot Auth key directory, the checker reports on it for information only: it can warn, never fail.
- **Experimental:** `Metric`, `ChangeEvent` and `PublicationEvent` are now experimental. Their JSON Schemas move to `json-schema/extensions/`.
- **UCP:** `ucpProfile` takes an `openRpc` option for a publisher's own OpenRPC document.
- **Erasures:** `GET /erasures` lists each publisher as `publisherIdHash`, since a vouched publisher id can carry a person's name, and `?publisher=` asks about one.
- **MISMO:** `Application.export.format` adds `mismo_3_6`. The format names MISMO versions only. Converters belong in implementers' own code, since MISMO's license doesn't allow its derivative works in an Apache-2.0 repository.

## 0.62.0 — Phase 2, wave 1: packaging, documentation, connector and scope

Published 2026-12-02. Minor; records name `schemaVersion` 0.62.0. Every record written for an earlier version stays valid. Migration:
- import `ReferenceRouter` and `ReferenceProvider` from `personal-finance-protocol/reference`;
- schema `$id`s are `/schema/v0.62/<name>.schema.json` (the full-version addresses still resolve);
- a provider profile written for 0.62.0 names its minimum score's model when it isn't a consumer score.

- **Packaging.**
  - **The reference router and provider** have their own entry, `personal-finance-protocol/reference`. The main entry no longer carries them.
  - **No leaks between calls:** `ReferenceProvider.handle()` restores the caller's details after every call, even one that throws, so one call's caller can't leak into the next.
  - **Removed:** the unused `Watch` and `FIELD_SENSITIVITY` exports.
- **Schema addresses by minor version.** `$id`s carry only the minor, since a patch release never changes a schema. The website keeps serving every full-version address it served, and the newest release of each minor at the minor's address. Versions now run through 1.x.
- **Releases stop rewriting fixtures.** A patch changes the version, the changelog and nothing else. Fixtures and records keep the version they were written for. CLAUDE.md has the steps.
- **Fixed, from the last release:** v0.61.1's version replace had changed places where "0.61.0" was the version a rule starts at. The spec briefly said digests must be prefixed from "0.61.1". Those are restored.
- **Every schema field is described.** The 40 extension and protocol schemas had none. A test now requires a description on every top-level field of every published schema.
- **The spec matches the code.**
  - **Capabilities:** section 1's table lists all 19, where it listed 10.
  - **Mandates:** section 6's table lists all 12 types, where it listed 6.
  - **Registry routes:** section 11a lists every route.
  - **Errors:** section 4 lists every error code with its status.
  - **Kept in step:** tests check the capability and mandate tables against the code.
- **Conformance.**
  - Every record type has a valid fixture.
  - FIELDS.md is checked against the field dictionary.
  - 307 invalid fixtures name the issue they expect, and the runner checks it.
- **Two new protocol error codes.** `protocol.not_implemented` (501) is for a known operation a server doesn't serve. `protocol.rate_limited` (429) is for too many requests. A provider with no keys to check signatures now answers 500 `protocol.internal`, not 401, so a correct caller isn't told its signature is wrong.
- **MCP connector.**
  - **Revisions:** it speaks MCP 2025-11-25 and 2026-07-28 as well as the earlier ones. 2026-07-28 clients name the version on each request and can call `server/discover`.
  - **Checks:** it refuses an unsupported `MCP-Protocol-Version`, refuses batches on 2025-06-18 or later, and answers an empty batch with -32600.
  - **Results:** it sends `structuredContent` and output schemas only where the revision supports them, and checks tool arguments first.
  - **get_lender:** a lender that doesn't exist is an error.
  - **Browsers:** origins that are well-formed are accepted, since the connector is public and read-only. CORS allows the new `Mcp-Method` and `Mcp-Name` headers.
- **UCP.**
  - Identity linking follows the binding the profile lists.
  - The OpenAPI description wraps responses in the envelope and documents error responses.
  - The OpenRPC description lists exactly the tools `/mcp` serves.
- **Registry.**
  - **Vouches:** an older vouch can't replace a newer one.
  - **Reads:** records are read six at a time, from index metadata where it suffices, within a stated budget. A search that reaches the budget says `incomplete: true`, and the snapshot comes in parts.
  - **Erasure at the person's request:** erases their licenses too, and closes their NMLS id or NPN to that publisher. `GET /erasures` lists ids as hashes, and `?id=` checks one.
  - **Lender search:** honors a minimum score's model.
- **Scope: United States.** The README and the spec say 1.0 covers US financial products. Hostnames accept internationalized domain names, as `xn--` labels.
- **Keys.** Mandates, host attestations and request signatures refuse a key that isn't EC P-256, rather than using it as ES256.
- **FICO SBSS scores** can be carried on a de-identified application and set as a provider profile's minimum, and a score meets a minimum only on the same scale.
- **Vouches** refuse members added inside a cosignature entry.
- **Identity checks** (experimental).
  - Ids are record ids.
  - A check can state NIST SP 800-63-4 identity and authenticator assurance levels (IAL, AAL), and reference a credential the person presented: an mDL or an SD-JWT, over OpenID4VP.
  - The reference provider tracks verification per person, not per household.

## 0.61.1 — retried uploads, and two spec fixes

Published 2026-12-02. Patch; records name `schemaVersion` 0.61.1. No schema changes.

- **Deploys retry a failed upload.** `putObject` in `scripts/s3.ts` retries a 5xx or a network error up to four more times, 1, 2, 4 and 8 seconds apart, each try signed afresh. A 4xx isn't retried. R2 had returned brief 503s mid-deploy.
- **The spec lists every record that can carry `cosignatures`.** Exam packages, signing evidence, person-key bindings, vouches and attributions are added to published records, letters, wire instructions and the registry index.
- **The connector's tools are listed once.** A duplicate `discover_products` entry is gone, and `find_providers` is named, with `find_lenders` as the same tool.

## 0.61.0 — closing Phase 1: digests, keys, search and confidentiality

Published 2026-12-01. Minor; records name `schemaVersion` 0.61.0. Every record written for an earlier version stays valid. Migration: write every digest as `<alg>:<hex>`, for example `sha256:…`, in records written for 0.61.0.

- **Digests name their algorithm.**
  - **The format:** a digest is `<alg>:<lowercase hex>`, with `sha256`, `sha384`, `sha512`, `sha3-256` or `sha3-512`, each of its own length. An unknown algorithm is refused at every version.
  - **Which records must use it:** records written for 0.61.0 must prefix every digest. Earlier ones may keep bare hex, read as sha256.
  - **Comparing old and new:** comparisons treat bare and prefixed sha256 as the same, so links between old and new records hold.
  - **Field names stay:** `sha256` and `preSigningSha256`, for example, are now documented as historical.
  - **The audit trail** has no schema version and keeps either form.
  - **The code:** `canonicalHash` takes an algorithm, and `src/core/digest.ts` holds the helpers.
- **Signing keys are identified by what they are.** A key object counts as ES256 only when it's an elliptic-curve P-256 key. Ed25519, P-384, RSA and other keys are refused, never signed or checked as ES256.
- **Post-quantum public keys are checked strictly:** canonical base64url, at the exact size for ML-DSA-44, 65 or 87.
- **Long-lived records can carry backup signatures.** Signing evidence, key bindings, vouches and attributions take optional `cosignatures`, such as an ML-DSA signature beside the ES256 one. They're checked like published records': the algorithms a signer requires, the token type, key validity, and the same claims.
- **Product search covers insurance.** `discover_products`, the registry's product search and the public connector's tool now include insurance products, screened with their question sets. With no kinds named, an insurance or annuity scenario searches insurance. Investment products aren't searched, since they have no screening engine.
- **FICO SBSS scores.** A new `fico_sbss` credit model has its own 0–300 scale: in household scores, scenarios, credit reports and product minimums. The range is from secondary sources; FICO's own pages couldn't be read on 2026-12-01.
- **Confidentiality, stated plainly** (section 18).
  - **In transit, not encrypted:** in this draft, data is protected in transit by TLS and by consent, not by application-layer encryption.
  - **At rest, with each holder:** the protocol stores nothing itself; each party holds what it receives in its own systems and protects it at rest.
  - **Planned:** an encryption envelope with post-quantum key agreement, before 1.0.
- **Early previews named.** The README marks SBA and homeowners insurance as early previews, with what's missing. Mortgage and deposits are the mature core.

## 0.60.1 — an omitted version, everywhere

Published 2026-12-01. Patch; records name `schemaVersion` 0.60.1. No schema changes. From the outside audit's retest of 0.60.0.

- **The rule checker treats an omitted `schemaVersion` as the earliest rules too.** The product schemas passed an omitted version to `ruleIssues` as "none", which it read as the newest rules, so a product with no version was still held to the field values 0.59.0 added. They now pass it as the earliest, as `writtenFor` does. A direct call to `ruleIssues` with no version still gets the newest rules.
- **An insurance screen's returned caps include those set for one subject.** They're the tightest of each: a maximum lowered, a minimum raised. The decision already enforced them.

## 0.60.0 — the owner's decisions, and the retest's follow-ups

Published 2026-12-01. Minor; records name `schemaVersion` 0.60.0. Every record written for an earlier version stays valid. Migration: set `schemaVersion` on every record you write. A bonus requirement or fee waiver written for 0.60.0 names no effect.

- **An omitted `schemaVersion` is never filled in.** It used to be stamped with the reader's version, which held an old record to rules written after it and changed what a signed record said. A record that leaves it out is now judged by the earliest rules. Writers should always set it.
- **Bonus requirements and fee waivers are conditions.** A requirement is met, and a waiver applies, when its condition holds. Write each positively. From 0.60.0 they name no effect, since an effect such as "ineligible" would read as the opposite.
- **SBA lines of credit.** SBA Express and the new `caplines` program can use revolving terms. Other SBA programs remain installment loans.
- **The credit merge is read from the pull.** Credit scores can say `bi_merge` as well as `tri_merge`. On a product that names a merge type, a borrower's scores from a report that meets it are the ones used, such as a tri-merge report's median. Before such a report, the shopper's own figure still screens the product.
- **"No credit score" is a fact, not a gap.** A household person can be marked `noCreditScore`, and a scenario can say `creditScore: { none: true }`.
  - A product that needs a score refuses it (`eligibility.no_score_not_accepted`).
  - One that allows it notes its conditions (`eligibility.no_score_conditions`). The loan's score then comes from the borrowers who have one.
  - A person with no scores listed and no mark is unknown, as before.
- **A fee can state its TRID tolerance** (`tridTolerance`: zero, ten_percent or unlimited), as the creditor knows it. The Loan Estimate section is only the fallback.
- **ARM `carryover` is deprecated and ignored.** Each reset recomputes index plus margin before the caps, so a held-back increase already returns at the next reset. It stays in the schema so records that set it remain valid; removing it waits for 1.0.
- **From the retest:**
  - Financing screening uses the same currency rule as deposits and insurance, so an omitted currency is USD.
  - Guideline comparison uses `depositLtv` for deposit collateral.
  - Caps a rule sets for one insured subject are enforced.
  - Seller- and lender-paid fees don't count toward the borrower's total loan costs.
  - An insurance limit set by replacement cost or the loan amount is a floor, and one set as a share of the dwelling limit is a ceiling.
  - Deposit terms the screener doesn't check use the new advisory code `eligibility.not_checked`.
- **Concessions unchanged, on the agency's text.** Excess concessions still come off the sales price, and LTV uses the lower of the reduced price or the appraisal. Fannie Mae Selling Guide B3-4.1-02 (section dated 2025-05-07, checked 2026-12-01): sales concessions "must be deducted from the property's sales price and the lower of the reduced sales price or appraised value must be used to calculate LTV/CLTV ratios".

## 0.59.0 — Phase 1: the engine's arithmetic and rules

Published 2026-12-01. Minor; records name `schemaVersion` 0.59.0. Every record written for an earlier version stays valid: each new check on a stable record applies only to records written for 0.59.0 or later (`SINCE_0_59`). Migration: none for records. Code calling the changed functions should read the notes below. From the outside audit's Phase 1 list.

- **Financing screening.**
  - **Collateral:** a product's collateral list is read as "any of these", not "all of these", so a product taking business assets or real estate screens a working-capital loan against business assets. Business assets and deposit collateral have checks, through four new dictionary fields: `businessAssetTypes`, `pledgedAccountType`, `pledgedBalanceCents`, `depositLtv`.
  - **Amount bounds:** each one that resolves is checked even when the other can't be.
  - **Ratios:** LTV, CLTV and similar are rounded up to the thousandth with exact division, so 80.0004% no longer passes an 80% cap.
  - **Concessions:** the credit score is worked out before concessions, so concession limits by score follow the credit policy.
  - **Unstated rounding:** when it could carry an averaged score over the minimum, the result is `needs_info`, not `ineligible`.
  - **LTV adjustments:** `adjust` rules use the LTV cap of the collateral that applies.
  - **Late payments:** windows other than 12 or 24 months are counted from the credit history, not from an undeclared field.
  - **Newly screened:** `hcltv` and the income-documentation options' months, account types, ownership share, DSCR and asset-depletion minimum.
  - **Currency:** a product in another currency is refused with the new code `eligibility.currency_mismatch`.
- **Credit scores.**
  - **Pricing:** a loan score now carries its pricing score, by the product's pricing method, beside the eligibility score.
  - **No score:** a product that allows a borrower with no score says so when none is on file.
- **Deposit bonuses.** The result lists terms the engine doesn't check (`newCustomersOnly`, `mustRemainOpenDays`), so a caller can show them.
- **Geography.**
  - **Can't-decide entries:** a rule list that mixes states with designations or CBSAs the screener can't decide no longer blocks a scenario that might match. It asks, and a caller answers with `cbsa` or `designation:<set>` inputs.
  - **Exclusions:** entries it can't decide are asked about, not assumed not to match.
- **Deposits.**
  - **Caps:** rule caps are enforced.
  - **Who can open:** the audience and opening qualifiers are screened where the scenario carries the facts.
  - **Fee waivers:** reported as met, not met or unknown.
  - **Currency:** checked.
- **Insurance.**
  - **People:** people are matched by the line's roles, drivers for auto and boat and the insured otherwise.
  - **Mixed rules:** a rule about the home and a person runs per person with the home's answers.
  - **Caps:** policy caps are enforced.
  - **Limits by reference:** replacement cost or loan amount are resolved, and percentage limits check their minimum.
  - **Missing vertical:** asked for.
  - **One evaluator:** questions and rules share one condition evaluator.
  - **Currency:** checked.
- **Guideline comparison.** The mortgage-only dimensions apply only to mortgage guidelines. Cash-out limits are compared where rules set them.
- **Transactions.**
  - **Lowest balance:** requires coverage of its window, and combines accounts day by day instead of mixing their running balances.
  - **Card rewards:** don't count portal-only or chosen-category earn rules toward general spend.
- **Quote variance.**
  - **Which fees count:** only borrower-paid fees. Percentage fees are priced when the loan amount is given, and recurring fees are reported apart.
  - **Tolerance:** fees are grouped by TRID tolerance, zero, 10% or none, inferred from the Loan Estimate section (12 CFR 1026.19(e)(3), checked 2026-12-01).
- **Options.**
  - **Bad terms:** a term of zero months or less is refused instead of producing Infinity.
  - **Break-even:** counts origination differences.
  - **Base option:** the one closest to par.
- **Mappings.**
  - **FDX:** infers counterparties so recurring debt is found, uses the account currency's minor units, and skips zero-amount or undated entries.
  - **Plaid:** maps transfer-out withdrawals to withdrawals and unemployment income to government, uses minor units, and skips zero amounts.
  - **schema.org:**
    - Excluded areas are no longer advertised.
    - ZIPs, tracts and designations map correctly.
    - Amounts use the product's currency.
    - Reverse mortgages and equity-share products carry amounts.
    - Deposits list every APY tier with its balance and fees.
    - Instruments carry their identifiers and currency.
- **Schemas, for records written for 0.59.0.**
  - **Rule values:** a rule on `propertyType`, `propertyStatus`, `condoReasons` or `condoLitigationType` must use a known value.
  - **Strict ordering:** a lock's, a consent's and a bond's start and end must be strictly ordered.
  - **Servicer:** a quote's `servicerId` is a record id.
  - **Fee total:** a quote's section A to C fees can't exceed its total loan costs.
  - **Inclusive dates:** a document's or product's dates may be equal, and the messages now say so.
- **Reference provider.**
  - **Signing off:** with request signing off, an unsigned call needs only `agent-id`, `request-id` and `protocol-version`.
  - **Routing:** an application submitted through the provider is shared with the router it serves, so routed underwriting, closing and e-signing see it.

## 0.58.3 — a main entry that runs in a Worker

Published 2026-12-01. Patch; records name `schemaVersion` 0.58.3. No schema changes.

- **Importing the package reads nothing from disk.** The attribute registry read `registry/attributes.json` with `node:fs` and `__dirname` when its module loaded, and the main entry imports it, so a Worker importing the package threw at startup whatever it used. The registry is now compiled in, `src/extensions/attributes.data.ts`, generated from the JSON by `scripts/build-attributes.ts` as part of `bun run build`.
- **A test bundles the main entry as a Worker would** and fails if it uses the file system, and another checks the compiled registry matches the JSON (`test/package.test.ts`).

## 0.58.2 — types from the source

Published 2026-12-01. Patch; records name `schemaVersion` 0.58.2. No schema changes.

- **TypeScript finds the types in a tag install.** `types` came first and pointed at `dist/`, which a GitHub-tag install doesn't have, and tsc stops at the first condition it recognizes. The `source`, `bun` and `workerd` conditions now come first, so a consumer that sets `customConditions: ["source"]` in its tsconfig typechecks against `src/` directly. `types` and `default` still serve a published build.

## 0.58.1 — installable from a release tag

Published 2026-12-01. Patch; records name `schemaVersion` 0.58.1. No schema changes.

- **The package installs from a GitHub release tag.** `dist/` isn't committed, so 0.58.0's exports, which pointed only at `dist/`, couldn't be resolved from `github:SafeRate/personal-finance-protocol#vX.Y.Z`. The main entry and `registry-data` now offer the TypeScript source first, under the `bun`, `workerd` and `source` conditions, which Bun and Workers bundlers compile, and `dist/` as the default for a published build. `src/` is in the package's files.

## 0.58.0 — a lighter package, and correct arithmetic

Published 2026-12-01. Minor; records name `schemaVersion` 0.58.0. Every 0.57 record stays valid. Migration: import `REGISTRY_LIMITS`, `QUESTION_SETS` and `GUIDELINES` from `personal-finance-protocol/registry-data` instead of the package's main entry.

- **The main entry no longer loads the registry.** It re-exported the module that reads and checks about 15 MB of limit tables from disk, so every import paid for it. That module is now its own entry, `personal-finance-protocol/registry-data`. The package declares its entries (`exports`): the main entry, `registry-data`, and the `json-schema/`, `conformance/` and `registry/` files.
- **Deposit bonuses are judged on the window's transactions.** `bonusProgress` replaced the household's transactions with none, so a requirement drawn from transactions other than direct deposits could never be judged. It now keeps the transactions from the day the account opened to the deadline, into the account when given. A field whose lookback is longer than the window still needs data, rather than counting history from before the account opened.
- **Two loan score methods work.** `primary_wage_earner` and `highest_income` asked for data even when every borrower's income was on file. They now take the score of the borrower with the most monthly income, and the lower score on a tie.
- **ARM resets follow the note's order, and round exactly.** `rateAtReset` ignored `applyOrder`; it now applies rounding, the per-adjustment cap and the lifetime limits in the order the note gives. It also snaps the quotient before rounding, so an exact multiple such as 8.03 isn't rounded up to 8.04 by floating-point error.

## 0.57.4 — launch housekeeping

Published 2026-12-01. Patch; records name `schemaVersion` 0.57.4. No schema changes. From the outside audit's status review.

- **The project's manifest points where it should.** Its REST binding was `/v1/registry`, so `find_providers` at `GET /registry/providers` resolved to a path that doesn't exist; it's now `/v1`. The public MCP connector adds `find_providers`, named as the operation is; `find_lenders` stays as the same tool.
- **The UCP profile offers only keys that can sign now.** A retired, expired or compromised key isn't listed. ML-DSA keys stay in the PFP manifest only, since UCP's keys are ES256 JWKs named by thumbprint.
- **The registry's admin actions share one constant-time check.** Erasing is resumable: called again after a partial failure, it finishes deleting what's left instead of answering 404, and it drops the snapshot from the edge cache.
- **Housekeeping:**
  - Example NMLS ids and names in the spec and fixtures are obviously fictional.
  - The attribute fixtures have valid examples.
  - The watches capability no longer says its operations are to come.
  - The README doesn't state a suite count.
  - The November Poppy sketch in `docs/` is marked superseded.
  - The npm package lists NOTICE, GOVERNANCE.md and SECURITY.md, and names its repository and issue tracker.

## 0.57.3 — UUIDs in the audit trail

Published 2026-12-01. Patch; records name `schemaVersion` 0.57.3. No schema changes. From the outside audit's third retest, which found the integration checker's items closed.

- **A UUID is a valid audit ref.** Some UUIDs, such as `550e8400-e29b-41d4-a716-446655440000`, have a run of digits and hyphens that the check for phone numbers matched, so withdrawing a consent with such an id still threw. UUIDs are now accepted by their own pattern; other strings that look like an SSN, an email or a phone number still aren't.

## 0.57.2 — the checker says only what it checked

Published 2026-12-01. Patch; records name `schemaVersion` 0.57.2. No schema changes. From the outside audit's second retest, which found every verification bypass closed.

- **The audit trail accepts opaque ids.** A mandate id can be any string, such as a UUID or `m-doc-1`, and withdrawing one logged it as an audit ref that only allowed namespaced ids, so revocation threw. An opaque id is now a valid ref; one that looks like an SSN, an email or a phone number still isn't.
- **The integration checker:**
  - **Broken responses:** a body that stalls or breaks after its headers is a failed check, not an exception and a 500 from the API.
  - **Keys:** fail when every key is expired, retired or compromised, and warn when some are.
  - **Profile and records:** checked as a registry checks them before storing a record: schema, namespace, owner, date and signature. A profile must be a provider profile, and the publisher's own.
  - **UCP:** passes only when the PFP service is declared by name.
  - **MCP:** fails on a JSON-RPC error, and reads streamable HTTP replies sent as `text/event-stream`.
  - **Poppy:** the mandate entry must point to a manifest on the domain, and list only formats the PFP manifest takes.

## 0.57.1 — the retest's remaining gaps

Published 2026-12-01. Patch; records name `schemaVersion` 0.57.1. No schema changes. From the outside audit's retest of 0.57.0.

- **Native signatures in signing evidence** are checked without side effects before anything is logged, must be from the request's household when it's a shared application's, must not be withdrawn, and must cover all the signer's required fields.
- **The protocol's own step-up rule is enforced by the router.** An SSN, raw transactions or a hard pull under a host's attestation needs a step-up that's fresh when the router first receives the consent, even when the lender sets no minimum.
- **Fields added after signing are refused on key bindings and vouches too**, and on attributions when the router has them as received. The router and the routed operation register a key binding as received.
- **Key validity is always judged.** `verifyAttribution` and `verifyKeyBinding` default to the current time instead of skipping the check. `verifyRequest` takes agent key windows and looks keys up among its own ids only. Exam packages no longer compare times as text, which refused a key valid for a fraction of a second more. Binding times are compared as times.
- **A withdrawn consent ends what was shared under it.** Withdrawing through the reference provider now runs the router's own revocation, so existing document and application grants end, not only new uses.
- **Document updates:** a new version whose subject is someone new, with no `people` listed, isn't shared under the old grant either.
- **Poppy:** `checkPoppyMandate` refuses a mandate that isn't in force, even inside an operation that is.
- **The integration checker:**
  - **What it contacts:** only https on the default port, with no credentials in the URL, for every endpoint including the profile. Hosted record lists follow the same rule in the registry.
  - **Responses:** read as a stream and capped at 2 MB in bytes, not characters. No body is sent on GET.
  - **The signing check:** a 400 passes only when the protocol error says a header or signature is missing.
  - **The API:** normalizes and validates the domain before the cache and the limits, refuses a value that isn't a domain, and charges a domain's budget only for a full check, once a valid manifest is found. It doesn't cache a report spoiled by a network failure.

## 0.57.0 — checks that hold in practice

Published 2026-12-01. Minor; records name `schemaVersion` 0.57.0. Every 0.56 record stays valid. Migration: agents sign `@query`, and `@authority` when they know the host (`signRequest` does both); callers of `verifyExamPackage` pass the time they received the package. From an outside audit of how the checks are wired.

- **Fields added after signing are refused everywhere.** The router and the routed operations verified wire instructions, prequalification letters and signing evidence after parsing, which drops unknown fields, so an added "for further credit to" passed as verified. They now verify the record as received.
- **Exam packages are judged when they're received.** `verifyExamPackage` took the package's own `generatedAt`, so a retired or leaked key could backdate one. It now takes the verifier's time, and refuses a package dated after it was received.
- **Document signatures meet the lender's minimum assurance.** `signDocument` didn't pass the lender to the check. Native signatures inside signing evidence must now be the person's own key, in force, with the person present, over only their own fields.
- **A host's step-up must be fresh.** An attestation must date from when the consent was issued, and a required step-up must be recent by the router's clock when the router first receives the consent. An old attested moment can't be paired with a new consent.
- **Person keys:** a superseded binding stays superseded, so revoking a replacement no longer revives the old key. Only the enroller that made a binding can supersede it. A key id names one key: one already in use is refused, and an id that two sources claim names neither.
- **Signatures name their kind.** Every verifier checks the token's `typ`, so one kind of signed record can't pass as another under the same key. Signing evidence and attributions are judged against key validity windows.
- **Request signatures cover the query and the host.** `@query` is always covered and `@authority` whenever the receiver knows its host, so a signed GET's query can't be changed and a request can't be replayed elsewhere. An `alg` other than `ecdsa-p256-sha256` is refused.
- **Withdrawn consents stay withdrawn.** Credit authorizations, lock changes and document signatures check for withdrawal. The reference provider tells the router it serves when a consent is withdrawn.
- **Document updates stay in scope.** A new version is shared under the old grant only if it's the same kind of document about no one new. One that adds a coborrower or changes kind needs consent of its own.

## 0.56.3 — licenses, stated plainly

Published 2026-12-01. Patch; records name `schemaVersion` 0.56.3. No schema changes.

- **LICENSE is the unmodified Apache License 2.0.** The previous copy had been reflowed, and section 4 had lost its subclause labels, (a) to (d).
- **NOTICE says which license covers what.** Apache-2.0 covers the code, the JSON Schemas and the conformance fixtures, so implementations can embed them. CC BY 4.0 covers the spec, the other documentation, the website's text and the registry's reference data. The copyright line moved from LICENSE to NOTICE. The README and the website's license page say the same.
- Comments and changelog entries no longer name internal sessions or a private design file.

## 0.56.2 — check limits by registrable domain

Published 2026-12-01. Patch; records name `schemaVersion` 0.56.2. No schema changes. From an operations review of the previous release.

- **The checker's per-domain limit uses the registrable domain**, from the Public Suffix List with private suffixes included. Taking the last two labels grouped every `.co.uk` or `github.io` site into one budget, which anyone could use up to block checks for all of them. New dependency: `tldts` 7.0.19, MIT license.

## 0.56.1 — the checker stays on the domain it checks

Published 2026-12-01. Patch; records name `schemaVersion` 0.56.1. No schema changes. From an operations review of the previous release.

- **The integration checker contacts only the checked domain and its subdomains.** A manifest could name REST, MCP or UCP endpoints on someone else's server, and the checker would have sent requests there, including its one unsigned POST. Now an endpoint off the domain isn't contacted, and its check warns, saying why.
- **Checks are limited per base domain too.** On the project's API, `a.example.com`, `b.example.com` and so on share one budget of 10 checks a minute, whoever asks, besides the per-address limit.

## 0.56.0 — hosted addresses for vouched providers

Published 2026-12-01. Minor; records name `schemaVersion` 0.56.0. Adds an optional field; every 0.55 record stays valid. Migration: none.

- **A vouched provider can have its own address under its host's domain**, such as `acme.hosted.host.example`. The host's signed vouch names it as `manifestHost`. The provider's manifest, `poppy.json` and endpoints are served there, so agents and the integration checker reach it like any other provider.
- **The registry checks the address when it registers the vouch.** It must be a subdomain of the host's verified domain, and the manifest there must name the provider and name the host as its managed host. The registration shows the address.
- **Trust doesn't change.** The provider stays `host_vouched`, in the host's namespace. The address shows where it's served, not that it proved a domain of its own.
- The integration checker can't check the project's own domain from the project's API, since a Worker can't fetch its own zone; `bun run check` can.

## 0.55.1 — the integration checker

Published 2026-12-01. Patch; records name `schemaVersion` 0.55.1. No schema changes.

- **An integration checker.** Given a provider's domain, it reports check by check whether agents, routers and registries can work with it: the manifest, signing keys, the hosted profile and records with their signatures, that an unsigned credentialed call is refused, MCP (`initialize` and `tools/list`), UCP, and Poppy with the mandate extension. Each check passes, fails, warns or is skipped, with the reason. It only reads, apart from that one unsigned request, and follows no redirects.
- **Three ways to run it:** `bun run check <domain>` from the repository; `GET /v1/check?domain=` on the project's API, limited to 10 a minute per address (`CHECK_LIMITER`) with each domain's result cached for a minute; and a check page on the website, `/check/`.

## 0.55.0 — mandates over Poppy

Published 2026-12-01. Minor; records name `schemaVersion` 0.55.0. Adds a schema; every 0.54 record stays valid. Migration: none.

- **A Poppy extension for mandates:** `personalfinanceprotocol.org/mandate`, version 1. Poppy 1.0 approvals aren't signed, so a provider that needs the person's own signature over Poppy offers the mandate claims in its Poppy operation's `terms`, and the agent returns the signed mandate with the approval: as a member of the approval over MCP and in conversations, or in the `PFP-Mandate` header on API calls. The provider checks that the approval answers its operation and revision, came from the person and not the agent, arrived before the operation expired, and that the mandate signs exactly the claims offered. Poppy is maintained by others; the extension uses only Poppy's extension points, as of Poppy 1.0 (published 2026-11-14), checked 2026-12-01.
- **Its content has a schema**, `poppy-mandate`, as Poppy requires of extensions. The code is `src/protocol/poppy.ts`.
- **`Agent-Id` for a Poppy agent is its `client_id`**, the https URL of its client metadata. The spec said "Poppy agent id", which in Poppy 1.0 is optional and differs per company.

## 0.54.0 — signatures that travel

Published 2026-12-01. Minor; records name `schemaVersion` 0.54.0. Every 0.53 record stays valid. Migration: new signatures use the new format names; nothing else changes.

- **Canonical JSON sorts every key the same way.** Hashes and challenges are over canonical JSON, and keys are now sorted by UTF-16 code units, as RFC 8785 sorts them. Before, a JavaScript object put integer-like keys, such as county FIPS codes, first in numeric order, so another language's canonical JSON could hash different bytes and a signature would fail to verify across languages. The string is now built directly. A hash changes only for an object with integer-like keys.
- **Signature formats don't name an algorithm:** `jws`, `webauthn` and `host-attested`, in place of `jws-es256`, `webauthn-es256` and `host-attested-es256`. The algorithm is in the signature itself, so adding one needs no new name. In signed mandates and attributions, which are stable, the old names stay valid and mean ES256 only, as before. Elsewhere they're replaced.
- A signature whose header names a different algorithm from the key it cites is refused, whatever its format says.

## 0.53.3 — where to ask for removal

Published 2026-12-01. Patch; records name `schemaVersion` 0.53.3. No schema changes.

- **GOVERNANCE.md says where to ask for a person's profile to be removed:** maintainers@personalfinanceprotocol.org. A person can ask about their own profile, and an employer about its people. Who's asking is checked before anything is erased.

## 0.53.2 — erasure, tightened

Published 2026-12-01. Patch; records name `schemaVersion` 0.53.2. No schema changes. From an operations review of the previous release.

- **An erasure the person asked for keeps the id closed.** The employer can't sign the profile again with a new date; rejoining takes a new id. After an erasure the employer asked for, or the law required, a later record is still accepted as new.
- **No copy left in the pull cache.** Erasing a profile drops the registry's stored copy of that publisher's last pulled list. A list fetched later is stored with every record an erasure still refuses blanked out, so the old copy isn't kept even when the lender's site still serves it.

## 0.53.1 — a person's record can be erased

Published 2026-12-01. Patch; records name `schemaVersion` 0.53.1. No schema changes.

- **A person profile is erased on request.** History stays append-only for everything else. A record about one person is the exception: when the person or their employer asks, or the law requires it, the registry erases every revision and keeps only a note of the id, kind, publisher, when and why.
- **Reading an erased record answers 410 Gone**, with the note and no content. It's gone from listings, the people lookup and the snapshot.
- **A kept copy can't come back.** A record published at or before the erasure is refused; one published after it, for example when the person rejoins, is accepted as new.
- **Mirrors are told.** `GET /v1/registry/erasures` lists every erasure, without content, so mirrors can erase their copies. A registry can't make them.
- On the project's registry, `POST /v1/registry/records/{id}/erase` takes the admin credential and a listed approver, like approvals, and a reason: `person_request`, `publisher_request` or `legal`. Who approved isn't published. The reference registry has `erase()` and `erasuresList()`.

## 0.53.0 — loan officers and agents

Published 2026-12-01. Minor; records name `schemaVersion` 0.53.0. Adds a record type, so every 0.52 record stays valid. Migration: none.

- **Person profiles** (`person-profile`, experimental): the public page for a loan officer or agent, published and signed by the employer. It gives a name, title, role, languages, and an optional photo, bio, page, apply link and business contact, with https links only.
- **Two addresses.** The profile's id is in the employer's namespace, as licenses and `preferredOriginators` already use. Its `identifiers` give a public one that follows the person between employers: `nmls:<digits>` or `npn:<digits>`. The scheme is always part of it, since NMLS ids and NPNs are separate numbering systems and the same digits can be two people.
- **More than one employer.** A person can appear on profiles from several employers at once; a lookup returns each, with the employer that signed it. The states a person may serve come from their license records, never from the profile.
- **Found by identifier.** The project's registry hosts person profiles and answers `GET /v1/registry/people?identifier=nmls:<digits>` with every profile from an approved employer, its employer's approval, whether it's current, and the person's licenses. A bare number is refused as ambiguous. The public connector has the same as `find_person`.

## 0.52.2 — the spec, reviewed

Published 2026-12-01. Patch; records name `schemaVersion` 0.52.2. No schema or behavior changes.

- **Eight sentences in PROTOCOL.md that were short but hard to parse are clearer**, after a design review of the rewrite. They cover UCP's naming rule, the manifest's key and registry items, open routing, when a request closes, the quote a later quote is based on, moving a manifest, copied keys, and how letters are checked. Nothing they require changed.
- Every heading has a blank line before it, for Markdown tools stricter than GitHub's.

## 0.52.1 — the spec, in plain words

Published 2026-12-01. Patch; records name `schemaVersion` 0.52.1. No schema or behavior changes.

- **PROTOCOL.md is rewritten to the project's writing rules:** short sentences and paragraphs, no em dashes, and no parentheses in prose. Every requirement is unchanged. Every heading, field name, link, number and citation is the same, and a script checked each one against the previous text.
- Bare subparagraph citations in the closing section now name their section, such as 1026.19(e)(1)(iii)(B).
- The operations table says "none" where it had a dash.

## 0.52.0 — lenders host their own records

Published 2026-12-01. Minor; records name `schemaVersion` 0.52.0. Adds optional fields only, so every 0.51 record stays valid. Migration: none.

- **A publisher can host its own records** (`records` in its manifest): a JSON array of its signed published records, on its own domain or a subdomain of it. A registry or agent fetches the list and checks each record as it would a pushed one. Records for another publisher are refused; one missing from the list stays, since history is append-only.
- **The project's registry pulls them**: `POST /v1/registry/publishers/{id}/pull`, open to anyone, for an approved, domain-verified publisher. It fetches over https from the registered domain only, follows no redirects, and reads at most 8 MB. It fetches each publisher's list at most once every five minutes, whoever asks, failures included, so it can't be turned into traffic at a lender's site. It publishes 100 records per call and says where to resume (`next`, `?from=`). The reference registry has the same as `pull()`.
- **Links for people.** An institution can name its `website`. Financing, deposit and insurance products can name an `applyUrl`, where a person applies, opens the account or starts a quote. Both are https URLs on a named host.
- **The spec's status is draft**, not experimental. The per-record stability labels are unchanged.
- **`security.txt` lists its Policy page only once the website is open to everyone**, so it never links a closed page.

## 0.51.4 — governance and security

Published 2026-12-01. Patch; records name `schemaVersion` 0.51.4. No schema changes.

- **GOVERNANCE.md says who steers the protocol.** A corporate council, led today by Safe Rate Inc. Implementing it, proposing a change and carrying your own data need no permission. The website shows it at `/governance/`.
- **SECURITY.md says how to report a vulnerability:** by email to maintainers@personalfinanceprotocol.org, not a public issue. The website shows it at `/security/`.
- **`/.well-known/security.txt`** (RFC 9116) is served on the bare domain and stays open while the website is closed. It expires on 2027-12-01 and must be renewed before then.
- **Wide tables fit a phone.** On a narrow screen, a table of three or more columns shows each row as a block, with each cell labeled by its column.

## 0.51.3 — the last small gaps

Published 2026-12-01. Patch; records name `schemaVersion` 0.51.3. No schema changes.

- **A participant adds milestones only under a grant that includes `milestones`.** An agent the buyers granted only `letters` could add any milestone, including `cancelled`, which ends the transaction; now it's refused. The household and providers on the transaction are unchanged. The router checks it too when told which participant is calling (`addMilestone(..., participantId)`), as the protocol's operations always say.
- **The router records who sent a quote request** (`submit(request, by)`, `requestSender`): the same id from someone else is refused rather than treated as a retry, and on a request whose scenario names no household, only the shopper who sent it can release contact. The reference provider's operations pass the caller; code calling the router directly without one behaves as before. The provider's own table of senders is gone.

## 0.51.2 — the router, in parts

Published 2026-12-01. Patch; records name `schemaVersion` 0.51.2. No schema or behavior changes; the audit's simplification list, part two.

- **`src/protocol/router.ts` is split by area.** It keeps the routing itself (matching, delivery, deadlines, responses, comparison) and what every area shares, 1,511 lines where it was 2,610. Each area's methods are in their own module under `src/protocol/router/`: the shopper's side, prequalification, underwriting, person keys, watches, closing, transactions, documents, signatures and competing offers, and audit. They're attached to `ReferenceRouter`, so every call is the same as before (`router.closingView(...)`), and the published type declarations list them on the class. State the modules share is marked `@internal` and left out of the declarations (`stripInternal`).
- **One way to send a webhook.** Provider delivery and routed delivery share `postWebhook` (Standard Webhooks, or RFC 9421 with the router's delivery key) and `scheduleRetry`, instead of two copies of the signing, posting and backoff.
- **One way to report schema errors.** `zodIssues()` replaces 33 copies of the same expression across 18 modules.

## 0.51.1 — less code, same protocol

Published 2026-12-01. Patch; records name `schemaVersion` 0.51.1. No schema changes (the published JSON Schemas are byte-for-byte the same apart from the version); the audit's simplification list, part one.

- **Signing in one place.** Vouches, attribution, person-key bindings and signing evidence are signed with `signJws` and checked with `checkJws`, like letters, wire instructions and registry records already were, instead of four hand-written copies of the same JWS code; their error messages are unchanged. `checkJws` looks a key id up among a keyring's own keys only, so an id like `constructor` is an unknown key, never an inherited property. Mandates keep their own verifier, which handles three formats and two kinds of key.
- **Shared helpers instead of copies:** one base64url encoder (was eight), one hex SHA-256 schema (was four), one `Occupancy` and one `CreditPull` enum (were retyped ten times), one `dollars()` formatter (was five), and one `decide()` for every screening.
- **Two small fixes that fell out of it.** Deposit and insurance screening now treat a missing published limit as needing information, as financing screening already did (their copies of the decision left that case out). Dollar amounts in messages show cents as two digits ("$5.50", not "$5.5").
- **Removed:** unused imports and locals across 11 modules (copy-pasted import blocks with up to 13 unused names); `QuoteField` (deprecated since 0.6.0: use `FieldIdSchema`), `CountyUnitsKey` and `PROTOCOL_INFO`, which nothing used. Participant-access mandates use `PARTICIPANT_SCOPES` rather than retyping it. The reference provider's error bodies come from one helper.

## 0.51.0 — every operation served, and owned

Published 2026-12-01. **Minor.** Records name `schemaVersion` 0.51.0. One new rule, for scenarios written for 0.51.0 or later; records written for an earlier version keep its rules, so nothing in the registry drops out.

- **The reference provider serves all 75 operations.** The 61 it used to answer with 501 now go through the same checks as the rest (headers, signature, the caller's role and scope, idempotency, the request schema) and reach the reference router or registry through an adapter (`src/protocol/routed/`), configured with `routing: { router, registry?, examKey? }`. Each acts as the authenticated caller: a provider only on its own records and the applications shared with it, a household only on its own, a participant within its grant; another's is 403, an unknown id 404. The response is checked against the operation's declared schema. Without `routing` they still answer 501; a routed operation that isn't open needs to know who is calling (401). 228 new tests.
- **Path placeholders name their request fields.** `{applicationId}`, `{requestId}`, `{closing.id}` (dotted when the id is inside a record), in place of a bare `{id}` that matched no field; a request whose field differs from its path is refused. `release_contact` moves to `POST /quote-requests/{requestId}/contact`, since the response id its old path named wasn't in the request (no server had served it). The OpenAPI document follows.
- **Contract changes:** `get_closing` takes the Loan Estimate's delivery and fees, so the waiting period and tolerance cure are reachable through it. `decline_signature` that withdraws E-SIGN consent needs the person's signed revocation (`withdrawal`). `sign_document` may name its request (`signatureRequestId`), which must match the signature. `create_watch` and `update_watch` need `finance:apply`, and only the watch's creator can change it. `list_open_requests` declares the de-identified application a request may carry. New: message code `operation.refused` and error code `protocol.internal`.
- **The router guards its own records.** A record id another provider holds, or used for another application, can't be taken over (Closing Disclosures, changed circumstances, closings, credit reports, verifications, findings, appraisals, locks). A transaction can't name another household's application. A letter id can't be asked for again once issued, under another prequalification, or by another household. A forwarded quote's correction is only its four figures. New read-only accessors (`applicationParties`, `trailHead`, `institution`, `catalog`, `letterKeys`) replace reads of private state. Letter checks through the provider see the letter as sent, so a field outside the signature is caught.
- **One live lock per application** (locked, extended or floated down, and not past expiry), in the provider's locks and the router's records: locking another quote on it is refused, naming the live lock. Separate applications, as when shopping several lenders, each keep their own.
- **An averaged credit score is rounded as the product says** (`loanScore.averageRounding`: none, nearest, up, down). When the product doesn't say, the exact average is used, and one that rounding would carry over the minimum (639.5 against 640) is flagged.
- **Scenarios written for 0.51.0 hold codes, not free text:** `vertical`, `purpose`, `incomeDocType`, `firstLien.type` and coverage kinds are snake_case codes, a NAICS code is digits, and `householdRef` is a record id, so an anonymous scenario can't carry a name or an address.
- PROTOCOL.md states the participant id convention and lists one open question: whether a participant needs the `milestones` scope to add one.

## 0.50.2 — what the docs promise, the code does

Published 2026-12-01. Patch; records name `schemaVersion` 0.50.2. One optional field is added to an under-review record; nothing valid before is refused.

- **Open operations need no credentials.** Anonymous search and estimates, provider and product discovery, letter checks and registry reads now go through with only `Request-Id` and `Protocol-Version`, as PROTOCOL.md says; the reference provider used to demand agent and signature headers it then didn't check. A signature sent on one is still checked.
- **PROTOCOL.md section 2 lists all 75 operations**, adding the 10 it left out (`assign_quote_request`, `update_quote_request`, `list_deliveries`, `list_open_requests`, `revoke_consent`, `confirm_deletion` and the four registry record operations), and marks `search_products` and `estimate` open. A test now fails if the table drifts from the code: an operation missing, a different REST binding, or an open marker that doesn't match.
- **Signing evidence from a service the provider's profile doesn't list is refused** when the profile lists any (`features.signatures.evidenceFrom`). The docs say what the profile's signature features do: discovery filters by them.
- **The right to rescind can run from the material disclosures.** `Closing` (under review) takes `materialDisclosuresAt`, and the closing view uses it; without it, the end assumes they came by consummation, as before.
- **A rate lock past its expiry reads as expired** in the underwriting view (`expiredBy: "time"`), and can still be relocked or extended. The docs say the router doesn't track the intent-to-proceed window: those are the creditor's business days.
- **Tolerance cure:** a fee placed in different buckets on the Loan Estimate and the Closing Disclosure is judged by the stricter bucket and reported (`bucketMismatches`, and a warning in the closing view), instead of each side counting it in its own bucket.
- **Stated, not implied:** Regulation Z's comment 2(a)(6)-2 speaks only to Saturday holidays (checked 2026-12-01); counting a Sunday holiday's Monday observance as a business day is an interpretation by the same reading, and the docs now say so. The 45-day deletion default is the protocol's own choice, not a legal deadline.
- **The generated OpenAPI** declares every path parameter, the query parameters of GET operations, the section 3 headers (required or not by operation), and a bearer token except on open operations.
- **The registry's rate limits are documented as approximate**: Cloudflare counts per machine and syncs in the background, so a flood is held within seconds but a slow, steady client can pass the number (measured on staging).
- PROTOCOL.md's open item on RFC 9421 is corrected: verification is built in (`agentKeys`), with a hook for a deployment's own.

## 0.50.1 — the registry under load, and browsers

Published 2026-12-01. Patch; records name `schemaVersion` 0.50.1. No schema changes: the registry API and the lookup API change, and nothing they accepted before is refused.

- **No lost revision when two publishes race.** The first revision of a record, and a namespace's binding when a publisher is approved, are now written only if nothing is there yet (R2's atomic `If-None-Match: *`). Two first publishes of one id at once both used to get 201 as revision 1 while only one was kept; now the second reads again and becomes revision 2. Of two approvals racing for one namespace, one binds it and the other gets 409.
- **A search reads only what it searches.** Each record's latest revision is indexed under its kind (an empty object whose metadata names the revision), so provider discovery, product search, institution facts and a one-kind record listing list that kind's index and read each record once, with no history read. The index never moves back to an older revision, and publishing the same record again repairs an entry a failed publish left behind. Both registries were empty when this shipped, so nothing needed re-indexing.
- **Searches are rate limited.** 60 a minute per address for provider discovery, product search, institution facts, record listings and the snapshot, as publishing already was; past that, 429 with `retry-after`. The snapshot is also served from Cloudflare's cache for its five minutes. The MCP connector keeps its own limit.
- **Browsers can POST.** Preflight (`OPTIONS`) requests are answered on the API, MCP and data hosts for the methods and headers callers send, request-signing headers included; any origin, no credentials; `retry-after` and `etag` are readable.
- **`/v1/loan-limit-class` takes `amountCents`**, like the API's other money fields; `amount` still works, and the two disagreeing is a 400.
- The Worker is type-checked against Cloudflare's current type definitions, matching its compatibility date, rather than the oldest.

## 0.50.0 — stricter for new records, and nothing drops out

Published 2026-12-01. **Minor.** Records name `schemaVersion` 0.50.0. Validation tightens, but **only for records written for 0.50.0 or later**: each new rule checks the record's own `schemaVersion` (`writtenFor`), so a record written for 0.49 is judged by 0.49's rules and stays valid, in the registry and everywhere else (VERSIONING.md). `InfoRequest` and `Attribution` become stable.

New rules, for records written for 0.50.0 or later:
- **References are record ids.** The fields that point at other records (a product's institution, a quote's product, scenario, application and lender of record, an application's provider and household, a holding's account and instrument, and others) hold `<namespace>:<local>` ids, not a name or an empty string.
- **CDs and rate tiers.** An early-withdrawal penalty says how much; a no-penalty CD has none; an APY is from 0 to 100; a deposit's rate tiers don't overlap.
- **A quote's headline is its detail's figure**: a headline APR or note rate equals the detail's, a deposit's headline APY equals its APY, a rate's headline isn't in cents, and no rate is negative.
- **Keys are unique** in a bonus's requirements, an application's conditions, a quote response's requests, an investment product's fees and a rating dimension's tiers; one floor per borrower role; one person once on an account opening.
- **Consistency.** A digital asset's holding is in the household. A rule's operator fits its value (no list for `ne` or `gt`, `between` runs low to high) and an ineligible rule carries no caps; the checks of this kind added in 0.49.15 now apply only to records written for 0.50.0 too. Dates are in order (a product's effective and expiry dates, an instrument's dated and maturity dates, a document's period, a lock, a consent), and an application's status is its latest event by time. Limits aren't negative, terms are whole months, DTI is at most 100 and LTV at most 200. Cents and par are whole. A sha256 is hex. A received publication says when; a discontinued index says when. A warrantable condo project lists no non-warrantable reasons (and a non-warrantable one lists some), and its percentages are 0 to 100. An exact credit score is from 250 to 900. A coverage limit as a percentage of the dwelling gives the percentage, and a business check is about a business.
- **NMLS ids are digits**, on institutions, quotes and responses; a fee's percentage is 0 to 100.

Also:
- **`InfoRequest` and `Attribution` are stable**, with every field described: the stable `Application`, `QuoteResponse` and `QuoteRequest` already carried them.
- **`schemaVersion` on the record types that lacked it**: `mandate`, `signed-mandate` and `message` (and `Attribution`, `InfoRequest`) take an optional `schemaVersion` that's never filled in, so one that doesn't say is judged by the earlier rules and a signed mandate's claims are exactly as signed.
- **The published JSON Schemas carry the cross-field rules JSON Schema can express** (a CD's terms, a quote's headline basis by family, an application's delivery, what a request's kind needs), and a new suite checks every fixture against them with an independent validator (Ajv, MIT, a dev dependency): all 223 valid fixtures pass, and they reject 131 of 312 invalid ones. The README says which checks only the reference validator performs.

## 0.49.19 — the schemas' loose ends, part one

Published 2026-12-01. Patch; records name `schemaVersion` 0.49.19. Validation loosens where it wrongly refused, a crash becomes an error, and descriptions, fixtures and tooling improve. Nothing valid before is refused now except a condition nested more than 16 groups deep (which crashed) and, in the experimental attribute registry, a carrier-specific id without its `x_<carrier>:` namespace.

- **Wrongly refused records.** An approved loan goes on to `clear_to_close`, `closing_scheduled` and `funded`, as the statuses describe. An account-opening denial that relied on no consumer report needs no adverse action notice (a credit denial always does). An NMLS id is required of mortgage companies and on quotes carrying a Loan Estimate, not of a bank's or credit union's auto or personal loan. A questionnaire's empty `omit` list omits nothing. An attribute id that merely starts with `x_` (`x_ray_count`) isn't carrier-specific.
- **No crash on deep rules.** Condition groups nest at most 16 deep, checked before parsing; 3,000 nested groups made `safeParse` throw.
- **Timestamps are compared as instants**, not strings, wherever a record orders two of them, so sub-second precision can't flip the order. A household's repeated ids are found in one pass (32,000 transactions in milliseconds, not over a second) and reported where each repeat is; a deposit product's rule problems are reported at the list they're in.
- **Question planning.** A question's condition is applied with its operator (`gt`, `in`, `between`...), on an attribute or a dictionary field; a date attribute takes a real calendar date; a homeowners product isn't held to auto's state prohibitions; omitting a question the state set already removes isn't flagged; and a state set built on an older version of its national set is reported.
- **Descriptions.** Every field of the stable `mandate` and `signed-mandate` records is described, kind by kind, and the conformance check covers a union's kinds. Stale descriptions are fixed (indicative quotes, exchange custody, adjust rules). The README says date-times are UTC, with seconds, ending in `Z`.
- **Fixtures and tooling.** New fixture files for `license`, `message`, `mandate`, `signed-mandate`, `investment-product`, `protocol-manifest` and `protocol-error` (`scripts/gen-root-fixtures.ts`), and invalid cases for `observation`, `holding`, `condo-project`, `change-event` and `publication-event`. An invalid fixture may name the issue it must fail on (`expectIssue`), so it can't pass by failing for another reason; three that did are fixed. The JSON Schema build fails on a type it can't represent instead of publishing `{}`.
- Next, as 0.50.0: the tightening (references, CD penalties, headlines, keys, contradictions, percentages and NMLS ids), each new rule applying only to records written for 0.50.0 or later.

## 0.49.18 — the deploy leaves Worker secrets alone

Published 2026-12-01. Patch; records name `schemaVersion` 0.49.18. No schema or behavior changes.

- **`scripts/deploy-data.ts` no longer sets Worker secrets.** In 0.49.17 it copied the publisher-approval secrets from the production config onto both Workers, staging included. Each environment's own `REGISTRY_ADMIN_TOKEN` and `REGISTRY_APPROVERS` are now set from that environment's configuration by the operator's secrets tooling, so a deploy can't put production's admin token on staging.

## 0.49.17 — versions kept, publishers approved, requests signed

Published 2026-12-01. Patch; records name `schemaVersion` 0.49.17. `schemaVersion` accepts any version from 0.49.0 before 1.0 (a loosening); otherwise the registry, the reference router and the reference provider change.

- **No record drops out at a version change.** A record keeps the version it was written for: any `schemaVersion` from 0.49.0 until 1.0 is accepted, earlier and later minors alike, so a lender's signed records never need restamping and stay in the registry's search when the schema moves on. Versions before 0.49.0 aren't. The MCP server's version and the capability date come from the code's own constants instead of being typed again.
- **The registry's operator approves each publisher.** Registering proves a domain and nothing more; a registration now waits for approval (`POST /v1/registry/publishers/approve`, with the registry's admin token; `scripts/approve-publisher.ts`). Until approved, a publisher's records aren't published, it isn't listed among providers or in product search, and its letters check as not valid. An approval records the legal name and NMLS id that were checked, how and when (who approved is kept private), and binds the namespace to that domain, so a squatter who registers first claims nothing. A letter is checked against the approved name and NMLS id, not the ones it states. A host-vouched publisher counts as approved while its host is.
- **Request signing is on by default.** The reference provider refuses a credentialed call whose RFC 9421 signature it can't verify; `requestSigning: "off"` turns that off for a deployment that authenticates calls another way. Open operations never need one.
- **Security alerts reach only the person's own household.** A new or removed signing key, or a consent recorded for someone, is sent to the channels their household set for them (`setAlertChannels`) and those on their household's own requests, never to another request that lists their person id. A watch's texts held for quiet hours become one text in the morning, the latest, logged as the watch's alert.
- **Limit tables say when their sources were checked**: `checkedAt` is the day the source files were downloaded, from their receipts, not the day the tables were rebuilt (from the next rebuild).
- Not changed yet: `schemaVersion` on the roots that lack it, and the reference provider's unimplemented operations.

## 0.49.16 — what the router keeps, and who it believes

Published 2026-12-01. Patch; records name `schemaVersion` 0.49.16. `AuditEntry` refs and actor ids are checked for personal data (the audit entry is under review); `release_contact` takes what releasing needs, and `get_released_contact` is new; otherwise the reference code changes. No stable schema changes.

- **Contact details.** `contact.released` carries the details to the provider the shopper chose, in its webhook only: the router's event log and pull queues keep a reference (`fetchContact`), a provider that pulls fetches them (`get_released_contact`, `releasedContact`), and the router deletes its copy when the consent is withdrawn. `release_contact` now takes each person's consent, the household and the details, as releasing them needs.
- **Audit entries hold no personal data.** A ref's text is a record id, a date, a hash or a short code; only a regulator's name and its examination reference are text, and neither may hold an email address, an SSN or a phone number. The actor is a record id. The router checks every entry it writes, and a lender's compliance event carrying a name or an email is refused. A participant's entries use a record id of their own (`participant:<transaction>:<party>`).
- **Replies.** A provider's email reply has an intake (`receiveEmailReply`): the reply address binds it to one request and provider, it's accepted only from that provider's own addresses, and it acknowledges the request. Reply addresses are `respond+` and a 32-character lower-case code, within SMTP's 64 octets and unchanged by a change of case. Email and text replies carry ids, and `draftFromReply` turns one into the draft the provider confirms.
- **Trusted time.** `verifyRecord` and `verifyPublished` take the time to judge a record at, with no default: the record's own `publishedAt` is what a thief with a leaked key would backdate. A snapshot's receipt time in the future, or before the record says it was published, isn't believed.
- **Keys and hashes.** The reference provider takes person keys bound to a person and household; a bare key is bound to whoever it first signs for and refused for anyone else, so one household's key can't sign another's SSN consent. `canonicalHash` and `canonicalJson` (one implementation now) refuse what JSON can't hold, a Date, a Map, NaN, Infinity or a BigInt, instead of hashing it as `{}` or `null`; hashes of JSON are unchanged.
- **The shopper's view.** The shopper sees each provider's latest response, whether or not the provider named the one it replaces. An E-SIGN withdrawal that arrives as a signing-service decline is in the lender's audit trail, as a direct one is.
- Not changed yet: request signing by default, a person's alert channels, first-come namespaces, the version pin, and the reference provider's 60 unimplemented operations.

## 0.49.15 — the evaluator's answers

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.15. No record schema changes: `search_products`' deposit terms may leave out `earningsCents` (a loosening), the vehicle fields read the household's asset, and the evaluator's answers change.

- **Comparing a product with its guideline.** A rule on a field with no fixed values (purpose as text, a state) is compared for the values it names and for every other, so "cash-out capped at 80" is reported for cash-out, not as every case, and an investment purchase is compared at its own cap rather than the cash-out one. A value no rule names that's outside one side's scope isn't reported as a difference. A fixed-rate product against a guideline allowing only fixed is the same, not stricter. Grouping the differing cells no longer copies arrays per cell: the largest comparison allowed went from 51 seconds to a few, and grows linearly.
- **Bonuses** are judged only on what happened in their window, from opening to the deadline: paychecks from before the account existed don't count, deposits after the deadline don't meet it late, and a direct-deposit requirement counts the window's deposits, not a three-month average.
- **Deposits.** Below the balance its APY needs, an account's earnings aren't computed at that APY (the product doesn't say what it pays there; an advisory says so), and an early-withdrawal penalty whose size isn't stated is unknown rather than $0.
- **Business hours.** A window may run past midnight; hours with an unknown time zone or a window not in HH:MM-HH:MM fall back to elapsed time instead of throwing or never opening (`hoursIssues` says why); there's no 14-day cut-off, and the clock steps through closed time instead of creating a formatter per minute.
- **The rest.** Rule checks flag `ne` or `gt` with a list, and `between` running high to low. Quote variance compares the lender credit, so one taken away is caught like points added. A purchase with an appraisal but no price asks for the price instead of valuing at the appraisal. schema.org markup names a product's counties and other areas rather than nothing. The reference check covers any field ending in Id, Ref, Ids or Refs, not a fixed list. A vehicle's age, mileage and value come from the household's asset the scenario names, as its type and title already did.
- Not changed yet: a credit score averaged to a half point against a minimum (a policy call), and the version pin.

## 0.49.14 — packaging and deploys

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.14. No schema changes: the package, its tests, and the deploy change.

- **The package.** Importing it no longer throws on a clone without `registry/limits/` (the tables are empty until `scripts/fetch-registry.ts` runs). Every protocol module is reachable from the entry: closing, competing offers, de-identification, key bindings, prequalification, signatures, signing, transactions, UCP, underwriting, vouches, watches, audit and security, as well as business time, derivations, product checks and descriptions. Two names that exist in two modules keep their earlier meaning, and the others are exported as `auditChainIssues` and `COMPETING_DECLINE_REASONS`. `engines` says Node 22.12 or later, where `require` of the ESM-only post-quantum dependency works by default (checked on 22.23 and 24.22).
- **Deploys.** `scripts/deploy-data.ts` deploys the Worker before it publishes `keys.json` and `index.json`, so a failed Worker deploy leaves the old Worker reading the old index, and it retries while Cloudflare's API answers 5xx. A record that's live but missing from the build (its sources aren't on this machine) stops the deploy unless `--allow-drop` is passed.
- **Tests.** `bun run test` runs every suite and reports all failures (`scripts/run-tests.ts`; `bun run test routing` runs matching suites). Tests no longer rewrite tracked files: they compare the examples and `json-schema/` with what they'd generate (`UPDATE_EXAMPLES=1` rewrites the examples), and the JSON Schema build generates everything before replacing the folder. `bun run typecheck` covers the tests and scripts too (`tsconfig.check.json`, with `@types/bun` 1.4.4, MIT), which found the registry index's entry type missing `guideline`.
- **Housekeeping.** The README's stability table lists `Transaction`, `Message` and the mandates as stable, and says the schema `$id` URLs resolve once the site is public. The finished 0.8 key migration script is gone.
- Not changed yet: schema `$id` URLs before launch (waiting for the site), the weekly data refresh's schedule (GitHub hasn't run it), and the version pin.

## 0.49.13 — the router's and provider's loose ends

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.13. A refinance's transaction may record a closing date without a price (`contract.purchasePriceCents` is optional, still required for a purchase, in the experimental purchase transaction); a closing can't be funded before it's consummated (under review); otherwise the reference router's and provider's behavior changes. No stable schema changes.

- **Providers reached by email or text are told what happened.** Every event has its own subject and line (a released contact, a withdrawn credit authorization, signed documents, and so on), not "New quote request"; a withdrawal no longer says "delete it by undefined". Links for anything other than a new request last at least a week, so one sent after the deadline works. A route whose only channel is a webhook that keeps failing ends with the provider's fallback. A 2xx to a webhook acknowledges only a new request.
- **Closing at the cap.** A request closed at `maxResponses` reopens when a quote is taken back, and a provider that only acknowledged can't quote past the cap. `submit` refreshes only the hosted profiles the request can reach.
- **The smaller router checks.** A chosen provider the router doesn't know is reported in `excluded`. A network principal's agents get only requests the principal would take itself, a provider that qualifies on its own is never labeled as reached through one, and an exclusive request reaches one company. The same response, or the same outcome event, delivered twice counts once; an outcome must name the request its referral went out on. A quote whose price validity has ended is refused. A late joiner on an open request becomes a recipient only once its response holds up. Providers get the scenario without its `householdRef`; another household's consent can't release contact on a named household's request, and a forwarded Loan Estimate is tied only to that household's application. Asking a lender to beat an offer checks every document before anything, the application included, is shared.
- **The reference provider.** Request signatures are checked over the body as received (`handle` takes the raw text) and the real path; an operation whose path has an id needs its `target`. Intent to proceed no longer voids an acceptance of the quote as shown (`quoteTermsHash`), and an intent limit can name the lock period. A quote whose must-present disclosure has no content hash is refused, and a quote no longer moves a draft application to `quoted`.
- **MCP.** The echoed `requestId` argument no longer overwrites the six operations' own `requestId` (the quote request's id).
- **Shoppers.** Forwarding addresses are `fwd+` and a 32-character lower-case code: within SMTP's 64 octets and unchanged by a change of case. Quiet hours end at the local time they should across a clock change, and an unknown time zone doesn't throw (a watch refuses one).
- **Watches.** A watch's year is counted from when the router set it; an observation must come from a lender in the registry, dated since the watch began and not in the future; the same observation alerts once. Alerts state points, and payments to the cent.
- **Signatures and offers.** Evidence where no one signed, a signature outside the request's window, a document not in the request, or another signer's field filled in is refused, as are members the service's signature doesn't cover; signing order is compared as instants. Comparing offers, a fixed rate against an adjustable one isn't like for like, a higher APR stops an answer "beating" the offer, an answer's figures must be its own quote's, and a late answer is flagged. An appraisal timing waiver counts only three business days before closing.
- Not changed yet: two live locks on one application, request signing by default, a person's alert channels, the version pin, and schema `$id` URLs.

## 0.49.12 — the rest of the trust checks

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.12. Adds `ExamPackage.edges` (optional, in the exam package under review); an EC public key must now be a point on P-256 (in the experimental records that carry keys); otherwise the reference code's checks tighten. No stable schema changes.

- **Referral credit is bound to its publisher.** An attribution verifies only against the keys of the publisher it names (the router's `publisherKeys` is now keyed by publisher), its header must be `ES256` and `pf-attribution+jwt`, and the signature covers everything that earns the credit: originator kind, campaign and first touch as well as placements and touches.
- **Sensitive sharing needs the person.** An SSN or raw transactions shared through the router need a consent given with the person present. A lock-change mandate is spent once, so one paid extension can't be charged twice, and a fresh step-up is measured per provider and, for a lock change, for the lock's provider.
- **Nothing unsigned rides along.** Wire instructions and prequal letters carrying fields no signature covers (the schema drops them before hashing) are refused: "don't send money".
- **One bad key can't stop the checks.** An EC JWK that isn't a point on P-256 is refused when parsed; before, it passed the schemas and made every later consent check throw.
- **Mandates.** A JWS mandate must be `pf-mandate+jwt` (an attested one `pf-attested+jwt`) and exactly three segments; a key id is looked up only among the ring's own keys. `mandateBasics` refuses a mandate that expires no later than it was issued, or is dated more than five minutes in the future. A passkey's challenge is checked over the claims as signed, so leaving out a field with a default no longer fails a valid mandate.
- **Exam packages show their edges.** A package names the entries either side of its period (`edges.before`, `edges.after`), so entries left out at its start or end show, and a later package can be checked against an earlier one whose head falls just before its period. A chain's entry at seq 0 must start from genesis, and only seq 0 may.
- **De-identification.** `deidentificationIssues`, and the router on `submit`, refuse a county outside the state given (a ZIP code fits five digits), a credit score off the 300 to 850 scale, a ratio past two decimal places, and a scenario id carrying a date, a long digit run or an email address. The stable schema is unchanged; a validator still can't tell a name from a random id.
- Not changed yet: request signing by default, a person's alert channels, first-come namespaces, the version pin, schema `$id` URLs, and the smaller items.

## 0.49.11 — the provider's side

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.11. Adds `Closing.timeZone` (optional, in the closing records under review); otherwise the reference provider's and the condition rules' behavior changes.

- **Closing dates are counted where the property is.** `receivedOn`, `earliestConsummation` and `rescissionEnds` take the property's IANA time zone (`Closing.timeZone`; UTC if it's missing), so a Friday 4:30 p.m. closing in California counts as Friday, not Saturday. The rescission end is an instant (`…T23:59:59Z` in UTC, or the end of the local day), and `closingView` reports it only once a rescission notice is recorded, with a warning until then. The business-day helpers accept a timestamp as well as a date instead of throwing.
- **Conditions.** A verification is answered by a third party to the lender, who can now clear it (or review, reject or waive it) straight from `open`; the borrower's side can no longer submit one. A submitted condition can be waived. A fulfilment must carry something, a document request with a `count` needs that many documents, and a signature request needs the signed document. A condition opens `open` and empty, whatever is sent: no pre-filled fulfilments, messages, or skipped statuses; two conditions with one key in a call are refused; and conditions follow delivery.
- **Messages and documents.** A thread message is from whoever posts it: a shopper's agent only for its own household, a provider's people or system and never the borrower or the borrower's agent, and a message id once per thread. Documents go in a message only under a consent covering documents. On a request without a document kind, a documents consent must name the documents by id.
- **After a withdrawal.** Once an application's consent is withdrawn, no new conditions, lock, intent to proceed, or documents in messages; and a documents consent given in `fulfil_request` can itself be withdrawn.
- **Ownership and idempotency.** A scenario that names a household (`householdRef`) is screened only for that household's own shopper, even on an open search, so no one else reads its facts. An idempotency key is the caller's own (role and subject as well as Agent-Id), so replaying another caller's key neither returns that caller's result nor poisons it, and the key's hash covers what the operation reads. An operation name like `constructor` is a 404, not a crash.
- **Intent to proceed** is indicated once, after the Loan Estimate is delivered and before the quote expires.
- Not changed yet: competing-offer comparisons, watches, wire instructions with unsigned extra fields, quiet hours across clock changes, MCP tools' `requestId`, forwarding-address length, signature-evidence checks, and the smaller items.

## 0.49.10 — the rest of the router's state

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.10. No schema changes: the reference router's behavior changes.

- **Withdrawing a consent nothing was shared under yet.** It's recorded, so the consent is refused wherever it's presented afterwards; withdrawing it once contact details were released under it tells that provider to delete them (`consent.revoked`, kind `contact`). Before, a contact consent could never be withdrawn and kept releasing contact details.
- **Hosted profiles can't point webhooks anywhere.** Every webhook in a self-hosted profile must be HTTPS on the provider's own domain or its managed host's; a profile naming an internal address or another domain is refused. A webhook with no shared secret on file is skipped for the provider's fallback instead of making `submit` throw part-way through delivery.
- **Deadlines.** `extend` takes only a real date and time, and moves the shopper's deadline-near notice to the new deadline. Once a request is withdrawn, expired or closed, providers stop being chased about it: no more retries of the request, acknowledgment reminders, or overdue marks.
- **Routing order.** Matched requests no longer starve a provider with no history (it's tried first for its first three requests), and equals take turns instead of the first registered winning every time. Promptness is computed once per provider, not inside every comparison. `compare` of an unknown request returns nothing instead of throwing.
- Not changed yet: security alerts reach every channel listed for a person id on any request (fixing it needs a decision about where a person's alert channels live), delivery wording for providers without webhooks, and the smaller items.

## 0.49.9 — stricter where it was failing open

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.9. **This patch tightens validation of stable records** to close bugs, a deliberate one-time exception to VERSIONING.md's rule (from 0.49.0) that stable records only loosen before a major version. Nothing published in the registry is affected; it held no records. Each change has an invalid fixture.

- **`safeParse` no longer throws.** An `Application` or `Action` with no events, or an `InfoRequest` with no history (including one inside an application's conditions or a quote response's requests), threw a TypeError from a refinement instead of being rejected.
- **Scenario is strict all the way down.** `geo`, `borrower`, `firstLien` and each collateral description refuse unknown keys, as the scenario itself did: a street address, a name or an SSN nested in them was silently stripped by Zod and kept by the published JSON Schema.
- **Codes have their formats.** State codes are two capital letters (`UsState`), counties five digits (`CountyFips`), ZIP codes five digits (`Zip5`), census tracts eleven (`TractGeoid`), wherever products, scenarios, licenses, provider profiles, relationships and question sets name them. Matching is exact, so a lower-case `il` in a product's exclusions left it offered in Illinois.
- **Geographic eligibility is strict.** A misspelt key (`excludes`, `includes`) parsed to no restriction at all, so the product read as offered nationwide; it's now refused, as a misspelt `Range` key already was.
- **Every status past delivery records the delivery.** `processing`, `submitted_to_underwriting`, `suspended`, `resubmitted`, `clear_to_close`, `closing_scheduled` and `funded` now need `deliveredAt`, like `delivered` and `closed` did.
- Not changed yet: a decided loan moving on to the later milestones (a loosening, so it waits for a minor version), free text in a scenario's string fields, an exact credit score's range, and the published JSON Schemas' missing cross-field rules.

## 0.49.8 — the router keeps its own state

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.8. No schema changes: the reference router's checks tighten.

- **Requests.** `submit` sets a request's status (open) and creation time itself, and measures `respondBy`'s one-hour minimum from its own clock, so a request can't arrive withdrawn or already past its deadline. The same request sent again is a retry, answered with the first result and delivered once (it spent providers' daily capacity twice); a different request under a used id is refused instead of replacing it.
- **Responses.** A response id is its provider's: another provider can no longer delete or replace a lender's quote by reusing its id. Every product a broker quotes for a wholesale lender is checked against the approval, not just the first.
- **Confirming drafts.** A draft confirmed after the request expired, closed at its cap, or was withdrawn is refused, as a late response is; and a draft that fails validation on confirming stays a draft instead of being shown.
- **Pre-quote answers.** Before contact details are released, an answer carries only the field asked for, of that field's type and as a short code, for a field a scenario can hold; it can't carry a name, address, email or SSN alongside, and a withdrawn or expired request takes no answers.
- **Licenses and relationships** are checked on the router's date, not the scenario's `asOf`, which the caller sets: a lapsed license or an expired wholesale approval can't be revived by dating the scenario back.
- Not changed yet, from the same review: withdrawing a consent nothing was shared under, hosted profiles' webhook hosts, notifications by person id across requests, routing order for providers with no history, delivery wording for providers without webhooks, closed-request handling, `extend` validation, and the smaller items.

## 0.49.7 — signatures judged at the verifier's time

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.7. No schema changes: verification and the reference provider's and router's checks tighten.

- **Keys are judged at the verifier's time.** `checkSigned` checks each signing key's `validFrom` and `validUntil` at the time it's given, and the registry index, wire instructions and letters are now judged at the verifier's time instead of the date they state about themselves. A retired or compromised key signs nothing new whatever date it writes, an ES256-only index can't be backdated past the ML-DSA key's `validFrom`, and each refuses a document dated in the future. Key bindings, vouches and host attestations check their signer's validity window too. `verifyRegistryIndex` and `verifyVouch` take the time as an optional last argument (default now).
- **Key-binding revocations.** A revocation must be the same binding from the same enroller with only `revokedAt` added; one carrying another key, or dated in the future, is refused. A re-sent "revocation" could swap in a different key.
- **Mandate ids are their signer's.** The router refuses a consent whose id another person already used, so another household can't take over, and then withdraw, someone's consent by reusing its id. The reference provider keeps withdrawn mandates per household, and refuses a second withdrawal, which reset the deletion deadline and erased the provider's confirmation.
- **Attestations bind the text.** `fulfil` computes an explanation's hash from its text rather than taking the hash it's sent, and a statement in the person's name needs their attestation on any kind of request, not only an explanation request.
- **Locks bind what the person signed.** The reference provider's `request_lock` requires the lock period the person accepted; an intent mandate works only for the agent it names and within its product scope; only an active financing quote locks, and a locked quote can't be locked again to restart it. Intent limits are checked against the household's own copy of the scenario, which another caller can no longer replace.
- Not changed yet, from the same review: request signing (RFC 9421) is still checked only when a provider configures agent keys; attribution signatures aren't tied to the originating publisher; one-time mandates (a paid lock change) aren't tracked; exam packages; de-identification checks; and the documents-consent and post-withdrawal gaps in the reference provider.

## 0.49.6 — the website, reviewed

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.6. Descriptions only; no field changes.

- **A quote request's description no longer says providers never see who the shopper is.** They learn it once the shopper chooses them and consents. It now reads "A request for quotes, without the shopper's name. It carries the scenario, how to route it and when answers are due. A provider learns who the shopper is only after the shopper chooses it and consents." `scenario` reads "without their name" for "anonymous", and `routing`, `variants` and `application` lose their parentheses.
- **PROTOCOL.md:** section 11c comes after 11a and 11b, so the numbers run in order. The layer table's empty cell is empty rather than a dash.
- **Website, from a design review:** on phones, a schema's fields read as blocks with the name, type and Required on one line and the meaning below; Required has its own column on wide screens; the table of contents is a closed list on phones; the spec page drops its "Home:" link.

## 0.49.5 — the website

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.5. No schema changes.

- **personalfinanceprotocol.org** is built from this repository by `scripts/build-site.ts` into `out/site`: the spec, field dictionary, registry, changelog, versioning, conformance and contributing pages from their markdown files; one page per record type from `json-schema/` and its conformance fixture; a quickstart; and the home page (`site/`). Every page has a markdown twin (`/spec.md` for `/spec/`), and the site has `llms.txt`, `sitemap.xml` and `robots.txt`.
- **URLs the protocol already named now resolve.** Each schema's `$id` (`/schema/v0.49.5/<name>.schema.json`, and every version from 0.49.0 on, built from its tag), and each capability's spec URL (`/spec/2026-11-18/<capability>/`) linking its spec sections and operations. Both were 404s.
- **The build fails** on any internal link or heading anchor that doesn't resolve, and on any page loading something from another origin. `bun run test` runs it.
- **Served by the `pfp-api` Worker** on the bare domain, as static files. `/.well-known/*` and `/ucp/*` are unchanged, and `/` still answers JSON to anything that doesn't ask for HTML. Until launch the website is behind a password (`SITE_PASSWORD`, a Worker secret): without it nothing new is served, and pages sent with it aren't cached or indexed. `SITE_PUBLIC` set to `"true"` opens it at launch. Pages carry a content security policy allowing only the site's own origin.
- Fonts are IBM Plex Sans and Mono, self-hosted (OFL-1.1, from `@fontsource`). `marked` (MIT) renders the markdown. Both are dev dependencies. The site sets no cookies and runs no analytics; the theme toggle keeps its choice in localStorage.
- README: the protocol records marked stable in 0.49.0 are listed as stable, and the schema `$id` line names the current version.
## 0.49.4 — the rest of screening

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.4. No schema changes: screening decisions and derived facts change. 22 new cases in `conformance/evaluator.json` (17 financing, 5 insurance) and converter and transaction checks in `test/conformance.test.ts`.

- **Stated terms are screened.** A product's term range, cash-out LTV maximum, acreage maximum, minimum DTI and LTV, accepted income documentation, property statuses, condo warrantability, an investor program's exclusion of first-time investors, a HELOC or HELOAN's accepted first liens, and an equity investment's dollar and share-of-value limits were all stated and never checked. Facts about the borrower or property (acreage, condo status, the first lien) are asked for when missing; the shopper's choices (term, documentation) and facts rarely known at screening (property status) are checked when stated.
- **Sets resolve whole.** A dictionary path ending in a list returned only its first entry, so a rule on a condo's non-warrantable reasons saw one reason and an empty list read as missing.
- **Insurance screening.** A question's condition evaluates every operator (`gte`, `lte`, `in`, `not_in` and `between` counted as always true). With a household, a rule's missing value is still asked for, and a rule about drivers or vehicles asks for the answer a particular one lacks instead of passing. A policy insures the named property (or the household's only one), so another property's roof no longer declines it.
- **Converters.** FDX: a debit of interest is a finance charge (`other`), a reversed deposit, dividend, fee or withdrawal is an `adjustment`, so every type and direction pair converts to a valid record; a fee's kind comes from its description, so overdraft and NSF fees count. Plaid: cash and check deposits (`TRANSFER_IN_DEPOSIT`) are deposits, not transfers.
- **Derived facts.** A window the history doesn't reach back to gives no value (unknown) instead of an average diluted by months with no data; a zero-month window gives no value instead of NaN. Payments to the same lender in two or more of the months count as recurring when the source doesn't flag recurrence. `scripts/gen-transaction-fixtures.ts` applies the same rules and reproduces the fixtures unchanged.
- Not changed yet: deposit bonuses' qualifying window, earnings below an APY's minimum balance, the business-hours clock, and `compareRules` on free-text fields and its time bound.

## 0.49.3 — screening answers

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.3. No schema changes: screening decisions change, so the same product and scenario can screen differently. `conformance/evaluator.json` has 17 new cases, one or more for each fix.

- **A rule's cap on a missing value asks for it.** A cap on DTI, reserves, cash-out, the score or LTV, with no value to test, passed as eligible; it's now `needs_info` naming the field, as every other check does (PROTOCOL.md: a missing value never passes or fails silently).
- **Score bands.** A self-reported band is judged against rules and caps as it is against the product's minimum: wholly below a rule's floor is ineligible, spanning it asks for the score. Before, rules saw a band as a pass.
- **Minimums by model.** With per-model minimums and a score that names no model, a score below every model's minimum is ineligible, at or above all of them passes, and in between the model is asked for. A band can name its model too. Before, a product with only per-model minimums checked no minimum at all.
- **A score the policy rejects stays rejected.** When the product's credit policy doesn't accept the stated score (another model) or can't form one from the household, rules and caps see the score as missing; they used to read the rejected score.
- **CLTV.** It adds the first lien only for a second lien (home equity, piggyback), and an unknown first lien is unknown, not zero. A refinance pays the first lien off, so a $300,000 refinance of a $295,000 mortgage on a $400,000 home is 75%, not 148.75%. The lien position is the screened mortgage product's; without a product, it follows from the purpose.
- **Geography below the state.** Products offered or excluded by county, census tract or ZIP code are checked against the property (`countyFips`, `censusTract`, and a new `zip` field); before, only states were. A subdivision outside the US (`CA-ON`) now matches a scenario in that country. One check now serves financing, deposit and insurance screening.
- **The subject property.** A household's only property is taken as the subject unless the scenario states the subject's own price, appraisal or estimate. A purchase of a new home was being valued at the household's current home.
- Not changed yet, from the same review: insurance screening's handling of unanswered questions and of several properties, stated product terms screening doesn't read (term, acreage, documentation type, non-warrantable condos and others), and the converters' categories.

## 0.49.2 — registry hardening

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.2. No schema changes: the registry's publishing rules and the public Worker change.

- **Replays refused.** `nextRevision` refuses a record published before the latest revision, so re-posting an older signed record can't roll a record back: a revoked license to approved, or an institution's old domain. Kinds with no version number (institutions, licenses) had no ordering at all before.
- **Licenses are their holder's.** A license names the publisher as its holder (or a person in its namespace), and a record kind with no id of its own (license, provider profile) is filed under its derived id, never one added to it. An extra `id` let one namespace publish another institution's license.
- **Moving a manifest takes the domain.** On the project's registry, a registered publisher's manifest can move to another subdomain only when the domain itself is the new host or serves a manifest with the same record keys and managed host. Before, any subdomain (a forgotten CNAME) could re-register the publisher with its own keys.
- **The public connector:** a JSON-RPC batch carries at most ten messages, each counted against the rate limit (one POST carried 851 tool calls before); a null message is an invalid request, not a 500.
- **The data host:** a path with malformed percent-encoding is a 404, not a 500. The API's 500s no longer echo the error message; it goes to the Worker's logs.
- **Lender search** no longer labels a provider `domain_verified` when its registration can't be read; it leaves the provider out.
- Still open from the same review: a namespace is still bound to the first domain that proves it (by design, PROTOCOL.md section 11a), and two first publishes of one id at the same moment can still lose one (needs a conditional create, to be checked against R2 on staging).

## 0.49.1 — a Slack relay example

Published 2026-11-30. Patch; records name `schemaVersion` 0.49.1. No schema changes.

- **`examples/slack-relay`**: for lenders who want protocol events in a Slack channel. It's a small Worker that checks the Standard Webhooks signature and timestamp, then posts one line per event to a Slack incoming webhook, with the anonymous loan shape and a link, never the event body. If Slack fails it answers 502, so the router retries and falls to the route's next channel. The protocol itself stays chat-app neutral: Slack is a webhook destination, not a channel kind. Tested against events the reference router signs (`test/slack-relay.test.ts`).

## 0.49.0 — the request path is stable

Published 2026-11-30. Stability only; records name `schemaVersion` 0.49.0. No field changes.

- **Marked stable:** `quote-request`, `quote-response`, `provider-profile`, `mandate`, `signed-mandate`, and `deidentified-application`, joining `scenario`, `quote`, `application` and `document`. Each top-level field now has a description (FIELDS.md).
- **A commitment before 1.0** (VERSIONING.md): from this version, stable records only gain things in a minor version. Removing, renaming, tightening or changing the meaning of a stable field waits for a major version, and so do changes to the routes and operations that carry them. Experimental and under-review records can still change in any minor version.

## 0.48.0 — audit and examination

Published 2026-11-30. Additions; records name `schemaVersion` 0.48.0. Under review, like closing: indicative facts and dates, not a compliance determination.

- **Audit trail** (PROTOCOL.md section 9; schema `audit-entry`; `src/protocol/audit.ts`): a hash chain per lender of what happens on its applications, recorded by the router as it happens (shared, consents withdrawn, documents shared and fetched, credit pulled, status, locks, Closing Disclosures, changed circumstances, the closing, offers to beat) and by the lender for what it did outside the protocol (`record_compliance_event`: a Loan Estimate delivered, a notice of action taken sent, intent to proceed, deletion confirmed). Ids and hashes only, no personal data.
- **Compliance staff, not a new role:** the `finance:audit` scope lets a provider credential read the trail (`get_audit_trail`) and export for examiners, and nothing else. Every read is recorded.
- **Timelines** (`complianceTimeline`): indicative dates recomputed from the trail, each with its source, checked 2026-11-30: the Loan Estimate by the third business day (12 CFR 1026.19(e)(1)(iii)(A)), the notice of action taken within 30 days (12 CFR 1002.9(a)(1)(i)), records kept 25 months (12 CFR 1002.12(b)(1)), and deletion after a consent is withdrawn. Late or missing items come back as warnings.
- **Exam packages** (schema `exam-package`; `export_exam_package`, `buildExamPackage`, `verifyExamPackage`): for an examiner who asks, every entry in a period, signed with the lender's registry key (hybrid where it requires ML-DSA). The examiner checks the signature, the chain, and that the trail extends the lender's previous package. No regulator role: a regulator never connects (15 U.S.C. 6802(e)(8) lets the lender disclose to it).
- Not verified: what any particular state's examiners ask for, or in what format.

## 0.47.1 — the registry index goes hybrid

Published 2026-11-30. Patch; records name `schemaVersion` 0.47.1. No schema changes.

- The project's registry index is now cosigned with ML-DSA-65 (`index-pq-2026-11` in keys.json) as well as ES256 (`index-2026-11`). The ML-DSA key is marked `required` from 2026-11-30T03:09:10Z: an index published after that without its ML-DSA signature fails verification, and earlier indexes still verify.
- The ML-DSA seed is held in Doppler as `PFP_INDEX_PQ_SIGNING_KEY`, beside the ES256 key.

## 0.47.0 — offers to beat

Published 2026-11-29. Additions; records name `schemaVersion` 0.47.0.

- **Offers to beat** (PROTOCOL.md section 9; schemas `competing-offer-request`, `competing-offer-response`; operations `request_competing_offer`, `respond_competing_offer`, `get_competing_offer`): after one lender's Loan Estimate, the shopper asks a lender they chose to beat it. Not anonymous: the lender holds the shopper's application or receives it with the request, under the same consents, which name the Loan Estimate. Sent whole with its hash and issuer by default, or as figures only with the issuer withheld. Answered by the lender's own Loan Estimate, a revised quote, or a decline, by a deadline.
- **Loan Estimate figures and comparison** (`LoanEstimateFigures`, `compareLoanEstimates`): sections A to H with D, I and J computed, compared line by line, marking what the lender controls and flagging loans that don't compare.
- **Provider profiles** take `requestType: competing_offer`; events `competing_offer.requested` and `competing_offer.expired`.
- **Fix:** the registry index verifier now honors a key's `validFrom` and `validUntil` in keys.json, so marking an ML-DSA key required doesn't reject indexes published before it.

## 0.46.0 — post-quantum signatures

Published 2026-11-29. Additions; records name `schemaVersion` 0.46.0. Nothing changes for an ES256 signer.

- **ML-DSA keys** (FIPS 204, post-quantum): a record key's `jwk` can be an `AKP` JWK for `ML-DSA-44`, `ML-DSA-65` or `ML-DSA-87`, checked for its algorithm's key length. Signature headers name their algorithm, which must be the cited key's; format `jws` carries any supported algorithm, and `jws-es256` stays ES256 only.
- **Hybrid signatures:** published records, prequalification letters, wire instructions and the registry index take `cosignatures`, the same claims signed by other keys. Every signature must verify, by distinct keys, over one payload.
- **No downgrade:** a key marked `required` makes its algorithm mandatory while it's valid, so a hybrid record stripped of its ML-DSA signature fails. Records from before its `validFrom` are unaffected.
- **Registry index:** `scripts/make-index-key.ts --ml-dsa` makes a cosigning key (stored as a 32-byte seed in `PFP_INDEX_PQ_SIGNING_KEY`), and the deploy cosigns when it's set. The project's index isn't cosigned yet.
- **Mandates, passkeys, host attestations and webhooks stay ES256**: passkeys don't offer ML-DSA yet.
- **New dependency:** `@noble/post-quantum` 0.7.1 (MIT), a pure-JavaScript ML-DSA, because Cloudflare Workers and Node 22 can't verify ML-DSA natively; it interoperates with Bun's native ML-DSA in both directions (`test/quantum.test.ts`).
- Not verified: the IETF JOSE draft for ML-DSA (`AKP` keys) isn't final, and its key format could still change before it is.

## 0.45.0 — magic links count as a step-up

Published 2026-11-29. Addition; records name `schemaVersion` 0.45.0.

- `stepUp.method` adds `magic_link`: a fresh single-use sign-in link proves control of the inbox as an emailed code does. The spec says the sign-in itself is the step-up when it falls within the 15-minute window, so a shopper who signs in and shares straight away isn't prompted again.

## 0.44.0 — step-up authentication at the moment of sharing

Published 2026-11-29. Additions and loosening; records name `schemaVersion` 0.44.0.

- **Step-up evidence:** a host attestation can record a fresh authentication at the moment of consenting (`stepUp`: method and time).
- **The SSN rule, relaxed:** sharing an SSN or raw transactions, or a hard credit pull, now needs the person present and a step-up within 15 minutes before consenting (`STEP_UP_WINDOW_MINUTES`), instead of verification beyond email, which becomes recommended. The person-present requirement, which stops an agent sharing an SSN by itself, stays.
- **Lenders can ask for more, precisely:** `minimumAssurance` takes keys by kind of consent or by what's shared (`ssn`, `transactions`, `hard_pull`), and values `person_key`, or `{ verifiedAtLeast, stepUp }` for host-attested consents.
- **Agent-started shares:** the spec points to the OAuth step-up challenge (RFC 9470) for asking the person to re-authenticate.

## 0.43.0 — custody

Published 2026-11-29. Additions; records name `schemaVersion` 0.43.0.

- **Custody on investment products** (PROTOCOL.md section 9): the model (self-clearing, introducing broker with its clearing firm, bank custodian, fund direct, TreasuryDirect, digital-asset custodian), how assets are held, the SIPC member carrying the accounts, excess coverage, and securities lending; an introducing broker needs an active `clearing_agreement` (new relationship kind) with its clearing firm (`custodyIssues`).
- **Accounts and holdings:** `Account.custodianId` and `Holding.heldVia`.
- **De-identified applications carry exact ratios** (`ratios`: LTV, CLTV, DTI, housing DTI) computed before coarsening, and the spec says pricing uses the scenario's exact amounts, so rounding can't move a loan across a pricing threshold.

## 0.42.0 — what an integration needed

Published 2026-11-29. Additions and loosening; records name `schemaVersion` 0.42.0.

- **De-identified applications** (schema `deidentified-application`, `deidentificationIssues`): a full application's shape with nothing identifying, as a strict allowlist with coarsened figures and county-level location, riding on an anonymous quote request (`application`) and delivered with it.
- **Credit as a band or unknown:** `creditScore` can be `{ range }` or `{ unknown }` when self-reported. Screening decides a rule from a band only when the whole band is on one side (band-aware rule checks), and routing sends to lenders whose minimum it could meet.
- **Market estimates:** an estimate may carry a market `basis` (program and source) instead of a product; `productId` is required only for indicative and provider quotes.
- **Rating tiers:** a methodology dimension can define named `tiers` instead of a numeric scale, and a rating gives a `tier` or a `score`.
- **Public-record facts** (schema `public-record`): sourced facts about another institution, labeled as not its own, with the institution's own records taking precedence (`GET /v1/registry/institutions/{id}/facts`).
- **Host-vouched publishers:** `POST /v1/registry/publishers/vouched` (`signVouch`, `verifyVouch`); registrations and discovery show each publisher's `trust`.
- **Grouped consent alerts:** host-attested consents from one action (same session and screen) are announced together within a minute; texts give the count, not lender names.

## 0.41.0 — host-attested consents: passkeys offered, never required

Published 2026-11-29. Additions; records name `schemaVersion` 0.41.0.

- **Host-attested consents** (PROTOCOL.md section 6): a third mandate format, `host-attested-es256`, signed by the host as itself (`signHostAttested`), carrying the session, how the person was verified, when, whether they were present, and the sha256 of exactly what they were shown. It never claims to be the person's signature.
- **Assurance levels:** every verified mandate is `person_key` or `host_attested` (`verifyMandate` returns it, with the host's evidence).
- **Where more is required:** delegated actions (`intent`) need a person key; a person-present claim needs attested presence; SSN or raw-transaction sharing and hard credit pulls need the person present and verified beyond email (`attestationIssue`).
- **Lenders can require more:** `minimumAssurance` in a provider profile, per kind of consent.
- **Audit and alerts:** routers log every host-attested consent with its evidence (`consentRecord`) and tell the person at once on every channel. Routers accept attestations from listed hosts (`attestingHosts`). Manifests can list `host-attested-es256` among their mandate formats.

## 0.40.0 — insurance distribution: brokers, MGAs, wholesalers, networks

Published 2026-11-29. Additions; records name `schemaVersion` 0.40.0.

- **New parties:** institution kinds `insurance_broker`, `managing_general_agent`, `wholesale_broker`, `agency_network`; license types `insurance_broker`, `surplus_lines_broker`, `managing_general_agent`. The router accepts a broker's or MGA's own license type, or a producer license.
- **New relationships:** `delegated_authority` (carrier to MGA), `producer_agreement` (a sub-appointment), and `network_membership`, with scope `lines` and `authority` (quote, underwrite, bind).
- **Distribution chains** (PROTOCOL.md section 14): a quote response names its intermediaries (`chain`) between the principal (`onBehalfOf`) and itself; every hop must be active and cover the request (`chainIssues`), and binding needs bind authority throughout.
- **Whose side:** `provider.represents` (carrier or buyer); an insurance broker represents the buyer, and a producer representing the buyer discloses `compensation`.

## 0.39.0 — sign-in on bindings, and UCP identity linking

Published 2026-11-29. Additions and a fix; records name `schemaVersion` 0.39.0.

- **Bindings say whether they take sign-in** (`bindings[].auth`: `none`, `optional`, `required`). A binding that takes sign-in needs the manifest's `auth`.
- **UCP identity linking** (PROTOCOL.md section 1): when a binding takes sign-in, `ucpProfile` declares `dev.ucp.common.identity_linking` with a scope per PFP OAuth scope that gates each listed capability's credentialed operations (`ucpScopes`, e.g. `org.personalfinanceprotocol.finance.applications:apply`); open operations stay ungated. Platforms sign in through the publisher's own authorization server (RFC 9728, RFC 8414, authorization code with PKCE S256).
- **One UCP entry per transport,** preferring an endpoint where sign-in is optional, then an open one, then one that requires sign-in, since UCP defines neither a choice among entries nor per-endpoint sign-in. The recommended design is one endpoint per transport with sign-in optional.
- **Fix:** `ucpProfileIssues` rejected every `dev.ucp.*` capability, but businesses list UCP's own capabilities (identity linking among them); the schema-host binding is the real rule. Names and scopes may contain underscores, and identity-linking scopes must name capabilities the profile lists.

## 0.38.1 — personalfinanceprotocol.org is live

Published 2026-11-29. Infrastructure; records name `schemaVersion` 0.38.x.

- `https://personalfinanceprotocol.org` now serves the project's PFP manifest (`/.well-known/personal-finance.json`), its UCP profile (`/.well-known/ucp`), and the UCP documents under `/ucp/2026-08-25/` (capability schemas, OpenAPI, OpenRPC), directly with no redirects, as UCP's schema binding requires. Staging is `staging.personalfinanceprotocol.org`. Mail for the domain is unaffected.

## 0.38.0 — speaking UCP too

Published 2026-11-29. Additions; records name `schemaVersion` 0.38.0.

- **Declaring PFP in a UCP profile** (PROTOCOL.md section 1, `src/protocol/ucp.ts`), written against UCP 2026-08-25: PFP is the service `org.personalfinanceprotocol.finance` with a transport per binding, each capability is `org.personalfinanceprotocol.finance.<capability>`, keys are thumbprinted JWKs, and payment handlers are empty. `ucpProfile` builds it from a PFP manifest; `ucpProfileIssues` checks UCP's naming, https, schema-host binding, versions, and required members.
- **The UCP documents:** each capability's schema (its operations' requests and responses), the REST binding as OpenAPI 3.1, and the MCP binding as OpenRPC (`ucpDocuments`), for serving at `https://personalfinanceprotocol.org/ucp/2026-08-25/`, the host UCP binds the namespace to. The Worker serves them, the project's PFP manifest, and its UCP profile on that host once it's attached.
- **Manifests can name a UCP profile** (`ucp`).
- **Discovery's REST routes** move under the registry (`GET /registry/providers`, `POST /registry/products/search`), so `discover_products` no longer shares a route with `search_products`.

## 0.37.1 — security headers on the connector

Published 2026-11-29. A fix; records name `schemaVersion` 0.37.x.

- `/mcp` responses now send `strict-transport-security` and `x-content-type-options`, like every other API response. The connector was mounted beside the API's security middleware; it now has its own.

## 0.37.0 — the public connector

Published 2026-11-29. Additions; records name `schemaVersion` 0.37.0.

- **The public MCP connector** at `https://api.personalfinanceprotocol.org/mcp` (PROTOCOL.md section 11a): streamable HTTP with JSON responses, stateless, open, read-only. Tools: `find_lenders`, `discover_products`, `verify_letter`, `get_lender`, `get_record`, each calling the registry's own endpoints. Its server instructions say listings aren't endorsements or ranked, screening isn't approval or a quote, lenders are named with NMLS ids, and scenarios stay anonymous. It sends nothing to lenders. Rate-limited per address (120 a minute; namespaces 8105 production, 8106 staging).
- **Wording:** the publisher role is "a shopping service for personal finance products, or a registry".

## 0.36.0 — passkeys, key bindings, MCP, and minimal manifests

Published 2026-11-29. Additions and loosening; records name `schemaVersion` 0.36.0.

- **Passkey mandates** (PROTOCOL.md section 6): a second mandate format, `webauthn-es256`, for people without a wallet. The canonical claims' sha256 is the WebAuthn challenge; verification checks the challenge, the allowed origins, the relying party, user presence and (for person-present mandates) user verification, and the signature. `SignedMandate` is now `jws-es256 | webauthn-es256`; institutions' signatures (letters, wires, evidence, bindings) stay JWS (`JwsMandate`). `canonicalJson`, `mandateChallenge`; a software authenticator for tests (`signMandateWithPasskey`).
- **Person-key bindings** (schema `person-key-binding`): the enroller's signed, revocable statement that a key speaks for a person and household, with the relying party, allowed origins, and identity check. The router checks mandates against configured keys plus live bindings, refuses a key bound to someone else, and tells the person at once on every channel when a key is added or removed (`registerKeyBinding`). Not published to a public registry.
- **The MCP binding** (section 3): over MCP a user-delegated OAuth bearer stands in for Agent-Id and request signing; state-changing tools take a required `idempotencyKey` argument (`mcpTools`), and mandates are still required. `callIssues` states what a call needs per transport.
- **Search and estimates are open**, signed out, as the anonymous tier always intended.
- **Minimal manifests:** `auth`, `mandates`, and `requestSigning` are required only when a listed capability needs them, so a publisher listing products and estimates needs none.
- **Wording:** the publisher role is "a comparison or shopping service, or a registry".

## 0.35.0 — watches, for any product

Published 2026-11-29. Additions; records name `schemaVersion` 0.35.0.

- **Watches** (PROTOCOL.md section 9, schema `watch`): a threshold on a metric in the right direction for the scenario's family (rate, APR, payment, points below; APY above; premium below), narrowed by products, providers, or program; or eligibility. Channels, immediate or daily digest, once or ongoing, quiet hours, at most a year. The `watches` capability now has its operations: `create_watch`, `update_watch`, `observe_prices`.
- **Price observations** (schema `price-observation`) from whoever prices (estimates, quotes, rate sheets), checked against the watches they name; daily watches keep the best seen for one digest a day.
- **Alerts say what they are:** the figure, the provider with its NMLS id, the date, that an estimate or published rate is not a quote, and whether the provider is affiliated with the publisher; with a link to manage the watch. Texts respect STOP and quiet hours; the shopper's own agent gets `watch.triggered`.
- **Eligibility watches** are re-checked when products change (`updateProducts`) and alert when a product stops ruling the scenario out, saying a lender may still need details and that eligibility isn't approval.

## 0.34.0 — closing (under review), and wire instructions anyone can check

Published 2026-11-29. Additions; records name `schemaVersion` 0.34.0.

- **A new stability, `under_review`** (VERSIONING.md): facts and indicative dates in an area with legal consequences, pending legal review, changeable in any version, never a compliance determination. The closing schemas carry it.
- **Closing Disclosures** (schema `closing-disclosure`): versions, delivery (electronic under E-SIGN consent), terms, fees by section and tolerance, cash to close, and revision reasons; APR inaccuracy, a product change, or an added prepayment penalty restart the wait.
- **Changed circumstances** (schema `changed-circumstance`), with the six reasons of 1026.19(e)(3)(iv) and the revised Loan Estimate's delivery.
- **The closing** (schema `closing`): scheduled, rescheduled, completed, cancelled; in person or remote online notarization; consummation, rescission notice, funding, disbursement; scheduling, closing and funding become milestones.
- **Indicative TRID facts** (`closingView`): specific business days under 1026.2(a)(6) with the legal public holidays (`legalPublicHolidays`, `addSpecificBusinessDays`), the mailbox rule (`receivedOn`), the earliest consummation the waits allow (`earliestConsummation`), warnings for an early closing and a revised Loan Estimate after the Closing Disclosure, tolerance cures (`toleranceCure`), and when rescission ends (`rescissionEnds`). Checked against Regulation Z and its commentary on 2026-11-29, including the commentary's own rescission example.
- **Wire instructions anyone can check** (schema `wire-instructions`): only from the settlement agent, escrow officer or closing attorney, signed with its institution's key, routing numbers checksummed, expiring; buyers are told with a reminder to confirm by phone, and a change of account is sent at once, on every channel, as a warning. `signWireInstructions`, `verifyWireInstructions`.
- New capability `closing` and its operations, with access rules.

## 0.33.0 — underwriting

Published 2026-11-29. Additions; records name `schemaVersion` 0.33.0.

- **Application status milestones** (PROTOCOL.md section 9): `processing`, `submitted_to_underwriting`, `suspended`, `resubmitted`, `clear_to_close`, `closing_scheduled`, `funded`, beside the existing ones. Reported by the provider (`updateApplicationStatus`); the key ones become transaction milestones, visible to granted participants, and the borrowers are told (`application.status_changed`).
- **Credit reports** (schema `credit-report`) under each borrower's `credit_authorization` (`authorizeCredit`): soft or hard, bureaus, report type, the vendor reference, scores. A pull needs every person's covering authorization; withdrawing one stops further pulls and tells the provider. The household lists every pull (`creditInquiries`).
- **Verifications** (schema `verification`): income, employment, assets, identity; method and result, discrepancies included.
- **Automated underwriting findings** (schema `underwriting-findings`): DU, LPA, GUS, FHA TOTAL Scorecard, or other; numbered runs, recommendation, conditions. Conditions gain `source`, pointing back to the finding that raised them (`conditionSourceIssues`).
- **Appraisal** (schema `appraisal`): kinds including a waiver, statuses, value, the right-to-a-copy notice, the borrowers' copy (electronic only under E-SIGN consent), and any timing waiver, per Regulation B 12 CFR 1002.14; ordering and receipt are milestones. `appraisalCopyDue` gives an indicative due date.
- **Rate lock lifecycle** (schema `rate-lock`): extensions, float-downs, relocks, expiry, cancellation; a change that costs the borrower or changes the rate needs their new `lock_change` mandate with exactly those terms.
- **The borrowers' view** of underwriting (`underwritingView`): status and history, credit pulls, verifications, findings, the appraisal and their copy, and the lock's history.
- New capability `underwriting` and its operations, with access rules.

## 0.32.0 — transaction parties, and discovery

Published 2026-11-29. Additions and fixes; records name `schemaVersion` 0.32.0.

- **Transactions** (PROTOCOL.md section 11c, schema `purchase-transaction`): a purchase or refinance with buyers (and whether each borrows), sellers, the property, the contract, the prequalification and application, milestones, and parties: buyer's and listing agents, settlement agent, escrow officer, closing attorney, title insurer, appraiser, lender, and more.
- **Participants:** a new access role for parties who aren't shoppers or providers. Buyers grant scoped access (`milestones`, `letters`, `contract`, `documents`) with a new `participant_access` mandate; documents need every data subject's grant. Participants get a link, see only their scopes, and fetch granted documents through the holder, logged. Withdrawal ends access.
- **Institutions and licenses:** new kinds `real_estate_brokerage`, `title_company`, `escrow_company`, `law_firm`, `appraisal_management_company`; new license types for real estate brokers and salespeople, title insurance agents, escrow agents, appraisers, AMCs, and attorneys, with their sources.
- **Discovery** (PROTOCOL.md section 9): profiles accept `prequalification` and `preapproval` request types and list `features` (letters, native signatures and accepted signing services, shared documents, participants). The registry finds providers (`GET /v1/registry/providers`, by request type, vertical, state, amount, score, purpose, feature) and products a scenario qualifies for (`POST /v1/registry/products/search`, screened with reasons, eligible first).
- **Every operation is now in the protocol's operation list** (REST, MCP tools, access rules): discovery, notifications, prequalification and letters, signatures, shared documents, and transactions had router functions but no operations. New capabilities `discovery`, `notifications`, `prequalification`, `signatures`, `documents`, `transactions`; new scopes `finance:sign` and `finance:participate`.
- **Fix: provider profiles and licenses couldn't be published to a registry,** having no `id`. They're filed under `<institutionId>/profile` and by holder, state, type, and number (`recordIdOf`), and a profile's top-level `version` now orders its revisions.

## 0.31.0 — prequalification, preapproval, and letters anyone can check

Published 2026-11-29. Additions; records name `schemaVersion` 0.31.0.

- **Prequalification and preapproval** (PROTOCOL.md section 9, schema `prequalification`): asked for with each borrower's data-sharing consent (`prequalificationId`) and their own `credit_authorization` (a new mandate: soft or hard pull, for prequalification, preapproval, or an application; hard needs the person present). The result says its level, what it rests on (credit check, verified income, assets and employment, automated underwriting), the ceiling, programs, assumptions, conditions, and expiry. A preapproval needs a credit report and verified income; it's issued at the level asked or lower and can't claim an unauthorized pull. Providers can withdraw it.
- **Letters for an offer** (schema `prequal-letter`): for one property (or to be determined) at an offer price up to the ceiling, signed by the provider with a key its domain lists, or by its managed host when the manifest sets `host.letters`. `signLetter`, `verifyLetter`, and `letterFitsIssues`.
- **Anyone can check a letter** at `POST /v1/registry/letters/verify`, against the lender's registered keys; figures are echoed only for a valid letter.
- New events: `prequalification.requested` and `letter.requested` for providers; `prequalification.issued` and `letter.issued` for shoppers.

## 0.30.0 — shared documents

Published 2026-11-29. Additions; records name `schemaVersion` 0.30.0.

- **Shared documents** (PROTOCOL.md section 11): a shopper keeps documents with a holder, such as the 1003 they built with it, and grants a provider access to specific ones. Data-sharing consents name documents by id (`documents.ids`, beside `kinds`); a document holding several people's data needs each of their consents, given in person. The provider gets `documents.shared` with a link per document (never the bytes or where they're stored), fetches each through the holder, and every fetch is logged for the shopper (`fetchDocument`, `documentAccessLog`).
- **Versions:** `document.version` and `supersedes`. A new version of a shared document goes to providers whose grant asked for updates (`documents.updates: share`), with `document.updated`; they keep the earlier version.
- **Withdrawal and expiry end access;** the provider gets `consent.revoked` (kind `documents`) with the documents and when to delete them.
- **Documents:** new kind `loan_application` (the 1003), `people` (whose personal data it holds), and `contentType`.
- New routable events `documents.shared` and `document.updated`.

## 0.29.0 — signing evidence you can trust, and decline scope left to counsel

Published 2026-11-29. Breaking for signature requests and evidence (see below); records name `schemaVersion` 0.29.0.

- **Evidence is signed by the signing service** (`signature`, a JWS over its canonical hash, made with `signEvidence`), and the router checks it against the keys each service lists at its domain (`signingServices`). Before, whoever passed evidence to the router could forge it.
- **Evidence reports its outcome:** `completed`, `declined`, `voided`, or `expired` (with `endedAt`, replacing `completedAt`), with per-signer `declinedAt`, `declineReason` and `esignWithdrawnAt`. Declined evidence applies its declines and withdrawals; voided and expired end the request. Sealed hashes are only for completed envelopes.
- **Test records:** `test` on signature requests and evidence. Test evidence completes only a test request, and isn't a legal record.
- **What a decline ends is the provider's call** (breaking): every signature request states `onDecline` (`ends_for_all` or `ends_for_signer`), with no default. `declined` becomes `declines` (one per signer). Under `ends_for_signer` the request goes on for the others and completes listing who declined; `signature.declined` says `endsFor`.
- **Standing E-SIGN consent:** a signing service may honor a person's standing `esign_consent` (named in evidence as `consentMandateId`) instead of collecting its own; the router accepts it only while it's valid and covers the request. Consents can be limited to kinds of record (`records`).
- **The disclosure's text can be checked:** `esignDisclosure.url`, and the hash is defined over its UTF-8 bytes with LF line endings and no byte-order mark.
- **The spec says a signer's `personId` in evidence is the requester's assertion;** only a native signature ties a signature to the person's own key.
- **Registry:** `GET /v1/registry/publishers` lists registered publishers.

## 0.28.0 — the registry, running

Published 2026-11-29. Additions; records name `schemaVersion` 0.28.0.

- **The project's registry** at `api.personalfinanceprotocol.org/v1/registry`: lenders register (the registry fetches the manifest from their domain or manifest host, which proves it, and keeps its keys and managed host), publish signed records, and anyone reads the latest or any revision, a record's history, a publisher's registration, lists by publisher and kind, and a full NDJSON snapshot for mirrors. It hosts financing, deposit and insurance products, provider profiles, institutions and licenses, under CC BY 4.0, which publishers accept when registering.
- **Storage in R2** under `published/`: each signed record stored once, named by its hash; an append-only revision list per record id, written with an etag condition so concurrent publishes can't lose a revision; publisher registrations; namespace bindings.
- **A namespace belongs to the first domain that proves it,** closing a gap where any domain could publish under another's namespace.
- **The manifest is fetched again** when the registry's copy is over an hour old, so key rotation and ended host grants take effect; a copy under a day old is used while the domain is unreachable.
- **The signature is the credential** for publishing, with a per-address rate limit (60 a minute).
- **ES256 everywhere through one helper** (`src/protocol/es256.ts`): signatures are made and checked in DER and converted to and from JWS's raw r||s form, because Cloudflare Workers' node:crypto rejects a key object with `dsaEncoding: "ieee-p1363"`. Verified in the Workers runtime. Signatures are unchanged on the wire.
- `checkPublish` and `nextRevision` are exported from the reference registry, so any registry can reuse its checks with its own storage.

## 0.27.0 — paper requests and fuller signing evidence

Published 2026-11-29. Additions only; records name `schemaVersion` 0.27.0.

- **Wanting paper ends E-SIGN consent:** a signer who declines because they want paper has the withdrawal recorded by the signing service (`declined.esignWithdrawnAt` on the signature request; `declineSignature` takes it). Their E-SIGN consents with that provider end, the provider gets `consent.revoked` (kind `esign`, source `signing_service`) beside `signature.declined`, and they can't sign or receive records electronically from that provider until they consent again.
- **Signature evidence** carries each document's `uploadedSha256` (checked against the request's when both give it) and the seal's `sealedAt`.

## 0.26.0 — signatures, E-SIGN, and Loan Estimate delivery

Published 2026-11-29. Additions; records name `schemaVersion` 0.26.0.

- **Signature requests** (PROTOCOL.md section 13b, schema `signature-request`): a provider asks borrowers to sign documents, each bound by its pre-signing hash (with the uploaded file's hash and what preparation changed), with signers and roles, parallel or sequential order, copies, and fields (signature, initials, date signed, text, checkbox, attachment) placed as page fractions. For an application, only a provider it was shared with can send one, and signing borrowers must be its applicants. Signers are told on their notification channels (`signature.requested`).
- **E-SIGN consent** (`esign_consent` mandate): per person and provider, for a disclosure named by version and hash, with the access demonstration E-SIGN requires (15 U.S.C. 7001(c)(1)(C)(ii)), scoped to one request, one application, or the provider. Withdrawn explicitly with a signed revocation; the provider is told.
- **Native signatures** (`document_signature` mandate): the person's key over a document's pre-signing hash, naming the fields filled. Required fields, field ownership, the document version, E-SIGN consent, and sequential order are checked.
- **Evidence from any signing service** (schema `signature-evidence`): pre-signing and sealed hashes, preparation, signer authentication, consent and signing times, native signatures, attachment hashes, the seal, and the audit trail's hash-chain head, checked against the request.
- **Completion, declining, voiding, expiry:** providers get `documents.signed` (native signatures or evidence) and `signature.declined`, both routable.
- **Loan Estimates:** `loanEstimate.delivery` (`electronic`, `mail`, `in_person`); electronic delivery names its E-SIGN consents. A forwarded Loan Estimate is recorded as a `loan_estimate` document when the router's document reader (`readDocument`) recognizes it, its figures come from the document, and from a verified lender holding the household's application it's tied to that application. Forwarded documents are now `{ ref, kind }`.

## 0.25.0 — the shopper's side, coborrowers, and sign-in

Published 2026-11-29. Breaking for mandates (see below); records name `schemaVersion` 0.25.0.

- **Notifications to borrowers** (PROTOCOL.md section 13a, schema `shopper-notifications`): each borrower on a request lists their own channels: several emails, text numbers (each with the time they consented to texts), and a webhook to their own agent (Poppy or any other), signed with the router's delivery key and retried. Events: a new quote, a lender needing information, a decline, the deadline an hour away, expiry, closing, and a forward arriving. Messages carry a summary (quote count, lowest rate and its APR) and a per-person link that can't be used as a lender's. Texts are throttled (one per 15 minutes by default, with the latest summary; urgent events aren't held), wait out quiet hours in the person's time zone, and stop on `STOP` for every text the router sends that number, providers' included; `START` resumes. Held by the router, never sent to providers.
- **Forwarded quotes** (schema `forwarded-quote`): each borrower gets a forwarding address per request; an email (or a text or screenshot from their number) from one of their listed addresses is read for rate, APR, points and lock, with attachments kept. The lender is named only when the original email's DKIM domain matches an institution's domain or manifest host; otherwise it's unverified. It joins the comparison, labeled as forwarded, once a borrower confirms what was read.
- **People have names and contacts:** `name`, and `contacts` (emails and E.164 phones, several of each, with labels, a preferred flag, verification time, and per-number text consent with the wording's hash). New `Phone` and `ContactPoint`.
- **Contact release is typed** (schema `contact-release`): each person released, with their role, name, contacts (preferred ones, numbers cleared for texts) and how they prefer to be reached. `releaseContact` takes a consent from each person released.
- **Coborrowers sign for themselves (breaking):** every mandate names the person who signed it (`personId`, required). A person's key can be bound to them and their household (`PersonKey`), and a mandate naming anyone else is refused. Applications list `applicants` (one primary; coborrowers, cosigners, guarantors); sharing needs each applicant's own consent, and with several, each consent's `jointWith` names the others, recording the intent to apply jointly at application (Regulation B comment 7(d)(1)-3). Only the person who gave a consent can withdraw it.
- **Sign-in:** the manifest's `auth.issuer` names any OAuth 2.1 authorization server whose tokens the publisher accepts. Poppy and other approval flows carry the PFP mandate, which stays what providers verify (PROTOCOL.md section 6; docs/poppy-extension.md section 8).

## 0.24.0 — key rotation and revocation

Published 2026-11-29. Additions only; records name `schemaVersion` 0.24.0.

- **Record keys have validity windows:** `validFrom`, `validUntil`, and `compromised` (which needs `validUntil`, the time the key may have leaked from) on every key in `recordKeys`, `deliveryKeys`, and a managed host's `keys`. Rotating means adding a new key and retiring the old one with `validUntil`, keeping it listed.
- **Records are judged by a trusted time:** a registry checks the key was valid when it receives a record and refuses one dated in the future, so a backdated `publishedAt` doesn't get past a retired or leaked key. Mirrors check each revision as of when the registry received it, with the new `ReferenceRegistry.verifySnapshot`, so retiring or revoking a key doesn't undo what was received while it was valid. `verifyRecord` and `verifyPublished` take the time to judge at.
- **A managed host's grant can end with `validUntil`,** which keeps what the host signed before verifiable. Removing the host still ends it too.

## 0.23.0 — managed hosting

Published 2026-11-28. Additions only; records name `schemaVersion` 0.23.0.

- **Managed hosting (PROTOCOL.md section 11b):** a provider can have a managed host serve its manifest, profile and records and receive its deliveries, on a subdomain of its own domain.
  - **`manifestHost`** on an institution record: the domain or a subdomain of it (such as one pointed at a host) where its manifest is served. Routers and registries fetch the manifest there; a host's own subdomain (`lender.host.example`) proves nothing about the provider.
  - **`host`** in the manifest: the host's name, domain, keys, and the record kinds it may sign for the provider. It can't sign the `institution` record, and its key ids can't reuse the provider's. A provider may rely on its host alone, with no keys of its own.
  - **`host`** on a published record: set when the host signed it, so every record shows who signed for whom. Registries, routers and mirrors check it with the new `verifyPublished`: a host-signed record must name the host the manifest names, be a kind it may sign, and verify against its keys; one without `host` must verify against the provider's own keys.
  - **Revocation:** removing the host from the manifest ends it. Revisions it signed before stay in the history.
  - **Acting only for the provider:** a host that also lends, brokers, ranks or routes keeps hosted providers' requests apart from that business and says so in its hosting terms.

## 0.22.0 — seller concessions, and review fixes

Published 2026-11-28. Additions and fixes; records name `schemaVersion` 0.22.0.

- **Seller concessions above a limit come off the price:** `collateral[kind=real_property].maxConcessionPct` and `concessionBasis` (`value_basis`, the default, or `purchase_price`), and a `maxConcessionPct` cap rules can narrow (tiers by LTV). On a purchase, interested-party contributions (`sellerConcessionPct`) above the limit are deducted from the price before LTV and CLTV are measured, in base checks and in rules; new advisory message `eligibility.concessions_reduce_price`. The cap never rules a loan out by itself, and a guideline comparison shows a product's concession limit against the guideline's.
- **Guidelines:** Fannie Mae DU gains financing-concession limits (B3-4.1-02: 3% above 90% LTV/CLTV, 6% from 75.01% to 90%, 9% at 75% or less, 2% for investment properties). FHA 203(b) gains 6% of the sales price, with excess an inducement to purchase (4000.1 II.A.4.d.iii(G) and (H)). USDA gains its 6% limit (HB-1-3555 6.2 C), as an ineligible rule, since the handbook states a limit rather than a price reduction.
- **Fixes from a review of v0.14.0 to v0.21.0:**
  - A product with a Chapter 11 waiting period crashed screening: new field `monthsSinceBankruptcyCh11`, and a test that every credit event has a field.
  - HUD area lookups with a county subdivision outside New England found nothing; they now fall back to the whole county (the library, `/v1/ami`, `/v1/income-limit`).
  - The guideline comparison never tried the values a `ne`/`not_in` rule excludes on a free-text field (an IRRRL guideline's "first lien is VA"); it now tries `(other)` too. It also reads a guideline's own unit limit, and no longer reports "the product doesn't lend here" past a limit the guideline doesn't state.
  - An adjustment moved from a product's inclusive maximum kept a looser rule's exclusive flag, refusing a loan exactly at the moved limit.
  - `/v1/guidelines/:id/cell` now applies adjust rules to the caps it reports and lists the adjustments and each rule's `adjust`.
  - When the VA guaranty can't be worked out, screening asks for the county too, not the computed guaranty.
  - A housing-history window with no field of its own (36 months) accepts a count the caller supplies.
  - A HELOC with a fixed-rate lock option no longer refuses a shopper who wants a fixed rate.
  - Guideline rules, like product rules, reject `adjust` on a rule that isn't an adjust rule. The compare endpoint's body limit counts bytes.
- **Not changed:** households of more than eight people still get `limit_unknown` under a HUD income limit; HUD extends its limits by formula, which isn't cited here yet.

## 0.21.0 — non-QM and DSCR terms

Published 2026-11-28. Additions only; records name `schemaVersion` 0.21.0.

- **Adjust rules:** `effect: "adjust"` with `adjust: { maxLtv: -10 }` moves the limit that would otherwise apply (the tightest cap, or the product's own maximum) by percentage points, for terms such as "10% lower LTV for an unleased refinance" or "5% lower in a declining market". Adjustments add up; they can only lower a limit. Screening and `compareRules` apply them, and `Evaluation.adjustments` reports them.
- **Two caps:** `minReservesMonths` (against `reservesMonths`) and `maxCashOutCents` (against the new `cashOutCents`), for reserves tiered by loan amount and cash-out limits by LTV.
- **Fields and scenario values:** `rentalType` (`long_term_lease`, `unleased`, `short_term`), `dscr` on scenarios, `firstTimeInvestor`, `interestOnly`, `cashOutCents`, `seasoningMonths` (since the last mortgage transaction), `monthsOnTitle`, `monthsSinceListedForSale`, `borrowerCount`, `businessOwnershipPct`, `ownFundsPct`, `sellerConcessionPct`, `squareFeet`, `acres`, and `decliningMarket` on a property, `grossResidualIncomeCents`, and 120-day lates over 36 months.
- **A lender's own residual income table:** `residualIncome: { ref: "table", byHouseholdSizeCents, perAdditionalPersonCents, atOrAboveDti }`, on gross income less total debt, beside VA's.
- **Screening checks terms products already declared but nothing read:** `borrower.creditEvents` (waiting periods, now for every event type plus `bankruptcy` and `major`), `borrower.housingHistoryMaxLates`, and `borrower.reservesMonths`, against the scenario's credit history and reserves. A product without an interest-only option refuses a shopper who wants one. New messages `eligibility.credit_event_too_recent`, `housing_history_not_met`, `reserves_below_min`, `interest_only_not_offered`.
- **An example DSCR product** (`dscrInvestor`, a fictional lender) using all of it: short-term rentals at 70% LTV with a DSCR of 1.00, unleased refinances 10% lower, declining markets 5% lower, first-time investor limits, non-permanent resident limits, CLTV tiers for two to four units and condos, cash-out seasoning, title, and amount limits, reserves by loan amount, and the property size limits, with screening fixtures for each.

## 0.20.0 — credit history

Published 2026-11-28. Records name `schemaVersion` 0.20.0. One breaking change, marked.

- **Credit history on scenarios** (`creditHistory`): each late housing payment (`daysLate` 30, 60, 90, or 120; `monthsAgo`; `mortgage` or `rent`) and each credit event (`bankruptcy_ch7`, `_ch11`, `_ch13`, `foreclosure`, `short_sale`, `deed_in_lieu`, `mortgage_charge_off`, `loan_modification`, `forbearance`, `notice_of_default`) with the months since the date guidelines measure from. An empty list says there are none.
- **Field-dictionary counts and waiting periods derived from it:** `housingLates30In12` and `mortgageLates30In12` (and 30-in-24, 60-in-12, 60-in-24, 90-in-24, 120-in-12), counting a later payment in each earlier band; `monthsSinceCreditEvent` (major events), `monthsSinceBankruptcy` (any chapter), one per event type (`monthsSinceForeclosure` and the rest), 1200 when none is reported; `bankruptciesIn84`; and `creditEventCount`. So "0x30x12", "1x30x12", "seven years since any derogatory event", or "five years after more than one bankruptcy" are ordinary rules.
- **Breaking:** the field `creditEventMonths` is removed; use `monthsSinceCreditEvent`, which is derived from the credit history.
- **FHA's waiting periods and late payments** in `pfp:fha-203b`: two years after a Chapter 7 discharge, three after a foreclosure, deed-in-lieu, or short sale (II.A.5.a.iii), and TOTAL's downgrade to manual underwriting for three 30-day mortgage lates in 12 months, a 60 and a 30, or one over 90 (II.A.4.b.iii(K)). Exceptions for extenuating circumstances aren't modeled. **VA:** no Chapter 7 discharge within 12 months (Chapter 4, Topic 7.b).
- The example products use them: the jumbo product requires 0x30x12 and seven years since any major event, the non-QM bank statement product 1x30x12, four years, and five after more than one bankruptcy, and the FHA product follows FHA's.
- **`compareRules` compares independent groups of rules separately:** cap rules with the rules that limit the same thing, and ineligibility rules with those testing the same fields (each group also applying a side's other ineligibility rules on fields it already tests). A waiting period no longer multiplies the LTV matrix's combinations, and identical regions from different groups are reported once.
- **USDA's maximum loan and income limit,** from the consolidated HB-1-3555 (signed 2026-03-02): 100% LTV, more only by a financed guarantee fee (7.2), and the income limit as a rule on a new lookup field, `usdaIncomeEligible`, since the handbook points lenders to USDA's eligibility site rather than stating a formula (9.2, Appendix 5).

## 0.19.0 — USDA and VA entitlement

Published 2026-11-28. Additions only; records name `schemaVersion` 0.19.0.

- **USDA guideline** (`pfp:usda-guaranteed`), from HB-1-3555 Chapters 10 (revised 2025-08-05) and 11 (revised 2025-11-25) and a 2024 draft of Chapter 12: no minimum score (GUS decides), the middle of three scores, no DTI limit for a GUS accept, 41% total debt for manual underwriting and up to 44% with a waiver at a 680 score, the borrower's principal residence (a 2024 draft of Chapter 8), a single family dwelling, and an eligible rural area. Not yet covered: the income limit, loan purposes, and maximum loan and LTV (Chapters 6 and 9). The housing ratio and compensating factors aren't modeled.
- **`usdaEligibleArea`**: whether the property is in a USDA-eligible rural area, a lookup the caller makes on USDA's map.
- **VA entitlement:** the field `vaEntitlementUsedCents` (entitlement in use and not restored; 0 for full) and the derived `vaAvailableGuarantyCents` (Pamphlet 26-7, Chapter 3, Topic 4): Table 3 for full entitlement (25% of the loan above $144,000), and for partial entitlement 25% of the county's one-unit conforming limit less the entitlement in use (above $144,000) or $36,000 less it (at or below), never below zero or above what full entitlement gives. Checked against the chapter's examples ($107,500; nothing). `pfp:va` gains the rule that a Veteran with no guaranty available can't use the benefit.
- **`vaGuarantyCoverage`** qualifier: a lender's or investor's requirement that the guaranty plus the down payment cover a share of the loan (commonly 25%). Screening says how far short a loan falls. The example VA product requires 25%.
- **VA's 5% residual reduction** for active duty or retired service members (`vaResidualReduction`), asked for only when it would change the answer.
- A derived field can name the inputs to ask for when it can't be derived (`askFor`), so screening asks for the Veteran's entitlement in use rather than the guaranty it computes.

## 0.18.0 — VA

Published 2026-11-28. Additions only; records name `schemaVersion` 0.18.0.

- **VA guideline** (`pfp:va`), from VA Pamphlet 26-7 Chapters 3 (2026-07-08), 4 (2026-08-25), and 6 (2026-07-09), each term cited: an eligible Veteran, no minimum score, purchases and Type I and II cash-out refinances, the Veteran's home, one to four units, 100% LTV (purchases may add the funding fee and up to $6,000 of energy improvements), no maximum dollar amount, DTI as a guide with no limit, residual income at VA's table and 120% of it above 41% DTI, and no refinance of a property with no lien. Not modeled, as the notes say: entitlement and partial-entitlement down payments, the 90% Type I fixed-to-ARM limit, and the 5% residual reduction for service members.
- **VA IRRRL guideline** (`pfp:va-irrrl`): refinancing an existing VA loan only, any prior occupancy, and no underwriting, appraisal, LTV, or dollar limit. The lower-rate and lower-payment tests aren't modeled.
- The example VA product follows `pfp:va`, with a 620 floor and a 60% DTI cap as its overlays.
- **VA residual income** (`pfp:va-residual-income-2026`), from VA Pamphlet 26-7, Chapter 4 (version of 2026-08-25), Topic 9.e: the monthly guideline by state (through VA's four regions), family size 1 to 7, and loan amount ($79,999 and below, or $80,000 and above). `scripts/build-limit-tables.ts` reads Tables 9 to 11 from the saved chapter, checks their layout and that the region key covers the 50 states, DC, and Puerto Rico once each, and checks the chapter's two worked examples ($990 for a family of 3 in Arizona at $400,000; $1,199 for a family of 8 in Georgia at $150,000). Not modeled: the 5% reduction for active duty or retired service members. Federal, so in the public distribution.
- **Limit tables** gain the limit `va_residual_income`, keyed by `state_household_loan_band` (`IL-4-80kplus`); `lookupLimit` takes `state` and `loanAmountCents`.
- **`residualIncome` qualifier** on financing products: monthly residual income at least `minPctOfGuideline` of VA's table (default 100), and optionally a higher percentage above a DTI (`aboveDti`, VA's 120% above 41%). Screening counts family members up to seven, as VA does. New field and scenario value `residualIncomeCents`.
- An example VA product (`vaPurchase`, a fictional lender) with VA's residual income test.

## 0.17.0 — FHA

Published 2026-11-28. Additions only; records name `schemaVersion` 0.17.0.

- **Scenario and field-dictionary additions** for rules that depend on the transaction: `underwritingMethod` (`automated` or `manual`), `identityOfInterest`, `occupiedMonths`, and on `borrower`, `nonOccupant` and `nonOccupantFamily` (fields `nonOccupantBorrower`, `nonOccupantFamily`).
- **More of FHA in `pfp:fha-203b`:** no DTI limit for a loan TOTAL Mortgage Scorecard accepts (its chapter, II.A.4, sets none), 50% for manual underwriting and 43% below a 580 score, 85% for identity-of-interest and tenant-landlord purchases (II.A.2.b.ii(A)), 75% with a non-occupying borrower who isn't family or on two to four units (II.A.2.b.ii(B)), and 85% for a rate and term refinance occupied under 12 months (II.A.8.d.vi(B)(2)). A `purposes` term limits it to purchases and cash-out and rate and term refinances. Still not modeled, as the notes say: compensating factors and the housing ratio, HUD's identity-of-interest exceptions, and secondary residences by FHA approval.
- **FHA streamline guideline** (`pfp:fha-streamline`, II.A.8.d.vi(C)): refinancing an existing FHA-insured first mortgage only (`firstLienType`), any occupancy, and no score floor for a non-credit-qualifying streamline, no LTV or CLTV limit, and no county limit.
- The example FHA product states the new limits as a lender would ("ineligible above 85% when an identity-of-interest purchase"), so screening asks about them only at LTVs where they matter.
- **`compareRules` groups each difference on its own:** a combination where both LTV and DTI differ joins the LTV region and the DTI region, so regions stay whole. The FHA product reads as three lines: its 640 floor, and its 43% DTI against no limit (automated) and 50% (manual).

- **FHA guideline** (`pfp:fha-203b`), from HUD Handbook 4000.1 Update 18 (last revised 2026-08-12), each term and rule cited to its section: a Minimum Decision Credit Score of 500 (the median of three, the lowest across borrowers), 96.5% LTV for purchases, 97.75% for rate and term refinances, 80% LTV and CLTV for cash-out, 90% LTV and 43% DTI below a 580 score, principal residences of one to four units, 50% DTI at most for manual underwriting, and FHA's county limit (`county_fha`). Not modeled, as the notes say: compensating factors, secondary residences by FHA approval, 85% refinances occupied under 12 months, streamline refinances, and ratios for loans TOTAL Mortgage Scorecard accepts. A federal publication, so the weekly refresh downloads the handbook.
- The example FHA product (`fhaPurchase`) follows it, `basedOn` the FHA guideline, with two overlays: a 640 floor and 43% DTI. It no longer allows second homes and investment property.
- **`compareRules`:** a cap on a field the rules test is compared even when no rule names it (a product's 640 floor beside the rules' 580), each side's own limit is among the values tried, a cap the guideline has no term for is skipped rather than read as unlimited, and runs of numbers read as ranges ("creditScore 500 to 639", "640 and up", "units 2 to 4").
- **Example products follow Fannie Mae's DU matrix:** `wholesaleConforming`, `highBalance`, and `conventionalWithOverlay` carry its LTV rules in place of the single investment cash-out cap, stated as a fixed-rate product would: "ineligible above 95% LTV" where the guideline caps at 95%, so screening asks whether a borrower is a first-time buyer only when the answer can matter. `conventionalWithOverlay` now names `pfp:fannie-mae-conventional-du` in `basedOn` and has three overlays: a 620 score floor, 45% DTI, and 85% LTV on two to four units. Compared with the guideline, it shows exactly those, its fixed rate, and nothing else.
- **`compareRules` recognizes equivalent rules:** an ineligible rule bounded by a capped field ("ineligible when a purchase, LTV over 95, and not a first-time buyer") is compared as the cap it amounts to ("LTV at most 95 when a purchase and not a first-time buyer"), and a combination whose own value breaks a cap counts as not lent in.
- Evaluator fixtures: a high-balance two-unit loan at 86.7% LTV is now ineligible (the DU matrix's less than 85%); the two-unit case uses an 80% LTV instead.

- **FFIEC's 2026 tract medians** in the registry (`pfp:ffiec-ami-2026`): the FFIEC estimated MSA/MD median family income for each of 85,529 census tracts, for the 2026 HMDA/CRA year, from FFIEC's census file of July 9, 2026. `scripts/build-limit-tables.ts` checks the data dictionary still puts each field it reads where it reads it, the record and tract counts the release notes give, that no tract is split, that every tract's income level follows from its income percentage as the notes define it (Island Areas may have none), and that each MSA/MD (or state non-metro area) has one median. Small-county roll-up records (tract 999999) are left out, since their tracts are listed too. Federal, so in the public distribution: the first published tract-level AMI, beside Fannie Mae's and Freddie Mac's, which stay withheld. FFIEC's areas aren't HUD's, so in most counties the medians differ (Barbour County, AL: $74,200 under FFIEC's Alabama non-metro area, $69,900 under HUD's county).

## 0.16.0 — HUD income limits

Published 2026-11-27. Additions only; records name `schemaVersion` 0.16.0.

- **HUD's FY2026 income limits** in the registry, effective May 1, 2026, from HUD's data file for Section 8 income limits (which, despite the heading, are HUD's general income limits): area median family income for every HUD area (`pfp:hud-ami-2026`), and the low (80%), very low (50%), and extremely low (30%) limits for households of 1 to 8 (`pfp:hud-il-low-2026`, `pfp:hud-il-very-low-2026`, `pfp:hud-il-extremely-low-2026`). 4,764 areas, including Puerto Rico, the territories, and New England's towns. `scripts/build-limit-tables.ts` checks the file's own column descriptions, that each area is its state, county, and subdivision, that outside New England each is a whole county, that extremely low ≤ very low ≤ low, and that no limit falls as the household grows. Federal, so in the public distribution.
- **Income limits by household size:** limit tables gain the limits `income_limit_low`, `income_limit_very_low`, and `income_limit_extremely_low`, keyed by `area_household` (`1703199999-4`), and area median income can be keyed by `area` (`1703199999`): state, county, and county subdivision FIPS, with 99999 for a whole county. `lookupLimit` takes `subdivision` and `householdSize`.
- **`incomeLimit` takes a published limit:** besides a share of area median income (now also by `basis: "area"`), a product's `incomeLimit` can be `{ ref: "income_limit_low", publisher: "HUD" }`: income at or below the limit for the household's size and area. HUD adjusts and caps its limits, so programs that use them point to them. The new limits are also `LimitRef` values.
- **`householdSize`** (scenario and field dictionary) and **`geo.countySubdivision`** (field `countySubdivision`), for HUD's areas, which in New England are towns. Screening asks for the household size when a limit needs it, and when a New England county has no county-level row, says to give the town.
- **API:** `GET /v1/income-limit?county=&householdSize=` (optionally `subdivision`, `level`), and `GET /v1/ami` answers HUD's medians by county or town.
- `bash research/fetch.sh manual` writes receipts for the files downloaded by hand (HUD's income limits, FFIEC's census file).
- **Limits on comparing:** `compareRules` refuses, before running, a comparison that would make more than `MAX_COMPARISON_WORK` (250,000) rule checks, throwing `ComparisonTooLarge`. Rules over many fields multiply the combinations, so a product written to do that can't use unbounded time. The Fannie Mae DU guideline against a product with its matrix is about 22,000. `compareRules` takes `{ maxWork }` to set another limit.
- **API:** `POST /v1/guidelines/:id/compare` answers 422 for a comparison over the limit, and is rate limited per client IP to 30 a minute (Workers rate limiting, 429 with `Retry-After`). The Worker's CPU time per request is capped at 600 ms (`limits.cpu_ms`); the largest comparison allowed takes about 360 ms.

## 0.15.0 — guidelines with matrices

Published 2026-11-27. No published records needed migrating; records name `schemaVersion` 0.15.0.

- **The first maintained guideline:** `pfp:fannie-mae-conventional-du` in `registry/guidelines/`, Fannie Mae's conventional eligibility for loans underwritten through Desktop Underwriter. Eleven terms: no minimum credit score (B3-5.1-01), Classic FICO or VantageScore 4.0 with one model for every borrower (B3-5.1-01; LL-2026-06), a tri-merge, the middle score per borrower and the lowest across borrowers for pricing (B3-5.1-02), 50% DTI (B3-6-02), 97% LTV at most (Eligibility Matrix, DU 12.1), every occupancy, fixed or ARM, the county conforming limit and no minimum amount (B2-1.5-01). Each term cites its section and URL and was checked against Fannie Mae's own pages on 2026-11-27. Notes record where the limit depends on more than one value (the Eligibility Matrix's lower LTVs for ARMs, second homes, investment property and cash-out) and that manual underwriting and high-balance requirements (chapter B5-1) aren't covered. No guide text is copied.
- **Guideline rules** (`Guideline.rules`, `GuidelineRule`): limits that hold only for some loans, such as 95% LTV for two to four units, as rules in the same shape as a product's (a condition over the field dictionary that caps or rules out), each with its `source` and `checkedAt`. Terms hold the widest limit; where several rules match, the tightest wins. Rule keys share one namespace with term keys.
- **`compareRules`** compares a product's limits with a guideline's in every combination of the values either side's rules test (enum values, both booleans, units 1 to 4, each number a check names and its neighbours), and returns the cells that differ: a lower cap (an overlay), a higher one, or a cell only one side lends in. A product's occupancies, units, purposes, rate type, and published amount limits set the cells it offers; a guideline's subset terms do the same.
- **The full DU LTV matrix** in `pfp:fannie-mae-conventional-du`: 17 rules covering every row of the Eligibility Matrix's standard DU 12.1 table (by occupancy, units, purpose, and fixed or ARM), notes (1) and (2) (above 95% needs a first-time buyer on a purchase and isn't allowed for high-balance loans; high-balance two units 85%, three or four 75%), second homes limited to one unit, and nothing above the county limit. Not modeled, as the notes say: Community Seconds, Fannie Mae owning the loan for a limited cash-out refinance above 95%, non-occupant borrowers, CLTV and HCLTV, and the HomeReady, HomeStyle, manufactured housing and high LTV refinance matrices.
- **`rateType`** in the field dictionary and on scenarios: `fixed`, `arm`, or `variable`, matching a product's `terms.rate.type`.
- Fixed: comparing a subset term with a product that states one value (a fixed-rate product's `terms.rate.type`) reported `different`; one value is now a one-item subset.
- **Exclusive caps:** a rule's cap can be `{ "value": 85, "exclusive": true }` for a limit that must not be reached (a matrix's "less than 85%"; for `minCreditScore`, a score that must exceed it). Screening refuses a value at the limit; `Evaluation.exclusiveCaps` names the caps whose tightest limit is exclusive, and at the same number an exclusive limit is the tighter. The Fannie Mae high-balance unit limits now use it, so the guideline matches the matrix exactly.
- **`compareRules` regions:** the differing cells grouped into regions that differ the same way, each with the values that pick it out and a one-line summary ("rateType fixed; occupancy primary; units 2, 3, 4; ...: maxLtv 85 (product) vs 95 (guideline), stricter"). An overlay on two to four units reads as one line, not dozens of cells.
- **Screening checks units and rate type:** a product's `units` range is checked against the property (asked for when missing, as a fact about the property), and its `terms.rate.type` against the scenario's `rateType` when the shopper states one (a choice, so not asked for). New messages `eligibility.units_out_of_range` and `eligibility.rate_type_not_offered`.
- **Guidelines in the API:** `GET /v1/guidelines`, `GET /v1/guidelines/:id`, `GET /v1/guidelines/:id/cell` (the limits in one cell of the matrix, with the rules and sources behind them), and `POST /v1/guidelines/:id/compare` (a product against a guideline, term by term and in regions).
- **The guideline's sources are watched:** `research/fetch.sh registry`, which the weekly refresh runs, now downloads the Eligibility Matrix, LL-2026-06, and the four Selling Guide sections the guideline cites. A Selling Guide page's receipt is of the section's own text (`scripts/guide-text.ts`), since the page's HTML changes on every download; a changed receipt opens a pull request asking for the guideline to be rechecked. Each Selling Guide citation now gives the section's own date (B3-6-02 is dated 2025-04-02, B3-5.1-01 2026-11-04, B3-5.1-02 2026-04-22, B2-1.5-01 2022-02-02).
- The limit tables were rebuilt from sources downloaded 2026-11-27 and republished as 0.15.0.
- `GUIDELINES` in `src/registryData.ts` loads them; `registry/index.json` and the published distribution list them (`kind: "guideline"`). The suite checks that every term sits at a product path and carries its URL and check date, and compares the fixture products with the guideline.

## 0.14.0 — registries, routing, and screening across products

Published 2026-11-27. Breaking changes are marked; with no published records yet, none needs a migration beyond renaming fields as described.

- **Evaluator fixtures** (`conformance/evaluator.json`): screening and rule decisions, with the message codes, missing fields, and caps each case must produce. The conformance suite runs them.
- Fixed: screening returned `eligible` when DTI, residency, or property type was missing. It now returns `needs_info` naming the field, as it already did for credit score and occupancy. Residency is asked for only when the product does not accept every residency.
- Fixed: a value given as `null` was compared as if it were zero, so a null credit score failed a minimum and a null DTI passed a maximum. `null` now counts as missing.
- **Breaking:** `Range` and `CentsRange` reject any key other than `min` and `max`. Before, a misspelt bound such as `{ "maximum": 80 }` was dropped and read as unbounded. This is a deliberate exception to ignoring unknown fields: a range key added in a later version would change what the range means, so an older consumer should reject it rather than guess.
- **Breaking:** a rule's `caps` rejects names other than the five caps, so `maxLTV` is an error instead of a cap that never applies. In a product's `rules`, a rule with `effect: "cap"` must name at least one cap (`ProductRule`). Deposit fee waivers and bonus requirements keep the plain `EligibilityRule`, since `effect` has no meaning there.
- Fixed: `schemaVersion` accepted only the exact current version, so a record written against an earlier patch (0.12.0 under 0.12.1) failed although a patch changes no record shapes. It now accepts any patch of the current minor version (`0.14.x`); the JSON Schemas carry a `pattern` instead of a `const`.
- **Guidelines** (`Guideline`, experimental): a program's standard terms, such as an agency's conventional eligibility, as facts at paths in a financing product. Each term says which way a product can be stricter (`min`, `max`, `subset`, or `exact`) and cites the document, section, and date checked. Guidelines the protocol maintains will use the `pfp:` namespace.
- **`basedOn`** on financing products names the guideline and version the terms follow. The product still states every term. `compareToGuideline` reports each term as the same, stricter (an overlay, such as a 580 score floor where the guideline sets none), looser (such as a jumbo product allowing what the guideline doesn't), or different; `overlays` lists the departures and `guidelineIssues` checks the claim.
- **Credit policy:** more score models (`fico_8`, `fico_9`, `fico_10`, `vantage_3` alongside `classic_fico`, `fico_10t`, and `vantage_4`), single-bureau pulls (`merge: "single"`), accepted `bureaus`, and `modelMinimums` for a different floor per model. Checks: model minimums name accepted models, and a tri- or bi-merge accepts enough bureaus. Scenario credit scores can name their model.
- **Breaking:** credit scoring is two explicit steps. `borrowerScore` chooses each borrower's score from their bureau scores: `middle` (of three; when only two report, the lower), `lowest`, or `highest`. `loanScore.eligibility` and `loanScore.pricing` combine the borrowers' scores: `lowest`, `highest`, `average`, `primary_wage_earner`, or `highest_income`. They replace `perBorrower`, `eligibilityMethod`, and `pricingMethod` (`average_median` is now `average`, `highest_of_borrower_or_cosigner` is `highest`).
- **Screening applies the product's credit policy** to the household's scores: the latest score per accepted bureau, `borrowerScore` per borrower, then `loanScore.eligibility` across borrowers, on the first accepted model every borrower has. A borrower whose role has a floor in `roleMinimums` (a non-QM coborrower at 400, say) is checked against that floor and left out of the loan's score. A scenario's stated score is used as given; one from a model the product doesn't accept gives `needs_info` with the new message `eligibility.score_model_not_accepted`. With several borrowers, `primary_wage_earner` and `highest_income` ask for `creditScore`, since screening doesn't yet compare incomes.
- **Loan officers and other individuals:** a quote request can name `routing.preferredOriginators` (provider, person, NMLS id); the provider's delivery carries the preference with whether that person works for it and is licensed in the state. Providers report who has their copy with `assign_quote_request` (`ReferenceRouter.assign`, event `quote_request.assigned`), refused for someone the provider doesn't employ, without the license the request needs, or once the request is withdrawn or expired. `originatorIssues` is the one check for assignments, preferences, and responses by a named person.
- **Insurance per subject and coverage:** `screenInsuranceProduct` asks each question of each subject it's about, from the household's attributes (each driver, vehicle, and the home), naming the subject in what's missing (`attr:<id>@<subject>`); runs rules about one kind of subject for each of them; checks drivers and vehicles against `subjectsPerPolicy`; and checks the scenario's new `coverages` (kind, limit, deductible) against the policy's, resolving `pct_of_dwelling` from the dwelling limit wanted. New messages `eligibility.coverage_not_offered`, `eligibility.coverage_out_of_range`, `eligibility.subject_count_out_of_range`.
- **Withdrawing consent in the router** (`ReferenceRouter.revokeConsent`): a signed revocation naming the consent stops every application shared under it from being fetched at once, tells each provider (`consent.revoked`, by route or default delivery) when it must delete the data, and the withdrawn consent can't be used to share again.
- **Fetching hosted profiles:** `Institution.domain` says where a provider's manifest lives. With `RouterOptions.fetch`, the router fetches the manifest and the signed profile it points to before routing, refuses a profile on another domain or a manifest for another institution, keeps a fetched profile for its max-age (`profileTtlSeconds`, default an hour), and falls back to the registry's copy when the domain can't be reached (`refreshProvider`).
- **Sharing applications** (`ReferenceRouter.shareApplication`, `getApplication`): under a signed data-sharing consent naming the provider and the application, the provider is notified (`application.delivered`) with a signed link and fetches the application through the API while the consent lasts. Nothing from the application travels by webhook, email, or text.
- **Replying by text:** `sms` is a response channel. Texts about a quote request to a provider that replies by text carry a reply code (`replyCode`); `receiveSms` ties a reply to its request by the code, accepts it only from a number the text went to, and keeps it unconfirmed (`textReplies`) with the rate, APR, and points it seems to state, until the provider confirms it in the portal. Fallback emails now carry the signed link too.
- **Routes on provider profiles** (`ProviderProfile.routes`): per event type, with an optional condition on the scenario, channels tried in order: `webhook` (retried, then the next channel), `email`, `sms`, `portal`, or `pull`. Email and text carry a signed link (`signedLink`, `verifySignedLink`) and no request data, unless an email route for anonymous quote-request events opts into the details; the profile refuses details on any other event. Status changes (`quote_request.withdrawn`, `.expired`, `.closed`, `.extended`) now reach providers whose routes ask for them. Deliveries record the route and channel. Fallback texts now carry a signed link too.
- **Pull delivery:** `list_deliveries` (providers, `finance:respond`) returns queued events after the last one seen; taking a quote request acknowledges it.
- **Profiles hosted on the provider's domain:** the manifest's new `profile` points to a provider profile published as a signed record with the manifest's `recordKeys`; `ReferenceRouter.loadHostedProfile` verifies it and replaces a registry's copy, never with an older version.
- **Signed webhook deliveries:** a route's webhook can use `rfc9421` signing with the router's key (`RouterOptions.deliveryKey`), listed in its manifest's new `deliveryKeys`, so providers verify deliveries with no shared secret.
- **Published loan limits** in `registry/limits/`: FHFA's conforming limits for 2026 and 2027 HUD's FHA forward limits for 2026, by county FIPS and unit count, in cents, and HUD's 2026 HECM maximum claim amount (Mortgagee Letter 2025-22), each citing its source file and the date checked (2026-11-25). `scripts/build-limit-tables.ts` builds them from the agencies' files (`research/fetch.sh`), checking the rules the sources state: the high-cost ceiling at 150% of the baseline, Alaska, Hawaii, Guam, and the U.S. Virgin Islands from 150% to 225% (FHFA, 2027 release), and the FHA floor at 65% of the conforming baseline with a higher ceiling in those areas (Mortgagee Letter 2025-23). `REGISTRY_LIMITS` loads them for screening.
- **`registry/index.json`** lists every registry record with a sha256 of its canonical JSON; `bun run build` rebuilds it and the suite checks it.
- **Insurance question sets** (`QuestionSet`, experimental): national sets per line and state sets that list a state's differences, questions it removes (prohibited or not applicable) and requires, each with its source, the date checked, and a review status (`sourced` or `needs_counsel_review`). The protocol's national sets are `pfp:homeowners` and `pfp:auto` in `registry/question-sets/`; they leave out questions some states prohibit. No state sets are published yet; one is added only with a cited source.
- **Breaking:** a questionnaire can follow a set (`basedOn`), `omit` its questions, and add its own `items`; it needs a set or items. `resolveQuestionnaire` gives the questions asked in a state, dropping any the state prohibits even when the carrier adds them, and reporting a product that follows an old version. `planQuestions` and `checkStateUse` take question sets; `Attribute.jurisdictions` is removed, so state prohibitions live in one cited place per state.
- **The attribute registry is data:** `registry/attributes.json`, read at load time and shipped in the package. New attribute `claims_5y`.
- **Insurance screening** (`screenInsuranceProduct`): line, state, risk appetite (property types, construction, roof age, claims), rules, and unanswered required questions as asked in the state; the result lists the questions the state prohibits. New messages `eligibility.line_not_offered` and `eligibility.risk_not_accepted`. Insurance products can be published to registries.
- **CI and a weekly data refresh:** `.github/workflows/test.yml` runs the typecheck and the suite on every push and pull request. `.github/workflows/refresh-data.yml` re-downloads the registry's sources each Monday (`research/fetch.sh registry`) and, when a file's content changed, rebuilds and checks the tables and opens a pull request with the changed receipts; it never publishes. `research/fetch.sh` now downloads to a temporary file, follows a page that redirects in HTML, rejects anything that isn't the expected kind of file (so a redirect page never replaces a good copy, which happened once with Fannie Mae's file), sends a descriptive user agent, and rewrites a receipt only when the file's content changed.
- **Limit tables leave git:** `registry/limits/` is gitignored. `scripts/fetch-registry.ts` downloads the published tables from `data.personalfinanceprotocol.org`, verifying the index signature and each file's sha256, and `bun run test` runs it when the tables are missing. The restricted AMI tables exist only where built locally from `research/raw/`; their real-data checks skip otherwise, saying so. `registry/index.json` now covers only what's kept in the repository.
- **Published distribution and API:** `scripts/build-distribution.ts` builds the registry for the R2 bucket behind `data.personalfinanceprotocol.org`: gzipped files named by a hash of their content, tables split by state, CSV copies, and an `index.json` listing every file's sha256, signed with ES256 (`verifyRegistryIndex`, `fileMatches`; public keys in `registry/keys.json`, made with `scripts/make-index-key.ts`). `workers/api` is a Hono Worker serving the files (`.gz` files as `application/gzip` with no `Content-Encoding`, so clients get exactly the bytes the index hashes; Range parsed, 416 on a bad one), with security headers on every response, `robots.txt` on both hosts, and a root document on the API and lookups at `api.personalfinanceprotocol.org`: limits, loan limit class, AMI by publisher, and question sets resolved by state, using the protocol's own lookup code. `scripts/deploy-data.ts` publishes and deploys through the `personal-finance-protocol-api` Doppler token, whose R2 access is limited to the two buckets and works only through R2's S3 API, so uploads use a small AWS Signature Version 4 client (`scripts/s3.ts`, tested against AWS's documented example) with the S3 pair derived from the token. The buckets are created once by a person. `REGISTRY_LIMITS` and `QUESTION_SETS` move to `src/registryData.ts`, so the lookup code reads no files and runs in a Worker. `research/fetch.sh` writes a receipt per download in `research/receipts/`. Only tables from US government sources go into the public distribution (`mayRepublish`); Fannie Mae's and Freddie Mac's AMI tables, and FHFA's AMI file as downloaded from Freddie Mac's site, are left out until their redistribution terms are cleared. New dev dependencies: `hono` (MIT), `wrangler` (MIT OR Apache-2.0), `@cloudflare/workers-types` (MIT OR Apache-2.0).
- **Area median income by tract in the registry:** Fannie Mae's 2026 AMI (HomeReady; effective June 13, 2026), Freddie Mac's (Home Possible; effective June 13, 2026, Guide Bulletin 2026-F), and FHFA's 2026 housing-goals file (HUD's estimates), built from each publisher's file and checked: the 80% and 50% figures are exactly 80% and 50% of the AMI, and split tracts listed with two AMIs are left out and named. `incomeLimit.publisher` says whose AMI a product uses, and `lookupLimit` filters by it. FFIEC's census file and HUD's income limits block scripted downloads; `research/README.md` says how to add them.
- **Breaking:** high balance is a loan above the conforming baseline and within the county's limit. `county_high_balance` is replaced by `conforming_baseline`: the baseline that applies in each county by units (the national baseline, or 150% of it in Alaska, Hawaii, Guam, and the U.S. Virgin Islands). Products state their band: standard conforming up to `conforming_baseline`, high balance above it and up to `county_conforming`, jumbo above that. The registry gains `pfp:fhfa-baseline-2026` and `-2027`, built from FHFA's files. New derived field `loanLimitClass` (`conforming`, `high_balance`, `jumbo`). FHA and conforming limits stay independent tables: an FHA purchase fixture (`fhaPurchase`, pointing to `county_fha`) and a real-data test show a Pitkin County, CO amount that fits FHA's limit and not the conforming one.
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
- **Registries** (PROTOCOL.md section 11a): a provider publishes signed records (products, profiles, institutions, licenses, guidelines, limit tables) to any registry. `PublishedRecord` (experimental) carries the record and the publisher's ES256 signature over its hash, with a key from the new `recordKeys` in the manifest on its own domain; `signRecord` and `verifyRecord` sign and check one. A registry lists every valid, signed record its publisher owns, keeps an append-only history, needs no credentials to read, and names its license in the new manifest `registry` block, so anyone can mirror and verify. New capability `org.personalfinanceprotocol.registry` with `publish_record` (scope `finance:publish`), `get_record`, `list_records`, and `record_history`; operations can now be `open` to callers without credentials. `ReferenceRegistry` implements the rules, and `test/registry.test.ts` is a new suite.
- **Breaking:** a loan amount range's ends can each be cents or a published limit: `{ "max": { "ref": "county_conforming" } }` for a conforming product, `{ "min": { "ref": "county_conforming", "exclusive": true }, "max": 300000000 }` for a jumbo. A bare `{ "ref": … }` amount is now `{ "max": { "ref": … } }`, and an amount range rejects other keys. Guideline terms can hold a published limit too; conforming compares below high-balance, and cents against a limit is `different`, since it depends on the county.
- **Limit tables** (`LimitTable`, experimental): one published limit (`conforming_baseline`, `county_conforming`, `county_fha`, or `hecm_national_limit`) from one publisher (FHFA, HUD) for one period, with its source and the date checked. County amounts are keyed by county FIPS and unit count, `17031-1`. `lookupLimit` finds the one in force. The fixtures are illustrative; FHFA's and HUD's actual tables aren't loaded yet.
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
