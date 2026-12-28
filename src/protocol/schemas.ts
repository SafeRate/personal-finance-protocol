/**
 * The protocol's schemas with nothing from node: (0.102.0): what personal-finance-protocol/schemas exports as `protocol`.
 * Each xSchema module (mandatesSchema, signingSchema, …) holds a record's schema and its signing module re-exports it, so these are the same objects the
 * main entry's `protocol` namespace has. Signing and verifying stay in the main entry, /verify, /verify/edge and /signer.
 */
export * from "./protocolSchema";
export * from "./manifestSchema";
export * from "./operationsSchema";
export * from "./mandatesSchema";
export * from "./requests";
export * from "./providers";
export * from "./eventsSchema";
export * from "./relationships";
export * from "./auditSchema";
export * from "./closingSchema";
export * from "./competing";
export * from "./deidentified";
export * from "./keyBindingsSchema";
export * from "./didSchema";
export * from "./prequalSchema";
export * from "./publicRecord";
export * from "./serviceReach";
export * from "./marketSearch";   // 0.110.0
export * from "./people";
export * from "./poppySchema";
export * from "./registryRecords";
export * from "./shopperSchema";
export * from "./signingSchema";
export * from "./propertyFactsRecord";
export * from "./propertyFactAttributes";
export * from "./transaction";
export * from "./underwriting";
export * from "./watchesSchema";
export * from "./promptness";
export * from "./quoteClaims";
export * from "./handoverSchema";   // 0.112.0
export * from "./jws";
export * from "./jwk";
// as in the main entry's protocol namespace: the plain name keeps its earlier meaning, the other has its own
export { chainIssues } from "./relationships";
export { chainIssues as auditChainIssues } from "./auditSchema";
export { DECLINE_REASONS } from "./requests";
export { DECLINE_REASONS as COMPETING_DECLINE_REASONS } from "./competing";
