import { z } from "zod";
import { EXPENSE_CATEGORY_VALUES } from "@/config/expense-categories";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date");
const money = z.number().finite().nonnegative().max(10_000_000);

/** Fields a person can set on an expense, shared by create and edit. */
const expenseFields = {
  title: z.string().trim().min(1, "Description is required").max(255),
  category: z.enum(EXPENSE_CATEGORY_VALUES),
  amount: z.number().positive("Amount must be positive").max(10_000_000),
  vat_amount: money.default(0),
  currency: z.string().length(3).default("GBP"),
  date,
  supplier: z.string().trim().max(200).nullable().optional(),
  payment_method: z.enum(["card", "bank_transfer", "direct_debit", "cash", "other"]).nullable().optional(),
  client_id: z.string().uuid().nullable().optional(),
  receipt_url: z.string().url().nullable().optional(),
  receipt_path: z.string().max(500).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  is_billable: z.boolean().default(false),
};

export const expenseCreateSchema = z
  .object(expenseFields)
  .refine((v) => v.vat_amount <= v.amount, { message: "VAT can't be more than the total", path: ["vat_amount"] });

export const expenseUpdateSchema = z
  .object({
    ...expenseFields,
    vat_amount: money.optional(),
    currency: z.string().length(3).optional(),
    is_billable: z.boolean().optional(),
    /** Approving a scanned expense moves it out of the review list. */
    status: z.enum(["review", "approved"]).optional(),
  })
  .partial()
  .refine((v) => v.vat_amount === undefined || v.amount === undefined || v.vat_amount <= v.amount, {
    message: "VAT can't be more than the total",
    path: ["vat_amount"],
  });

/** A receipt path must sit in the caller's own org folder. */
export function receiptPathBelongsTo(path: string | null | undefined, orgId: string): boolean {
  return !path || (path.startsWith(`${orgId}/`) && !path.includes(".."));
}
