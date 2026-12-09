import { EXPENSE_CATEGORIES, type ExpenseCategoryInfo } from "@/config/expense-categories";
import type { ExpenseCategory } from "@/lib/supabase/types";

/**
 * Pure bookkeeping maths for the Accounts summary page, the year-end pack and
 * the tax estimate. Everything here is a plain function of rows already
 * fetched, so it's testable and the page and the export can't disagree.
 *
 * Conventions:
 * - Only the org's home currency is counted; other currencies are reported as
 *   excluded rather than converted at a made-up rate.
 * - An invoice's discount comes off the gross total, so net and VAT are scaled
 *   down in proportion (total / (subtotal + VAT)).
 * - Expenses carry their gross amount and the VAT within it. If the business
 *   isn't VAT registered, the VAT isn't reclaimable, so the cost is the gross.
 */

export type Basis = "cash" | "accruals";

export interface SummaryInvoice {
  id: string;
  issue_date: string;
  status: string;
  currency: string;
  subtotal: number;
  vat_amount: number;
  total: number;
  late_fee_amount?: number | null;
}
export interface SummaryPayment {
  invoice_id: string;
  amount: number;
  currency: string;
  paid_at: string;
}
export interface SummaryCreditNote {
  invoice_id: string;
  amount: number;
  issued_at: string;
}
export interface SummaryExpense {
  date: string;
  category: ExpenseCategory;
  amount: number;
  vat_amount: number;
  currency: string;
}

export interface CategoryTotal {
  category: ExpenseCategory;
  info: ExpenseCategoryInfo;
  count: number;
  gross: number;
  vat: number;
  net: number;
  /** What it costs the business: net if VAT registered, gross if not. */
  cost: number;
}

export interface AccountsSummary {
  basis: Basis;
  currency: string;
  vatRegistered: boolean;
  income: { net: number; vat: number; gross: number; lateFees: number; creditNotes: number };
  expenses: { byCategory: CategoryTotal[]; gross: number; vat: number; net: number; cost: number };
  /** Income (ex VAT) minus all costs. Before any tax adjustments. */
  profit: number;
  vatReturn: {
    box1: number; box2: number; box3: number; box4: number; box5: number;
    box6: number; box7: number; box8: number; box9: number;
  };
  excluded: { invoices: number; expenses: number; payments: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const inRange = (d: string, from: string, to: string) => {
  const day = d.slice(0, 10);
  return day >= from && day <= to;
};

/** Net and VAT shares of an invoice's gross, after its discount. */
export function invoiceSplit(inv: Pick<SummaryInvoice, "subtotal" | "vat_amount" | "total">) {
  const preDiscount = Number(inv.subtotal) + Number(inv.vat_amount);
  if (preDiscount <= 0) return { netShare: 1, vatShare: 0 };
  const scale = Number(inv.total) / preDiscount;
  const net = Number(inv.subtotal) * scale;
  const vat = Number(inv.vat_amount) * scale;
  const gross = net + vat;
  return gross > 0 ? { netShare: net / gross, vatShare: vat / gross } : { netShare: 1, vatShare: 0 };
}

export function summariseAccounts(args: {
  from: string;
  to: string;
  basis: Basis;
  currency: string;
  vatRegistered: boolean;
  invoices: SummaryInvoice[];
  payments: SummaryPayment[];
  creditNotes: SummaryCreditNote[];
  expenses: SummaryExpense[];
}): AccountsSummary {
  const { from, to, basis, currency, vatRegistered } = args;
  const invoiceById = new Map(args.invoices.map((i) => [i.id, i]));
  const counted = (i: SummaryInvoice) => !["draft", "void"].includes(i.status);

  let incNet = 0, incVat = 0, lateFees = 0, cnTotal = 0;
  const excluded = { invoices: 0, expenses: 0, payments: 0 };

  if (basis === "accruals") {
    for (const inv of args.invoices) {
      if (!counted(inv) || !inRange(inv.issue_date, from, to)) continue;
      if (inv.currency !== currency) { excluded.invoices++; continue; }
      const { netShare, vatShare } = invoiceSplit(inv);
      incNet += Number(inv.total) * netShare;
      incVat += Number(inv.total) * vatShare;
      lateFees += Number(inv.late_fee_amount ?? 0);
    }
    for (const cn of args.creditNotes) {
      if (!inRange(cn.issued_at, from, to)) continue;
      const inv = invoiceById.get(cn.invoice_id);
      if (!inv || inv.currency !== currency) continue;
      const { netShare, vatShare } = invoiceSplit(inv);
      incNet -= Number(cn.amount) * netShare;
      incVat -= Number(cn.amount) * vatShare;
      cnTotal += Number(cn.amount);
    }
    incNet += lateFees; // late fees are outside the scope of VAT
  } else {
    for (const p of args.payments) {
      if (!inRange(p.paid_at, from, to)) continue;
      if (p.currency !== currency) { excluded.payments++; continue; }
      const inv = invoiceById.get(p.invoice_id);
      const { netShare, vatShare } = inv ? invoiceSplit(inv) : { netShare: 1, vatShare: 0 };
      incNet += Number(p.amount) * netShare;
      incVat += Number(p.amount) * vatShare;
    }
  }

  const byCat = new Map<ExpenseCategory, CategoryTotal>();
  for (const e of args.expenses) {
    if (!inRange(e.date, from, to)) continue;
    if (e.currency !== currency) { excluded.expenses++; continue; }
    const info = EXPENSE_CATEGORIES.find((c) => c.value === e.category) ?? EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1];
    const row = byCat.get(info.value) ?? { category: info.value, info, count: 0, gross: 0, vat: 0, net: 0, cost: 0 };
    const gross = Number(e.amount);
    const vat = Math.min(Number(e.vat_amount ?? 0), gross);
    row.count++;
    row.gross += gross;
    row.vat += vat;
    row.net += gross - vat;
    row.cost += vatRegistered ? gross - vat : gross;
    byCat.set(info.value, row);
  }
  const byCategory = EXPENSE_CATEGORIES.map((c) => byCat.get(c.value))
    .filter((r): r is CategoryTotal => Boolean(r))
    .map((r) => ({ ...r, gross: r2(r.gross), vat: r2(r.vat), net: r2(r.net), cost: r2(r.cost) }));

  const expGross = r2(byCategory.reduce((s, r) => s + r.gross, 0));
  const expVat = r2(byCategory.reduce((s, r) => s + r.vat, 0));
  const expNet = r2(byCategory.reduce((s, r) => s + r.net, 0));
  const expCost = r2(byCategory.reduce((s, r) => s + r.cost, 0));

  const income = {
    net: r2(incNet),
    vat: r2(incVat),
    gross: r2(incNet + incVat),
    lateFees: r2(lateFees),
    creditNotes: r2(cnTotal),
  };
  // Not VAT registered: no VAT is charged, so everything received is income.
  const incomeForProfit = vatRegistered ? income.net : income.gross;

  const box1 = vatRegistered ? income.vat : 0;
  const box4 = vatRegistered ? expVat : 0;
  return {
    basis,
    currency,
    vatRegistered,
    income,
    expenses: { byCategory, gross: expGross, vat: expVat, net: expNet, cost: expCost },
    profit: r2(incomeForProfit - expCost),
    vatReturn: {
      box1,
      box2: 0,
      box3: box1,
      box4,
      box5: r2(box1 - box4),
      box6: Math.round(vatRegistered ? income.net : 0),
      box7: Math.round(vatRegistered ? expNet : 0),
      box8: 0,
      box9: 0,
    },
    excluded,
  };
}

/** Sum of category costs by tax treatment, for the estimate. */
export function costsByTreatment(summary: AccountsSummary) {
  const out = { allowable: 0, capital: 0, review: 0 };
  for (const row of summary.expenses.byCategory) out[row.info.tax] += row.cost;
  return { allowable: r2(out.allowable), capital: r2(out.capital), review: r2(out.review) };
}

/** UK tax year containing a date: 6 April to 5 April. */
export function ukTaxYear(date = new Date()): { from: string; to: string; label: string } {
  const y = date.getFullYear();
  const afterStart = date.getMonth() > 3 || (date.getMonth() === 3 && date.getDate() >= 6);
  const start = afterStart ? y : y - 1;
  return { from: `${start}-04-06`, to: `${start + 1}-04-05`, label: `${start}/${String(start + 1).slice(2)}` };
}
