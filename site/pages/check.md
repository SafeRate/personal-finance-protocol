---
title: Integration check
description: Check a Personal Finance Protocol integration, on a live domain or from its files before you deploy: the manifest, keys, profile, licenses, products, signed records, MCP, UCP, A2A, Poppy and Web Bot Auth.
---

# Integration check

Two ways to check an integration. [Check a live domain](#check-a-live-domain) once it's deployed, or [check files before you deploy](#check-files-before-you-deploy), with nothing deployed at all.

## Check a live domain

Enter a lender's domain. The check reads what the domain serves and says, item by item, whether agents, routers and registries can work with it.

<form id="check" class="check-form">
<label for="check-domain">Domain</label>
<input id="check-domain" name="domain" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="lender.example" required>
<button type="submit">Check</button>
</form>

<div id="check-result" aria-live="polite"></div>

<script src="/check.js" defer></script>

### What it checks

- **Manifest:** `/.well-known/personal-finance.json` is served at the domain, without a redirect, and is valid.
- **Signing keys:** the manifest lists record keys or a managed host.
- **Hosted profile and records:** each is on the lender's domain and signed with a listed key.
- **Request signing:** an unsigned call to a credentialed operation is refused.
- **MCP:** the endpoint answers `initialize` and lists its tools.
- **UCP:** the profile is valid and declares the PFP service.
- **A2A:** when the manifest names an Agent Card, the card is served and valid.
- **Poppy:** `poppy.json` is served for the domain and meets Poppy 1.0's requirements. When the lender takes mandates, it lists the mandate extension and the Operations extension, version 3.
- **Web Bot Auth**, for information only: when the domain publishes `/.well-known/http-message-signatures-directory`, its keys are valid. A problem here warns, and never fails the check.

The check only reads, apart from one unsigned request it expects to be refused. A domain's result is kept for a minute. You can also run it from the repository: `bun run check lender.example`.

## Check files before you deploy

Paste the JSON you mean to publish, or choose or drop the files. That can be a manifest, provider profile, institution, licenses, person profiles, relationships, products, quotes, signed published records, or a managed host's vouches. Give several at once to check them against each other.

**This check runs in your browser. Nothing you paste or drop is uploaded or sent anywhere.**

<form id="check-files" class="check-files-form">
<label for="check-json">Paste JSON: one document, or an array of them</label>
<textarea id="check-json" name="json" rows="10" autocomplete="off" spellcheck="false" placeholder='{ "protocol": "personal-finance", "schemaVersion": "0.90.0", ... }'></textarea>
<label for="check-file-input">Or choose JSON files</label>
<div id="check-drop" class="check-drop">
<input id="check-file-input" name="files" type="file" accept=".json,application/json" multiple>
<p>or drop them here</p>
<ul id="check-file-list" class="check-file-list"></ul>
<button id="check-files-clear" class="check-clear" type="button" hidden>Clear files</button>
</div>
<label for="check-role">Check as</label>
<select id="check-role" name="role">
<option value="">The role the files show</option>
<option value="lender">Lender</option>
<option value="broker">Broker</option>
<option value="bank_or_credit_union">Bank or credit union</option>
<option value="insurance_carrier_or_agency">Insurance carrier or agency</option>
<option value="managed_host">Managed host</option>
<option value="data_publisher">Data publisher</option>
</select>
<label class="check-option"><input id="check-regulatory" name="regulatory" type="checkbox"> Also run the US regulatory rules, as warnings</label>
<button type="submit">Check files</button>
</form>

<div id="check-files-result" aria-live="polite"></div>

### What the file check covers

- **Each document:** what it is, from the fields only that record carries, then its schema, with the exact path of each problem. Fields the schema doesn't know, a missing or newer `schemaVersion`, and rules that name unknown fields are flagged too.
- **The role:** what a lender, broker, bank or credit union, insurance carrier or agency, managed host, or data publisher needs to ship. Examples are an NMLS id for a mortgage company, deposit insurance for a bank, licenses in the states it serves, the lenders a broker works for, the carriers an agency sells for, and a managed host's vouches and keys. Where the spec requires something, a gap fails. Where it's silent, the check only warns.
- **Across documents:** each product belongs to the institution given, each signed record verifies against the given manifest's keys, and a hosted profile's webhooks are on the institution's domain.
- **US regulatory rules**, when you ask: the opt-in reference rules, each with its source, as warnings. They aren't a compliance determination.
- **Sample screens**, for information: each product screened against a few made-up anonymous shoppers suited to it, such as a single-family purchase for a mortgage. A sample never fails the check. It shows, say, that a product turns away single-family homes by mistake.

From the repository, the same check runs as `bun run check --file <path>`. It takes several `--file`s, a directory or a JSON array, and `--role` and `--regulatory`. It exits non-zero when anything fails.
