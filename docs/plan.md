# Personal Finance Protocol: plan

Draft 2, 2026-11-18. **Superseded in part.** This was written before the v0.6.1 package
was brought into this repository. The package and its documents
([README](../README.md), [PROTOCOL](../PROTOCOL.md), [FIELDS](../FIELDS.md)) are
authoritative, and where this file disagrees with them, they win. It is kept for its
prior-art research (section 3) and for ideas the package does not have yet. Sections 9
and 10 no longer describe the state of the work, and "nothing is built" below is no
longer true.

## 1. Summary

**The idea.** An open, machine-readable way to describe personal finance products, so
AI agents and ordinary software can find them, compare them and price them. The first
domain is loans, and within loans, mortgages.

**How it relates to the Personal Agent Protocol.** The Personal Agent Protocol
("Poppy") says how a personal agent reaches a company and signs the user in. It
deliberately leaves product data alone: "The protocol leaves each API's schema to that
API." The Personal Finance Protocol fills that gap for financial products. It stands on
its own, and a small Poppy extension connects the two (see
[poppy-extension.md](poppy-extension.md)).

**What the research says.**

- Nobody has this for US lending. Australia, Brazil, the UK and Hong Kong have each
  made banks publish product data, and the results show both that it is worth doing and
  how it goes wrong (section 3).
- The pieces exist in the US, scattered across regulators and industry bodies.
- Lenders need it internally too. A single lender's codebase tends to accumulate many
  conflicting definitions of the same loan concepts.

**Scope.** Design the core for personal finance products generally, but fill it in one
domain at a time. First: first-lien residential mortgages. Then home equity and
non-QM. Then vocabulary-only entries for vehicle, personal and student loans. Cards,
deposits, Treasuries and small-business credit are named but not designed. Payday
loans and similar products are out for now (section 4.4).

**First step.** Build the loan vocabulary and its crosswalks as a package, and have one
lender (Safe Rate) run its own code on it. That is useful with no outside adoption, and
it is the seed of everything else.

**Open decisions:** section 10.

## 2. What the protocol defines

Five objects. The retail column is the analogy to product feeds and SKUs.

| Object | What it is | Who writes it | Retail analogy |
|---|---|---|---|
| **Vocabulary** | The dimensions that classify a product (for a loan: backer, rate structure, purpose, lien and so on) and the allowed values of each | The protocol | Category taxonomy |
| **Program** | A rule set owned by an outside authority: FHA 203(b), VA, HomeReady, SBA 7(a), Direct Unsubsidized | The protocol, citing the authority | (none) |
| **Product** | One company's offering: which types it covers, where, for whom, with what features and fees | Each company | The SKU |
| **Scenario** | The borrower, property and loan inputs needed to price or check eligibility | The user or their agent | The shopper's cart and address |
| **Offer** | A priced result for one scenario at one time: rate, points, APR, payment, expiry | The company | The price |

Around those objects the protocol defines four things:

1. **The data shapes**, as JSON Schema.
2. **How a company publishes them**: a discovery document and a product feed.
3. **How an agent asks for a price**: a scenario goes in, offers come out.
4. **Conformance**: a validator and test cases, so two implementations agree.

The important difference from retail: a SKU has a price, but a loan product has a
pricing function. The price depends on the scenario. Australia's schema tried to
flatten that function into rows plus free text, and that is where it failed (section
3.1). Section 5.3 is the answer proposed here.

What this is not: a loan-file format (that is MISMO), an application form (that is the
URLA), or account data sharing (that is FDX and the CFPB's section 1033 rule).

## 3. Prior art

### 3.1 Other countries made lenders publish product data

| Where | What | What we learn |
|---|---|---|
| **Australia**, Consumer Data Right | Every bank, and since 13 July 2026 non-bank lenders, serves products from a public API with no sign-in. 13 product categories, covering deposits, cards and loans, including `RESIDENTIAL_MORTGAGES`, `PERS_LOANS`, `BUSINESS_LOANS` and `BUY_NOW_PAY_LATER`. | The closest model to copy. See below for how it goes wrong. |
| **Brazil**, Open Finance phase 1 (since February 2021) | Open-data APIs for loans, financings, credit cards and overdrafts, and later for investments, insurance and pensions. "Financing" means credit tied to buying a specific asset; "loan" means untied. | Publishes rates as a minimum, a maximum, and four bands with the share of customers in each. An honest way to publish prices without a full pricing engine. |
| **UK**, Open Banking open data (since 2017) | `GET /unsecured-sme-loans` among others. Carries a representative APR. | Splits near-static product facts from frequently changing ones. |
| **Hong Kong**, HKMA Open API framework | A 2018 consultation paper lists product information for mortgages, unsecured and secured loans. | Not read beyond that paper. |

**How Australia's goes wrong.** In November 2026 we pulled live mortgage products from
three of the largest banks and read the standard's schema file (version 1.36.0).
[research/README.md](../research/README.md) says how to fetch the same files.

- **The schema has no slot for common facts, so they land in free text.** The
  constraint types are only balance, limit, loan-to-value and `OTHER`. There is no
  maximum term and no interest-only period. One bank publishes "Maximum repayment term
  30 years" as `OTHER` with the number in a sentence.
- **Price adjustments are prose.** "The rates include our 0.10% p.a. discount for LVRs
  up to 70%" is a sentence in `additionalInfo`.
- **Rows differ only in prose.** One bank lists "1-year fixed, investment,
  interest-only" six times at rates from 6.64% to 7.29%. Part of what separates them is
  structured (the loan-to-value tier); the rest is a sentence.
- **The same fact sits in different places at different banks.** Maximum
  loan-to-value is a rate tier at one bank and a constraint at another.
- **There is no field for the rate after a fixed period ends.** The word "revert"
  appears nowhere in the schema file.
- **Nobody checks the data.** An industry review found 48% of mortgage products had
  data-quality problems, and the regulator's own 2026 survey still lists inconsistent
  implementation as a problem.

### 3.2 The United States has pieces, not a whole

| Piece | What it gives | Limit |
|---|---|---|
| **HMDA** public data (CFPB/FFIEC) | Every reportable mortgage, by lender, with coded loan type, purpose, lien, occupancy, term, rate, points and fees. Public domain. | Loan-level history, published yearly. Not a product catalog, but one can be derived from it (section 8). |
| **Loan Estimate** wording (Regulation Z, 12 CFR 1026.37) | A regulated mini-grammar every mortgage borrower already sees: Loan Term, Purpose, Product ("Fixed Rate", "5/1 Adjustable Rate", plus features such as Interest Only and Balloon), Loan Type (Conventional, FHA, VA, Other). | Mortgages only. |
| **CFPB credit card survey** (Terms of Credit Card Plans) | Product terms from 150+ card issuers, twice a year, since 1990. The nearest US thing to Australia's product data. | Cards only. The CFPB's comparison tool built on it (December 2024) has been taken down, citing a shortage of timely data. Lesson: stale data kills the use. |
| **CFPB small-business rule** (section 1071) | A coded list of business credit products: term loan or line of credit, secured or unsecured, credit cards. The 2026 revision dropped merchant cash advances from scope. | A reporting rule, narrowed in 2026. |
| **Fannie Mae developer portal** | Its catalog lists a Loan Limit Service and an AMI Lookup and HomeReady Evaluation API. | Access terms not checked. The eligibility matrices themselves are PDFs. |
| **FHFA and HUD** | Conforming and FHA loan limits as data files, yearly. | Limits only. |
| **MISMO** | The industry's loan-file model. It has a JSON API for mortgage-insurance rate quotes that non-members can get. | Licensed; its schema files cannot be republished. We found no MISMO standard for products or pricing. |
| **Section 1033** (open banking) | Would cover deposit accounts and credit cards. | Account data, not product data. Enjoined since October 2025 and being rewritten. Mortgages were never in scope. |
| **FDX** | Loan account types for open banking. | Its license bars republishing or derivative works. |

### 3.3 Vocabularies and feed formats to borrow from

| Thing | License | Use |
|---|---|---|
| **schema.org** `MortgageLoan`, `LoanOrCredit` | Open | Too thin to be the schema (no FHA/VA, no ARM terms, no occupancy). The right output format for web pages. |
| **FIBO** loan ontology (EDM Council) | MIT | Definitions of concepts, with attribution. |
| **FIRE** loan schema (Suade) | Apache-2.0 | 35 loan types in one flat list (`mortgage_fha_res`, `heloc`, `new_auto`, `education`...). Built for reporting loans a bank holds, not products it offers. A useful check on coverage. |
| **Agentic Commerce Protocol** product feed (OpenAI, Stripe) | Apache-2.0 | The feed pattern: `item_id` (alias `sku`), `group_id` and `variant_dict` for variants, eligibility flags, `target_countries`. |
| **Universal Commerce Protocol** (Google) | Open spec | Variants each carry a `sku`; discovery through `/.well-known/ucp`; date-based versions. Poppy already binds it with an extension. |
| **Engine by MoneyLion** offers API | Proprietary | A de facto shape for personal-loan offers: product type and subtype, minimum, maximum and mean APR, term, amount range, fee fields, a `preQualified` flag. |

### 3.4 What to copy and what to avoid

Copy:

- Australia's product, rate, fee and feature skeleton, and its public no-sign-in access.
- Brazil's rate bands, for lenders who cannot publish a pricing function.
- Retail feeds' variants and well-known discovery file.
- The Loan Estimate's own words, so output matches what borrowers are shown.

Avoid:

- Free text carrying any fact that affects eligibility or price.
- A catch-all `OTHER` that publishers reach for.
- Publishing without checking the data.
- Updates slower than the facts change.

## 4. Scope: loans first

### 4.1 Loan families and size

Balances are from the New York Fed's household debt report for Q3 2026 (total $19.1
trillion).

| Family | Outstanding | Typical products | Public product data today | Why this order |
|---|---|---|---|---|
| Mortgage (first and closed-end second liens) | $13.37T | Purchase and refinance; conventional, FHA, VA, USDA, jumbo, non-QM | HMDA, loan limits, PDF matrices | The largest market by far, and the one with the most public data. |
| Home equity lines (HELOC) | $0.48T | Open-end line secured by the home | HMDA flags them | Growing: 18 straight quarters. Same collateral as mortgages. |
| Auto | $1.73T | New, used, refinance, lease buyout | None | Large, but no public data to start from. |
| Student | $1.66T | Federal Direct loans; private in-school and refinance | Federal terms are set by statute | The federal side is a small, stable program list. |
| Credit cards | $1.29T | Open-end revolving | CFPB survey data | Already has a regulated standard table. |
| Other (personal loans, store cards and similar) | about $0.6T, by subtraction | Unsecured installment, secured personal, lines of credit | None | A simple shape; marketplaces already have one. |
| Small business | not in household debt | SBA 7(a) and 504, term loans, lines, equipment | Section 1071 list | Different rules (business credit). Later. |

### 4.2 Mortgages in detail

Mortgage "types" are really combinations of independent axes. That is the main design
point (section 5.1). The axes:

| Axis | Values | Notes |
|---|---|---|
| Backer | Conventional, FHA, VA, USDA | The Loan Estimate's "Loan Type" and HMDA's `loan_type`. |
| Program | Standard; HomeReady, Home Possible, HomeOne; FHA 203(b), 203(k), streamline; VA purchase, IRRRL, cash-out; USDA guaranteed, direct; state housing-agency programs | Each is a rule set owned by an agency. Affordable programs add income limits tied to area median income. |
| Size tier | Conforming, high-balance, jumbo | Computed from loan amount, units, county and year. The 2026 baseline is $832,750; the 2027 figure was not yet announced on 17 November 2026. |
| Documentation | Full; bank statement; DSCR (rent covers the payment); asset depletion; profit-and-loss or 1099; ITIN; foreign national | The non-QM products. One data point: non-QM was 8% of rate locks in July 2025, and bank-statement plus DSCR loans were about 63% of that. |
| Rate structure | Fixed; adjustable (initial fixed period, adjustment period, index, margin, caps); step | The Loan Estimate's three product types. |
| Payment features | Interest-only period; balloon; negative amortization; temporary buydown (2-1, 3-2-1) | The Loan Estimate's product features. |
| Term | Any number of months; 120 to 360 is usual | Must be a number, not a list. A 50-year term was floated in late 2025 and dropped in January 2026. |
| Purpose | Purchase; refinance (rate-and-term, cash-out, streamline); construction; renovation; home equity | HMDA splits refinance into two codes; the Loan Estimate has one. |
| Lien | First, subordinate | |
| Credit structure | Closed-end; open-end (HELOC) | Regulation Z's basic split. |
| Occupancy | Primary, second home, investment | |
| Property | 1 to 4 units; condo, co-op, townhouse, manufactured | |
| Special | Reverse (FHA's HECM, proprietary); construction-to-permanent; bridge; down-payment-assistance seconds | Reverse mortgages carry a minimum age set by program law. |

Not yet real: portable mortgages, and assumable conventional loans. FHFA said in
January 2026 they were under study. FHA, VA and USDA loans are assumable today, so
"assumable" belongs in the feature list.

### 4.3 Other loan families, and what each adds to the model

- **Home equity.** A HELOC prices as an index plus a margin, has a draw period then a
  repayment period, and may let the borrower fix part of the balance. A closed-end
  second is a small fixed mortgage. Neither needs a new family: both are mortgage
  family, with credit structure and lien doing the work.
- **Vehicle.** The collateral has attributes that drive price: new or used, age,
  mileage. Loans are arranged directly or through a dealer. Loan-to-value above 100% is
  normal. Leases are not loans and fall under a different regulation.
- **Student.** Federal loans are programs set by statute, like FHA. Rates reset each
  1 July from a Treasury auction. The 2025 budget law changed the list: Grad PLUS
  closed to new borrowers on 1 July 2026, Parent PLUS was capped, and a new Repayment
  Assistance Plan replaced most older plans. This family adds two concepts: a repayment
  plan, and inputs about the school and course.
- **Personal.** Mostly unsecured. Price is an APR range by credit tier, plus an
  origination fee. Soft-pull prequalification is the normal first step, so offers need
  a "prequalified" state between estimate and commitment.
- **Cards.** One product carries several rates at once (purchase, balance transfer,
  cash advance, penalty) plus introductory periods. Regulation Z already requires a
  standard table of these, which is nearly a schema.
- **Small business.** SBA programs play the role agency programs play in mortgages.
  Business credit sits mostly outside Regulation Z.
- **Buy now, pay later.** Australia added it as a category. Its US treatment is
  unsettled. Wait.

Mortgage detail above is from domain knowledge plus the sources listed at the end. The
other families are a first pass from general knowledge and a few searches. Before any
program enters the registry, it gets a citation to its governing document.

### 4.4 Out for now

Payday loans, and the rest of that class: auto title loans, pawn loans, tax refund
anticipation loans, merchant cash advances, rent-to-own, earned-wage access,
income-share agreements, and home-equity investments (shared-equity contracts, which
are not loans).

Reasons: they are high-cost or short-term or not legally loans, and their rules vary
state by state. The model in section 5 could describe them later (a single payment, a
very short term), so leaving them out now closes no doors.

### 4.5 Order of work within loans

1. **First-lien mortgage**, all four backers, fixed and adjustable. Full depth:
   programs, rules, products, offers.
2. **Home equity and non-QM.**
3. **Vehicle, personal, student: vocabulary only.** Definitions, required inputs and
   crosswalks. No rules, no feeds. Enough for an agent to talk about them correctly.
4. **Cards and small business**, if there is a reason.

### 4.6 Beyond loans

The name covers more than loans, and the prior art supports that: Australia's schema
describes deposits, cards and loans with one product shape, and Brazil's covers
investments and insurance too. These domains are named here and not designed:

- **Deposits and savings**: accounts and certificates of deposit, with rate tiers.
- **Cards**: see 4.3.
- **Treasuries and savings bonds**: public instruments with public data.
- **Insurance**: a different regulatory world; furthest out.

The five objects in section 2 are meant to carry over. A deposit account has a
vocabulary, a product, a scenario (balance, term) and an offer (a rate). Whether they
carry over cleanly is not tested until a second domain is attempted.

## 5. Design

### 5.1 Axes, not a list of types

Every flat list of loan types breaks, because the "types" overlap. Four familiar
entries show the same mistake: values from different axes in one list.

| Common flat-list entry | What it really is |
|---|---|
| "Jumbo", listed next to "FHA" | Backer conventional, size tier jumbo. |
| "HomeReady" as a loan type | Backer conventional, program HomeReady. |
| "Conventional standard" versus "Conventional" | Backer conventional, with or without the affordable programs. |
| "Cash-out" as a purpose next to "Refinance" | Purpose refinance, refinance type cash-out. |

So the vocabulary is a set of independent axes, each with a short closed list of
values. A named type such as "FHA streamline refinance" is a saved combination of axis
values plus a program reference.

Proposed core axes, for every loan family:

| Axis | Values |
|---|---|
| `family` | mortgage, vehicle, student, personal, card, business |
| `credit_structure` | closed_end, open_end |
| `secured_by` | none, dwelling, vehicle, deposit, other |
| `backer` | per family. Mortgage: conventional, fha, va, usda. Student: federal, private. Business: sba, none. |
| `program` | a registry id, or none |
| `rate_structure` | fixed, adjustable, step. Adjustable requires initial period, adjustment period, index, margin and caps. |
| `term_months` | a number |
| payment features | interest-only months, balloon month, negative amortization, temporary buydown |

Mortgage adds `purpose`, `refinance_type`, `lien`, `occupancy`, `property_type`,
`units`, `documentation` and `size_tier`. Size tier is never asserted by a publisher.
It is computed from amount, units, county and year using the limits data.

A product's identity is lender, program, rate structure, lien and credit structure.
Everything else (term, occupancy, property type, purpose, points, buydown, lock
period) is a range or option inside the product. This settles in advance the question
Australian banks answered inconsistently: an option such as an offset account or a
buydown is not a new product.

### 5.2 The same loan in four vocabularies

An FHA cash-out refinance, 30-year fixed, on a primary home, in the protocol's terms
and in two public vocabularies it relates to.

| Concept | Proposed | Loan Estimate | HMDA |
|---|---|---|---|
| Backer | `fha` | Loan Type "FHA" | `loan_type` 2 |
| Purpose | `refinance` + `cash_out` | Purpose "Refinance" | `loan_purpose` 32 |
| Rate structure | `fixed` | Product "Fixed Rate" | no introductory period |
| Term | 360 months | "30 years" | `loan_term` 360 |
| Occupancy | `primary` | (not on page 1) | `occupancy_type` 1 |
| Lien | `first` | (not on page 1) | `lien_status` 1 |

The owner decided on 2026-12-08 that the repository names MISMO formats only where a
format must be named, with no MISMO data-point mappings; converters live in
implementers' code (CLAUDE.md, "Decisions").

### 5.3 Price is a function: three levels

A publisher declares which level it provides. A consumer always knows which it got.

| Level | What is published | Who it suits | Example |
|---|---|---|---|
| 1. Examples | A few worked scenarios, each with its offer | Any lender; static web pages | JSON-LD on a rate page |
| 2. Ranges | Minimum, maximum and bands of rates actually charged, as Brazil does | Lenders without a public pricing engine | Ranges derived per lender from HMDA |
| 3. Computable | A quote tool that takes a scenario and returns offers, or the rate grid and its adjustments as data | Lenders with a pricing engine | An MCP quote tool |

Level 3 grids are the hard part: base prices by rate and lock period, plus adjustments
by credit score, loan-to-value, occupancy and more. Pricing engines already hold these
as condition trees. The quote request and response should be specified first, and the
grid format later.

Offers carry the fields a Loan Estimate uses for comparison (rate, points, APR,
payment, and the five-year totals), so an estimate can be laid beside a real Loan
Estimate.

### 5.4 Rules as data, never prose

Eligibility limits, loan limits and price adjustments are rows: a condition over
scenario fields, a result, a citation and effective dates.

- A small closed set of operators (equals, one of, at least, at most, between).
- Three possible answers: eligible, not eligible, or "need these inputs first".
- Every row cites the authority, document and section, and records when it was last
  checked. The fact is recorded and cited. Guide text is never copied.
- A validator rejects notes that carry numbers or conditions, and rejects `other`
  where a specific value exists.
- A small reference evaluator and a set of test cases ship with the protocol, so two
  implementations give the same answer.

Open choice: a minimal row format of our own, or an existing decision-table format
(DMN, which MISMO adopted for its process model in 2025, or the open-source GoRules
format). The proposal is our own rows, exportable to DMN later, because they are easy
to diff and for a model to read. See decision 5.

### 5.5 A scenario has tiers

The protocol says which inputs each step needs, and no more:

| Tier | Purpose | Inputs |
|---|---|---|
| Anonymous | An estimate | Location, price or value, loan amount, credit-score band, occupancy, property type, purpose, term. No name, no contact details. |
| Prequalify | A soft-pull offer | Adds identity and income. |
| Apply | An application | The full form. Out of scope here. |

This makes "an estimate never requires your name, email or phone" a property of the
protocol. Scenario inputs leave out characteristics a lender may not consider under
fair-lending law, except where a program's own rules require one (a reverse mortgage's
minimum age, VA service eligibility).

### 5.6 Built for AI

- **Every value explains itself.** Id, label, a one-sentence definition in original
  words, aliases people actually say ("Fannie loan", "30-year"), a question to ask the
  borrower, and what it is commonly confused with. English and Spanish.
- **Small enough to load whole.** The core vocabulary should fit in a few thousand
  tokens. Programs and rules load on demand.
- **Prompts are generated from it.** Hand-typed value lists and numbers in prompts
  drift.
- **Models do not do the arithmetic.** Reference calculators for payment, APR,
  loan-to-value and debt-to-income ship with the protocol and are exposed as tools.
- **Compliance is in the shape.** An offer states whether it is an estimate, a
  prequalification or a commitment. A product must carry the lender's NMLS id. Offers
  expire. Required disclosure text travels with the offer.
- **Everything has a source and a date**, so an agent can say how fresh a fact is.

Delivery: MCP tools and resources (for example `list_loan_types`, `describe_program`,
`check_eligibility`), plain JSON at a public URL, JSON-LD on pages, and a package.

### 5.7 Discovery, and Poppy

A company publishes a small discovery document at a well-known URL: protocol version,
NMLS id, where its product feed is, and where its quote tool is. That mirrors
`poppy.json` and `/.well-known/ucp`.

A company that also speaks Poppy lists a Personal Finance Protocol extension in its
`poppy.json`. Poppy then finds the company and signs the user in, and this protocol
describes the products. Poppy's own `ucp` extension works the same way for retail.
[poppy-extension.md](poppy-extension.md) is a first sketch.

Versioning: the protocol gets major.minor versions, as Poppy does. The registry data
(limits, program rules) gets dated releases, and every record has effective dates. Ids
are never reused or deleted, only retired.

### 5.8 What it could look like

Shapes only. The values are illustrative and the field names are not settled.

A product:

```json
{
  "protocol_version": "0.1",
  "object": "product",
  "product_id": "example-conventional-fixed",
  "lender": { "name": "Example Lender", "nmls_id": "0000000" },
  "name": "Conventional Fixed",
  "type": {
    "family": "mortgage",
    "credit_structure": "closed_end",
    "backer": "conventional",
    "program": "standard",
    "rate_structure": "fixed",
    "lien": "first"
  },
  "accepts": {
    "term_months": [120, 180, 240, 360],
    "purpose": ["purchase", "refinance"],
    "refinance_type": ["rate_term", "cash_out"],
    "occupancy": ["primary", "second_home", "investment"],
    "property_type": ["single_family", "condo", "townhouse", "two_to_four_unit"],
    "size_tier": ["conforming", "high_balance"],
    "states": ["IL", "TX"]
  },
  "pricing": { "level": "computable", "quote_tool": "get_quote_estimate" },
  "as_of": "2026-11-18"
}
```

An offer for one scenario. The payment and APR were computed, not typed; the APR here
counts only the half point.

```json
{
  "object": "offer",
  "offer_kind": "estimate",
  "product_id": "example-conventional-fixed",
  "scenario": {
    "tier": "anonymous",
    "purpose": "purchase",
    "property_value": 400000,
    "loan_amount": 320000,
    "credit_score": 740,
    "occupancy": "primary",
    "property_type": "single_family",
    "units": 1,
    "county_fips": "17031",
    "term_months": 360
  },
  "derived": { "ltv": 80, "size_tier": "conforming" },
  "rate": 6.5,
  "points": 0.5,
  "apr": 6.548,
  "monthly_principal_and_interest": 2022.62,
  "lock_days": 30,
  "as_of": "2026-11-18T15:00:00Z",
  "expires": "2026-11-19T15:00:00Z",
  "disclosures": ["Estimate only. Not a quote or a commitment to lend."]
}
```

A rule row. The 96.5% figure is the familiar FHA rule, but it has not been cited from
the handbook, which is exactly what the source block is for.

```json
{
  "object": "rule",
  "rule_id": "fha-203b-max-ltv-purchase",
  "program": "fha_203b",
  "when": { "purpose": "purchase", "credit_score": { "gte": 580 } },
  "then": { "max_ltv": 96.5 },
  "source": {
    "authority": "HUD",
    "document": "Handbook 4000.1",
    "section": "TO CITE",
    "effective_from": "TO CITE",
    "verified_on": "TO CITE"
  }
}
```

## 6. How a lender uses it

1. **One vocabulary** across its forms, pricing, chat extractors, exports and reports,
   with one generated set of display labels.
2. **Limits in one place.** A yearly update becomes one data change.
3. **Prompts and tool schemas generated from it**, so they cannot drift apart.
4. **Products get stable ids.**
5. **Agent tools in the standard shape.** A quote tool returns offers that name their
   product and scenario. Any agent can look up a loan type or check eligibility.
6. **Pages emit JSON-LD** for the products and example offers they show.
7. **Fact checks.** Every product fact an assistant states (a limit, a minimum down
   payment) is checked against the registry.
8. **Loan Estimate comparison.** An uploaded Loan Estimate and an estimate are
   described in the same terms.
9. **Exports.** A product reference can be exported; converters to licensed formats
   live in implementers' code, not here.

Safe Rate will be the first adopter.

## 7. Maintenance

**Source of truth.** Zod schemas in this repository, with JSON Schema generated from
them. Registry data lives as JSON files validated by those schemas in CI, beside the
docs, a validator and the test cases.

**What changes, and how often.**

| Data | Source | Cadence |
|---|---|---|
| Conforming loan limits | FHFA | Yearly, late November |
| FHA loan limits | HUD | Yearly, December |
| Area median income (affordable programs) | FHFA, Fannie Mae | Yearly |
| USDA income limits and eligible areas | USDA | Yearly |
| VA funding fee | VA | When the law changes |
| Fannie and Freddie eligibility and price adjustments | Their guides | Several times a year. Fannie republished its guide about monthly in 2026. |
| FHA rules | HUD handbook and letters | As issued |
| Federal student loan rates and limits | Education Department | Yearly, 1 July |
| Rate indexes | NY Fed, Treasury | Daily |
| What lenders actually originate | HMDA | Yearly |

**Process.**

- A scheduled job watches each source. When one changes, it opens a change with the
  new value and its citation.
- A model drafts rule changes from a bulletin. A person approves every one.
- Test cases with known answers stop a rule edit from changing an unrelated result.
- Each record carries the date it was last checked. Anything unchecked for too long is
  marked stale in the output, so an agent can hedge.
- A publisher with a pricing engine checks its published examples against the engine
  every night. This is the check Australia never had.

**Governance, in stages.**

1. One maintainer, working in the open, with a public issue tracker and changelog.
2. Once anyone else publishes with it, add outside maintainers and a light proposal
   process.
3. If it spreads, offer it to a neutral home.

It is not a standard before stage 2, and should not be called one.

## 8. Adoption

Australia had a law and still got poor data. There is no law here, so adoption has to
be earned.

1. **Be the first user.**
2. **Seed every lender from public data.** HMDA shows, for each lender, which loan
   types it originates, where, and at what rates and fees. From that an "observed"
   product list and rate ranges (level 2) can be published for thousands of lenders
   without asking them. A lender can then claim and correct its entry. This removes
   the empty-catalog problem.
3. **Make it what agents reach for.** If agent tools speak this protocol, the protocol
   arrives with them.
4. **Make publishing easy.** A hosted validator, and a converter from a rate sheet.
5. **Talk to the neighbours.** Poppy first. Then pricing-engine vendors and standards
   bodies, pitched as a small open profile that complements their formats, not a rival.

## 9. Phases

Sizes are relative. Time has not been estimated.

| Phase | What | Done when | Size |
|---|---|---|---|
| 0. Decide | The open decisions in section 10 | Recorded in this file | Small |
| 1. Loan vocabulary | Axes and mortgage values; the scenario type; crosswalks to HMDA and the Loan Estimate; the limits dataset; a validator | Draft 0.1 of the vocabulary, with tests | Medium |
| 2. First adopter | One lender moves its own code onto the vocabulary | One definition per concept in that codebase | Large |
| 3. Programs, rules, calculators | Mortgage program registry with citations; rule evaluator; test cases | An assistant's product facts can be checked against the registry | Large |
| 4. Products, offers, discovery | Stable product ids; offers in the standard shape; JSON-LD; discovery document; the Poppy extension; a first live feed | A stranger can validate a feed and read one | Medium |
| 5. Wider coverage | Observed catalog from HMDA and the claim flow; home equity and non-QM; vocabulary-only vehicle, personal, student | Lender profiles show evidence-backed products | Large |
| 6. Outreach | Pricing-engine vendors; standards bodies | A second publisher | Ongoing |

## 10. Decisions

**Settled.**

- The name is Personal Finance Protocol.
- It has its own repository.
- Payday loans and that class are out for now.
- It stands alone, with a Poppy extension that binds it.

**Open.**

1. **How wide the first version is.** Proposed: first-lien mortgage in full, with the
   core written so other loan families and other domains can follow.
2. **When the repository becomes public.** Proposed: before any outside code depends
   on it. Its history is kept safe to publish from the first commit.
3. **A short handle**, the way the Personal Agent Protocol has `poppy`. It names the
   discovery file and the package. "pfp" reads as "profile picture".
4. **Field naming on the wire.** Proposed: snake_case, as Poppy and the retail feeds
   use.
5. **Rule format.** Proposed: a minimal row format of our own, exportable to DMN later.
6. **Licenses.** Proposed: Apache-2.0 for schemas and code, as Poppy uses, and
   CC-BY-4.0 for text and registry data.

## 11. Risks

- **A protocol only one company uses is just that company's API.** Acceptable, since
  the internal value stands alone. Hold the word "standard" until someone else
  publishes.
- **Wrong facts in a registry agents trust.** Mitigated by citations, check dates,
  stale marking, tests, and stating plainly that it is not underwriting.
- **Advertising rules.** Publishing a rate triggers disclosure duties under
  Regulation Z, and mortgage advertising has its own rule. Offers must carry their
  disclosures. Needs a compliance read before phase 4.
- **MISMO's license.** Settled on 2026-12-08: no MISMO data-point mappings in this
  repository.
- **Maintenance load.** Fannie alone republished its guide about monthly in 2026.
  Scope the rules to what is actually used.
- **Scope creep.** The name invites every financial product. The order in sections
  4.5 and 4.6 is the guard.

## 12. Not verified

- Hong Kong: only the 2018 consultation paper was read.
- Fannie Mae's APIs: the catalog entries were seen, not the access terms.
- Section 1033: status is as of late September 2026.
- Section 1071: the full code list after the 2026 revision was not seen.
- The student-loan changes are from school and news explainers, not the statute.
- Loan Estimate paragraph numbers for purpose and loan type, the full list of product
  features, and HMDA occupancy code 3 are from memory.
- Non-mortgage families are a first pass, not a survey. State housing-agency programs
  are not listed.
- Australia's live data: three banks, three products. Enough to see the pattern.
- Section 4.6 is untested: no second domain has been attempted.

## Sources

Other countries:

- Australia: [Consumer Data Standards](https://consumerdatastandardsaustralia.github.io/standards/), [ACCC 2026 data quality survey](https://www.accc.gov.au/system/files/cdr-compliance-findings-report-observations-from-2026-data-quality-survey.pdf), [Broker Daily on data quality](https://www.brokerdaily.au/technology/19013-only-10-of-banks-have-high-quality-cdr-mortgage-data), [Stryd developer view](https://stryd.au/blog/a-software-developers-perspective-on-open-bankings-product-reference-data)
- Brazil: [Banco Central overview](https://www.bcb.gov.br/en/financialstability/open_finance), [OpenAPI repository](https://github.com/OpenBanking-Brasil/openapi)
- UK: [SME loan open data spec](https://openbankinguk.github.io/opendata-api-docs-pub/v2.4.0/smeloan/sme-loan.html)
- Hong Kong: [HKMA 2018 consultation paper](https://www.hkma.gov.hk/media/eng/doc/key-functions/finanical-infrastructure/infrastructure/20180111e1.pdf)

United States:

- [NY Fed household debt, Q3 2026](https://www.newyorkfed.org/newsevents/news/research/2026/20261110)
- [HMDA public data fields](https://ffiec.cfpb.gov/documentation/publications/loan-level-datasets/lar-data-fields/), [derived fields](https://ffiec.cfpb.gov/documentation/publications/general/derived-data-fields)
- [Regulation Z 1026.37, Loan Estimate](https://www.consumerfinance.gov/rules-policy/regulations/1026/37/)
- [CFPB credit card survey](https://www.consumerfinance.gov/data-research/credit-card-data/terms-credit-card-plans-survey/)
- [Section 1071 data points chart](https://files.consumerfinance.gov/f/documents/cfpb_small-business-lending-data-points-chart.pdf), [2026 revision summary](https://www.gtlaw.com/en/insights/2026/5/cfpb-final-rule-narrows-small-business-lending-data-collection-requirements)
- [Section 1033 status](https://www.cozen.com/news-resources/publications/2026/section-1033-compliance-date-open-banking-rule-enjoined-and-under-reconsideration)
- [Fannie Mae API catalog](https://devportal-cms-prod.fanniemae.com/apis), [Selling Guide](https://selling-guide.fanniemae.com/)
- [2027 loan limits not yet official](https://nationalmortgageprofessional.com/news/three-competing-2027-conforming-loan-limits-and-none-official)
- [MISMO mortgage-insurance quote API](https://www.mismo.org/standards-resources/mismo-product/mortgage-insurance-estimated-rate-quote-api), [MISMO API toolkit](https://www.mismo.org/standards-resources/mismo-product/api-toolkit)
- [Non-QM guide, HousingWire](https://www.housingwire.com/articles/non-qm-loans-guide/)
- [Portable mortgages](https://www.mortgagecostsguide.com/guides/portable-mortgage)
- [Student loan changes, NPR](https://www.npr.org/2026/06/10/nx-s1-5835633/student-loans-guide-education-changes-repayment-plan)
- [FDX license](https://fdx.imiscloud.com/common/Uploaded%20files/Policies/new/FDX%20API%20License%20Agreement-(11-13-2019).pdf)

Vocabularies, feeds and protocols:

- [schema.org MortgageLoan](https://schema.org/MortgageLoan), [FIBO](https://github.com/edmcouncil/fibo), [FIRE loan schema](https://github.com/SuadeLabs/fire)
- [Agentic Commerce Protocol feed spec](https://developers.openai.com/commerce/specs/feed), [Universal Commerce Protocol](http://ucp.dev/)
- [Engine by MoneyLion API](https://engine.tech/docs/api-reference/)
- [Personal Agent Protocol](https://personalagentprotocol.org/docs/spec), [its extensions](https://personalagentprotocol.org/docs/extensions)
