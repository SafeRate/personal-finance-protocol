# Milestone 1: Manifest and keys

**Builds:** the manifest at `https://<domain>/.well-known/personal-finance.json` (or on the managed host's subdomain),
the record signing keys it lists, and the signed `institution` record.

**Read first:** [section 1, Discovery](https://personalfinanceprotocol.org/spec/#1-discovery);
[section 11a, Registries](https://personalfinanceprotocol.org/spec/#11a-registries), the parts on signatures, ownership and registration;
[section 11b, Managed hosting](https://personalfinanceprotocol.org/spec/#11b-managed-hosting) if the design uses a host. Schemas:
`protocol-manifest`, `institution`, `published-record` (see `schemas.md`). Example: `reference/personal-finance.json`
(or `examples/well-known/personal-finance.json` in the repository).

## Steps

1. **Keys.** Read `keys.md` first: the rules for keys, `bun run keygen`, and the edge signer for a Worker. Create the record signing keys where the design says (a KMS or HSM in production; a local key only for a
   test environment, kept out of the repository): an ES256 key and an ML-DSA-65 key, since from 0.68.0 everything you
   sign must carry an ML-DSA signature (`generateMlDsa` in the package makes one from a 32-byte seed). Publish only
   public keys, as JWKs in `recordKeys` (the ML-DSA key as an `AKP` JWK), each with its key id and validity window.
   Name `keyAlerts.webhook`, an https endpoint you watch, so a registry tells you whenever a change to your keys is held
   or adopted; verify each alert against the registry's `deliveryKeys` (section 11a).
2. **The manifest.** `pfp init` (0.94.0) writes a starting manifest and institution record from the role, domain,
   publisher id, legal name, the public keys keygen wrote and, for the roles that need them, the NMLS id and charter;
   they pass `pfp check --file` as written, and the design's capabilities are added to them from there. Fill in `protocol`, `schemaVersion`, `publisher`, `capabilities` and `bindings`, which are always
   required, and add `auth`, `mandates` and `requestSigning` once the design's capabilities need them (section 1 says
   when). Name `publisher.institutionId` so registries can tie records to it. List only the capabilities you will
   actually serve by the end of the build.
3. **Serve it** at the exact address, over HTTPS, with no redirect, as `application/json`.
4. **The institution record.** Write it (legal name, NMLS id where there is one, `domain`, and `manifestHost` if a
   managed host serves the manifest), sign it as a `published-record` with a record key, and keep the signed JSON.
   A managed host can never sign this one.
5. **Don't register until the file check passes.** Run `bun run check --file` on the manifest and the signed
   institution record (`validate.md`), then `bun run check <staging-domain>` once it's deployed. Register only when
   both pass.
6. **Register with the staging registry** if the design names one: the engineer runs the registration, since it ties
   the company's namespace to its domain. **A registration isn't binding until the registry's operator approves it,
   so a staging registration is a free rehearsal:** until approval, registering again replaces it at no cost. Find
   the mistakes on staging, and register production once staging is approved. Registration fetches only the manifest,
   so if the domain sits behind a login gate, exempting that one path is enough.

## Check

- `bun run check --file <manifest.json> --role <role>` and the same for the signed institution record
  (`validate.md`).
- Once deployed to staging: `bun run check <staging-domain>`. Expect "PFP manifest", "Names its institution" and
  "Signing keys" to pass; profile and records are skipped until milestone 2.
- Confirm in the code that the manifest's `recordKeys` is loaded from a committed or stored file, one that can hold
  retired and compromised keys. It must not be built from the active signing secrets at startup or per request. Search
  the manifest route for the secret names: they should not appear there (`keys.md`, "What partners get wrong").

## Checklist sections

Introduction, 1, 11a, 11b, 18.

## Reference code

`createEdgeSigner` in `src/signer` (imported as `personal-finance-protocol/signer`) signs in a Worker or other edge
runtime; `signRecord` and `verifyPublished` in `src/protocol/registry.ts` sign and check a published record in Node or Bun;
`conformance/signing.json` has test vectors for a signer in another language; `Manifest` in
`src/protocol/protocol.ts` is the manifest's schema. Both are Apache-2.0, so the company may use them directly or port
them.
