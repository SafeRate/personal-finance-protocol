/**
 * Property facts (0.95.0): personal-finance-protocol/property-facts, the schema, its types and what a service signs,
 * with no crypto, so a shared schema package or a Worker can use the protocol's own definitions instead of copying them
 * (MatchPrecision included). Signing is personal-finance-protocol/signer; verifying, /verify or /verify/edge.
 */
export { PropertyFacts, PropertyFact, MATCH_PRECISION, PROPERTY_FACTS_TYP, normalPropertyFacts, propertyFactsClaims, propertyFactsBody, type PropertyFactsT, type PropertyFactsInput, type MatchPrecision } from "./protocol/propertyFactsRecord";
export { propertyFactAttributeIssues, propertyFactAttributeProblems, REGISTERED_ATTRIBUTES, type AttributeDef, type AttributeProblem } from "./protocol/propertyFactAttributes";
export { SCHEMA_VERSION } from "./core/primitives";
export { validateWith, type ValidateWithResult } from "./validateWith";
