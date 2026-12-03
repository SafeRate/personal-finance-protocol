/**
 * Demo story "A signature, carried over Poppy": Pat's agent reaches a lender over the Personal Agent Protocol (Poppy).
 * A Poppy approval says who approved and when, and it is not signed. This lender needs Pat's own signature, so its
 * Poppy operation carries the consent to sign, and the signed mandate comes back with the approval.
 *
 * This file runs the story against this protocol's Poppy extension (src/protocol/poppy.ts) with a fixed clock, and
 * records each object as that code builds or checks it. It follows test/poppy.test.ts. The lender is fictional. Only
 * the `say` lines, titles and notes are written by hand, and the story stops with an error if a step does not end the
 * way those lines describe.
 *
 * Poppy maintains its own specification. The Poppy shapes here (an operation, an approval, the extensions a
 * poppy.json lists) are the ones src/protocol/poppy.ts and src/check/integration.ts use; CHANGELOG.md records that
 * they were checked against Poppy 1.0's published schemas on 2026-12-02. Nothing of Poppy's is copied here.
 *
 *   bun run scripts/demos/signed-over-poppy.ts     print the recording as JSON
 */
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { signMandate, type MandateClaimsT } from "../../src/protocol/mandates";
import { mandateOperation, approvalWithMandate, checkPoppyMandate, declaresMandateExtension, PoppyMandateExtensionEntry, POPPY_MANDATE_EXTENSION, POPPY_MANDATE_VERSION, type PoppyApproval } from "../../src/protocol/poppy";
import { CAPABILITY_VERSION } from "../../src/protocol/protocol";
import { SCHEMA_VERSION } from "../../src/core/primitives";
import { recorder, whatIfChecked, type Party, type Recording, type WhatIf } from "./recorder";
import { cast } from "./cast";

const load = (f: string) => JSON.parse(readFileSync(`conformance/${f}`, "utf8"));
const SLUG = "signed-over-poppy";

export function record(): Recording {
  let clock = "2026-11-17T15:00:00Z";

  // ---- the cast
  const L = cast();
  const BANK = "example:inst_first_bank", HH = "example:hh_pat", PAT = "example:pat", AGENT = "agent:muse", DOMAIN = "bank.example";
  const bank = L.institutions.find((i: { id: string }) => i.id === BANK) as { legalName: string; identifiers: { scheme: string; value: string }[] };
  const bankName = bank.legalName.replace(/,? (N\.A\.|LLC|Inc)$/, "");
  const parties: Party[] = [
    { id: PAT, name: "Pat", role: "Applying to a lender", side: "shopper" },
    { id: AGENT, name: "Pat's agent", role: "Pat's own AI assistant. It speaks for Pat, and reaches this lender over Poppy", side: "shopper" },
    { id: BANK, name: bankName, legalName: bank.legalName, role: "A lender that speaks Poppy and takes this protocol's mandates", side: "provider", nmlsId: bank.identifiers.find((x) => x.scheme === "nmls")?.value },
  ];
  const { steps, push, facts, loanFields } = recorder(parties);
  const pat = generateKeyPairSync("ec", { namedCurve: "P-256" });
  // the keys the lender checks a mandate against: Pat's, bound to Pat and Pat's household
  const keys = { "pat-key": { key: pat.publicKey, personId: PAT, householdRef: HH } };
  const SPEC = "6-mandates";

  // ---- 1. the lender says it takes mandates over Poppy
  push({ kind: "say", from: PAT, text: `Send my application to ${bankName}.` });
  push({ kind: "say", from: AGENT, text: `${bankName} speaks Poppy. A Poppy approval says who approved and when, and it carries no signature. For your application ${bankName} needs your own signature, so it also takes this protocol's mandates.` });
  const entry = PoppyMandateExtensionEntry.parse({ version: POPPY_MANDATE_VERSION, formats: ["jws", "webauthn"], manifest: `https://${DOMAIN}/.well-known/personal-finance.json` });
  const listing = { protocol_version: "1.0", organization: { name: bank.legalName, domain: DOMAIN }, web: {}, extensions: { operations: [{ version: "3" }], [POPPY_MANDATE_EXTENSION]: [entry] } };
  // the rule the integration checker applies: the claims ride in Poppy operations, so that extension is listed too
  if (!listing.extensions.operations.some((o) => o.version === "3")) throw new Error(`${SLUG}: the listing leaves out the Operations extension, version 3`);
  push({ kind: "message", from: BANK, to: AGENT, title: `${bankName} lists the mandate extension in its poppy.json`, channel: "poppy", marks: [], at: clock, spec: SPEC, highlight: "formats",
    note: "The entry says which mandate formats the lender takes and where its manifest for this protocol is. The lender also lists Poppy's Operations extension, which carries the claims to sign.", body: listing });

  // ---- 2. its operation carries the claims to sign
  const fields = ["contact", "income", "assets", "credit", "property"];
  const claims = { id: "example:m-1", subject: HH, personId: PAT, agentId: AGENT, issuedAt: clock, expiresAt: "2026-12-31T00:00:00Z", humanPresent: true,
    type: "data_sharing_consent", providerId: BANK, applicationId: "example:app-poppy", fields, ssn: true } as MandateClaimsT;
  const operation = mandateOperation({ operationId: "op_share_application_1", revision: "r1", claims, expiresAt: "2026-11-17T16:00:00Z", summary: `Share your application with ${bank.legalName}.` });
  push({ kind: "message", from: BANK, to: AGENT, title: `${bankName}'s Poppy operation carries the consent to sign`, channel: "poppy", marks: ["needs_person"], at: clock, spec: SPEC, highlight: "claims",
    note: "Poppy leaves an operation's terms to the company. The claims sit there under the extension's name, and approving this revision approves them.", body: operation });
  push({ kind: "say", from: AGENT, text: `${bankName} is asking you to sign a consent to share your contact details, income, assets, credit and property details, and your Social Security number. It is the same consent you would sign with any lender.` });
  const signed = signMandate(claims, pat.privateKey, "pat-key");
  push({ kind: "message", from: PAT, to: AGENT, title: "Pat signs the consent", channel: "device", marks: ["signed", "needs_person", "consent"], at: clock, spec: SPEC, highlight: "fields",
    note: "Pat signs exactly the claims the operation offered.", body: { claims, signed } });

  // ---- 3. the approval goes back with the signed mandate, and the lender checks both
  clock = "2026-11-17T15:02:00Z";
  const declares = `"operations";v="3", "${POPPY_MANDATE_EXTENSION}";v="${POPPY_MANDATE_VERSION}"`;
  if (!declaresMandateExtension(declares)) throw new Error(`${SLUG}: the agent's Poppy-Extensions header does not declare the extension`);
  const bare: PoppyApproval = { operation_id: operation.operation_id, revision: operation.revision, approver: "user", approved_at: Math.floor(Date.parse(clock) / 1000), input_type: "tap" };
  const approval = approvalWithMandate(bare, signed);
  const check = (a: PoppyApproval, at = clock) => checkPoppyMandate(operation, a, undefined, keys, at);
  const instead = (question: string, because: RegExp, a: PoppyApproval, at = clock, note?: string): WhatIf => whatIfChecked(SLUG, question, because, a, check(a, at), note);
  const more = signMandate({ ...claims, fields: [...fields, "employment"] } as MandateClaimsT, pat.privateKey, "pat-key");
  const whatIfs = [
    instead("What if the agent had approved for Pat?", /person's own approval/, { ...approval, approver: "agent" }),
    instead("What if the approval were for an earlier revision of the operation?", /different operation or revision/, { ...approval, revision: "r0" }),
    instead("What if the mandate signed more than the operation offered?", /different claims/, approvalWithMandate(bare, more), clock, "Here the mandate adds one more kind of data to share."),
    instead("What if the approval came with no signed mandate?", /no signed mandate/, bare),
    instead("What if the approval arrived after the operation expired?", /expired/, approval, "2026-11-17T16:30:00Z", "Here the same approval is checked half an hour after the operation ended."),
  ];
  const checked = check(approval);
  if (!checked.ok || checked.claims.type !== "data_sharing_consent") throw new Error(`${SLUG}: the approval and its mandate do not check: ${JSON.stringify(checked).slice(0, 300)}`);
  push({ kind: "message", from: AGENT, to: BANK, title: "The agent sends the approval, with the signed mandate", channel: "poppy", marks: ["consent", "signed"], at: clock, spec: SPEC, highlight: "approver",
    note: "The answer shown is the lender's own check. It looks at four things: the approval answers this operation and revision, the person approved it and not the agent, it came before the operation expired, and the mandate verifies and signs exactly the claims offered. Over an API call the mandate travels in a header, and in a conversation in the message's extensions.",
    headers: { "Poppy-Extensions": declares }, body: approval, result: checked, whatIfs });
  push({ kind: "say", from: AGENT, text: `${bankName} has checked your signature. Poppy carried it, and the lender verified the mandate itself, so the same signature works whichever agent brings it. Nothing has been shared yet: the consent now allows the application to be delivered.` });

  return { slug: SLUG, title: "A signature, carried over Poppy", summary: "A lender reached over Poppy needs Pat's own signature. Its Poppy operation carries the consent to sign, and the signed mandate comes back with the approval.",
    schemaVersion: SCHEMA_VERSION, capabilityVersion: CAPABILITY_VERSION, records: ["poppy-mandate", "signed-mandate", "mandate"], parties, facts: facts(), loanFields: loanFields(),
    ledgerNotes: ["This story ends when the lender has checked the consent. No data has been shared by then, so the table shows only that the lender knows which household the consent is for."], steps };
}

if (import.meta.main) console.log(JSON.stringify(record(), null, 2));
