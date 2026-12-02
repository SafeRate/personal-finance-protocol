/**
 * The reference simulator: an in-memory provider (ReferenceProvider) and router (ReferenceRouter) that run every protocol
 * operation, as the executable specification of how they behave. Imported on its own, as
 * `personal-finance-protocol/reference`, never from the package's main entry: it is test and demonstration code, not
 * something a Worker or a browser bundle should carry.
 */
export * from "./protocol/reference";
export * from "./protocol/router";
export { ROUTED, type Routing, type RoutedCtx, type RoutedResult, type Adapter, type Adapters } from "./protocol/routed";
