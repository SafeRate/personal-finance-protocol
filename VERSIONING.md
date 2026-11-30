# Versioning

The schema follows [Semantic Versioning](https://semver.org). Every record carries `schemaVersion`.

## Before 1.0

Minor versions (0.x) may change core records. Each change is listed in the [changelog](CHANGELOG.md) with a migration note.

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
