# Conformance

An implementation conforms to a schema version when it:

1. **Accepts** every record under `valid` in `conformance/<record-type>.json`, without discarding any field it was given.
2. **Rejects** every record under `invalid`.
3. Reproduces the cross-record results in `orders.json`, `ratings.json`, and `licenses.json`; the derived values in `derived.json` and `card-rewards.json` (computed independently by `scripts/gen-transaction-fixtures.ts`, which imports nothing from `src/`); the decisions in `evaluator.json` if it screens products, with the published limits in `limit-table.json`; the relations in `guideline-comparison.json` if it compares products with guidelines; and the rule ids in `regulatory.json` if it implements the regulatory reference rules.
4. Treats every field ending in `Cents` as an integer number of the currency's minor unit.
5. If it signs or verifies, reproduces `signing.json` (0.80.1): the canonical JSON and its SHA-256 for each case, and the claims for a published record and for property facts (with the schema's defaults filled in before hashing). It must verify the signed examples, and refuse each invalid one for the reason given. Its keys are test keys, published on purpose. Signatures are randomized, so compare by verifying, not byte for byte.
6. If it signs or verifies pages, reproduces `batch.json` (0.82.0): the RFC 6962 tree roots and proofs (Certificate Transparency's reference values), the signed page's expansion into records with proofs, each of which must verify, and each refusal for the reason given.

The reference implementation (`src/`) is checked against these fixtures by `bun run test`, along with drift guards: every quote field has a declared source, every scenario field is used or declared as context, every core field is documented in the JSON Schema, and every money field is an integer.

## Checking your own records

To check the records you mean to publish, before anything is deployed, run `bun run check --file <path>` (or `pfp check --file <path>` from the package) or use the website's check page, which runs in the browser. It applies these schemas and rules, and says what your role needs and whether the records agree with each other. Once deployed, `bun run check <domain>` checks what the domain serves. Both are described in PROTOCOL.md, section 19.

## Fixture format

<!-- pfp: fragment -->
```json
{ "valid":   [{ "name": "…", "record": { … } }],
  "invalid": [{ "name": "…", "record": { … } }] }
```

Fixture records use the `example:` id namespace and illustrative institutions and values. They are not real products or real rates.

## Minimum records

The schema's required fields are the minimum. Publishers are encouraged to fill `meta` (sources, freshness) on every product, since consumers rely on it to judge how current a record is.
