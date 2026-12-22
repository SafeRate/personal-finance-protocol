# Listing lenders, and saying which ones you can reach

Read this if the company isn't a lender but wants lenders to be findable through PFP: a **data publisher** listing
banks, credit unions, mortgage lenders and brokers from public sources, or a **service** that can reach lenders that
aren't on PFP for a person (for example, by having someone contact them by hand). The lender directory
([section 9](https://personalfinanceprotocol.org/spec/#finding-providers-and-products), "The lender directory") is what people and AI tools read:
`lookup_lender` on the MCP connector, or `GET /v1/registry/lenders`.

A directory entry has one of three statuses. Only the lender can make itself `on_pfp`, by publishing its own provider
profile. What you publish can make an entry `listed` (your facts) or `reachable_via_service` (your reach). Never
publish a provider profile, or anything signed as the lender, for a lender that hasn't joined.

## Before you start

You're a publisher like any other: keys ([keys.md](keys.md)), a manifest that names your institution, registration on
staging, and the registry operator's approval. A data publisher's institution record has kind `data_publisher`; a
service that offers no financial product of its own can be a `data_publisher` or the kind it already is. Rehearse on
staging, as every partner does.

## Listing lenders: public-record facts

Publish **one `public-record` record per institution**, holding every directory fact you have for it, in your own
namespace. Don't split one institution's facts across several records with overlapping identifiers: the directory's
identifier index expects one record per institution from each publisher.

- **`id`:** yours, stable for that institution, for example `<your-namespace>:dir-nmls-1234567`. Publishing the same
  id again with changed facts is a new revision.
- **`subjectInstitutionId`:** the institution, by an id. A lender that hasn't joined has no id of its own, so choose a
  stable one in your namespace, for example `<your-namespace>:nmls-1234567`, and keep it. When the lender joins, its
  own approved institution record takes the entry over through the identifiers you list (below), whatever id you chose.
  (A lender takes a listing over only by identifiers the registry checked: the domain it proved, and the NMLS id, FDIC
  certificate or NCUA charter the operator recorded when it approved the lender.)
- **`facts`:** the directory reads these keys. Give as many as you can, each from your cited source:

  | Key | Value |
  | --- | --- |
  | `legal_name` | the institution's legal name, as its regulator lists it |
  | `hq_state` | where it's based: a two-letter state code |
  | `nmls_id` | its NMLS id, digits only |
  | `fdic_cert` | its FDIC certificate number, digits only |
  | `ncua_charter` | its NCUA charter number, digits only |
  | `domain` | its website's domain, without `https://` |
  | `institution_kind` | bank, credit_union, independent_mortgage_bank, mortgage_broker, … as the institution record names kinds |

  Other facts (origination counts, assets, states licensed) can go in the same record; the directory ignores keys it
  doesn't read.
- **`source`:** where the facts come from (`nmls_consumer_access`, `fdic_bankfind`, `ncua`, `hmda_lar`, …), with its
  reference, URL and when you retrieved it. Every view labels these facts as yours, not the institution's.

The identifiers are what link your listing to the lender when it joins. Each is matched with its scheme, so an NMLS id
never matches an FDIC certificate with the same digits. The more you give, the more surely the lender's own record
finds your listing.

**At scale**, serve the records from your manifest's `records` URL as a hosted record index
([section 11a](https://personalfinanceprotocol.org/spec/#11a-registries)): pages of up to 1,000 records, each page signed once (batch signing),
partitioned so pages that didn't change keep their hash. 25,000 institutions is about 25 pages, and a refresh where
little changed reads only the changed pages. Write the whole index in one step, so a registry never reads half of it.
The signer's `signPages` does all of this (keys.md): shard by something stable, such as the state, and pass the last
run's result as `previous`, so unchanged pages keep their hash. Keep each state's publishedAt from the last run while
its records don't change: it's part of what a page signs, so a new one re-signs the page.

## Saying which lenders you can reach: service reach

Publish one `service-reach` record, in your own namespace, for each way you reach lenders. It's your statement, not
any lender's:

- **`mode`:** `manual_outreach`, a person contacting the institution and relaying its answer.
- **`states`:** where the home or the person is, for the states you may operate in. This is a hard scope: claim only
  states you're cleared for, and add more as you're cleared.
- **`verticals`** and **`requestTypes`** (`quote_request`, `application`): what you can carry.
- **`institutions`**, or neither it nor `excludes`: a list of the institutions you can reach, by the ids the directory
  shows; or every listed institution, less any in `excludes`.
- **`startUrl`:** where a person starts, on your own site.
- **`disclosure`:** in your words, who you are, what you do and don't do, and what you're paid.
- **`fee`:** the same, structured, so an assistant can say it plainly: `{ "structure": "none" }`, or
  `{ "structure": "flat", "amountCents": …, "paidBy": "person" | "institution", "per": "application" | "request",
  "contingentOnClosing": false }`.
- **`meta.status`:** `active`, or `paused` while you can't take requests.

A lender's own approved provider profile replaces your reach for it: once the lender is on PFP, the directory shows it
as `on_pfp`, and your reach no longer appears for it.

## Checking it

- `bun run check --file <record>.json` for each kind, before you publish (the conformance fixtures
  `public-record.json` and `service-reach.json` show valid and invalid examples).
- After the registry pulls you, look your listings up on staging: by identifier
  (`GET /v1/registry/lenders?identifier=nmls:1234567`) and by name (`?q=<name>`). A name search reads a snapshot
  rebuilt at most every ten minutes, so allow for that; an identifier lookup is current.
- Revoking your approval removes every listing and reach you published from lookups at once, which is how a registry
  stops a publisher that gets things wrong. Keep your sources current.
