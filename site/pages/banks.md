---
title: For banks and credit unions
description: Deposit accounts and loans on the Personal Finance Protocol, from a shopper comparing rates to an account opened and funded.
---

# For banks and credit unions

Banks and credit unions publish signed deposit products (checking, savings, money market and CDs) alongside their loans. Shoppers' agents compare them like with like and open accounts under the person's consent, with your required checks and disclosures built in.

[Who's on PFP](/directory/?category=depository) · [Join as a provider](/join/) · [Loans work as they do for lenders](/lenders/)

## Opening an account

Opening a deposit account is an application of kind `account_opening`, on the same consent and conditions as a loan.

| What arrives | What you do |
| --- | --- |
| `application.delivered` | The applicants, exactly one primary, the product, the credit union membership basis, how it will be funded, and any bonus being enrolled in. Identity details (name, date of birth, address, SSN or TIN) come only under the person's consent |
| `documents.shared` | Documents for the checks your product requires |
| `documents.signed` | The account agreement, Truth in Savings, privacy notice and e-sign consent, each acknowledged with the person's signed mandate |
| `consent.revoked` | Answer with `confirm_deletion` |

Your product says which checks it requires: identity verification, OFAC and other sanctions, politically exposed persons, and fraud signals. Document or selfie verification hands off to the person.

The outcome is `opened` (naming the new account), `pending_review` or `denied`. A denial that relies on a consumer report, such as a deposit-account screening report, carries its reasons and the adverse action notice.

## After the account opens

| You report | What it means |
| --- | --- |
| `account.opened`, `account.funded` | Outcomes, with the referral id you were sent, so the shopping service that sent the shopper hears them |
| `bonus.earned` | A keyed bonus was met. Progress can be judged from the household's transactions against the bonus's own terms |

## In the directory

The registry's directory lists banks and credit unions from public records that data publishers sign, looked up by FDIC certificate, NCUA charter, RSSD id or LEI. Each shows whether it's on PFP itself, reachable through a service, or only listed. Joining moves your listing to your own signed profile.

## How requests reach you

Signed webhooks, email or text, a queue you pull, or a portal. See [how requests reach a lender](/lenders/#how-requests-reach-you).

## Get started

- **Engineers:** the [provider kit](/kit/).
- **Everyone else:** [join as a provider](/join/), on your own or through a managed host, or email [join@personalfinanceprotocol.org](mailto:join@personalfinanceprotocol.org).
