/**
 * The manifest (0.95.0): personal-finance-protocol/manifest, the schemas for what a publisher serves at
 * /.well-known/personal-finance.json, with no crypto and no operation schemas, so a Worker without nodejs_compat can
 * build its manifest and check it against the protocol's own rules instead of copying them. RecordKey here is the one
 * the registry uses: a compromised key needs its validUntil, validUntil comes after validFrom, and a JWK carrying a
 * private member is refused. The top level accepts fields it doesn't model (forward compatibility); the jwk refuses
 * private members (d, priv, seed), where a leaked secret would sit. A manifest's schemaVersion is the version it was
 * written for, not this package's SCHEMA_VERSION.
 *
 * `recordKeys` is the publisher's key history (each key's validFrom, validUntil and compromised), so it comes from a
 * committed or stored file the publisher adds to, never from the secrets it signs with at run time (0.104.0).
 * kidForPublicKey names a new key by its RFC 7638 thumbprint; capabilitySpecUrl gives a capability's `spec`.
 *
 *   import { Manifest, RecordKey, SCHEMA_VERSION, validateWith } from "personal-finance-protocol/manifest";
 *   const r = validateWith(Manifest, manifest);   // { ok, value, unknownFields } or { ok: false, issues }
 */
export { Manifest, CAPABILITIES, CAPABILITY_VERSION, CAPABILITY_NEEDS, PROTOCOL_NAME, SPEC_BASE, capabilitySpecUrl, type Capability, type ManifestInput } from "./protocol/manifestSchema";
export { RecordKey, ManagedHost, KeyChange, PUBLISHABLE, type KeyChangeT, type ManagedHostT, type ManagedHostInput, type RecordKeyInput } from "./protocol/registryRecords";
export { kidForPublicKey } from "./protocol/thumbprint";
export { EcJwk, AkpJwk, PublicJwk, ML_DSA, type PublicJwkT, type MlDsaAlg } from "./protocol/jwk";
export { SCHEMA_VERSION } from "./core/primitives";
export { validateWith, type ValidateWithResult } from "./validateWith";
