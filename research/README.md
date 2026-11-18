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

## Notes

- The bank files are point-in-time samples, first pulled on 2026-11-18. Rates change
  daily, and a product id can be retired, in which case the script reports that file as
  failed and carries on.
- Australian product APIs need a version header. The lists answered to `x-v: 5` and
  the product details to `x-v: 7` when these were pulled.
- Three banks and three products are enough to see the pattern described in section
  3.1 of the plan. They are not a survey.
