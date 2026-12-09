import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";
import { parseStatement, statementLineId } from "@/lib/bank/csv-statement";

const MAX_BYTES = 5 * 1024 * 1024;
const fields = z.object({
  account_name: z.string().trim().min(1, "Name the account, e.g. 'Starling business'").max(80),
});

/**
 * Upload a bank statement CSV. Lines are stored as bank transactions under a
 * "csv" connection for that account, ready to reconcile. Uploading the same
 * statement twice adds nothing: each line gets a stable id.
 */
export async function POST(req: NextRequest) {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);
  if (!role || !roleCanDo(role, "manage_books")) {
    return NextResponse.json({ error: "You don't have permission to import statements." }, { status: 403 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const parsedFields = fields.safeParse({ account_name: form?.get("account_name") });
  if (!parsedFields.success) return NextResponse.json({ error: parsedFields.error.issues[0]?.message }, { status: 400 });
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a CSV file." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Statements must be under 5 MB." }, { status: 400 });

  const result = parseStatement(await file.text());
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  if (result.lines.length === 0) return NextResponse.json({ error: "No transactions found in that file." }, { status: 400 });

  const supabase = await createClient();
  const accountName = parsedFields.data.account_name;
  const accountId = `csv:${accountName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  const { data: existing } = await supabase
    .from("bank_connections")
    .select("id")
    .eq("org_id", org.id)
    .eq("account_id", accountId)
    .maybeSingle();

  let connectionId = existing?.id as string | undefined;
  if (!connectionId) {
    const { data: created, error } = await supabase
      .from("bank_connections")
      .insert({
        org_id: org.id,
        provider: "csv",
        account_id: accountId,
        account_name: accountName,
        currency: org.currency ?? "GBP",
        access_token: "",
        refresh_token: "",
        token_expires_at: "2999-12-31T00:00:00Z",
      })
      .select("id")
      .single();
    if (error || !created) return NextResponse.json({ error: error?.message ?? "Couldn't save the account." }, { status: 500 });
    connectionId = created.id;
  }

  // Identical lines on the same day (two £5 coffees) are told apart by order.
  const seen = new Map<string, number>();
  const rows = result.lines.map((line) => {
    const base = statementLineId(line, 0);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return {
      org_id: org.id,
      connection_id: connectionId,
      transaction_id: statementLineId(line, n),
      date: line.date,
      description: line.description,
      amount: line.amount,
      direction: line.direction,
      currency: org.currency ?? "GBP",
    };
  });

  const { data: inserted, error: insertError } = await supabase
    .from("bank_transactions")
    .upsert(rows, { onConflict: "connection_id,transaction_id", ignoreDuplicates: true })
    .select("id");
  if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

  await supabase
    .from("bank_connections")
    .update({ last_synced_at: new Date().toISOString() })
    .eq("id", connectionId);

  const added = inserted?.length ?? 0;
  return NextResponse.json({
    added,
    alreadyImported: rows.length - added,
    skipped: result.skipped,
  });
}
