# Research files

The plan in `docs/plan.md` refers to several third-party files. They are not committed:
their licences differ, and some are live data from banks. `fetch.sh` downloads them
into `research/raw/`, which is gitignored.

```
bash research/fetch.sh
```

| File | What | Source |
|---|---|---|
| `cds_banking.json` | Australia's Consumer Data Standards banking API, as OpenAPI. Version 1.36.0 when read. | github.com/ConsumerDataStandardsAustralia/standards |
| `anz-list.json`, `cba-list.json`, `westpac-list.json` | Each bank's list of residential mortgage products | The banks' public product APIs |
| `anz-fixed.json`, `cba-fixed5.json`, `westpac-variable.json` | Full detail for one product per bank | The same APIs |
| `br_loans.yml` | Brazil's Open Finance open-data loans API, version 1.0.1 | github.com/OpenBanking-Brasil/openapi |
| `fire_loan.json` | The FIRE loan schema (Apache-2.0) | github.com/SuadeLabs/fire |
| `fhfa-cll-2026.xlsx`, `fhfa-cll-2027.xlsx` | FHFA's conforming loan limits by county (HERA-based full county list). Converted into `registry/limits/`. | fhfa.gov |
| `hud-fha-forward-2026.txt`, `hud-chums-index.html` | HUD's 2026 FHA forward limits by county (fixed width) and the CHUMS page with its layout. Converted into `registry/limits/`. | apps.hud.gov/pub/chums |
| `fannie-ami-tract.xlsx` | Fannie Mae's 2026 income eligibility by census tract (HomeReady, RefiNow, Duty to Serve): AMI, 80% and 50% limits. Converted into `registry/limits/fannie-ami-2026.json`. | singlefamily.fanniemae.com |
| `freddie-home-possible-eligible-2026-ami-with-tracts.xlsx` | Freddie Mac's 2026 AMI and Home Possible qualifying income by tract. Converted into `registry/limits/freddie-ami-2026.json`. | sf.freddiemac.com |
| `freddie-2026-mfi-raw-file.csv`, `freddie-medinc-readme-2025.pdf` | FHFA's 2026 Area Median Income File (HUD's estimates by tract, for housing goals), published by Freddie Mac, and its readme (the 2025 edition, the latest found). Converted into `registry/limits/fhfa-ami-2026.json`. | sf.freddiemac.com |
| `hud-hecm-2026.txt`, `hud-ml-2025-22.pdf` | HUD's 2026 HECM limits file and Mortgagee Letter 2025-22 (the 2026 maximum claim amount). Converted into `registry/limits/hud-hecm-2026.json`. | apps.hud.gov, hud.gov |
| `hud-ml-2025-23.pdf` | HUD Mortgagee Letter 2025-23, 2026 Nationwide Forward Mortgage Loan Limits: effective date, floor, ceilings | hud.gov |

## Notes

- The bank files are point-in-time samples, first pulled on 2026-11-18. Rates change
  daily, and a product id can be retired, in which case the script reports that file as
  failed and carries on.
- Australian product APIs need a version header. The lists answered to `x-v: 5` and
  the product details to `x-v: 7` when these were pulled.
- Three banks and three products are enough to see the pattern described in section
  3.1 of the plan. They are not a survey.

## Downloads that need a browser

Two sources refuse scripted downloads: FFIEC answers with a CAPTCHA page, and HUD USER with an empty response. They
aren't converted yet. To add them, download in a browser into `research/raw/`:

- **FFIEC census flat file, 2026** (released July 9, 2026): from https://www.ffiec.gov/data/census/flat-files, the
  2026 zip and the census file definitions (.xlsx) beside it. One headerless CSV row per census tract, with the FFIEC
  estimated MSA/MD median family income, the tract's income as a percent of it, and the income level. The tract key is
  state (2) + county (3) + tract (6), zero-padded.
- **HUD FY2026 income limits** (released May 1, 2026): from https://www.huduser.gov/portal/datasets/il.html, the FY2026
  data file. Keyed by HUD's income-limit areas with county FIPS codes (towns in New England), with median family income
  and the 30%, 50%, and 80% limits by household size.
