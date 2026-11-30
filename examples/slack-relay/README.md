# Slack relay

An example for lenders: protocol events posted to a Slack channel.

The protocol delivers events by webhook, email, text, portal or pull (PROTOCOL.md section 11, provider profiles). It doesn't send to Slack, Teams or any other chat app directly. A lender who wants events in Slack runs this relay and points a webhook at it. `worker.ts` does the following:

1. It checks the Standard Webhooks signature and timestamp, so only the router's events get through.
2. It posts one line per event to a Slack incoming webhook. For example: `New quote request: mortgage, purchase, IL, $420,000 (example:qr-1) Open`.
3. It answers 502 if Slack fails. The router then retries and moves to the route's next channel.

It posts the event, its ids and the anonymous loan shape, never the whole event body. An application arrives as a link to fetch, so nothing identifying reaches Slack.

## Run it

As a Cloudflare Worker, with `worker.ts` as the entry:

```sh
bunx wrangler secret put PFP_WEBHOOK_SECRET
bunx wrangler secret put SLACK_WEBHOOK_URL
bunx wrangler deploy
```

Set `PORTAL_URL` as a plain variable if your team opens requests in your own app. It also runs under Bun or Deno: call its default export's `fetch(request, env)` from your server.

Then point a route at it in your provider profile:

```json
{ "key": "slack", "on": ["quote_request.created", "application.delivered", "competing_offer.requested"],
  "channels": [{ "kind": "webhook", "url": "https://slack-relay.lender.example", "signing": "standard-webhooks" }, { "kind": "email", "to": ["quotes@lender.example"] }] }
```

`test/slack-relay.test.ts` runs it against events signed the way the router signs them.

## Not covered

- **Deduplication across instances.** Delivery is at least once. The relay skips repeats it has seen itself, but more than one instance needs a shared store (KV, a database) keyed by `webhook-id`.
- **RFC 9421 signing.** Routes signed with `rfc9421` need that check instead. This relay handles `standard-webhooks`.
