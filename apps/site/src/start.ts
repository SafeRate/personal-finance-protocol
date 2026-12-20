import { createMiddleware, createStart } from "@tanstack/react-start";

/**
 * The site's content security policy: nothing is loaded from another origin, and the only requests that leave are the
 * integration check's and the WebMCP tools', to the project's own API. It is the policy workers/api sends with the
 * site today, with two changes. The server writes a few scripts into each page, which carry the data the page starts
 * from, so the policy names a nonce made for that response alone, and those scripts carry it. And a form may go to this
 * site, where workers/api allows none: the search field is a form for the search page.
 */
const policy = (nonce: string) =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://api.personalfinanceprotocol.org https://api-staging.personalfinanceprotocol.org",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    // the search field is a form for the search page, which answers without a script; a form may go nowhere else
    "form-action 'self'",
  ].join("; ");

const secure = createMiddleware().server(async ({ next }) => {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const result = await next({ context: { nonce } });
  // The dev server's own tooling writes scripts and styles into the page that no policy of ours could name, so the
  // policy is sent by the built site only. `bun run preview` serves that build, policy and all.
  if (import.meta.env.PROD) result.response.headers.set("content-security-policy", policy(nonce));
  result.response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  // as workers/api sends with every response today
  result.response.headers.set("strict-transport-security", "max-age=63072000; includeSubDomains; preload");
  result.response.headers.set("x-content-type-options", "nosniff");
  return result;
});

export const startInstance = createStart(() => ({ requestMiddleware: [secure] }));
