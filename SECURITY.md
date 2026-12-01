# Security

## Reporting a vulnerability

Email [maintainers@personalfinanceprotocol.org](mailto:maintainers@personalfinanceprotocol.org). Please don't open a public issue for a vulnerability.

Tell us what's affected, how to reproduce it and what an attacker could do. Name the spec section, schema or file where you can.

## What's covered

- The specification and schemas in this repository.
- The reference code in this repository.
- The services this project runs at personalfinanceprotocol.org and api.personalfinanceprotocol.org.

A lender's, agent's or registry's own implementation belongs to whoever runs it. Report a flaw in one to them. If the flaw comes from the spec itself, tell us too.

## How the protocol protects people

Section 18 of the spec, [Security and privacy](PROTOCOL.md#18-security-and-privacy), covers it. Quote requests carry no names. Personal data moves only under the person's signed consent. Credentialed calls are signed.

The contact details are also at [/.well-known/security.txt](https://personalfinanceprotocol.org/.well-known/security.txt), under RFC 9116.
