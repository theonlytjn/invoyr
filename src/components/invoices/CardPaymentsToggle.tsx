"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The switch itself, shared by the invoice form and the invoice page panel.
 * "Card" covers PayPal too: PayPal checkout takes cards, so leaving it on would
 * defeat the point of switching cards off.
 */
export function CardPaymentsSwitch({
  checked,
  onChange,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  id: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-neutral-900 dark:text-neutral-100 cursor-pointer">
          Accept card payments
        </label>
        <p id={`${id}-hint`} className="text-xs text-neutral-500 mt-0.5">
          {checked
            ? "Your client can pay by card (and PayPal, if connected) or bank transfer."
            : "Card and PayPal are hidden. Your client only sees your bank details."}
        </p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-hint`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950/30 dark:focus-visible:ring-neutral-50/30 disabled:opacity-50 ${
          checked ? "bg-neutral-950 dark:bg-neutral-50" : "bg-neutral-300 dark:bg-neutral-700"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white dark:bg-neutral-950 shadow transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

/** Invoice-page panel: flips the setting on a saved invoice straight away. */
export default function CardPaymentsToggle({
  invoiceId,
  initial,
  hasBankDetails,
}: {
  invoiceId: string;
  initial: boolean;
  hasBankDetails: boolean;
}) {
  const router = useRouter();
  const [checked, setChecked] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: boolean) {
    setChecked(next);
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/invoices/${invoiceId}/card-payments`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept_card: next }),
    });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setChecked(!next);
      setError(body?.error ?? "Couldn't save. Please try again.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 p-5 space-y-2">
      <CardPaymentsSwitch checked={checked} onChange={change} disabled={saving} id="panel-accept-card" />
      {!checked && !hasBankDetails && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          You haven&apos;t added bank details yet, so your client won&apos;t see any way to pay. Add them in Settings → Payments.
        </p>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
