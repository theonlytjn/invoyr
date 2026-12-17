import type { SupabaseClient } from "@supabase/supabase-js";
import { claimDocumentNumber, formatDocumentNumber } from "@/lib/document-number";
import { computeTotals, type LineItemInput } from "@/lib/invoice-totals";
import type { Invoice, InvoiceTemplate } from "@/lib/supabase/types";

// No server-only imports: the invoice form calls this from the browser.

export interface InvoiceFieldsInput {
  clientId: string | null;
  template?: InvoiceTemplate;
  issueDate: string;
  dueDate?: string | null;
  currency?: string;
  discount?: number;
  discountReason?: string | null;
  notes?: string | null;
  terms?: string | null;
  poNumber?: string | null;
  acceptCard?: boolean;
  items: LineItemInput[];
}

/** The columns the invoice form and the API both write, totals included. */
export function buildInvoiceFields(input: InvoiceFieldsInput) {
  const totals = computeTotals(input.items, input.discount ?? 0);
  return {
    client_id: input.clientId || null,
    template: input.template ?? "tjn_classic",
    issue_date: input.issueDate,
    due_date: input.dueDate || null,
    currency: input.currency ?? "GBP",
    subtotal: totals.subtotal,
    vat_amount: totals.vat_amount,
    discount: totals.discount,
    // A reason only means something beside a discount the client will actually see.
    discount_reason: totals.discount > 0 ? input.discountReason?.trim() || null : null,
    total: totals.total,
    notes: input.notes || null,
    terms: input.terms || null,
    po_number: input.poNumber || null,
    accept_card: input.acceptCard ?? true,
  };
}

export function buildItemRows(invoiceId: string, items: LineItemInput[]) {
  return items.map((item, idx) => ({
    invoice_id: invoiceId,
    description: item.description,
    quantity: item.quantity,
    unit_price: item.unit_price,
    vat_rate: item.vat_rate,
    sort_order: idx,
  }));
}

export interface CreateInvoiceInput extends InvoiceFieldsInput {
  orgId: string;
  invoicePrefix: string | null | undefined;
  status: "draft" | "issued";
  externalRef?: string | null;
  /** Added to the audit row, e.g. where the invoice came from. */
  auditMeta?: Record<string, unknown>;
}

export type CreateInvoiceResult =
  | { invoice: Invoice; error?: undefined }
  | { invoice?: undefined; error: string; code?: string };

/**
 * Creates an invoice with its lines. The one path for the invoice form and the
 * API, so both number, total and log an invoice the same way.
 *
 * The number is claimed here, at save time, so an abandoned form or a rejected
 * request doesn't burn one and two saves at once can't get the same one.
 */
export async function createInvoice(
  supabase: SupabaseClient,
  input: CreateInvoiceInput
): Promise<CreateInvoiceResult> {
  let invoiceNumber: string;
  try {
    const n = await claimDocumentNumber(supabase, input.orgId, "invoice");
    invoiceNumber = formatDocumentNumber(input.invoicePrefix ?? "INV", n);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't reserve an invoice number. Please try again." };
  }

  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .insert({
      org_id: input.orgId,
      invoice_number: invoiceNumber,
      status: input.status,
      ...buildInvoiceFields(input),
      ...(input.externalRef ? { external_ref: input.externalRef } : {}),
    })
    .select()
    .single();

  if (invoiceError || !invoice) {
    return { error: invoiceError?.message ?? "Failed to create invoice", code: invoiceError?.code };
  }

  const { error: itemsError } = await supabase
    .from("invoice_items")
    .insert(buildItemRows(invoice.id, input.items));

  if (itemsError) {
    // An invoice carrying a total with no lines is worse than no invoice at
    // all, and it would keep the invoice number. Undo the header.
    await supabase.from("invoices").delete().eq("id", invoice.id).eq("org_id", input.orgId);
    return { error: itemsError.message };
  }

  const { error: auditError } = await supabase.from("audit_logs").insert({
    org_id: input.orgId,
    action: "invoice.created",
    entity_type: "invoice",
    entity_id: invoice.id,
    meta: { invoice_number: invoice.invoice_number, ...input.auditMeta },
  });

  // Best-effort: the invoice exists, so a missing history row must not fail
  // the save — but it is logged rather than discarded.
  if (auditError) console.error("invoice.created audit log failed", auditError);

  return { invoice: invoice as Invoice };
}
