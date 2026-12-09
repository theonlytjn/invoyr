import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";

/**
 * Receipts live in a private bucket. This hands an org member a short-lived
 * signed link to one. Older expenses saved a public URL; those still work by
 * redirecting to it.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const org = await requireOrg();
  const supabase = await createClient();

  const { data: expense } = await supabase
    .from("expenses")
    .select("receipt_path, receipt_url")
    .eq("id", id)
    .eq("org_id", org.id)
    .maybeSingle();

  if (!expense) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (expense.receipt_path) {
    const { data, error } = await supabase.storage.from("receipts").createSignedUrl(expense.receipt_path, 300);
    if (error || !data) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    return NextResponse.redirect(data.signedUrl);
  }

  if (expense.receipt_url) {
    // Legacy public URL from before the bucket went private: re-sign its path.
    const marker = "/storage/v1/object/public/receipts/";
    const at = expense.receipt_url.indexOf(marker);
    if (at >= 0) {
      const path = decodeURIComponent(expense.receipt_url.slice(at + marker.length));
      const { data } = await supabase.storage.from("receipts").createSignedUrl(path, 300);
      if (data) return NextResponse.redirect(data.signedUrl);
    }
    return NextResponse.redirect(expense.receipt_url);
  }

  return NextResponse.json({ error: "No receipt on this expense" }, { status: 404 });
}
