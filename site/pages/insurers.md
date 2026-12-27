---
title: For insurers and agencies
description: Insurance quotes and applications on the Personal Finance Protocol, for carriers, managing general agents, wholesale brokers and agencies.
---

# For insurers and agencies

Carriers, managing general agents, wholesale brokers, retail agencies and insurance brokers receive quote requests and applications in the same signed format lenders use. Homeowners insurance is an early preview: its product and quote shapes are experimental and may change before they're marked stable.

[Who's on PFP](/directory/?category=insurance) · [Join as a provider](/join/)

## Quotes

Most insurers need the property's address to quote. A shopper's anonymous scenario carries only the state and county, so an insurer lists the property address (and, for a second home or rental, the home address) as something it needs first. The quote request reaches you once the shopper has shared it with you under a signed consent naming you. Or take full applications only.

| What arrives | What you do |
| --- | --- |
| `quote_request.created`, or `application.delivered` when you take applications | Answer with a signed quote: deductibles by peril, how the dwelling and roof are valued, endorsements and exclusions, the mortgagee clause and the carrier's financial-strength ratings. Or ask for what's missing, or decline |
| `response.overdue` | You missed the answer time your own profile promised |
| `contact.released` | The shopper chose you. Their contact details arrive in this webhook only |

Property details can arrive as signed property facts from a data service, so you can check where a roof's age or a flood zone came from and whether it's an estimate or an official determination.

## Applications

Applying for a policy you quoted is an application of kind `insurance`, on the same consent, documents and status as a loan. Its outcomes are approved, conditionally approved, counteroffered or denied.

## Distribution, checked hop by hop

A quote given for a carrier names the carrier and every intermediary in order. Each hop must be an active relationship covering the line, state, product and date:

- a carrier's **delegated authority** to an MGA, saying whether it may quote, underwrite and bind;
- an MGA's or wholesale broker's **producer agreement** with a retail agency;
- an agency's **network membership**;
- a carrier's direct **appointment** of an agency.

Binding needs bind authority at every hop. An insurance broker represents the buyer and says how it's paid. The rules are in [insurance distribution](/spec/#insurance-distribution).

## How requests reach you

Signed webhooks, email or text, a queue you pull, or a portal. See [how requests reach a lender](/lenders/#how-requests-reach-you).

## Get started

- **Engineers:** the [provider kit](/kit/).
- **Everyone else:** [join as a provider](/join/), on your own or through a managed host, or email [join@personalfinanceprotocol.org](mailto:join@personalfinanceprotocol.org).
