# Design standard

Status: proposal, 2026-12-01. Sections 2 to 4, 8, 9 and 16 describe the site as it is built. The rest is proposed and
not yet agreed. Open points are listed in section 17.

This covers personalfinanceprotocol.org: its pages, the demos and simulator, and the videos. It does not cover what the
specification says, only how the site shows it.

## 1. Principles

| Principle | What it means |
| --- | --- |
| Neutral | This is an open standard. The site looks like no company's product and borrows no lender's colors, typeface or voice. |
| True to the repository | What a page shows comes from the schemas, the fixtures or the reference code. Nothing is drawn by hand to look like protocol output. |
| For people and for agents | Every page has a markdown twin that carries the same facts. |
| Quiet | Hierarchy comes from type and space. There is one accent color, and motion only when something happens. |
| Private by construction | Nothing loads from another origin. No cookies, no analytics. |

## 2. Identity

| Part | Rule |
| --- | --- |
| Name | "Personal Finance Protocol", written in full in copy. The header shortens it at phone width; nothing else does. |
| Type | Inter for text. Inter Tight for h1, h2 and the wordmark. IBM Plex Mono for code, field names and operation names. All three are OFL-1.1 and served from the site. Weights 400, 500 and 600 only. site/BRAND.md section 5 has the pairing. |
| Color | Paper and ink with one accent, canopy green, which is leaf green on night in the dark theme. Light and dark themes are equals: every component is designed in both. site/BRAND.md section 4 has the values. |
| Mark | Two leaves on one stem, with a hole where they meet. The header shows it beside the wordmark: the name in lowercase, in Inter Tight 500. site/BRAND.md has the story, the drawing, the files and the rules for using them. |
| Pictures | The site serves no images today. When it does, diagrams are inline SVG drawn with the color tokens, so they follow the theme. No stock photographs, no photographs or lifelike pictures of people, and screenshots only of this project's own pages. The cast's marks and portraits (section 9) are the one exception to drawing with tokens. Every picture has alt text and an equivalent in the markdown twin. |
| Icons | None today. An icon earns a place only when it shows a state the reader acts on: done, needs attention, signed, opens elsewhere. It is inline SVG in `currentColor`, one stroke weight, and always has a word beside it. |

## 3. Tokens

Every color is a token on `:root` in `site/style.css`, defined for both themes. Components use the role and never a
raw value.

| Token | Role |
| --- | --- |
| `--bg`, `--surface`, `--soft` | Page, raised surface, quiet fill |
| `--ink`, `--ink-2` | Text, secondary text |
| `--line` | Hairlines and borders |
| `--accent`, `--accent-ink`, `--accent-soft` | Links, the primary button, the current step; text on the accent; a tint |
| `--code-bg`, `--code-ink`, `--code-key`, `--code-str`, `--code-num` | Code blocks, which stay dark in both themes |
| `--code-dim`, `--code-hl` | A quiet note inside a code block; the highlighted line |
| `--stable`, `--experimental`, `--review`, each with a `-bg` | Stability labels |
| `--refused`, `--refused-bg` | A refusal or an error. `--review` is not used for this: it means "under review". |
| `--radius-s` 4px, `--radius-m` 8px, `--radius-l` 10px | Corners. The pill is for labels only. |
| `--t-fast`, `--t`, `--ease` | Motion (section 11) |
| `--sans`, `--display`, `--mono` | The three families: text, headings, code |

Rules:

- One accent. A second expressive color is not added for variety.
- Color never carries meaning alone. A colored label always has its word.
- `--ink-2` is for a caption, a source line or one supporting sentence. Paragraphs use `--ink`.
- A new token needs a role no existing token fills, and values for both themes.
- The older parts of `site/style.css` still use six corner sizes of their own. They move to the three radius tokens as
  they are next touched.

## 4. Type and layout

| Role | Size | Notes |
| --- | --- | --- |
| Body | 1.0625rem, line height 1.6 | |
| Home headline | 2.25rem to 3.75rem, fluid | Weight 600, at most 18 characters a line |
| Page h1 | 2.25rem | 1.875rem at phone width |
| h2, h3, h4 | 1.5rem, 1.1875rem, 1.0625rem | Weight 600 |
| Lede | 1.1875rem to 1.25rem | |
| Small text | 0.9375rem | Tables, captions, footer |
| Label, status | 0.8125rem | The smallest size on the site |
| Code | 0.875rem mono | 0.8125rem at phone width |

- The page is 72rem wide with 2rem gutters, 1rem at phone width. An article is 48rem. The contents list is a 15rem rail
  from 1100px and a closed disclosure below that.
- Breakpoints: 760px, 900px and 1100px.
- Left-aligned. No centered sections.
- A wide table or code block scrolls inside its own frame. The page never scrolls sideways.
- Headings, buttons, labels and navigation are in sentence case.

## 5. Restraint

| Avoid | Do |
| --- | --- |
| An icon on every heading or list item | Words. An icon only for a state (section 2). |
| A card around every section; a card inside a card | Plain sections under a rule. A card only for a unit that is clicked or compared. |
| Grids of identical tiles | A list, a table or a definition list. |
| A label or pill on everything | At most two per item, each from a fixed set (section 9). |
| Gradients, glows, shadows for effect | Flat surfaces and hairlines. |
| A different color per item | Position and a name. |
| Bold scattered through a sentence, or opening every list item | Bold for a step's title or a defined term only. |
| Sparkle or magic imagery for anything an agent does | Say what the agent did. |

## 6. Writing

These rules apply to the home page, demos, simulator and video scripts. Text built from the specification keeps the
specification's own wording.

### Rules

- One idea a sentence, 20 words or fewer. A paragraph is three sentences at most, and the first carries the point.
- Steps, conditions and runs of facts are lists.
- No em or en dashes. Use a full stop, a comma or a colon.
- No parentheses in copy for shoppers. Write two sentences, or a label and a value.
- A label is one to three words that a first-time borrower understands. A term of art is taught where it first appears.
- Describe and take no side. No "best", "top", "winner" or "we recommend". The site and the simulated agent favor no
  lender and no product.
- Say what a thing does before giving its number.
- One fact once. A figure appears in one place in a section.
- Prefer the specific: an amount, a count, a named party. "Three lenders answered" says more than "several lenders
  responded quickly".

### Patterns to remove

Each of these marks text as written on autopilot. A direct rule such as "no gradients" is fine. The pattern to remove
is the contrast staged for effect.

| Pattern | Looks like | Write |
| --- | --- | --- |
| Saying what a thing is not, to set up what it is | "It's not a form. It's a conversation." | What it is. |
| Three items chosen for rhythm | "fast, simple and secure" | The items that are true, however many there are. |
| Two short sentences that mirror each other | "Lenders see the loan. They never see you." | One sentence with the facts: "Lenders see the amount, the state and the score." |
| An opener that announces the point | "Here's the thing about quotes." | The point. |
| A question answered by the next sentence | "Why does this matter? Because..." | The answer. |
| A closing line that sums up | "In short, ..." | Nothing. Stop when the content ends. |
| Praise or warm-up before an answer | "Great question!" | The answer. This applies most to the simulated agent. |
| Hedges in a stack | "may potentially help" | One hedge, where the doubt is real. |
| A grand verb for "is" | "serves as", "acts as", "stands as" | "is" |
| Inflated words | delve, leverage, seamless, empower, unlock, robust, streamline, reimagine, elevate, cutting-edge | The plain word. |

### Method

1. Brief with constraints. Say who reads it, what they should know afterwards, the length, and one number and one named
   thing that must appear. Leave out adjectives such as "engaging" or "punchy".
2. Anchor the voice on the project's own plainest prose: two or three passages of 150 to 300 words. Which passages is
   an open point. No other writer's prose is stored in the repository.
3. Write in three passes: draft; list every pattern from the table above, quoting each; rewrite against the list.
4. Delete the first sentence and the last. Keep the cut if nothing is lost.

## 7. Figures

| Figure | Write it as | Avoid |
| --- | --- | --- |
| Money in copy | Whole dollars with separators: "$400,000". Cents only where they matter, such as a fee. | "$400K", "400000" |
| Money in JSON | Integer cents, as the schema has it. When teaching, show both: `amountCents: 40000000` is $400,000. | Dollars in a `Cents` field |
| Mortgage rate, APR | Three decimals: "5.990%", "6.125%". Name the basis each time. | An APR beside an APY with no label |
| Deposit yield | Two decimals, named as APY. | |
| Date and time | ISO 8601, as the protocol writes them: `2026-11-17`, `2026-11-17T15:00:00Z`. | "11/17/26" |
| Change | A sign and a unit, with a true minus: "−0.125 points", "+$240". | Color as the only sign |
| Count | In full: "3 of 4 lenders". | "75%" of four things |
| Missing | The words: "Not available", with the reason. "None" when the true value is nothing. | A blank cell, a dash, "N/A", a zero |
| Source | One line under a table or figure: the source and the date checked. | A source only at the foot of the page |

Numbers in a table are right-aligned with tabular figures. A column has one unit, named in its header.

Any payment or APR on the site is computed by code from the inputs shown. None is typed.

## 8. Components the site has

| Component | As built |
| --- | --- |
| Header | The name, the main links, GitHub and the theme switch. Two links stay at phone width. |
| Buttons | One primary button a page, filled with the accent. Others are outlined. |
| Code | Dark in both themes. Keys, strings and numbers are colored. One line may be highlighted to carry the point of the example. |
| Tables | Ruled rows in a rounded frame. No zebra stripes. On a schema page at phone width, each field becomes a block. |
| Stability label | "Stable", "Experimental" or "Under review": a tinted pill with the word. |
| Contents list | "On this page", with the h2s word for word. |
| Link cards | The "Start here" row: a name and one line each. |

## 9. Components for the protocol

These are new. They are what the demos, simulator and videos are made of.

### Parties

A party is told apart by its place and its name. Parties do not get a color each. The shopper's side is on the left:
the person and their agent. The provider's side is on the right. The router sits between them. Each party is always
named, with its role under the name the first time it appears.

### Conversation

A transcript: the speaker's name, then what was said. No avatars and no speech bubbles. A turn by the person sits on
`--soft`; a turn by the agent sits on the page.

### Message card

One protocol message:

1. The operation in mono, such as `create_quote_request`.
2. Sender and receiver: "agent to router". A request signed by its caller says "Signed request" here, in plain text.
3. Up to two trust marks.
4. The fields that matter, with one line highlighted.
5. "Show the full message", which opens the whole body, the headers and the status.
6. A link to its section of the specification and to its schema.

A long value such as a signature is cut, and the cut says how much is hidden.

### What if

Under a message, something that could have been sent in its place, and how the reference code answered. Each is a
question the reader opens: "What if the consent named a different lender?"

1. How it ended, as a word in an outlined label: "Refused", "Handed to the person", or "Not valid" for a check anyone
   can run.
2. The reasons the reference code gave, in its own words, each with its code. The page adds none of its own.
3. "Show what was sent", which opens the request and the answer.

The reference code's reasons are quoted as given, ids and all. A what-if is played like every other step, on the side. The story does not take that path, and the ledger does not
count it. A story may attach one only when the reference code turns the attempt away for the reason the question is
about: the script names that reason, and the build stops if a different one comes back.

### Trust marks

A fixed set. Each is a word in an outlined label, links to its section of the specification, and means exactly one
thing.

| Mark | Means |
| --- | --- |
| Anonymous | The message holds nothing that says who the shopper is. |
| Signed | The message or mandate carries a signature the receiver checks. |
| Needs the person | The agent may not do this alone. The person must be present. |
| Consent | The message is allowed by a consent the person signed, and it names that consent. |
| Draft | Read from an email or a document. Hidden from the shopper until the provider confirms it. |
| Refused | The receiver rejected it, and says why. |

A mark is never added for emphasis. If none applies, the card has none.

### Who knows what

A table. One row for each party and one column for each kind of fact, or turned the other way when a story has one or
two parties. A cell says "Knows" or "Doesn't know", in words. A known fact sits on `--accent-soft`, and a cell that has
just changed is outlined until the next step. The table is computed from the messages each party received or sent. A
card says "now knows" of a party that received a fact, and "has" of one that sent it, since a sender had it already. A
party that held the person's record before the story began is left out, and the page says so. A story may name its own
columns from the fixed list of facts, when the standing ones do not fit it.

The table shows what a party was sent. When a lender confirms a deletion, the cells stay as they were and a note under
the table says so: the confirmation is the lender's own statement, which the protocol records and cannot check.

### Decision

What a screen said about one product: its name, the decision as a word ("Eligible", "Not eligible", "Needs
information"), and the reasons the screen gave, in its own words. "Show the working" opens everything the screen said
and each value it used, with where the value came from.

### Comparison grid

Provider by option, lined up by strategy. Rate and APR sit side by side, each named. A provider that priced something
different from the request shows the difference in the cell. A decline shows its reason. Rows keep the order the
reference code returns. Nothing is marked as the winner.

### Loan Estimate comparison

Two Loan Estimates, line by line, in the order of the form: rate, APR, payment, sections A to J, lender credits and
cash to close. Four columns: the line, each lender's figure, and the difference in words ("$600 lower"). Totals are in
the heavier weight. A line the lender mostly does not control says so under its name.

The verdict is the reference code's and never the page's. Its summary sits under the title as it was returned, and
"Better" or "Worse" under a difference is its own word for that line. No color marks a winner.

### Steps

Previous, next, and "Step 4 of 14" in words. Every step has its own address. Nothing plays by itself.

### View as

One recording, read three ways. The reader chooses, and the choice is in the page's address.

| View | Shows |
| --- | --- |
| Shopper | Every step, with each message in words. The JSON is one click away. This is the view a page opens in. |
| Lender | Only what reaches a company or comes from one, and the router's own steps. |
| Developer | Every step, with each message open in full: request line, headers, body and answer. |

### Stability and the simulation notice

Every demo and video shows the stability label of what it covers and the schema version it was made from. Parts of the
specification under review are not demonstrated.

Every simulated screen carries one line, in these words:

> Simulation. The companies are fictional. Rates are examples, not offers.

### The cast

One set of fictional companies and people, shared by the demos and the videos. The companies are the conformance
fixtures' institutions under names of their own, kept in `scripts/demos/cast.ts`: Pine Tree Bank, Copper Kettle Mortgage
Brokers, Paper Lantern Home Loans, Snowshoe Lending and Weathervane Loan Marketplace. Each name says what the company
is, and none was found in use by a bank or a lender when searched on 2026-12-02. The fixtures keep their placeholder
names. Companies use `.example` domains and plainly fake license numbers. People have a first name only.

A company has a mark: one flat shape of the thing its name says, in `site/marks/`, drawn in the color of the text
around it. A mark is shown beside the company's name and never alone.

A person has a portrait: a flat cartoon drawing with a face, in its own colors, with the accent's hue in the clothing
so that it sits with the marks. It is a small picture in `site/marks/`. Each is invented and is nobody's likeness. The
four differ in hair, skin and dress, and no story turns on any of that.

An agent is not a person, so it never has a portrait. It is drawn as a robot with no human features and a sprout for
an antenna, in the brand mark's leaf shape: one flat shape in the color of the text around it, like a company's mark.
It was drawn by hand, with nothing generated or traced. The router is shown by a letter.

The marks and portraits were drawn by an image model on a maintainer's own machine and traced to vectors. Whether that
model's license allows its drawings on a public site has not been checked, and must be before these are published.

## 10. States

- A disabled control says why, beside it.
- Empty, loading and failed are designed. A lookup that fails says what failed and what to try.
- A refusal is shown in the story like any other message, with the reason the receiver gave.
- The page works without scripts. A demo is its whole transcript, in order. Scripts only add stepping.

## 11. Motion

Still is the default. Two events may move:

- A message crosses the wire. Its card fades in and rises a few pixels.
- A fact becomes known. Its cell in the table takes the tint.

Rules:

- One short ease-out, from 120 to 200 milliseconds. No springs, no bounce, no counting numbers.
- A rate, a payment or legal text never animates.
- Nothing moves because the page scrolled. Nothing loops.
- With reduced motion set, there is none.

These timings are a starting point. They are to be tuned on the first build.

## 12. Accessibility

- Contrast meets WCAG 2.2 AA in both themes: 4.5 to 1 for text, 3 to 1 for large text and for the edges of controls.
- Everything works from the keyboard, with a visible focus ring.
- A touch target is at least 44px on a phone.
- A demo is read in order by a screen reader, with each speaker named.
- Every video has captions and a transcript.

Measured on 2026-12-01: every pair of text and surface tokens is above 4.5 to 1 in both themes. The lowest is
`--refused` on `--refused-bg` in the light theme, at 5.57 to 1. `bun run scripts/design-checks.ts` prints them all. The
edges of controls have not been measured.

## 13. For agents

- Every page has a markdown twin with the same facts in the same order.
- A demo's twin is its transcript, with each message as a JSON block.
- A video's twin is its script.
- New pages are added to `llms.txt` and the sitemap by the build.

## 14. Video

- Made from the site's own pages, with its tokens and fonts, in the light theme. A demo page opened with `?video=1` is a
  frame: the current step and the ledger, large, with nothing to click.
- 1920 by 1080. Text is large enough to read on a phone.
- One story a video, one to three minutes. The four made so far run from 1:06 to 1:57.
- Each frame is a still, held for the time its narration takes to say, then a cut.
- The narration is a script in `site/videos/`. It is the captions and the transcript. The build checks every beat against
  the recording: the step it names, and each figure it states.
- A settled frame holds for at least half a second before the next move.
- After the title card, the cast is introduced one party at a time: its mark or letter, its name and what it is.
- Captions always. No music under speech. A spoken narration is on trial with an open synthetic voice, and is off unless
  the build is asked for it. A video with a synthetic voice says so on its last frame.
- The last frame shows the schema version and the page's address.
- The voice is a person who agreed in writing, or a synthetic voice whose license allows the use. A person's voice is
  never copied without their written agreement.

## 15. Review

Score a new page from 1 to 5 on each line that applies. It ships at a mean of 4.0 with nothing below 3. Look at the
whole page, section by section, at 1280px and 390px, in both themes.

| | Criterion | A 5 looks like |
| --- | --- | --- |
| H | Hierarchy | The first screen answers the reader's question. One h1, one primary action. |
| O | Orientation | The reader knows where they are and what comes next. |
| P | Plain words | A first-time borrower understands every label without the body text. None of the patterns in section 6. |
| C | Consistency | Tokens and shared components only. |
| R | Readability | Short lines, short paragraphs, dense facts in tables. |
| D | Figures | Every figure written as section 7 says. |
| M | Phone | No sideways scroll at 390px. |
| S | States | Disabled, empty, loading and failed are designed. |
| T | Trust | Source and date on every fact. The simulation notice where it applies. |
| X | Restraint | None of the left column of section 5. |
| A | Agents | The twin carries the same facts. |
| F | Fidelity | Everything shown came from the schemas, the fixtures or the reference code. |
| N | Neutrality | Fictional companies. No lender or product favored. |

## 16. What the build enforces

The build stops when any of these fails. The design checks are in `scripts/design-checks.ts`.

- Every internal link and anchor resolves.
- No page loads from another origin.
- A markdown image is refused.
- No color value sits outside the token blocks of the stylesheets.
- Each pair of text and surface tokens reaches 4.5 to 1 in both themes.
- The system's dark theme and a chosen one give every token the same value.
- Hand-written pages, and the lines, titles and notes written for a demo, contain no em or en dashes and none of the
  inflated words listed in section 6.
- Every demo page carries the simulation notice and has a twin.
- Every demo story plays to its end against the reference code.
- Every what-if ends the way its question says, for the reason the question is about.
- Every beat of a video's narration names a step that is still what the script says it is, and states only figures the
  recording holds.

Proposed:

- Every video on the page has a captions track.

## 17. Open

1. Settled 2026-12-02: the project has a mark and a wordmark, described in site/BRAND.md.
2. Whether the short form in the phone-width header stays.
3. The names of the trust marks, and whether six is the right set.
4. Whether prose narrows. An article line runs to roughly 90 characters by estimate; 75 is the usual limit.
5. Whether videos are also made in the dark theme.
6. Which passages of the project's own prose anchor the voice (section 6).
7. Whether a stylesheet's class names get a prefix. The demo pages first reused `.story`, `.who` and `.mark`, which the
   home page and the header already had, and the styles collided.
