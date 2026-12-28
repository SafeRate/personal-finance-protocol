/** Every published record type: its JSON Schema file name, schema, and stability. */
import type { z } from "zod";
import { Attribute, ChangeEvent, Document, Metric, PublicationEvent } from "./core/primitives";
import { ReferenceIndex, Observation } from "./core/referenceIndex";
import { Institution, License } from "./core/institution";
import { FinancingProduct } from "./core/financingProduct";
import { DepositProduct } from "./core/depositProduct";
import { DownPaymentAssistance } from "./core/downPaymentAssistance";
import { Instrument, InstrumentPrice, InstrumentBenchmark } from "./core/instrument";
import { Scenario, Household, Holding, Application, CondoProject, Transaction } from "./core/shopper";
import { Quote } from "./core/quote";
import { InsuranceProduct } from "./extensions/insurance";
import { InvestmentProduct } from "./extensions/investmentProduct";
import { Action } from "./extensions/action";
import { IdentityCheck } from "./extensions/identity";
import { Rating, RatingMethodology } from "./extensions/rating";
import { Message } from "./core/messages";
import { Manifest } from "./protocol/manifestSchema";
import { ProtocolError } from "./protocol/protocolSchema";
import { MandateClaims, SignedMandate } from "./protocol/mandatesSchema";
import { QuoteRequest, QuoteResponse } from "./protocol/requests";
import { ProviderProfile } from "./protocol/providers";
import { ShopperNotifications, ContactRelease, ForwardedQuote } from "./protocol/shopperSchema";
import { SignatureRequest, SignatureEvidence } from "./protocol/signingSchema";
import { PropertyFacts } from "./protocol/propertyFactsRecord";
import { Prequalification, PrequalLetter } from "./protocol/prequalSchema";
import { PurchaseTransaction } from "./protocol/transaction";
import { CreditReport, Verification, UnderwritingFindings, Appraisal, RateLock } from "./protocol/underwriting";
import { ClosingDisclosure, ChangedCircumstance, Closing, WireInstructions } from "./protocol/closingSchema";
import { RateWatch, RateObservation, InstrumentCrossing } from "./protocol/watchesSchema";
import { PersonKeyBinding } from "./protocol/keyBindingsSchema";
import { PublicRecord } from "./protocol/publicRecord";
import { ServiceReach } from "./protocol/serviceReach";
import { PersonProfile } from "./protocol/people";
import { PoppyMandateContent } from "./protocol/poppySchema";
import { DeidentifiedApplication } from "./protocol/deidentified";
import { CompetingOfferRequest, CompetingOfferResponse } from "./protocol/competing";
import { AuditEntry, ExamPackage } from "./protocol/auditSchema";
import { HandoverPackage } from "./protocol/handoverSchema";
import { Event } from "./protocol/eventsSchema";
import { Relationship } from "./protocol/relationships";
import { PromptnessAttestation } from "./protocol/promptness";
import { InfoRequest } from "./core/infoRequests";
import { Attribution } from "./core/attribution";
import { Guideline } from "./core/guideline";
import { LimitTable } from "./core/limits";
import { PublishedRecord, HostedRecordIndex, SignedPage } from "./protocol/registryRecords";
import { QuestionSet } from "./extensions/questionSets";

/** under_review: facts and indicative dates pending legal review; may change in any version; not a compliance determination. */
export type Stability = "stable" | "experimental" | "under_review";
type RootEntry = { schema: z.ZodType; stability: Stability };
const ROOT_TABLE = {
  "financing-product": { schema: FinancingProduct, stability: "stable" },
  "deposit-product": { schema: DepositProduct, stability: "stable" },
  "down-payment-assistance": { schema: DownPaymentAssistance, stability: "experimental" },   // 0.83.0
  "instrument": { schema: Instrument, stability: "stable" },
  "instrument-price": { schema: InstrumentPrice, stability: "experimental" },   // 0.77.0
  "instrument-benchmark": { schema: InstrumentBenchmark, stability: "experimental" },   // 0.114.0
  "institution": { schema: Institution, stability: "stable" },
  "license": { schema: License, stability: "stable" },
  "reference-index": { schema: ReferenceIndex, stability: "stable" },
  "observation": { schema: Observation, stability: "stable" },
  "scenario": { schema: Scenario, stability: "stable" },
  "household": { schema: Household, stability: "stable" },
  "holding": { schema: Holding, stability: "stable" },
  "transaction": { schema: Transaction, stability: "stable" },
  "application": { schema: Application, stability: "stable" },
  "condo-project": { schema: CondoProject, stability: "stable" },
  "quote": { schema: Quote, stability: "stable" },
  "document": { schema: Document, stability: "stable" },
  "metric": { schema: Metric, stability: "experimental" },   // experimental from 0.63 (owner decision, 2026-12-02)
  "change-event": { schema: ChangeEvent, stability: "experimental" },
  "publication-event": { schema: PublicationEvent, stability: "experimental" },
  "attribute": { schema: Attribute, stability: "experimental" },
  "insurance-product": { schema: InsuranceProduct, stability: "experimental" },
  "investment-product": { schema: InvestmentProduct, stability: "experimental" },
  "action": { schema: Action, stability: "experimental" },
  "identity-check": { schema: IdentityCheck, stability: "experimental" },
  "rating": { schema: Rating, stability: "experimental" },
  "rating-methodology": { schema: RatingMethodology, stability: "experimental" },
  "message": { schema: Message, stability: "stable" },
  "protocol-manifest": { schema: Manifest, stability: "experimental" },
  "mandate": { schema: MandateClaims, stability: "stable" },
  "signed-mandate": { schema: SignedMandate, stability: "stable" },
  "protocol-error": { schema: ProtocolError, stability: "experimental" },
  "quote-request": { schema: QuoteRequest, stability: "stable" },
  "quote-response": { schema: QuoteResponse, stability: "stable" },
  "provider-profile": { schema: ProviderProfile, stability: "stable" },
  "event": { schema: Event, stability: "experimental" },
  "relationship": { schema: Relationship, stability: "experimental" },
  "info-request": { schema: InfoRequest, stability: "stable" },
  "guideline": { schema: Guideline, stability: "experimental" },
  "limit-table": { schema: LimitTable, stability: "experimental" },
  "published-record": { schema: PublishedRecord, stability: "experimental" },
  "hosted-record-index": { schema: HostedRecordIndex, stability: "experimental" },   // 0.81.0
  "signed-page": { schema: SignedPage, stability: "experimental" },   // 0.82.0
  "question-set": { schema: QuestionSet, stability: "experimental" },
  "attribution": { schema: Attribution, stability: "stable" },
  "shopper-notifications": { schema: ShopperNotifications, stability: "experimental" },
  "contact-release": { schema: ContactRelease, stability: "experimental" },
  "forwarded-quote": { schema: ForwardedQuote, stability: "experimental" },
  "signature-request": { schema: SignatureRequest, stability: "experimental" },
  "signature-evidence": { schema: SignatureEvidence, stability: "experimental" },
  "property-facts": { schema: PropertyFacts, stability: "experimental" },   // 0.78.0
  "prequalification": { schema: Prequalification, stability: "experimental" },
  "prequal-letter": { schema: PrequalLetter, stability: "experimental" },
  "purchase-transaction": { schema: PurchaseTransaction, stability: "experimental" },
  "credit-report": { schema: CreditReport, stability: "experimental" },
  "verification": { schema: Verification, stability: "experimental" },
  "underwriting-findings": { schema: UnderwritingFindings, stability: "experimental" },
  "appraisal": { schema: Appraisal, stability: "experimental" },
  "rate-lock": { schema: RateLock, stability: "experimental" },
  "person-key-binding": { schema: PersonKeyBinding, stability: "experimental" },
  "public-record": { schema: PublicRecord, stability: "experimental" },
  "service-reach": { schema: ServiceReach, stability: "experimental" },   // 0.85.0
  "person-profile": { schema: PersonProfile, stability: "experimental" },
  "poppy-mandate": { schema: PoppyMandateContent, stability: "experimental" },
  "deidentified-application": { schema: DeidentifiedApplication, stability: "stable" },
  "competing-offer-request": { schema: CompetingOfferRequest, stability: "experimental" },
  "competing-offer-response": { schema: CompetingOfferResponse, stability: "experimental" },
  "watch": { schema: RateWatch, stability: "experimental" },
  "price-observation": { schema: RateObservation, stability: "experimental" },
  "instrument-crossing": { schema: InstrumentCrossing, stability: "experimental" },   // 0.114.0
  "closing-disclosure": { schema: ClosingDisclosure, stability: "under_review" },
  "changed-circumstance": { schema: ChangedCircumstance, stability: "under_review" },
  "closing": { schema: Closing, stability: "under_review" },
  "wire-instructions": { schema: WireInstructions, stability: "under_review" },
  "audit-entry": { schema: AuditEntry, stability: "under_review" },
  "exam-package": { schema: ExamPackage, stability: "under_review" },
  "handover-package": { schema: HandoverPackage, stability: "experimental" },   // 0.112.0
  "promptness-attestation": { schema: PromptnessAttestation, stability: "experimental" },   // 0.103.0
} as const satisfies Record<string, RootEntry>;
/** Every record kind by its wire name, with its schema and how stable it is. */
export const ROOTS: Record<string, RootEntry> = ROOT_TABLE;
/** 0.102.0: a record kind's wire name ("financing-product", "quote", …), as a type. */
export type RecordKind = keyof typeof ROOT_TABLE;
/** 0.102.0: the parsed record of a kind: `RecordOf<"quote">` is a Quote. */
export type RecordOf<K extends RecordKind> = z.infer<(typeof ROOT_TABLE)[K]["schema"]>;
/** 0.102.0: what a caller may pass for a kind, before defaults are filled in. */
export type RecordInputOf<K extends RecordKind> = z.input<(typeof ROOT_TABLE)[K]["schema"]>;
