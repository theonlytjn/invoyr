import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { validateApiKey } from "@/lib/api-key-auth";
import { parseJsonBody } from "@/lib/api/body";
import { apiError, serverError } from "@/lib/api/errors";
import { apiAuditMeta, requireWriteAccess } from "@/lib/api/write-access";
import { announceClientCreated, findOrCreateClient } from "@/lib/clients/find-or-create";
import { apiInvoiceResponse, clientOf, issueAndSend, loadInvoice, type InvoiceWithClient } from "@/lib/invoices/api-invoice";
import { apiInvoiceSchema } from "@/lib/invoices/api-schema";
import { createInvoice } from "@/lib/invoices/create-invoice";
import { invoicePayUrl } from "@/lib/invoices/pay-url";
import { formatDate, formatDateInput } from "@/lib/utils";
import type { Client } from "@/lib/supabase/types";

const UNIQUE_VIOLATION = "23505";

export async function GET(req: NextRequest) {
  const auth = await validateApiKey(req.headers.get("authorization"));
  if (!auth) return NextResponse.json({ error: "Invalid or missing API key" }, { status: 401 });

  const { searchParams } = req.nextUrl;
  const limit = Math.min(Number(searchParams.get("limit") ?? 50), 100);
  const offset = Number(searchParams.get("offset") ?? 0);
  const status = searchParams.get("status");

  const supabase = createServiceClient();
  let query = supabase
    .from("invoices")
    .select("*, clients(id, name, email, company_name), invoice_items(*)", { count: "exact" })
    .eq("org_id", auth.orgId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (status) query = query.eq("status", status);

  const { data, error, count } = await query;
  if (error) return serverError("v1/invoices: list", error);

  const invoices = (data ?? []).map((invoice) => ({ ...invoice, pay_url: invoicePayUrl(invoice.public_token) }));
  return NextResponse.json({ data: invoices, total: count ?? 0, limit, offset });
}

/** The answer to a repeated `external_ref`: the first invoice, untouched. */
function replay(invoice: InvoiceWithClient) {
  return NextResponse.json({
    data: apiInvoiceResponse(invoice, clientOf(invoice)),
    sent: Boolean(invoice.sent_at),
  });
}

/**
 * Creates an invoice and, with `send: true`, issues and emails it.
 *
 * Safe to retry with the same `external_ref`. Everything that can be refused is
 * refused before the number is claimed, so a bad request doesn't burn one.
 */
export async function POST(req: NextRequest) {
  const { auth, denied } = await requireWriteAccess(req);
  if (denied) return denied;

  const body = await parseJsonBody(req, apiInvoiceSchema);
  if (body.denied) return body.denied;
  const input = body.data;

  const { orgId } = auth;
  const auditMeta = apiAuditMeta(auth);
  const supabase = createServiceClient();

  if (input.external_ref) {
    const { data: existing, error } = await loadInvoice(supabase, orgId, "external_ref", input.external_ref);
    // Failing here matters: carrying on could create the duplicate this prevents.
    if (error) return serverError("v1/invoices: external_ref lookup", error);
    if (existing) return replay(existing);
  }

  const { data: org, error: orgError } = await supabase
    .from("organisations")
    .select("invoice_prefix, default_notes, default_terms, books_locked_until")
    .eq("id", orgId)
    .single();
  if (orgError || !org) return serverError("v1/invoices: load org", orgError);

  const issueDate = input.issue_date ?? formatDateInput(new Date());
  if (input.due_date && input.due_date < issueDate) {
    return apiError("due_date: The due date can't be before the issue date", 400);
  }
  // The database enforces the period lock for signed-in users only, and this
  // runs as the service role.
  if (org.books_locked_until && issueDate <= org.books_locked_until) {
    return apiError(
      `issue_date: The books are closed up to ${formatDate(org.books_locked_until)}. Choose a later issue date.`,
      400
    );
  }

  let client: Client;
  let clientCreated = false;
  if (input.client) {
    const found = await findOrCreateClient(supabase, orgId, input.client);
    if (!found.client) return serverError("v1/invoices: find or create client", found.error);
    client = found.client;
    clientCreated = found.created;
  } else {
    const { data, error } = await supabase
      .from("clients")
      .select("*")
      .eq("id", input.client_id!)
      .eq("org_id", orgId)
      .maybeSingle();
    if (error) return serverError("v1/invoices: load client", error);
    if (!data) return apiError("client_id: No client with this id", 400);
    client = data as Client;
  }
  if (input.send && !client.email) {
    return apiError("This client has no email address, so the invoice can't be sent", 400);
  }

  const created = await createInvoice(supabase, {
    orgId,
    invoicePrefix: org.invoice_prefix,
    status: "draft",
    clientId: client.id,
    issueDate,
    dueDate: input.due_date,
    currency: input.currency,
    discount: input.discount,
    notes: input.notes ?? org.default_notes,
    terms: input.terms ?? org.default_terms,
    poNumber: input.po_number,
    items: input.items,
    externalRef: input.external_ref,
    auditMeta,
  });

  if (!created.invoice && created.code === UNIQUE_VIOLATION && input.external_ref) {
    // A retry overlapped the first call, which got there first.
    const { data: winner } = await loadInvoice(supabase, orgId, "external_ref", input.external_ref);
    if (winner) {
      if (clientCreated && winner.client_id !== client.id) {
        await supabase.from("clients").delete().eq("id", client.id).eq("org_id", orgId);
      }
      return replay(winner);
    }
  }

  if (clientCreated) await announceClientCreated(supabase, client, auditMeta);
  if (!created.invoice) return serverError("v1/invoices: create", created.error);

  const { invoice } = created;
  if (!input.send) {
    return NextResponse.json(
      { data: apiInvoiceResponse(invoice, client, clientCreated), sent: false },
      { status: 201 }
    );
  }

  const result = await issueAndSend(supabase, orgId, invoice.id, input.compose, auditMeta);
  const { data: current } = await loadInvoice(supabase, orgId, "id", invoice.id);
  return NextResponse.json(
    {
      data: apiInvoiceResponse(current ?? invoice, client, clientCreated),
      sent: result.sent,
      ...(result.sent ? {} : { error: result.error }),
    },
    { status: 201 }
  );
}
