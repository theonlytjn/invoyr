import { NextRequest, NextResponse } from "next/server";
import { expenseCreateSchema, receiptPathBelongsTo } from "@/lib/expenses/schema";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";


export async function GET(req: NextRequest) {
  const org = await requireOrg();
  const supabase = await createClient();
  const { searchParams } = new URL(req.url);

  const category = searchParams.get("category");
  const status = searchParams.get("status");
  const clientId = searchParams.get("client_id");
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  let query = supabase
    .from("expenses")
    .select("*, clients(id, name, company_name)")
    .eq("org_id", org.id)
    .order("date", { ascending: false });

  if (category && category !== "all") query = query.eq("category", category);
  if (clientId) query = query.eq("client_id", clientId);
  if (status === "review" || status === "approved") query = query.eq("status", status);
  if (from) query = query.gte("date", from);
  if (to) query = query.lte("date", to);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ expenses: data });
}

export async function POST(req: NextRequest) {
  const org = await requireOrg();
  const body = await req.json();
  const parsed = expenseCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  }
  if (!receiptPathBelongsTo(parsed.data.receipt_path, org.id)) {
    return NextResponse.json({ error: "Invalid receipt" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("expenses")
    .insert({ ...parsed.data, org_id: org.id, status: "approved", source: "manual" })
    .select("*, clients(id, name, company_name)")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: error.code === "42501" ? 409 : 500 });
  return NextResponse.json({ expense: data }, { status: 201 });
}
