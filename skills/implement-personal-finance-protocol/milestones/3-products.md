# Milestone 3: Products

**Builds:** a signed record for each product the design lists, published to the registry or hosted in the records
list.

**Read first:** [section 5, Screening and explanations](https://personalfinanceprotocol.org/spec/#5-screening-and-explanations);
[the field dictionary](https://personalfinanceprotocol.org/fields/), which every product rule's condition is written over;
[README, Conventions](https://personalfinanceprotocol.org/overview/#conventions) (money as integer cents, rates as percentages with a stated
basis, ids, rules as condition trees); [section 11a](https://personalfinanceprotocol.org/spec/#11a-registries) on history. Schemas:
`financing-product`, `deposit-product`, `insurance-product`.

## Steps

1. **Map one product first,** end to end, from where its terms live. Every term and rule gets a stable `key`; change a
   term's content, never its key.
2. **Rules** name fields from the dictionary, never raw paths. If a product depends on a field the dictionary doesn't
   have, log a Gap and use a namespaced extension, as CONTRIBUTING.md describes, rather than inventing a core field.
3. **No pricing.** Products describe terms and eligibility. Rate sheets and price adjustments stay private; a product
   can point to where pricing lives.
4. **Disclosures** that must reach the person go on the product as published, with nothing summarized away.
5. **Links for people:** an `applyUrl` where a person applies or opens the account, over HTTPS.
6. **Screen it.** Run the reference screener (`screenFinancingProduct` and its deposit and insurance siblings in the
   repository) against a few fictional scenarios and check that each decision and its reasons match what the company's
   own staff would say. Show the engineer the results.
7. **Sign and publish** each product, then the rest. A changed product is a new revision with a higher `meta.version`;
   a withdrawn one is a new version, since history is append-only. Fill `meta` with sources and freshness.

## Check

- `bun run check --file <product.json> --role <role>` for each product; add `--regulatory` to run the opt-in
  regulatory reference rules, which are dated, sourced and partly unreviewed: a finding there goes to counsel, not
  straight into the product.
- The conformance fixtures in `conformance/` show valid and invalid records of each type.
- Live: "Hosted records" lists every product, each signed with a listed key.
- Over 1,000 records, or 8 MB, serve a `hosted-record-index` at the `records` URL instead of one array (0.81.0, [section 11a](https://personalfinanceprotocol.org/spec/#11a-registries)). Partition the records so old pages never change: reference data in stable shards (by identifier), prices by date. A registry re-reads only pages whose SHA-256 changed. Put each record on one page only.
- For bulk data, sign each page once instead of each record: `signPage` in the package, or the edge signer's `signPage(records, pageUrl)` (0.82.0). It costs one signature per page, not two per record. Records that stand alone (institution, licenses, profiles) are signed one by one.

## Checklist sections

5, 8, 11a.
