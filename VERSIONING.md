# Versioning

The schema follows [Semantic Versioning](https://semver.org). Every record carries `schemaVersion`.

## Before 1.0

Minor versions (0.x) may change experimental and under-review records. Each change is listed in the [changelog](CHANGELOG.md) with a migration note.

From 0.49.0, records marked **stable** follow the table below already: a minor version only adds to them (optional fields, enum values, looser validation), and anything that would remove, rename, tighten or change the meaning of a stable field waits for a major version. An integration can pin one minor version and move to a later one without changes to its stable records. Protocol routes and operations that carry stable records follow the same rule.

## From 1.0

| Change | Version bump |
| --- | --- |
| Remove or rename a field, enum value, or record type in core | Major |
| Tighten validation so previously valid core records fail | Major |
| Change the meaning or unit of a core field | Major |
| Add an optional field, an enum value, or a record type | Minor |
| Loosen validation | Minor |
| Documentation, descriptions, fixtures, bug fixes that don't change validity | Patch |

## Protocol capabilities

Protocol capabilities (`org.personalfinanceprotocol.*`) are versioned by date (`2026-11-18`), independently of the schema, and declared in each publisher's manifest. A caller states the version it expects in `Protocol-Version`.

## Stability

- **stable** (`x-stability: "stable"`): follows the table above.
- **experimental** (`x-stability: "experimental"`): may change in any minor version. Experimental parts graduate to stable when they are used in production and their fixtures cover real cases.
- **under review** (`x-stability: "under_review"`): records facts and computes indicative dates and amounts in an area with legal consequences (closing and TRID timing; audit timelines and exam packages), pending legal review. May change in any version. It is never a compliance determination: the creditor decides what its disclosures say and when.

## Deprecation

A deprecated field is marked in its description, keeps validating for at least one minor version, and is removed only in the next major version.

## Consumers

Consumers should ignore unknown fields and enum values from newer minor versions. Producers should not emit fields their declared `schemaVersion` doesn't define.

**A minor version's new rules apply only to records written for it.** When a minor version tightens validation (0.50.0 refuses a reference that isn't a record id, a quote whose headline isn't its detail's figure, a CD penalty with no size, and so on), each new rule checks the record's own `schemaVersion` (`writtenFor`), so a record written for an earlier version is judged by that version's rules and stays valid. A publisher adopts the stricter rules by republishing for the new version. A record type that gains `schemaVersion` in a minor version gets it as optional and never filled in, so one that doesn't say is judged by the earlier rules.

**A record keeps the version it was written for, and stays readable.** The reference code accepts any `schemaVersion` from 0.49.0 until 1.0, earlier and later minors alike, so a lender's signed records never need restamping and never drop out of a registry's search when the schema moves on. A record from a later minor is read as far as the reader's version knows it (strict objects, kept strict for privacy, still refuse fields they don't know). Versions before 0.49.0, when stable records could still change, aren't accepted.
