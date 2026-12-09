"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Suggestion } from "@/lib/bank/match";
import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import { UploadIcon } from "@/components/icons";

export interface ReconcileRow {
  id: string;
  date: string;
  description: string;
  amount: number;
  direction: "in" | "out";
  currency: string;
  account: string;
  suggestions: Suggestion[];
}

interface OpenInvoice {
  id: string;
  label: string;
  currency: string;
  total: number;
  amount_paid: number;
  late_fee_amount: number | null;
  credit_applied: number | null;
}

const card = "bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800";
const field =
  "rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-950 dark:text-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-950/20 dark:focus:ring-neutral-50/20";
const btn = "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50";
const primary = `${btn} bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 hover:bg-neutral-800 dark:hover:bg-neutral-200`;
const secondary = `${btn} border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800`;

export default function ReconcileView({
  rows: initialRows,
  doneCount,
  openInvoices,
  currency,
}: {
  rows: ReconcileRow[];
  doneCount: number;
  openInvoices: OpenInvoice[];
  currency: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [done, setDone] = useState(doneCount);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // upload
  const [account, setAccount] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setUploadMsg(null);
    const form = new FormData();
    form.append("file", file);
    form.append("account_name", account);
    const res = await fetch("/api/bank/statement", { method: "POST", body: form });
    const body = await res.json().catch(() => null);
    setUploading(false);
    if (!res.ok) {
      setUploadMsg({ ok: false, text: body?.error ?? "Upload failed." });
      return;
    }
    setUploadMsg({
      ok: true,
      text: `${body.added} new transaction${body.added === 1 ? "" : "s"} added` +
        (body.alreadyImported ? `, ${body.alreadyImported} already imported` : "") +
        (body.skipped ? `, ${body.skipped} line${body.skipped === 1 ? "" : "s"} skipped` : "") + ".",
    });
    setFile(null);
    router.refresh();
  }

  async function reconcile(row: ReconcileRow, payload: Record<string, unknown>) {
    const res = await fetch("/api/bank/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transaction_id: row.id, ...payload }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error ?? "Couldn't save.");
  }

  async function act(row: ReconcileRow, run: () => Promise<void>) {
    setBusy(row.id);
    setErrors((e) => ({ ...e, [row.id]: "" }));
    try {
      await run();
      setRows((r) => r.filter((x) => x.id !== row.id));
      setDone((d) => d + 1);
    } catch (err) {
      setErrors((e) => ({ ...e, [row.id]: err instanceof Error ? err.message : "Something went wrong." }));
    } finally {
      setBusy(null);
    }
  }

  /** Record the payment on the invoice, then link the bank line to it. */
  async function recordAndMatch(row: ReconcileRow, invoiceId: string) {
    const res = await fetch(`/api/invoices/${invoiceId}/record-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: row.amount,
        method: "bank_transfer",
        reference: row.description.slice(0, 200),
        paidAt: `${row.date}T12:00:00.000Z`,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error ?? "Couldn't record the payment.");
    await reconcile(row, { action: "match_invoice", invoice_id: invoiceId });
  }

  return (
    <div className="space-y-5 max-w-5xl">
      <div className={`${card} p-5 space-y-3`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold text-neutral-950 dark:text-neutral-50">Import a bank statement</h2>
          <span className="text-sm text-neutral-500">{rows.length} to reconcile · {done} done</span>
        </div>
        <p className="text-sm text-neutral-500">
          Download your statement as a CSV from online banking and upload it here. Uploading the same statement again
          won&apos;t create duplicates. Connected banks (Open Banking) appear here automatically.
        </p>
        <form onSubmit={upload} className="flex flex-col sm:flex-row gap-2 sm:items-end">
          <div className="space-y-1 sm:w-56">
            <label htmlFor="acct" className="text-xs font-medium text-neutral-500">Account name</label>
            <input id="acct" required value={account} onChange={(e) => setAccount(e.target.value)} placeholder="e.g. Starling business" className={`${field} w-full`} />
          </div>
          <label className={`${field} flex items-center gap-2 cursor-pointer sm:flex-1 text-neutral-500`}>
            <UploadIcon size={16} />
            <span className="truncate">{file ? file.name : "Choose CSV file"}</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <button type="submit" disabled={uploading || !file || !account.trim()} className={`${primary} py-2 text-sm`}>
            {uploading ? "Importing…" : "Import"}
          </button>
        </form>
        {uploadMsg && (
          <p role="status" className={`text-sm ${uploadMsg.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>{uploadMsg.text}</p>
        )}
      </div>

      {rows.length === 0 ? (
        <div className={`${card} p-10 text-center`}>
          <p className="font-medium text-neutral-800 dark:text-neutral-200">Nothing to reconcile</p>
          <p className="text-sm text-neutral-500 mt-1">Import a statement above, or connect your bank from Expenses.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <Line
              key={row.id}
              row={row}
              busy={busy === row.id}
              disabled={busy !== null}
              error={errors[row.id]}
              currency={currency}
              openInvoices={openInvoices.filter((i) => i.currency === row.currency)}
              onRecordAndMatch={(id) => act(row, () => recordAndMatch(row, id))}
              onMatchInvoice={(id) => act(row, () => reconcile(row, { action: "match_invoice", invoice_id: id }))}
              onMatchExpense={(id) => act(row, () => reconcile(row, { action: "match_expense", expense_id: id }))}
              onCreateExpense={(category) => act(row, () => reconcile(row, { action: "create_expense", category }))}
              onIgnore={() => act(row, () => reconcile(row, { action: "ignore" }))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Line(props: {
  row: ReconcileRow;
  busy: boolean;
  disabled: boolean;
  error?: string;
  currency: string;
  openInvoices: OpenInvoice[];
  onRecordAndMatch: (invoiceId: string) => void;
  onMatchInvoice: (invoiceId: string) => void;
  onMatchExpense: (expenseId: string) => void;
  onCreateExpense: (category: string) => void;
  onIgnore: () => void;
}) {
  const { row } = props;
  const [category, setCategory] = useState("other");
  const [invoiceId, setInvoiceId] = useState("");
  const money = (n: number) => formatCurrency(n, row.currency);

  return (
    <li className={`${card} p-4 space-y-3`}>
      <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">{row.description}</p>
          <p className="text-xs text-neutral-500">{formatDate(row.date)} · {row.account}</p>
        </div>
        <p className={`text-base font-semibold tabular-nums ${row.direction === "in" ? "text-green-700 dark:text-green-400" : "text-neutral-950 dark:text-neutral-50"}`}>
          {row.direction === "in" ? "+" : "−"}{money(row.amount)}
        </p>
      </div>

      {row.suggestions.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-400">Suggested</p>
          {row.suggestions.map((s) => (
            <div key={s.kind + ("invoice" in s ? s.invoice.id : s.expense.id)} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
              <div className="flex-1 text-sm">
                {s.kind === "expense" ? (
                  <>Expense: <strong>{s.expense.supplier ?? s.expense.title}</strong> · {money(s.expense.amount)} · {formatDate(s.expense.date)}</>
                ) : (
                  <>Invoice <strong>{s.invoice.invoice_number}</strong> · {s.invoice.client_name}</>
                )}
                <span className="block text-xs text-neutral-500">{s.reason}</span>
              </div>
              <button
                disabled={props.disabled}
                className={primary}
                onClick={() =>
                  s.kind === "record_payment" ? props.onRecordAndMatch(s.invoice.id)
                  : s.kind === "already_paid" ? props.onMatchInvoice(s.invoice.id)
                  : props.onMatchExpense(s.expense.id)
                }
              >
                {props.busy ? "Saving…" : s.kind === "record_payment" ? "Record payment & match" : "Match"}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2 sm:items-center border-t border-neutral-100 dark:border-neutral-800 pt-3">
        {row.direction === "out" ? (
          <>
            <label className="sr-only" htmlFor={`cat-${row.id}`}>Category</label>
            <select id={`cat-${row.id}`} value={category} onChange={(e) => setCategory(e.target.value)} className={`${field} py-1.5 text-xs`}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <button disabled={props.disabled} onClick={() => props.onCreateExpense(category)} className={secondary}>Create expense</button>
          </>
        ) : (
          <>
            <label className="sr-only" htmlFor={`inv-${row.id}`}>Invoice</label>
            <select id={`inv-${row.id}`} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className={`${field} py-1.5 text-xs sm:max-w-xs`}>
              <option value="">Choose an unpaid invoice…</option>
              {props.openInvoices.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
            </select>
            <button disabled={props.disabled || !invoiceId} onClick={() => props.onRecordAndMatch(invoiceId)} className={secondary}>Record payment</button>
          </>
        )}
        <button
          disabled={props.disabled}
          onClick={props.onIgnore}
          title="For transfers between your own accounts, money you've taken out, loans or anything that isn't income or a business cost"
          className={`${secondary} sm:ml-auto`}
        >
          Not business / transfer
        </button>
      </div>
      {props.error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{props.error}</p>}
    </li>
  );
}
