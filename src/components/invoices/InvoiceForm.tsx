"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { computeTotals, DISCOUNT_REASON_MAX_LENGTH } from "@/lib/invoice-totals";
import { buildInvoiceFields, buildItemRows, createInvoice } from "@/lib/invoices/create-invoice";
import { formatDateInput } from "@/lib/utils";
import LineItemsEditor, { type LineItemRow } from "./LineItemsEditor";
import { TEMPLATE_MAP, TEMPLATE_LABELS } from "@/components/invoice-templates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import ClientQuickCreateDialog from "@/components/clients/ClientQuickCreateDialog";
import { CardPaymentsSwitch } from "./CardPaymentsToggle";
import { formatCurrency } from "@/lib/utils";
import type { Client, Invoice, InvoiceItem, Organisation, InvoiceTemplate } from "@/lib/supabase/types";

interface Props {
  org: Organisation;
  clients: Client[];
  invoice?: Invoice;
  existingItems?: InvoiceItem[];
  invoiceNumber: string;
  mode: "create" | "edit";
}

function itemToRow(item: InvoiceItem): LineItemRow {
  return {
    id: String(item.id),
    description: item.description,
    quantity: item.quantity,
    unit_price: item.unit_price,
    vat_rate: item.vat_rate,
  };
}

export default function InvoiceForm({ org, clients, invoice, existingItems, invoiceNumber, mode }: Props) {
  const router = useRouter();
  // Seeded from the server list, then extended by the inline "New client"
  // dialog so a client created mid-invoice is selectable without a reload.
  const [clientOptions, setClientOptions] = useState<Client[]>(clients);
  const [clientDialogOpen, setClientDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [clientId, setClientId] = useState(invoice?.client_id ?? "");
  const [template, setTemplate] = useState<InvoiceTemplate>(invoice?.template ?? "tjn_classic");
  const [issueDate, setIssueDate] = useState(invoice?.issue_date ?? formatDateInput(new Date()));
  const [dueDate, setDueDate] = useState(invoice?.due_date ?? "");
  const [paymentTerms, setPaymentTerms] = useState<"0" | "7" | "14" | "30" | "custom">("30");
  const [notes, setNotes] = useState(invoice?.notes ?? org.default_notes ?? "");
  const [terms, setTerms] = useState(invoice?.terms ?? org.default_terms ?? "");
  const [poNumber, setPoNumber] = useState(invoice?.po_number ?? "");
  const [discount, setDiscount] = useState(invoice?.discount ?? 0);
  const [discountReason, setDiscountReason] = useState(invoice?.discount_reason ?? "");
  const [acceptCard, setAcceptCard] = useState(invoice?.accept_card ?? true);
  const [items, setItems] = useState<LineItemRow[]>(
    existingItems?.map(itemToRow) ?? [
      { id: crypto.randomUUID(), description: "", quantity: 1, unit_price: 0, vat_rate: 20 },
    ]
  );

  function applyPaymentTerms(terms: "0" | "7" | "14" | "30" | "custom", fromDate: string) {
    setPaymentTerms(terms);
    if (terms === "custom") return;
    const base = new Date(fromDate);
    base.setDate(base.getDate() + Number(terms));
    setDueDate(base.toISOString().slice(0, 10));
  }

  // New invoices are in GBP; editing keeps whatever currency the invoice has.
  const currency = invoice?.currency ?? "GBP";
  const totals = computeTotals(items, discount);
  // A reason only means something beside a discount the client will actually see.
  const savedDiscountReason = totals.discount > 0 ? discountReason.trim() || null : null;
  const TemplatePreview = TEMPLATE_MAP[template];

  async function handleSave(status: "draft" | "issued") {
    setSaving(true);
    setError(null);
    const supabase = createClient();

    const fields = {
      clientId,
      template,
      issueDate,
      dueDate,
      currency,
      discount,
      discountReason,
      notes,
      terms,
      poNumber,
      acceptCard,
      items,
    };

    if (mode === "create") {
      // The number shown on the form is only a preview; createInvoice claims
      // the real one as it saves.
      const result = await createInvoice(supabase, {
        ...fields,
        orgId: org.id,
        invoicePrefix: org.invoice_prefix,
        status,
      });

      if (!result.invoice) {
        setError(result.error);
        setSaving(false);
        return;
      }

      router.push(`/invoices/${result.invoice.id}`);
    } else if (invoice) {
      // `.select()` is load-bearing: a row hidden by RLS is filtered rather than
      // rejected, so an UPDATE that changes nothing still returns error: null.
      const { data: updated, error: updateErr } = await supabase
        .from("invoices")
        .update({ ...buildInvoiceFields(fields), org_id: org.id, status })
        .eq("id", invoice.id)
        .select("id");

      if (updateErr || !updated?.length) {
        setError(updateErr?.message ?? "This invoice couldn't be saved. Please reload and try again.");
        setSaving(false);
        return;
      }

      // New lines are written BEFORE the old ones are removed. The previous
      // order (delete, then insert) meant a failed insert left the invoice with
      // its total and no line items at all, and still redirected as a success.
      const { error: insertErr } = await supabase
        .from("invoice_items")
        .insert(buildItemRows(invoice.id, items));

      if (insertErr) {
        setError(insertErr.message);
        setSaving(false);
        return;
      }

      const previousItemIds = (existingItems ?? []).map((item) => item.id);

      if (previousItemIds.length) {
        const { error: deleteErr } = await supabase
          .from("invoice_items")
          .delete()
          .in("id", previousItemIds);

        if (deleteErr) {
          setError(
            `Your changes were saved, but the previous line items couldn't be removed (${deleteErr.message}). Reload the invoice before editing it again.`
          );
          setSaving(false);
          return;
        }
      }

      router.push(`/invoices/${invoice.id}`);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
      {/* Form */}
      <div className="space-y-6">
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-5">
          <h2 className="font-semibold text-neutral-950 dark:text-neutral-50">Invoice details</h2>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Invoice number</Label>
              <Input value={invoiceNumber} disabled className="bg-neutral-50" />
            </div>
            <div className="space-y-1.5">
              <Label>Template</Label>
              <Select value={template} onValueChange={(v) => setTemplate(v as InvoiceTemplate)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(TEMPLATE_LABELS) as InvoiceTemplate[]).map((t) => (
                    <SelectItem key={t} value={t}>
                      {TEMPLATE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>PO number <span className="text-neutral-400">(optional)</span></Label>
            <Input
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="e.g. PO-12345"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label>Client</Label>
              <button
                type="button"
                onClick={() => setClientDialogOpen(true)}
                className="text-sm font-medium text-neutral-950 underline underline-offset-4 hover:text-neutral-600 dark:text-neutral-50 dark:hover:text-neutral-300"
              >
                + New client
              </button>
            </div>
            <SearchableSelect
              value={clientId}
              onChange={setClientId}
              placeholder={clientOptions.length ? "Select a client" : "No clients yet — add one"}
              options={clientOptions.map((c) => ({
                value: c.id,
                label: c.name,
                sublabel: c.company_name ?? undefined,
              }))}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Issue date</Label>
              <Input
                type="date"
                value={issueDate}
                onChange={(e) => {
                  setIssueDate(e.target.value);
                  if (paymentTerms !== "custom") {
                    applyPaymentTerms(paymentTerms, e.target.value);
                  }
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Payment terms</Label>
              <Select
                value={paymentTerms}
                onValueChange={(v) => applyPaymentTerms(v as typeof paymentTerms, issueDate)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Due immediately</SelectItem>
                  <SelectItem value="7">Net 7 days</SelectItem>
                  <SelectItem value="14">Net 14 days</SelectItem>
                  <SelectItem value="30">Net 30 days</SelectItem>
                  <SelectItem value="custom">Custom date</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {paymentTerms === "custom" ? (
            <div className="space-y-1.5">
              <Label>Due date</Label>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          ) : dueDate ? (
            <p className="text-sm text-neutral-500">
              Due on {new Date(dueDate + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
            </p>
          ) : null}
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
          <h2 className="font-semibold text-neutral-950 dark:text-neutral-50">Line items</h2>
          <LineItemsEditor items={items} onChange={setItems} />

          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div className="space-y-3 sm:w-64">
              <div className="space-y-1.5">
                <Label htmlFor="invoice-discount">Discount ({currency})</Label>
                <Input
                  id="invoice-discount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={discount === 0 ? "" : discount}
                  onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                />
              </div>
              {discount > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="invoice-discount-reason">
                    Reason <span className="font-normal text-neutral-500">(optional)</span>
                  </Label>
                  <Input
                    id="invoice-discount-reason"
                    value={discountReason}
                    onChange={(e) => setDiscountReason(e.target.value)}
                    maxLength={DISCOUNT_REASON_MAX_LENGTH}
                    placeholder="e.g. 50% loyalty discount"
                    aria-describedby="invoice-discount-reason-hint"
                  />
                  <p id="invoice-discount-reason-hint" className="text-xs text-neutral-500">
                    Shown to your client next to the discount.
                  </p>
                </div>
              )}
            </div>
            <div className="w-52 space-y-1.5 text-sm">
              <div className="flex justify-between text-neutral-500">
                <span>Subtotal</span>
                <span>{formatCurrency(totals.subtotal, currency)}</span>
              </div>
              <div className="flex justify-between text-neutral-500">
                <span>VAT</span>
                <span>{formatCurrency(totals.vat_amount, currency)}</span>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between gap-3 text-neutral-500">
                  <span className="min-w-0 break-words">
                    Discount{savedDiscountReason ? ` (${savedDiscountReason})` : ""}
                  </span>
                  <span className="shrink-0">−{formatCurrency(totals.discount, currency)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-base pt-2 border-t border-neutral-200 dark:border-neutral-700 dark:text-neutral-50">
                <span>Total</span>
                <span>{formatCurrency(totals.total, currency)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-3">
          <h2 className="font-semibold text-neutral-950 dark:text-neutral-50">How your client can pay</h2>
          <CardPaymentsSwitch checked={acceptCard} onChange={setAcceptCard} id="invoice-accept-card" />
        </div>

        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
          <h2 className="font-semibold text-neutral-950 dark:text-neutral-50">Notes & terms</h2>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any additional notes for the client"
              rows={3}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Payment terms</Label>
            <Textarea
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              placeholder="e.g. Payment due within 7 days"
              rows={2}
            />
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex gap-3">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => handleSave("draft")}
            disabled={saving}
          >
            Save as draft
          </Button>
          <Button
            className="flex-1"
            onClick={() => handleSave("issued")}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save & issue"}
          </Button>
        </div>
      </div>

      <ClientQuickCreateDialog
        open={clientDialogOpen}
        onOpenChange={setClientDialogOpen}
        orgId={org.id}
        onCreated={(client) => {
          setClientOptions((prev) => [client, ...prev]);
          setClientId(client.id);
        }}
      />

      {/* Live preview */}
      <div className="hidden xl:block">
        <div className="sticky top-6">
          <p className="text-sm font-medium text-neutral-500 uppercase tracking-wide mb-3">Preview</p>
          <div className="overflow-auto border border-neutral-200 dark:border-neutral-800 rounded-xl bg-neutral-50 dark:bg-neutral-900" style={{ maxHeight: "85vh" }}>
            <div style={{ transform: "scale(0.75)", transformOrigin: "top left", width: "794px" }}>
              <TemplatePreview
                invoice={{
                  ...(invoice ?? {} as Invoice),
                  invoice_number: invoiceNumber,
                  issue_date: issueDate,
                  due_date: dueDate || null,
                  subtotal: totals.subtotal,
                  vat_amount: totals.vat_amount,
                  discount: totals.discount,
                  discount_reason: savedDiscountReason,
                  total: totals.total,
                  currency,
                  notes: notes || null,
                  terms: terms || null,
                  template,
                  status: "draft",
                  id: invoice?.id ?? "",
                  org_id: org.id,
                  amount_paid: 0,
                  stripe_payment_link: null,
                  public_token: null,
                  sent_at: null,
                  paid_at: null,
                  voided_at: null,
                  created_at: "",
                  updated_at: "",
                  client_id: clientId || null,
                  po_number: poNumber || null,
                  accept_card: acceptCard,
                }}
                items={items.map((item, idx) => ({
                  id: idx,
                  invoice_id: "",
                  description: item.description,
                  quantity: item.quantity,
                  unit_price: item.unit_price,
                  vat_rate: item.vat_rate,
                  line_total: item.quantity * item.unit_price,
                  sort_order: idx,
                }))}
                client={clients.find((c) => c.id === clientId) ?? null}
                org={org}
                totals={{ subtotal: totals.subtotal, vatAmount: totals.vat_amount, total: totals.total }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
