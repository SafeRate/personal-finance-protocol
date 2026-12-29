# Versioning

The schema follows [Semantic Versioning](https://semver.org). Every record carries `schemaVersion`.

## Before 1.0 (0.x, until 2026-12-29)

Minor versions (0.x) could change experimental and under-review records. Each change is listed in the [changelog](CHANGELOG.md) with a migration note.

From 0.49.0, records marked **stable** followed the table below already: a minor version only adds to them (optional fields, enum values, looser validation), and anything that would remove, rename, tighten or change the meaning of a stable field waits for a major version. An integration can pin one minor version and move to a later one without changes to its stable records. Protocol routes and operations that carry stable records follow the same rule.

## From 1.0

1.0.0 is the first major version. Stable records, and the routes, operations and package functions that carry them, change only as this table allows; experimental and under-review parts may still change in a minor version, each with a CHANGELOG entry and a migration note.

| Change | Version bump |
| --- | --- |
| Remove or rename a field, enum value, or record type in core | Major |
| Tighten validation so previously valid core records fail | Major |
| Change the meaning or unit of a core field | Major |
| Add an optional field, an enum value, or a record type | Minor |
| Loosen validation | Minor |
| Documentation, descriptions, fixtures, bug fixes that don't change validity | Patch |

## Schema addresses

A patch release never changes a schema, so each published JSON Schema's `$id` names the major and minor version only: `https://personalfinanceprotocol.org/schema/v0.61/quote.schema.json` holds for every 0.61.x. Releases up to 0.61.1 put the full version in the `$id` (`/schema/v0.61.1/`), and those addresses keep working. A record's `schemaVersion` is still a full version: one written for 0.61.0 is written for the schemas every 0.61.x publishes.

## Protocol capabilities

Protocol capabilities (`org.personalfinanceprotocol.*`) are versioned by date (`2026-11-18`), independently of the schema, and declared in each publisher's manifest. A caller states the version it expects in `Protocol-Version`.

## Stability

- **stable** (`x-stability: "stable"`): follows the table above.
- **experimental** (`x-stability: "experimental"`): may change in any minor version. Experimental parts graduate to stable when they are used in production and their fixtures cover real cases. Before 1.0 the owner may also promote a part on review, ahead of production use: 0.119.0 promoted fourteen that way (owner, 2026-12-28), listed in the changelog. Once stable, a part follows the table above like any other.
- **under review** (`x-stability: "under_review"`): records facts and computes indicative dates and amounts in an area with legal consequences (closing and TRID timing; audit timelines and exam packages), pending legal review. May change in any version. It is never a compliance determination: the creditor decides what its disclosures say and when.

## The package

The npm package's version is the protocol's. From 1.0 it follows semver as npm reads it: `^1.0.0` takes every 1.x release, since a minor only adds to stable records and to the package's stable functions. Experimental and under-review parts may still change in a minor, so code that depends on one pins the minor (`~1.0.0` takes 1.0.x only) and moves after reading the CHANGELOG entry. Before 1.0 a minor could break code, so a caret range stopped at the next minor (`^0.92.0` took 0.92.x only). In a workspace, change the range in every package.json that declares the package: `bun add` changes only the one in the directory it runs in.

Machine-readable results are part of the contract; their wording isn't (0.92.1):

- A signer's `SignerError.code`, a signature check's `why`, and a protocol error's `code` are renamed or removed only in a minor release before 1.0 (a major one after), and the CHANGELOG says so. New codes may appear in any release, so handle a code you don't know.
- Messages and issue text may be reworded in any release. Never match on them.

## Deprecation

A deprecated field is marked in its description, keeps validating for at least one minor version, and is removed only in the next major version.

## Consumers

Consumers should ignore unknown fields and enum values from newer minor versions. Producers should not emit fields their declared `schemaVersion` doesn't define.

**A minor version's new rules apply only to records written for it.** When a minor version tightens validation (0.50.0 refuses a reference that isn't a record id, a quote whose headline isn't its detail's figure, a CD penalty with no size, and so on), each new rule checks the record's own `schemaVersion` (`writtenFor`), so a record written for an earlier version is judged by that version's rules and stays valid. A publisher adopts the stricter rules by republishing for the new version. A record type that gains `schemaVersion` in a minor version gets it as optional and never filled in, so one that doesn't say is judged by the earlier rules.

**A record keeps the version it was written for, and stays readable.** The reference code accepts any `schemaVersion` from 0.49.0 through 1.x (x.y.z, no prereleases), earlier and later minors alike, so a lender's signed records never need restamping and never drop out of a registry's search when the schema moves on. A record from a later minor is read as far as the reader's version knows it (strict objects, kept strict for privacy, still refuse fields they don't know). Versions before 0.49.0, when stable records could still change, aren't accepted.
