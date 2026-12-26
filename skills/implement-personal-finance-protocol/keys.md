# Keys and signing

Read this in milestone 1, before creating any key, and again before the first signature in production.

Everything a company publishes is signed twice: once with ES256 and once with ML-DSA-65 or ML-DSA-87. A verifier
refuses ES256 alone ([section 11a](https://personalfinanceprotocol.org/spec/#11a-registries)). Registries pin the keys a company registers, so
replacing them later is a signed change ([rotation.md](rotation.md)). Getting keys right the first time saves the
hardest part of the build.

## Rules for keys

Each of these is something you can check. The design names how the company meets each one.

1. **Private keys never touch a command line or a disk.** Create them straight into the secret store: a KMS, an HSM,
   or a secrets manager reading from stdin. Never put them in an argument, a file, a log or the repository.
   `bun run keygen` does this (below).
2. **The public key file is committed and parsed strictly.** The manifest's `recordKeys` come from a committed file,
   checked against the `RecordKey` schema, which has no private fields. If the file ever carries one (`d`, a seed),
   parsing fails and the manifest stops being served. A leaked key turns the page off instead of publishing the secret.
   The same goes for an environment with no keys: serve no manifest rather than a half-built one.
3. **A key set is never silently replaced.** Making keys refuses to overwrite an existing set. Rotation keeps the old
   keys listed with a `validUntil` and is signed by them, which is a separate and deliberate change.
4. **Write down that a key may exist before you create it.** Before a signing key is created, record that it will
   exist, in whatever register the company keeps of its secrets. A key that exists before that record does is one
   nobody is responsible for.
5. **Use separate keys and separate namespaces for each environment.** Staging and production each have their own key
   set and publisher id (for example `acme-staging:institution` and `acme:institution`). Set up only the environment
   you're using now, so tooling refuses a production key made too early.
6. **Rehearse on staging.** A registration means nothing until the registry's operator approves it, and until then it
   can be replaced at no cost. Register on staging first, find the mistakes there, and register production once
   staging is approved.

## Making the first keys

From the protocol checkout (see `validate.md` to set it up), or with `pfp keygen` from the package (`npx pfp keygen` where
it's a dev dependency, or `npx -p personal-finance-protocol pfp keygen` where it isn't; never a bare `npx pfp` without it,
which would fetch an unrelated package):

```sh
bun run keygen --kid-prefix acme-2026-12 --dry-run
bun run keygen --kid-prefix acme-2026-12 --public-out /abs/path/keys.public.json \
  --secret-cmd "<your secret store's command that reads a value from stdin>"
```

**The engineer runs the second command, not a coding agent.** An agent may run the `--dry-run`, write the command out
for the engineer, and check the public file afterwards. It never runs keygen with `--secret-cmd`, never chooses what
that command is on its own, and never asks for or reads a private key. A command string an agent writes can be steered
by text it read along the way (a file in the repository, an issue, a page), and this one receives the private keys.

The private halves go to `--secret-cmd` on its stdin, as one JSON object: `{ es256: { kid, jwk }, mlDsa: { kid, alg,
seed } }`. That is the shape the edge signer loads. The public halves go to `--public-out`. Keygen refuses an existing
file. Before handing anything off, it proves the two halves agree. The ML-DSA public key comes from the protocol's
own FIPS 204 key generation (`mlDsaFromSeed`): don't write your own.

## Signing in a Worker or other edge runtime

The package's main signing code uses `node:crypto`, which a Cloudflare Worker (without `nodejs_compat`), Deno Deploy
or a Vercel edge function can't load. Use the edge signer:

```ts
import { createEdgeSigner, kidsFromManifest } from "personal-finance-protocol/signer";

// publicKeys: your committed recordKeys. kidsFromManifest finds each key's kid by its public half.
const keys = kidsFromManifest(JSON.parse(env.PFP_SIGNING_KEYS), publicKeys);
const signer = await createEdgeSigner(keys, publicKeys);
const published = await signer.signRecord({ kind: "instrument-price", record, publisherId, publishedAt });
const facts = await signer.signPropertyFacts(factsRecord);
```

- It uses only Web Crypto and `@noble/post-quantum`, and imports nothing from `node:`. The protocol's tests run it
  inside workerd.
- It signs with the same code the verifiers check with: the same canonical JSON, the same claims, and for property
  facts the same schema defaults (`test: false`). A hand-written signer can get these wrong without any test catching
  it.
- It needs both keys, refuses ML-DSA-44, accepts P-256 only, and imports the ES256 key as non-extractable.
- **When it loads, it checks each key against the public key file.** The public halves must match `publicKeys` under
  the same kid, be valid now, and not be marked compromised. This catches the likeliest deployment mistake: a rotated
  secret beside a stale public key file. It fails when the signer is created, before a single record is signed, rather
  than producing records that look fine and that no verifier accepts. Keep this check even if you write your own
  signer, because no signing library can see that mismatch for you. A test that builds the signer with a mismatched
  key and expects it to throw is worth keeping.

**To check a record before you sign it,** run it through the same function the signer uses. For property facts that's
`normalPropertyFacts(record)` (from `personal-finance-protocol/signer`, or `protocol` in the main entry). It throws if
the record isn't valid and returns it with the schema's defaults filled in. `PropertyFacts.omit({ signature: true,
cosignatures: true })` doesn't work: zod 4 refuses `.omit()` on a schema with refinements.

**To verify with keys you hold yourself,** each keyring entry is a `KeyObject` or `{ key: keyFromJwk(jwk) }`, optionally
with `validFrom`, `validUntil` and `required`. An ML-DSA key must be wrapped: its JWK, or a bare `{ alg, pub }`, isn't a
keyring entry, and from 0.91.3 the check says so instead of calling the signature malformed. `keysFromManifest` builds
the ring from a manifest for you.

- **Find kids with `kidsFromManifest`, not by position (0.92.0).** During a rotation the manifest lists old and new
  keys side by side, so "the first EC key and the first AKP key" can be the wrong ones, and the signer then refuses to
  start. `kidsFromManifest` matches each private key's public half against the manifest and takes the entry valid now.
  It refuses a key listed under no kid, under two kids valid now, or under any kid marked compromised. It matches
  first and judges windows and compromise after, so it can tell "your key, marked compromised" from "not your key"
  (a wrong seed beside some other compromised key is "listed under no kid").
- **Every refusal is a `SignerError` with a stable `code` (0.92.0):** `key-not-listed`, `key-mismatch`, `key-expired`,
  `key-not-yet-valid`, `key-compromised`, `private-field-in-manifest`, `duplicate-kid`, `ambiguous-key`, `bad-key-date`,
  `bad-es256-key`, `bad-mldsa-key`, `missing-key`, `missing-kid`, `same-kid`, `bad-token-type`, `bad-page`,
  `page-too-large` (0.94.0), `bad-attribute`, `bad-evidence` (0.95.0), `unregistered-value` (0.96.0), `misspelt-key-field` (0.97.0). A scheduled
  job can record the code when it signs nothing. Match on the code, never the message. The codes are part of the
  contract (VERSIONING.md, "The package"); messages may be reworded in any release, and name kids and dates, never key
  material.
- **Taking a new minor release:** before 1.0, `^0.92.0` never takes 0.93.0, and `bun update` alone stays on 0.92.x.
  Change the range (`bun add personal-finance-protocol@^0.93.0`) after reading the CHANGELOG.
- **To publish a list of more than a few records,** use `signPages` (0.94.0): it splits them into pages of at most
  1,000 records and 8 MB, signs each, and returns the hosted record index with each page's exact text, so the hash in
  the index is always of what you serve. Write the pages, then the index, in one step. Pass `shard` (a date, a state)
  and the last run's result as `previous`, and pages that didn't change are kept as they were: a signature is new
  each time it's made, so a page signed again would have a new hash, and every registry would read it again.
  From 0.95.0 a page is kept by its content (its records, publishedAt aside), so a job that stamps every run with a
  new publishedAt, or leaves it to `opts.publishedAt`, keeps unchanged pages with the publishedAt they were signed
  with. Records that stand alone (your institution, licenses) go in `standalone`, each signed on its own, on array
  pages. The index carries `schemaVersion`. Store each page's text as `signPages` returned it (cap `maxBytes` below your
  store's row size), since `previous` needs the exact text. A kept page's signature isn't verified again (its kids, its
  hash and its claims are compared); if you don't trust your store, check what you serve with `expandPage` and
  `checkPublish` first.
- **If you sign only records and pages,** import from `personal-finance-protocol/signer/records` instead. It's the
  same signer without property facts, and carries no zod: about 42 KB minified instead of about 186 KB.
- **Making keys in your own setup (0.95.0):** `personal-finance-protocol/keygen` has `generateRecordKeys({ kidPrefix })`,
  `generateMlDsa` and `mlDsaFromSeed`, on Web Crypto and `@noble/post-quantum`, with no zod and nothing from `node:`.
  It returns the private halves as two objects (`secrets.es256`, `secrets.mlDsa`), so each can go to its own secret,
  and the public halves for `recordKeys`, the ML-DSA one `required`. Don't pin `@noble/post-quantum` yourself.
  `pfp keygen` uses it, and from 0.95.0 lists the ML-DSA key as required too.
- **Your manifest in a Worker (0.95.0):** import `Manifest`, `RecordKey`, `PublicJwk` and `SCHEMA_VERSION` from
  `personal-finance-protocol/manifest`, which has no crypto and nothing from `node:`, and check it with
  `validateWith(Manifest, manifest)`. They're the registry's own schemas: never copy them (copies have missed the rule
  that a compromised key needs `validUntil`, and that `validUntil` comes after `validFrom`). If your copy was strict,
  don't keep it as a leak guard: `RecordKey` and `Manifest` accept fields they don't model at the top level, for
  forward compatibility, but the key itself (`jwk`) refuses private members (`d`, `priv`, `seed`), since that's where
  a leaked secret would sit. Your manifest's `schemaVersion` is the version it was written for: don't set it from the
  package's `SCHEMA_VERSION`, or a package upgrade would silently claim conformance the document was never checked
  against. In a Worker with no zod,
  the records signer's `recordKeyIssues(recordKeys)` checks the same key rules, and `mlDsaPublicFromSeed` gives your
  ML-DSA public key from its seed. A key field that looks like a known one misspelt (`valid_until` for `validUntil`)
  fails `recordKeyIssues`, `pfp check --file` and `pfp check <domain>` (0.96.4), and from 0.97.0 `RecordKey` itself
  (so a registry refuses the manifest) and the edge signer, which won't start (`misspelt-key-field`): every reader
  would drop it, so a retired key would stay valid. Other new fields are allowed, as `RecordKey` allows them, unless
  you pass `recordKeyIssues(keys, { unknownFields: "refuse" })`.
- **A signing service's evidence (0.95.0):** the records signer's `signEvidence(evidence)` signs it with the claims
  `evidenceSignatureIssues` checks (`evidenceClaims`, `EVIDENCE_TYP`), defaults filled in the way the schema fills them,
  and no zod. `pfp init --role signing_service` writes a manifest that only publishes keys. To register with a registry
  (for pinning and key alerts), give it `--publisher-id`: the registry files you, and your key changes, under
  `publisher.institutionId`, so `pfp keychange --publisher-id` takes the same id.
- **Property facts (0.95.0):** `personal-finance-protocol/property-facts` has the schema, `MatchPrecision` and
  `PropertyFactsInput`, with no crypto. Both signers refuse a fact whose `attributeId` isn't in the attribute registry,
  or whose value is the wrong type (`bad-attribute`); pass `attributes` with a newer registry's to sign one registered
  since. From 0.96.0 a registered attribute's value outside its listed values or range is `unregistered-value`. For an
  attribute that copies an outside authority's codes verbatim (FEMA's flood zones), that has two causes needing
  opposite answers: the registry is behind the authority, or your own data is corrupt. **Widen `attributes` only with
  a value your authority's own published list has** (for flood zones, FEMA's D_Zone domain), and tell us so the registry
  catches up. Never widen with whatever value arrived: that signs a mangled code as readily as a new one, and a signed
  falsehood is worse than an unsigned answer. A value outside your authority's list is a broken ingest: don't sign it,
  and raise an alarm rather than only logging it.
  `propertyFactAttributeIssues(facts)` (or `propertyFactAttributeProblems`, with each problem's kind) runs the same
  check in your tests.
- **To check a record's shape in a Worker,** use `validateWith(InstrumentPrice, input)` (0.94.1), which keeps only the
  schema you name. `validateRecord(kind, input)` looks the kind up among all of them, so it keeps every schema in your
  bundle (about 640 KB in one partner's Worker).
- **To run the registry's own checks in your tests,** import them from `personal-finance-protocol/verify`
  (`checkPublish`, `verifyRecord`, `expandPage`, `keysFromManifest`, `keyChangeIssues`), in Node or Bun.
- **To verify in a Worker without `nodejs_compat`, or in a browser,** import the same checks from
  `personal-finance-protocol/verify/edge`. It's the verifier's own code built without `node:`, so it gives the same
  answers, synchronously, with the same function names. Make keys with its own `keysFromManifest` or `keyFromJwk`: a
  key from the Node entry isn't one the edge entry knows.

Load the signer once per Worker instance, not once per request. Signing speed has been measured once: about 17 ms per
ML-DSA-65 signature in Bun, by one partner. Nobody has measured workerd or cold starts, so measure your own before you
size a batch.

## Signing in another language

If the company signs in Python, Java, Go or anything else, `conformance/signing.json` holds test vectors. Your code
must reproduce each one:

- the canonical JSON, and its SHA-256, for each case;
- the claims for a published record and for property facts, including the `"test": false` that the schema's default
  adds before hashing;
- verification: the signed examples must verify, and each invalid one must be refused for the reason given.

The vectors' keys are test keys, published on purpose. Signatures are randomized, so don't compare your signatures
byte for byte. Sign with the test keys and run your output through `bun run check --file`.

## What partners get wrong

1. **The manifest isn't publicly reachable.** It sits behind a login gate (Cloudflare Access or similar), or an
   environment's key list is empty, so it returns 404. Registries and agents fetch without logging in. Exempt the
   manifest's exact path from the gate.
2. **Something that must match doesn't.** `publisher.institutionId` must equal the publisher id you register.
   Hand-written signers hash a slightly different record from the one the verifier hashes; a default field is the
   usual cause.
3. **One signature, not two.** ES256 gets wired up first, and the record fails at verification, not at signing.
4. **`recordKeys` derived from the signing secrets at startup or request time.** Building the manifest's public keys
   from the secrets the Worker loaded can look tidier than reading a file, and it is wrong. `recordKeys` is a key
   history: retired keys stay listed with their `validUntil`, and a leaked key stays with `compromised: true`. A list
   derived from today's secrets loses those on the first rotation. Registries hold the change because no keyChange
   signed it, old signatures stop verifying, and `createEdgeSigner`'s stale-key check compares the keys with
   themselves. Load `recordKeys` from the committed public file (rule 2) and add to it when keys change
   ([rotation.md](rotation.md)). `initialRecordKeysFromSecrets` on `personal-finance-protocol/keygen/setup` writes
   that file once, from keys already held. It is for setup scripts and tests, and a Worker can't import it.
