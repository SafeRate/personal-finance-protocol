/**
 * Plaid transactions (/transactions/sync) → Transaction. Plaid amounts are positive for money leaving the account.
 * Personal finance categories map to types and fee kinds here, and to spend categories in engine/transactions.ts.
 */
import type { z } from "zod";
import { Transaction } from "../core/shopper";
import { toMinorUnits } from "./currency";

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

/** Plaid counterparty types (checked 2026-12-01 against Plaid's /transactions/sync reference) that are a merchant. */
const MERCHANT_TYPES = new Set(["merchant", "marketplace", "payment_terminal"]);

/**
 * Returns null for a zero amount, which can't make a valid transaction. Amounts are converted to the minor units of
 * iso_currency_code (USD when Plaid gives none). Plaid has no government counterparty type: unemployment benefits
 * (INCOME_UNEMPLOYMENT) are from the government; Social Security falls in INCOME_OTHER_INCOME beside alimony and rent,
 * so it can't be told apart here. Taxonomy checked 2026-12-01 against Plaid's personal finance category CSV.
 */
export function fromPlaidTransaction(p: PlaidTransaction, accountId = p.account_id, idNamespace = "plaid"): z.input<typeof Transaction> | null {
  const currency = p.iso_currency_code ?? "USD";
  const amountCents = Number.isFinite(p.amount) ? toMinorUnits(Math.abs(p.amount), currency) : 0;
  if (amountCents <= 0) return null;
  const direction = p.amount > 0 ? "debit" : "credit";
  const primary = p.personal_finance_category?.primary ?? "", detailed = p.personal_finance_category?.detailed ?? "";
  let type: z.infer<typeof Transaction>["type"];
  if (detailed === "INCOME_INTEREST_EARNED") type = "interest";
  else if (detailed === "INCOME_DIVIDENDS") type = "dividend";
  else if (primary === "INCOME") type = "deposit";
  else if (detailed === "TRANSFER_IN_DEPOSIT") type = "deposit";   // cash, checks and ATM deposits: not a transfer between the person's accounts
  else if (detailed === "TRANSFER_OUT_WITHDRAWAL") type = "withdrawal";   // withdrawals from a bank account, like an ATM's
  else if (primary === "TRANSFER_IN" || primary === "TRANSFER_OUT") type = "transfer";
  else if (primary === "LOAN_PAYMENTS") type = "payment";
  else if (primary === "BANK_FEES") type = "fee";
  else type = direction === "debit" ? "purchase" : "refund";
  if ((type === "deposit" || type === "interest" || type === "dividend") && direction === "debit") type = "other";
  if ((type === "fee" || type === "withdrawal") && direction === "credit") type = "adjustment";
  const cp = p.counterparties?.[0];
  const counterparty = detailed === "INCOME_UNEMPLOYMENT" ? { kind: "government" as const, name: cp?.name }
    : detailed === "INCOME_WAGES" || cp?.type === "income_source" ? { kind: "employer" as const, name: cp?.name }
    : primary === "LOAN_PAYMENTS" || cp?.type === "financial_institution" ? { kind: "financial_institution" as const, name: cp?.name }
    : primary.startsWith("TRANSFER") || !cp ? undefined
    : { kind: MERCHANT_TYPES.has(cp.type) ? "merchant" as const : "other" as const, name: cp.name };
  return {
    id: `${idNamespace}:${p.transaction_id}`, accountId, amountCents, direction,
    currency, status: p.pending ? "pending" : "posted", date: p.date,
    ...(p.authorized_date ? { authorizedDate: p.authorized_date } : {}), type,
    ...(type === "fee" ? { feeKind: FEE[detailed] ?? "other" } : {}),
    description: p.name, ...(p.merchant_name ? { merchant: { name: p.merchant_name } } : {}),
    ...(counterparty ? { counterparty } : {}),
    ...(detailed ? { category: { scheme: "plaid_pfc" as const, code: detailed } } : {}),
    source: { kind: "plaid", externalId: p.transaction_id },
  };
}
