import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";
import Topbar from "@/components/shell/Topbar";
import ReconcileView, { type ReconcileRow } from "@/components/accounts/ReconcileView";
import { suggestMatches, type MatchExpense, type MatchInvoice } from "@/lib/bank/match";

export const metadata: Metadata = { title: "Reconcile" };

export default async function ReconcilePage() {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);
  if (!role || !roleCanDo(role, "manage_books")) {
    return (
      <div>
        <Topbar title="Reconcile" />
        <p className="p-6 text-sm text-neutral-500">Ask the account owner for Finance or Accountant access to reconcile the bank.</p>
      </div>
    );
  }

  const supabase = await createClient();
  const [{ data: txns }, { count: doneCount }, { data: invoicesRaw }, { data: expensesRaw }, { data: linked }] = await Promise.all([
    supabase
      .from("bank_transactions")
      .select("id, date, description, merchant_name, amount, currency, direction, bank_connections(account_name)")
      .eq("org_id", org.id)
      .is("reconciled_at", null)
      .eq("ignored", false)
      .order("date", { ascending: false })
      .limit(200),
    supabase
      .from("bank_transactions")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id)
      .not("reconciled_at", "is", null),
    supabase
      .from("invoices")
      .select("id, invoice_number, issue_date, status, currency, total, amount_paid, late_fee_amount, credit_applied, paid_at, client_snapshot, clients(name, company_name)")
      .eq("org_id", org.id)
      .in("status", ["sent", "issued", "overdue", "partial", "paid"])
      .order("issue_date", { ascending: false })
      .limit(1000),
    supabase
      .from("expenses")
      .select("id, date, title, supplier, amount, currency")
      .eq("org_id", org.id)
      .order("date", { ascending: false })
      .limit(1000),
    supabase.from("bank_transactions").select("expense_id").eq("org_id", org.id).not("expense_id", "is", null),
  ]);

  type InvRow = Omit<MatchInvoice, "client_name"> & {
    clients: { name: string; company_name: string | null } | { name: string; company_name: string | null }[] | null;
    client_snapshot: { name?: string; company_name?: string | null } | null;
  };
  const invoices: MatchInvoice[] = ((invoicesRaw ?? []) as unknown as InvRow[]).map((i) => {
    const c = Array.isArray(i.clients) ? i.clients[0] : i.clients;
    return { ...i, client_name: c?.company_name || c?.name || i.client_snapshot?.company_name || i.client_snapshot?.name || "" };
  });
  const expenses = (expensesRaw ?? []) as MatchExpense[];
  const linkedIds = new Set((linked ?? []).map((l) => l.expense_id as string));

  type TxnRow = { id: string; date: string; description: string; merchant_name: string | null; amount: number; currency: string; direction: "in" | "out"; bank_connections: { account_name: string } | { account_name: string }[] | null };
  const rows: ReconcileRow[] = ((txns ?? []) as unknown as TxnRow[]).map((t) => {
    const conn = Array.isArray(t.bank_connections) ? t.bank_connections[0] : t.bank_connections;
    const txn = { id: t.id, date: t.date, description: t.merchant_name ? `${t.merchant_name} · ${t.description}` : t.description, amount: Number(t.amount), direction: t.direction, currency: t.currency };
    return { ...txn, account: conn?.account_name ?? "Bank", suggestions: suggestMatches(txn, invoices, expenses, linkedIds) };
  });

  const openInvoices = invoices
    .filter((i) => ["sent", "issued", "overdue", "partial"].includes(i.status))
    .map((i) => ({ id: i.id, label: `${i.invoice_number} · ${i.client_name}`, currency: i.currency, total: Number(i.total), amount_paid: Number(i.amount_paid), late_fee_amount: i.late_fee_amount, credit_applied: i.credit_applied }));

  return (
    <div>
      <Topbar
        title="Reconcile"
        actions={<Link href="/accounts" className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">← Accounts</Link>}
      />
      <div className="p-4 sm:p-6">
        <ReconcileView rows={rows} doneCount={doneCount ?? 0} openInvoices={openInvoices} currency={org.currency ?? "GBP"} />
      </div>
    </div>
  );
}
