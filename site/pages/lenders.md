---
title: For mortgage and consumer lenders
description: What reaches a lender on the Personal Finance Protocol, from a shopper's first quote request to a funded loan, and what the lender does with each.
---

# For mortgage and consumer lenders

Mortgage lenders, brokers, and lenders for home equity, auto, personal and student loans and cards. Shoppers and their AI agents find your signed products, screen against your rules, and send you requests that already fit. Every step after that arrives as an event and is answered in one signed format.

[See a request at a lender's desk](/demos/lenders-desk/) · [Who's on PFP](/directory/?category=mortgage) · [Join as a provider](/join/)

## It starts with a quote request

You say up front, in your profile, what you take: anonymous quote requests, full applications, or both. Where you quote anonymously, the shopper's agent sends a scenario (the loan, the property's state and county, credit range, and the fields your product asks for) with no name, email or phone until the shopper chooses you. Where you need more first, list it in your profile: a verified email or phone, a name, the property or home address, an identity verification level, or a soft or hard credit pull. The request reaches you once the shopper has shared those with you under a signed consent naming you. Checks you run yourself, such as sanctions screening, are listed too, so the shopper knows up front. Or take full applications only.

| What arrives | What you do |
| --- | --- |
| `quote_request.created` | Answer with `submit_quote_response`: a signed **quote** (rate, APR, points, credits, fees and adjustments), a **needs info** naming what's missing, or a **decline** with the reason |
| `quote_request.extended`, `.withdrawn`, `.expired`, `.closed` | The shopper extended, withdrew or closed it, or it passed its deadline. Nothing to send |
| `response.overdue` | You missed the answer time your own profile promised. Promptness is measured from these events |
| `contact.released` | The shopper chose you. Their contact details arrive in this webhook, and nowhere else |
| `lock.requested` | The shopper asked to lock your quote. Record it with `record_lock` |

When a loan officer picks up a request, say so with `assign_quote_request`: the shopper and the shopping service see who's handling it (`quote_request.assigned`), and the officer answers under their own name.

Your quotes are signed with your keys (or, if you allow it, your managed host's), so a shopper or agent can check that the numbers came from you and haven't changed. An estimate is never mistaken for a lock.

## Contact details, and whether they're verified

When the shopper chooses you, `contact.released` gives you, for each borrower:

- **Each email and phone number with when it was verified** (`verifiedAt`): the last time the shopper's custodian confirmed the person controls that address or number.
- **What they agreed to, from you:** email, texts and calls, each with when they agreed and the wording they agreed to. A number given only for texts or for checking who they are says so.
- **How they'd like to be reached first**, if they said.
- **Their name.** It may be left out only when an email or phone is verified, as when they signed in by a link, so you never get a made-up placeholder.

The release is the shopper's own act, signed with their consent naming you and the request, and you can fetch it again (`get_released_contact`) for as long as that consent stands.

## After the shopper chooses you

| What arrives | What you do |
| --- | --- |
| `application.delivered` | The shopper sent their own application, under a consent naming you and the data you may see |
| `prequalification.requested`, `letter.requested` | Issue a prequalification and signed letters (`issue_prequalification`, `issue_letter`) that anyone can verify |
| `documents.shared`, `document.updated`, `documents.unshared` | Documents the shopper shared, replaced or took back. Each fetch is logged |
| `competing_offer.requested` | Another lender's Loan Estimate, shared by the shopper, asking whether you'll beat it |
| `documents.signed`, `signature.declined` | Answers to the signatures you asked for (`request_signatures`) |
| `application.withdrawn` | The shopper withdrew |

Along the way you open and review conditions (`open_conditions`, `review_request`), post status (`update_application_status`) and send Loan Estimates the shopper acknowledges with a signed intent to proceed.

## Outcomes and privacy

| Event | What it means |
| --- | --- |
| `application.decided`, `loan.funded`, `loan.withdrawn` | You report outcomes with the referral id you were sent, so the shopping service that sent the shopper hears them |
| `consent.revoked` | The shopper withdrew consent. Answer with `confirm_deletion`, saying what you keep and its legal basis |

## How requests reach you

- **Signed webhooks**, in the Standard Webhooks format, retried and then sent by email or text if they don't get through.
- **Email**, with a quote you send back by email parsed into a draft and confirmed before it counts.
- **A queue you pull** (`list_deliveries`, `list_open_requests`) if you'd rather not take inbound calls.
- **A portal** run by you or your managed host.

Calls to your endpoints can carry an RFC 9421 request signature, and an agent can sign with IETF Web Bot Auth too, so your edge can check which agent is calling. What the shopper approved is proved separately, by their own signed consent. Answers come back the same way whichever channel brought the request. The event list is in [events and webhooks](/spec/#12-events-and-webhooks), and every call is in [operations](/spec/#2-operations).

## Get started

- **Engineers:** the [provider kit](/kit/) and the [quickstart](/quickstart/).
- **Everyone else:** [join as a provider](/join/), on your own or through a managed host, or email [join@personalfinanceprotocol.org](mailto:join@personalfinanceprotocol.org).
