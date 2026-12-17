import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Moves a draft to issued and logs it. Returns an error message, or null.
 * Matching on `draft` makes it safe if two requests issue the same invoice.
 */
export async function issueInvoice(
  supabase: SupabaseClient,
  orgId: string,
  invoiceId: string,
  auditMeta: Record<string, unknown> = {}
): Promise<string | null> {
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "issued" })
    .eq("id", invoiceId)
    .eq("org_id", orgId)
    .eq("status", "draft")
    .select("id");

  if (error) return error.message;
  if (!data?.length) return null; // already issued by another request, which logged it

  const { error: auditError } = await supabase.from("audit_logs").insert({
    org_id: orgId,
    action: "invoice.issued",
    entity_type: "invoice",
    entity_id: invoiceId,
    meta: auditMeta,
  });
  if (auditError) console.error("invoice.issued audit log failed", auditError);

  return null;
}
