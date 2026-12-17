import type { SupabaseClient } from "@supabase/supabase-js";
import type { Client, Invoice } from "@/lib/supabase/types";
import { issueInvoice } from "./issue-invoice";
import { invoicePayUrl } from "./pay-url";
import { sendInvoiceEmail, type ComposeOptions } from "./send-invoice-email";

type ApiClient = Pick<Client, "id" | "name" | "email">;
export type InvoiceWithClient = Invoice & { clients: ApiClient | ApiClient[] | null };

/** An invoice as the write routes return it. */
export function apiInvoiceResponse(invoice: Invoice, client: ApiClient | null, clientCreated = false) {
  return {
    id: invoice.id,
    invoice_number: invoice.invoice_number,
    status: invoice.status,
    total: Number(invoice.total),
    currency: invoice.currency,
    due_date: invoice.due_date,
    client: client && { id: client.id, name: client.name, email: client.email, created: clientCreated },
    pay_url: invoicePayUrl(invoice.public_token),
    external_ref: invoice.external_ref ?? null,
  };
}

export function clientOf(invoice: InvoiceWithClient): ApiClient | null {
  return Array.isArray(invoice.clients) ? (invoice.clients[0] ?? null) : invoice.clients;
}

export function loadInvoice(supabase: SupabaseClient, orgId: string, column: "id" | "external_ref", value: string) {
  return supabase
    .from("invoices")
    .select("*, clients(id, name, email)")
    .eq("org_id", orgId)
    .eq(column, value)
    .maybeSingle<InvoiceWithClient>();
}

/**
 * Issues the invoice if it's still a draft, then emails it. Never throws: by
 * now the invoice exists, so the caller has to be able to say so whatever the
 * mail provider does.
 */
export async function issueAndSend(
  supabase: SupabaseClient,
  orgId: string,
  invoiceId: string,
  compose: ComposeOptions | undefined,
  auditMeta: Record<string, unknown>
): Promise<{ sent: true } | { sent: false; status: number; error: string }> {
  try {
    const issueError = await issueInvoice(supabase, orgId, invoiceId, auditMeta);
    if (issueError) {
      console.error("[api] issuing invoice failed", { invoiceId, error: issueError });
      return { sent: false, status: 500, error: "The invoice couldn't be issued" };
    }
    const result = await sendInvoiceEmail(supabase, invoiceId, { compose, source: "api", orgId });
    if (result.ok) return { sent: true };
    return { sent: false, status: result.status, error: result.error };
  } catch (error) {
    console.error("[api] sending invoice failed", { invoiceId, error });
    return { sent: false, status: 500, error: "The invoice email couldn't be sent" };
  }
}
