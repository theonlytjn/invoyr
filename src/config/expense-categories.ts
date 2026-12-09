import type { ExpenseCategory } from "@/lib/supabase/types";

/**
 * Expense categories, lined up with the expense headings on HMRC's
 * self-employment return (SA103F), so each category total drops straight into
 * a box. Limited companies use the same headings in their accounts.
 *
 * `tax` drives the estimate on the Accounts summary page:
 * - "allowable"  — normally deductible in full
 * - "capital"    — equipment; usually claimed in full via the Annual
 *                  Investment Allowance (cars are the main exception)
 * - "review"     — often not deductible (client entertainment); the summary
 *                  leaves these out unless the user says otherwise
 *
 * The single source for the list: the DB check constraint, the
 * `ExpenseCategory` union and the Zod enums are all derived from or checked
 * against this.
 */
export interface ExpenseCategoryInfo {
  value: ExpenseCategory;
  label: string;
  /** The SA103F heading this rolls up into. */
  hmrc: string;
  /** SA103F (full) box number on the 2025–26 form. Headings are stable; numbers can move. */
  box: number | null;
  tax: "allowable" | "capital" | "review";
  /** Shown to the person categorising, and to the AI that suggests a category. */
  hint: string;
  color: string;
}

export const EXPENSE_CATEGORIES: ExpenseCategoryInfo[] = [
  { value: "cost_of_sales", label: "Cost of goods / materials", hmrc: "Cost of goods bought for resale or goods used", box: 17, tax: "allowable", hint: "Stock, materials and goods used to make what you sell", color: "bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-300" },
  { value: "subcontractors", label: "Subcontractors", hmrc: "Construction industry – payments to subcontractors", box: 18, tax: "allowable", hint: "Payments to subcontractors (CIS)", color: "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300" },
  { value: "staff", label: "Staff costs", hmrc: "Wages, salaries and other staff costs", box: 19, tax: "allowable", hint: "Wages, freelancers working as staff, pensions, staff benefits", color: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" },
  { value: "travel", label: "Travel & vehicle", hmrc: "Car, van and travel expenses", box: 20, tax: "allowable", hint: "Fuel, trains, flights, taxis, parking, hotels and meals while travelling for work", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300" },
  { value: "premises", label: "Rent, rates & utilities", hmrc: "Rent, rates, power and insurance costs", box: 21, tax: "allowable", hint: "Office or studio rent, business rates, electricity, gas, water", color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300" },
  { value: "insurance", label: "Business insurance", hmrc: "Rent, rates, power and insurance costs", box: 21, tax: "allowable", hint: "Public liability, professional indemnity, contents insurance", color: "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300" },
  { value: "repairs", label: "Repairs & maintenance", hmrc: "Repairs and maintenance of property and equipment", box: 22, tax: "allowable", hint: "Fixing equipment or premises (not improvements)", color: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  { value: "office", label: "Office, phone & stationery", hmrc: "Phone, fax, stationery and other office costs", box: 23, tax: "allowable", hint: "Phone and broadband bills, postage, printing, stationery", color: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" },
  { value: "software", label: "Software & subscriptions", hmrc: "Phone, fax, stationery and other office costs", box: 23, tax: "allowable", hint: "SaaS tools, hosting, domains, app subscriptions", color: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300" },
  { value: "marketing", label: "Advertising & marketing", hmrc: "Advertising and business entertainment costs", box: 24, tax: "allowable", hint: "Ads, sponsored posts, printed flyers, website promotion", color: "bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300" },
  { value: "meals", label: "Meals & entertainment", hmrc: "Advertising and business entertainment costs", box: 24, tax: "review", hint: "Client meals and hospitality — usually not tax-deductible", color: "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300" },
  { value: "loan_interest", label: "Loan interest", hmrc: "Interest on bank and other loans", box: 25, tax: "allowable", hint: "Interest on business loans and overdrafts (not the repayments)", color: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
  { value: "bank_charges", label: "Bank & card charges", hmrc: "Bank, credit card and other financial charges", box: 26, tax: "allowable", hint: "Account fees, Stripe/PayPal fees, card charges", color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  { value: "bad_debts", label: "Bad debts", hmrc: "Irrecoverable debts written off", box: 27, tax: "allowable", hint: "Invoices you've given up on collecting", color: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300" },
  { value: "professional", label: "Accountancy & legal", hmrc: "Accountancy, legal and other professional fees", box: 28, tax: "allowable", hint: "Accountant, solicitor, consultants, professional bodies", color: "bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300" },
  { value: "training", label: "Training & courses", hmrc: "Other business expenses", box: 30, tax: "allowable", hint: "Courses that update skills you already use in the business", color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  { value: "equipment", label: "Equipment & hardware", hmrc: "Capital allowances (equipment)", box: null, tax: "capital", hint: "Laptops, cameras, furniture, tools — kept for more than a year", color: "bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300" },
  { value: "other", label: "Other business costs", hmrc: "Other business expenses", box: 30, tax: "allowable", hint: "Anything that doesn't fit the categories above", color: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400" },
];

export const EXPENSE_CATEGORY_VALUES = EXPENSE_CATEGORIES.map((c) => c.value) as [
  ExpenseCategory,
  ...ExpenseCategory[],
];

export const CATEGORY_MAP = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c])) as Record<
  ExpenseCategory,
  ExpenseCategoryInfo
>;

export const PAYMENT_METHODS = [
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "direct_debit", label: "Direct debit" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
] as const;
