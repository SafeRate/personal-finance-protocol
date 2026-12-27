---
title: Quickstart
description: Read the manifest, ask the public connector, and validate a record against the schema.
---

# Quickstart

Three ways in, from the least work to the most. Each one runs as written.

**Joining as a provider?** A lender, bank, credit union, insurer or service can host PFP itself or go live through a managed host such as Safe Rate. See [join as a provider](/join/).

## 1. Read the manifest

One request, with nothing to install.

Every participant publishes a manifest at `/.well-known/personal-finance.json`. It lists the [capabilities](/spec/{{capability-version}}/) it supports and where to call them.

```sh
curl https://personalfinanceprotocol.org/.well-known/personal-finance.json
```

It answers with the protocol, the schema version and who publishes the manifest, then the capabilities it supports and
where to call them. The project's own, shortened:

```json Response, shortened
{
  "protocol": "personal-finance",
  "schemaVersion": "{{version}}",
  "publisher": { "name": "Personal Finance Protocol registry" },
  "capabilities": [
    { "name": "org.personalfinanceprotocol.discovery", "version": "{{capability-version}}" }
  ],
  "bindings": [
    { "transport": "mcp", "endpoint": "https://api.personalfinanceprotocol.org/mcp" },
    { "transport": "rest", "endpoint": "https://api.personalfinanceprotocol.org/v1" }
  ]
}
```

## 2. Ask the public connector

One request, with nothing to install. An MCP client can add the same address and call the tools for you.

The project runs a public MCP connector over the registry. Any MCP client can add it. This call lists its tools.

```sh
curl -X POST https://api.personalfinanceprotocol.org/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

It answers with each tool's name, what it does and what it takes. The names:

```text Response, the tools' names
find_lenders
find_providers
discover_products
search_instruments
search_investment_products
verify_letter
lookup_lender
get_lender
find_person
get_record
```

## 3. Validate a record

Needs git and bun. The test run is the whole suite, under a minute on a recent machine. The first time, it also
downloads the published limit tables, under 1 MB.

Every record has a JSON Schema at a stable address. Use any JSON Schema 2020-12 validator. For a quote request:

```
https://personalfinanceprotocol.org/schema/v{{version}}/quote-request.schema.json
```

The reference code is TypeScript, with Zod schemas as the source of truth. To use it, install the package (`bun add personal-finance-protocol zod`). To run its tests and fixtures, clone the repository and run [bun](https://bun.sh).

```sh
git clone {{repo}}
cd personal-finance-protocol
bun install --frozen-lockfile
bun run test
```

Then check a record. Save this as `check.ts` in the repository root. It checks the quote request from the conformance
suite.

```ts check.ts
import { protocol } from "./src/index";

const fixture = await Bun.file("conformance/quote-request.json").json();
const result = protocol.QuoteRequest.safeParse(fixture.valid[0].record);
console.log(result.success ? "valid" : result.error.issues);
```

```sh
bun check.ts
```

```text Response
valid
```

## Check your files before you deploy

Before anything is live, check the records you mean to publish: your manifest, profile, institution, licenses and products, together. Paste or drop them on [the check page](/check/#check-files-before-you-deploy), where the check runs in your browser and nothing is uploaded. Or run it from the repository:

```sh
bun run check --file my-records/ --role lender
```

It says what each record is and where it's invalid, what your role needs to ship, whether the records agree with each other, and how each product answers a few sample shoppers.

## Implementing PFP with a coding agent

If you're a lender, broker, bank, credit union, carrier or agency, the [provider implementation kit](/kit/) does the work above for your own systems. It's a skill your coding agent follows in your repository: a survey, a design your engineer approves, then milestones, each checked before you deploy it.

## Next steps

- Read [the spec](/spec/) for how requests, responses and applications flow.
- Browse [the schemas](/schemas/) for every record and its stability.
- Run [the conformance suite](/conformance/) against your own implementation.
- [Check a live integration](/check/): manifest, keys, records, request signing, MCP, UCP and Poppy.
