# Contributing

## Issues

Open issues with the forms on [GitHub](https://github.com/SafeRate/personal-finance-protocol/issues/new/choose) (`.github/ISSUE_TEMPLATE/`):

- **Spec feedback:** something in the spec is unclear, missing or contradictory.
- **Implementation report:** how implementing the protocol went, finished or not. The [provider kit](https://personalfinanceprotocol.org/kit/) drafts one.
- **Vertical or schema proposal:** a new product type or field, with a source for every fact.
- **Site or docs issue.**

Report a vulnerability privately, as [SECURITY.md](SECURITY.md) says, never in an issue.

## Proposing a change

Open an issue describing the real product or workflow the change is for. Include an example record. Changes to core need:

- the schema change in `src/`,
- valid and invalid fixtures in `conformance/`,
- descriptions for any new top-level field in `src/descriptions.ts`,
- a changelog entry and the version bump from [VERSIONING.md](VERSIONING.md).

`bun run test` must pass.

## Extending without a change

You don't need a change to this repository to carry your own data:

- **Record ids** use your own namespace: `yourcompany:product-123`. So do ids for household people, assets, and accounts.
- **Product terms** need a `key`: a lowercase slug, unique in its list, that stays the same across versions. Change a term's content, never its key; a new key means a new term.
- **Risk questions** go in the attribute registry (`registry/attributes.json`) under a namespaced id: `x_yourcompany:attribute_id`. An insurance product's questionnaire can follow a shared question set (`registry/question-sets/`), omit the set's questions it doesn't use, and add its own.
- **State rules about questions** (a question a state prohibits or requires) go in a state question set, with the source, the date checked, and whether counsel has reviewed it. See `registry/README.md`.
- **Publisher policy** — what you list, how you rate institutions — belongs in your own code, applied on top of the schema. The schema never encodes one publisher's editorial choices.

Widely used namespaced additions are good candidates to propose for the shared schema.

## Regulatory rules

Rules that encode law live in `src/rules/` with a source, an effective date, and a review status. Proposals must cite a primary source.
