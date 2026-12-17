import { createServiceClient } from "@/lib/supabase/server";
import { runInBackground } from "@/lib/background";
import { dispatchWebhook } from "./dispatch";

export type InvoiceWebhookEvent =
  | "invoice.sent"
  | "invoice.viewed"
  | "invoice.partial_payment"
  | "invoice.paid"
  | "invoice.overdue"
  | "invoice.void"
  | "payment.received";

/**
 * Sends an invoice event with the fields a receiver needs to match it to its
 * own records, read fresh so `status` and `amount_paid` are what was saved.
 *
 * `extra` adds event-specific fields (a payment's amount and method) but can't
 * replace the standard ones. `id` repeats `invoice_id` because the events sent
 * it before the payload was standardised.
 */
export async function dispatchInvoiceWebhook(
  orgId: string,
  event: InvoiceWebhookEvent,
  invoiceId: string,
  extra: Record<string, unknown> = {}
): Promise<void> {
  const { data: invoice, error } = await createServiceClient()
    .from("invoices")
    .select("id, invoice_number, external_ref, status, total, amount_paid, currency, client_id")
    .eq("id", invoiceId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (error || !invoice) {
    throw new Error(`${event}: couldn't load invoice ${invoiceId}: ${error?.message ?? "not found"}`);
  }

  await dispatchWebhook(orgId, event, {
    ...extra,
    id: invoice.id,
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    external_ref: invoice.external_ref,
    status: invoice.status,
    total: Number(invoice.total),
    amount_paid: Number(invoice.amount_paid),
    currency: invoice.currency,
    client_id: invoice.client_id,
  });
}

/** Fires the event without holding up the response. */
export function queueInvoiceWebhook(...args: Parameters<typeof dispatchInvoiceWebhook>): void {
  runInBackground(`webhook ${args[1]}`, () => dispatchInvoiceWebhook(...args));
}

/**
 * The events a payment causes: `payment.received`, then `invoice.paid` or
 * `invoice.partial_payment` depending on whether it settled the invoice.
 */
export function queuePaymentWebhooks(
  orgId: string,
  invoiceId: string,
  payment: { amount: number; method: string },
  settled: boolean
): void {
  runInBackground("webhook payment", async () => {
    await Promise.all([
      dispatchInvoiceWebhook(orgId, "payment.received", invoiceId, payment),
      dispatchInvoiceWebhook(orgId, settled ? "invoice.paid" : "invoice.partial_payment", invoiceId, payment),
    ]);
  });
}
