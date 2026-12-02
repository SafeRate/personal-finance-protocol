/**
 * Bridges from this protocol to three extensions of the Personal Agent Protocol (Poppy), for a provider that speaks
 * both. Poppy maintains its own spec; these helpers only produce what its extensions define. Followed: Poppy 1.0
 * (published 2026-11-14), checked 2026-12-02:
 *
 *  - Disclosures extension, version 1, sections 2 and 3, and disclosures-content.schema.json: a Company message carries
 *    notices in `extensions.disclosures` as `{ items: [{ text }] }`, only to an agent that declared
 *    `"disclosures";v="1"`; an agent that didn't gets the notice in `text`. Only Company messages carry them.
 *  - Browser Control extension, version 1, sections 2, 4, 5 and 8: the Company marks a step for the User with the
 *    `data-poppy-user-step` attribute, `interaction` (on a control or a form) or `submission` (on a form), and its
 *    servers still check every action. `navigator.poppy.controller` says who held the browser, but isn't a guarantee.
 *  - UCP extension, version 1, sections 2 and 3: the poppy.json entry is `"ucp": [{ "version": "1" }]`, and the UCP
 *    profile is at `https://{organization.domain}/.well-known/ucp`. The entry carries no URL.
 *
 * All three are in Poppy 1.0 and unchanged in the 1.1 draft, so nothing here relies on the draft.
 */
import { z } from "zod";
import type { Disclosure } from "../core/primitives";
import { Manifest } from "./protocol";
import { ucpProfile } from "./ucp";

/** Whether a Poppy-Extensions header (an RFC 9651 list of strings, Poppy 1.0 spec 3.4) declares an extension at a version. */
export function declaresPoppyExtension(header: string | undefined, name: string, version: string): boolean {
  if (!header) return false;
  return header.split(",").some((item) => {
    const [n, ...params] = item.trim().split(";").map((x) => x.trim());
    return n === `"${name}"` && params.some((p) => p.replace(/\s/g, "") === `v="${version}"`);
  });
}

// ---------------------------------------------------------------- disclosures

export const POPPY_DISCLOSURES_EXTENSION = "disclosures";
export const POPPY_DISCLOSURES_VERSION = "1";

/** The value of extensions.disclosures in a Company message, as Poppy's disclosures-content.schema.json defines it. */
export const PoppyDisclosuresContent = z.object({ items: z.array(z.object({ text: z.string().min(1) })) });
export type PoppyDisclosuresContentT = z.infer<typeof PoppyDisclosuresContent>;

type DisclosureIn = z.input<typeof Disclosure>;
/** Anything with disclosures: a quote, a financing, deposit or insurance product, or the list itself. */
export type DisclosureSource = readonly DisclosureIn[] | { disclosures?: readonly DisclosureIn[] | null };

const listOf = (s: DisclosureSource): DisclosureIn[] => (Array.isArray(s) ? [...s] : [...((s as { disclosures?: readonly DisclosureIn[] | null }).disclosures ?? [])]);
/**
 * The disclosures to carry. With `lang`, a code published in that language is carried only in it; a code with no
 * version in that language is carried in every language it has, so nothing required drops out.
 */
function chosen(s: DisclosureSource, lang?: string): DisclosureIn[] {
  const all = listOf(s);
  if (!lang) return all;
  const want = lang.toLowerCase(), langOf = (d: DisclosureIn) => (d.lang ?? "en-US").toLowerCase();
  return all.filter((d) => langOf(d) === want || !all.some((x) => x.code === d.code && langOf(x) === want));
}

/**
 * PFP disclosures as Poppy disclosures content: each disclosure's own text, verbatim, the ones marked mustPresent
 * first. Poppy items are text, so a disclosure with no text (one that is only a document, such as a Loan Estimate
 * bound by its hash) isn't carried: `poppyDisclosureIssues` names any that is required. Identical texts are carried once.
 */
export function poppyDisclosures(source: DisclosureSource, opts: { lang?: string; mustPresentOnly?: boolean } = {}): PoppyDisclosuresContentT {
  const list = chosen(source, opts.lang).filter((d) => !opts.mustPresentOnly || d.mustPresent);
  const ordered = [...list.filter((d) => d.mustPresent), ...list.filter((d) => !d.mustPresent)];
  const texts = [...new Set(ordered.map((d) => d.text).filter((t): t is string => typeof t === "string" && t.trim().length > 0))];
  return { items: texts.map((text) => ({ text })) };
}

/**
 * Whether every disclosure the quote or product marks mustPresent reached the Poppy content intact: as an item whose
 * text is exactly the disclosure's. Returns the problems; none means all of them are there. A required disclosure with
 * no text can't travel as a Poppy disclosure, so it's named, for the provider to deliver the document itself.
 */
export function poppyDisclosureIssues(source: DisclosureSource, content: unknown, opts: { lang?: string } = {}): string[] {
  const parsed = PoppyDisclosuresContent.safeParse(content);
  if (!parsed.success) return [`the content isn't Poppy disclosures content: ${parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`];
  const carried = new Set(parsed.data.items.map((i) => i.text));
  const out: string[] = [];
  for (const d of chosen(source, opts.lang).filter((x) => x.mustPresent)) {
    const name = `the ${d.code} disclosure${d.lang ? ` (${d.lang})` : ""}${d.documentId ? `, document ${d.documentId}` : ""}`;
    if (!d.text?.trim()) out.push(`${name} has no text, so Poppy's disclosures extension can't carry it: deliver the document itself`);
    else if (!carried.has(d.text)) out.push(`${name} must be presented, and isn't in the Poppy content word for word`);
  }
  return out;
}

/**
 * A Company message carrying disclosures. To an agent whose request declared `"disclosures";v="1"` (pass the
 * Poppy-Extensions header, or true), they go in `extensions.disclosures`; otherwise each is appended to `text`, as
 * Poppy's Disclosures extension says. Only Company messages carry disclosures, and no items leaves the message as it was.
 */
export function messageWithDisclosures<M extends { role?: string; text?: string; extensions?: Record<string, unknown> }>(message: M, content: PoppyDisclosuresContentT, declared: boolean | string | undefined): M {
  if (message.role === "user") throw new Error("only Company messages carry disclosures");
  const items = PoppyDisclosuresContent.parse(content).items;
  if (!items.length) return message;
  const ok = typeof declared === "string" ? declaresPoppyExtension(declared, POPPY_DISCLOSURES_EXTENSION, POPPY_DISCLOSURES_VERSION) : !!declared;
  if (ok) return { ...message, extensions: { ...(message.extensions ?? {}), [POPPY_DISCLOSURES_EXTENSION]: { items } } };
  return { ...message, text: [message.text, ...items.map((i) => i.text)].filter((t) => t && t.length).join("\n\n") };
}

/**
 * A Poppy operation whose terms carry the disclosures, under `disclosures`, in the same shape. Poppy leaves the keys
 * of `terms` to the Company (Operations extension 3), so this is this protocol's convention, not Poppy's: approving
 * the revision approves the terms with those notices. Build the revision after adding them, since a revision names
 * exact terms.
 */
export function operationWithDisclosures<O extends { terms: Record<string, unknown> }>(operation: O, content: PoppyDisclosuresContentT): O {
  return { ...operation, terms: { ...operation.terms, [POPPY_DISCLOSURES_EXTENSION]: PoppyDisclosuresContent.parse(content) } };
}

// ---------------------------------------------------------------- browser control

export const POPPY_BROWSER_CONTROL_EXTENSION = "browser-control";
export const POPPY_BROWSER_CONTROL_VERSION = "1";
/** The attribute that marks a step for the User (Browser Control extension 4). */
export const POPPY_USER_STEP_ATTRIBUTE = "data-poppy-user-step";
export type PoppyUserStepValue = "interaction" | "submission";

/** The reasons an envelope's requiresHuman gives (section 7 of PROTOCOL.md). */
export const REQUIRES_HUMAN_REASONS = ["identity_verification", "e_signature", "ssn_entry", "disclosure_acknowledgment", "provider_portal"] as const;
/** The mandates the person signs present: on a provider's website, each is a step in a page. */
export const PERSON_PRESENT_MANDATES = ["data_sharing_consent", "disclosure_acknowledgment", "lock_acceptance", "esign_consent", "document_signature",
  "credit_authorization", "attestation", "intent_to_proceed"] as const;
export type HumanHandoff = (typeof REQUIRES_HUMAN_REASONS)[number] | (typeof PERSON_PRESENT_MANDATES)[number];

export type PoppyUserStep = {
  attribute: typeof POPPY_USER_STEP_ATTRIBUTE;
  value: PoppyUserStepValue;
  /** Where the mark goes: the control the person uses, or the form that performs the step. */
  on: "control" | "form";
  /** Why, in a sentence. */
  why: string;
};

const STEPS: Record<HumanHandoff, Omit<PoppyUserStep, "attribute">> = {
  ssn_entry: { value: "interaction", on: "control", why: "The person types their SSN into the page, so the agent never handles it." },
  identity_verification: { value: "interaction", on: "form", why: "The person answers the identity checks themselves; the agent reads the form but leaves its controls and submitting it to them." },
  e_signature: { value: "interaction", on: "form", why: "Signing is the person's own act, field by field, and the signature binds what they filled." },
  document_signature: { value: "interaction", on: "form", why: "Signing is the person's own act, field by field, and the signature binds what they filled." },
  disclosure_acknowledgment: { value: "interaction", on: "form", why: "The person reads the required disclosures and acknowledges them; the agent doesn't tick the box for them." },
  esign_consent: { value: "interaction", on: "form", why: "E-SIGN consent includes showing that the person can open the records, which only they can do." },
  provider_portal: { value: "interaction", on: "form", why: "A step the provider keeps in its own portal; it marks the controls it leaves to the person." },
  data_sharing_consent: { value: "submission", on: "form", why: "The agent may fill in which fields and documents to share; the person submits the consent. An SSN control in it is also marked interaction." },
  credit_authorization: { value: "submission", on: "form", why: "The agent may fill in the purpose; the person authorizes the pull by submitting." },
  lock_acceptance: { value: "submission", on: "form", why: "The agent may choose the lock period; the person accepts the exact quote by submitting." },
  attestation: { value: "submission", on: "form", why: "The agent may draft the explanation; the person stands behind the exact text by submitting it." },
  intent_to_proceed: { value: "submission", on: "form", why: "The agent may prepare the form; the person states their intent to proceed by submitting." },
};

/**
 * The Browser Control mark for a step that needs the person present: the attribute, its value, and whether it goes on
 * the control or the form. A mark is a signal, never a guard: the provider's server still requires the person's
 * mandate (humanPresent, with their passkey) for the step, whatever the page marks or `navigator.poppy.controller` says.
 */
export function poppyUserStep(handoff: HumanHandoff): PoppyUserStep {
  const s = STEPS[handoff];
  if (!s) throw new Error(`${String(handoff)} isn't a step that needs the person present`);
  return { attribute: POPPY_USER_STEP_ATTRIBUTE, ...s };
}
/** The mark as attributes to spread onto an element: { "data-poppy-user-step": "interaction" }. */
export const poppyUserStepAttributes = (handoff: HumanHandoff): Record<typeof POPPY_USER_STEP_ATTRIBUTE, PoppyUserStepValue> =>
  ({ [POPPY_USER_STEP_ATTRIBUTE]: poppyUserStep(handoff).value });

/**
 * The `navigator.poppy.controller` value a page sent with a request: "user", "agent", or undefined when absent or
 * anything else. Record it with the action if useful; never treat "user" as proof the person took the step (Browser
 * Control 6 and 8.2).
 */
export const poppyController = (value: unknown): "user" | "agent" | undefined => (value === "user" || value === "agent" ? value : undefined);

// ---------------------------------------------------------------- UCP

export const POPPY_UCP_EXTENSION = "ucp";
export const POPPY_UCP_VERSION = "1";
/** Where Poppy's UCP extension puts the Company's UCP profile: on organization.domain, at UCP's well-known path. */
export const poppyUcpProfileUrl = (organizationDomain: string) => `https://${organizationDomain.toLowerCase().replace(/\.$/, "")}/.well-known/ucp`;

/**
 * What a provider adds to its poppy.json to say it speaks UCP, and what it serves at the address Poppy implies: the
 * `extensions` entry, the profile URL, and the UCP profile built from its PFP manifest. Throws when the manifest names
 * a UCP profile anywhere else, since Poppy agents fetch it only at `https://{organization.domain}/.well-known/ucp`.
 */
export function poppyUcpExtension(manifest: z.input<typeof Manifest>, organizationDomain: string, now?: string) {
  const profileUrl = poppyUcpProfileUrl(organizationDomain);
  const named = Manifest.parse(manifest).ucp;
  if (named && named !== profileUrl) throw new Error(`the manifest's ucp is ${named}, but Poppy's ucp extension puts the profile at ${profileUrl}`);
  return { extensions: { [POPPY_UCP_EXTENSION]: [{ version: POPPY_UCP_VERSION }] }, profileUrl, profile: ucpProfile(manifest, now) };
}
