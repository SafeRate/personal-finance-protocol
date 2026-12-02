# Poppy extension: first sketch

> **Superseded.** Don't build on this sketch. Mandates over Poppy are specified in PROTOCOL.md, section 6, "Over Poppy", as the Poppy extension `personalfinanceprotocol.org/mandate`, and implemented in `src/protocol/poppy.ts`. The JSON below predates the protocol's conventions: field names are camelCase, and money is integer cents.

Draft, 2026-11-18. This is a sketch for discussion, not an adopted extension. It was
written against version 1.1 of the Personal Agent Protocol ("Poppy") and leans on parts
of the Personal Finance Protocol that are not settled yet (see [plan.md](plan.md)).

It predates [PROTOCOL.md](../PROTOCOL.md), which defines discovery and authorization
differently: its own well-known file and its own signed mandates. Where the two differ,
PROTOCOL.md wins. How the two should fit together is still open.

## 1. Introduction

The Personal Finance Protocol describes personal finance products: what a company
offers, what an agent must ask to price one, and what a priced offer looks like. Its
first domain is loans.

This extension tells a Personal Agent that a Company speaks the Personal Finance
Protocol, and says how the two protocols fit together. Poppy finds the Company,
identifies the Personal Agent, and signs the User in. The Personal Finance Protocol
describes the products and the pricing. Poppy's own `ucp` extension does the same job
for retail: it describes the connection and leaves the commerce to UCP.

The Personal Finance Protocol's publisher, consumer and borrower are Poppy's Company,
Personal Agent and User.

## 2. Name

Poppy reserves plain extension names for extensions defined with the protocol. Anyone
else must start the name with a domain they control. Until Poppy adopts it, this
extension is:

```
personalfinanceprotocol.org/pfp
```

The path segment is a placeholder until the protocol has a short handle.

## 3. Advertising support

A Company that speaks the Personal Finance Protocol lists the extension in
`extensions` in its `poppy.json`:

```json
"extensions": {
  "personalfinanceprotocol.org/pfp": [{ "version": "1" }]
}
```

- The Company's Personal Finance Protocol discovery document is where that protocol
  puts it, on the same host as `poppy.json`. It names the protocol version, the
  product feed and the quote endpoint. This entry adds no fields of its own.
- A Personal Agent that supports the extension declares it in `Poppy-Extensions`:

```http
Poppy-Extensions: "personalfinanceprotocol.org/pfp";v="1"
```

- A Personal Agent that does not support it ignores the entry and uses the Company's
  `agent`, `apis` and `web` as Poppy describes. The Company's products stay reachable
  without this extension, because the Personal Finance Protocol does not depend on
  Poppy.

## 4. What works signed out

Reading the product feed and asking for an estimate need no sign-in. An estimate uses
the anonymous scenario tier: location, value, loan amount, credit-score band,
occupancy, property type, purpose and term. It carries no name and no contact details.

A Company MUST NOT require sign-in for anything the anonymous tier covers.

## 5. What needs sign-in

- A prequalification, which adds identity and income to the scenario.
- Reading the User's saved scenarios and offers.

These use the Company's issuer and scopes as Poppy describes. The scope names are not
defined yet.

## 6. Offers in conversation messages

When a Company's agent answers with a price, it carries the offers as structured
content in the message's `extensions`, keyed by the extension's name, beside the
`text`:

```json
{
  "id": "msg_k2Fq",
  "role": "company",
  "author": { "type": "agent" },
  "text": "A 30-year fixed at 6.5% with half a point would be about $2,023 a month.",
  "extensions": {
    "personalfinanceprotocol.org/pfp": {
      "offers": [
        {
          "offer_kind": "estimate",
          "product_id": "example-conventional-fixed",
          "rate": 6.5,
          "points": 0.5,
          "apr": 6.548,
          "monthly_principal_and_interest": 2022.62,
          "as_of": "2026-11-18T15:00:00Z",
          "expires": "2026-11-19T15:00:00Z"
        }
      ]
    }
  }
}
```

- Each offer is a Personal Finance Protocol offer object. That protocol defines its
  fields; this extension only says where it rides.
- Poppy requires an extension that adds message content to publish a JSON Schema for
  it. That schema does not exist yet.
- The Company sends this content only in response to a request that declares this
  version of the extension. A Personal Agent that does not declare it gets the same
  facts in `text`.
- The figures in `text` and in the offers MUST agree.

## 7. Disclosures

Lending carries required notices: that an estimate is not a commitment, the lender's
NMLS id, an affiliated-business notice. A Company that supports Poppy's `disclosures`
extension SHOULD send each notice there, so the Personal Agent can tell it from
ordinary text. An offer still carries its own disclosure text, so a consumer that does
not use Poppy sees it too.

## 8. Approvals

Some lending steps have a real effect on the User: locking a rate, sharing an
application with a lender, a hard credit inquiry. A Company SHOULD ask for approval of
the exact terms through Poppy's `operations` extension before performing one. The
approval carries the Personal Finance Protocol mandate the User signs (PROTOCOL.md
section 6), and providers verify that mandate, so the same approval works whichever
agent collected it. Decided 2026-11-29: the PFP mandate is the record; Poppy carries it.

## 9. Security and privacy

- Offers, product data and disclosures are content from the Company. A Personal Agent
  treats them as untrusted content, as Poppy says of all Company content.
- A Personal Agent sends only the scenario tier a request needs. It does not send
  identity to get an estimate.
- Scenario inputs leave out characteristics a lender may not consider under
  fair-lending law, except where a program's own rules require one.

## 10. Open questions

- Is one extension for the whole protocol right, or one per domain (loans, deposits)?
- Should Poppy adopt it under a plain name, and when?
- Which scopes cover prequalification and saved offers?
- Does the quote endpoint need the Poppy Session header, or is it a plain API listed
  in `apis`?
- What does a Company return when a request needs this extension and the Personal
  Agent has not declared it? Poppy's `extension_required` covers the case; whether any
  request here should require the extension is undecided.
