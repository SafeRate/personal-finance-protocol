# Personal Finance Protocol: working rules

An open schema and agentic protocol for personal finance products, now at v1.1.0.
v0.6.1 was brought into this repository on 2026-11-18; v0.7.0 to v0.13.0 followed on
2026-11-23, v0.14.0 to v0.16.0 on 2026-11-27, v0.17.0 to v0.23.0 on 2026-11-28, v0.24.0 to v0.47.0 on 2026-11-29, and v0.47.1 to v0.49.15 on 2026-11-30, and v0.49.16 to v0.61.0 on 2026-12-01, and v0.61.1 to v0.67.0 on 2026-12-02, and v0.67.1 to v0.71.1 on 2026-12-03, and v0.72.0 to v0.72.1 on 2026-12-04, and v0.73.0 to v0.76.2 on 2026-12-08, and v0.77.0 on 2026-12-17, and v0.78.0 to v0.86.1 on 2026-12-18, and v0.86.2 to v0.90.2 on 2026-12-20, and v0.91.0 to v0.91.2 on 2026-12-21, and v0.91.3 to v0.99.0 on 2026-12-22, and v0.100.0 to v0.103.1 on 2026-12-25, and v0.104.0 to v0.107.1 on 2026-12-26, and v0.107.2 to v0.112.1 on 2026-12-27, and v0.113.0 to v0.119.0 on 2026-12-28, and v1.0.0 on 2026-12-29, and v1.1.0 on 2026-12-30. One commit and one `vX.Y.Z`
tag per release: release the same way, with its changelog entry.

Releasing (from 0.62.0; never a blanket find-and-replace of the version, which also
rewrites the versions rules start at):
- A patch changes `version` in package.json, `SCHEMA_VERSION` in src/core/version.ts (in
  src/core/primitives.ts before 0.95.0),
  the CHANGELOG and the "now at" line above. Run `bun run build`: json-schema/, FIELDS.md
  and registry/index.json must not change, since schema `$id`s carry only the minor.
- A minor does the same, plus the status lines in README.md and PROTOCOL.md (a test
  checks them). The build regenerates the `$id`s. A new rule gets a `SINCE_x_y` constant,
  and only fixtures that exercise a new rule are stamped with the new version.
- Fixtures, registry records and examples keep the version they were written for. A
  record written for 0.61.0 is valid in every later version.
- The one exception: conformance/metric.json's `aprMetricOtherPatch` names the next patch and
  `aprMetricLaterMinor` the next minor, so both move with every release.
- Republish the registry (scripts/deploy-data.ts) when its records change. Deploy the
  Worker for every release.

`README.md`, `PROTOCOL.md`, `FIELDS.md`, `VERSIONING.md`, `CONFORMANCE.md` and
`CONTRIBUTING.md` are authoritative. Read `README.md` and `test/flow.test.ts` first.
`docs/plan.md` and `docs/poppy-extension.md` are earlier research: useful for prior art
and for ideas the package does not have yet, but where they disagree with the files
above, those files win.

## This repository is public

It is public, and its git history is published with it, so from the first commit:

- Nothing from a private codebase: no file paths, bug reports, counts, vendor names or
  rate sheets from any lender, Safe Rate included.
- No customer data and no real borrower documents, ever.
- No real people's names or email addresses, in docs, examples, tests or commit
  messages.
- Examples use a fictional lender with an obviously fake NMLS id.

## Third-party material

- Never commit another body's schema files or copy text from a guide, handbook or
  standard. Record the fact, cite the document and section, and note the date checked.
- Downloaded files go in `research/raw/`, which is gitignored. `research/fetch.sh`
  fetches them again.
- MISMO's schema files are licensed and must not be redistributed.

## Facts

- Every registry fact (a limit, a rule, a rate cap) carries its source and the date it
  was last checked. A fact with no citation does not go in.
- Compute figures in examples. Do not type a payment or an APR from memory.
- Say what was not verified.

## Code

- TypeScript, run with bun (`bun`, `bunx`). Never npm, npx, yarn or pnpm.
- Zod schemas are the source of truth. `bun run build` generates `json-schema/` and
  `FIELDS.md` from them; do not edit those by hand.
- `bun run test` must pass on every change. It is not `bun test`: the test files are
  plain scripts that exit the process when they finish, so bun's own test runner stops
  after the first one and never runs the flow test.
- `bun install --frozen-lockfile`. The lockfile is committed.
- Open-source dependencies only; say the license when adding one.
- Follow `CONTRIBUTING.md`: a core change needs valid and invalid fixtures, a
  description for any new top-level field, and a changelog entry.

## Decisions

Settled by the package: camelCase field names with snake_case enum values, money as
integer cents in fields ending in `Cents`, rules as a condition tree over the field
dictionary, Apache-2.0 for code and CC BY 4.0 for text, and no acronym.

Settled by the owner: approvals use this protocol's mandates as the record, and Poppy
approvals carry them (2026-11-29); agency guidelines are published as cited facts in our
own words, under the name of the agency they come from (2026-11-28, kept 2026-12-01). MISMO formats are
named, never converted, in this repository: MISMO's license doesn't allow its derivative works under Apache-2.0,
so converters live in implementers' code (2026-12-02). No application-layer encryption before 1.0: the
custodian and managed hosts hold keys, so it wouldn't change who can read data; PROTOCOL §18 says who sees what
and reserves `encryptionKeys` and `encrypted` (2026-12-02). Every signature is hybrid from 0.68.0: verifiers refuse ES256 alone on records, letters, wires, exam packages,
evidence, bindings, vouches, attributions and host attestations, judged at the verifier's time (`PQ_REQUIRED_FROM`); passkey
mandates and request signatures stay ES256 until platforms offer ML-DSA (2026-12-03). Registries pin publishers' keys from 0.69.0:
from 0.70.0 every signing-set change needs a keyChange signed by the pinned record keys (one key may sign a change that only
narrows; widening is hybrid), a host's keys never authorize the publisher's own keys, or the operator approves (2026-12-03). People can take their data to another custodian, as providers can move hosts; an anonymous request carries only
what the product asks for; future encryption is ML-KEM hybrid (PROTOCOL §18, 2026-12-08). A person may be identified by a DID their custodian manages,
Bluesky-style, with no recovery key required of them (PROTOCOL §6, 2026-12-08). The protocol is for people and the AI agents they choose,
not agents alone; data and verification services (signing, identity, credit, income, property data) are a role, `service`,
never called verifiers or providers (2026-12-08). MISMO is named only where a format must be (export formats); no MISMO
data-point mappings, and its trademark acknowledged (2026-12-08). Built in 0.103.0 (2026-12-25): relationships publish from either
side, labeled by source, the principal's record winning and an agent's own word never authorizing it; published ratings are the
rater's opinion by its own methodology; promptness is an honest accounting (counts, window, median and p90, no sample floor), only
about providers that joined; the person's own acts are `humanOnly`; a scenario may name a city, which rules never read; PFP holds
no storefront content (testimonials, photos, reviews) or OAuth/Poppy discovery schemas. Reversed by the owner (2026-12-27, built in
0.111.0): PFP holds a full URLA natively, in its own names, with taxpayer ids, dates of birth and HMDA answers only on an application
under consent, and nothing fair lending excludes in the field dictionary. Reversed by the owner (2026-12-28, built in
0.114.0): instrument watches, deferred in 0.103.0, are one generic watch kind for any instrument with signed prices (Treasuries
first), on official end-of-day figures, firing once per crossing of the person's own level, never a suggested one;
from 0.115.0 (owner, 2026-12-28) the target may be a publisher's own reference index (a fitted-curve tenor), its value as first published.
Settled by the owner (2026-12-28, built in 0.119.0): fourteen parts are stable ahead of 1.0, on review rather than
production use (VERSIONING says so; the changelog lists them); home-equity investments stay; title lending (auto
`title_equity` with `titleLoan`, and `vehicle_secured` cards) was deprecated, and from 1.0.0 is refused in records
written for 1.0 or later (built, 2026-12-29), since a stable record loses nothing before a major version.

From 1.0.0 the package follows semver as npm reads it: a minor only adds to stable parts, so the release steps above
still apply, with a minor's status lines naming `v1.x` and a breaking change to a stable part waiting for 2.0. Ask
before anything that would need 2.0.
