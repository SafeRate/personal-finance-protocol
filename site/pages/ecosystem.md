---
title: The ecosystem
description: Data and verification services, AI platforms, registries and managed hosts, and how each plugs into the Personal Finance Protocol.
---

# The ecosystem

[Who's on PFP](/directory/) · [Join](/join/)

Providers offer the products. Around them, services sign the facts and checks a decision needs, AI platforms carry the shopper's side, and registries and hosts keep it all findable. Each one signs under its own domain, so anyone can check what it said without a custom integration.

## Data and verification services

A service adds facts or proof to a shopper's transaction. It publishes its keys at its domain, signs what it produces, says where each fact came from, and receives personal data only under the person's consent.

- **Credit.** A credit pull needs the person's signed authorization, and a hard pull needs them present (`authorize_credit`). The report is recorded against that authorization (`record_credit_report`).
- **Identity, KYC and AML.** Identity verification, OFAC and other sanctions screening, politically exposed persons and fraud signals: the checks a provider's product can require before an account opens.
- **Income, employment and assets.** Verifications recorded on an application the shopper shared (`record_verification`).
- **Property data.** Signed property facts about one address: flood zone, roof, stories, claims history. Each fact says whether it's an estimate or an official determination.
- **Market data.** Rate and Treasury data, signed by the publisher under its own domain.
- **E-signature.** A signing service submits the evidence it signed (`submit_signature_evidence`), and the provider checks it.
- **Appraisal, underwriting and settlement.** Appraisal updates, automated underwriting findings, and wire instructions signed by the settlement agent's institution. Closing is still under review in the spec.

The rules are in [roles and access](/spec/#16-roles-and-access). To join as a service, the [provider kit](/kit/) covers keys and a manifest, and [join as a provider](/join/) covers registering.

## AI platforms and agent builders

Assistants and agents carry the shopper's side: search products, screen against cited limits and signed rules, request quotes, and prepare applications. The person stays in the loop for what only they may do: sharing their SSN, date of birth or documents, authorizing credit, locking, and signing.

- Connect to the live MCP connector at `api.personalfinanceprotocol.org/mcp`, or the [OpenAPI spec](https://api.personalfinanceprotocol.org/openapi.json).
- WebMCP in the browser, A2A Agent Cards and UCP profiles are supported too.
- **Prove who's calling.** An agent can sign its requests with RFC 9421 and IETF Web Bot Auth (still a draft), with keys its operator publishes, so a lender or the CDN in front of it can tell a real agent from a bot claiming to be one. Agents that run on a person's own computer sign with their own keys or the person's sign-in. See [Web Bot Auth](/spec/#web-bot-auth).
- Start with the [quickstart](/quickstart/).

An agent's signature says which agent made a call, never what the person approved. A credit pull, sharing an SSN, a lock or a signature still needs the person's own signed mandate, and quotes, letters and facts are signed by the provider or service that stated them.

## Registries, directories and managed hosts

- **Registries** pin each publisher's keys, check every record's signature, and serve them to anyone. Anyone may run one and mirror another. See [registries](/spec/#11a-registries).
- **Directories** list US institutions from signed public records, with whether each is on PFP or reachable through a service. A data publisher can list institutions that haven't joined, and a joined institution's own profile takes over its listing.
- **Managed hosts** run a provider's endpoints under the provider's own domain and grant. See [join as a provider](/join/#use-a-managed-host).

## Investment firms and Treasuries

- **Treasuries.** Bills, notes, bonds, TIPS and floating-rate notes are `instrument` records, with their auction results and daily signed prices, as reference data. `search_instruments` finds them by kind, maturity or CUSIP, each with its latest price and yield.
- **Investment products.** Brokerage and advisory accounts have a record of their own, with account types, custody and fees, publishable from 0.110.0 and found with `search_investment_products`.
- **Firms.** Broker-dealers, investment advisers and fund sponsors are listed in the directory.

## Talk to us

[join@personalfinanceprotocol.org](mailto:join@personalfinanceprotocol.org)
