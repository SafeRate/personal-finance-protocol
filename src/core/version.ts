/**
 * The installed package's version (0.95.0: on its own, importing nothing, so the zod-free entries can give it: a hosted
 * record index from signPages carries it). primitives.ts re-exports it. A release changes it here.
 *
 * It isn't the version to stamp on documents. A document's schemaVersion is the version it was written for, and stays
 * there when the package is upgraded; set from this constant, every upgrade would re-declare every document.
 */
export const SCHEMA_VERSION = "0.101.0" as const;
