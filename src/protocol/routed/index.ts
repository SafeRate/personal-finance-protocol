import type { Adapters } from "./types";
import { REQUESTS } from "./requests";
import { DOCUMENTS } from "./documents";
import { LENDING } from "./lending";

export type { Routing, RoutedCtx, RoutedResult, Adapter, Adapters } from "./types";
/** Every operation the reference provider hands to the router or the registry. */
export const ROUTED: Adapters = { ...REQUESTS, ...DOCUMENTS, ...LENDING };
