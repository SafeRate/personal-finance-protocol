---
title: Personal Finance Protocol
description: An open standard for shopping for loans and savings, yourself or with your AI agent. Lenders answer in one format, and they don't learn who you are until you choose them.
---

{{status}}

# Shop for loans and savings, yourself or with your AI agent

An open standard. Lenders answer in one format, and they don't learn who you are until you choose them.

[Read the spec](/spec/) · [Quickstart](/quickstart/) · [See a demo](/demos/)

## Who it's for

### People and their AI agents
- One way to ask every lender, bank and insurer, on a site or through your own agent.
- One format to compare the answers.

[Watch an agent get three quotes](/demos/three-quotes/)

### Lenders, banks and insurers
- Requests arrive without a name, by webhook, email, text, portal or a queue you pull.
- You answer once, in one format.

[See the same request at a lender's desk](/demos/lenders-desk/)

### Data and verification services
- Signing, identity, credit, income and property data, each signed with your own keys.
- Lenders and agents check where every fact came from, and whether it was verified or estimated.

[Read about services](/spec/#16-roles-and-access)

### Registries
- Anyone can host signed product records and provider profiles.
- Readers check each signature themselves.

[Read how registries work](/spec/#11a-registries)

## How it works for you

1. **You say what you need, on a site or to your agent.** For example, a {{example-amount}} loan to buy a home in {{example-state}}.
2. **Your agent sends a quote request.** It carries the loan's shape: amount, state, credit score. Never your name.
3. **Lenders answer in one format.** They reply by API, email or their own portal, and your agent compares like with like.
4. **You choose a lender.** Only then does your agent share who you are, and only with your signed consent.
5. **Your agent sees it through.** That covers the Loan Estimate, the lender's conditions and the documents you sign.

[See it happen, step by step](/demos/three-quotes/)

## For builders

- [Quickstart](/quickstart/): read the manifest, ask the public connector and validate a record.
- [Spec](/spec/): how the protocol works.
- [Schemas](/schemas/): every record, with a stable URL and a stability label.
- [Fields](/fields/): what each field means.
- [Registry](/registry/): reference data, each fact with its source and date.
