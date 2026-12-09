"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatCurrency } from "@/lib/utils";
import type { AccountsSummary, Basis } from "@/lib/accounts/summary";
import { costsByTreatment, ukTaxYear } from "@/lib/accounts/summary";
import { estimateCompany, estimateSoleTrader } from "@/lib/accounts/tax";
import type { TaxYearRates } from "@/config/tax-rates";
import MetricCard from "@/components/dashboard/MetricCard";

interface Props {
  from: string;
  to: string;
  basis: Basis;
  summary: AccountsSummary;
  checks: { reviewWaiting: number; missingReceipts: number; unpaidInvoices: number; draftInvoices: number; unreconciled: number };
  rates: TaxYearRates;
  businessType: "sole_trader" | "limited_company" | null;
  booksLockedUntil: string | null;
  canManageBooks: boolean;
  canExport: boolean;
  orgName: string;
}

const card = "bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800";
const input =
  "w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-950 dark:text-neutral-50 focus:outline-none focus:ring-2 focus:ring-neutral-950/20 dark:focus:ring-neutral-50/20";

function presets() {
  const now = new Date();
  const ty = ukTaxYear(now);
  const lastTy = ukTaxYear(new Date(Number(ty.from.slice(0, 4)), 3, 1));
  const y = now.getFullYear();
  return [
    { key: "ty", label: `This tax year (${ty.label})`, from: ty.from, to: ty.to },
    { key: "lty", label: `Last tax year (${lastTy.label})`, from: lastTy.from, to: lastTy.to },
    { key: "cy", label: `${y} (calendar year)`, from: `${y}-01-01`, to: `${y}-12-31` },
    { key: "lcy", label: `${y - 1} (calendar year)`, from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

const fmtDay = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function AccountsView(props: Props) {
  const { from, to, basis, summary: s, checks, rates } = props;
  const router = useRouter();
  const cur = s.currency;
  const money = (n: number) => formatCurrency(n, cur);
  const list = presets();
  const activePreset = list.find((p) => p.from === from && p.to === to)?.key ?? "custom";
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);

  function go(next: { from?: string; to?: string; basis?: Basis }) {
    const q = new URLSearchParams({ from: next.from ?? from, to: next.to ?? to, basis: next.basis ?? basis });
    router.push(`/accounts?${q}`);
  }

  // --- tax estimate inputs (local only; nothing here is saved except business type)
  const [businessType, setBusinessType] = useState(props.businessType ?? "sole_trader");
  const [savingType, setSavingType] = useState(false);
  const [otherIncome, setOtherIncome] = useState("");
  const [adjustments, setAdjustments] = useState("");
  const [salary, setSalary] = useState("");
  const [dividends, setDividends] = useState("");
  const [allowMeals, setAllowMeals] = useState(false);

  const num = (v: string) => {
    const n = parseFloat(v.replace(/[£,\s]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };
  const treatment = costsByTreatment(s);
  const taxProfit = s.profit + (allowMeals ? 0 : treatment.review);

  const estimate = useMemo(() => {
    if (businessType === "limited_company") {
      return { kind: "company" as const, ...estimateCompany({ profit: taxProfit, adjustments: num(adjustments), directorSalary: num(salary), dividends: num(dividends) }, rates) };
    }
    return { kind: "sole" as const, ...estimateSoleTrader({ profit: taxProfit, otherIncome: num(otherIncome), adjustments: num(adjustments) }, rates) };
  }, [businessType, taxProfit, adjustments, salary, dividends, otherIncome, rates]);

  async function saveBusinessType(v: "sole_trader" | "limited_company") {
    setBusinessType(v);
    if (!props.canManageBooks) return;
    setSavingType(true);
    await fetch("/api/accounts/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ business_type: v }),
    });
    setSavingType(false);
  }

  // --- period lock
  const [lockDate, setLockDate] = useState(props.booksLockedUntil ?? "");
  const [lockBusy, setLockBusy] = useState(false);
  const [lockMsg, setLockMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function saveLock(value: string | null) {
    if (value && !confirm(`Close the books up to ${fmtDay(value)}? Nothing dated on or before then can be added, changed or deleted until you reopen it.`)) return;
    setLockBusy(true);
    setLockMsg(null);
    const res = await fetch("/api/accounts/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ books_locked_until: value }),
    });
    const body = await res.json().catch(() => null);
    setLockBusy(false);
    if (!res.ok) {
      setLockMsg({ ok: false, text: body?.error ?? "Couldn't save." });
      return;
    }
    setLockDate(value ?? "");
    setLockMsg({ ok: true, text: value ? `Books closed up to ${fmtDay(value)}.` : "Period reopened." });
    router.refresh();
  }

  const [includePdfs, setIncludePdfs] = useState(true);
  const packUrl = `/api/exports/year-end?${new URLSearchParams({ from, to, basis, pdfs: includePdfs ? "1" : "0" })}`;

  const issues = [
    checks.reviewWaiting > 0 && { text: `${checks.reviewWaiting} scanned receipt${checks.reviewWaiting === 1 ? " is" : "s are"} waiting for review and not counted yet.`, href: "/expenses" },
    checks.missingReceipts > 0 && { text: `${checks.missingReceipts} expense${checks.missingReceipts === 1 ? " has" : "s have"} no receipt attached.`, href: "/expenses" },
    checks.unpaidInvoices > 0 && { text: `${checks.unpaidInvoices} invoice${checks.unpaidInvoices === 1 ? " is" : "s are"} unpaid${basis === "cash" ? " (not counted on the cash basis until paid)" : ""}.`, href: "/invoices" },
    checks.unreconciled > 0 && { text: `${checks.unreconciled} bank transaction${checks.unreconciled === 1 ? " hasn't" : "s haven't"} been reconciled.`, href: "/accounts/reconcile" },
    checks.draftInvoices > 0 && { text: `${checks.draftInvoices} draft invoice${checks.draftInvoices === 1 ? "" : "s"} in this period ${checks.draftInvoices === 1 ? "isn't" : "aren't"} counted.`, href: "/invoices" },
    s.excluded.invoices + s.excluded.expenses + s.excluded.payments > 0 && {
      text: `Items in other currencies aren't converted and are left out (${s.excluded.invoices + s.excluded.payments} sales, ${s.excluded.expenses} expenses).`,
      href: null,
    },
  ].filter(Boolean) as { text: string; href: string | null }[];

  return (
    <div className="space-y-5 max-w-6xl">
      {/* Disclaimer */}
      <div role="note" className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
        <strong>Estimates only.</strong> These figures come from what&apos;s recorded in Invoyr and use simplified tax rules.
        They aren&apos;t a tax return or financial advice — always have them checked by a qualified accountant before
        filing anything with HMRC or Companies House.
      </div>

      {/* Period + basis */}
      <div className={`${card} p-4 flex flex-col lg:flex-row lg:items-end gap-3`}>
        <div className="space-y-1.5 lg:w-64">
          <label htmlFor="period" className="text-xs font-medium text-neutral-500">Period</label>
          <select
            id="period"
            value={activePreset}
            onChange={(e) => {
              const p = list.find((x) => x.key === e.target.value);
              if (p) go({ from: p.from, to: p.to });
            }}
            className={input}
          >
            {list.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            <option value="custom">Custom dates</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:flex lg:items-end">
          <div className="space-y-1.5">
            <label htmlFor="from" className="text-xs font-medium text-neutral-500">From</label>
            <input id="from" type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={input} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="to" className="text-xs font-medium text-neutral-500">To</label>
            <input id="to" type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} className={input} />
          </div>
          <button
            onClick={() => customFrom && customTo && customFrom <= customTo && go({ from: customFrom, to: customTo })}
            className="col-span-2 lg:col-span-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            Apply
          </button>
        </div>
        <div className="lg:ml-auto space-y-1.5">
          <span className="text-xs font-medium text-neutral-500 block">Count income by</span>
          <div role="radiogroup" aria-label="Accounting basis" className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5">
            {(["accruals", "cash"] as const).map((b) => (
              <button
                key={b}
                role="radio"
                aria-checked={basis === b}
                onClick={() => go({ basis: b })}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${basis === b ? "bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950" : "text-neutral-600 dark:text-neutral-300"}`}
              >
                {b === "accruals" ? "Invoice date" : "Money received"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {issues.length > 0 && (
        <div className={`${card} p-4`}>
          <h2 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50 mb-2">Before you rely on these numbers</h2>
          <ul className="space-y-1 text-sm text-neutral-600 dark:text-neutral-300 list-disc pl-5">
            {issues.map((i) => (
              <li key={i.text}>
                {i.text}{" "}
                {i.href && <Link href={i.href} className="underline text-neutral-900 dark:text-neutral-100">Review</Link>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Headline figures */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard title={s.vatRegistered ? "Income (ex VAT)" : "Income"} value={money(s.vatRegistered ? s.income.net : s.income.gross)} subtitle={basis === "cash" ? "money received" : "invoiced"} />
        <MetricCard title="Expenses" value={money(s.expenses.cost)} subtitle={s.vatRegistered ? "ex reclaimable VAT" : "including VAT"} />
        <MetricCard title="Profit before tax" value={money(s.profit)} subtitle={`${fmtDay(from)} – ${fmtDay(to)}`} />
        {s.vatRegistered ? (
          <MetricCard title={s.vatReturn.box5 >= 0 ? "VAT to pay" : "VAT to reclaim"} value={money(Math.abs(s.vatReturn.box5))} subtitle="estimate for the period" />
        ) : (
          <MetricCard title="VAT" value="Not registered" subtitle={`threshold ${money(rates.vatThreshold)} a year`} />
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
        {/* Expenses by heading */}
        <section className={`${card} xl:col-span-3 overflow-hidden`} aria-labelledby="exp-h">
          <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800">
            <h2 id="exp-h" className="font-semibold text-neutral-950 dark:text-neutral-50">Expenses by HMRC heading</h2>
            <p className="text-xs text-neutral-500 mt-0.5">Lined up with the self-employment return (SA103F). Approved expenses only.</p>
          </div>
          {s.expenses.byCategory.length === 0 ? (
            <p className="px-5 py-10 text-sm text-neutral-500 text-center">
              No approved expenses in this period. <Link href="/expenses" className="underline">Add or scan some</Link>.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[34rem]">
                <thead>
                  <tr className="border-b border-neutral-100 dark:border-neutral-800 text-xs uppercase tracking-wide text-neutral-500">
                    <th className="text-left font-medium px-5 py-2.5">Category</th>
                    <th className="text-left font-medium px-3 py-2.5">Box</th>
                    <th className="text-right font-medium px-3 py-2.5">Net</th>
                    <th className="text-right font-medium px-3 py-2.5">VAT</th>
                    <th className="text-right font-medium px-5 py-2.5">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {s.expenses.byCategory.map((r) => (
                    <tr key={r.category}>
                      <td className="px-5 py-2.5">
                        <div className="text-neutral-900 dark:text-neutral-100">{r.info.label} <span className="text-neutral-400">· {r.count}</span></div>
                        <div className="text-xs text-neutral-500">
                          {r.info.hmrc}
                          {r.info.tax === "review" && " · usually not tax-deductible"}
                          {r.info.tax === "capital" && " · claimed as capital allowances"}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-neutral-500">{r.info.box ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{money(r.net)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-neutral-500">{money(r.vat)}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums font-medium">{money(r.cost)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="px-5 py-2.5">Total</td>
                    <td />
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(s.expenses.net)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(s.expenses.vat)}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{money(s.expenses.cost)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* VAT return */}
        <section className={`${card} xl:col-span-2 p-5`} aria-labelledby="vat-h">
          <h2 id="vat-h" className="font-semibold text-neutral-950 dark:text-neutral-50">VAT return estimate</h2>
          {s.vatRegistered ? (
            <>
              <p className="text-xs text-neutral-500 mt-0.5 mb-3">
                {basis === "cash" ? "Cash accounting: VAT on money received." : "Standard accounting: VAT by invoice date."} Use the period of your VAT quarter.
              </p>
              <dl className="text-sm divide-y divide-neutral-100 dark:divide-neutral-800">
                {[
                  ["1", "VAT due on sales", money(s.vatReturn.box1)],
                  ["4", "VAT reclaimed on purchases", money(s.vatReturn.box4)],
                  ["5", s.vatReturn.box5 >= 0 ? "Net VAT to pay" : "Net VAT to reclaim", money(Math.abs(s.vatReturn.box5))],
                  ["6", "Total sales ex VAT", money(s.vatReturn.box6)],
                  ["7", "Total purchases ex VAT", money(s.vatReturn.box7)],
                ].map(([box, label, value]) => (
                  <div key={box} className="flex items-center justify-between py-2 gap-3">
                    <dt className="text-neutral-600 dark:text-neutral-300"><span className="inline-block w-12 text-neutral-400">Box {box}</span>{label}</dt>
                    <dd className={`tabular-nums ${box === "5" ? "font-semibold" : ""}`}>{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-neutral-400 mt-3">Boxes 2, 8 and 9 (EU goods) are £0. Assumes reclaimable VAT on every expense with VAT entered.</p>
            </>
          ) : (
            <p className="text-sm text-neutral-500 mt-2">
              The business isn&apos;t set as VAT registered (Settings → Company). You must register once taxable turnover
              goes over {money(rates.vatThreshold)} in any 12 months.
            </p>
          )}
        </section>
      </div>

      {/* Tax estimate */}
      <section className={`${card} p-5 space-y-4`} aria-labelledby="tax-h">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 id="tax-h" className="font-semibold text-neutral-950 dark:text-neutral-50">Tax estimate</h2>
            <p className="text-xs text-neutral-500">
              {rates.label} rates · England, Wales &amp; Northern Ireland (Scottish income tax differs) · nothing you type here is saved
            </p>
          </div>
          <div role="radiogroup" aria-label="Business type" className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 self-start">
            {([["sole_trader", "Sole trader"], ["limited_company", "Limited company"]] as const).map(([v, label]) => (
              <button
                key={v}
                role="radio"
                aria-checked={businessType === v}
                onClick={() => saveBusinessType(v)}
                disabled={savingType}
                className={`px-3 py-1.5 text-sm rounded-md ${businessType === v ? "bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950" : "text-neutral-600 dark:text-neutral-300"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-neutral-600 dark:text-neutral-300">Profit from Invoyr records</span>
              <span className="tabular-nums font-medium">{money(s.profit)}</span>
            </div>
            {treatment.review > 0 && (
              <label className="flex items-start gap-2 text-sm text-neutral-600 dark:text-neutral-300">
                <input type="checkbox" checked={allowMeals} onChange={(e) => setAllowMeals(e.target.checked)} className="mt-1" />
                <span>
                  Treat meals &amp; entertainment ({money(treatment.review)}) as deductible.{" "}
                  <span className="text-neutral-400">Client entertainment usually isn&apos;t; staff events and travel meals can be.</span>
                </span>
              </label>
            )}
            {businessType === "sole_trader" ? (
              <Field id="other" label="Other taxable income this year" hint="Salary from a job, rental profit, pension — so the right tax bands apply." value={otherIncome} onChange={setOtherIncome} />
            ) : (
              <>
                <Field id="salary" label="Director's salary (already in staff costs)" hint="Used only to work out the director's personal tax." value={salary} onChange={setSalary} />
                <Field id="div" label="Dividends taken" hint="Paid from profit after corporation tax." value={dividends} onChange={setDividends} />
              </>
            )}
            <Field id="adj" label="Adjustments" hint="Add back costs that aren't allowable (e.g. fines), or enter a minus figure for extra allowances." value={adjustments} onChange={setAdjustments} />
          </div>

          <dl className="rounded-xl bg-neutral-50 dark:bg-neutral-800/50 p-4 text-sm space-y-2 self-start">
            {estimate.kind === "sole" ? (
              <>
                <Row label="Taxable profit" value={money(estimate.taxableProfit)} />
                <Row label={`Income tax (personal allowance ${money(estimate.personalAllowance)})`} value={money(estimate.incomeTax)} />
                <Row label="Class 4 National Insurance" value={money(estimate.class4)} />
                <Row label="Estimated tax bill" value={money(estimate.total)} strong />
                {num(otherIncome) > 0 && <p className="text-xs text-neutral-500">Of the income tax, about {money(estimate.incomeTaxOnBusiness)} is due to the business profit.</p>}
                <p className="text-xs text-neutral-500">Self Assessment is due by 31 January after the tax year ends. If your bill is over £1,000 you may also need to make payments on account.</p>
              </>
            ) : (
              <>
                <Row label="Taxable profit" value={money(estimate.taxableProfit)} />
                <Row label="Corporation tax" value={money(estimate.corporationTax)} strong />
                <Row label="Profit after tax (available for dividends)" value={money(estimate.profitAfterTax)} />
                {(num(salary) > 0 || num(dividends) > 0) && (
                  <>
                    <Row label="Director's personal tax" value={money(estimate.personalTax)} />
                    <Row label="…of which dividend tax" value={money(estimate.dividendTax)} />
                  </>
                )}
                {estimate.dividendsExceedProfit && (
                  <p className="text-xs text-red-600 dark:text-red-400">Dividends are more than the profit available — a company can only pay dividends out of profits.</p>
                )}
                <p className="text-xs text-neutral-500">Assumes a 12-month accounting period and no associated companies. Corporation tax is due 9 months and 1 day after the year end.</p>
              </>
            )}
          </dl>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Year-end pack */}
        {props.canExport && (
          <section className={`${card} p-5 space-y-3`} aria-labelledby="pack-h">
            <h2 id="pack-h" className="font-semibold text-neutral-950 dark:text-neutral-50">Year-end pack</h2>
            <p className="text-sm text-neutral-500">
              One ZIP for {fmtDay(from)} – {fmtDay(to)}: invoices (spreadsheet and PDFs), payments, credit notes,
              expenses with their HMRC headings, every receipt renamed by date, supplier and amount, and this summary.
            </p>
            <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
              <input type="checkbox" checked={includePdfs} onChange={(e) => setIncludePdfs(e.target.checked)} />
              Include invoice PDFs (slower for big years)
            </label>
            <a
              href={packUrl}
              className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200"
            >
              Download year-end pack
            </a>
          </section>
        )}

        {/* Close the books */}
        <section className={`${card} p-5 space-y-3`} aria-labelledby="lock-h">
          <h2 id="lock-h" className="font-semibold text-neutral-950 dark:text-neutral-50">Close the books</h2>
          <p className="text-sm text-neutral-500">
            Once a period is filed, lock it so nothing dated on or before that day can be added, changed or deleted —
            payments can still be recorded against old invoices.
          </p>
          <p className="text-sm">
            {lockDate ? <>Closed up to <strong>{fmtDay(lockDate)}</strong>.</> : "No period is closed."}
          </p>
          {props.canManageBooks ? (
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="space-y-1.5 sm:w-48">
                <label htmlFor="lock" className="text-xs font-medium text-neutral-500">Close up to and including</label>
                <input id="lock" type="date" defaultValue={lockDate || to} max={new Date().toISOString().slice(0, 10)} className={input} />
              </div>
              <button
                disabled={lockBusy}
                onClick={() => {
                  const v = (document.getElementById("lock") as HTMLInputElement | null)?.value;
                  if (v) saveLock(v);
                }}
                className="px-4 py-2 rounded-lg bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium disabled:opacity-50"
              >
                {lockBusy ? "Saving…" : "Close period"}
              </button>
              {lockDate && (
                <button
                  disabled={lockBusy}
                  onClick={() => confirm("Reopen all periods?") && saveLock(null)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium text-neutral-700 dark:text-neutral-300 disabled:opacity-50"
                >
                  Reopen
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-neutral-400">Only the owner, admins, finance and accountants can close periods.</p>
          )}
          {lockMsg && <p className={`text-sm ${lockMsg.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}`} role="status">{lockMsg.text}</p>}
        </section>
      </div>
    </div>
  );
}

function Field({ id, label, hint, value, onChange }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">{label}</label>
      <input id={id} inputMode="decimal" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} className={input} />
      <p className="text-xs text-neutral-400">{hint}</p>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold text-base pt-1 border-t border-neutral-200 dark:border-neutral-700" : ""}`}>
      <dt className="text-neutral-600 dark:text-neutral-300">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
