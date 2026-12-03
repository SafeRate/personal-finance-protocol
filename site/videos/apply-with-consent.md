---
title: Applying, with consent
summary: An application goes nowhere until its owner signs, and a lock is tied to the exact quote accepted.
story: apply-with-consent
---

## 1 I'd like to apply to Pine Tree Bank
Pat has chosen a lender and wants to apply.

## 2 The agent asks for Pine Tree Bank's estimate
First the agent asks for an estimate. An estimate is marked as an estimate. Only a lender's quote can be locked.

## 4 The agent starts the application
The agent starts an application. It is a draft, and the lender has not seen it.

## 6 Pat signs a consent to share the application [json]
To send it, Pat signs a consent. It names one lender, one application and the kinds of data shared. It includes a Social Security number, so Pat has to be present to sign.

## 7 The agent submits the application
The agent submits. The answer says Pat has to verify their identity first, on the bank's own page. The agent cannot do that step.

## 11 The publisher delivers the application
After Pat verifies, the application is delivered. The table shows what the consent covers.

## 13 Pine Tree Bank sends its quote [json]
The bank's quote arrives with a Loan Estimate. The quote names that document by the hash of its content.

## 16 Pat acknowledges the Loan Estimate
Pat acknowledges the Loan Estimate.

## 17 Pat accepts the quote [json]
Then Pat accepts the quote. The acceptance carries a hash of the quote's terms and the length of the lock.

## 18 The agent asks for the lock
The agent asks for the lock, and the bank grants it for 45 days. A changed quote would need a new signature.
