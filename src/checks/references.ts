/**
 * Reference integrity across a bundle of records: every record id that one record points to
 * must exist in the bundle (or be declared external). Shared identifiers such as reference index
 * ids and attribute ids are not record references.
 */
export const REFERENCE_KEYS = [
  "institutionId", "issuerId", "providerId", "productId", "scenarioId", "applicationId", "quoteId", "householdRef",
  "scenarioRef", "accountId", "instrumentId", "carrierId", "lenderOfRecordId", "servicerId", "targetActionId",
  "condoProjectId", "issuingBankId", "publisherId", "methodologyId", "fundingAccountId", "fromAccountId", "toAccountId",
  "counterofferQuoteId", "adverseActionNoticeId", "confirmationDocumentId", "onBehalfOf", "issuedBy", "parentId",
  "personId", "assetId", "businessId", "subjectRef", "subjectAssetId",
] as const;
/** Fields holding lists of record ids. */
export const REFERENCE_LIST_KEYS = ["holderIds", "securesAssetIds", "coversAssetIds", "assetIds", "programBanks"] as const;

const RECORD_ID = /^[a-z0-9][a-z0-9_-]*:[A-Za-z0-9][A-Za-z0-9_.:\/-]*$/;

/**
 * Beyond the keys listed, any key ending in Id or Ref (a list: Ids or Refs) is a reference when its value has a record
 * id's shape, so a new reference field is checked without being added here. These keys end that way but name something
 * that isn't a record in a bundle: an agent's identity, a signing service's envelope, a passkey's credential.
 */
const NOT_REFERENCES = new Set(["agentId", "envelopeId", "credentialId", "systemId", "referralId", "callId"]);
const isRef = (k: string) => (REFERENCE_KEYS as readonly string[]).includes(k) || (!NOT_REFERENCES.has(k) && /(Id|Ref)$/.test(k));
const isRefList = (k: string) => (REFERENCE_LIST_KEYS as readonly string[]).includes(k) || /(Ids|Refs)$/.test(k);

/** Returns unresolved references as "path → id". Ids under `external` namespaces are allowed to be absent. */
export function referenceIssues(records: unknown[], external: string[] = []): string[] {
  const ids = new Set<string>();
  const collect = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(collect);
    if (o && typeof o === "object") {
      const r = o as Record<string, unknown>;
      if (typeof r.id === "string" && RECORD_ID.test(r.id)) ids.add(r.id);
      Object.values(r).forEach(collect);
    }
  };
  records.forEach(collect);
  const out: string[] = [];
  const walk = (o: unknown, path: string) => {
    if (Array.isArray(o)) return o.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const missing = (x: unknown) => typeof x === "string" && RECORD_ID.test(x) && !ids.has(x) && !external.some((ns) => x.startsWith(`${ns}:`));
      if (isRef(k) && missing(v)) out.push(`${path}.${k} → ${v}`);
      if (isRefList(k) && Array.isArray(v))
        v.forEach((x, i) => { if (missing(x)) out.push(`${path}.${k}[${i}] → ${x}`); });
      walk(v, `${path}.${k}`);
    }
  };
  records.forEach((r, i) => walk(r, `[${i}]`));
  return out;
}
