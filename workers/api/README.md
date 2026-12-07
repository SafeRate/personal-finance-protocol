# Data and lookup API

One Cloudflare Worker (Hono) on three hostnames:

| Hostname | Serves |
| --- | --- |
| `data.personalfinanceprotocol.org` | The published registry: `index.json` (signed), `keys.json`, and every file the index lists, from a private R2 bucket. Files are named by a hash of their content and cached for good, and `.gz` files are served as `application/gzip` (decompress them yourself), so you get exactly the bytes whose sha256 the index lists. Byte ranges are supported, and a bad range gets 416. |
| `api.personalfinanceprotocol.org` | Read-only lookups, answered by the protocol's own code from the same files. |
| `personalfinanceprotocol.org` | The project's manifest, UCP and A2A documents and `security.txt`, answered here. The website behind a password until launch: its pages from the app (`apps/site`) over the `SITE` binding, and its videos' files at `/media/<name>` from the same bucket, under `media/` (`scripts/deploy-videos.ts` publishes them). A video file's name carries its content's hash, so it is cached for a year once the site is open, and byte ranges are supported so a player can seek. |

Staging is `data-staging.`, `api-staging.` and `staging.`.

## Lookups

| Request | Answer |
| --- | --- |
| `GET /v1/limits?limit=county_conforming&county=06037&units=1&date=2026-11-27` | The limit in cents, its table, publisher, source, and check date. `limit` is `conforming_baseline`, `county_conforming`, `county_fha`, or `hecm_national_limit` (no county or units). |
| `GET /v1/loan-limit-class?amountCents=90000000&county=06037&units=1` | `conforming`, `high_balance`, or `jumbo`, with the baseline and county limit used. |
| `GET /v1/ami?tract=17031010100&publisher=Fannie%20Mae&date=2026-07-01` | Area median income for a tract (or `county=`) under a publisher's table (`Fannie Mae`, `Freddie Mac`, `FHFA`), with its 80% and 50% figures. |
| `GET /v1/ami?county=01001&publisher=HUD` | HUD's area median family income for a county; in New England add `subdivision=` (the town's five-digit county subdivision FIPS). It links to `/v1/income-limit` rather than computing 80% and 50%: HUD's limits are adjusted and capped. |
| `GET /v1/income-limit?county=17031&householdSize=4` | HUD's low (80%), very low (50%), and extremely low (30%) income limits for that household size (1 to 8), with their sources; `level=low` for one; `subdivision=` for a New England town. |
| `GET /v1/question-sets/resolve?set=pfp:auto&state=MI` | The set's questions as asked in that state, and any the state prohibits. |
| `GET /v1/guidelines` | The guidelines published, with their versions and how many terms and rules each has. |
| `GET /v1/guidelines/pfp:fannie-mae-conventional-du` | A guideline as published: every term and rule with its source and check date. |
| `GET /v1/guidelines/pfp:fannie-mae-conventional-du/cell?occupancy=investment&units=2&purpose=purchase&rateType=fixed&firstTimeBuyer=false&loanLimitClass=conforming` | The guideline's limits in one cell of its matrix (here 75% LTV), whether a cap must not be reached (`exclusiveCaps`), the rules behind it with their sources, and any field the rules still need. Parameters are field-dictionary ids. |
| `POST /v1/guidelines/pfp:fannie-mae-conventional-du/compare` | Body: a financing product (up to 256 KB). Its terms compared with the guideline's, and its rules cell by cell, grouped into regions with a one-line summary each; `?cells=true` adds every differing cell. |
| `GET /v1/index` | The signed index. |

`date` defaults to today. Anything outside the published tables is a 404, not a guess.

`/v1/loan-limit-class` also accepts `amount=`, the name it had before `amountCents`.

Browsers may call every route from any page: preflight requests (`OPTIONS`) are answered for `GET`, `HEAD` and `POST`
with the headers callers send, request-signing headers included. No cookies are used. Per client address, a minute at
a time: 30 guideline comparisons, 60 registry writes and letter checks, 60 registry searches (providers, product
search, institution facts, record listings, the snapshot) and 120 MCP calls; past that the answer is 429 with
`retry-after`. These limits are approximate: Cloudflare counts per location, on each machine, and syncs the counts in
the background, so a flood is held within seconds but a slow, steady client can go past the number. Checked on
staging 2026-12-01: 600 searches in 10 seconds, 382 refused; 162 spread over 75 seconds, none refused. An exact limit
would need a Durable Object. The snapshot is served from Cloudflare's cache for five minutes.

## Verifying what you download

`verifyRegistryIndex(index, keys)` checks the index's ES256 signature against `keys.json` (also in the repository at
`registry/keys.json`), and `fileMatches(bytes, ref)` checks a downloaded file against the sha256 the index lists. A
mirror can serve the files; this is how anyone checks they're the protocol's.

## Deploying

Everything goes through the `personal-finance-protocol-api` Doppler project's deploy token, never a personal login:

```
doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts staging
doppler run -p personal-finance-protocol-api -c prd -- bun run scripts/deploy-data.ts production
```

The buckets `pfp-data-staging` and `pfp-data-prod` are created once by a person. The deploy token's R2 access is limited
to them and works only through R2's S3 API, so uploads use `scripts/s3.ts` with `R2_ACCESS_KEY_ID` and
`R2_SECRET_ACCESS_KEY`, derived from the token. The script builds the distribution (`scripts/build-distribution.ts`), signs the index with `PFP_INDEX_SIGNING_KEY`, uploads only
files not yet published and the index last, deploys the Worker, and checks the live index. A new signing key comes from
`scripts/make-index-key.ts`, which adds the public half to `registry/keys.json` and writes the private half to stdout
for Doppler.
