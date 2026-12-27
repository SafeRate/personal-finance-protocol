---
title: Personal Finance Protocol
description: An open, signed standard for the handoff between people, their AI agents and financial institutions. One verifiable format across MCP, WebMCP, A2A, UCP, OpenAPI and REST.
---

{{status}}

# The open, signed standard for personal finance

Solving the handoff between people, their AI agents, and financial institutions. One verifiable format across **MCP, WebMCP, A2A, UCP, OpenAPI and REST**, with **OAuth 2.1, Poppy and portable DIDs**, so nobody has to start over, screen-scrape, or take an AI's word for it.

[Read the spec](/spec/) · [Quickstart](/quickstart/) · [See a demo](/demos/)

## Why it's built this way

- **A clean handoff from AI to action:** today, an AI conversation about a loan or policy ends at a generic link and a blank form. PFP carries structured scenarios, consents, quotes, conditions and documents between any agent and any provider, in both directions.
- **Certainty when AI can make things up:** products, quotes, prequalification letters, property facts, e-signatures and consents are signed with classical and post-quantum keys. Shoppers, lenders, agents and AI tools check who said what, and when, and that nothing changed since.
- **Profiles people own and take with them:** people control their own financial profile and identity, never locked into one website, AI platform or custodian. Verified facts and documents move with the person, who shares only what each provider asks for, under signed consents with separate, revocable permissions for calls, texts, credit pulls and E-SIGN.
- **Real rules, not AI guesswork:** the live MCP and OpenAPI tools screen against cited US loan limits and each provider's own signed rules, and return the exact reasons or what's still needed. Shoppers aren't misled, and lenders receive requests that fit.
- **A person in the loop where it matters:** AI agents can search, compare and prepare. Sharing a Social Security number, date of birth or documents, pulling hard credit, locking a rate and signing need the person present, with a signed mandate.
- **Open to every service:** property data, market data and e-signature services sign records under their own domain's keys, so a provider can verify them without a custom integration for each one.

## Built to interoperate

- **Agent and API transports:** MCP (a live public connector at `api.personalfinanceprotocol.org/mcp`), WebMCP in the browser, A2A Agent Cards, UCP profiles and capabilities, OpenAPI 3.1 (`/openapi.json`) and plain REST.
- **Identity, sign-in and signing:** OAuth 2.1, Poppy (Personal Agent Protocol), WebAuthn passkeys, W3C DIDs (`did:plc`, `did:web`), RFC 9421 request signatures with IETF Web Bot Auth (so lenders and their CDNs can check which agent is calling), JWS, and NIST FIPS 204 post-quantum signatures (ML-DSA).
- **US finance and data standards:** built for US personal finance, with FHFA and HUD loan limits cited from their sources, NMLS, FDIC and NCUA identifiers, Loan Estimates and E-SIGN consent, while compliance determinations stay with the provider. Published as JSON Schema 2020-12 with a language-neutral conformance suite, transactions aligned to FDX, schema.org JSON-LD for product pages, and existing mortgage formats named for export.
- **Open and royalty-free:** code and JSON Schemas are Apache-2.0, and the specification and reference data are CC BY 4.0. Started by [Safe Rate](https://saferate.com) as founding member and reference implementer, it is open to any lender, broker, service, registry or AI platform with no licensing fees and no gatekeeper.

## Who it's for

### People and their AI agents
- Keep your own profile, verified facts and documents, and take them to any website, app or AI agent instead of entering everything again on every site.
- Screen against cited loan limits and signed rules, and compare signed quotes like with like: rate, APR, points, credits, fees and adjustments. An estimate is never mistaken for a lock.
- Choose what each provider sees, and remove documents or revoke access at any time.

[Watch an agent get three quotes](/demos/three-quotes/)

### Lenders, banks, brokers and insurers
- Publish signed product rules and say up front what you accept: anonymous quote requests where they fit, or full applications where you need more, as an insurer or SBA lender usually does. When a shopper chooses you, their contact details arrive with when each was verified and what they agreed to.
- Receive requests by webhook, email, text, portal or a queue you pull, yourself or through a managed host. Your domain and keys stay yours, so you can leave the host at any time.
- Verify signed property facts, e-signatures and consents directly, and send verifiable quotes and prequalification letters back to any agent or shopper.

[What reaches you, and how to join](/join/)

### Data and verification services
- Sign property data, market data, e-signature evidence, identity or credit checks under your own domain's keys.
- Any lender, platform or agent checks where each fact came from, and whether it's an estimate or an official determination.

[See the ecosystem](/ecosystem/)

### Registries and platforms
- Anyone can host signed product records, provider profiles and directories, or run a managed host that brings providers on quickly.
- Look up a US bank, credit union or lender to see whether it's on PFP or reachable through a service, with every signature checked independently.

[Read how registries work](/spec/#11a-registries)

## How a handoff moves

1. **Publish and screen.** Providers publish signed products, profiles and requirements. Shoppers and their agents screen against cited limits and real rules to see what fits and what each provider asks for.
2. **Request and quote.** The agent sends only the fields a provider requires, without a name where the provider accepts that. Providers reply in one signed format with rate, APR, points, credits, fees and any price adjustments.
3. **Choose and consent.** When the shopper chooses a provider, sharing data, authorizing credit, locking and signing go through the person, with signed mandates that give the shopper control and the provider an audit trail.
4. **Verify and close.** Signed property facts, prequalification letters, Loan Estimates, underwriting conditions and certified e-signatures move back and forth in the same standard.
5. **Direct or hosted.** Providers [host themselves or join through a managed host](/join/), and registries and directories let agents work across the US market from day one.

[See it happen, step by step](/demos/three-quotes/)

## For builders

- [Quickstart](/quickstart/): install the npm package (`personal-finance-protocol`), call the live MCP connector or the OpenAPI spec, and validate a record.
- [Provider kit](/kit/): a step-by-step guide and coding-agent skill for lenders, brokers and services joining PFP.
- [Checker](/check/): check a manifest, keys and signed records in your browser.
- [Spec](/spec/): how the protocol works.
- [Schemas](/schemas/): every record, with a stable URL and a stability label.
- [Fields](/fields/): what each field means.
- [Registry](/registry/): reference data, each fact with its source and date.
