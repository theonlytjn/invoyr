"use client";

import { useState, useRef, useEffect } from "react";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Expense, ExpenseWithClient, Client } from "@/lib/supabase/types";
import type { ExpenseCategory } from "@/lib/supabase/types";
import ExpenseCategoryBadge from "./ExpenseCategoryBadge";
import ExpenseModal from "./ExpenseModal";
import { EXPENSE_CATEGORIES } from "./expense-config";
import { PlusIcon, PencilIcon, TrashIcon, AttachmentIcon } from "@/components/icons";
import MetricCard from "@/components/dashboard/MetricCard";
import BankImportModal from "./BankImportModal";
import ScanReceiptsModal from "./ScanReceiptsModal";
import ReviewQueue from "./ReviewQueue";
import { BulkActionBar, BulkDeleteDialog, RowCheckbox } from "@/components/ui";
import BulkEditExpensesModal from "./BulkEditExpensesModal";
import { useRowSelection } from "@/hooks/useRowSelection";
import { MAX_BULK_IDS, selectAllAddition } from "@/lib/bulk-actions";

const PERIODS = [
  { value: "all",           label: "All time" },
  { value: "this_month",    label: "This month" },
  { value: "last_month",    label: "Last month" },
  { value: "last_3_months", label: "Last 3 months" },
  { value: "this_year",     label: "This year" },
];

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function periodToDates(period: string): { from?: string; to?: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();

  if (period === "this_month") {
    return {
      from: new Date(y, m, 1).toISOString().slice(0, 10),
      to: new Date(y, m + 1, 0).toISOString().slice(0, 10),
    };
  }
  if (period === "last_month") {
    return {
      from: new Date(y, m - 1, 1).toISOString().slice(0, 10),
      to: new Date(y, m, 0).toISOString().slice(0, 10),
    };
  }
  if (period === "last_3_months") {
    return {
      from: new Date(y, m - 3, 1).toISOString().slice(0, 10),
      to: new Date(y, m + 1, 0).toISOString().slice(0, 10),
    };
  }
  if (period === "this_year") {
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  return {};
}

interface Props {
  initialExpenses: ExpenseWithClient[];
  clients: Pick<Client, "id" | "name" | "company_name">[];
  orgId: string;
  orgCurrency: string;
  canImportBank?: boolean;
  /** Scanned receipts waiting for approval. */
  initialReview?: ExpenseWithClient[];
  canScan?: boolean;
}

export default function ExpensesList({ initialExpenses, clients, orgId, orgCurrency, canImportBank = false, initialReview = [], canScan = false }: Props) {
  const [expenses, setExpenses] = useState<ExpenseWithClient[]>(initialExpenses);
  const [review, setReview] = useState<ExpenseWithClient[]>(initialReview);

  async function fetchReview() {
    const res = await fetch("/api/expenses?status=review");
    const body = await res.json().catch(() => null);
    setReview(body?.expenses ?? []);
  }
  const [period, setPeriod] = useState("this_month");
  const [category, setCategory] = useState("all");
  const [loading, setLoading] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo,   setCustomTo]   = useState("");

  const selection = useRowSelection();
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const [periodOpen,   setPeriodOpen]   = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [showDates,    setShowDates]    = useState(false);
  const periodRef   = useRef<HTMLDivElement>(null);
  const categoryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (periodRef.current && !periodRef.current.contains(e.target as Node))   setPeriodOpen(false);
      if (categoryRef.current && !categoryRef.current.contains(e.target as Node)) setCategoryOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  async function fetchExpenses(
    newPeriod = period,
    newCategory = category,
    overrideFrom?: string,
    overrideTo?: string,
  ) {
    setLoading(true);
    const { from, to } = newPeriod === "custom"
      ? { from: overrideFrom ?? customFrom, to: overrideTo ?? customTo }
      : periodToDates(newPeriod);
    const params = new URLSearchParams();
    params.set("status", "approved");
    if (newCategory !== "all") params.set("category", newCategory);
    if (from) params.set("from", from);
    if (to)   params.set("to", `${to}T23:59:59`);

    const res = await fetch(`/api/expenses?${params}`);
    const body = await res.json();
    setExpenses(body.expenses ?? []);
    // The selection refers to the rows it was made against. This list replaces its
    // rows wholesale on every filter change, so a surviving selection would leave
    // the bar counting ids that are no longer on screen — and `selectedIds`, which
    // is derived from the visible rows, could then be empty while the bar still
    // said "3 selected", making Delete POST `{ ids: [] }`.
    clearSelection();
    setLoading(false);
  }

  function handlePeriodChange(p: string) {
    setPeriod(p);
    if (p !== "custom") fetchExpenses(p, category);
  }

  function handleCategoryChange(c: string) {
    setCategory(c);
    fetchExpenses(period, c);
  }

  function handleCustomFrom(val: string) {
    setCustomFrom(val);
    if (val || customTo) fetchExpenses("custom", category, val, customTo);
  }

  function handleCustomTo(val: string) {
    setCustomTo(val);
    if (customFrom || val) fetchExpenses("custom", category, customFrom, val);
  }

  function handleSave(saved: Expense) {
    if (saved.status === "review") {
      setReview((prev) => prev.map((e) => (e.id === saved.id ? { ...e, ...saved } : e)));
      return;
    }
    if (review.some((e) => e.id === saved.id)) {
      // Approved from the review list: it now belongs in the main list.
      setReview((prev) => prev.filter((e) => e.id !== saved.id));
      fetchExpenses();
      return;
    }
    setExpenses((prev) => {
      const idx = prev.findIndex((e) => e.id === saved.id);
      const withClient = { ...saved, clients: prev[idx]?.clients ?? null } as ExpenseWithClient;
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = withClient;
        return next;
      }
      return [withClient, ...prev];
    });
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this expense?")) return;
    setDeletingId(id);
    const res = await fetch(`/api/expenses/${id}`, { method: "DELETE" });
    setDeletingId(null);

    // The route applies the same eligibility rule as bulk delete and answers 409
    // with the reason (e.g. a billed expense). Say so rather than dropping the row
    // from the list as though it had been deleted.
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      showToast(body?.error ?? "Could not delete this expense.");
      return;
    }

    setExpenses((prev) => prev.filter((e) => e.id !== id));
  }

  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const billableTotal = expenses.filter((e) => e.is_billable && !e.invoiced_at).reduce((s, e) => s + Number(e.amount), 0);
  const topCurrency = expenses[0]?.currency ?? orgCurrency;

  const visibleIds = expenses.map((e) => e.id);
  const selectedIds = visibleIds.filter((id) => selection.isSelected(id));

  // "Select all" is bounded by the same cap the bulk routes enforce. None of these
  // lists paginate, so on a large org an uncapped select-all would build a request
  // the server rejects with a bare "Invalid request" and no explanation. The cap
  // is measured against the whole selection, not just the visible rows: toggleAll
  // unions, and a selection survives a change of search, so selecting all under
  // one search and then all under another would otherwise reach twice the cap.
  const [selectAllCapped, setSelectAllCapped] = useState(false);
  const selectableIds = visibleIds.slice(0, MAX_BULK_IDS);
  const selectionNote =
    selectAllCapped && selection.count >= MAX_BULK_IDS ? `Maximum ${MAX_BULK_IDS} per action` : undefined;

  function handleSelectAll() {
    if (selection.allSelected(selectableIds)) {
      setSelectAllCapped(false);
      selection.toggleAll(selectableIds);
      return;
    }

    const { add, capped } = selectAllAddition(
      visibleIds,
      selection.isSelected,
      selection.count,
      MAX_BULK_IDS
    );
    setSelectAllCapped(capped);
    selection.toggleAll(add);
  }

  function clearSelection() {
    setSelectAllCapped(false);
    selection.clear();
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-end gap-2">
        {canScan && <ScanReceiptsModal onDone={fetchReview} />}
        {canImportBank && <BankImportModal onImported={() => fetchExpenses()} />}
        <button
          onClick={() => { setEditing(null); setModalOpen(true); }}
          className="hidden lg:inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors"
        >
          <PlusIcon size={16} /> New expense
        </button>
      </div>

      <ReviewQueue
        items={review}
        onEdit={(e) => { setEditing(e); setModalOpen(true); }}
        onChanged={() => { fetchReview(); fetchExpenses(); }}
        onToast={showToast}
      />

      {/* Summary cards */}
      {(() => {
        const periodLabel = period === "custom"
          ? (customFrom || customTo)
            ? `${customFrom || "Start"} – ${customTo || "Today"}`
            : "Custom range"
          : (PERIODS.find((p) => p.value === period)?.label ?? "This month");
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            <MetricCard
              title="Total expenses"
              value={formatCurrency(total, topCurrency)}
              subtitle={periodLabel}
            />
            <MetricCard
              title="Unbilled billable"
              value={formatCurrency(billableTotal, topCurrency)}
              subtitle="ready to invoice"
            />
            <div className="hidden sm:block">
              <MetricCard
                title="Expenses logged"
                value={String(expenses.length)}
                subtitle={periodLabel}
              />
            </div>
          </div>
        );
      })()}

      {/* Filters */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Period dropdown */}
        <div ref={periodRef} className="relative">
          <button
            onClick={() => { setPeriodOpen((o) => !o); setCategoryOpen(false); }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-500 transition-colors"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 text-neutral-400">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            {period === "custom"
              ? customFrom && customTo
                ? `${fmtDate(customFrom)} – ${fmtDate(customTo)}`
                : customFrom ? `From ${fmtDate(customFrom)}` : customTo ? `To ${fmtDate(customTo)}` : "Custom"
              : (PERIODS.find((p) => p.value === period)?.label ?? "All time")}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className={`w-3 h-3 text-neutral-400 transition-transform ${periodOpen ? "rotate-180" : ""}`}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {periodOpen && (
            <div className="absolute left-0 top-full mt-1.5 z-30 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-lg min-w-[180px] py-1 overflow-hidden">
              {PERIODS.map((p) => (
                <button
                  key={p.value}
                  onClick={() => { handlePeriodChange(p.value); setShowDates(false); setPeriodOpen(false); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
                >
                  <span className="w-3.5 h-3.5 shrink-0">
                    {period === p.value && period !== "custom" && (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="text-neutral-950 dark:text-neutral-50">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>
                  {p.label}
                </button>
              ))}

              <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

              <button
                onClick={() => { handlePeriodChange("custom"); setShowDates(true); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
              >
                <span className="w-3.5 h-3.5 shrink-0">
                  {period === "custom" && (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="text-neutral-950 dark:text-neutral-50">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </span>
                Custom range
              </button>

              {(showDates || period === "custom") && (
                <div className="px-3 pb-3 pt-1 space-y-2">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-neutral-400">From</label>
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => handleCustomFrom(e.target.value)}
                      max={customTo || undefined}
                      className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-2.5 py-1.5 text-xs text-neutral-950 dark:text-neutral-50 focus:outline-none focus:ring-1 focus:ring-neutral-950 dark:focus:ring-neutral-50"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-neutral-400">To</label>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => handleCustomTo(e.target.value)}
                      min={customFrom || undefined}
                      className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-2.5 py-1.5 text-xs text-neutral-950 dark:text-neutral-50 focus:outline-none focus:ring-1 focus:ring-neutral-950 dark:focus:ring-neutral-50"
                    />
                  </div>
                  {(customFrom || customTo) && (
                    <button
                      onClick={() => { setCustomFrom(""); setCustomTo(""); handlePeriodChange("all"); setShowDates(false); setPeriodOpen(false); }}
                      className="text-xs text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-300 transition-colors"
                    >
                      Clear range
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Category dropdown */}
        <div ref={categoryRef} className="relative">
          <button
            onClick={() => { setCategoryOpen((o) => !o); setPeriodOpen(false); }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-500 transition-colors"
          >
            {category === "all"
              ? "All categories"
              : (EXPENSE_CATEGORIES.find((c) => c.value === category)?.label ?? "Category")}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className={`w-3 h-3 text-neutral-400 transition-transform ${categoryOpen ? "rotate-180" : ""}`}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {categoryOpen && (
            <div className="absolute left-0 top-full mt-1.5 z-30 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-lg min-w-[200px] py-1 overflow-hidden">
              {[{ value: "all", label: "All categories" }, ...EXPENSE_CATEGORIES].map((c) => (
                <button
                  key={c.value}
                  onClick={() => { handleCategoryChange(c.value); setCategoryOpen(false); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
                >
                  <span className="w-3.5 h-3.5 shrink-0">
                    {category === c.value && (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="text-neutral-950 dark:text-neutral-50">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="py-16 text-center text-sm text-neutral-400">Loading…</div>
      ) : expenses.length === 0 ? (
        <div className="py-20 text-center">
          <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">No expenses found</p>
          <p className="text-sm text-neutral-400 mb-4">Add your first expense to start tracking costs.</p>
          <button
            onClick={() => { setEditing(null); setModalOpen(true); }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors"
          >
            <PlusIcon size={16} /> Add expense
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <BulkActionBar count={selection.count} onClear={clearSelection} note={selectionNote}>
            <button
              onClick={() => setBulkEditOpen(true)}
              className="px-3 py-1.5 bg-neutral-800 dark:bg-neutral-700 text-white font-medium rounded-lg hover:bg-neutral-700 dark:hover:bg-neutral-600 transition-colors"
            >
              Edit
            </button>
            <button
              onClick={() => setBulkDeleteOpen(true)}
              className="px-3 py-1.5 bg-neutral-800 dark:bg-neutral-700 text-white font-medium rounded-lg hover:bg-red-700 transition-colors"
            >
              Delete
            </button>
          </BulkActionBar>

          <div className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-neutral-100 dark:border-neutral-800">
                  <th className="py-3 pl-4 pr-2 w-8">
                    <RowCheckbox
                      checked={selection.allSelected(selectableIds)}
                      onChange={handleSelectAll}
                      label="Select all"
                    />
                  </th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-neutral-500 uppercase tracking-wide">Date</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-neutral-500 uppercase tracking-wide">Description</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-neutral-500 uppercase tracking-wide hidden sm:table-cell">Category</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-neutral-500 uppercase tracking-wide hidden md:table-cell">Client</th>
                  <th className="text-right px-4 py-3 text-xs font-medium text-neutral-500 uppercase tracking-wide">Amount</th>
                  <th className="px-4 py-3 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {expenses.map((expense) => {
                  const clientName = expense.clients
                    ? (expense.clients.company_name ?? expense.clients.name)
                    : null;
                  return (
                    <tr key={expense.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors">
                      <td className="py-3 pl-4 pr-2">
                        <RowCheckbox
                          checked={selection.isSelected(expense.id)}
                          onChange={() => selection.toggleOne(expense.id)}
                          label={`Select ${expense.title}`}
                        />
                      </td>
                      <td className="px-4 py-3 text-neutral-500 whitespace-nowrap">{formatDate(expense.date)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate max-w-[200px]">{expense.title}</span>
                          {expense.supplier && (
                            <span className="text-xs text-neutral-400 truncate max-w-[120px] hidden md:inline">{expense.supplier}</span>
                          )}
                          {(expense.receipt_path || expense.receipt_url) && (
                            <a href={`/api/expenses/${expense.id}/receipt`} aria-label="View receipt" target="_blank" rel="noopener noreferrer" className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300 shrink-0">
                              <AttachmentIcon size={14} />
                            </a>
                          )}
                          {expense.is_billable && !expense.invoiced_at && (
                            <span className="shrink-0 text-xs font-medium text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 px-1.5 py-0.5 rounded-full">
                              Billable
                            </span>
                          )}
                          {expense.invoiced_at && (
                            <span className="shrink-0 text-xs font-medium text-neutral-500 bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 rounded-full">
                              Invoiced
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden sm:table-cell">
                        <ExpenseCategoryBadge category={expense.category} />
                      </td>
                      <td className="px-4 py-3 text-neutral-500 hidden md:table-cell">
                        {clientName ?? <span className="text-neutral-300 dark:text-neutral-600">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-neutral-950 dark:text-neutral-50 whitespace-nowrap">
                        {formatCurrency(expense.amount, expense.currency)}
                        {Number(expense.vat_amount) > 0 && (
                          <span className="block text-xs font-normal text-neutral-400">
                            inc. VAT {formatCurrency(expense.vat_amount, expense.currency)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 justify-end">
                          <button
                            onClick={() => { setEditing(expense); setModalOpen(true); }}
                            className="p-1.5 rounded text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors"
                          >
                            <PencilIcon size={14} />
                          </button>
                          <button
                            onClick={() => handleDelete(expense.id)}
                            disabled={deletingId === expense.id}
                            className="p-1.5 rounded text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50"
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <ExpenseModal
          orgId={orgId}
          orgCurrency={orgCurrency}
          clients={clients}
          expense={editing}
          open={modalOpen}
          onClose={() => { setModalOpen(false); setEditing(null); }}
          onSave={(saved) => handleSave(saved as ExpenseWithClient)}
        />
      )}

      {/* FAB-style add button for mobile when there are rows */}
      {expenses.length > 0 && (
        <div className="fixed bottom-20 right-4 lg:hidden z-40">
          <button
            onClick={() => { setEditing(null); setModalOpen(true); }}
            className="flex items-center justify-center w-12 h-12 rounded-full bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 shadow-lg"
          >
            <PlusIcon size={22} />
          </button>
        </div>
      )}

      <BulkEditExpensesModal
        open={bulkEditOpen}
        ids={selectedIds}
        clients={clients}
        onCancel={() => setBulkEditOpen(false)}
        onSaved={async (result) => {
          setBulkEditOpen(false);
          clearSelection();
          // This list owns its rows in state, so refetch rather than router.refresh().
          // Every parameter of fetchExpenses defaults to the current filter state,
          // so calling it with no arguments preserves the active period and category.
          await fetchExpenses();
          const succeeded = result.succeeded ?? result.deleted;
          showToast(
            `Updated ${succeeded} expense${succeeded !== 1 ? "s" : ""}` +
              (result.skipped > 0 ? `, ${result.skipped} skipped` : "") +
              "."
          );
        }}
      />

      <BulkDeleteDialog
        open={bulkDeleteOpen}
        endpoint="/api/expenses/bulk/delete"
        ids={selectedIds}
        noun="expense"
        nounPlural="expenses"
        onCancel={() => setBulkDeleteOpen(false)}
        onDeleted={async (result) => {
          setBulkDeleteOpen(false);
          clearSelection();
          // This list owns its rows in state, so refetch rather than router.refresh().
          // Every parameter of fetchExpenses defaults to the current filter state,
          // so calling it with no arguments preserves the active period and category.
          await fetchExpenses();
          const succeeded = result.succeeded ?? result.deleted;
          showToast(
            `Deleted ${succeeded} expense${succeeded !== 1 ? "s" : ""}` +
              (result.skipped > 0 ? `, ${result.skipped} skipped` : "") +
              "."
          );
        }}
      />

      {toast && (
        <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 bg-neutral-950 text-white text-sm font-medium rounded-xl shadow-lg z-50 pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
