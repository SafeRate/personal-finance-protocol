/**
 * The subjects the schemas list groups the record types under, by what a reader comes looking for. The owner chose them
 * on 2026-12-04, over the README's families, which list 42 of the 69 record types and would put about 40 under
 * "Protocol". Within a subject the records are in the order a reader meets them.
 *
 * Every record type is under exactly one subject. The content build stops when one is under none or under two, so a
 * new record type is placed when it is added.
 */
export type Subject = { id: string; title: string; records: string[] };

export const SUBJECTS: Subject[] = [
  { id: "products", title: "Products", records: ["financing-product", "deposit-product", "insurance-product", "investment-product", "instrument", "instrument-price", "instrument-benchmark", "down-payment-assistance"] },
  { id: "providers", title: "Providers", records: ["institution", "license", "provider-profile", "person-profile", "relationship", "public-record", "service-reach", "rating", "rating-methodology", "promptness-attestation"] },
  { id: "shopper", title: "The shopper", records: ["scenario", "household", "holding", "transaction", "application", "deidentified-application", "condo-project", "identity-check", "handover-package"] },
  { id: "quotes", title: "Quotes", records: ["quote-request", "quote-response", "quote", "info-request", "forwarded-quote", "competing-offer-request", "competing-offer-response", "attribution", "shopper-notifications"] },
  { id: "consent", title: "Consent and signatures", records: ["mandate", "signed-mandate", "poppy-mandate", "person-key-binding", "contact-release", "signature-request", "signature-evidence"] },
  { id: "closing", title: "From prequalification to closing", records: ["prequalification", "prequal-letter", "purchase-transaction", "credit-report", "verification", "property-facts", "underwriting-findings", "appraisal", "rate-lock", "changed-circumstance", "closing-disclosure", "closing", "wire-instructions"] },
  { id: "rates", title: "Rates and reference data", records: ["reference-index", "observation", "watch", "price-observation", "instrument-crossing", "metric", "guideline", "limit-table", "question-set", "attribute"] },
  { id: "protocol", title: "The protocol itself", records: ["protocol-manifest", "message", "protocol-error", "event", "action", "change-event", "publication-event", "published-record", "hosted-record-index", "signed-page", "document", "audit-entry", "exam-package"] },
];

/** What is wrong with the subjects for these record types: one under no subject, under two, or not a record type. */
export function subjectIssues(names: string[]): string[] {
  const placed = SUBJECTS.flatMap((s) => s.records.map((r) => [r, s.title] as const));
  const under = (n: string) => placed.filter(([r]) => r === n).map(([, s]) => s);
  return [
    ...names.filter((n) => under(n).length !== 1).map((n) => `scripts/site/subjects.ts: the record type ${n} is under ${under(n).length ? under(n).join(" and ") : "no subject"}; put it under one`),
    ...placed.filter(([r]) => !names.includes(r)).map(([r, s]) => `scripts/site/subjects.ts: ${s} lists ${r}, which is not a record type in src/roots.ts`),
  ];
}
