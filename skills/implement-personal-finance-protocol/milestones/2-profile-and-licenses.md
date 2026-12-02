# Milestone 2: Provider profile and licenses

**Builds:** the signed provider profile, the company's licenses, person profiles for loan officers or agents, and the
relationships a broker, correspondent or agency quotes under.

**Read first:** [section 11, Provider profiles](https://personalfinanceprotocol.org/spec/#11-provider-profiles);
[section 10, Acting for someone else](https://personalfinanceprotocol.org/spec/#10-acting-for-someone-else);
[section 11a](https://personalfinanceprotocol.org/spec/#11a-registries) on people, erasure and history; [section 14, Routing](https://personalfinanceprotocol.org/spec/#14-routing)
for an agency. Schemas: `provider-profile`, `license`, `person-profile`, `relationship`.

## Steps

1. **The profile.** State what the company accepts (request types, verticals, purposes, states, loan sizes, minimum
   score), its default delivery, routes for each kind of event, response channels, and the commitments it can keep
   (acknowledge within N minutes, respond within N hours, business hours). Promise only what the company does today.
2. **Delivery.** Every webhook the profile names is HTTPS on the company's domain or its managed host's. Email and text
   carry a signed link, never request data. Choose `rfc9421` signing for webhooks if the company can verify the
   router's key from its manifest; otherwise `standard-webhooks` with a shared secret.
3. **Host it.** Sign it as a `published-record` and name it in the manifest as `profile`, on the company's own domain.
4. **Licenses.** One `license` record per license, from the licensing system of record, never typed by hand. A
   revoked or lapsed license is a new revision, never a deletion.
5. **People.** A person profile is published by the employer and is about one person, so it holds only business
   details the person agreed to publish. A registry erases it on request, and the employer can't republish it under a
   new id.
6. **Relationships.** For each lender a broker quotes for, or carrier an agency quotes for, a relationship scoped by
   vertical, product and state, attested by the principal or backed by NMLS sponsorship or a state appointment.
7. **Records list.** If the company hosts its own records instead of pushing each one, name `records` in the manifest:
   a JSON array of its signed records on its own domain.

## Check

- `bun run check --file <profile.json> --role <role>`, and each license, person profile and relationship.
- Live: "Hosted provider profile" and "Hosted records" pass.

## Checklist sections

10, 11, 11a, 14, 15.
