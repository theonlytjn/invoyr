"use client";

import { useState } from "react";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Expense, ExpenseWithClient } from "@/lib/supabase/types";
import ExpenseCategoryBadge from "./ExpenseCategoryBadge";
import { AttachmentIcon, PencilIcon, TrashIcon } from "@/components/icons";

interface Props {
  items: ExpenseWithClient[];
  onEdit: (expense: Expense) => void;
  onChanged: () => void;
  onToast: (msg: string) => void;
}

/**
 * Scanned receipts waiting for a person to check. They don't count in totals,
 * reports or exports until approved.
 */
export default function ReviewQueue({ items, onEdit, onChanged, onToast }: Props) {
  const [busy, setBusy] = useState<string | null>(null);

  if (items.length === 0) return null;

  async function approve(ids: string[], key: string) {
    setBusy(key);
    const res = await fetch("/api/expenses/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    const body = await res.json().catch(() => null);
    setBusy(null);
    if (!res.ok) {
      onToast(body?.error ?? "Couldn't approve.");
      return;
    }
    const msg =
      `Approved ${body.approved}` +
      (body.skipped ? `. ${body.skipped} still need${body.skipped === 1 ? "s" : ""} an amount.` : ".");
    onToast(msg);
    onChanged();
  }

  async function discard(id: string) {
    if (!confirm("Discard this scanned receipt?")) return;
    setBusy(id);
    const res = await fetch(`/api/expenses/${id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      onToast(body?.error ?? "Couldn't discard.");
      return;
    }
    onChanged();
  }

  return (
    <section
      aria-labelledby="review-heading"
      className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-amber-200 dark:border-amber-900">
        <div>
          <h2 id="review-heading" className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            To review ({items.length})
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Read from your receipts. Check the category, amount and VAT, then approve.
          </p>
        </div>
        <button
          onClick={() => approve(items.map((i) => i.id), "all")}
          disabled={busy !== null}
          className="px-3 py-1.5 rounded-lg bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium disabled:opacity-50"
        >
          {busy === "all" ? "Approving…" : "Approve all"}
        </button>
      </div>
      <ul className="divide-y divide-amber-100 dark:divide-amber-900/60">
        {items.map((e) => (
          <li key={e.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 bg-white/70 dark:bg-neutral-900/60">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm text-neutral-900 dark:text-neutral-100 truncate max-w-[260px]">
                  {e.supplier ? `${e.supplier} — ${e.title}` : e.title}
                </span>
                <ExpenseCategoryBadge category={e.category} />
                {(e.receipt_path || e.receipt_url) && (
                  <a
                    href={`/api/expenses/${e.id}/receipt`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  >
                    <AttachmentIcon size={12} /> Receipt
                  </a>
                )}
              </div>
              <p className="text-xs text-neutral-500 mt-0.5">
                {formatDate(e.date)}
                {Number(e.vat_amount) > 0 && ` · VAT ${formatCurrency(e.vat_amount, e.currency)}`}
              </p>
              {e.scan_notes && <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">{e.scan_notes}</p>}
            </div>
            <div className="flex items-center gap-2 sm:justify-end">
              <span className={`text-sm font-semibold whitespace-nowrap ${Number(e.amount) > 0 ? "text-neutral-950 dark:text-neutral-50" : "text-red-600 dark:text-red-400"}`}>
                {Number(e.amount) > 0 ? formatCurrency(e.amount, e.currency) : "No amount"}
              </span>
              <button
                onClick={() => onEdit(e)}
                aria-label={`Edit ${e.title}`}
                className="p-1.5 rounded text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <PencilIcon size={14} />
              </button>
              <button
                onClick={() => discard(e.id)}
                disabled={busy !== null}
                aria-label={`Discard ${e.title}`}
                className="p-1.5 rounded text-neutral-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
              >
                <TrashIcon size={14} />
              </button>
              <button
                onClick={() => approve([e.id], e.id)}
                disabled={busy !== null || !(Number(e.amount) > 0)}
                className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-600 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-40"
              >
                {busy === e.id ? "…" : "Approve"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
