---
title: Provider implementation kit
description: A skill for your coding agent that walks your engineers through implementing the Personal Finance Protocol as a lender, broker, bank, credit union, carrier or agency.
---

# Provider implementation kit

The kit is a skill for a coding agent. Point your own agent at it, in your own repository, and it walks your engineer through making your company a Personal Finance Protocol provider: a lender, broker, bank, credit union, insurance carrier or agency that people and their AI agents can find, ask for quotes and send applications to under the person's consent.

It works in five steps:

1. **Survey** what you offer and what your systems already do.
2. **Design** the capabilities, records, keys and hosting you need. The agent stops here until your engineer approves.
3. **Build** by milestone: manifest and keys, provider profile and licenses, products, request signing, then the operations your capabilities need.
4. **Check** each file before you deploy it, then your staging domain with the [integration check](/check/).
5. **Draft an implementation report** for your engineer to review and send us.

It carries a [requirements checklist](#whats-in-it) of every normative statement in [the spec](/spec/), each with its section and a stable id, and the JSON Schemas for working offline. It points into the spec rather than restating it, and it is explicit about what a provider must never do: put a person's data in a public record, sign as the person, or skip consent.

## Install in Claude Code

Add the project's plugin marketplace, then install the plugin:

```sh
/plugin marketplace add SafeRate/personal-finance-protocol
/plugin install personal-finance-protocol@personal-finance-protocol
```

Then ask Claude Code, in your company's repository, to implement the Personal Finance Protocol. The skill is `implement-personal-finance-protocol`.

The repository is private until the project launches. Until then, these commands work only for accounts with access to it; anyone can use the download below once the site is public.

## Use it with any other coding agent

[Download the kit](/kit/provider.zip) and unzip it outside your company's repository. It holds one folder, `implement-personal-finance-protocol`. Tell your agent:

```text Prompt
Read implement-personal-finance-protocol/SKILL.md and follow it to implement
the Personal Finance Protocol for this repository.
```

An agent that loads skills from a folder, such as Claude Code's `.claude/skills/`, can take the folder as it is.

## What's in it

- `SKILL.md`: the workflow, the rules, and what a provider must never do.
- `survey.md`, `design.md`, `milestones/`, `validate.md`, `reporting.md`: one file per step, read when the step comes.
- `keys.md` and `rotation.md`: making the first signing keys, and rotating them later with a change the registry pins.
- `directory.md`: for a data publisher listing lenders that aren't on PFP, or a service saying which of them it can reach.
- `checklist.md` and `checklist.json`: every statement in the spec that says must, must not, should, never, only, needs, required or refused, generated from the spec by the build so it can't fall behind it. A rule stated as a plain fact isn't caught, so the kit always sends the agent to the section too.
- `schemas.md`: every record type, its stability, and where its JSON Schema is.
- In the download only: `reference/` (the spec, field dictionary, conformance rules and an example manifest) and `schemas/` (every JSON Schema), for agents that work offline.

The kit's source is in the repository, in `kit/provider/`. When you finish, the agent drafts an implementation report; your engineer files it with the [implementation report form](https://github.com/SafeRate/personal-finance-protocol/issues/new/choose).
