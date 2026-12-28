/**
 * personal-finance-protocol/schemas (0.102.0): every record's schema and type, ROOTS and validateRecord, and nothing
 * from node:, so a Cloudflare Worker without nodejs_compat or a browser app can validate records. The names and
 * namespaces match the main entry's (`extensions`, `protocol`), and they are the same schema objects.
 *
 * It holds no signing or verifying: a Worker signs with personal-finance-protocol/signer and verifies with
 * personal-finance-protocol/verify/edge.
 */
export * from "./core/primitives";
export * from "./core/referenceIndex";
export * from "./core/institution";
export * from "./core/financingProduct";
export * from "./core/depositProduct";
export * from "./core/downPaymentAssistance";
export * from "./core/instrument";
export * from "./core/shopper";
export * from "./core/mortgageApplication";
export * from "./core/quote";
export * from "./core/propertyInsurance";
export * from "./core/messages";
export * from "./core/infoRequests";
export * from "./core/attribution";
export * from "./core/guideline";
export * from "./core/limits";
export * as extensions from "./extensions/index";
export * as protocol from "./protocol/schemas";
export { ROOTS, type Stability } from "./roots";
export { validateRecord, RECORD_KINDS, type ValidateResult, type ValidateRecordResult, type RecordKind, type RecordOf, type RecordInputOf } from "./validate";
export { validateWith, type ValidateWithResult } from "./validateWith";
export { SCHEMA_VERSION } from "./core/version";
