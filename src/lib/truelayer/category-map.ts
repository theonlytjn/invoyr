import type { ExpenseCategory } from "@/lib/supabase/types";

const MAP: Record<string, ExpenseCategory> = {
  TRANSPORT: "travel",
  HOLIDAYS: "travel",
  EATING_OUT: "meals",
  ENTERTAINMENT: "meals",
  BILL_PAYMENT: "office",
  DIRECT_DEBIT: "software",
  SUBSCRIPTION: "software",
  SHOPPING: "other",
  GROCERIES: "office",
  UTILITIES: "premises",
  INSURANCE: "insurance",
  PROFESSIONAL_SERVICES: "professional",
  EQUIPMENT: "equipment",
  GENERAL: "other",
  EXPENSE: "other",
  PURCHASE: "other",
  BANK_CHARGES: "bank_charges",
  ATM: "other",
  CASH: "other",
};

export function mapCategory(tlCategory: string | null | undefined): ExpenseCategory {
  if (!tlCategory) return "other";
  return MAP[tlCategory.toUpperCase()] ?? "other";
}
