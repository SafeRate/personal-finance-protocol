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
| `hud-il-fy26.xlsx` | HUD's FY2026 income limits ("Data for Section 8 Income Limits", Section8-FY26.xlsx), effective May 1, 2026: median family income and the low (80%), very low (50%), and extremely low (30%) limits for 1 to 8 people, by HUD area (a county, or a town in New England). Its second sheet describes every column. Downloaded by hand. Converted into `registry/limits/hud-ami-2026.json` and `hud-il-*-2026.json`. | huduser.gov |
| `hud-il-national-nonmetro-fy26.xlsx`, `hud-il-s235-s236-fy26.xlsx` | HUD's FY2026 national non-metro very low-income limit (one row) and the Section 235, 236, and BMIR program limits. Downloaded by hand with the file above; not converted. | huduser.gov |
| `ffiec-census-2026.zip`, `ffiec-census-definitions-2026.xlsx`, `ffiec-census-2026.pdf` | FFIEC's 2026 census flat file (release of July 9, 2026): one headerless CSV row per census tract, 1,212 fields, with its data dictionary and release notes. Downloaded by hand. Field 14, the FFIEC estimated MSA/MD median family income, is converted into `registry/limits/ffiec-ami-2026.json`. | ffiec.gov |
| `hud-4000-1.pdf` | HUD Handbook 4000.1, FHA Single Family Housing Policy Handbook, Update 18 (last revised 2026-08-12), 1,872 pages. The source of `registry/guidelines/fha-203b.json`. A federal publication. | hud.gov |
| `va-26-7-ch03.html`, `va-26-7-ch06.html` | VA Pamphlet 26-7, Chapter 3, The VA Loan and Guaranty (published 2026-07-08), and Chapter 6, Refinancing Loans (published 2026-07-09), saved from KnowVA in a browser. The sources of `registry/guidelines/va.json` and `va-irrrl.json`, with Chapter 4. | knowva.ebenefits.va.gov |
| `usda-3555-consolidated.pdf` | The consolidated HB-1-3555 (signed 2026-03-02, chapters revised to 2025-11-25), downloaded by hand. Fills the maximum loan (7.2) and income limit (9.2, Appendix 5) in `usda-guaranteed.json`. | usda.gov |
| `usda-3555-ch08-draft.pdf`, `usda-3555-ch10.pdf`, `usda-3555-ch11.pdf`, `usda-3555-ch12-draft.pdf` | USDA HB-1-3555: a draft of Chapter 8 (Applicant Characteristics, 2024-10-01), Chapters 10 (Credit Analysis, revised 2025-08-05) and 11 (Ratio Analysis, revised 2025-11-25), and a draft of Chapter 12 (Property, 2024-11-07), downloaded in a browser (rd.usda.gov refuses scripts). The sources of `registry/guidelines/usda-guaranteed.json`. Federal publications. | rd.usda.gov |
| `va-26-7-ch04.html` | VA Lenders Handbook (VA Pamphlet 26-7), Chapter 4, Credit Underwriting, version of 2026-08-25, saved from KnowVA in a browser (KnowVA refuses scripts). Its residual income tables (Tables 9-11) are converted into `registry/limits/va-residual-income-2026.json`. A federal publication. | knowva.ebenefits.va.gov |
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

Three sources refuse scripted downloads: FFIEC answers with a CAPTCHA page, HUD USER with an empty response, and USDA
Rural Development with a 403. Download them in a browser into `research/raw/` under the names below, then run
`bash research/fetch.sh manual` to write their receipts. All three are converted:

- **FFIEC census flat file, 2026** (released July 9, 2026): from https://www.ffiec.gov/data/census/flat-files, the
  2026 zip, saved as `ffiec-census-2026.zip`, the census file definitions beside it (`ffiec-census-definitions-2026.xlsx`),
  and the release notes PDF (`ffiec-census-2026.pdf`). One headerless CSV row per census tract, with the FFIEC
  estimated MSA/MD median family income, the tract's income as a percent of it, and the income level. The tract key is
  state (2) + county (3) + tract (6), zero-padded.
- **HUD FY2026 income limits** (released May 1, 2026): from https://www.huduser.gov/portal/datasets/il.html, the Data
  tab, "Data for Section 8 Income Limits in MS EXCEL", saved as `hud-il-fy26.xlsx`. Despite the heading, these are
  HUD's general income limits, which many programs beyond housing vouchers use. Keyed by HUD's income-limit areas with county FIPS codes (towns in New England), with median family income
  and the 30%, 50%, and 80% limits by household size.
- **USDA guaranteed loan income limits, FY 2026** (PN 657, effective July 13, 2026): HB-1-3555 Appendix 5, from
  https://www.rd.usda.gov/sites/default/files/rd-grhlimitmap.pdf, saved as `usda-grh-income-limits.pdf` (343 pages:
  a clickable state map, then every area's very low, low and moderate limits for 1 to 8 people). Converted into
  `registry/limits/usda-guaranteed-income-2026.json` (the moderate limit) by scripts/build-limit-tables.ts, which
  reads it with `pdftotext` (poppler-utils) and finds each area's counties in `hud-il-fy26.xlsx`, which it needs.
