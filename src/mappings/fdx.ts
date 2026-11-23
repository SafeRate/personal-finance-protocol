/**
 * FDX (Financial Data Exchange) transactions → Transaction. FDX is the CFPB-recognized standard for consumer-permissioned
 * data. Field names follow the FDX deposit and line-of-credit transaction models; verify against the FDX version you integrate.
 */
import type { z } from "zod";
import { Transaction } from "../core/shopper";

export type FdxTransaction = {
  transactionId: string; postedTimestamp?: string; transactionTimestamp?: string; description?: string; memo?: string;
  debitCreditMemo: "DEBIT" | "CREDIT" | "MEMO"; status?: string; amount: number; transactionType?: string;
  payee?: string; category?: string; merchantCategoryCode?: string; runningBalance?: number;
};

const TYPE: Record<string, z.infer<typeof Transaction>["type"]> = {
  DEPOSIT: "deposit", ATMDEPOSIT: "deposit", DIRECTDEPOSIT: "deposit", POSDEBIT: "purchase", PURCHASE: "purchase",
  POSCREDIT: "refund", REFUND: "refund", ATMWITHDRAWAL: "withdrawal", WITHDRAWAL: "withdrawal", FEE: "fee",
  INTEREST: "interest", DIVIDEND: "dividend", TRANSFER: "transfer", BILLPAYMENT: "payment", PAYMENT: "payment",
  DIRECTDEBIT: "payment", ADJUSTMENT: "adjustment",
};

/** Returns null for memo entries, which don't move money. */
export function fromFdxTransaction(f: FdxTransaction, accountId: string, idNamespace = "fdx"): z.input<typeof Transaction> | null {
  if (f.debitCreditMemo === "MEMO") return null;
  const direction = f.debitCreditMemo === "DEBIT" ? "debit" : "credit";
  let type = TYPE[f.transactionType ?? ""] ?? (direction === "debit" ? "purchase" : "other");
  if ((type === "purchase" && direction === "credit") || (type === "refund" && direction === "debit")) type = "other";
  const date = (f.postedTimestamp ?? f.transactionTimestamp ?? "").slice(0, 10);
  return {
    id: `${idNamespace}:${f.transactionId}`, accountId, amountCents: Math.round(Math.abs(f.amount) * 100), direction,
    status: f.status === "PENDING" || f.status === "AUTHORIZATION" ? "pending" : "posted",
    date, authorizedDate: f.transactionTimestamp?.slice(0, 10), type,
    description: f.description ?? f.memo ?? f.payee ?? "",
    ...(f.merchantCategoryCode ? { merchant: { name: f.payee, mcc: f.merchantCategoryCode } } : f.payee ? { merchant: { name: f.payee } } : {}),
    ...(f.transactionType ? { category: { scheme: "fdx" as const, code: f.transactionType } } : {}),
    ...(f.runningBalance != null ? { runningBalanceCents: Math.round(f.runningBalance * 100) } : {}),
    source: { kind: "fdx", externalId: f.transactionId },
  };
}
