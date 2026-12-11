import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrgPermission } from "@/lib/permissions";
import { denyAccountant } from "@/lib/accountant";

const bodySchema = z.object({ accept_card: z.boolean() });

/** Turn card (and PayPal) payments on or off for one invoice. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blockedForAccountant = await denyAccountant();
  if (blockedForAccountant) return blockedForAccountant;

  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, org_id, invoice_number, accept_card")
    .eq("id", id)
    .single();
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const permErr = await requireOrgPermission(invoice.org_id, "create_invoice");
  if (permErr) return NextResponse.json({ error: permErr.error }, { status: permErr.status });

  if (invoice.accept_card === parsed.data.accept_card) return NextResponse.json({ ok: true });

  const { error } = await supabase
    .from("invoices")
    .update({ accept_card: parsed.data.accept_card })
    .eq("id", id);
  if (error) {
    console.error("card-payments toggle failed", error);
    return NextResponse.json({ error: "Couldn't save the change." }, { status: 500 });
  }

  await supabase.from("audit_logs").insert({
    org_id: invoice.org_id,
    action: parsed.data.accept_card ? "invoice.card_payments_on" : "invoice.card_payments_off",
    entity_type: "invoice",
    entity_id: id,
    meta: { invoice_number: invoice.invoice_number },
  });

  return NextResponse.json({ ok: true });
}
