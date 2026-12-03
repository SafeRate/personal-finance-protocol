/**
 * The demo stories on the website (scripts/demos/). Each is played against the reference code when the site is built,
 * and stops if a step ends differently from the lines written around it. These checks cover what the pages lead with:
 * who has learned what by the end, that nothing identifying reaches a lender early, that each what-if is turned away,
 * and that every party is fictional.
 */
import { record as threeQuotes } from "../scripts/demos/three-quotes";
import { record as whyNotThisLoan } from "../scripts/demos/why-not-this-loan";
import { record as applyWithConsent } from "../scripts/demos/apply-with-consent";
import { record as lendersDesk } from "../scripts/demos/lenders-desk";
import { record as offerToBeat } from "../scripts/demos/an-offer-to-beat";
import { record as letterCheck } from "../scripts/demos/is-this-letter-real";
import { record as takeItBack } from "../scripts/demos/take-it-back";
import { record as noPasskey } from "../scripts/demos/no-passkey-needed";
import { record as overPoppy } from "../scripts/demos/signed-over-poppy";
import { record as keptWord } from "../scripts/demos/did-they-keep-their-word";
import { record as twoBorrowers } from "../scripts/demos/two-borrowers-two-signatures";
import { canonicalHash } from "../src/protocol/mandates";
import { CAST_NAMES, markOf } from "../scripts/demos/cast";
import { monthlyPrincipalAndInterestCents } from "../src/engine/options";
import type { Recording, Step, Message, Comparison, WhatIf } from "../scripts/demos/recorder";
import { videos } from "../scripts/videos/scripts";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };
const play = (name: string, story: () => Recording): Recording | undefined => {
  try { const r = story(); report(r.steps.length > 0, `${name}: plays to the end`); return r; } catch (e) { report(false, `${name}: plays to the end`, (e as Error).message); return undefined; }
};
const messages = (r: Recording) => r.steps.filter((s): s is Extract<Step, Message> => s.kind === "message");
const knows = (r: Recording, party: string, at = r.steps.length - 1) => r.steps[at].knows[party] ?? [];
const has = (list: string[], ...facts: string[]) => facts.every((f) => list.includes(f));
const CONTACT = ["Name", "Email", "Phone"];
const whatIfs = (r: Recording, operation?: string): WhatIf[] => messages(r).filter((m) => !operation || m.operation === operation).flatMap((m) => m.whatIfs ?? []);

// ---- 1. three quotes, no name
const one = play("three quotes", threeQuotes);
if (one) {
  const BANK = "example:inst_first_bank", BROKER = "example:inst_chicago_broker", EMAIL_BROKER = "example:inst_email_broker", UNLICENSED = "example:inst_wi_lender";
  const release = one.steps.findIndex((s) => s.kind === "message" && s.operation === "release_contact");
  report(release > 0, "three quotes: the contact release is a step of the story");
  report(has(knows(one, BANK), "Loan details", ...CONTACT), "three quotes: the lender chosen ends with the loan's details and the contact details", knows(one, BANK).join(", "));
  for (const id of [BROKER, EMAIL_BROKER])
    report(has(knows(one, id), "Loan details") && !CONTACT.some((f) => knows(one, id).includes(f)), `three quotes: ${id} ends with the loan's details and no contact details`, knows(one, id).join(", "));
  report(knows(one, UNLICENSED).length === 0, "three quotes: the lender with no license in the state learns nothing");
  report([BANK, BROKER, EMAIL_BROKER].every((id) => !CONTACT.some((f) => knows(one, id, release - 1).includes(f))), "three quotes: no lender has a contact detail before the release");
  const early = messages(one).filter((m) => one.steps.indexOf(m as Step) < release && m.to !== "router" && m.to !== "agent:muse");
  report(early.length > 0 && early.every((m) => !/pat@example\.com|Shopper|\+13125550123/.test(JSON.stringify(m.body))), "three quotes: nothing sent to a lender before the release carries the name, the email or the phone number");
  const refused = messages(one).find((m) => m.operation === "get_released_contact");
  report(refused?.httpStatus === 404 && refused.marks.includes("refused"), "three quotes: a lender that wasn't chosen is refused the contact details");
  const failed = messages(one).filter((m) => m.delivered === false);
  report(failed.length === 1 && knows(one, failed[0].to, one.steps.indexOf(failed[0] as Step)).length === 0, "three quotes: a delivery that failed teaches its receiver nothing");
}

// ---- 2. why not this loan
const two = play("why not this loan", whyNotThisLoan);
if (two) {
  const PUBLISHER = "example:pub_market";
  const first = two.steps.find((s) => s.kind === "decisions");
  report(first?.kind === "decisions" && first.items.length === 4 && new Set(first.items.map((d) => d.decision)).size === 3, "why not: four products, with all three kinds of decision among them");
  report(first?.kind === "decisions" && first.items.every((d) => d.decision === "eligible" || d.messages.length > 0), "why not: every product that isn't eligible says why");
  report(has(knows(two, PUBLISHER), "Loan details", "Income") && !knows(two, PUBLISHER).some((f) => f === "Household id" || CONTACT.includes(f)), "why not: the publisher learns the loan's details and the income, and not who is asking", knows(two, PUBLISHER).join(", "));
  report(messages(two).every((m) => !m.headers?.authorization), "why not: every search is made without signing in");
}

// ---- 3. apply once, with consent
const three = play("apply with consent", applyWithConsent);
if (three) {
  const BANK = "example:inst_first_bank";
  const delivery = three.steps.findIndex((s) => s.kind === "message" && s.to === BANK);
  report(delivery > 0 && knows(three, BANK, delivery - 1).length === 0, "apply: the lender has nothing before the application is delivered");
  report(has(knows(three, BANK), "Social Security number", "Income", ...CONTACT), "apply: after delivery the lender has what the consent covers", knows(three, BANK).join(", "));
  const submits = messages(three).filter((m) => m.operation === "submit_application").map((m) => (m.result as { status?: string }).status);
  report(submits.join() === "needs_human,ok", "apply: the first submission is handed to the person, and the second is delivered", submits.join());
  const lock = messages(three).find((m) => m.operation === "request_lock")?.result as { data?: { lock?: { status?: string } } } | undefined;
  report(lock?.data?.lock?.status === "locked", "apply: the quote is locked");
  report(messages(three).filter((m) => m.channel === "device").every((m) => m.marks.includes("signed") && m.marks.includes("needs_person")), "apply: everything the person signs is marked as needing the person");
  report(whatIfs(three, "submit_application").map((w) => w.outcome).join() === "refused,refused,refused", "apply: three other consents the agent could have sent are each refused", whatIfs(three, "submit_application").map((w) => w.outcome).join());
  report(whatIfs(three, "request_lock").map((w) => w.outcome).join() === "held,refused,refused", "apply: a lock asked for without the acknowledgment waits for the person, and two with the wrong acceptance are refused", whatIfs(three, "request_lock").map((w) => w.outcome).join());
}

// ---- 4. a request with no name on it
const four = play("lender's desk", lendersDesk);
if (four) {
  const BANK = "example:inst_first_bank", BROKER = "example:inst_chicago_broker";
  const release = four.steps.findIndex((s) => s.kind === "message" && s.operation === "release_contact");
  report(has(knows(four, BROKER, release - 1), "Loan details") && !CONTACT.some((f) => knows(four, BROKER, release - 1).includes(f)), "lender's desk: the broker prices the loan without a contact detail");
  report(has(knows(four, BROKER), ...CONTACT), "lender's desk: the broker has the contact details once it is chosen");
  report(has(knows(four, BANK), "Loan details") && !CONTACT.some((f) => knows(four, BANK).includes(f)), "lender's desk: the bank that declined never has them", knows(four, BANK).join(", "));
  const responses = messages(four).filter((m) => m.operation === "submit_quote_response").map((m) => (m.body as { response: { status: string; decline?: { reasonCodes: string[] } } }).response);
  report(responses.map((r) => r.status).join() === "needs_info,quoted,declined", "lender's desk: a question, a quote and a decline", responses.map((r) => r.status).join());
  report(responses.at(-1)!.decline!.reasonCodes.length > 0, "lender's desk: the decline carries a reason");
  const answer = messages(four).find((m) => m.from === "agent:muse" && m.to === BROKER);
  report(!!answer && !/pat@example\.com|Shopper|\+13125550123/.test(JSON.stringify(answer.body)), "lender's desk: the answer to the lender's question carries the value asked for and no contact detail");
}

// ---- 5. an offer to beat
const five = play("offer to beat", offerToBeat);
if (five) {
  const BANK = "example:inst_first_bank", BROKER = "example:inst_chicago_broker", PAT = "example:pat";
  report(messages(five).every((m) => m.to !== BANK && m.from !== BANK), "offer to beat: no message goes to the lender that issued the Loan Estimate, or comes from it");
  report(has(knows(five, BROKER), "Another lender's Loan Estimate", "Social Security number", "Income", ...CONTACT), "offer to beat: the broker ends with the application and the other lender's Loan Estimate", knows(five, BROKER).join(", "));
  const firstToBroker = five.steps.findIndex((s) => s.kind === "message" && s.to === BROKER);
  report(firstToBroker > 0 && messages(five).slice(0, 1)[0].channel === "device" && five.steps.slice(0, firstToBroker).some((s) => s.kind === "message" && s.channel === "device" && s.marks.includes("consent")),
    "offer to beat: nothing reaches the broker before Pat signs the consent");
  const cmp = five.steps.find((s): s is Extract<Step, Comparison> => s.kind === "comparison");
  const line = (k: string) => cmp!.lines.find((l) => l.key === k)!;
  report(!!cmp && cmp.comparable && cmp.lines.length === 15 && line("J").delta < 0 && line("lenderCredits").better === "answer", "offer to beat: the two Loan Estimates are compared on fifteen lines, and the answer costs less to close", cmp ? `${line("J").delta}` : "");
  // each payment is the amortization formula's for its rate: the loan is the amount both Loan Estimates state
  const loan = ((messages(five).find((m) => m.operation === "request_competing_offer")!.body as { request: { offer: { figures: { loanAmountCents: number; termMonths: number } } } }).request.offer.figures);
  report(!!cmp && [["offered", line("noteRate").offered], ["answer", line("noteRate").answer]].every(([side, rate]) => line("monthlyPrincipalInterest")[side as "offered" | "answer"] === monthlyPrincipalAndInterestCents(loan.loanAmountCents, rate as number, loan.termMonths)),
    "offer to beat: each monthly payment is the one its rate computes to");
  report(!!cmp && line("D").offered === line("A").offered + line("B").offered + line("C").offered && line("J").answer === line("D").answer + line("I").answer - line("lenderCredits").answer, "offer to beat: the totals add up from their sections");
  const notices = messages(five).filter((m) => m.to === PAT && m.channel === "email").map((m) => m.body as { subject: string; body: string });
  report(notices.length === 2 && /isn't told/.test(notices[0].body), "offer to beat: Pat is told who has the Loan Estimate, and that its issuer isn't told", notices.map((n) => n.subject).join(" | "));
  report(whatIfs(five).length === 4 && whatIfs(five).every((w) => w.outcome === "refused"), "offer to beat: four requests and answers that should not go through are refused");
}

// ---- 6. is this letter real?
const six = play("letter", letterCheck);
if (six) {
  const BROKER = "example:inst_chicago_broker", SELLER = "example:listing_agent", MAX = "The most the lender would lend";
  report(knows(six, SELLER).join() === "Name,Offer price", "letter: the seller's agent ends with the name and the offer price, and nothing else", knows(six, SELLER).join(", "));
  report(six.steps.every((s) => !(s.knows[SELLER] ?? []).includes(MAX)) && knows(six, BROKER).includes(MAX), "letter: the seller's agent never has the most the lender would lend");
  const event = six.steps.findIndex((s) => s.kind === "message" && s.channel === "webhook");
  report(event > 0 && knows(six, BROKER, event).length === 0, "letter: the event that tells the broker a preapproval was asked for carries nothing about the person");
  const pq = (messages(six).find((m) => m.operation === "issue_prequalification")!.body as { prequalification: { maxPurchasePriceCents: number; maxLoanAmountCents: number } }).prequalification;
  const sent = messages(six).find((m) => m.to === SELLER)!.body as { letter: { purchasePriceCents: number; loanAmountCents: number; maxPurchasePriceCents?: number } };
  report(sent.letter.purchasePriceCents < pq.maxPurchasePriceCents && sent.letter.loanAmountCents < pq.maxLoanAmountCents && !/max/i.test(Object.keys(sent.letter).join()), "letter: the letter states the offer, which is below what was approved, and has no field for the maximum");
  const check = messages(six).find((m) => m.operation === "verify_letter")!;
  report((check.result as { data?: { valid?: boolean } }).data?.valid === true && !check.headers?.authorization && !check.headers?.signature, "letter: the check passes, and is made with no sign-in and no signature");
  report(whatIfs(six, "verify_letter").map((w) => w.outcome).join() === "invalid,invalid,invalid", "letter: a raised price, an added line and a check after expiry each fail");
  report(whatIfs(six, "issue_letter").length === 2 && whatIfs(six, "request_letter").length === 1 && [...whatIfs(six, "issue_letter"), ...whatIfs(six, "request_letter")].every((w) => w.outcome === "refused"), "letter: a letter over the approved price, one signed with another key and one with a different price are refused");
}

// ---- 7. take it back
const seven = play("take it back", takeItBack);
if (seven) {
  const BANK = "example:inst_first_bank";
  const revoke = messages(seven).find((m) => m.operation === "revoke_consent")!, answer = (revoke.result as { status: string; data: { revokedAt: string; deletionDueBy: string } });
  report(answer.status === "ok" && Date.parse(answer.data.deletionDueBy) - Date.parse(answer.data.revokedAt) === 45 * 86400000, "take it back: the withdrawal is accepted, and deletion is due 45 days later", answer.data.deletionDueBy);
  const after = messages(seven).slice(messages(seven).indexOf(revoke) + 1);
  const asked = after.find((m) => m.operation === "open_conditions");
  report(!!asked && asked.from === BANK && (asked.result as { status: string; messages: { code: string }[] }).status === "rejected" && (asked.result as { messages: { code: string }[] }).messages.some((x) => x.code === "consent.revoked") && asked.marks.includes("refused"),
    "take it back: after the withdrawal the lender's request for a document is refused, because the consent was withdrawn");
  const read = after.find((m) => m.operation === "get_application")!.result as { data: { application: { consent: { revokedAt?: string; deletion?: { confirmedAt?: string; retained: { basis: string }[] } } } } };
  const deletion = read.data.application.consent.deletion;
  report(!!read.data.application.consent.revokedAt && !!deletion?.confirmedAt && deletion.retained.length === 1 && deletion.retained[0].basis === "legal_retention", "take it back: the application shows the deletion confirmed, and what is kept with its legal basis");
  report(whatIfs(seven, "revoke_consent").length === 2 && whatIfs(seven).every((w) => w.outcome === "refused"), "take it back: the withdrawn consent is refused when presented again, and so is a second withdrawal");
  report(has(knows(seven, BANK), "Social Security number", "Income", ...CONTACT), "take it back: the table goes on showing what the lender was sent", knows(seven, BANK).join(", "));
  report((seven.ledgerNotes ?? []).some((n) => /cannot check/.test(n)), "take it back: the page says the confirmation is the lender's own statement");
}

// ---- 8. no passkey needed
const eight = play("no passkey", noPasskey);
if (eight) {
  const BROKER = "example:inst_chicago_broker", PAT = "example:pat";
  const ask = messages(eight).find((m) => m.operation === "request_prequalification")!;
  const consents = (ask.body as { consents: { format: string }[] }).consents;
  report((ask.result as { status?: string }).status === "ok" && consents.length === 1 && consents[0].format === "host-attested", "no passkey: the request goes through on one consent, attested by the host and signed by no key of the person's");
  report(knows(eight, BROKER).join() === "Name,Email,Phone,Income,Assets", "no passkey: the broker ends with what the consent covers, and not the Social Security number", knows(eight, BROKER).join(", "));
  const event = eight.steps.findIndex((s) => s.kind === "message" && s.channel === "webhook");
  report(event > 0 && knows(eight, BROKER, event).length === 0, "no passkey: the event to the broker carries nothing about the person");
  const record = messages(eight).find((m) => m.channel === "router")!.body as { consents: { attestation: { sessionId: string; verifiedBy: string; personPresent: boolean } }[] };
  report(record.consents.length === 1 && !!record.consents[0].attestation.sessionId && record.consents[0].attestation.personPresent, "no passkey: one consent is on record, with the host's evidence, and none of the refused attempts");
  const notice = messages(eight).find((m) => m.to === PAT && m.channel === "email")?.body as { subject: string; body: string } | undefined;
  report(!!notice && /consent was recorded/.test(notice.subject) && /If this wasn't you/.test(notice.body), "no passkey: the person is told a consent was recorded, and what to do if it wasn't them");
  report(whatIfs(eight).length === 4 && whatIfs(eight).every((w) => w.outcome === "refused"), "no passkey: a Social Security number with no fresh sign-in, a lender that wants the person's key, an absent person and an unlisted key are each refused");
}

// ---- 9. a signature, carried over Poppy
const nine = play("over Poppy", overPoppy);
if (nine) {
  const BANK = "example:inst_first_bank", EXT = "personalfinanceprotocol.org/mandate";
  const offered = (messages(nine).find((m) => m.from === BANK && (m.body as { terms?: unknown }).terms)!.body as { terms: Record<string, { claims: unknown }> }).terms[EXT].claims;
  const signedClaims = (messages(nine).find((m) => m.channel === "device")!.body as { claims: unknown }).claims;
  report(canonicalHash(offered) === canonicalHash(signedClaims), "over Poppy: the person signs exactly the claims the lender's operation offered");
  const approval = messages(nine).find((m) => m.from === "agent:muse" && m.to === BANK)!;
  const sent = approval.body as { approver: string } & Record<string, { mandate?: { token: string } }>;
  report(sent.approver === "user" && !!sent[EXT]?.mandate?.token && (approval.result as { ok: boolean }).ok === true, "over Poppy: the approval is the person's, carries the signed mandate under the extension's name, and checks");
  report(whatIfs(nine).length === 5 && whatIfs(nine).every((w) => w.outcome === "refused"), "over Poppy: the agent approving, another revision, wider claims, no mandate and a late approval are each refused");
  report(knows(nine, BANK).join() === "Household id", "over Poppy: by the end nothing has been shared, and the lender knows only whose consent it is", knows(nine, BANK).join(", "));
}

// ---- 10. did they keep their word?
const ten = play("kept word", keptWord);
if (ten) {
  const BANK = "example:inst_first_bank";
  const quotes = messages(ten).filter((m) => m.from === BANK).map((m) => (m.body as { quote: { id: string; basedOnQuoteId?: string; varianceReasons?: string[]; detail: { noteRate: number; apr: number }; fees: { amountCents: number; inApr?: boolean }[] } }).quote);
  report(quotes.length === 2 && quotes[1].basedOnQuoteId === quotes[0].id && (quotes[1].varianceReasons ?? []).length > 0, "kept word: the Loan Estimate names the quote it is based on, and gives a reason for differing");
  const worked = messages(ten).find((m) => m.channel === "local")!.body as { comparison: { outcome: string; deltas: { noteRate: number; feesCents: number; feesBySectionCents: Record<string, number> }; feeToleranceBreaches: string[] } };
  report(worked.comparison.outcome === "explained" && Math.abs(worked.comparison.deltas.noteRate - (quotes[1].detail.noteRate - quotes[0].detail.noteRate)) < 1e-9, "kept word: the comparison measures the rate's move and counts it as explained");
  report(worked.comparison.deltas.feesBySectionCents.A === quotes[1].fees[0].amountCents - quotes[0].fees[0].amountCents && worked.comparison.feeToleranceBreaches.includes("zero"), "kept word: the higher origination charge is found, by Loan Estimate section, and flagged");
  // each APR is above its rate, as a charge counted in the APR makes it
  report(quotes.every((q) => q.detail.apr > q.detail.noteRate && q.detail.apr - q.detail.noteRate < 0.2), "kept word: each APR sits a little above its rate", quotes.map((q) => `${q.detail.noteRate} ${q.detail.apr}`).join(", "));
  report(messages(ten).every((m) => m.to !== BANK) && Object.keys(ten.steps[0].knows).length === 0, "kept word: nothing is sent to the lender, and the page has no table of who learned what");
}

// ---- 11. two borrowers, two signatures
const eleven = play("two borrowers", twoBorrowers);
if (eleven) {
  const BROKER = "example:inst_chicago_broker", PAT = "example:pat", SAM = "example:sam";
  const signed = messages(eleven).filter((m) => m.channel === "device").map((m) => ({ from: m.from, claims: (m.body as { claims: { personId: string; type: string; pull?: string } }).claims }));
  report(signed.length === 4 && signed.every((s) => s.claims.personId === s.from) && [PAT, SAM].every((p) => signed.filter((s) => s.from === p).map((s) => s.claims.type).sort().join() === "credit_authorization,data_sharing_consent"),
    "two borrowers: each signs a consent and a credit authorization, in their own name");
  const ask = messages(eleven).find((m) => m.operation === "request_prequalification")!;
  report((ask.body as { people: string[]; consents: unknown[] }).people.length === 2 && (ask.body as { consents: unknown[] }).consents.length === 4 && (ask.result as { status?: string }).status === "ok", "two borrowers: the request names both and carries all four mandates");
  const event = eleven.steps.findIndex((s) => s.kind === "message" && s.channel === "webhook");
  report(event > 0 && knows(eleven, BROKER, event).length === 0, "two borrowers: the event to the broker carries nothing about either of them");
  const issued = (messages(eleven).find((m) => m.operation === "issue_prequalification")!.body as { prequalification: { basis: { credit: string }; people: string[] } }).prequalification;
  report(issued.basis.credit === "soft_pull" && issued.people.length === 2, "two borrowers: the preapproval rests on the pull both authorized, the soft one");
  report(whatIfs(eleven).length === 4 && whatIfs(eleven).every((w) => w.outcome === "refused"), "two borrowers: one signature missing, one borrower signing for the other, an absent borrower and a pull no one authorized are each refused");
}

// ---- every what-if: an outcome, and a reason in the reference code's words
const all = [one, two, three, four, five, six, seven, eight, nine, ten, eleven];
{
  const every = all.flatMap((r) => r ? whatIfs(r) : []);
  report(every.length >= 31 && every.every((w) => w.said.length > 0 && w.said.every((x) => x.content.length > 0) && /\?$/.test(w.question)), "what-ifs: each is a question, with at least one reason given", `${every.length}`);
}

// ---- the cast: one set of invented names, each saying what the company is
{
  const told = all.flatMap((r) => r ? r.parties.filter((p) => p.side !== "shopper" && p.legalName).map((p) => p.legalName!) : []);
  report(told.length > 0 && told.every((n) => CAST_NAMES.includes(n)), "cast: every company in a story has one of the cast's names", [...new Set(told.filter((n) => !CAST_NAMES.includes(n)))].join(", "));
  report(CAST_NAMES.every((n) => /Bank|Mortgage Brokers|Home Loans|Lending|Marketplace/.test(n)), "cast: every name says what the company is");
  report(all.every((r) => !r || !/Example (Bank|Mortgage Brokers|Publisher)|Email Broker|Wisconsin Lender/.test(JSON.stringify(r))), "cast: no story still uses a fixture's placeholder name");
  const people = ["example:pat", "example:sam", "example:lo_jane", "example:listing_agent"].map((id) => markOf(id));
  report(people.every((m) => !!m && m.startsWith("<img data-portrait") && m.includes("data:image/png;base64,")) && new Set(people).size === people.length, "cast: every person has a portrait of their own");
  const agents = [...new Set(all.flatMap((r) => r ? r.parties.filter((p) => /^agent:/.test(p.id)).map((p) => p.id) : []))].map((id) => markOf(id));
  report(agents.length > 0 && agents.every((m) => !!m && m.startsWith("<svg") && m.includes("currentColor") && !m.includes("data-portrait") && !/#[0-9a-f]{6}/i.test(m)), "cast: an agent has a mark in the color of the text around it, and never a portrait");
  const companies = [...new Set(all.flatMap((r) => r ? r.parties.filter((p) => p.legalName || p.id === "example:pub_market").map((p) => p.id) : []))];
  const marks = companies.map((id) => markOf(id));
  report(marks.every((m) => !!m && m.startsWith("<svg") && m.includes("currentColor") && !/metadata|CDATA|#[0-9a-f]{6}/i.test(m)), "cast: every company has a mark, drawn in the color of the text around it and carrying no generator's notes", companies.filter((_, i) => !marks[i]).join(", "));
}

// ---- the router is never taken for the agent: a story with a router says who talks to whom
{
  const routed = all.filter((r) => r && r.parties.some((p) => p.name === "Router"));
  report(routed.length === 2 && routed.every((r) => !!r!.castNote && /agent talks to the router/.test(r!.castNote) && /router talks to the lenders/i.test(r!.castNote)), "cast: a story with a router says the agent talks to the router and the router to the lenders");
  const agentRoles = all.flatMap((r) => r ? r.parties.filter((p) => /^agent:/.test(p.id)).map((p) => p.role) : []);
  report(agentRoles.length > 0 && agentRoles.every((x) => /AI assistant/.test(x) && /speaks for/.test(x)), "cast: every agent is described as someone's AI assistant that speaks for them", [...new Set(agentRoles.filter((x) => !/speaks for/.test(x)))].join(" | "));
  // no real product or company is named here to be checked for. Every web address in a story is on an example domain or the project's own, which a real name's address would not be
  const hosts = [...new Set(all.flatMap((r) => r ? [...JSON.stringify(r).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase()) : []))];
  report(hosts.length > 0 && hosts.every((h) => h.endsWith(".example") || h === "example.com" || h.endsWith("personalfinanceprotocol.org")), "cast: every web address in a story is on an example domain or the project's own", hosts.filter((h) => !h.endsWith(".example") && h !== "example.com" && !h.endsWith("personalfinanceprotocol.org")).join(", "));
}

// ---- every story: fictional parties only
for (const r of all) {
  if (!r) continue;
  const addresses = [...JSON.stringify(r).matchAll(/[A-Za-z0-9._+-]+@([A-Za-z0-9.-]+)/g)].map((m) => m[1].toLowerCase().replace(/\.$/, ""));
  report(addresses.every((d) => d.endsWith(".example") || d === "example.com"), `${r.slug}: every email address is on an example domain`, [...new Set(addresses)].join(", "));
  report(r.parties.filter((p) => p.nmlsId).every((p) => /^0+\d?$/.test(p.nmlsId!)), `${r.slug}: every license number is plainly fake`, r.parties.map((p) => p.nmlsId).filter(Boolean).join(", "));
  // and so is every one inside a message: a loan officer's, a letter's, a quote's
  const ids = [...JSON.stringify(r.steps).matchAll(/"nmlsId":"([^"]*)"/g)].map((m) => m[1]);
  report(ids.every((id) => /^000\d+$/.test(id)), `${r.slug}: every license number in a message starts with zeros, so none can be a real one`, [...new Set(ids)].join(", "));
  report(r.steps.every((s) => s.kind !== "message" || /^[a-z0-9-]+$/.test(s.spec)), `${r.slug}: every message names its section of the specification`);
}

// ---- the videos' narration scripts: each beat names a step that is still what the script says it is
try {
  const all = videos();
  report(all.length >= 4, "videos: every narration script reads against its recording", all.map((v) => v.slug).join(", "));
  report(all.every((v) => v.beats.length >= 5 && v.seconds >= 60 && v.seconds <= 240), "videos: each runs between one and four minutes", all.map((v) => `${v.slug} ${Math.round(v.seconds)}s`).join(", "));
  report(all.every((v) => v.beats.every((b, i) => i === 0 || b.step > v.beats[i - 1].step)), "videos: the beats of each follow the story's order");
} catch (e) { report(false, "videos: every narration script reads against its recording", (e as Error).message); }

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
