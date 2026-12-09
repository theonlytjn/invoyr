"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  DashboardIcon,
  InvoiceIcon,
  EstimateIcon,
  UsersIcon,
  CreditCardIcon,
  AnalyticsIcon,
  SettingsIcon,
  LogOutIcon,
  PlusIcon,
  LockIcon,
  ExpenseIcon,
  RecurringIcon,
  AccountsIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { useSignOut } from "@/hooks/useSignOut";
import type { Organisation } from "@/lib/supabase/types";
import { canAccess, type Feature } from "@/config/plans";
import OrgSwitcher from "./OrgSwitcher";

const NAV_ITEMS: { href: string; label: string; icon: React.ComponentType<{ size?: number; className?: string }>; requires?: Feature }[] = [
  { href: "/dashboard", label: "Overview", icon: DashboardIcon },
  { href: "/invoices", label: "Invoices", icon: InvoiceIcon },
  { href: "/invoices/recurring", label: "Recurring", icon: RecurringIcon, requires: "recurring_invoices" },
  { href: "/estimates", label: "Estimates", icon: EstimateIcon },
  { href: "/clients", label: "Clients", icon: UsersIcon },
  { href: "/payments", label: "Payments", icon: CreditCardIcon },
  { href: "/expenses", label: "Expenses", icon: ExpenseIcon },
  { href: "/accounts", label: "Accounts", icon: AccountsIcon },
  { href: "/reports", label: "Reports", icon: AnalyticsIcon, requires: "advanced_reports" },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
];

interface Props {
  org: Organisation | null;
  orgs: Organisation[];
  userEmail: string;
  plan?: string | null;
  trialDaysLeft?: number | null;
  isAdmin?: boolean;
}

export default function Sidebar({ org, orgs, userEmail, plan, trialDaysLeft, isAdmin }: Props) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  const { signOut, signingOut } = useSignOut();

  // The most specific match wins, so /invoices/recurring lights up
  // "Recurring" and not "Invoices" as well.
  const activeHref = NAV_ITEMS.map((item) => item.href)
    .filter((href) => pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <aside
      className={cn(
        "hidden lg:flex flex-col bg-neutral-100 dark:bg-neutral-900 border-r border-neutral-200 dark:border-neutral-800 h-screen sticky top-0 transition-[width] duration-300 ease-in-out overflow-hidden",
        collapsed ? "w-[72px]" : "w-60",
      )}
    >
      {/* Brand */}
      <div className={cn("flex items-center gap-3 px-5 py-6", collapsed ? "justify-center" : "justify-between")}>
        {collapsed ? (
          <button
            onClick={() => setCollapsed(false)}
            className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-neutral-200 dark:hover:bg-neutral-800"
            aria-label="Expand sidebar"
          >
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-neutral-500">
              <rect x="3" y="3" width="7" height="18" rx="1" /><path d="M14 3h7M14 12h7M14 21h7" strokeLinecap="round"/>
            </svg>
          </button>
        ) : (
          <>
            <Image src="/brand/invoyr-logo.svg" alt="Invoyr" width={110} height={34} priority className="dark:hidden" />
            <Image src="/brand/invoyr-logo-dark.svg" alt="Invoyr" width={110} height={34} priority className="hidden dark:block" />
            <button
              onClick={() => setCollapsed(true)}
              className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-neutral-200 dark:hover:bg-neutral-800"
              aria-label="Collapse sidebar"
            >
              <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-neutral-500">
                <rect x="3" y="3" width="7" height="18" rx="1" /><path d="M14 3h7M14 12h7M14 21h7" strokeLinecap="round"/>
              </svg>
            </button>
          </>
        )}
      </div>

      {/* Org switcher */}
      {org && !collapsed && (
        <OrgSwitcher activeOrg={org} orgs={orgs} plan={plan} trialDaysLeft={trialDaysLeft} />
      )}

      {/* New invoice */}
      {!collapsed && (
        <div className="px-4 pb-3">
          <Link
            href="/invoices/new"
            className="flex items-center justify-center gap-1.5 w-full py-2 px-3 bg-neutral-950 dark:bg-neutral-50 text-white dark:text-neutral-950 text-sm font-medium rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors"
          >
            <PlusIcon size={14} />
            New invoice
          </Link>
        </div>
      )}

      {/* Nav */}
      <nav className={cn("flex-1 py-4 overflow-y-auto", collapsed ? "px-3" : "px-5")}>
        <ul className="space-y-1.5">
          {NAV_ITEMS.map(({ href, label, icon: Icon, requires }) => {
            const locked = requires ? !canAccess(plan, requires) : false;
            const active = !locked && activeHref === href;
            return (
              <li key={href}>
                <Link
                  href={href}
                  title={collapsed ? (locked ? `${label} — upgrade required` : label) : undefined}
                  className={cn(
                    "flex items-center rounded-lg text-sm font-medium border transition-all duration-200 ease-in-out",
                    collapsed ? "justify-center px-0 py-2.5" : "px-3 py-2.5",
                    active
                      ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-neutral-50 border-neutral-200 dark:border-neutral-700 shadow-[0_0_0_2px_#ffffff,0_0_0_4px_#0a0a0a] dark:shadow-[0_0_0_2px_#171717,0_0_0_4px_#fafafa]"
                      : locked
                      ? "border-transparent text-neutral-400 dark:text-neutral-600 cursor-pointer"
                      : "border-transparent text-neutral-500 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-50",
                  )}
                >
                  <Icon size={20} className={cn("shrink-0", !collapsed && "mr-3")} />
                  {!collapsed && (
                    <>
                      <span className="flex-1">{label}</span>
                      {locked && <LockIcon size={13} className="text-neutral-400 dark:text-neutral-600 ml-1" />}
                    </>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Admin panel (admin only) */}
      {isAdmin && (
        <div className={cn("border-t border-neutral-200 dark:border-neutral-800", collapsed ? "px-3 py-3" : "px-5 py-3")}>
          <Link
            href="/admin"
            title={collapsed ? "Admin panel" : undefined}
            className={cn(
              "flex items-center rounded-lg text-sm font-medium border border-transparent text-neutral-500 dark:text-neutral-400 transition-all duration-200 ease-in-out hover:text-neutral-950 dark:hover:text-neutral-50",
              collapsed ? "justify-center px-0 py-2.5" : "px-3 py-2.5",
            )}
          >
            <LockIcon size={20} className={cn("shrink-0", !collapsed && "mr-3")} />
            {!collapsed && <span className="flex-1">Admin panel</span>}
          </Link>
        </div>
      )}

      {/* User footer */}
      <div className={cn("border-t border-neutral-200 dark:border-neutral-800", collapsed ? "py-5 px-3" : "py-6 px-5")}>
        <div className="relative flex items-center gap-3">
          <div
            className={cn(
              "w-10 h-10 rounded-full bg-neutral-950 flex items-center justify-center shrink-0",
              collapsed && "mx-auto",
            )}
          >
            <span className="text-sm font-semibold text-white">
              {userEmail?.[0]?.toUpperCase() ?? "U"}
            </span>
          </div>

          {!collapsed && (
            <div className="flex-1 overflow-hidden space-y-0.5">
              <p className="text-sm font-medium text-neutral-950 dark:text-neutral-50 truncate">{userEmail}</p>
              <p className="text-xs text-neutral-500 capitalize">{plan ? `${plan} plan` : "Free plan"}</p>
              {typeof trialDaysLeft === "number" && (
                <Link
                  href="/settings/billing"
                  className="inline-block text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  {trialDaysLeft === 0
                    ? "Trial ends today"
                    : `${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"} left in trial`}
                </Link>
              )}
            </div>
          )}

          {!collapsed && (
            <button
              onClick={signOut}
              disabled={signingOut}
              className="text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-50 transition-colors shrink-0 disabled:opacity-50"
              aria-label="Sign out"
            >
              <LogOutIcon size={16} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
