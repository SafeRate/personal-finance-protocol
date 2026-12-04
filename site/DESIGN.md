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
| Mark | Two leaves on one stem, with a hole where they meet. The header shows it beside the wordmark: the name in lowercase, in Inter Tight 500. The home page also shows it alone, large, on a canopy card beside the heading. site/BRAND.md has the story, the drawing, the files and the rules for using them. |
| Pictures | The site serves no images today. When it does, diagrams are inline SVG drawn with the color tokens, so they follow the theme. No stock photographs, no photographs or lifelike pictures of people, and screenshots only of this project's own pages. The cast's marks and portraits (section 9) are the one exception to drawing with tokens. Every picture has alt text and an equivalent in the markdown twin. |
| Icons | Three today, all on the theme choice: a screen, a sun and a moon. An icon earns a place only when it shows a state the reader acts on: done, needs attention, signed, opens elsewhere, the theme in force. It is inline SVG in `currentColor`, one stroke weight, and has a word beside it. The one exception is the theme choice in the header, which has room for the pictures only: there each word is kept for a screen reader and as the tip a pointer brings up. |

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
| `--code-line` | A code block's edge: none on paper, where the block is dark on a light page; a hairline in dark |
| `--code-dim`, `--code-hl` | A quiet note inside a code block; the highlighted line |
| `--mark-ground`, `--mark-ink` | The mark on its own ground: paper on canopy, the app icon's colors, the same in both themes |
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

- The page is 72rem wide with 2rem gutters, 1rem at phone width. An article is 48rem at most.
- A document has two rails from 1100px: every document in a 12.5rem rail on the left, and the page's own sections in an
  11.5rem rail on the right. The text between them is about 39rem. Below 1100px each rail is a closed disclosure above
  the page.
- Breakpoints: 760px, 900px and 1100px.
- Left-aligned. No centered sections.
- A wide table or code block scrolls inside its own frame. The page never scrolls sideways.
- On a phone every control is at least 44px tall, a story card's "Show the full message" and "What if" questions too.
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
| Header | The name, the schema version beside it as a link to the changelog, four links (Spec, Schemas, Demos, Registry), GitHub, the search field and the theme choice. The field dictionary, the changelog and the integration check are in the menu and the footer, as docs sites leave them. The version is set in the one font the page preloads, so the header loads no font of its own, and its link is the header's height, so it is a 44px target on a phone. Below 1100px two links stay, beside a menu that spans the page: every section in three lists, the source link and the theme. The menu is a disclosure, so it opens without scripts. Escape, a press outside it or a visit to one of its links closes it. It stays at the top of every screen as a page is read, on a phone too. It is `--head` tall. Whatever else stays in view sits that far down, under it: the lists beside a document, the bar that names its section, a schema's example, a story's stepper and ledger. A link into a page lands under it, by `scroll-padding-top` on the page. A frame of a video has no header, so there `--head` is nothing. What stays under the header is kept short on a phone, where the two share the screen: a story's stepper is one row, and with every step shown it drops the two buttons that have nothing to step to. |
| Theme choice | Three choices: System, Light, Dark, each a picture with its word. The header shows the pictures alone and keeps the words for a screen reader and as a tip. The menu and the footer show both, and every copy follows the one choice. The one in force is marked, so the control says what is set and not what a press would do. A chosen theme is applied before the page paints. |
| Buttons | One primary button a page, filled with the accent. Others are outlined. |
| Code | Dark in both themes. In the dark theme it is a step lighter than the page, with a hairline, so it reads as its own surface, on a card too; it was darker than the page. Keys, strings and numbers are colored. One line may be highlighted to carry the point of the example. In a document a long line wraps, and what wraps hangs two characters under the line it belongs to, so no block of code scrolls sideways. A copy of the text has the lines as they were written. A block can be named by its fence's info line, after its language, as in a fence that opens `ts check.ts`. A block the fence doesn't name is called by its language, "TypeScript" or "JSON"; a shell command is "Terminal" and a lone address "URL". Every block has a strip over it that says what it is, and, unless it is a response, a Copy button. The site's tests fail on a block with no language and no name. What a command answers follows it, named "Response", and the quickstart's are checked against the code that gives them when the site is built. A line breaks after a slash before it breaks anywhere else, so a long address wraps at a slash and not inside a name. An address written in a page's own text breaks the same way. |
| Tables | Ruled rows in a rounded frame. No zebra stripes. On a phone a table of two or more columns becomes blocks: the first cell is the row's name, and each other cell is a line that starts with its column's heading. A table of five or more columns is blocks at every width. A name in a cell breaks only where it reads well: after an underscore, a dot, a slash or a colon, or before a capital inside a camel-case word. It never breaks in the middle of a word, and a copy of it is the name whole. A name in the first column stays on one line, except in a table of four columns, which has no room for that in a column of text. No table is wider than its frame. |
| Stability label | "Stable", "Experimental" or "Under review": a tinted pill with the word. |
| Contents list | "On this page", with the h2s word for word. On the right of a document. |
| Documents list | Every document, in four groups, on the left of each. The one being read is marked. Under the page are the documents before and after it. Below 1100px it is a bar across the page, of the same kind as the bar for the page's sections under it, so a document opens with two matching rows. |
| Document head | The page sets a document's heading, with a link to the document as markdown beside it. The heading is the document's own first heading. The specification is the exception: its file is headed with the protocol's name, and its page is headed "Specification", so a reader who lands on it knows which document it is. Under that heading its status and scope are one line, in the style of the home page's status. The sentences that followed them in the file open the text. On a phone the link to the markdown has a line of its own under the heading, so the heading's font loading can't move the page. |
| On this page | A document's sections, on the right of a wide screen. A line runs down the list and a bar on it marks the section being read. That section's parts are listed under it. The heading and "Back to top" stay put, and the list between them scrolls when it is longer than the screen, keeping what is being read in sight. With scripts off it is the plain list of sections. Below 1100px it is a closed bar that stays at the top of the screen as the page is read and names the section the reader is in. Opened, it lies over the page and moves nothing, and following a link shuts it. On the specification, the document with the most sections (25, with their parts 47), a filter over the list narrows it to the titles that say what is typed, and a part that does shows under its section; with nothing found it says so. It needs a script, so without one it is not shown. Other documents are short enough without one. |
| Schema page | What the record is and its fields, beside an example that stays in view from 1100px. Below that the example sits between the two, shut behind a button that says how long it is, so a long example does not put the fields screens away. Its long lines wrap, and it can be copied. The description under the heading starts with what the record is: one that opens by stating its stability, beside the label that says it, starts after that sentence, and what the sentence adds besides, such as where an under-review record's facts come from, follows the description. A field is a block: name, type with its limits, and "Required", then the values it may take, its meaning, and its value in the example when that is short. A field that holds an object opens to that object's fields, two levels down, under a toggle that says what pressing it does: "Show 8 fields", then "Hide fields". A limit is in words on the type line: "number, 0 to 100", "string, not empty", "array of string, at least one", "a list (at least one), each one of". A whole number's widest range only says it fits in a JavaScript number and is left out; so are patterns, since a regular expression is not words. A record or a field that is one of several shapes lists each shape by what tells it apart. Each field has an address, `#field-` and its path, and its name is the link to it. A link to a field opens whatever holds it. Over the fields are a filter and "Open all". The label for how settled the record is leads to what that promises. |
| Field dictionary | Its fields under the eight headings their source file sorts them by, each heading with its count and all of them in "On this page", then the message codes in a table. An entry is the field's name, which is the link to it, and its type on one line. Under that are the values it may take, its meaning at the small text size, and where its value comes from in smaller print. No entry repeats a label such as "Type:". What a derived field is worked out from links to that field. A filter and chips for the types narrow the list. The page is drawn from the same definitions `FIELDS.md` is generated from, and that file stays the page's markdown twin. A field named in a decision, in a story or in the explorer, links to its entry. |
| Eligibility explorer | The loan's fields beside what the screen says about four example products, from 1100px; below that the fields come first. Above the products are the figures the screening engine worked out and used, loan-to-value, combined loan-to-value and the loan's size against the county's limits, each a link to its field, and debt-to-income marked as set by the example. The loan-to-value also sits under the loan amount as it is typed, and under the fields a line counts the decisions with a link to them, which on a phone are a screen further down. Every figure is the engine's own, not worked out again by the page. |
| Record validator | The record beside its result, from 1100px. The result names the schema it was checked against, with a link to its page. A record that fails says how many problems, and at how many places, then a table of where, the validator's own words, what was expected and what was found there. A missing field comes first. A problem repeated across a list is one row that says how many places. Where a value may be one of several shapes, only the shape that came closest is reported. Then the reference code's own check of the same record, which also reports a field the schema doesn't define and a missing `schemaVersion`; its checker is loaded the first time it is needed. Reset empties the box and the result. |
| Videos page | The four videos first, each its title, its length and one line, linking to its player. Then each video: its length and whether it has a voice, read from the built file by the content build, not the script's estimate; a video not built says its length is the script's. Its narration is behind "Read the narration", open where there is no video to play, in the story's named parts, each part and line with its start in the video, from the captions file. Where a script runs a time is a button that plays the video from there; without one it is the same text. Under each, its story and the records it shows. Which schema a video was made from is said on its last frame, not by the page. |
| Not found | "Not found" in the heading and the tab, the server answering 404. Why it may be: schema and capability addresses carry a version, with the changelog linked. Then six places a reader most likely wanted, each a name and a line, as rows under a line, and a link to report a broken link on GitHub. |
| Search | A field in the header on a wide screen, and the first thing in the menu on a narrow one. It looks through titles only: every page by its title and what it is, and the sections of the documents, the field dictionary and the registry by their headings; a word only in a page's text is the browser's find's. As the reader types, up to eight results, each its title and what it is, and a link to them all; the arrow keys move, Enter goes to the one chosen, Escape clears. "/" brings the field from anywhere, and a small "/" in it says so until it is used. The index is fetched the first time the field is used. The field is a form that loads the search page, so it works without a script: the server writes the results for the words in the address, and with no words the page lists every page and its sections. |
| Integration check | Two forms, each followed by its results. A result opens with its tally, failures first, then the time of the check as the protocol writes it, a line saying so when nothing failed, and "Download the results", the report as JSON in the checker's own order. In the list, failures come first, then warnings, then the rest in the checker's order. Each check is a word in a tinted label, its title and its detail: a failure is in the error color, `--refused`. The file check's results are under a heading for each document, its name, kind and id, with what the role needs after them; the tally links to each document that failed. Under the domain field a line names the exact address the check reads first, as the checker would read what was typed. |
| Capability page | Headed by the capability's short name, with its id, version and, when it applies, "Under review" on the line under it, and a link back to the list above it. Its operations follow the specification's sections on it. An operation is its name, which is the link to it, and "Changes state" or "Reads only"; then its method and path; then what it requires, in the words of the specification's table of operations. It opens to its request and its response side by side, each field a name and a type in words, a field that may be left out saying "optional", a whole record a link to its schema page, and an object with no schema of its own listing its fields under it. A path breaks only after a slash. Under the page are the capabilities before and after it. The specification's table and the code are checked against each other when the site is built. |
| Capabilities list | Every capability, with what it does, "Under review" where it applies, and how many operations it has and how many change state. Then every operation, two columns from 900px, each its name, its capability and its path, with a filter by name, path or capability. An operation leads to its entry on its capability's page. |
| Registry | A catalog of what the registry holds, read from its own files, under a heading for each kind with its count: limit tables, guidelines, question sets, attributes. A record is its id, which is the link to it, and a row of facts under their names, in columns that line up down the list: who publishes it, when it is in effect, the day it was checked, how much it holds. Days are written as the protocol writes them and never break across lines. A limit table opens to its note and its source. A guideline shows its title and what the README says of it, and opens to its sources, its terms and its rules, each with its document, section, link and check date. A term reads in words: "At least 500", "No maximum", "At most the published limit". A figure in cents is also given in dollars. A question set opens to its questions, each a link to its attribute, or to a state's differences with their reason, review and source. The attributes are a table. First is "Get the data": the lookup API, the published files and the repository, each in its README's words. Each kind lists the requests the lookup API answers for it, as that API's README gives them. A request a browser can make is a link, and one that asks for a table outside the public distribution says so. Nothing on the page needs a script. Over the catalog, a filter narrows every kind's records as the reader types, by id, name, publisher and source, and says how many match; a kind with none says so. It needs a script, so without one it is not shown. There is no filter by date: every fact was checked within a week of the others. |
| Schemas list | Every record under the subject a reader looks for it by, eight in all, listed in "On this page": products, providers, the shopper, quotes, consent and signatures, from prequalification to closing, rates and reference data, the protocol itself. The subjects are in `scripts/site/subjects.ts`, and the build stops when a record is under none or two. Each record is a row split by hairlines: its name and its stability label on one line, the first sentence of what it is under them at the full width. A description that opens by stating its stability is read from the sentence after, since the label says it. Under the version line, a link to every schema in one file, with its size and its size compressed. A key over the lists says what each label promises; its lines are the addresses a schema page's label links to. A filter narrows the lists as the reader types, by name, what it is or stability, and says how many match; every heading stays while it does. |
| Tools that need a script | A filter, "Open all", "Copy" on an example or a block of code, and the button that opens an example on a phone carry the class `script-only`. Where no script runs they are not shown, and what they would open is open (`noscript.css`). They are in the page from the start, so nothing moves when a script takes the page over. |
| Changelog | Every release is a line that opens: a mark that turns, its number, its title, and its date and kind at the end. On a phone the number, date and kind share a line and the title is under them. Only the newest release that is out arrives open; what it changed starts under its title. A release's text does not open by repeating the date it was published, and one with no recorded date says "No date recorded". "On this page" is the index: each minor version, newest first, with its patches listed under it as the reader reaches it. A minor version with one release leads straight to it. A link to a release opens it. "All", "Minor" and "Patch" are in the address, and a filter opens the newest release it shows. There is a feed. |
| Footer | On top, the horizontal lockup, one sentence that says what the project is and the link to the source, beside every section in three lists, so the row spans the page. The lists' headings are labels. Under a line, the small print at the label size: how settled the protocol is with the schema version, linked to the changelog; the licenses; that the site sets no cookies and runs no analytics; the page's markdown twin, llms.txt and the feed; and the theme choice again, its pictures with their words, so a reader at the end of a page, or on a phone, need not go back to the top or open the menu for it. It needs a script, so without one it is not shown. Below 900px the parts stack. |
| Link cards | On the demos page the first story spans the row and says "Start here". |
| Link list | The home page's "For builders": rows split by hairlines, each one link, its name and one sentence beside it, under it on a phone. Each row is at least 44px tall. It was five cards, which wrapped each line to four lines on a laptop. |
| Home page | For a reader who is only curious. Over the heading, how settled the protocol is, "Draft"; its version is beside the name in the header. A heading, a line and three actions. On a screen 900px or wider the mark stands beside them on a canopy card, with its clear space, so the room beside the heading is not empty. The card is decoration: it is hidden from a screen reader and absent on a phone. Then who it is for, first, so a reader finds their own side at once: each audience with a link to it. Then "How it works" as five steps in plain words, with one link to a story that shows them happen. On a screen 1100px or wider the steps run across the page, with a line from each number to the next, so the section fills its width. Below that they are a list at a reading measure. Each step opens with a whole sentence in bold, which stands as its heading when the steps run across. Then, under "For builders", the documents a developer works from, the quickstart first, as a link list. The section names its reader: a list of documents headed "Start here" told no one whether it was for them. It has nothing to press and no JSON. The records are on the schema pages and in the demos. |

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

1. The same header on every message, in this order, each label just before its value: From, To, Carried by (the
   channel, and the operation in mono, such as `create_quote_request`), Signed and When. A message that stays inside
   one party has no To. Signed says what was signed, from what was recorded: the request (an HTTP message signature),
   the delivery (a webhook's signature), the record inside (a signature it carries, linked to its section of the
   specification), both, or No. A grid of labels over values lined up card to card, but made a story a quarter longer.
2. The title, one plain sentence.
3. Up to two trust marks. "Signed" is not one: the header says it.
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
two parties. A cell that is known says "Knows", in words, on `--accent-soft`. A cell that is not known is empty to the eye and
says "Doesn't know" to a screen reader, and a line over the table says what an empty cell means: the few cells that
fill in are the story, and a table of words in every cell hid them and ran taller than the screen. A cell that has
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

A story's steps fall into a few named parts, listed over the stepper as links to each part's first step, with the part
the reader is in marked. Under the step just read is the way on, named by where it leads: "Next: The agent sends the
quote request". The parts are named by hand in `scripts/site/stories.ts`, each by how its first step begins, and the
content build stops if a part names a step the story no longer has.

A toggle on a card says what pressing it does: "Show the full message", then "Hide the full message".

On a phone the first screen is for the story: the lines on where it comes from and the records it shows are shut
behind "About this story", and the heading "The story" and the line about the view chosen are kept for a screen reader
and not shown.

### The demos page

The stories in rows, under a heading for what each group teaches, with a line saying so. A row has the story's name
and what happens in it, the records it shows, and at the right how long it is. The first row is the one to start with
and says so. The headings and which story is under each are written by hand in `scripts/site/stories.ts`. Then what to
watch, and what a reader can try for themselves, as rows of the same kind.

### View as

One recording, read three ways. The reader chooses, and the choice is in the page's address.

| View | Shows |
| --- | --- |
| Shopper | Every step, with each message in words. The JSON is one click away. This is the view a page opens in. |
| Lender | Only what reaches a company or comes from one, and the router's own steps. |
| Developer | Every step, with each message in full: request line, headers, body and answer. Stepping on a screen 1100px or wider, the message of the step being read is "On the wire" beside the conversation, in place of "Who knows what", which the other two views keep; at a step that sends nothing it is the last message before it, and says so. The panel stays in view and scrolls inside, and the cards' own copy of the message is not shown. Narrower, with every step shown, or without scripts, each message is open in full under its card. |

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

Measured on 2026-12-04: every button, toggle, filter and field on 22 pages of every kind is at least 44px tall on a phone; a checkbox counts by its label, which is what is pressed, and a time in a video's narration by its press area. Measured on 2026-12-01: every pair of text and surface tokens is above 4.5 to 1 in both themes. The lowest is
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
- One story a video, one to three minutes. The four made so far run from 1:19 to 2:28, measured from their files on
  2026-12-04 with the synthetic voice.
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
- Every document is in the documents list, and the home page holds no block of code and nothing to press
  (`test/site-content.test.ts`, over the app's content build).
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
4. Whether prose narrows everywhere. On a document with both rails the text is about 39rem, near 75 characters. A page with one rail or none still runs to 48rem, roughly 90.
5. Whether videos are also made in the dark theme.
6. Which passages of the project's own prose anchor the voice (section 6).
7. Whether a stylesheet's class names get a prefix. The demo pages first reused `.story`, `.who` and `.mark`, which the
   home page and the header already had, and the styles collided. On 2026-12-03 it happened again: a block of code given the class `wrap` took the page wrapper's padding, and was renamed `lines`.
