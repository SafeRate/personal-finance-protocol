/**
 * `personal-finance-protocol/signer/records` (0.92.0): the edge signer for published records and pages only. It carries
 * no zod and no property-facts schema, so a Worker that signs only records and pages bundles about 42 KB instead of
 * about 186 KB (measured minified with Bun, 0.92.0). A data service that signs property facts uses
 * `personal-finance-protocol/signer`.
 */
export * from "./core";
export { createRequestSigner, signWebhook, type RequestSigner, type RequestSigningKey } from "./requests";   // 0.117.0
