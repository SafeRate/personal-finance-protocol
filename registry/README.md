# Registry

Reference data the protocol maintains, as JSON validated by the schemas in `src/` on every `bun run test`. It is
published and versioned with the protocol, and is readable without the code.

| Path | What | Schema |
| --- | --- | --- |
| `attributes.json` | Every risk question a product can ask: type, values, unit, sources, sensitivity, where it may be used. Carrier-specific attributes use `x_<carrier>:`. | `Attribute` |
| `limits/` (gitignored) | Not kept in git: `bun run scripts/fetch-registry.ts` downloads the published tables from https://data.personalfinanceprotocol.org, checking the index signature and each file's sha256 (`bun run test` does this when they're missing). Published loan limits by county and unit count: FHFA's conforming limits (2026, 2027) HUD's FHA forward limits (2026), and HUD's 2026 HECM maximum claim amount, in cents. Built from the agencies' files by `scripts/build-limit-tables.ts`, which checks each table against the rules its source states. | `limit-table` |
| | FHA and conforming limits are set separately by HUD and FHFA, so a county can be higher under either: in 2026, 27 counties have a higher FHA limit than conforming limit. Each product points to its own program's limit (`county_fha`, `county_conforming`, `conforming_baseline`), and screening never derives one from another. | |
| | Area median income by census tract for 2026: Fannie Mae's (HomeReady), Freddie Mac's (Home Possible), and FHFA's housing-goals file (HUD's estimates), each effective as its publisher states. A product names whose AMI it uses (`incomeLimit.publisher`). **Not republished:** Fannie Mae's and Freddie Mac's terms restrict redistributing their files, and FHFA's AMI file was downloaded from Freddie Mac's site, so these three tables stay out of the public distribution (`mayRepublish` in `scripts/build-distribution.ts`) until the terms are cleared. FFIEC and HUD USER files need a browser download; see `research/README.md`. | `limit-table` |
| `index.json` | The records kept in this repository (attributes, question sets) with a sha256 of each, rebuilt by `bun run build`. The limit tables' signed index is the published one. | — |
| `question-sets/` | Shared insurance question sets. National sets (`pfp:homeowners`, `pfp:auto`) list the questions most carriers ask. State sets list a state's differences: questions it removes or requires. | `question-set` |

Rules for what goes in:

- **Every state difference cites its source** (document and section), the date it was checked, and a review status:
  `sourced`, or `needs_counsel_review` until someone qualified confirms it. A difference with no source doesn't go in.
- **National sets leave out questions some states prohibit**, such as sex or marital status for auto. A carrier that
  may ask one adds it to its own questionnaire; state sets remove it where it isn't allowed.
- **No guide or regulation text is copied.** Record the fact and cite where it comes from.
- **Change a set by publishing a new version.** Products name the version they follow, and screening reports a product
  that follows an old one.
