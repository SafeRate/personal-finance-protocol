# Rotating keys

Read this before the first rotation, and do it on staging first. Registries pin the keys a company registered.
Replacing them needs a `keyChange` signed by the keys already pinned
([section 11a, "Key pinning"](https://personalfinanceprotocol.org/spec/#11a-registries)). Anything a registry can't verify is held for its
operator, and the registration stays exactly as it was.

**The engineer runs every command below that touches a private key:** `keygen` with `--secret-cmd`, and `keychange`
with `--keys-cmd`. A coding agent can build the next manifest, write the commands out, and check what they produce,
but it never runs them, never picks the `--keys-cmd` or `--secret-cmd` command itself, and never reads a private key.
Those commands receive the keys that sign for the company.

## The safe rotation: two changes, not one

**Step 1: add the new keys next to the old ones.** Adding keys is a widening, so the old keys sign it with both
signatures.

```sh
bun run keygen --kid-prefix acme-2027-06 --public-out /abs/keys-2027-06.json --secret-cmd "<store the NEW keys>"
# build the next manifest: recordKeys = old keys + new keys
bun run keychange --publisher-id acme:institution --pinned /abs/current-manifest.json --next /abs/next-manifest.json \
  --keys-cmd "<print the OLD keys>" --out /abs/next-manifest.signed.json
```

Serve the signed manifest. Within the hour, the registry fetches it again, verifies the change, and adopts it. Check
`GET /v1/registry/publishers/{id}/keys`: the new set is listed as `signed`.

**Then re-sign.** Switch the signer to the new keys, and re-sign anything that has to stay valid after the old keys
retire.

**Step 2: retire the old keys.** Give them a `validUntil`, or remove them. This only narrows, so any one pinned key
may sign it. The new keys are pinned by now, so they sign.

```sh
bun run keychange --publisher-id acme:institution --pinned /abs/next-manifest.json --next /abs/final-manifest.json \
  --keys-cmd "<print the NEW keys>" --out /abs/final-manifest.signed.json
```

Doing it in one change, swapping the old keys for the new, also works if the old keys sign it. But then nothing can
verify under both sets at once, so anything already signed and anything in flight is caught between them.

## What keychange checks before it prints

- **The signing keys come from the pinned set.** A change signed by the new keys is held: a registry doesn't trust
  them yet.
- **Widening is signed with both signatures.** ES256 alone is refused.
- **There's still a live ML-DSA-65 or -87 key after the change.** Without one, you couldn't sign anything again,
  including the next change.
- **The registry's own rule (`keyTransition`) would adopt it.** If not, keychange tells you why and prints nothing.

## Rehearse it

`test/kit-scripts.test.ts` in the protocol's repository runs this whole rotation against the registry's rule, with
no network. To rehearse against the staging registry:

1. Register a throwaway publisher (for example `acme-rehearsal:institution`) on a staging subdomain.
2. Have it approved.
3. Rotate it with the steps above.
4. Watch its key history.

A throwaway rehearsal costs nothing. Getting your first real rotation wrong costs a call to the registry's operator.

## When a key is lost or compromised

- **Lost:** any pinned key can still sign a narrowing, so remove the lost key with the ones you have. Adding a
  replacement needs both signatures, so with the ML-DSA key gone, ask the operator to approve the held change after
  checking with you out of band.
- **Compromised:** mark it `compromised` with a `validUntil` from when it isn't trusted. Signed by any pinned key, that
  narrows, and the registry adopts it straight away. Then rotate as above.

Name `keyAlerts.webhook` in the manifest, so the registry tells you whenever a change to your keys is held or adopted.
That includes a change you didn't make.
