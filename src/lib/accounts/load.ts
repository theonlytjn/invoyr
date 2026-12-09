import type { createClient } from "@/lib/supabase/server";
import type { Organisation } from "@/lib/supabase/types";
import { summariseAccounts, type Basis } from "./summary";

type Db = Awaited<ReturnType<typeof createClient>>;

/** PostgREST caps a response at 1,000 rows; page through to get them all. */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let start = 0; ; start += page) {
    const { data, error } = await build(start, start + page - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < page) break;
  }
  return out;
}

export interface AccountsData {
  invoices: {
    id: string; invoice_number: string; issue_date: string; due_date: string | null; status: string; currency: string;
    subtotal: number; vat_amount: number; total: number; amount_paid: number; late_fee_amount: number | null;
    paid_at: string | null; client_id: string | null;
    clients: { name: string; company_name: string | null } | null;
    client_snapshot: { name?: string; company_name?: string | null } | null;
  }[];
  payments: { invoice_id: string; amount: number; currency: string; paid_at: string; method: string | null; reference: string | null }[];
  creditNotes: { invoice_id: string; credit_note_number: string; amount: number; reason: string | null; issued_at: string }[];
  expenses: {
    id: string; date: string; title: string; supplier: string | null; category: import("@/lib/supabase/types").ExpenseCategory;
    amount: number; vat_amount: number; currency: string; payment_method: string | null; notes: string | null;
    receipt_path: string | null; receipt_url: string | null; status: string;
  }[];
}

/**
 * Everything the Accounts page and the year-end pack need for a period.
 * Invoices are loaded in full (not just the period) because cash-basis income
 * needs the invoice behind each payment to split out its VAT.
 */
export async function loadAccountsData(db: Db, orgId: string, from: string, to: string): Promise<AccountsData> {
  const [invoices, payments, creditNotes, expenses] = await Promise.all([
    fetchAll<AccountsData["invoices"][number]>((a, b) =>
      db.from("invoices")
        .select("id, invoice_number, issue_date, due_date, status, currency, subtotal, vat_amount, total, amount_paid, late_fee_amount, paid_at, client_id, client_snapshot, clients(name, company_name)")
        .eq("org_id", orgId)
        .order("issue_date")
        .range(a, b) as unknown as PromiseLike<{ data: AccountsData["invoices"]; error: unknown }>
    ),
    fetchAll<AccountsData["payments"][number]>((a, b) =>
      db.from("payments")
        .select("invoice_id, amount, currency, paid_at, method, reference")
        .eq("org_id", orgId)
        .gte("paid_at", from)
        .lte("paid_at", `${to}T23:59:59.999Z`)
        .order("paid_at")
        .range(a, b)
    ),
    fetchAll<AccountsData["creditNotes"][number]>((a, b) =>
      db.from("credit_notes")
        .select("invoice_id, credit_note_number, amount, reason, issued_at")
        .eq("org_id", orgId)
        .eq("status", "issued")
        .gte("issued_at", from)
        .lte("issued_at", `${to}T23:59:59.999Z`)
        .order("issued_at")
        .range(a, b)
    ),
    fetchAll<AccountsData["expenses"][number]>((a, b) =>
      db.from("expenses")
        .select("id, date, title, supplier, category, amount, vat_amount, currency, payment_method, notes, receipt_path, receipt_url, status")
        .eq("org_id", orgId)
        .gte("date", from)
        .lte("date", to)
        .order("date")
        .range(a, b)
    ),
  ]);
  return { invoices, payments, creditNotes, expenses };
}

export function summariseFor(org: Organisation, data: AccountsData, from: string, to: string, basis: Basis) {
  return summariseAccounts({
    from,
    to,
    basis,
    currency: org.currency ?? "GBP",
    vatRegistered: Boolean(org.vat_registered),
    invoices: data.invoices,
    payments: data.payments,
    creditNotes: data.creditNotes,
    expenses: data.expenses.filter((e) => e.status === "approved"),
  });
}

export function clientNameOf(inv: AccountsData["invoices"][number]): string {
  const c = Array.isArray(inv.clients) ? inv.clients[0] : inv.clients;
  return c?.company_name || c?.name || inv.client_snapshot?.company_name || inv.client_snapshot?.name || "—";
}
