"use client";

import { useState } from "react";
import type React from "react";
import { useRouter } from "next/navigation";
import {
  MoreHorizontalIcon,
  DownloadIcon,
  SendIcon,
  CreditCardIcon,
  XCircleIcon,
  PencilIcon,
  CheckIcon,
  CopyIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import RecordPaymentModal from "./RecordPaymentModal";
import CreditNoteModal from "./CreditNoteModal";
import SendInvoiceDialog from "./SendInvoiceDialog";
import type { Invoice } from "@/lib/supabase/types";
import { EyeIcon } from "@phosphor-icons/react";

interface Props {
  invoice: Invoice;
  clientEmail?: string | null;
  /** The client's saved "Also send invoices to" list, prefilled as CC. */
  clientCc?: string[] | null;
  /** The subject the compose box starts with. */
  defaultSubject: string;
  /**
   * "menu" is the ⋯ dropdown in the top bar. "panel" is the row of main
   * actions in the sidebar card above the payment link — same handlers and
   * dialogs, just laid out as clearly marked buttons.
   */
  variant?: "menu" | "panel";
  /** Accountant access: view, download and record payments only. */
  readOnly?: boolean;
}

export default function InvoiceActions({ invoice, clientEmail, clientCc, defaultSubject, variant = "menu", readOnly = false }: Props) {
  const router = useRouter();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [creditNoteOpen, setCreditNoteOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  // Set once a send succeeds, so the confirmation can name the recipients
  // rather than just silently refreshing the page.
  const [sentTo, setSentTo] = useState<{ to: string; cc: string[] } | null>(null);

  function handleDownloadPdf() {
    window.open(`/api/invoices/${invoice.id}/pdf`, "_blank");
  }

  function handleViewPdf() {
    window.open(`/api/invoices/${invoice.id}/pdf?view=1`, "_blank", "noopener");
  }

  async function handleIssue() {
    setIssuing(true);
    const res = await fetch(`/api/invoices/${invoice.id}/issue`, { method: "POST" });
    setIssuing(false);
    if (res.ok) {
      router.refresh();
    } else {
      const { error } = await res.json();
      alert(error ?? "Failed to issue invoice");
    }
  }

  function handleSent(sent: { to: string; cc: string[] }) {
    setComposeOpen(false);
    setSentTo(sent);
    router.refresh();
  }

  async function handleRemind() {
    setReminding(true);
    const res = await fetch(`/api/invoices/${invoice.id}/remind`, { method: "POST" });
    setReminding(false);
    if (res.ok) {
      router.refresh();
    } else {
      const { error } = await res.json();
      alert(error ?? "Failed to send reminder");
    }
  }

  async function handleDuplicate() {
    setDuplicating(true);
    const res = await fetch(`/api/invoices/${invoice.id}/duplicate`, { method: "POST" });
    setDuplicating(false);
    if (res.ok) {
      const { id } = await res.json();
      router.push(`/invoices/${id}`);
    } else {
      const { error } = await res.json();
      alert(error ?? "Failed to duplicate invoice");
    }
  }

  async function handleVoid() {
    if (!confirm("Are you sure you want to void this invoice? This cannot be undone.")) return;
    const res = await fetch(`/api/invoices/${invoice.id}/void`, { method: "POST" });
    if (res.ok) router.refresh();
  }

  const canIssue = !readOnly && invoice.status === "draft";
  const canSend = !readOnly && ["draft", "issued"].includes(invoice.status);
  const canRemind = !readOnly && ["sent", "issued", "overdue"].includes(invoice.status);
  const canPay = ["sent", "issued", "overdue"].includes(invoice.status);
  const canVoid = !readOnly && !["paid", "void"].includes(invoice.status);
  const canCreditNote = !readOnly && ["issued", "sent", "partial", "paid", "overdue"].includes(invoice.status);
  const remainingBalance =
    invoice.total + (invoice.late_fee_amount ?? 0) - invoice.amount_paid - (invoice.credit_applied ?? 0);

  // Panel: View PDF, Download PDF, Send (first time) or Send reminder, Record payment.
  const panelButtons: { key: string; label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }[] = [
    { key: "view", label: "View PDF", icon: <EyeIcon size={16} />, onClick: handleViewPdf },
    { key: "download", label: "Download PDF", icon: <DownloadIcon size={16} />, onClick: handleDownloadPdf },
  ];
  if (canSend) {
    panelButtons.push({ key: "send", label: "Send invoice", icon: <SendIcon size={16} />, onClick: () => setComposeOpen(true) });
  } else if (canRemind) {
    panelButtons.push({
      key: "remind",
      label: reminding ? "Sending…" : "Send reminder",
      icon: <SendIcon size={16} />,
      onClick: handleRemind,
      disabled: reminding,
    });
  }
  if (canPay) {
    panelButtons.push({ key: "pay", label: "Record payment", icon: <CreditCardIcon size={16} />, onClick: () => setPaymentOpen(true) });
  }
  const panelCols =
    panelButtons.length >= 4 ? "grid-cols-2 2xl:grid-cols-4" : panelButtons.length === 3 ? "grid-cols-3" : "grid-cols-2";

  return (
    <>
      {variant === "panel" ? (
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5 space-y-3">
          <h3 className="font-semibold text-neutral-950 dark:text-neutral-50 text-base">Actions</h3>
          <div className={`grid ${panelCols} gap-2`}>
            {panelButtons.map((b) => (
              <Button
                key={b.key}
                variant="outline"
                onClick={b.onClick}
                disabled={b.disabled}
                className="w-full min-w-0 px-2"
              >
                {b.icon}
                <span className="truncate">{b.label}</span>
              </Button>
            ))}
          </div>
        </div>
      ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="Invoice actions">
            <MoreHorizontalIcon size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={handleViewPdf}>
            <EyeIcon size={16} className="mr-2" />
            View PDF
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleDownloadPdf}>
            <DownloadIcon size={16} className="mr-2" />
            Download PDF
          </DropdownMenuItem>
          {canIssue && (
            <DropdownMenuItem onClick={handleIssue} disabled={issuing}>
              <CheckIcon size={16} className="mr-2" />
              {issuing ? "Issuing…" : "Mark as issued"}
            </DropdownMenuItem>
          )}
          {canSend && (
            <DropdownMenuItem onClick={() => setComposeOpen(true)}>
              <SendIcon size={16} className="mr-2" />
              Send to client…
            </DropdownMenuItem>
          )}
          {canRemind && (
            <DropdownMenuItem onClick={handleRemind} disabled={reminding}>
              <SendIcon size={16} className="mr-2" />
              {reminding ? "Sending…" : "Send reminder"}
            </DropdownMenuItem>
          )}
          {canPay && (
            <DropdownMenuItem onClick={() => setPaymentOpen(true)}>
              <CreditCardIcon size={16} className="mr-2" />
              Record payment
            </DropdownMenuItem>
          )}
          {canCreditNote && remainingBalance > 0 && (
            <DropdownMenuItem onClick={() => setCreditNoteOpen(true)}>
              <CreditCardIcon size={16} className="mr-2" />
              Issue credit note
            </DropdownMenuItem>
          )}
          {!readOnly && (
            <>
              <DropdownMenuItem
                onClick={() => router.push(`/invoices/${invoice.id}/edit`)}
              >
                <PencilIcon size={16} className="mr-2" />
                Edit invoice
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDuplicate} disabled={duplicating}>
                <CopyIcon size={16} className="mr-2" />
                {duplicating ? "Duplicating…" : "Duplicate"}
              </DropdownMenuItem>
            </>
          )}
          {canVoid && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={handleVoid}
                className="text-red-600 focus:text-red-600"
              >
                <XCircleIcon size={16} className="mr-2" />
                Void invoice
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      )}

      <SendInvoiceDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoice_number}
        clientEmail={clientEmail ?? null}
        clientCc={clientCc ?? []}
        defaultSubject={defaultSubject}
        onSent={handleSent}
      />

      <Dialog open={Boolean(sentTo)} onOpenChange={(open) => !open && setSentTo(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Invoice {invoice.invoice_number} sent</DialogTitle>
            <DialogDescription>
              {sentTo?.to ? `Emailed to ${sentTo.to}.` : "The invoice has been emailed."}
              {sentTo?.cc?.length
                ? ` Copied to ${sentTo.cc.join(", ")}.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-neutral-500">
            You&apos;ll see it in this invoice&apos;s history, along with when your client opens it.
          </p>
          <DialogFooter>
            <Button onClick={() => setSentTo(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RecordPaymentModal
        invoice={invoice}
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        onSuccess={() => router.refresh()}
      />
      <CreditNoteModal
        invoice={invoice}
        clientEmail={clientEmail ?? null}
        open={creditNoteOpen}
        onClose={() => setCreditNoteOpen(false)}
        onSuccess={() => router.refresh()}
      />
    </>
  );
}
