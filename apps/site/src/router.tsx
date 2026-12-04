import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";

/** The nonce the server made for this response (src/start.ts), which the scripts it writes into the page must carry. */
const nonce = createIsomorphicFn()
  .server(() => getGlobalStartContext()?.nonce)
  .client(() => undefined);

export function getRouter() {
  return createRouter({
    routeTree,
    // every page's address ends in a slash, as it does on the live site
    trailingSlash: "always",
    scrollRestoration: true,
    // a page's content is fixed when the site is built, so it is fetched once
    defaultStaleTime: Number.POSITIVE_INFINITY,
    ssr: { nonce: nonce() },
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
