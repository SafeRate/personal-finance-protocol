# Simulator, demos and videos: brainstorm

Status: brainstorm, started 2026-12-01 on the `simulator` branch. Much of it has since been built on that branch; the
list below says what. The decisions in section 9 are still open. The design rules are in `site/DESIGN.md`. Where this
file disagrees with `README.md`, `PROTOCOL.md` or the other authoritative files, those files win.

Built so far:

- Eleven recorded stories (1 to 8, 11, 16 and 17 in section 4), in `scripts/demos/`, laid out by the site build
  at `/demos/` and played in `test/demos.test.ts`. Requests are signed, as the protocol asks by default.
- What-ifs, in place of branches: under a message, an attempt that could have been sent instead, played against the
  reference code and shown with the reasons it gave. Stories 3, 6, 7, 8, 11, 16 and 17 have thirty-one between them. A
  what-if does not change the path of the story, so the reader does not choose between recorded paths.
- Two Loan Estimates compared line by line, for story 6.
- The "view as" switch: shopper, lender or developer.
- Two tools that run in the browser: the eligibility explorer and the record validator.
- Four videos with captions and no sound, made by `scripts/build-videos.ts` from narration scripts in `site/videos/`,
  and a `/videos/` page. The video files are not in the repository: they are published to R2 by
  `scripts/deploy-videos.ts` and listed in `site/videos/published.json`.

Not built: branches the reader chooses between, the other six stories, videos for stories 5, 6, 7, 8, 11, 16 and 17, the
loan-limit and letter-check pages (the site's content security policy allows requests only to the site itself, so they
need a change to the Worker), a page for the MCP connector, community listings and the hosted sandbox.

The goal is three additions to personalfinanceprotocol.org:

1. A conversation simulator: a person talks to their agent, and the page shows what crosses the wire and what each
   company learns.
2. A demos page (`/demos/`).
3. A videos page (`/videos/`).

## 1. What we looked at

### Poppy's demos and videos pages

Read on 2026-12-01: [personalagentprotocol.org/docs/demos](https://personalagentprotocol.org/docs/demos) and
[/docs/videos](https://personalagentprotocol.org/docs/videos). Only these two listing pages were read. The demo sites
they link to were not visited.

The demos page is a gallery. It lists three community-built demos, each running on its own site. Each card has
a screenshot, a name, a short description, one or more buttons and the spec version the demo was built against. The
page says first-party demos are still in development, that listed demos are not reviewed or endorsed, and that a
visitor should check what a demo asks for before signing in. The three demos show three different patterns:

| Demo | Pattern | Worth borrowing |
| --- | --- | --- |
| Cliffside Retail | A fictional store, plus a demo personal agent that runs in the browser. Chat on one side, a live log of requests to the store on the other. A separate inspector lets a developer point their own agent at the store. | The split view. The inspector for people who bring their own agent. |
| Poppy Demo Agent | A real personal agent the visitor signs in to. It ships a public validator for a company's discovery files, and a harness that tests it against other projects. | The validator, which people use for its own sake. |
| Print with Poppy | A real shop with no cart: only an agent can order. It has a scripted demo and a sandbox that fakes payment and delivery. | A scripted run for people who only want to watch, and a sandbox for people who want to try. |

The videos page has nine tutorials, 3:03 to 5:05 long, one idea each, in learning order: what the protocol is, the minimum a
company needs, connecting, two kinds of sign-in, agent-to-agent conversations, MCP, browsing, and approvals. Each has a
thumbnail, a length, a title and one sentence. A sidebar links to each. The videos are hosted on Wistia. The page says
the specification wins if a video falls behind it.

### What this repository already has

| Asset | Where | Why it matters here |
| --- | --- | --- |
| A reference provider, router and registry that run the protocol end to end | `src/protocol/reference.ts`, `router.ts`, `registry.ts` | They take a fixed clock and a fake transport, so a story plays the same way every time. |
| Whole stories already scripted, all with fictional parties | `test/flow.test.ts`, `test/routing.test.ts`, `test/routed-lending.test.ts` and others | The demos can reuse these stories instead of inventing new ones. |
| Screening that explains itself | `screenFinancingProduct`: `decision`, `messages`, `fieldsUsed` with where each value came from | A "why" panel needs no extra writing. |
| A public API that browsers may call | `api.personalfinanceprotocol.org`: loan limits, area median income, guidelines, question sets | Live lookups for a demo page, each answer with its source and check date. |
| A public MCP connector | `find_lenders`, `discover_products`, `verify_letter`, `get_lender`, `get_record` | "Try it in your own assistant" already works. |
| An example for lenders | `examples/slack-relay/` | Already a demo. It only needs a card. |
| A site built from the repository | `scripts/build-site.ts` | Demos built the same way can't drift from the spec. |

Rules the site keeps today, which any of this has to respect or change on purpose:

- Every page is static and has a markdown twin. The build fails on a broken link or anchor.
- No page loads anything from another origin. The build checks this.
- The site serves no images yet. The markdown renderer refuses them.
- No cookies and no analytics. The footer says so.
- Site copy has no em or en dashes.

## 2. What the simulator has to prove

Each claim below maps to a part of the spec. The simulator has to show it happening.

| Claim | What the visitor sees | Spec |
| --- | --- | --- |
| Lenders don't learn who you are until you choose one. | A ledger of what each lender knows. It fills with the loan's shape and stays empty of name, email and phone until one lender is chosen. | Section 9 |
| Every lender answers in one format. | Three answers arrive by pricing engine, portal and email, and land in one comparison grid. | Section 9, section 13 |
| No silent passes. | A product is eligible, ineligible or needs information, with the reason and the value used. | Section 5 |
| Consent is signed and narrow. | A consent names one lender, one request and the fields shared. A consent signed by the wrong key, or without the person present where that is required, is refused. | Section 6 |
| Some steps belong to the person. | The agent stops and hands over for identity verification. | Section 7 |
| A lender is held to its quote. | The Loan Estimate is compared with the earlier quote. Each difference is within tolerance, explained or unexplained. | Section 9, "Honoring a response" |
| Lenders are reached the way they work. | A webhook, then retries, then a fallback email or text. A reply by email becomes a draft until the lender confirms it. | Sections 11 to 14 |
| Anyone can check a published record. | A signed record, and the check a reader runs on it. | Section 11a |

The first claim matters most to a shopper, so the ledger is the center of the screen.

## 3. The simulator

### What it is

A replay of one story. The visitor steps through it or lets it play. There are three views of the same moment:

| View | Shows |
| --- | --- |
| The conversation | What the person and their agent say to each other. |
| On the wire | The protocol message behind each turn: operation, sender, receiver, the body, and marks such as "Anonymous" and "Signed". |
| Who knows what | One column per party. Facts appear in a column when that party receives them. |

```
+--------------------------+-------------------------------------------+
| Conversation             | On the wire                               |
|                          |                                           |
| You: I'm buying a home   | create_quote_request                      |
|   in Illinois, $400,000. | agent -> router        [anonymous]        |
| Agent: I'll ask lenders  | { "scenario": { "amountCents": 40000000,  |
|   without your name.     |   "geo": { "state": "IL" }, ...           |
|                          |                                           |
+--------------------------+-------------------------------------------+
| Who knows what                                                       |
|               Amount  State  Score  Name  Email  Phone               |
| Your agent      yes    yes    yes    yes   yes    yes                |
| Example Bank    yes    yes    yes    -     -      -                  |
| Email Broker    yes    yes    yes    -     -      -                  |
+----------------------------------------------------------------------+
| |<  <  step 4 of 14  >  >|     View as: Shopper | Lender | Developer |
+----------------------------------------------------------------------+
```

Ideas for the details:

| Idea | Detail |
| --- | --- |
| View as | Shopper hides the JSON until asked. Lender shows the delivery the lender receives and what it may do next. Developer shows headers, the signature input, the idempotency key and the HTTP status. |
| Links out | Every step links to its spec section and its schema page. The site build already fails on a dead anchor, so these links stay valid. |
| An address per step | `/demos/three-quotes/#step-7`, so a step can be linked from the spec, a video description or an email. |
| Branches | At a few points the visitor chooses: which lender to pick, or "what if the score were 660". Each branch is a recorded path. |
| Without JavaScript | The page is the full transcript, in order, in plain HTML. The script adds stepping. The markdown twin is the same transcript, so an agent can read each demo. |
| Phones | The panes stack. The wire message folds under the chat turn it belongs to. |
| Controls | No autoplay. Keyboard stepping. Reduced motion respected. |
| The home page | Its five-step story beside one JSON card is already a still frame of this. Making those five steps clickable is the smallest first version. |

### Three ways to build it

| | A. Recorded at build | B. Engine in the browser | C. Hosted sandbox |
| --- | --- | --- | --- |
| What runs | A scenario script drives the reference router and provider when the site is built. The page replays the recording. | The screening engine runs in the visitor's browser. | A fictional lender runs on a server. Anyone's agent can call it. |
| Good for | Stories with many parties: routing, consent, email replies. | "Change the score and watch the decisions change." | Developers testing a real agent. |
| Honest because | Every message on screen was produced by the reference code. A spec change that breaks a story fails the build. | Decisions are computed live by the same code the tests run. | It is a real implementation. |
| Cost | Small. A recorder, a page template and a short player script. No new dependency. | Medium. A bundle step and a form. | Large. Stored state, abuse limits, sign-in, and something to keep running. |
| Checked | Not built. | The engine bundles for browsers: 187 KB, 54 KB gzipped (`bun build src/engine/evaluate.ts --target browser --minify`, 2026-12-01). It was not run in a browser. | Not explored. |
| Blocked by | Nothing. | Nothing known. | The router and reference provider import `node:crypto`, so they bundle for a server but not for a browser. |

**Recommendation: A first, then B for one page, then C.** A matches how the site is already built and carries the
flagship story. B adds one page where the visitor can change the inputs. C is the answer for developers and can wait
until there is demand.

A fourth option, a live chat with a language model on the site, is not recommended. Its answers can't be checked
against the spec, it could be read as financial advice, and it costs money per visitor. The public MCP connector
already lets a visitor use their own assistant, which is a better version of the same thing.

### How a scenario could be written

One TypeScript file per story, run by the site build and by `bun run test`:

```ts
type Party = "person" | "agent" | "router" | `provider:${string}`;

type Step =
  | { kind: "say"; from: "person" | "agent"; text: string }
  | { kind: "call"; from: Party; to: Party; operation: string; request: unknown; response: unknown; httpStatus: number }
  | { kind: "delivery"; to: Party; channel: "webhook" | "email" | "sms" | "portal" | "queue"; body: unknown }
  | { kind: "handoff"; reason: string }            // the person must act themselves
  | { kind: "choice"; prompt: string; options: { label: string; goto: string }[] };
```

- `say` lines are written by hand. Everything else is captured from the reference code as the script runs.
- The ledger is computed from the messages. For each party, it lists the fields present in the messages that party
  received. A ledger written by hand could claim more privacy than the protocol gives. The JSON Schemas carry
  `x-sensitivity` labels that could group the columns, but only 21 fields have one today, so the labels would need
  filling in first.
- Money and rates on screen come from the recorded messages. A monthly payment is computed by code, or left out.

### Rules it must keep

- Fictional companies, `.example` domains and obviously fake NMLS ids. First names only for people, and plainly
  invented.
- Every screen says it is a simulation, that the companies are fictional, and that the rates are made up for the
  example and are not offers.
- The agent's lines never recommend a lender or a product. The protocol describes products and takes no position on
  them.
- Parts of the spec marked "under review" (closing, audit) are not shown until they settle. Experimental parts carry
  the same label the schema pages use.
- Each demo shows the schema version it was recorded with.

## 4. Stories worth telling

| # | Working title | The hook | Already scripted in |
| --- | --- | --- | --- |
| 1 | Three quotes, no name | One request, three lenders, three channels, one grid. The chosen lender alone learns who you are. | `test/routing.test.ts`, `test/routed-requests.test.ts` |
| 2 | Why not this loan? | A HELOC is refused for a purchase, with the reason. A missing appraisal gets "needs information". | `test/flow.test.ts` (screening) |
| 3 | Apply once, with consent | Sharing a Social Security number needs the person present. Identity verification is handed to the person. Then the Loan Estimate and the lock. | `test/flow.test.ts` |
| 4 | A request with no name on it | The same story as 1, from the lender's desk: the signed webhook, the fallback email, declining with a reason, assigning a loan officer. | `test/routing.test.ts`, `test/slack-relay.test.ts` |
| 5 | Did they keep their word? | The Loan Estimate against the first quote, difference by difference. | `test/routing.test.ts` (variance) |
| 6 | An offer to beat | A second lender sees the Loan Estimate, under consent, and answers. | `test/competing.test.ts` |
| 7 | Two borrowers, two signatures | Each person signs for their own data. | `test/routed-lending.test.ts` |
| 8 | Is this letter real? | A seller's agent checks a prequalification letter. `verify_letter` is open to anyone, so this could be a live tool. | `test/prequal.test.ts` |
| 9 | Tell me when rates drop | A watch on an anonymous scenario, with quiet hours. | `test/watches.test.ts` |
| 10 | Your lender needs two things | Conditions, a document shared under consent, and an explanation the person attests to. | `test/flow.test.ts` |
| 11 | Take it back | Withdrawing consent, and the lender confirming what it deleted and what it must keep. | `test/shopper.test.ts`, `test/security.test.ts` |
| 12 | Publish a product anyone can check | A signed record in a registry and the reader's check. | `test/registry.test.ts` |
| 13 | A certificate of deposit | The yield for the amount, the penalty, opening the account. | Not checked |
| 14 | Car insurance questions, as asked in one state | Question sets that change by state. Experimental. | `test/insurance.test.ts` |
| 15 | Wire instructions you can check | Signed by the settlement agent's own key. Under review in the spec, so not yet. | `test/closing.test.ts` |
| 16 | No passkey needed | A consent the publisher attests to, kept on record and announced to the person. A Social Security number needs a fresh sign-in, and a lender may ask for the person's own key. | `test/attested.test.ts` |
| 17 | A signature, carried over Poppy | A lender reached over Poppy offers the claims to sign in its operation, and the signed mandate comes back with the approval. | `test/poppy.test.ts` |

Suggested first four: 1, 2, 3 and 4. They cover the shopper, the lender and the developer, and they prove the
first five claims in section 2.

### Story 1, step by step

The setting is the one `test/routing.test.ts` already uses: a $400,000 purchase in Illinois with a 742 score, and
three licensed lenders. Example Bank answers from a pricing engine. Example Mortgage Brokers answers through a portal.
Email Broker answers by email. A fourth lender claims Illinois without a license there.

| Step | Conversation | On the wire | Ledger |
| --- | --- | --- | --- |
| 1 | The person says what they need. | Nothing yet. | Only the agent knows anything. |
| 2 | The agent says it will ask lenders without a name. | `create_quote_request`, routing `matched`. | The router holds the scenario. |
| 3 | "Three lenders can quote this. One was left out." | The router matches three and excludes the fourth for its license. | Three lender columns appear. The fourth never does. |
| 4 | | A signed webhook reaches Example Bank. The visitor can change one digit and watch the check fail. | Example Bank: amount, state, score. No contact details. |
| 5 | | The broker's webhook fails four times. The router falls back to email and text. | The broker: the same three facts. |
| 6 | "First answer is in: two options." | Example Bank's `submit_quote_response`, priced by engine for exactly the scenario sent. | |
| 7 | "The broker priced this at a 760 score. You asked at 742." | The broker's response, with its assumption declared. | |
| 8 | | Email Broker replies in plain words. The reply is parsed into a draft the shopper can't see. | |
| 9 | "Third answer is in." | The broker confirms the draft (`confirm_quote_response`). | |
| 10 | The agent shows one grid: three lenders, options lined up by strategy. | `list_quote_responses`, then the comparison. | |
| 11 | The person picks one. This is a choice point. | | |
| 12 | "To introduce you I need your signature." | A data-sharing consent naming that lender, that request and contact. | |
| 13 | | `release_contact`. Only the chosen lender gets `contact.released`. | One column gains name, email and phone. The other two stay empty. |
| 14 | "The lender you chose has your name, email and phone. The other two have none of them." | | Final state. |

The rates in this story are whatever the scenario script feeds the fictional lenders. None is typed into the page.

## 5. The demos page

Two shelves: first-party and community.

First-party demos exist already or come from the simulator:

| Card | State |
| --- | --- |
| The simulator stories | To build (section 3). |
| Eligibility explorer: change the inputs, see the decisions and reasons | To build (option B). |
| Ask the registry from your own assistant: the MCP connector's address and three prompts to try | The connector is live. Needs a page. |
| Look up a loan limit: pick a county, get the limit with its source and check date | The API is live. Needs a page, and a decision about pages calling `api.` (section 8). |
| Check a prequalification letter | The operation is open. Needs a page and a sample letter. |
| Validate a record: paste JSON, choose a schema, see the problems | To build. The JSON Schemas are published; a browser validator would be a new shipped dependency. |
| Slack relay for lenders | In `examples/slack-relay/`. Needs a card. |

The community shelf is empty on day one, with a short "list yours" note. To decide: what a listing must state. Borrowing from
Poppy's page, a listing would show the schema version it was built against, and the page would say listings are not
reviewed or endorsed. A stricter rule is possible here because the project has a conformance suite: list only demos
that state a conformance result.

Implementers return to a validator or a checker each time they change their code. That makes those two cards worth
building early.

## 6. The videos page

### Candidate list

Short, one idea each, in learning order. Two to four minutes.

1. What the Personal Finance Protocol is, and why.
2. How it fits with the Personal Agent Protocol: that one signs the agent in, this one is what they say about money.
3. An anonymous quote request, and how it is routed.
4. One answer format from any channel.
5. Screening that explains itself.
6. Consent you sign: mandates.
7. From quote to Loan Estimate to lock.
8. For lenders: receiving and answering a request with what you already have.
9. For developers: the manifest, REST and MCP, and the conformance suite.
10. The registry: publishing and checking signed records.

Videos 3 to 8 are simulator stories with a voice over them.

### Make them from the simulator

If each story is a recording, a video is that recording played by a script and captured. Then:

- A video is rendered again when the spec changes, instead of filmed again.
- The narration script lives in the repository as markdown. It is the captions file and the page's transcript.
- Each video shows the schema version it was rendered from.

Poppy's page has to warn that its videos may fall behind the spec. Rendering from the same scripts the tests run is a
way to not need that warning.

### Tools and hosting

Licenses below are from memory and need checking before anything is added.

| Need | Option | License | Note |
| --- | --- | --- | --- |
| Capture the player | Playwright | Apache-2.0 | Drives the page and records it. |
| Encode | ffmpeg | LGPL or GPL, by build | Standard. |
| Animated explainers (videos 1 and 2) | Motion Canvas | MIT | Animation written as code. |
| | Remotion | Not open source: source-available, paid for companies above a size | Named only to rule it out. |
| Host | The site's own Worker, files in R2 | n/a | Keeps "nothing from another origin" and "no analytics". The data host already serves byte ranges, which seeking needs. |
| | Wistia, as Poppy uses | Closed, hosted | Breaks both site rules. |
| | YouTube | Closed, hosted | Best reach. Could be a mirror that the site links to and does not embed. |
| | PeerTube | AGPL-3.0 | Open, but a service to run. |

Leaning: self-host as the copy the site plays, with a plain `<video>` element and a captions track, and mirror to
YouTube for reach.

Open: a recorded human voice or a synthesized one. A human voice is warmer but must be recorded again after each
change. A synthesized voice is rendered along with the video.

## 7. Phases

| Phase | Delivers | Depends on |
| --- | --- | --- |
| 0 | Agree the audience, story 1 and the layout. | The decisions in section 9. |
| 1 | The recorder, one static transcript page with the player, for story 1. A `/demos/` index with the cards that already work. | Phase 0. |
| 2 | Stories 2, 3 and 4. The "view as" switch. The clickable story on the home page. | Phase 1. |
| 3 | The eligibility explorer. The record validator. | A decision on shipping a script bundle. |
| 4 | Narration scripts, captured videos, the `/videos/` page. | Phase 2, and the hosting and voice decisions. |
| 5 | A hosted sandbox with an inspector. Community listings. | Demand, and a design for stored state and abuse limits. |

## 8. What changes on the site

- `scripts/build-site.ts`: a demo page kind, a `/demos/` index, a `/videos/` index, entries in `llms.txt` and the
  sitemap, and the link checker taught about `<video>` and `<track>`.
- A player script beside `site/theme.js`, written without a framework, as that file is.
- Navigation: there are five links today, and two at phone width. One more ("Demos") fits. Videos can sit under it.
- Home page: a third button in the hero, and the clickable story.
- Images: video posters and demo screenshots need the "no images" rule lifted, or the cards stay text only.
- Calls from a page to `api.personalfinanceprotocol.org`: the API allows them, but the site has so far loaded nothing
  from another origin. Either allow that one origin, or serve the lookups under the site's own origin.
- Video files: a `/media/` route on the Worker, reading from R2. Cloudflare limits the size of a single static asset
  file (25 MiB, from memory), so videos probably can't ship inside the site's own files.

## 9. Decisions needed

| # | Decision | What hangs on it |
| --- | --- | --- |
| 1 | The first audience: lenders, agent developers or shoppers | The default view and which story leads. The home page speaks to the shopper first; adoption probably needs lenders and developers first. |
| 2 | Recorded first | Confirms option A, with B and C later. |
| 3 | Mortgage only at launch | Deposits and insurance are in the schema, but the scripted stories are mortgage. Title loans and home-equity investments are an open question for the protocol itself, so they stay out of demos. |
| 4 | How approvals are shown | Settled, and no longer waiting: approvals use this protocol's mandates as the record, and Poppy approvals carry them (the owner's decision of 2026-11-29, in `CLAUDE.md`). The stories show a person signing a mandate. A consent a host attests to, and a mandate carried in a Poppy approval, are in the specification and not yet in a story. |
| 5 | Site rules | Images, calls to `api.`, and where video files live. |
| 6 | Video hosting and voice | Section 6. |
| 7 | Community listings | Whether to open them at launch, and what a listing must state. |
| 8 | Names | A name for the simulator, the fictional lenders' final names, and the invented shopper. |

## 10. Not verified

- The demo sites Poppy's page links to were not opened. Only the two listing pages were read, on 2026-12-01.
- The engine bundle was built but not run in a browser.
- Tool licenses and the Cloudflare asset size limit are from memory.
- Signatures made at build time will differ from build to build unless the signing is made deterministic. Whether that
  matters for a reproducible site build was not looked at.
- Which test, if any, covers deposit account openings.
- Nothing here was costed.
