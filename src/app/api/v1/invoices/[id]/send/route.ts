import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import { parseJsonBody } from "@/lib/api/body";
import { apiError, serverError } from "@/lib/api/errors";
import { apiAuditMeta, requireWriteAccess } from "@/lib/api/write-access";
import { apiInvoiceResponse, clientOf, issueAndSend, loadInvoice } from "@/lib/invoices/api-invoice";
import { composeSchema } from "@/lib/invoices/send-invoice-email";

/**
 * Sends or re-sends an invoice, issuing it first if it's a draft. The body is
 * the optional `{ subject?, message?, cc? }`.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { auth, denied } = await requireWriteAccess(req);
  if (denied) return denied;

  const { id } = await params;
  if (!z.guid().safeParse(id).success) return apiError("Not found", 404);

  const body = await parseJsonBody(req, composeSchema);
  if (body.denied) return body.denied;

  const supabase = createServiceClient();
  const { data: invoice, error } = await loadInvoice(supabase, auth.orgId, "id", id);
  if (error) return serverError("v1/invoices: load for send", error);
  if (!invoice) return apiError("Not found", 404);
  if (invoice.status === "void") return apiError("This invoice has been voided, so it can't be sent", 400);
  // The email asks for payment, which a settled invoice must never do.
  if (invoice.status === "paid") return apiError("This invoice is already paid, so it can't be sent", 400);

  const client = clientOf(invoice);
  if (!client?.email) return apiError("This invoice's client has no email address", 400);

  const result = await issueAndSend(supabase, auth.orgId, id, body.data, apiAuditMeta(auth));
  const { data: current } = await loadInvoice(supabase, auth.orgId, "id", id);
  const data = apiInvoiceResponse(current ?? invoice, client);

  if (!result.sent) {
    // A failure past the checks above is the mail provider's, not the caller's.
    return NextResponse.json({ error: result.error, sent: false, data }, { status: 502 });
  }
  return NextResponse.json({ data, sent: true });
}
