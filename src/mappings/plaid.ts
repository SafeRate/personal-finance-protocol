/**
 * Plaid transactions (/transactions/sync) → Transaction. Plaid amounts are positive for money leaving the account.
 * Personal finance categories map to types and fee kinds here, and to spend categories in engine/transactions.ts.
 */
import type { z } from "zod";
import { Transaction } from "../core/shopper";

export type PlaidTransaction = {
  transaction_id: string; account_id: string; amount: number; iso_currency_code?: string | null; date: string;
  authorized_date?: string | null; name: string; merchant_name?: string | null; pending: boolean;
  personal_finance_category?: { primary: string; detailed: string } | null;
  counterparties?: { name: string; type: string }[];
};

const FEE: Record<string, z.infer<typeof Transaction>["feeKind"]> = {
  BANK_FEES_OVERDRAFT_FEES: "overdraft", BANK_FEES_INSUFFICIENT_FUNDS: "nsf", BANK_FEES_ATM_FEES: "atm",
  BANK_FEES_FOREIGN_TRANSACTION_FEES: "foreign_transaction", BANK_FEES_LATE_FEES: "late",
};

export function fromPlaidTransaction(p: PlaidTransaction, accountId = p.account_id, idNamespace = "plaid"): z.input<typeof Transaction> {
  const direction = p.amount > 0 ? "debit" : "credit";
  const primary = p.personal_finance_category?.primary ?? "", detailed = p.personal_finance_category?.detailed ?? "";
  let type: z.infer<typeof Transaction>["type"];
  if (detailed === "INCOME_INTEREST_EARNED") type = "interest";
  else if (detailed === "INCOME_DIVIDENDS") type = "dividend";
  else if (primary === "INCOME") type = "deposit";
  else if (detailed === "TRANSFER_IN_DEPOSIT") type = "deposit";   // cash, checks and ATM deposits: not a transfer between the person's accounts
  else if (primary === "TRANSFER_IN" || primary === "TRANSFER_OUT") type = "transfer";
  else if (primary === "LOAN_PAYMENTS") type = "payment";
  else if (primary === "BANK_FEES") type = "fee";
  else type = direction === "debit" ? "purchase" : "refund";
  if ((type === "deposit" || type === "interest" || type === "dividend") && direction === "debit") type = "other";
  if (type === "fee" && direction === "credit") type = "adjustment";
  const cp = p.counterparties?.[0];
  const counterparty = detailed === "INCOME_WAGES" || cp?.type === "income_source" ? { kind: "employer" as const, name: cp?.name }
    : primary === "LOAN_PAYMENTS" || cp?.type === "financial_institution" ? { kind: "financial_institution" as const, name: cp?.name }
    : primary.startsWith("TRANSFER") ? undefined : cp ? { kind: "merchant" as const, name: cp.name } : undefined;
  return {
    id: `${idNamespace}:${p.transaction_id}`, accountId, amountCents: Math.round(Math.abs(p.amount) * 100), direction,
    currency: p.iso_currency_code ?? "USD", status: p.pending ? "pending" : "posted", date: p.date,
    ...(p.authorized_date ? { authorizedDate: p.authorized_date } : {}), type,
    ...(type === "fee" ? { feeKind: FEE[detailed] ?? "other" } : {}),
    description: p.name, ...(p.merchant_name ? { merchant: { name: p.merchant_name } } : {}),
    ...(counterparty ? { counterparty } : {}),
    ...(detailed ? { category: { scheme: "plaid_pfc" as const, code: detailed } } : {}),
    source: { kind: "plaid", externalId: p.transaction_id },
  };
}
