---
title: Personal Finance Protocol
description: An open standard for shopping for loans and savings with your AI agent. Lenders answer in one format, and they don't learn who you are until you choose them.
---

{{status}}

# Shop for loans and savings with your AI agent

An open standard. Lenders answer in one format, and they don't learn who you are until you choose them.

[Read the spec](/spec/) · [Quickstart](/quickstart/) · [See a demo](/demos/)

## How it works for you

1. **You tell your agent what you need.** For example, a {{example-amount}} loan to buy a home in {{example-state}}.
2. **Your agent sends a quote request.** It carries the loan's shape: amount, state, credit score. Never your name.
3. **Lenders answer in one format,** by API, email or their own portal. Your agent compares like with like.
4. **You choose a lender.** Only then does your agent share who you are, and only with your signed consent.
5. **Your agent sees it through:** the Loan Estimate, the lender's conditions and the documents you sign.

The quote request from step 2. Money is always in whole cents, so {{example-cents}} is {{example-amount}}. There's no name in it.

{{example}}

[See the full quote request schema](/schemas/quote-request/)

## Who it's for

### Personal agents
- One way to ask every lender, bank and insurer.
- One format to compare the answers.

### Lenders, banks and insurers
- Requests arrive without a name, by webhook, email, text, portal or a queue you pull.
- You answer once, in one format.

### Registries
- Anyone can host signed product records and provider profiles.
- Readers check each signature themselves.

## Built on what already works

- **Sign-in:** the Personal Agent Protocol.
- **Discovery:** a manifest at `/.well-known/personal-finance.json`.
- **Transport:** REST and MCP, the same operations on both.
- **Integrity:** every request is signed, under RFC 9421.
- **Consent:** signed mandates, scoped to one provider and named fields.

## Start here

- [Spec](/spec/): how the protocol works.
- [Schemas](/schemas/): every record, with a stable URL and a stability label.
- [Fields](/fields/): what each field means.
- [Registry](/registry/): reference data, each fact with its source and date.
- [Changelog](/changelog/): every version, dated.
