# Registry

Reference data the protocol maintains, as JSON validated by the schemas in `src/` on every `bun run test`. It is
published and versioned with the protocol, and is readable without the code.

| Path | What | Schema |
| --- | --- | --- |
| `attributes.json` | Every risk question a product can ask: type, values, unit, sources, sensitivity, where it may be used. Carrier-specific attributes use `x_<carrier>:`. | `Attribute` |
| `limits/` (gitignored) | Not kept in git: `bun run scripts/fetch-registry.ts` downloads the published tables from https://data.personalfinanceprotocol.org, checking the index signature and each file's sha256 (`bun run test` does this when they're missing). Published loan limits by county and unit count: FHFA's conforming limits (2026, 2027) HUD's FHA forward limits (2026), and HUD's 2026 HECM maximum claim amount, in cents. Built from the agencies' files by `scripts/build-limit-tables.ts`, which checks each table against the rules its source states. | `limit-table` |
| | FHA and conforming limits are set separately by HUD and FHFA, so a county can be higher under either: in 2026, 27 counties have a higher FHA limit than conforming limit. Each product points to its own program's limit (`county_fha`, `county_conforming`, `conforming_baseline`), and screening never derives one from another. | |
| | Area median income by census tract for 2026: Fannie Mae's (HomeReady), Freddie Mac's (Home Possible), and FHFA's housing-goals file (HUD's estimates), each effective as its publisher states. A product names whose AMI it uses (`incomeLimit.publisher`). **Not republished:** Fannie Mae's and Freddie Mac's terms restrict redistributing their files, and FHFA's AMI file was downloaded from Freddie Mac's site, so these three tables stay out of the public distribution (`mayRepublish` in `scripts/build-distribution.ts`) until the terms are cleared. FFIEC and HUD USER files need a browser download; see `research/README.md`. | `limit-table` |
| | FFIEC's estimated median family income by census tract for the 2026 HMDA/CRA year (`pfp:ffiec-ami-2026`, publisher `FFIEC`), from its 2026 census file: the median of the tract's MSA/MD, or of the state's non-metro area. Federal, and in the public distribution, so a product needing a published tract-level AMI can name `publisher: "FFIEC"`. FFIEC's areas aren't HUD's: in most counties the two medians differ. | `limit-table` |
| `guidelines/` | Guidelines the protocol maintains. `pfp:fannie-mae-conventional-du`: Fannie Mae's conventional eligibility for Desktop Underwriter loan casefiles (no minimum score, Classic FICO or VantageScore 4.0, tri-merge, 50% DTI, the county conforming limit) and every LTV cell of the DU matrix as rules by occupancy, units, purpose, rate type, first-time buyer, and loan size, from the Selling Guide published 2026-11-04, the Eligibility Matrix of 2026-08-05, and LL-2026-06. Each term and rule cites its section and URL. Manual underwriting is not covered. | `guideline` |
| | HUD's FY2026 income limits (effective May 1, 2026), by HUD area: area median family income (`pfp:hud-ami-2026`, keyed `1703199999`: state, county, and county subdivision, 99999 for a whole county) and the low (80%), very low (50%), and extremely low (30%) limits for 1 to 8 people (`pfp:hud-il-low-2026` and the others, keyed `1703199999-4`). In New England HUD's areas are towns, so a scenario there gives `geo.countySubdivision`. HUD adjusts and caps its limits, so they aren't the median times a percentage: a program that uses them points to the limit (`incomeLimit: { ref: "income_limit_low" }`) with the scenario's `householdSize`. Federal, and in the public distribution. | `limit-table` |
| | `pfp:fha-203b`: FHA Section 203(b) forward mortgages from HUD Handbook 4000.1 Update 18: a 500 score floor, LTV of 96.5% for purchases, 97.75% for rate and term refinances, 80% cash-out, and 90% below a 580 score, principal residences of one to four units, no DTI limit for a TOTAL Mortgage Scorecard accept and 50% for manual underwriting (43% below 580), identity-of-interest (85%), non-occupying borrower (75%), and refinance-occupancy (85%) limits, and FHA's county limit. A federal publication. | `guideline` |
| | `pfp:fha-streamline`: FHA streamline refinances, from the same handbook: an existing FHA loan only, any occupancy, and no score floor, LTV, CLTV, or county limit (the maximum comes from the existing balance, not modelled). | `guideline` |
| `index.json` | The records kept in this repository (attributes, question sets, guidelines) with a sha256 of each, rebuilt by `bun run build`. The limit tables' signed index is the published one. | — |
| `question-sets/` | Shared insurance question sets. National sets (`pfp:homeowners`, `pfp:auto`) list the questions most carriers ask. State sets list a state's differences: questions it removes or requires. | `question-set` |

Rules for what goes in:

- **Every guideline term cites its document, section, and URL**, with the date checked against the primary source.
- **Every state difference cites its source** (document and section), the date it was checked, and a review status:
  `sourced`, or `needs_counsel_review` until someone qualified confirms it. A difference with no source doesn't go in.
- **National sets leave out questions some states prohibit**, such as sex or marital status for auto. A carrier that
  may ask one adds it to its own questionnaire; state sets remove it where it isn't allowed.
- **No guide or regulation text is copied.** Record the fact and cite where it comes from.
- **Change a set by publishing a new version.** Products name the version they follow, and screening reports a product
  that follows an old one.
