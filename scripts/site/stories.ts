/**
 * How the website sets out the demo stories: the headings they are listed under on the demos page, and the parts each
 * story's steps fall into. The stories themselves are in scripts/demos/, played against the reference code. This file
 * only names what is there, so the content build (scripts/site/build.ts) checks it against the stories and stops if a
 * story is missing from the headings, or a part names a step the story no longer has.
 */

/** The demos page's headings, by what the stories under each teach. The first story of the first is the one to start with. */
export const STORY_GROUPS: { title: string; about: string; stories: string[] }[] = [
  { title: "Shopping without a name", about: "A lender sees the loan, not the person, until the person chooses.",
    stories: ["three-quotes", "lenders-desk", "why-not-this-loan"] },
  { title: "Consent and signatures", about: "Nothing personal moves without a signature, and a signature can be taken back.",
    stories: ["apply-with-consent", "two-borrowers-two-signatures", "no-passkey-needed", "signed-over-poppy", "take-it-back"] },
  { title: "Checking what you were told", about: "Holding a lender to its word, and proving a letter is real.",
    stories: ["did-they-keep-their-word", "an-offer-to-beat", "is-this-letter-real"] },
];

/**
 * Each story's parts, in order: a part's name, and how the title or the words of its first step begin. A part runs to
 * the step before the next one. Naming a step by its words, not its number, means a step added to a story moves the
 * parts with it, and a step reworded stops the build here.
 */
export const STORY_PARTS: Record<string, [part: string, startsAt: string][]> = {
  "three-quotes": [
    ["Pat asks", "I'm buying a house in Illinois"],
    ["The request goes out", "The agent sends the quote request"],
    ["Lenders answer", "Pine Tree Bank's pricing engine answers"],
    ["Pat chooses", "I'll talk to Pine Tree Bank"],
  ],
  "lenders-desk": [
    ["A request arrives", "Somewhere, a shopper's agent"],
    ["The broker asks one thing", "A $400,000 purchase in Illinois"],
    ["Lenders answer", "Copper Kettle Mortgage Brokers quotes"],
    ["The shopper chooses", "The shopper chooses"],
  ],
  "why-not-this-loan": [
    ["Which loans fit?", "I'm buying a house in Cook County"],
    ["With Pat's income", "I make $90,000"],
    ["With the appraisal", "The appraisal came back"],
  ],
  "apply-with-consent": [
    ["An estimate first", "I'd like to apply to Pine Tree Bank"],
    ["Consent, then the application", "The agent starts the application"],
    ["The lender's quote", "Pine Tree Bank sends its quote"],
    ["Accept and lock", "Pat acknowledges the Loan Estimate"],
  ],
  "two-borrowers-two-signatures": [
    ["Two people, one request", "Sam and I want"],
    ["Pat signs", "Pat signs a consent to share Pat's own data"],
    ["Sam signs", "Sam signs a consent"],
    ["The preapproval", "The agent asks for the preapproval"],
  ],
  "no-passkey-needed": [
    ["No passkey", "I'd like Copper Kettle Mortgage Brokers to prequalify me"],
    ["The publisher vouches", "Weathervane Loan Marketplace signs"],
    ["The lender fetches", "Copper Kettle Mortgage Brokers is told a prequalification"],
    ["On the record", "The consent is kept on record"],
  ],
  "signed-over-poppy": [
    ["A lender that speaks Poppy", "Send my application"],
    ["The consent to sign", "Pine Tree Bank's Poppy operation"],
    ["Sent and checked", "The agent sends the approval"],
  ],
  "did-they-keep-their-word": [
    ["Pat's question", "Pine Tree Bank's Loan Estimate is here"],
    ["The two documents", "The quote Pine Tree Bank gave first"],
    ["What changed", "It is not the same"],
  ],
  "an-offer-to-beat": [
    ["Can anyone do better?", "Pine Tree Bank sent me a Loan Estimate"],
    ["The broker is asked", "The agent asks Copper Kettle Mortgage Brokers to beat"],
    ["The broker answers", "Copper Kettle Mortgage Brokers answers with its own"],
    ["Who has seen what", "The publisher's record"],
  ],
  "is-this-letter-real": [
    ["Proof for an offer", "I want to make an offer"],
    ["The preapproval", "Pat signs a consent to share data for the preapproval"],
    ["The letter", "The agent asks for a letter"],
    ["The seller's agent checks", "The seller's agent checks the letter"],
  ],
  "take-it-back": [
    ["Applying", "Your application to Pine Tree Bank is ready"],
    ["Withdrawing", "I'm going with another lender"],
    ["After the withdrawal", "Pine Tree Bank asks for two pay stubs"],
  ],
};
