/**
 * Human- and agent-readable metadata for the published JSON Schema: $id, title, description,
 * x-stability, and per-field descriptions and x-sensitivity. Core records must describe every top-level field
 * (enforced by the test suite).
 */
import { SCHEMA_VERSION } from "./core/primitives";
import type { Stability } from "./roots";

export const SCHEMA_BASE = `https://personalfinanceprotocol.org/schema/v${SCHEMA_VERSION}`;
type Sens = "public" | "personal" | "sensitive";
type RootDoc = { title: string; description: string; fields: Record<string, string>; sensitivity?: Record<string, Sens> };

const common = {
  id: "Publisher-scoped record id, \"<namespace>:<local>\".",
  schemaVersion: "Schema version this record follows.",
  institutionId: "The offering institution's record id.",
  programName: "The provider's name for the product.",
  country: "ISO 3166-1 alpha-2 country. Default US.",
  currency: "ISO 4217 currency of every money field in the record. Default USD. Money fields are integer cents and end in \"Cents\".",
  languagesSupported: "BCP 47 tags for languages the provider serves this in, e.g. en-US, es-US.",
  effectiveDate: "First day these terms apply.",
  meta: "Monitoring metadata: version, status, sources, freshness, external ids.",
  geo: "Where it is offered: include and exclude lists of countries, subdivisions, US states, counties, tracts, or designations.",
  fees: "Fee schedule. Each fee is amountCents or pct.",
  disclosures: "Required disclosures, with language.",
  rules: "Matrix rules: when a condition matches, the scenario is ineligible or capped.",
  pricing: "Where pricing comes from and a pointer to private values; no rate-sheet values.",
};

function pick(o: Record<string, string>, ...keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [k, o[k]]));
}
const productCommon = pick(common, "id", "schemaVersion", "institutionId", "programName", "country", "currency", "languagesSupported",
  "effectiveDate", "meta", "geo", "fees", "disclosures", "rules", "pricing");

export const ROOT_DOCS: Record<string, RootDoc> = {
  "financing-product": {
    title: "Financing product",
    description: "A loan, line, card, reverse mortgage, or home equity investment a provider offers: who qualifies, what secures it, its terms, and the rules that cap or exclude scenarios. The mortgage vertical (including home equity and reverse) is stable; other verticals are experimental.",
    fields: { ...productCommon,
      instrument: "loan, lease (reserved), or equity_share (home equity investments).",
      programNameLocalized: "Program name by language tag, for display.",
      expirationDate: "Last day these terms apply, if known.",
      borrower: "Who qualifies: credit policy, DTI, residency, income documentation, credit events, qualifiers, and what must be verified.",
      collateral: "What secures it, by kind: real property, vehicle, vessel, business assets, deposit, fixture, manufactured home, or none.",
      terms: "Installment, revolving, reverse, or equity-share terms. Amounts in cents. Rates are fixed, or index + margin with caps and floors.",
      extension: "Fields only one vertical needs. mortgage is stable; other verticals are experimental.",
      application: "How a shopper applies: channel, turn time, languages.",
      questionnaire: "Registered attributes the provider asks about beyond typed fields.",
      basedOn: "The guideline (id and version) these terms follow, e.g. a conventional program's standard terms. The product still states every term; comparing it with the guideline shows its overlays and anything it loosens.",
    },
  },
  "deposit-product": {
    title: "Deposit product",
    description: "A checking, savings, money market, or CD account a bank or credit union offers.",
    fields: { ...productCommon,
      accountType: "checking, savings, money_market, or cd.", audience: "consumer, business, student, teen, or senior.",
      insurance: "Deposit insurer and structure: direct, or a pass-through sweep naming its program banks.",
      rate: "APY tiers by balance (cents), promo, compounding, crediting.", cd: "CD terms; present only on CDs.",
      feeWaivers: "Conditions that waive fees.", bonuses: "Account-opening bonuses and their requirements.",
      access: "Debit card, checks, ATMs, mobile deposit, withdrawal limits.",
      opening: "Minimum deposit, screening, residency, membership, required identity checks.",
      taxTreatment: "Federal and state tax treatment of interest." },
  },
  instrument: {
    title: "Instrument",
    description: "Something a person can own: a Treasury, MBS pool, bond, brokered CD, fund, stock, or digital asset. Reference data, not a recommendation; listing is a publisher's choice.",
    fields: { ...pick(common, "id", "schemaVersion", "meta"),
      currency: "ISO 4217 denomination currency.", issuerCountry: "Issuer's ISO 3166-1 country.",
      identifiers: "FIGI, CUSIP, ISIN, ticker, exchange code.", issuerId: "The issuer's record id.", cfi: "ISO 10962 classification code.",
      taxTreatment: "Federal and state tax treatment.", listing: "A publisher's listing flag plus facts listing policies use.",
      detail: "Asset-class detail: coupon, dates, denominations in cents, fund costs, exchange, or network." },
  },
  institution: {
    title: "Institution", description: "A bank, credit union, lender, broker, insurer, agency, or other provider.",
    fields: { ...pick(common, "id", "schemaVersion", "country", "languagesSupported"),
      legalName: "Legal name.", kind: "Institution kind, e.g. bank, credit_union, mortgage_broker.",
      identifiers: "NMLS, LEI, RSSD, FDIC cert, NCUA charter, NAIC, NPN, CRD, SEC file numbers.",
      charter: "Charter type, chartering authority, primary federal regulator.", depositInsurance: "Deposit insurer, status, source.",
      exemptions: "Licensing exemptions, e.g. federally chartered depositories.", parentId: "Holding company record id.",
      domain: "The domain whose /.well-known/personal-finance.json is its manifest, and where it may host its signed provider profile.",
      manifestHost: "Where its manifest is served when not at the domain itself: the domain or a subdomain of it, such as one pointed at a managed host." },
  },
  license: {
    title: "License", description: "A state license held by an institution or a person.",
    fields: { schemaVersion: common.schemaVersion, holder: "The institution or person holding it.", state: "Issuing state.", regulator: "Issuing regulator.",
      type: "Licensed activity.", linesOfAuthority: "Insurance lines of authority.", number: "License number.",
      status: "approved, pending, inactive, suspended, revoked, or expired.",
      source: "Where it was verified (NMLS Consumer Access, NIPR, state DOI, BrokerCheck, IAPD).", verifiedAt: "When it was verified.", expiresAt: "Expiration date." },
  },
  "reference-index": {
    title: "Reference index", description: "A published rate or index (SOFR, prime, CMT, CPI-U, a publisher's own index). Products reference it by its well-known id.",
    fields: { schemaVersion: common.schemaVersion, id: "Well-known index id, bare snake_case (e.g. sofr_30d_avg).", name: "Name.", description: "Description.",
      publisherId: "Publisher's record id.", methodologyUrl: "Methodology page.", unit: "percent or index_level.", frequency: "Publication frequency.",
      calendar: "Publication calendar.", expectedPublication: "Expected publication time.", revisable: "Whether published values are revised.",
      identifiers: "Codes at FRED, BLS, NY Fed, Treasury, H.15.", sources: "Fetch sources; one primary.", license: "Redistribution terms and attribution.",
      fallback: "Replacement index if discontinued.", status: "active or discontinued.", discontinuedAt: "Discontinuation date." },
  },
  observation: {
    title: "Observation", description: "One published value of a reference index, with when it was true and when it was known.",
    fields: { schemaVersion: common.schemaVersion, indexId: "Reference index id.", observationDate: "Date the value applies to.", value: "Published value.",
      publishedAt: "When the publisher released it.", retrievedAt: "When it was fetched.", sourceRole: "primary or mirror.", vintage: "Revision number.", sourceHash: "Hash of the source payload." },
  },
  scenario: {
    title: "Scenario", description: "The anonymous facts needed to price something. Strict: identity fields are rejected.",
    fields: { ...pick(common, "id", "schemaVersion", "country", "currency"), locale: "Shopper's preferred language (BCP 47).", asOf: "Date the facts apply to.",
      family: "Product family.", vertical: "Vertical, e.g. mortgage.", purpose: "Purpose, e.g. purchase.", geo: "State, county FIPS, ZIP, census tract, and (in New England) county subdivision, the town HUD's income limits use.",
      amountCents: "Amount requested or deposited, in cents.", termMonths: "Term in months.", creditScore: "Score and how it was obtained (self-reported to tri-merge).",
      dti: "Debt-to-income ratio, percent.", incomeDocType: "Income documentation type.", incomeDocMonths: "Months of documentation.",
      residency: "Residency type.", occupancy: "Occupancy.", underwritingMethod: "automated (DU, LPA, TOTAL) or manual underwriting; guidelines often set ratios only for manual.", identityOfInterest: "Whether the purchase is between related parties or a landlord and tenant.", usdaEligibleArea: "Whether the property is in a USDA-eligible rural area, from USDA's property eligibility map.", usdaIncomeEligible: "Whether household income is within USDA's guaranteed loan limit for the county and household size, from USDA's income eligibility site.", occupiedMonths: "Months the borrower has lived in the subject property, for refinance limits.", rateType: "The rate wanted: fixed, arm, or variable. Eligibility matrices often differ by it (a 97% LTV for fixed rate, 95% for an ARM).", firstLien: "Existing first lien type and balance in cents.",
      collateral: "Anonymous collateral descriptions; no address, VIN, HIN, serial, or account id.",
      business: "Business NAICS, age, revenue and income in cents.",
      annualIncomeCents: "Qualifying annual income in cents, for income limits such as a share of area median income.",
      interestOnly: "Whether the shopper wants an interest-only period.",
      cashOutCents: "Cash to the borrower from a refinance in cents, including debts and unseasoned liens paid off, as cash-out limits count it.",
      ownFundsPct: "The borrower's own funds toward a purchase, percent of the price.", sellerConcessionPct: "Interested-party contributions to closing costs, percent of the price.",
      seasoningMonths: "Months since the last mortgage transaction on the subject property, note date to note date.", monthsOnTitle: "Months a borrower has been on the subject property's title.",
      monthsSinceListedForSale: "Months since the subject property was last listed for sale; 1200 if never.",
      dscr: "Debt service coverage ratio for an investment property: gross rent over the housing payment.", rentalType: "long_term_lease, unleased, or short_term: how an investment property's rent is used.",
      borrowerCount: "Borrowers on the loan.", grossResidualIncomeCents: "Monthly gross qualifying income less total monthly debt, in cents, for lender residual income tables.",
      creditHistory: "Credit history guidelines test, as a credit report summary: late housing payments (days late, months ago, mortgage or rent) and major credit events (bankruptcy, foreclosure, short sale, deed-in-lieu) with months since. Field-dictionary counts and waiting periods come from it.",
      householdSize: "People in the household, for income limits by household size, such as HUD's low-income limit, and VA's residual income (its family size).",
      residualIncomeCents: "Monthly residual income in cents: net income left after the housing payment, debts, and taxes. VA compares it with its residual income table.",
      coverages: "Insurance coverages wanted, by kind, each with a limit and deductible in cents. Screening checks each against the policy's coverages.",
      borrower: "What qualifies the shopper for some programs, without identifying them: first-time buyer, veteran, profession and career stage, the youngest borrower's age, financed properties, whether a borrower won't occupy the property (and is family), VA entitlement in use, and whether VA's 5% residual reduction applies.",
      student: "For student loans: degree level, enrollment, and whether the student or a parent borrows.",
      householdRef: "Household id, only when the shopper chose to price from it.",
      subjectAssetId: "With householdRef: the household asset being financed or insured. Without it, a household with several properties leaves property fields unknown." },
  },
  household: {
    title: "Household", description: "A shopper's private picture: people, income, assets, accounts, holdings, businesses. Values are Facts with as-of dates, sources, and verification.",
    fields: { ...pick(common, "id", "schemaVersion", "currency"), locale: "Preferred language.", people: "People and roles, with residency, credit scores, attributes.",
      income: "Income by person and kind, monthly cents.", assets: "Property, vehicles, vessels, manufactured homes, accounts, digital assets, business assets.",
      accounts: "Deposit, investment, loan, and policy accounts.", holdings: "Positions in instruments.", businesses: "Owned businesses with statements.",
      transactions: "Bank, card, and investment transactions (FDX-aligned). Inputs to derived facts; shared raw only under a consent's transactions scope." },
    sensitivity: { people: "sensitive", income: "sensitive", assets: "personal", accounts: "personal", holdings: "personal", businesses: "sensitive", transactions: "sensitive" },
  },
  holding: {
    title: "Holding", description: "A position in an instrument inside an account.",
    fields: { ...pick(common, "id", "schemaVersion"), accountId: "Account record id.", instrumentId: "Instrument record id.",
      quantity: "Shares, units, or par in cents.", costBasisCents: "Cost basis in cents.", marketValueCents: "Market value in cents, as a Fact.", lots: "Tax lots." },
    sensitivity: { costBasisCents: "personal", marketValueCents: "personal", lots: "personal" },
  },
  application: {
    title: "Application", description: "What a shopper shares with one provider under consent, its status history, and the provider's decision.",
    fields: { ...pick(common, "id", "schemaVersion"), householdRef: "Household id.", scenarioRef: "Scenario id.", providerId: "Provider's record id.",
      applicants: "Who is applying for a loan, with each person's role. Each applicant consents for their own data, and with several, states their intent to apply jointly.",
      consent: "Fields shared, when, SSN consent, expiry.", governmentMonitoring: "Whether HMDA demographic data was collected; export only, never a quote field.",
      export: "Export format and document.", deliveredAt: "When it was delivered.", status: "Current status.", events: "Status history.",
      outcome: "Provider decision; denials carry reasons and the adverse action notice.",
      kind: "loan or account_opening.",
      accountOpening: "For account openings: the deposit product, applicants, credit union membership basis, funding, and bonus enrollment.",
      attribution: "Which protocol source originated it, through which touches, and how the provider was placed (recommended, selected, matched...). Signed by the originating publisher.",
      conditions: "Underwriting conditions: requests (documents, explanations, verifications, fields, signatures) with status, fulfilments, and a message thread." },
    sensitivity: { consent: "sensitive", governmentMonitoring: "sensitive", export: "sensitive", outcome: "personal" },
  },
  "condo-project": {
    title: "Condo project", description: "Facts about a condominium project shared by every unit, from the HOA questionnaire, and the non-warrantable reasons derived from them.",
    fields: { ...pick(common, "id", "schemaVersion"), name: "Project name.", address: "Project address.", unitCount: "Units.", phasesComplete: "All phases complete.",
      facts: "Dated facts: reserves, occupancy, concentration, delinquency, litigation, assessments, repairs, insurance, condotel.",
      warrantable: "Whether the project meets agency standards.", nonWarrantableReasons: "Reasons, derived from facts.", reasonsMethodVersion: "Method that derived the reasons." },
  },
  quote: {
    title: "Quote", description: "A publisher's estimate or a provider's quote, with fees, payment schedule, disclosures, documents, per-subject lines, and any commitment.",
    fields: { ...pick(common, "id", "schemaVersion", "currency", "fees", "disclosures"), lang: "Language the quote is presented in.",
      kind: "estimate or provider_quote.", productId: "Product record id.", productVersion: "Product version quoted.",
      provider: "Who is quoting: institution, kind at quote, role, channel, affiliation, NMLS or NPN.",
      lenderOfRecordId: "Creditor, when a broker quotes.", carrierId: "Insurer, when an agency quotes.", servicerId: "Servicer, if known.",
      scenarioId: "Scenario id.", applicationId: "Application id; provider quotes for financing follow one.", createdAt: "Created.",
      expiresAt: "When the price stops being valid (not the lock).", status: "Quote status.",
      headline: "The comparable number with unit (pct, bps, cents) and basis (APR, APY, annual premium...).",
      paymentSchedule: "Payment periods in cents, with PITI breakdown when housing.", documents: "Loan Estimate, policy quote, illustration, offer letter.",
      commitment: "Lock, bind, or rate guarantee; never on estimates.", lines: "One line per insured or pledged subject.",
      discounts: "Discounts in cents.", bundleId: "Links quotes sold together.", detail: "Family-specific detail.",
      option: "One of several options for the same scenario: the provider's own label, plus an optional standard strategy (lowest_rate, par, no_points, lender_credit, buydown...).",
      basedOnQuoteId: "The earlier quote this one follows, e.g. the indicative quote behind a Loan Estimate.",
      varianceReasons: "Why this quote differs from the one it's based on: scenario changed, market moved, appraisal value, and so on.",
      loanEstimate: "The Loan Estimate behind a provider quote: document, issue and delivery dates, and when the person indicated intent to proceed." },
  },
  transaction: {
    title: "Transaction", description: "A bank, card, or investment transaction, aligned to FDX and the aggregators' formats. Always sensitive; lives in the household.",
    fields: { id: common.id, schemaVersion: common.schemaVersion, accountId: "Account it posted to.", amountCents: "Amount in cents, always positive.",
      direction: "debit (money out of the account) or credit (money in).", currency: "ISO 4217 currency.", status: "pending or posted.",
      date: "Posted date, or authorized date while pending.", authorizedDate: "When the transaction was authorized.",
      type: "purchase, payment, transfer, deposit, withdrawal, fee, interest, dividend, refund, trade, adjustment, other.",
      feeKind: "For fees: nsf, overdraft, monthly_service, atm, foreign_transaction, late, annual, other.", description: "Description as the source gave it.",
      merchant: "Merchant name and MCC (ISO 18245).", counterparty: "Who was on the other side: employer, government, merchant, person, own account, financial institution.",
      category: "Category under a named scheme: mcc, fdx, plaid_pfc, or publisher.", recurring: "Frequency and group for repeating transactions.",
      instrument: "For trades and dividends: instrument, quantity, price.", runningBalanceCents: "Balance after the transaction, when reported.",
      source: "Where it came from: FDX API, an aggregator, a statement, or manual entry." },
    sensitivity: { description: "sensitive", merchant: "sensitive", counterparty: "sensitive", amountCents: "sensitive" },
  },
  document: {
    title: "Document", description: "A referenced document. Bytes live elsewhere; this records kind, issuer, date, hash, storage pointer, sensitivity.",
    fields: { ...pick(common, "id", "schemaVersion"), kind: "Document kind.", issuedBy: "Issuer's record id.", subject: "Person, business, or asset it is about.",
      periodOrDate: "Statement period or document date.", receivedAt: "When received.", sha256: "SHA-256 of the bytes.", storageRef: "The holder's reference to where the bytes live; providers fetch through the holder.",
      people: "Whose personal data it holds; sharing it needs each of their consents.", contentType: "Media type, e.g. application/pdf or application/xml (MISMO).",
      version: "Version number; a new version supersedes an earlier one.", supersedes: "The document id this version replaces.",
      sensitivity: "public, personal, or sensitive.", retainUntil: "Retention date." },
    sensitivity: { storageRef: "personal", subject: "personal", people: "personal" },
  },
  metric: {
    title: "Metric", description: "A computed number (APR, DSCR, tax-equivalent yield...) with its method version and inputs. Outputs, never inputs.",
    fields: { schemaVersion: common.schemaVersion, kind: "Metric kind.", value: "Value; integer when unit is cents.", unit: "pct, cents, months, or ratio.",
      methodVersion: "Method and version, e.g. reg_z_actuarial@1.2.", inputsRef: "What it was computed from.", computedAt: "When computed." },
  },
  "change-event": {
    title: "Change event", description: "A detected change to a record and its cause.",
    fields: { schemaVersion: common.schemaVersion, entity: "Record type.", entityId: "Record id.", fieldPath: "Changed field path.", before: "Prior value.", after: "New value.",
      detectedAt: "When detected.", cause: "Why it changed: index move, provider update, policy, correction..." },
  },
  "publication-event": {
    title: "Publication event", description: "An expected publication of an index or table, and whether it arrived.",
    fields: { schemaVersion: common.schemaVersion, indexOrTableId: "Index or table id.", expectedAt: "Expected time.", receivedAt: "Received time.", status: "expected, received, late, or missing." },
  },
  message: { title: "Message", description: "A business outcome reported with HTTP 200: stable dotted code, type, severity, human content, and the field and path it concerns.",
    fields: { type: "error, warning, or info.", code: "Stable code, e.g. eligibility.ltv_above_max.", content: "Human-readable explanation, including the values used.",
      field: "Field dictionary id it concerns.", path: "Where the value came from, or which input was wrong.", severity: "blocking or advisory." } },
  "protocol-manifest": { title: "Protocol manifest", description: "Experimental. Served at /.well-known/personal-finance.json: capabilities and versions, bindings (REST, MCP, A2A), sign-in, mandate formats, request signing, policies.", fields: {} },
  mandate: { title: "Mandate claims", description: "Experimental. What a person authorized: an intent with limits, data-sharing consent, a disclosure acknowledgment, or a lock acceptance bound to a quote hash.", fields: {} },
  "signed-mandate": { title: "Signed mandate", description: "Experimental. A mandate as transmitted: a compact JWS signed with ES256.", fields: {} },
  "protocol-error": { title: "Protocol error", description: "Experimental. A protocol-level failure (missing header, bad signature, unsupported version, idempotency conflict), returned with an HTTP error status.", fields: {} },
  "quote-request": { title: "Quote request", description: "Experimental. An anonymous request for quotes: a scenario, how to route it (chosen, matched, exclusive), and when responses are due. Providers never see who the shopper is.", fields: {} },
  "quote-response": { title: "Quote response", description: "Experimental. A provider's answer from any channel (API, portal, email, pricing engine): acknowledged, quoted (indicative quotes), needs info (by field), declined (reason codes), or referred; pricing differences declared as assumptions; email-parsed drafts need confirmation.", fields: {} },
  "provider-profile": { title: "Provider profile", description: "Experimental. A provider's public settings: what it accepts, where requests go (signed webhook, fallback email or SMS), how it can respond, and its response commitments. Internal team settings are not part of it.", fields: {} },
  event: { title: "Event", description: "Experimental. A signed event delivered to providers or publishers (Standard Webhooks conventions): quote requests, responses, deadlines, contact release. Delivered at least once; deduplicate by id.", fields: {} },
  relationship: { title: "Relationship", description: "Experimental. Who may act for whom: a wholesale lender's approved brokers, a carrier's appointed agents, a franchise brand's franchisees, a company's loan officers and agents. Scoped by vertical, product, and state; backs responses made on someone's behalf.", fields: {} },
  "info-request": { title: "Request", description: "Experimental. Something a provider needs, at any stage: before a quote, or as an underwriting condition. A field, document, explanation, third-party verification, or signature, with status, what was sent, and a message thread. Explanations need the person's attestation.", fields: {} },
  attribution: { title: "Attribution", description: "Experimental. Which protocol source originated something, through which touches (agents, publishers), and how each provider was placed: recommended (with rank and methodology), shopper-selected, matched, agent-selected, exclusive, or provider-direct, and whether payment affected it. Signed by the originating publisher.", fields: {} },
  attribute: { title: "Attribute", description: "Experimental. A registered risk question: type, unit, sources, sensitivity, where it may be used, state restrictions.", fields: {} },
  "insurance-product": { title: "Insurance product", description: "Experimental. A policy or annuity an insurer offers: line, market, coverages (cents), risk questions, annuity terms.", fields: {} },
  "investment-product": { title: "Investment product", description: "Experimental. An account a provider offers for holding instruments.", fields: {} },
  action: { title: "Action", description: "Experimental. A state-changing request (order, application delivery, lock, bind, account opening, transfer, standing instruction) with authorization, idempotency key, status history.", fields: {} },
  "identity-check": { title: "Identity check", description: "Experimental. An identity, sanctions, PEP, fraud, MLA, credit-alert, or business verification result and whether others may rely on it.", fields: {} },
  rating: { title: "Rating", description: "Experimental. A publisher's score for one institution, vertical, market, and dimension under a named methodology version.", fields: {} },
  "question-set": { title: "Question set", description: "Experimental. Shared insurance risk questions for a line. A national set lists the questions most carriers ask; a state set, based on a national set, lists only the state's differences (questions it removes as prohibited or not applicable, and questions it requires), each with its source, the date checked, and whether counsel has reviewed it. Products point to a set in their questionnaire and add or omit questions.", fields: {} },
  "shopper-notifications": { title: "Shopper notifications", description: "Experimental. How a router keeps a request's borrowers informed: each person's email, texts (with their consent), or their own agent's webhook, which events, summaries, quiet hours, and text throttling. Held by the router; never sent to providers.", fields: {} },
  "contact-release": { title: "Contact release", description: "Experimental. The contact details released to a provider the shopper chose: for each person who agreed, under their own signed consent, their name, emails and phones, and how they prefer to be reached.", fields: {} },
  "forwarded-quote": { title: "Forwarded quote", description: "Experimental. A quote a borrower forwarded from a lender who reached them directly. It names a lender only when the original email's DKIM signature matches that lender's domain, and joins the comparison once the borrower confirms what was read.", fields: {} },
  "signature-request": { title: "Signature request", description: "Experimental. A provider asks borrowers to sign documents: each document bound by the hash of the exact file to be signed, who signs which fields (placed as page fractions), parallel or sequential order, copies, the E-SIGN disclosure to consent to first, expiry, and whether it was declined or voided.", fields: {} },
  "signature-evidence": { title: "Signature evidence", description: "Experimental. What any e-signature service reports for a completed signature request: each document's pre-signing and sealed hashes and how it was prepared, how each signer was authenticated, when they consented and signed, any native signatures, the seal, and the audit trail's hash-chain head.", fields: {} },
  "prequalification": { title: "Prequalification", description: "Experimental. How much a provider would lend borrowers and on what basis: prequalified or preapproved, how credit was checked, what was verified, any automated underwriting, the ceiling, programs, assumptions, conditions, and expiry. Not a commitment to lend.", fields: {} },
  "prequal-letter": { title: "Prequalification letter", description: "Experimental. A letter for one offer: the borrowers, the property or to be determined, the offer price and loan amount up to what's approved, the program, conditions, and expiry, signed by the provider (or its managed host) so anyone can check it against the provider's keys.", fields: {} },
  "purchase-transaction": { title: "Purchase transaction", description: "Experimental. A purchase or refinance and its parties: buyers (and whether each borrows), sellers, the agents on each side, the settlement agent, closing attorney, appraiser and lender, the contract's price and dates, milestones, and the prequalification and application it uses. Participants see only what the buyers grant them.", fields: {} },
  "published-record": { title: "Published record", description: "Experimental. A record as a provider publishes it to a registry: its kind, the record, the publishing institution, when, and the publisher's ES256 signature over the record's hash, with a key listed in the manifest on its own domain, or by the managed host its manifest names (then carrying the host's domain). Registries list every valid signed record, keep every revision, and can't alter one unnoticed.", fields: {} },
  "limit-table": { title: "Limit table", description: "Experimental. A published loan limit, such as FHFA's conforming or high-balance limits or HUD's FHA limits, for one period: county amounts in cents keyed by county FIPS and unit count (17031-1), or one national amount. Products refer to it by name in an amount range, and screening looks it up.", fields: {} },
  guideline: { title: "Guideline", description: "Experimental. A program's standard terms, such as an agency's conventional eligibility, as facts at paths in a financing product. Each term says which way a product can be stricter and cites the document, section, and date checked. Products name the guideline they follow in basedOn. Limits that vary by units, occupancy, purpose, rate type, or loan size are rules over the field dictionary, each cited like a term; compareRules shows a product's differences cell by cell.", fields: {} },
  "rating-methodology": { title: "Rating methodology", description: "Experimental. A publisher's rating method: dimensions, definitions, scales, inputs.", fields: {} },
};

/** Apply $id, title, description, x-stability, field descriptions, and x-sensitivity to a generated JSON Schema. */
export function annotate(name: string, stability: Stability, schema: Record<string, unknown>): Record<string, unknown> {
  const doc = ROOT_DOCS[name];
  if (!doc) throw new Error(`no ROOT_DOCS entry for ${name}`);
  const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [k, d] of Object.entries(doc.fields)) {
    if (!props[k]) throw new Error(`${name}: no field ${k}`);
    props[k].description = d;
  }
  for (const [k, s] of Object.entries(doc.sensitivity ?? {})) props[k]["x-sensitivity"] = s;
  return { $id: `${SCHEMA_BASE}/${name}.schema.json`, title: doc.title, description: doc.description, "x-stability": stability, ...schema };
}
