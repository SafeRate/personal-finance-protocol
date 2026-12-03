/**
 * What every demo story shares: the shape of a recording, and the ledger of who knows what.
 *
 * A story drives the reference code and pushes each message here as it is produced. The ledger is computed from the
 * bodies of those messages: a party knows a fact when a message it received or sent carried it. Nothing in the ledger
 * is typed.
 */
import type { KeyObject } from "node:crypto";
import { OPERATIONS, CAPABILITY_VERSION, type OperationName } from "../../src/protocol/protocol";
import { signRequest } from "../../src/protocol/security";

export type Mark = "anonymous" | "signed" | "needs_person" | "consent" | "draft" | "refused";
/** The first party of a story is the person; the rest of the shopper's side speaks for them. */
export type Party = { id: string; name: string; legalName?: string; role: string; side: "shopper" | "router" | "provider"; nmlsId?: string;
  /** True for a party that held the person's record before the story began. The ledger leaves it out, since it would show that party learning what it already had. */
  holdsRecord?: boolean;
  /** For a person who works for one of the parties: that party's id. They speak in the story, and the ledger counts what their company knows. */
  partOf?: string };
export type Say = { kind: "say"; from: string; text: string };
/**
 * Something that could have been sent in a message's place, and how the reference code answered it. It is played like
 * every other step, on the side: the story does not take that path, and the ledger does not count it.
 */
export type WhatIf = {
  /** The question, as the page asks it. */
  question: string;
  /** How it ended: turned away, handed to the person, or (for a check anyone can run) found not valid. */
  outcome: "refused" | "held" | "invalid";
  /** The reasons the reference code gave, in its own words, each with its code when it has one. */
  said: { content: string; code?: string }[];
  note?: string; operation?: string; rest?: string; body: unknown; headers?: Record<string, string>; httpStatus?: number; result?: unknown;
};
export type Message = {
  kind: "message"; from: string; to: string; title: string;
  /** The protocol operation, when the message is one. */
  operation?: string;
  /** How it traveled. */
  channel: "api" | "webhook" | "email" | "sms" | "portal" | "router" | "device" | "poppy" | "local";
  /** False when it was sent and did not arrive. */
  delivered?: boolean;
  marks: Mark[]; at: string;
  /** The anchor of its section in the specification. */
  spec: string;
  /** The key of the body the step is about. */
  highlight?: string; note?: string;
  /** The request line of the operation's REST binding, as it was signed. */
  rest?: string;
  body: unknown; headers?: Record<string, string>; httpStatus?: number; result?: unknown;
  /** What would have happened had something else been sent here. */
  whatIfs?: WhatIf[];
};
export type GridRow = { providerId: string; name: string; noteRate: number; apr: number; points: number; paymentCents: number; channel: string; assumption?: string };
/** Quotes side by side. */
export type Grid = { kind: "grid"; title: string; amountCents: number; termMonths: number; rows: GridRow[] };
export type Decision = { productId: string; name: string; decision: "eligible" | "ineligible" | "needs_info";
  messages: { code: string; severity?: string; content: string; path?: string }[]; used: { field: string; value?: unknown; from: string }[] };
/** What a screen said about each product: the decision, its reasons, and the values it used. */
/** `show` names fields whose value and source are set out under each product, not left in the working. */
export type Decisions = { kind: "decisions"; title: string; note?: string; show?: string[]; items: Decision[] };
export type CompareLine = { key: string; label: string; offered: number; answer: number; delta: number; better: "answer" | "offered" | "same"; lenderControlled: boolean };
/** Two Loan Estimates side by side, as the reference code compares them. `offeredBy` and `answeredBy` are party ids. */
export type Comparison = { kind: "comparison"; title: string; offeredBy: string; answeredBy: string; comparable: boolean; differences: string[]; summary: string; lines: CompareLine[]; note?: string };
export type Step = (Say | Message | Grid | Decisions | Comparison) & { knows: Record<string, string[]> };
export type Recording = { slug: string; title: string; summary: string; schemaVersion: string; capabilityVersion: string;
  /** The record types the story shows, by schema name. */
  records: string[]; parties: Party[];
  /** The ledger's columns, and the scenario fields that "Loan details" stood for in this story. */
  facts: string[]; loanFields: string[];
  /** What a reader should know about this story's ledger, under the table. */
  ledgerNotes?: string[];
  /** Who talks to whom, in a sentence or two: said last when the cast is introduced, so no two parties are taken for one. */
  castNote?: string; steps: Step[] };

/**
 * The kinds of fact the ledger tracks, and how each is recognized in a message body. `optional` facts get a column only
 * in a story where someone learns them. A delivered application carries no data in the reference code, only the consent
 * it was delivered under, so for a delivery the ledger reads what that consent covers.
 */
type Leaf = { path: string; value: unknown; parent: Record<string, unknown> };
/** Where a body sets out a consent's terms: on a delivered application, or as `sharedUnder`, the consents something was shared under. */
const CONSENT = String.raw`(^|\.)(application\.consent|sharedUnder\.\d+)`;
const covers = (field: string) => (l: Leaf) => new RegExp(`${CONSENT}\\.fields\\.\\d+$`).test(l.path) && l.value === field;
const FACTS: { name: string; optional?: boolean; test: (l: Leaf) => boolean }[] = [
  // a delivered application names the scenario it was made for, which goes with it
  { name: "Loan details", test: (l) => (/(^|\.)scenario\./.test(l.path) && !/scenario\.annualIncomeCents$/.test(l.path)) || /(^|\.)application\.scenarioRef$/.test(l.path) },
  // a mandate's claims name the household they are for
  { name: "Household id", test: (l) => /(^|\.)householdRef$/.test(l.path) || /(^|\.)claims\.subject$/.test(l.path) },
  { name: "Name", test: (l) => /people\.\d+\.name\.(given|family)$/.test(l.path) || /(^|\.)letter\.borrowers\.\d+\.(given|family)$/.test(l.path) || covers("contact")(l) },
  { name: "Email", test: (l) => (/contacts\.\d+\.value$/.test(l.path) && l.parent.kind === "email") || covers("contact")(l) },
  { name: "Phone", test: (l) => (/contacts\.\d+\.value$/.test(l.path) && l.parent.kind === "phone") || covers("contact")(l) },
  { name: "Income", optional: true, test: (l) => /scenario\.annualIncomeCents$/.test(l.path) || covers("income")(l) },
  { name: "Assets", optional: true, test: covers("assets") },
  // a credit authorization is permission to pull the person's credit report
  { name: "Credit", optional: true, test: (l) => covers("credit")(l) || new RegExp(`${CONSENT}\\.pull$`).test(l.path) },
  { name: "Property details", optional: true, test: covers("property") },
  { name: "Social Security number", optional: true, test: (l) => new RegExp(`${CONSENT}\\.ssn$`).test(l.path) && l.value === true },
  // a letter states one offer; the event asking for it names the same price
  { name: "Offer price", optional: true, test: (l) => /(^|\.)letter\.purchasePriceCents$/.test(l.path) || (/(^|\.)data\.purchasePriceCents$/.test(l.path) && "letterId" in l.parent) },
  { name: "The most the lender would lend", optional: true, test: (l) => /(^|\.)prequalification\.max(LoanAmount|PurchasePrice)Cents$/.test(l.path) },
  // the figures of a Loan Estimate another lender issued, as an offer to beat carries them
  { name: "Another lender's Loan Estimate", optional: true, test: (l) => /(^|\.)data\.figures\.noteRate$/.test(l.path) },
];
const leaves = (body: unknown): Leaf[] => {
  const out: Leaf[] = [];
  const walk = (v: unknown, path: string, parent: Record<string, unknown>) => {
    if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, v as Record<string, unknown>); return; }
    out.push({ path, value: v, parent });
  };
  walk(body, "", {});
  return out;
};
export const factsIn = (body: unknown): string[] => [...new Set(leaves(body).flatMap((l) => FACTS.filter((f) => f.test(l)).map((f) => f.name)))];

/**
 * Collects a story's steps and keeps the ledger. `identifies` says which messages tell the receiver which household is
 * asking by something other than their body: a call the agent makes signed in.
 */
export function recorder(parties: Party[], opts: { identifies?: (m: Message) => boolean;
  /** The ledger's columns, for a story the standing ones do not fit. Each must be one of the kinds of fact above. */
  facts?: string[] } = {}) {
  for (const f of opts.facts ?? []) if (!FACTS.some((x) => x.name === f)) throw new Error(`the ledger has no fact called "${f}"`);
  const steps: Step[] = [], loanFields = new Set<string>();
  const known: Record<string, Set<string>> = Object.fromEntries(parties.filter((p) => p.side !== "shopper" && !p.holdsRecord && !p.partOf).map((p) => [p.id, new Set<string>()]));
  const push = (step: Say | Message | Grid | Decisions | Comparison) => {
    // a copy, so that a record the reference code goes on changing is kept as it stood at this step
    const s = JSON.parse(JSON.stringify(step)) as typeof step;
    // whoever sends a message holds what it carries, as its receiver does once it arrives
    if (s.kind === "message" && known[s.from]) for (const f of factsIn(s.body)) known[s.from].add(f);
    if (s.kind === "message" && s.delivered !== false && known[s.to]) {
      for (const f of factsIn(s.body)) known[s.to].add(f);
      if (opts.identifies?.(s)) known[s.to].add("Household id");
      for (const { path } of leaves(s.body)) {
        const m = /(?:^|\.)scenario\.(.+)$/.exec(path);
        if (m && !/^(id|schemaVersion|asOf|country|currency|annualIncomeCents)$/.test(m[1])) loanFields.add(m[1].replace(/^.*\./, ""));
      }
    }
    // a story that names its own columns counts those facts and no others
    steps.push({ ...s, knows: Object.fromEntries(Object.entries(known).map(([k, v]) => [k, [...v].filter((f) => !opts.facts || opts.facts.includes(f))])) });
  };
  /** The ledger's columns for this story: every standing fact, and an optional one only if someone learned it. */
  const facts = () => opts.facts ?? FACTS.filter((f) => !f.optional || Object.values(known).some((k) => k.has(f.name))).map((f) => f.name);
  return { steps, push, facts, loanFields: () => [...loanFields] };
}

/**
 * A what-if, from a call that was made on the side. The page shows the reference code's own reasons and no others, so
 * the story stops if the call did not end the way its question says it does, or if none of the reasons given is the
 * one the question is about (`because`): an attempt turned away for some other reason would mislead.
 */
export function whatIf(slug: string, question: string, outcome: WhatIf["outcome"], because: RegExp, operation: string, body: unknown,
  r: { headers: Record<string, string>; rest: string; httpStatus: number; result: Envelope }, note?: string): WhatIf {
  const res = r.result as Envelope & { error?: { code?: string; message?: string; detail?: string } }, data = res.data as { valid?: boolean; issues?: string[] } | undefined;
  const ended = outcome === "refused" ? res.status === "rejected" || r.httpStatus >= 400 : outcome === "held" ? res.status === "needs_human" : res.status === "ok" && data?.valid === false;
  if (!ended) throw new Error(`${slug}: "${question}" was meant to end ${outcome}, and ${operation} ended ${res.status ?? `HTTP ${r.httpStatus}`}: ${JSON.stringify(res).slice(0, 300)}`);
  const said = outcome === "invalid" ? (data?.issues ?? []).map((content) => ({ content }))
    : res.messages?.length ? res.messages.map((m) => ({ content: m.content, code: m.code })) : res.error ? [{ content: res.error.detail ?? res.error.message ?? "", code: res.error.code }] : [];
  if (!said.some((x) => because.test(x.content))) throw new Error(`${slug}: "${question}" ended ${outcome}, and not for the reason expected (${because}): ${JSON.stringify(said).slice(0, 300)}`);
  return { question, outcome, said, ...(note ? { note } : {}), operation, body, ...r };
}

/**
 * A what-if from a check the reference code makes outside an API call, which answers with a list of problems. The same
 * rule holds: the story stops unless one of the problems is the one the question is about.
 */
export function whatIfChecked(slug: string, question: string, because: RegExp, body: unknown, result: { ok: boolean; issues?: string[] }, note?: string): WhatIf {
  const said = (result.issues ?? []).map((content) => ({ content }));
  if (result.ok || !said.some((x) => because.test(x.content))) throw new Error(`${slug}: "${question}" was meant to be refused for ${because}, and the check said: ${JSON.stringify(result).slice(0, 300)}`);
  return { question, outcome: "refused", said, ...(note ? { note } : {}), body, result };
}

// ---------------------------------------------------------------- calls
/** The method and path of an operation's REST binding, with the ids in its path taken from the request. */
export function restTarget(operation: string, body: unknown): { method: string; path: string } {
  const [method, template] = OPERATIONS[operation as OperationName].rest.split(" ");
  const path = template.replace(/\{([^}]+)\}/g, (_m, key: string) => encodeURIComponent(String(key.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], body))));
  return { method, path };
}
/** Who is calling: an agent, the key it signs its requests with, and the token it signed in with. */
export type Caller = { agentId: string; keyId: string; privateKey: KeyObject; token?: string };
export type Envelope = { status?: string; data?: unknown; messages?: { code: string; content: string }[]; requiresHuman?: { reason: string; continueUrl: string }; error?: unknown };
type Handler = { handle: (op: string, headers: Record<string, string>, body: unknown, target?: { method: string; path: string }) => { httpStatus: number; body: Record<string, unknown> } };

/**
 * Calls a reference provider as the protocol asks by default: each request signed under RFC 9421 with its caller's
 * own key. "anyone" makes an open call, with no signature and no sign-in. What comes back is what a message card shows.
 * `prefix` keeps a second sender's request ids and idempotency keys apart from the first's: the what-ifs use one.
 */
export function calls(provider: Handler, now: () => string, prefix = "") {
  let seq = 0;
  return (who: Caller | "anyone", operation: string, body: unknown) => {
    const target = restTarget(operation, body), rest = `${target.method} ${target.path}`;
    const base: Record<string, string> = { "request-id": `req-${prefix}${++seq}`, "protocol-version": CAPABILITY_VERSION };
    if (who === "anyone") { const r = provider.handle(operation, base, body, target); return { headers: base, rest, httpStatus: r.httpStatus, result: r.body as Envelope }; }
    const headers = { ...base, "agent-id": who.agentId, ...(who.token ? { authorization: `Bearer ${who.token}` } : {}), ...(OPERATIONS[operation as OperationName].mutating ? { "idempotency-key": `key-${prefix}${seq}` } : {}) };
    const signed = signRequest({ ...target, headers, body: JSON.stringify(body) }, who.privateKey, who.keyId, Math.floor(Date.parse(now()) / 1000));
    const r = provider.handle(operation, signed, body, target);
    return { headers: { ...signed, ...(who.token ? { authorization: "Bearer (the caller's token)" } : {}) }, rest, httpStatus: r.httpStatus, result: r.body as Envelope };
  };
}
