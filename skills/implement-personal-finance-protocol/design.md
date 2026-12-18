# Step 2: Design

Turn the survey into decisions. Write `plan/design.md` from the template at the end, present it, and **wait for the
engineer's explicit approval before building anything.** Give a recommendation and its trade-offs for each decision;
don't decide for them.

## The decisions

### 1. Capabilities

Each capability is a dated set of operations, listed in the manifest
([section 1](https://personalfinanceprotocol.org/spec/#1-discovery); [capabilities, 2026-11-18](https://personalfinanceprotocol.org/spec/2026-11-18/)).
For a provider, the usual ones are:

- `providers`: a public provider profile. Every provider that takes requests needs it.
- `registry`: publishing signed records. Every provider that lists products needs it.
- `responses`: answering anonymous quote requests.
- `applications`, `quotes`, `locks`: taking applications under consent, issuing quotes, accepting locks.
- `underwriting`, `signatures`, `documents`, `prequalification`: later in the loan, if the company wants them.
- `closing` and `audit` are under review: say so if the engineer wants them.

Start small. A provider can be findable with only a profile and products, and add operations later.

### 2. Record types

List the records the company will sign, and who produces each: `institution`, `provider-profile`, `license`,
`person-profile` (loan officers and agents), `relationship` (broker, correspondent, appointment), and products
(`financing-product`, `deposit-product`, `insurance-product`). Use `schemas.md` for their stability. Experimental
records can change in any version; say which ones the design depends on.

Record ids are in the company's own namespace, `<namespace>:<local>`, and the namespace belongs to one domain once a
registry approves it ([section 11a](https://personalfinanceprotocol.org/spec/#11a-registries)). Choose the namespace now.

### 3. Keys

Records are signed hybrid: ES256 and ML-DSA-65 (or ML-DSA-87), since from 0.68.0 a signature by ES256 alone is refused
([section 11a](https://personalfinanceprotocol.org/spec/#11a-registries)); requests are signed with RFC 9421 ([section 3](https://personalfinanceprotocol.org/spec/#3-headers)). Decide:

- where the ES256 and ML-DSA record keys live (a KMS or HSM for production; never the repository) and who can use them,
  or whether a managed host signs for you with its own hybrid keys;
- the key ids, their validity windows, and how each key is rotated and retired. Registries pin your keys, so every
  change to them is signed by your current keys as a `keyChange` in the new manifest (`signKeyChange`): hybrid to add or
  extend a key, any one current key to retire or revoke one. Plan rotations so the old keys sign for the new (`rotation.md`, `bun run keychange`);
- how the company meets each rule in `keys.md` (private halves never on a command line or disk, a strictly parsed public
  key file, no silent replacement, a key declared before it exists, separate keys per environment), and, if records are
  signed in a Worker or other edge runtime, that it uses the edge signer or checks at load that its keys match the
  published ones;
- whether to mark the ML-DSA key `required` (it already is in effect from 0.68.0; marking it also protects you from
  verifiers on older versions).

### 4. Hosting

- **Self-hosted:** the company serves its manifest, profile and records on its own domain and runs its own
  endpoints.
- **Managed host:** a host serves them on a subdomain the company points at it, and may sign listed record kinds with
  its own keys, never the `institution` record ([section 11b](https://personalfinanceprotocol.org/spec/#11b-managed-hosting)). The company keeps
  its domain and can end the grant.
- **Registry-hosted:** with no setup of its own, a registry hosts the profile.

Name the registry or registries to publish to. The project's staging registry is at
`https://api-staging.personalfinanceprotocol.org/v1/registry`; publishing to a production registry is the engineer's
step, not yours.

### 5. Delivery and channels

How each event reaches the company: a signed webhook, email or text carrying only a link, a portal, or a queue it pulls
([section 11](https://personalfinanceprotocol.org/spec/#11-provider-profiles)). Who on the team is notified stays in the company's own app
([section 15](https://personalfinanceprotocol.org/spec/#15-what-belongs-where)).

### 6. Sign-in and mandates

Credentialed operations need the OAuth issuer the manifest names, usually via the company's Personal Agent Protocol
setup ([section 1](https://personalfinanceprotocol.org/spec/#1-discovery)). If the company takes mandates (consents, lock acceptances), decide the
formats it accepts ([section 6](https://personalfinanceprotocol.org/spec/#6-mandates)).

### 7. Who signs off

Name who approves the design, and who in compliance reviews licensing, disclosures and data handling.

## Template: `plan/design.md`

```markdown
# Design: <company>

Status: draft | approved by <name, role> on <date>

## Scope
- Capabilities: <list, with why>
- Not now: <list, with why>

## Records
| Kind | Produced from | Signed by | Published to or hosted at |
| --- | --- | --- | --- |
Namespace: `<namespace>`

## Keys
<where the ES256 and ML-DSA keys live, key ids, rotation, or the managed host that signs>

## Hosting
<self-hosted | managed host (name, subdomain, kinds it may sign) | registry-hosted>; registries: <...>

## Delivery
| Event | Route condition | Channels in order |
| --- | --- | --- |

## Sign-in and mandates
<issuer, Poppy document, mandate formats>

## Milestones
1. Manifest and keys
2. Profile and licenses
3. Products
4. Request signing   (if any credentialed operation)
5. Operations: <which>

## Checklist sections in scope
<spec sections from checklist.md that apply, and any marked not applicable with why>

## Decisions
| Decision | Choice | Decided by | Date |
| --- | --- | --- | --- |
```
