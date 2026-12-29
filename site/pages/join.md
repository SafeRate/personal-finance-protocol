---
title: Join as a provider
description: Two ways onto the Personal Finance Protocol, hosting it yourself or through a managed host, and what each step involves.
---

# Join as a provider

Lenders, banks, credit unions, insurers, brokers and agencies join the Personal Finance Protocol the same way: publish who you are and what you offer under your own domain, get listed by a registry, and start receiving requests. There are two ways to run it, and you can move between them at any time.

## Host it yourself

Your engineers run the endpoints, hold the signing keys and receive requests directly.

1. **Keys and manifest.** Make your signing keys (classical and post-quantum) and serve a manifest at `https://<your domain>/.well-known/personal-finance.json`. The [provider kit](/kit/) walks a coding agent through it.
2. **Register your domain.** Register with a registry such as `api.personalfinanceprotocol.org`. Serving the manifest at your domain is the proof: there is no form to fill in.
3. **Identity check.** The registry's operator checks who you are (legal name, and your NMLS id, FDIC certificate or NCUA charter where you have one) and approves your registration. From then on your keys are pinned, and changing them takes a change signed by the keys you have.
4. **Publish your profile and products.** Your provider profile says what you accept, where requests reach you and how fast you answer. Your products carry their own signed rules, so shoppers' agents screen against them before asking.
5. **Check and go live.** Run the [integration check](/check/) against your staging domain, then start answering requests.

## Use a managed host

A managed host runs the endpoints, receives your requests and can sign records for you, so you can be live without an engineering project. You stay in control:

- **Your domain.** You point a subdomain you control, such as `pfp.yourbank.example`, at the host. Only your DNS can do that, so it proves your domain.
- **Your grant.** Your manifest names the host and the record kinds it may sign, and every record it signs says so. Quotes and prequalification letters need your explicit permission.
- **Your exit.** Ending the grant takes one change to your manifest. What the host signed before still verifies, and you can move to another host or host yourself.
- **Your business stays yours.** A host that also lends, brokers or ranks keeps your requests apart from that business and uses them only to deliver and answer for you.

The full rules are in [managed hosting](/spec/#11b-managed-hosting).

### Managed hosts

- **[Safe Rate](https://saferate.com)**, the protocol's founding member, runs a managed host for lenders and other providers.

Any company may run a managed host. To be listed here, [email us](mailto:join@personalfinanceprotocol.org).

## Say that you run on PFP

Once the registry approves you, your domain has a page of its own in the [directory](/directory/), `https://personalfinanceprotocol.org/directory/<your domain>/`. You can link to it from your site with either of these badges:

![Runs on PFP, green](/badges/runs-on-pfp.svg) ![Runs on PFP, light](/badges/runs-on-pfp-light.svg)

Paste this where you want it, with your own domain in the address:

```html
<a href="https://personalfinanceprotocol.org/directory/yourbank.example/"
   rel="noopener noreferrer">
  <img src="https://personalfinanceprotocol.org/badges/runs-on-pfp.svg"
       width="152" height="44" alt="Runs on PFP">
</a>
```

For the light one, use `runs-on-pfp-light.svg`. It's an image and a link: no script and no cookie. If your site only allows its own images, or you'd rather your visitors' browsers didn't ask ours for it, save the file and serve it yourself.

Use it only while you're listed, and only for your own domain. It says that you run on the protocol, and nothing about your rates or service. The page it links to shows what the registry holds, so a badge without a listing is easy to spot.

## What each provider receives

- [Mortgage and consumer lenders](/lenders/)
- [Banks and credit unions](/banks-and-credit-unions/)
- [Insurers and agencies](/insurers/)
- [SBA and small business lenders](/small-business/)
- [Data services, AI platforms and the rest of the ecosystem](/ecosystem/)

## Talk to us

Questions about joining, hosting or listing: [join@personalfinanceprotocol.org](mailto:join@personalfinanceprotocol.org).
