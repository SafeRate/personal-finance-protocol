# Personal Finance Protocol: working rules

An open protocol for describing personal finance products, loans first. Read
`docs/plan.md` before proposing design. Nothing is built yet.

## This repository will be public

It is private for now and meant to be published. Git history is published with it, so
from the first commit:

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

## Code, when there is some

- TypeScript, run with bun (`bun`, `bunx`). Never npm, npx, yarn or pnpm.
- Zod schemas are the source of truth. JSON Schema is generated from them.
- `bun install --frozen-lockfile`. The lockfile is committed.
- Open-source dependencies only; say the licence when adding one.

## Open decisions

Field naming on the wire, the rule format, the licences and the short handle are not
settled. See section 10 of `docs/plan.md`. Do not build on a guess; ask.
