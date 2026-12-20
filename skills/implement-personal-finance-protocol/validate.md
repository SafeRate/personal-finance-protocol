# Checking your work

Check files before they are deployed, then the deployed staging domain. Both checks are in the protocol's repository,
run with [bun](https://bun.sh). They only read: the live check sends one unsigned request it expects to be refused,
and nothing else that changes state.

## Set up the checker

Clone the repository outside the company's code, once:

```sh
git clone https://github.com/SafeRate/personal-finance-protocol pfp
cd pfp
bun install --frozen-lockfile
```

Run every command below from that folder, passing absolute paths to the company's files. If the skill was installed as
a Claude Code plugin, `<skill-dir>/../../` is already a copy of the repository: run `bun install --frozen-lockfile`
there instead of cloning.

**Without a clone.** The package ships the same tools as one command, `pfp`, from 0.80.3. Add `personal-finance-protocol`
to the company's dev dependencies and run `npx pfp` (or `bunx pfp`) there. Without it installed, name the package:
`npx -p personal-finance-protocol pfp` (or `bunx -p personal-finance-protocol pfp`), since a bare `npx pfp` would fetch
an unrelated package called `pfp`. Wherever this kit says `bun run check`,
`bun run keygen` or `bun run keychange`, `pfp check`, `pfp keygen` and `pfp keychange` do the same.

## 1. Files, before deploying

```sh
bun run check --file /abs/path/to/records/ --role lender
bun run check --file /abs/path/to/records/ --role lender --regulatory
```

- `--file` checks files offline, before anything is deployed: a file, a directory, or a JSON array, and it can be
  repeated. Each document's type is detected (manifest, profile, institution, license, product, published record and
  so on) and checked against its schema and the rules only this package's code can check (sums that must agree,
  unique keys, dates in order, signatures). Give the whole set together, so records are checked against each other:
  institutions agree, signed records verify against the manifest's keys, licenses cover the states served.
- `--role` is `lender`, `broker`, `bank_or_credit_union`, `insurance_carrier_or_agency`, `managed_host` or
  `data_publisher`, and checks
  what that role needs to ship. Without it, the role is read from the files.
- Each product is also screened against a few sample shoppers, for information: a product that turns away a plain
  single-family purchase probably has a mistake.
- `--regulatory` adds the opt-in regulatory reference rules. They are dated and sourced, some still await legal
  review, and they are not legal advice: take a finding to the engineer and counsel.
- Run it without arguments to see the usage line for the version you have. The website's
  [check page](https://personalfinanceprotocol.org/check/) can also take a pasted file.

Check every file the design produces, after every change, and fix every failure before deploying. Run it first: it
needs no deployment and sends nothing, so it's the cheapest place to find a mistake. Don't register with a registry
until the file check passes on the manifest and the signed institution record.

## 2. The staging domain, after deploying

```sh
bun run check staging.lender.example
bun run check staging.lender.example --json
```

It checks the manifest, signing keys, the hosted profile and records, that an unsigned credentialed call is refused,
MCP, UCP, an A2A Agent Card when the manifest names one, and Poppy with the mandate extension, and reports each as
passed, failed, a warning, or skipped with the reason ([section 19](https://personalfinanceprotocol.org/spec/#19-conformance)). It contacts only
the checked domain and its subdomains. Prefer staging; checking production is fine, since it only reads, but tell the
engineer first.

What it skips is not verified: say so in the report. A path that redirects to a login gate (Cloudflare Access or
similar) fails if it's the manifest, since registries and agents can't log in. An optional path the domain doesn't
offer, such as `poppy.json`, is only skipped.

## 3. What no checker sees

Most of the checklist is behavior over time: deleting on withdrawal, using only consented fields, keeping secrets out
of logs, delivering only links by email and text, keeping response commitments. Go through `checklist.md` for the
sections in the design and mark each item done, not applicable (with why), or open. For behavior, write a test in the
company's own suite where you can, and say which items you checked by reading the code.

## When a check looks wrong

Don't change the checker. Log it in `plan/feedback.md` with kind Kit, the command, and the output, and tell the
engineer; it belongs in the implementation report.
