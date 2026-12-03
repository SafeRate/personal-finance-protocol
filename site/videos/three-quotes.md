---
title: Three quotes, no name
summary: One anonymous quote request, three lenders answering in three ways, and who learns what.
story: three-quotes
---

## 1 I'm buying a house in Illinois
Pat is buying a house in Illinois and wants quotes. Pat's agent will ask lenders for them.

## 3 The agent sends the quote request [json]
The agent sends one quote request. It carries the loan amount, the price, the state and a 742 credit score. It carries no name.

## 4 The router matches the request
The router matches the request to lenders licensed in Illinois. A lender with no Illinois license is left out, and the router records why.

## 6 A signed webhook reaches Pine Tree Bank [json]
Pine Tree Bank receives the request as a signed webhook. Look at the table on the right. The bank now knows the loan's details and nothing else.

## 9 After four failed attempts
The broker's webhook is down. After four failed attempts, the router sends an email and a text. Each carries a signed link and none of the request.

## 10 Pine Tree Bank's pricing engine answers
Pine Tree Bank's pricing engine answers with two options.

## 13 Copper Kettle Mortgage Brokers answers through the router's lender portal [json]
Copper Kettle Mortgage Brokers answers through the router's lender portal. It priced a 760 score where the request said 742, and it has to say so.

## 16 Paper Lantern Home Loans replies by email
Paper Lantern Home Loans answers by email, in plain words.

## 17 The router reads the email into a draft
The router reads the email into a draft. Pat's agent cannot see a draft until the broker confirms it.

## 21 Three lenders, four options
Three lenders answered through three channels. The router returns their answers in one format, and the agent shows them in one table.

## 24 Pat signs a consent [json]
Pat picks Pine Tree Bank. To share contact details, Pat signs a consent that names this lender and this request.

## 26 Pine Tree Bank alone receives
Only Pine Tree Bank receives Pat's name, email and phone.

## 27 Copper Kettle Mortgage Brokers asks for the contact details
Another lender asks for them and is refused.

## 28 Pine Tree Bank has your name
Three lenders priced the loan, and one of them knows who Pat is.
