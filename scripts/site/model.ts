/**
 * What the content build (scripts/site/build.ts) hands the website (apps/site): every page as data. The app's
 * components decide how a page looks. This file says what a page holds.
 *
 * Text that came from markdown is HTML, and its field says so. Everything else is plain text or a value.
 */
// The app reads this file too, so it imports nothing: the parts of a story are written out here, in the shape
// scripts/demos/recorder.ts gives them. The content build is checked against both, so the two cannot part ways.

/** A value as JSON carries it. Everything in a page's data is one, so it can be sent from the server to a browser. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Stability = "stable" | "experimental" | "under_review";
export type Mark = "anonymous" | "signed" | "needs_person" | "consent" | "draft" | "refused";
/** The first party of a story is the person. The rest of the shopper's side speaks for them. */
export type Party = { id: string; name: string; legalName?: string; role: string; side: "shopper" | "router" | "provider"; nmlsId?: string };
/** A line of the conversation. */
export type Say = { kind: "say"; from: string; text: string };
/** How a message traveled. */
export type Channel = "api" | "webhook" | "email" | "sms" | "portal" | "router" | "device" | "poppy" | "local";
/** Quotes side by side. */
export type Grid = { kind: "grid"; title: string; amountCents: number; termMonths: number;
  rows: { providerId: string; name: string; noteRate: number; apr: number; points: number; paymentCents: number; channel: string; assumption?: string }[] };
export type Decision = { productId: string; name: string; decision: "eligible" | "ineligible" | "needs_info";
  messages: { code: string; severity?: string; content: string; path?: string }[]; used: { field: string; value?: Json; from: string }[] };
/** What a screen said about each product. `show` names fields whose value and source are set out under each product. */
export type Decisions = { kind: "decisions"; title: string; note?: string; show?: string[]; items: Decision[] };
export type CompareLine = { key: string; label: string; offered: number; answer: number; delta: number; better: "answer" | "offered" | "same"; lenderControlled: boolean };
/** Two Loan Estimates side by side, as the reference code compares them. `offeredBy` and `answeredBy` are party ids. */
export type Comparison = { kind: "comparison"; title: string; offeredBy: string; answeredBy: string; comparable: boolean; differences: string[]; summary: string; lines: CompareLine[]; note?: string };

/** What every page has: its address, what its title and link preview say, and the address of its markdown twin. */
export type Meta = { path: string; title: string; description: string; twin: string };
/**
 * One thing the site's search can find: a page, by its title and what it is, or a section of one, by its heading.
 * `kind` is the page's kind for a page ("Schema", "Story") and the page's title for a section.
 */
export type SearchItem = { title: string; href: string; kind: string; about?: string };

/** What the header and footer show. `nav` is label, address and whether it shows at phone width. */
export type Shell = { name: string; origin: string; repo: string; schemaVersion: string; capabilityVersion: string;
  /** What the project is, in one sentence: the first sentence of the home page's description. The footer says it. */
  about: string;
  /** The line every simulated page carries. */
  notice: string;
  /** How settled the protocol is, as the specification's status line says: "Draft", say. */
  status: string; nav: [string, string, boolean][];
  /** The pages that read as documents, in groups, in the order a reader would take them. */
  docs: { group: string; pages: { title: string; path: string }[] }[] };

/** A heading a page lists among its sections. `children` are the headings one level down, inside it. */
export type Heading = { id: string; text: string; children?: Heading[] };

/**
 * A page written in markdown: a document of the repository, or a page in site/pages. Its first heading is not in
 * `html`: the page sets it, so it can put the link to the markdown twin beside it.
 */
export type Doc = Meta & {
  /** The page's heading. A document's own first heading, except the specification's, which is its name on the site. */
  headingHtml: string;
  /** The specification's status and scope as one line, where its text opens with them as two paragraphs. */
  statusHtml?: string;
  html: string; headings: Heading[];
  /** Whether the page lists its sections beside the text. */
  toc: boolean };

/** The integration check: its text, with the two forms where the text has them. */
export type Check = Meta & { headingHtml: string; parts: ({ html: string } | { form: "domain" | "files" })[] };

/**
 * The home page. Each `*Html` field is a line of markdown, rendered. It is for a reader who is only curious, so it holds
 * words and links: nothing to press, and no JSON. The records are on the schema pages and in the demos.
 */
export type Home = Meta & { h1Html: string; ledeHtml: string; actions: { label: string; href: string }[]; sections: HomeSection[] };
export type HomeSection = { id: string; titleHtml: string } & (
  /** How it works: numbered steps in plain words, and a link to a story that shows them happen. */
  | { kind: "story"; stepsHtml: string[]; more?: { label: string; href: string } }
  /** Who it is for: a short list for each audience, and a link to where that audience can see its side. */
  | { kind: "who"; groups: { titleHtml: string; itemsHtml: string[]; link?: { label: string; href: string } }[] }
  /** What it is built on: a term and what it is. */
  | { kind: "built"; items: { termHtml: string; textHtml: string }[] }
  /** Where to start: a link and what it leads to. */
  | { kind: "start"; items: { href: string; label: string; textHtml: string }[] });
/** One release in the changelog. `html` is what was released, without its heading. */
export type Release = { id: string; version?: string; title: string;
  /** The day it was published, when its entry says. */
  date?: string; kind: "minor" | "patch" | "major" | "unreleased"; html: string };
export type Changelog = Meta & { introHtml: string; releases: Release[] };

/** A field of a record. `children` are the fields of the object it holds, or holds a list of. `shapes` are those fields when it can be one of several objects. */
export type Field = { name: string; type: string;
  /** Its limits in words, when it has some: "0 to 100", "not empty", "at least one, each at most 60 characters". */
  limit?: string;
  required: boolean; description: string; sensitivity?: string;
  /** The values it may take, when it takes one of a set, or a list of them. */
  values?: string[];
  /** Its value in the record's example, as JSON, when that is a short one: a string, a number, true or false, or a short list of them. */
  eg?: string;
  children?: Field[]; shapes?: Shape[] };
/** One of the objects a field or a record can be, named by what tells it apart, such as `kind: "property"`. */
export type Shape = { label: string; fields: Field[] };
/** One record type. `example` is a valid record from the conformance suite, as indented JSON. */
export type Schema = Meta & { name: string; stability: Stability; description: string;
  /** Where the JSON Schema is served: the path of its `$id`. */
  id: string; example?: string; fields: Field[];
  /** For a record that is one of several objects, such as a mandate: each of them. */
  shapes?: Shape[] };
/** The list of record types, by stability. */
/**
 * The list of record types, under the subjects a reader looks for (scripts/site/subjects.ts). Each record has its
 * stability, and `first`, the first sentence of what it is, after any sentence that only states its stability.
 */
export type Schemas = Meta & { subjects: { id: string; title: string; records: { name: string; title: string; first: string; stability: Stability }[] }[];
  /** Every schema of this minor in one file (scripts/site/bundle.ts): where it is served, its size and its size gzipped. */
  bundle: { href: string; bytes: number; compressed: number } };

/**
 * A field of an operation's request or response: its name, a word for its type, and whether it is required or a list.
 * `record` is the schema name of a whole record, which has its own page. `values` are what a field that takes one of a
 * set may be. `children` are the fields of an object that has no schema of its own, one level down.
 */
export type OpField = { name: string; type: string; required: boolean; list: boolean; record?: string; values?: string[]; children?: OpField[] };
/**
 * One operation: its REST binding, whether it changes state, what it requires in the specification's words, as HTML,
 * and the fields of its request and its response. Its name is also its MCP tool's.
 */
export type Operation = { name: string; method: string; path: string; changes: boolean; requiresHtml: string; request: OpField[]; response: OpField[] };
/**
 * One capability: its id, the short name it is headed by, what it does, whether it is under review, where the
 * specification covers it, and its operations. `index` is the address of the list of capabilities, and `before` and
 * `after` the capabilities either side of it there.
 */
export type Capability = Meta & { id: string; short: string; title: string; index: string; version: string; what: string; review: boolean; sections: Heading[]; operations: Operation[];
  before?: { title: string; path: string }; after?: { title: string; path: string } };
/** The capabilities, each with how many operations it has and how many of them change state, and every operation, with the address of its entry. */
export type Capabilities = Meta & { version: string;
  items: { short: string; title: string; path: string; what: string; review: boolean; operations: number; changes: number }[];
  operations: { name: string; method: string; path: string; changes: boolean; capability: string; href: string }[] };

/**
 * Something that could have been sent in a message's place, and how the reference code answered it: turned away,
 * handed to the person, or found not valid. `said` is the reasons it gave, each with its code when it has one.
 */
export type StoryWhatIf = { question: string; outcome: "refused" | "held" | "invalid"; said: { content: string; code?: string }[]; note?: string; operation?: string;
  rest?: string; body: string; headers?: Record<string, string>; httpStatus?: number; result?: string };
/**
 * A message of a story, ready to show. Its bodies are indented JSON, with any long value cut and the cut counted.
 * `spec` is the anchor of its section in the specification, `highlight` the key of the body the step is about, and
 * `rest` the request line as it was signed. `learned` is what the step changed in the ledger, in words.
 * `markSections` is the specification's section for each of the message's marks. `intro` is the parties this step is
 * the first to bring in.
 */
export type StoryMessage = { kind: "message"; from: string; to: string; title: string; operation?: string; channel: Channel;
  /** False when it was sent and did not arrive. */
  delivered?: boolean; marks: Mark[]; at: string; spec: string; highlight?: string; note?: string; rest?: string; body: string; headers?: Record<string, string>;
  httpStatus?: number; result?: string; whatIfs: StoryWhatIf[]; learned: string[]; markSections: string[]; intro: string[] };
export type StoryStep = (Say | StoryMessage | Grid | Decisions | Comparison) & {
  /** What each party knows once this step has happened. */
  knows: Record<string, string[]>;
  /** Whose business the step is: the sides of whoever speaks, sends or receives. */
  who: string[] };
/** A recorded story. */
export type Story = Meta & { slug: string; summary: string; schemaVersion: string; parties: Party[]; facts: string[];
  /** The days the story's clock runs over. */
  days: string[];
  /** The record types the story shows, with how stable each is. */
  records: { name: string; stability: Stability }[];
  /** The notes under the ledger. */
  ledgerNotes: string[]; castNote?: string; steps: StoryStep[];
  /** The story's steps in a few named parts, in order. `from` is the number of the step a part starts at. */
  phases: { title: string; from: number }[];
  /** The specification's headings the story links to, by id. */
  spec: Record<string, string> };

/** One field of the dictionary. Where its value comes from is one of: paths tried in order, the things it is derived from, or who provides it. */
export type DictField = { name: string; type: string; values?: string[]; mismo?: string; meaningHtml: string;
  paths?: string[];
  /** What a derived field is worked out from. `field` says whether one of them is itself a field of the dictionary. */
  from?: { name: string; field: boolean }[];
  provided?: string };
/**
 * The field dictionary: its fields under the headings their source file sorts them by, and the message codes. A
 * field's address on the page is its name, and a code's is the code.
 */
export type Fields = Meta & { headingHtml: string; introHtml: string;
  groups: { id: string; title: string; note?: string; fields: DictField[] }[];
  codesIntroHtml: string; codes: { code: string; meaning: string }[] };

/** Where a fact comes from: the document, the part of it, and where it is published. */
export type Cite = { document: string; section?: string; url?: string };
/**
 * A request the lookup API answers, as its own README gives it. `unpublished` names the publisher of a table the
 * request asks for that is not in the public distribution, so the public API has no answer to it.
 */
export type Lookup = { method: "GET" | "POST"; path: string; answerHtml: string; unpublished?: string };
/** A published table of amounts. `amounts` is how many it holds. A table that is one amount for the whole country has `national`, in dollars. */
export type RegLimit = { id: string; limit: string; keyedBy: string; publisher: string; from: string; to?: string; checked: string; note?: string;
  amounts: number; national?: string; source: Cite };
/** What a guideline's term comes to: nothing (no limit), one value, a list, or a published limit. `dollars` is a figure in cents, in dollars. */
export type TermValue = { kind: "none" } | { kind: "one"; text: string; dollars?: string } | { kind: "list"; items: string[] } | { kind: "limit"; ref: string; exclusive?: boolean };
export type RegTerm = { key: string; path: string; direction: "min" | "max" | "subset" | "exact"; value: TermValue; note?: string; source: Cite; checked: string };
/** A limit that holds for some loans only. `when` is its condition and `caps` what it caps, each as one line. */
export type RegRule = { key: string; when: string; effect: string; caps?: string; note?: string; source: Cite; checked: string };
/**
 * A guideline. `aboutHtml` is what the registry's README says of it. A guideline the README describes together with
 * another has `aboutWith`, that other's id. `checked` is the first and last day any of its terms was checked.
 * `sources` are the documents its terms cite, each with its address when every citation of it gives the same one.
 */
export type RegGuideline = { id: string; title: string; version: string; vertical: string; from: string; file?: string;
  /** Where the lookup API serves the guideline whole. */
  json?: string; aboutHtml?: string; aboutWith?: string;
  checked: [first: string, last: string]; sources: { document: string; url?: string }[]; terms: RegTerm[]; rules: RegRule[] };
/** A question of a set: the attribute it asks for. `when` is the condition it is asked under, as one line. */
export type RegQuestion = { attribute: string; required: boolean; attest: boolean; when?: string; roles?: string[] };
/** A state's difference from the national set: a question it adds or takes out, why, and where that comes from. */
export type RegChange = { what: "adds" | "removes"; question: RegQuestion; reason?: string; source: Cite; checked: string; review: string };
export type RegSet = { id: string; title: string; line: string; version: string; scope: "national" | "state"; state?: string;
  basedOn?: { id: string; version: string }; file?: string; questions: RegQuestion[]; changes: RegChange[] };
export type RegAttribute = { id: string; label: string; subject: string; type: string; unit?: string; values?: string[]; range?: { min?: number; max?: number };
  sensitivity: string; usableIn: string[]; status: string; sources: string[] };
/**
 * One kind of record: its heading and the id of it, the name of its schema, what the registry's README says of the
 * kind, as a first paragraph and the rest, and the lookup API's requests that read it. The parts under the heading
 * have its id with "-api" and "-more" after it.
 */
export type RegAbout = { id: string; title: string; schema: string; introHtml?: string; moreHtml: string[]; lookups: Lookup[] };
/**
 * The registry: what it holds, drawn from its own files, with what its README says of each kind. A record's address
 * on the page is its id, and an attribute's is its id too.
 */
export type Registry = Meta & { headingHtml: string; introHtml: string;
  /** Where the data can be had: the lookup API, the published files, and the repository, each in its README's words. */
  get: { id: string; title: string; api: { origin: string; html: string };
    /** The published files: where they are served, and the addresses of the signed index and of the keys that check it. */
    files: { origin: string; index: string; keys: string; html: string }; repo: { href: string; html: string };
    lookups: Lookup[]; lookupsNoteHtml?: string };
  limits: RegAbout & { tables: RegLimit[] };
  guidelines: RegAbout & { records: RegGuideline[] };
  sets: RegAbout & { records: RegSet[] };
  attributes: RegAbout & { file: string; records: RegAttribute[] };
  /** The rules for what goes in: their heading, as the README words it, and the list. */
  rules?: { id: string; title: string; html: string } };

/** The demos' index. */
export type Demos = Meta & {
  /** `records` are the titles of the record types a story shows. */
  stories: { slug: string; title: string; summary: string; steps: number; messages: number; whatIfs: number; parties: number; records: string[] }[];
  /** The headings the stories are listed under, by what they teach. Each story is under one. */
  groups: { title: string; about: string; stories: string[] }[];
  explorer: string; validator: string;
  /** Whether the built videos have a spoken narration, which the row for the videos says. */
  voicedVideos: boolean };
/** The eligibility explorer: four products, the limit tables and a scenario to start from, all from the conformance suite. */
export type Explorer = Meta & { products: Json[]; limits: Json[]; scenario: { [key: string]: Json }; specText: string };
/** The record validator: the record types to choose from, and whether the conformance suite has an example of each. */
export type Validator = Meta & { groups: { stability: Stability; records: { name: string; title: string; example: boolean }[] }[] };

/** The videos page. `built` says whether the video's files were made and are served from /media/. */
/**
 * The videos page. A built video's `length` is read from its file, and `voice` says whether it has a spoken
 * narration; a video not built has the script's estimate, and `estimated` says so. Its narration is in chapters, the
 * story's named parts, and each line and chapter has its start in the video, in seconds, where the video was built.
 * `records` are the record types the story shows.
 */
export type Videos = Meta & { any: boolean; voiced: boolean; videos: { slug: string; title: string; summary: string; length: string; estimated: boolean; voice: boolean;
  lines: number; chapters: { title: string; start?: number; lines: { text: string; start?: number }[] }[];
  story: { slug: string; title: string }; records: { name: string; title: string }[]; built: boolean;
  /** Where its files are, when it was built: the published ones in R2, or a render on this machine. `poster` is the still shown before it plays. */
  media?: { webm: string; mp4: string; vtt: string; poster: string } }[] };

/** Every page's address and kind, so an address can be told from one that doesn't exist. */
export type Index = { shell: Shell; pages: Meta[] };
