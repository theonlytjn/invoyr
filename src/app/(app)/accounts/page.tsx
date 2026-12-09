import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";
import Topbar from "@/components/shell/Topbar";
import AccountsView from "@/components/accounts/AccountsView";
import { loadAccountsData, summariseFor } from "@/lib/accounts/load";
import { ukTaxYear, type Basis } from "@/lib/accounts/summary";
import { ratesFor } from "@/config/tax-rates";

export const metadata: Metadata = { title: "Accounts" };

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);

  if (!role || !roleCanDo(role, "view_reports")) {
    return (
      <div>
        <Topbar title="Accounts" />
        <div className="p-6 text-sm text-neutral-500">
          Ask the account owner for Finance or Accountant access to see the accounts.
        </div>
      </div>
    );
  }

  const sp = await searchParams;
  const taxYear = ukTaxYear();
  const from = isDate(sp.from) ? sp.from : taxYear.from;
  const to = isDate(sp.to) && sp.to >= from ? sp.to : taxYear.to;
  const basis: Basis = sp.basis === "cash" ? "cash" : "accruals";

  const supabase = await createClient();
  const data = await loadAccountsData(supabase, org.id, from, to);
  const summary = summariseFor(org, data, from, to, basis);

  const { count: reviewCount } = await supabase
    .from("expenses")
    .select("id", { count: "exact", head: true })
    .eq("org_id", org.id)
    .eq("status", "review");

  const periodExpenses = data.expenses.filter((e) => e.status === "approved");
  const checks = {
    reviewWaiting: reviewCount ?? 0,
    missingReceipts: periodExpenses.filter((e) => !e.receipt_path && !e.receipt_url).length,
    unpaidInvoices: data.invoices.filter(
      (i) => ["sent", "issued", "overdue", "partial"].includes(i.status) && i.issue_date >= from && i.issue_date <= to
    ).length,
    draftInvoices: data.invoices.filter((i) => i.status === "draft" && i.issue_date >= from && i.issue_date <= to).length,
  };

  return (
    <div>
      <Topbar
        title="Accounts"
        actions={
          <Link
            href="/help/accounts-for-accountants"
            className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
          >
            How this works
          </Link>
        }
      />
      <div className="p-4 sm:p-6">
        <AccountsView
          from={from}
          to={to}
          basis={basis}
          summary={summary}
          checks={checks}
          rates={ratesFor(to)}
          businessType={org.business_type ?? null}
          booksLockedUntil={org.books_locked_until ?? null}
          canManageBooks={roleCanDo(role, "manage_books")}
          canExport={roleCanDo(role, "export_csv")}
          orgName={org.name}
        />
      </div>
    </div>
  );
}
