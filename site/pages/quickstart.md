---
title: Quickstart
description: Read the manifest, ask the public connector, and validate a record against the schema.
---

# Quickstart

Three ways in, from the least work to the most. Each one runs as written.

## 1. Read the manifest

Every participant publishes a manifest at `/.well-known/personal-finance.json`. It lists the [capabilities](/spec/{{capability-version}}/) it supports and where to call them.

```sh
curl https://personalfinanceprotocol.org/.well-known/personal-finance.json
```

## 2. Ask the public connector

The project runs a public MCP connector over the registry. Any MCP client can add it. This call lists its tools.

```sh
curl -X POST https://api.personalfinanceprotocol.org/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 3. Validate a record

Every record has a JSON Schema at a stable address. Use any JSON Schema 2020-12 validator. For a quote request:

```
https://personalfinanceprotocol.org/schema/v{{version}}/quote-request.schema.json
```

The reference code is TypeScript, with Zod schemas as the source of truth. The npm package isn't published yet, so clone the repository and run [bun](https://bun.sh).

```sh
git clone {{repo}}
cd personal-finance-protocol
bun install --frozen-lockfile
bun run test
```

Then check a record. This one is the quote request from the conformance suite.

```ts
// check.ts, in the repository root
import { protocol } from "./src/index";

const fixture = await Bun.file("conformance/quote-request.json").json();
const result = protocol.QuoteRequest.safeParse(fixture.valid[0].record);
console.log(result.success ? "valid" : result.error.issues);
```

```sh
bun check.ts
```

## Next

- Read [the spec](/spec/) for how requests, responses and applications flow.
- Browse [the schemas](/schemas/) for every record and its stability.
- Run [the conformance suite](/conformance/) against your own implementation.
- [Check a live integration](/check/): manifest, keys, records, request signing, MCP, UCP and Poppy.
