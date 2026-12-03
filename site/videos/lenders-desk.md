---
title: A request with no name on it
summary: What a lender receives, what it may ask, and when it learns who the shopper is.
story: lenders-desk
---

## 2 The request reaches Copper Kettle Mortgage Brokers [json]
A quote request reaches a mortgage broker as a signed webhook. It holds the loan's details and a deadline. It holds no name and no way to reach the shopper.

## 5 Copper Kettle Mortgage Brokers says who has the request
A loan officer takes it. The broker tells the router who has it, and the router checks that she works there and is licensed in the state.

## 7 Copper Kettle Mortgage Brokers asks for one value [json]
She needs one more fact to price the loan: the number of units. She asks for it by its field name.

## 8 The shopper's agent answers
The shopper's agent answers with that value alone. An answer that also carried an email address would be refused.

## 10 Copper Kettle Mortgage Brokers quotes
She quotes. The quote is indicative, which means it is real pricing that a lender can still change.

## 11 Pine Tree Bank declines [json]
A bank declines the same request. A decline must carry a reason from a fixed list.

## 12 The shopper chooses Copper Kettle Mortgage Brokers
Three hours later the shopper chooses the broker and signs a consent that names it.

## 13 Copper Kettle Mortgage Brokers learns who the shopper is
Now the broker learns who the shopper is. The bank that declined never does.
