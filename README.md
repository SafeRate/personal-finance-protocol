# Personal Finance Protocol

**The open, signed standard for personal finance: solving the handoff between people, their AI agents, financial institutions, and data and signing services.** [personalfinanceprotocol.org](https://personalfinanceprotocol.org)

One verifiable format across MCP, WebMCP, A2A, UCP, OpenAPI and REST, with OAuth 2.1, Poppy and portable DIDs, for US financial products (mortgages, home equity, deposits, insurance, Treasuries and funds), the institutions that offer them, profiles people own and take with them, quotes, consents, property facts and e-signatures. Written in [Zod](https://zod.dev) and published as JSON Schema 2020-12 under Apache-2.0, with an npm package (`personal-finance-protocol`), a live public MCP connector (`https://api.personalfinanceprotocol.org/mcp`) and a language-neutral conformance suite.

- **The schema** describes products, shoppers, quotes, and institutions.
- **The [field dictionary](FIELDS.md)** names every value a rule or screener can test, with its type and where to find it.
- **The evaluator** screens a product against a shopper's data and explains each decision: loans of every vertical (purpose, credit by bureau and model, collateral, county loan limits, income as a share of area median income), deposits (APY for the amount, interest, minimums, penalties), and insurance (risk appetite, coverages, and each driver's, vehicle's, and home's risk questions as asked in the shopper's state).
- **The [registry](registry/README.md)** is reference data the protocol maintains, as versioned JSON: FHFA's and HUD's county loan limits, the attribute registry of risk questions, and shared insurance question sets, each citing its source and when it was checked.
- **The [protocol](PROTOCOL.md)** carries all of it between people, the AI agents they choose, providers, and the data and verification services they rely on: discovery, operations over REST and MCP, signed mandates, and human handoff, plus anonymous quote requests, routing to providers by signed webhook or fallback, and one response format from any channel, including brokers quoting for wholesale lenders and agents for their carriers or franchise brands; then choosing a provider, Loan Estimates, and underwriting conditions that a borrower's agent can work through, with the person attesting to anything said in their name. Deposit account openings use the same application flow, and signed attribution records which source originated each request and how every provider was placed, through to outcomes. Requests can go to chosen providers, the best matches, or every qualifying provider until a deadline. Providers say how each kind of event reaches them (webhook, email, text, portal, or a queue they pull) in a signed profile hosted on their own domain, and publish signed products to any registry that implements the protocol's registrar rules, themselves or through a managed host, and become findable by any AI assistant through the project's public MCP connector over the registry. Each borrower on a request hears about it by email, text, or their own agent, and can forward quotes from lenders who reached them directly; consents, contact releases, and joint applications need each person's own signature.

**Status: draft v0.118** (every 0.115.x release has the same schemas). Core records are stable within a minor version; extensions are experimental. Before 1.0, the core will be validated against production product data.

**Scope: United States.** Version 1.0 covers financial products offered in the US. Its checks follow US rules: state codes, NMLS ids, FIPS counties, federal disclosures.

## Why

Every lender, bank, and insurer describes its products differently, so comparison sites, AI agents, and the companies themselves keep re-mapping the same facts. This schema is a shared vocabulary for three things that usually live apart:

- **Products:** what is offered, to whom, on what terms, with what fees and rules.
- **The shopper:** an anonymous `Scenario` for pricing, a private `Household`, and an `Application` shared under consent.
- **Tools:** quotes, monitoring, and agent actions expressed in the same types.

It is designed for people shopping for themselves as much as for the personal AI agents they choose. It is a companion to the [Personal Agent Protocol](https://personalagentprotocol.org): that protocol is how a personal agent finds and signs in to a company; this one is what they say to each other about money.

## What's in it

| Family | Record types | Stability |
| --- | --- | --- |
| Foundations | `Institution`, `License`, `ReferenceIndex`, `Observation`, `Document` | stable |
| Foundations | `Metric`, `ChangeEvent`, `PublicationEvent` (experimental from 0.63) | experimental |
| Financing | `FinancingProduct` — mortgage vertical (conventional, government, jumbo, non-QM, construction, HELOC, HELOAN, reverse) | stable |
| Financing | Other verticals: auto, boat, personal, SBA, card, student, energy, manufactured home, home equity investment. SBA is an early preview: 504 structure, 7(a) guaranty tiers and fee schedules, size standards and owner occupancy are modeled, but there is no NAICS size table, no fiscal year's fees in the registry, and no commercial property collateral. | experimental |
| Deposits | `DepositProduct` — checking, savings, money market, CDs | stable |
| Investments | `Instrument` — Treasuries (bills, notes, bonds, TIPS, FRNs), agency MBS, bonds, brokered CDs, funds, equities, digital assets | stable |
| Shopper | `Scenario`, `Household`, `Holding`, `Transaction` (account activity), `Application`, `CondoProject` | stable |
| Quotes | `Quote` — estimates and provider quotes, fees, payment schedules, locks | stable |
| Extensions | `InsuranceProduct` (incl. annuities; homeowners is an early preview: peril and percentage deductibles, dwelling and roof valuation, endorsements and exclusions, mortgagee clauses and carrier ratings, and state question sets for FL, TX and CA), `InvestmentProduct`, `Attribute` registry, `Action` and `Order`, `IdentityCheck`, `Rating`, `RatingMethodology` | experimental |
| Reference data | `Guideline` (a program's standard terms, which products follow and overlay), `LimitTable` (loan limits and area median income by county or tract), `QuestionSet` (shared insurance risk questions, national and by state) | experimental |
| Protocol | `QuoteRequest`, `QuoteResponse`, `ProviderProfile` (with routes), `DeidentifiedApplication`, `Message`, mandates (`MandateClaims`, `SignedMandate`), `InfoRequest` (requests and conditions), `Attribution` | stable |
| Protocol | `Event`, `Relationship`, `PublishedRecord` (a signed record in a registry), `PersonProfile` (a loan officer or agent, published by the employer), manifest | experimental |

## Conventions

- **Money is integer cents.** Every money field ends in `Cents` and holds an integer in the currency's minor unit (for USD, 1/100 dollar). `amountCents: 45000000` is $450,000. Each record has a `currency` (ISO 4217, default `USD`).
- **Rates are percentages, 0–100.** A headline number always states its unit (`pct`, `bps`, `cents`) and basis (`apr`, `apy`, `note_rate`, `annual_premium`, …), so an APR is never compared with an APY.
- **Codes:** countries ISO 3166-1, regions ISO 3166-2 (`US-IL`), languages BCP 47 (`es-US`), currencies ISO 4217, dates ISO 8601. A date-time is in UTC with seconds and ends in `Z` (`2026-11-17T15:00:00Z`; fractional seconds allowed); an offset like `-06:00` isn't accepted, so convert local times first. A date alone is `YYYY-MM-DD`. Durations are months unless named otherwise.
- **Identity, in four tiers:**
  - **Records and household children** (people, assets, accounts, businesses) have publisher-scoped ids, `<namespace>:<local>` (e.g. `acme:heloc-2026`, `acme:acct-123`). Every reference uses that one format, and `referenceIssues` checks them across a bundle; a household also checks its own internal references.
  - **Shared vocabulary** (reference indices like `sofr_30d_avg`, attributes like `roof_age_years`) uses bare snake_case ids.
  - **Product terms** (rules, fees, coverages, earn rules, bonuses) have a `key`, a slug unique in its list (`condo-ltv-cap`). Explanations and change events point to `rules[key=condo-ltv-cap]`, so reordering changes nothing; `termChanges` compares two versions by key.
  - **Value objects** (ranges, facts, valuations, checks) have no ids; they're reached through their parent.
- **Which asset is the subject:** scenario collateral has a `role` (`subject`, the default; `additional`; `existing`), with at most one subject per kind. With a household, `subjectAssetId` names the asset. If a household has several properties and none is named, property fields are *unknown*, never guessed. A household's only property is taken as the subject unless the scenario states the subject's own price, appraisal, or estimate (a purchase of another home), in which case nothing is taken from the household's property.
- **Variable rates are formulas,** never stored numbers: an index id plus margin, lookback, rounding, and caps and floors per adjustment and over the life of the loan.
- **Shopper facts carry provenance:** household values are `Fact`s with an as-of date, a source, and verification status.
- **Representing is not endorsing.** The schema describes products without taking a position on them. Which products a publisher lists, and how it rates institutions, are that publisher's own policies, kept outside the schema.
- **No rate sheets.** Base pricing stays private; products only point to where it lives. From 0.100.0 a product or a quote may show price adjustments (`priceAdjustments`, experimental): published agency adjustments and their waivers, or a lender's own if it chooses, so an agent can explain a price. Showing them is optional, and they never commit to a rate.
- **Guidelines and overlays:** a product can say it's `basedOn` a published guideline, such as a conventional program's standard terms, and still state every term itself. Comparing the two shows where the lender is stricter (its overlays) or looser, term by term. Limits that vary by units, occupancy, purpose, rate type, or loan size are rules, and `compareRules` compares them cell by cell. Each guideline term and rule cites its source document, section, and the date it was checked. The first maintained guideline is Fannie Mae's conventional eligibility for Desktop Underwriter, with its full LTV matrix.

## Quick start

Install the package with zod, its peer dependency (zod 4):

```sh
npm install personal-finance-protocol zod
# or
bun add personal-finance-protocol zod
```

Before 1.0, a caret range stops at the next minor: `^0.100.0` takes 0.100.x and never 0.101.0, so `bun update` and dependency bots never move you to a new minor. Take one by naming it (`bun add personal-finance-protocol@^0.101.0`) after reading its CHANGELOG entry (VERSIONING.md).

```ts
import { FinancingProduct, Scenario, Quote, validateRecord, validateWith } from "personal-finance-protocol";

const product = FinancingProduct.parse(json);   // throws with field paths on invalid input
const checked = validateRecord("financing-product", json);   // by the kind's wire name: { ok, value, unknownFields } or { ok: false, issues: ["path: message"] }
const same = validateWith(FinancingProduct, json);             // the same answer, keeping only this schema in a bundle (for a Worker)
```

The package is ES modules for `import` (one module per source file, so a bundler keeps only what you use) and CommonJS for `require`, with the same types.

Each record's schema has a TypeScript type of the same name (what `parse` returns), so one import gives you both. Use `import type` when you only need the types: it adds nothing to your bundle. Earlier names such as `FinancingProductT` still work. For the input type (what you may pass in, before defaults), use `z.input<typeof Quote>`. The types resolve under every `moduleResolution` setting, including the older `node`.

```ts
import { Quote, type Scenario } from "personal-finance-protocol";

function check(json: unknown, scenario: Scenario): Quote {
  return Quote.parse(json);
}
```

Published JSON Schemas (one per record type, with titles, descriptions, `x-stability`, and `x-sensitivity`) are in `json-schema/core/` and `json-schema/extensions/`, with `$id`s under `https://personalfinanceprotocol.org/schema/v<major>.<minor>/` (a patch release never changes a schema, so the address names the minor version). The website builds a copy of each minor version there, and keeps serving the full-version addresses (`/schema/v0.61.1/`) that earlier releases used.

The reference simulator, an in-memory provider and router that run every operation (`ReferenceProvider`, `ReferenceRouter`), is its own entry, `personal-finance-protocol/reference`, so the main entry stays small enough for a Worker or a browser.

A web page can offer the protocol's anonymous, read-only operations to an agent in the browser as WebMCP tools with `personal-finance-protocol/webmcp`, a small entry with no dependencies (PROTOCOL.md section 3, "In the browser: WebMCP").

`personal-finance-protocol/signer` signs published records, pages of them, property facts, (from 0.104.0) quotes and (from 0.112.0 and 0.113.0) handover packages, host-attested consents and person-key bindings, hybrid (ES256 and ML-DSA), with Web Crypto and no `node:` imports, so it runs in a Worker or a browser; what it signs verifies against the main entry's checks. `kidsFromManifest` finds each key's kid by its public half, and every refusal is a `SignerError` with a stable `code`. `personal-finance-protocol/signer/records` is the same signer for records and pages only, with no zod: about 42 KB minified instead of about 186 KB. `signPages` signs a whole record list as pages and writes the hosted record index for them, each page's hash taken from the exact text to serve, and keeps unchanged pages from the last run so registries don't read them again. `personal-finance-protocol/verify` holds the checks a registry runs on what a publisher sends it (`checkPublish`, `verifyRecord`, `expandPage`, `keysFromManifest`, `propertyFactsIssues`, `verifyLetter`, `quoteSignatureIssues`, `handoverIssues`, key changes, and from 0.113.0 `verifyMandate`, `mandateChallenge` and `verifyKeyBinding`), for Node or Bun. `personal-finance-protocol/verify/edge` is the same checks, the same code and the same synchronous functions, built for a Cloudflare Worker without `nodejs_compat` or a browser: it imports nothing from `node:` and sets no globals, so a page can check a letter or property facts without sending them anywhere. From 0.95.0, three small entries carry no crypto and nothing from `node:`, so a Worker uses the protocol's own definitions instead of copying them: `personal-finance-protocol/manifest` (`Manifest`, `RecordKey`, `PublicJwk`, and `SCHEMA_VERSION`, the installed package's version, not the version to stamp on a document, which keeps the version it was written for), `personal-finance-protocol/keygen` (`generateRecordKeys`, `generateMlDsa`, `mlDsaFromSeed`, with no zod either; from 0.104.0 `kidForPublicKey`, a key's RFC 7638 thumbprint, also on `/manifest` with `capabilitySpecUrl`) and `personal-finance-protocol/property-facts` (the schema, `MatchPrecision`, the attribute check). From 0.102.0, `personal-finance-protocol/schemas` is every record's schema and type, `ROOTS` and `validateRecord`, with nothing from `node:`: the same schema objects as the main entry, under the same names and the same `extensions` and `protocol` namespaces, so a Worker validates any record without `nodejs_compat`. `verify/edge` has its own declarations too, which type-check without `@types/node`. From 0.104.0 `/schemas` also carries `OPERATIONS` (under `protocol`), each operation's request and response, and `Screening`. A manifest's `recordKeys` is the publisher's key history, loaded from a committed or stored file. It is never derived from the signing secrets at run time. `personal-finance-protocol/keygen/setup` (`initialRecordKeysFromSecrets`, Node and Bun only) writes that file once, from keys already held. `personal-finance-protocol/registry-data` reads the project's cited reference data (limit tables, guidelines, question sets) from disk, for Node or Bun.

The package also ships a command line, `pfp` (`pfp --help`, `pfp --version`): `pfp check --file <path>` checks records before they're deployed, `pfp check <domain>` checks what a domain serves, `pfp keygen` makes a first key set, `pfp init` then writes a new publisher's manifest and institution record (which pass `pfp check --file` as written; with `--role signing_service`, a manifest that only publishes keys), and `pfp keychange` signs a key rotation. With the package installed, run `npx pfp ...` (or `bunx pfp ...`). Without it, name the package, `npx -p personal-finance-protocol pfp ...`, since a bare `npx pfp` fetches an unrelated package.

## Implementing PFP with a coding agent

The provider implementation kit is a skill that walks a company's own coding agent through implementing the protocol as a lender, broker, bank, credit union, carrier or agency: a survey, a design the engineer approves before any code, milestones, checks of each file and then of a staging domain, and a draft implementation report. It carries a requirements checklist generated from the spec. Install it in Claude Code from this repository's plugin marketplace (`.claude-plugin/marketplace.json`) (`/plugin marketplace add SafeRate/personal-finance-protocol`, then `/plugin install personal-finance-protocol@personal-finance-protocol`), or download it for any other agent from [personalfinanceprotocol.org/kit/](https://personalfinanceprotocol.org/kit/). Its source is `kit/provider/`; `bun run build` writes the installable copy to `skills/implement-personal-finance-protocol/`.

## Screening with explanations

```ts
import { screenFinancingProduct } from "personal-finance-protocol";

const result = screenFinancingProduct(product, { scenario, household });
// result.decision: "eligible" | "ineligible" | "needs_info"
// result.messages: [{ code: "eligibility.rule_ineligible", content: "Minimum appraised value $100,000: appraisedValueCents = $95,000." }]
// result.fieldsUsed: [{ field: "appraisedValueCents", value: 9500000, from: "household.assets[kind=property].valuations[method=full_appraisal|…][latest:effectiveDate].valueCents" }]
```

Rules name fields from the dictionary (`appraisedValueCents`, `ltv`, `purchasePriceCents`, …), never raw paths, and are type-checked: money must be integer cents, enum values must exist, unknown fields are rejected. Property values are kept apart: the appraised value (with its method and effective date), the purchase price, and the shopper's estimated value are distinct, and LTV uses the lesser of price and appraisal on a purchase. CLTV adds the first lien only for a second lien (home equity, piggyback); a refinance pays the first lien off. A rule's cap, like every other check, asks for a value it doesn't have rather than passing.

A pricing engine can use the same evaluator for its own tables (0.100.0): `evaluateCondition(when, ctx, cache)` decides one condition or group (true, false, or `"unknown"`, with the fields it read), and one cache shared across a table resolves each field once. `priceAdjustmentsFor(product.priceAdjustments, ctx)` lists the adjustments that apply to a scenario, which a waiver took off, and their totals, in the borrower's direction (positive points cost more, positive rate raises it).

## Transactions

Bank, card, and investment transactions are `Transaction` records in the household, aligned to FDX (the CFPB-recognized standard for consumer-permissioned data), with converters from FDX and Plaid (`fromFdxTransaction`, `fromPlaidTransaction`). They're mainly inputs to derived facts, each computed over whole calendar months before the as-of date, and unknown when the history doesn't reach back to the window's first month:

| Field | Meaning |
| --- | --- |
| `avgMonthlyDepositsCents` | Income deposits, excluding transfers between the person's own accounts, over `incomeDocMonths` (bank-statement loans use 12 or 24) |
| `directDepositCents` | Payroll and benefits over the last 3 months (deposit bonuses) |
| `spendByCategoryCents` | Annualized purchases net of refunds by category, from MCC or the aggregator's category (card recommendations, via `estimateCardRewards`) |
| `nsfCount12mo` | Overdraft and NSF fees in the last 12 months |
| `recurringDebtPaymentsCents` | Recurring payments to lenders over the last 3 months: flagged recurring by the source, or paid to the same lender in at least two of the months |
| `balanceLowCents` | Lowest running balance over the last 3 months |

Providers receive derived facts by default. Raw transactions are shared only under a consent's `transactions` scope (months and accounts), with the person present.

## Validation layers

1. **Structural** — the schemas themselves: shapes, enums, cross-field consistency. The published JSON Schemas carry the shapes and enums and the cross-field rules JSON Schema can express (a CD has its CD terms; a quote's headline basis follows its family; an application past delivery says when it was delivered; a request carries what its kind needs). The rest are checked only by a validator running this package's code: sums and figures that must agree (a headline equal to its detail's APR, a Loan Estimate's totals), unique keys within a list, dates in order, references that resolve, and every rule that applies only to records written for a version (`writtenFor`).
2. **Cross-record** — functions that need more than one record: `orderIssues` (an order against its instrument), `licenseIssues`, `ratingIssues`, `referenceIssues` (every referenced id resolves within a bundle).
3. **Regulatory reference rules** — opt-in, dated, and sourced (`src/rules/usRegulatory.ts`). Each rule states its source and whether it still needs legal review. Structural validity never depends on them, and they are not legal advice.

## Interoperability

- **schema.org:** `financingToSchemaOrg`, `depositToSchemaOrg`, and `instrumentToSchemaOrg` emit JSON-LD (`MortgageLoan`, `CreditCard`, `LoanOrCredit`, `DepositAccount`, `InvestmentFund`) for product pages. Examples in `examples/schema-org/`.
- **Designed to map to:** the industry's mortgage application formats, openIDS (property risk), FIGI and CUSIP (securities), Australia's CDR product reference data (structural model). Formal mappings are planned.

## Conformance

`conformance/` holds JSON fixtures — valid and invalid records for every type, plus order, rating, license, and regulatory cases. Any implementation, in any language, can run them. See [CONFORMANCE.md](CONFORMANCE.md).

```sh
bun install --frozen-lockfile
bun run test    # every suite, reporting all failures; `bun run test routing` runs only matching suites
bun run build   # compiles, writes json-schema/, regenerates FIELDS.md, and rebuilds registry/index.json
```

Registry data is rebuilt from its public sources with `bash research/fetch.sh` (downloads into the gitignored `research/raw/`) and `bun run scripts/build-limit-tables.ts`, which checks each table against the rules its source states before writing it.

## Versioning, contributing, license

- [VERSIONING.md](VERSIONING.md): semantic versioning, what counts as breaking, how extensions graduate.
- [CONTRIBUTING.md](CONTRIBUTING.md): proposing changes, and namespacing your own extensions.
- [CHANGELOG.md](CHANGELOG.md).
- [GOVERNANCE.md](GOVERNANCE.md): who steers the protocol. [SECURITY.md](SECURITY.md): reporting a vulnerability.
- Code, the JSON Schemas and the conformance fixtures are under [Apache 2.0](LICENSE). The specification, other documentation and the registry data are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [NOTICE](NOTICE) lists which folders are which. Neither license covers the name Personal Finance Protocol, its logo, or the design of the website.
- Other names are their owners'. MISMO is a trademark of the Mortgage Industry Standards Maintenance Organization; this project names MISMO formats only to say which an export uses, and isn't affiliated with or endorsed by MISMO. It includes none of MISMO's schemas or data dictionary.

Created and maintained by [Safe Rate](https://saferate.com).
