# Step 1: Survey

Find out what the company is, what it offers, and what its systems already do, so the design builds on them. Look at
the code and configuration you can see, then ask the engineer about the rest. Write `plan/survey.md` from the template
at the end.

## What kind of provider

PFP names the role `provider` for anyone who answers shoppers: lenders, banks, insurers, brokers and agencies
([section 16](https://personalfinanceprotocol.org/spec/#16-roles-and-access)). Which kind matters for the design:

| The company is | It usually needs | Watch for |
| --- | --- | --- |
| A mortgage lender (retail or direct) | Financing products, quote responses, applications, conditions, locks; Loan Estimates if it quotes after applications | Licenses per state; loan officers as person profiles; TRID timing is for counsel |
| A mortgage broker | The same, quoting `onBehalfOf` the lender of record, with `brokerCompensation` | A `wholesale_approval` relationship from each lender it quotes for ([section 10](https://personalfinanceprotocol.org/spec/#10-acting-for-someone-else)) |
| A wholesale lender | Products, a profile that routes to its approved brokers (`network`) | Relationships it attests to |
| A bank or credit union | Deposit products (APY, tiers, CD terms); account openings; perhaps mortgages and HELOCs too | Truth in Savings disclosures; an APY must agree with its rate ([section 5](https://personalfinanceprotocol.org/spec/#5-screening-and-explanations)) |
| An insurance carrier | Insurance products, state question sets | Carrier appointments for agents; questions a state prohibits |
| An insurance agency | Quotes `onBehalfOf` its carriers, with the `chain` of intermediaries | A `carrier_appointment` for every hop ([section 14](https://personalfinanceprotocol.org/spec/#14-routing)) |

Several can apply. Record each.

## What to look for

- **Identity and licensing data:** the legal name, the NMLS id or NPN, the states licensed, and where that data lives
  (an HR or licensing system, a spreadsheet, NMLS itself). Licenses become signed records.
- **Products:** where product terms live (a product catalog, a pricing engine's configuration, the website, PDFs), and
  who owns them. PFP products carry terms and rules, never rate sheets or price adjustments
  ([README, Conventions](https://personalfinanceprotocol.org/overview/#conventions)).
- **Pricing:** how a quote is produced today (a pricing engine, a loan officer, a rate sheet), and how fast.
- **Intake:** how leads and applications arrive now (a web form, a lead vendor, a loan origination system, email), and
  where an application lives after it arrives.
- **Systems of record:** the loan origination or core banking or policy system, and its APIs.
- **Consent and disclosures:** how the company records consent and e-sign consent today, and which disclosures it must
  present.
- **Web and API:** the domains it controls, whether it already serves anything under `/.well-known/`, an API gateway,
  an OAuth server, an MCP server, and whether it publishes `poppy.json` (the Personal Agent Protocol, which PFP uses for
  sign-in).
- **Keys:** whether it has a KMS or HSM, and who may create keys.
- **Hosting appetite:** whether it wants to run endpoints itself or would rather use a managed host
  ([section 11b](https://personalfinanceprotocol.org/spec/#11b-managed-hosting)).

If the company already serves a manifest, run the live check now (see `validate.md`) and record the result.

Ask, don't guess, about anything run by a vendor (a pricing engine, a loan origination system, an identity provider).
Ask the engineer who in the company decides on licensing, disclosures and data sharing: the design will need them.

## Template: `plan/survey.md`

```markdown
# Survey: <company> (fictional names in examples)

## The company
- Kinds of provider: <lender | broker | wholesale lender | bank | credit union | carrier | agency>
- Legal name, NMLS id or NPN: <...>  States: <...>
- Domains it controls: <...>

## What it offers
| Family | Products | Where the terms live | Owner |
| --- | --- | --- | --- |

## Systems
| System | What it does | Vendor or in-house | API | Notes |
| --- | --- | --- | --- | --- |

## How business arrives and is answered today
<intake, pricing, response times, who answers>

## Consent, disclosures and keys
<how consent and e-sign consent are recorded; disclosures it must present; KMS or HSM>

## What's live
<output of the live check, if any manifest is served>

## Open questions for the engineer
- <...>
```
