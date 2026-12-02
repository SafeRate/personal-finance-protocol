---
title: Integration check
description: Check a lender's Personal Finance Protocol integration: the manifest, signing keys, hosted records, request signing, MCP, UCP, A2A, Poppy and Web Bot Auth.
---

# Integration check

Enter a lender's domain. The check reads what the domain serves and says, item by item, whether agents, routers and registries can work with it.

<form id="check" class="check-form">
<label for="check-domain">Domain</label>
<input id="check-domain" name="domain" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="lender.example" required>
<button type="submit">Check</button>
</form>

<div id="check-result" aria-live="polite"></div>

<script src="/check.js" defer></script>

## What it checks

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
