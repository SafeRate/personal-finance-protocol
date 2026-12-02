/**
 * FDX (Financial Data Exchange) transactions → Transaction. FDX is the CFPB-recognized standard for consumer-permissioned
 * data. Field names follow the FDX deposit and line-of-credit transaction models; verify against the FDX version you integrate.
 */
import type { z } from "zod";
import { Transaction } from "../core/shopper";
import { toMinorUnits } from "./currency";

export type FdxTransaction = {
  transactionId: string; postedTimestamp?: string; transactionTimestamp?: string; description?: string; memo?: string;
  debitCreditMemo: "DEBIT" | "CREDIT" | "MEMO"; status?: string; amount: number; transactionType?: string;
  payee?: string; category?: string; merchantCategoryCode?: string; runningBalance?: number;
};

type Tx = z.input<typeof Transaction>;

const TYPE: Record<string, z.infer<typeof Transaction>["type"]> = {
  DEPOSIT: "deposit", ATMDEPOSIT: "deposit", DIRECTDEPOSIT: "deposit", POSDEBIT: "purchase", PURCHASE: "purchase",
  POSCREDIT: "refund", REFUND: "refund", ATMWITHDRAWAL: "withdrawal", WITHDRAWAL: "withdrawal", FEE: "fee",
  INTEREST: "interest", DIVIDEND: "dividend", TRANSFER: "transfer", BILLPAYMENT: "payment", PAYMENT: "payment",
  DIRECTDEBIT: "payment", ADJUSTMENT: "adjustment",
};

/**
 * FDX carries no fee subtype, so a fee's kind is read from its description; one that names none is "other". Overdraft
 * and NSF fees matter most: they're what nsfCount12mo counts.
 */
const FEE_KINDS: [RegExp, z.infer<typeof Transaction>["feeKind"]][] = [
  [/overdraft|\bOD\b/i, "overdraft"], [/\bNSF\b|insufficient|returned item/i, "nsf"], [/\bATM\b/i, "atm"], [/foreign/i, "foreign_transaction"],
  [/\blate\b/i, "late"], [/annual fee/i, "annual"], [/monthly|maintenance|service charge/i, "monthly_service"],
];
const feeKindOf = (text: string) => FEE_KINDS.find(([re]) => re.test(text))?.[1] ?? "other";

/**
 * FDX names no counterparty kind either, so it's read from the payee, description, memo and category text: a payment
 * to a name that reads as a lender (a mortgage, loan, card or servicer) is to a financial institution, which is what
 * recurring-debt payments count; a deposit from a name that reads as a government payer (Social Security, the US
 * Treasury, VA benefits, unemployment) is from the government; any other purchase or refund is with the payee as a
 * merchant. A name that reads as none of these gets no counterparty: unknown, not a guess.
 */
const LENDER = /mortgage|\bmtg\b|\bloans?\b|\blending\b|servic(ing|er)\b|credit ?card|card (payment|pymt|pmt)|\bheloc\b|auto ?(finance|fin|pmt)|student ?ln/i;
const GOVERNMENT = /\bSSA\b|soc(ial)? ?sec|\bSSI\b|us treasury|treas(ury)? ?310|\bVA\b.*\bbenefit|unemployment|\bIRS\b/i;
function counterpartyOf(f: FdxTransaction, type: Tx["type"], direction: "debit" | "credit"): Tx["counterparty"] {
  const text = `${f.payee ?? ""} ${f.description ?? ""} ${f.memo ?? ""} ${f.category ?? ""}`, name = f.payee ? { name: f.payee } : {};
  if (direction === "debit" && type === "payment" && LENDER.test(text)) return { kind: "financial_institution", ...name };
  if (direction === "credit" && type === "deposit" && GOVERNMENT.test(text)) return { kind: "government", ...name };
  if ((type === "purchase" || type === "refund") && f.payee) return { kind: "merchant", name: f.payee };
  return undefined;
}

/**
 * Returns null for entries that can't make a valid transaction: memo entries (they don't move money), a zero or
 * missing amount, and an entry with neither a posted nor a transaction timestamp. FDX gives the currency on the
 * account, not the transaction, so the caller passes it (USD if not), and amounts are converted to its minor units.
 * The FDX transactionType is kept as the category, since it's FDX's enumerated code and direct-deposit detection
 * reads DIRECTDEPOSIT there; FDX's free-text category is used when there's no transactionType, as a publisher category.
 */
export function fromFdxTransaction(f: FdxTransaction, accountId: string, idNamespace = "fdx", currency = "USD"): Tx | null {
  if (f.debitCreditMemo === "MEMO") return null;
  const amountCents = Number.isFinite(f.amount) ? toMinorUnits(Math.abs(f.amount), currency) : 0;
  const date = (f.postedTimestamp ?? f.transactionTimestamp ?? "").slice(0, 10);
  if (amountCents <= 0 || !date) return null;
  const direction = f.debitCreditMemo === "DEBIT" ? "debit" : "credit";
  let type = TYPE[f.transactionType ?? ""] ?? (direction === "debit" ? "purchase" : "other");
  if ((type === "purchase" && direction === "credit") || (type === "refund" && direction === "debit")) type = "other";
  // Interest debited is a finance charge on a card or line, not interest earned.
  else if (type === "interest" && direction === "debit") type = "other";
  // A type that only moves money one way, going the other: a reversal (a returned deposit, a refunded fee).
  else if ((["deposit", "dividend"].includes(type) && direction === "debit") || (["fee", "withdrawal"].includes(type) && direction === "credit")) type = "adjustment";
  const counterparty = counterpartyOf(f, type, direction);
  return {
    id: `${idNamespace}:${f.transactionId}`, accountId, amountCents, direction, currency,
    status: f.status === "PENDING" || f.status === "AUTHORIZATION" ? "pending" : "posted",
    date, ...(f.transactionTimestamp ? { authorizedDate: f.transactionTimestamp.slice(0, 10) } : {}), type,
    ...(type === "fee" ? { feeKind: feeKindOf(`${f.description ?? ""} ${f.memo ?? ""}`) } : {}),
    description: f.description ?? f.memo ?? f.payee ?? "",
    ...(f.merchantCategoryCode ? { merchant: { name: f.payee, mcc: f.merchantCategoryCode } } : f.payee ? { merchant: { name: f.payee } } : {}),
    ...(counterparty ? { counterparty } : {}),
    ...(f.transactionType ? { category: { scheme: "fdx" as const, code: f.transactionType } }
      : f.category ? { category: { scheme: "publisher" as const, code: f.category } } : {}),
    ...(f.runningBalance != null && Number.isFinite(f.runningBalance) ? { runningBalanceCents: toMinorUnits(f.runningBalance, currency) } : {}),
    source: { kind: "fdx", externalId: f.transactionId },
  };
}
