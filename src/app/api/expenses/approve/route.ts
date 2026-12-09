import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { bulkIdsSchema } from "@/lib/bulk-request";
import { z } from "zod";

const schema = z.object({ ids: bulkIdsSchema() });

/**
 * Approve scanned expenses so they count in reports and exports. Any without
 * a total are skipped and reported back, rather than approved at £0.
 */
export async function POST(req: NextRequest) {
  const org = await requireOrg();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const { data: rows, error } = await supabase
    .from("expenses")
    .select("id, amount, status")
    .eq("org_id", org.id)
    .in("id", parsed.data.ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ready = (rows ?? []).filter((r) => r.status === "review" && Number(r.amount) > 0).map((r) => r.id);
  const missingAmount = (rows ?? []).filter((r) => r.status === "review" && !(Number(r.amount) > 0)).length;

  if (ready.length > 0) {
    const { error: updateError } = await supabase
      .from("expenses")
      .update({ status: "approved", updated_at: new Date().toISOString() })
      .eq("org_id", org.id)
      .in("id", ready);
    if (updateError) return NextResponse.json({ error: updateError.message }, { status: 409 });

    await supabase.from("audit_logs").insert({
      org_id: org.id,
      user_id: user?.id ?? null,
      action: "expense.approved",
      entity_type: "expense",
      entity_id: null,
      meta: { ids: ready },
    });
  }

  return NextResponse.json({ approved: ready.length, skipped: missingAmount });
}
