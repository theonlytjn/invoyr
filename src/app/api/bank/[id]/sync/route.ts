import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getOrgPlan } from "@/lib/billing";
import { canAccess } from "@/config/plans";
import { getValidToken, getTransactions } from "@/lib/truelayer/client";
import { encryptToken, decryptToken } from "@/lib/crypto/tokens";
import type { BankConnection } from "@/lib/supabase/types";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const org = await requireOrg();

  const plan = await getOrgPlan(org.id);
  if (!canAccess(plan, "open_banking")) {
    return NextResponse.json({ error: "Open Banking requires the Pro plan." }, { status: 403 });
  }

  const supabase = await createClient();

  // Fetch the connection — ensure it belongs to this org
  const { data: connection, error: connErr } = await supabase
    .from("bank_connections")
    .select("*")
    .eq("id", id)
    .eq("org_id", org.id)
    .single();

  if (connErr || !connection) {
    return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  }

  // Decrypt the stored tokens before use; re-encrypt any refreshed tokens.
  const decryptedConnection = {
    ...connection,
    access_token: decryptToken(connection.access_token),
    refresh_token: decryptToken(connection.refresh_token),
  } as BankConnection;

  // Get a valid access token, refreshing if needed
  const accessToken = await getValidToken(
    decryptedConnection,
    async (tokens) => {
      await supabase
        .from("bank_connections")
        .update({
          access_token: encryptToken(tokens.access_token),
          refresh_token: encryptToken(tokens.refresh_token),
          token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        })
        .eq("id", id);
    },
  );

  // Fetch last 90 days of transactions
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const transactions = await getTransactions(accessToken, connection.account_id, from, to);

  // Store money out (for expenses) and money in (for reconciling against
  // invoices). Amounts are kept positive with a direction.
  const debits = transactions.filter((t) => t.amount !== 0);

  if (debits.length > 0) {
    const rows = debits.map((t) => ({
      direction: t.amount < 0 ? "out" : "in",
      org_id: org.id,
      connection_id: id,
      transaction_id: t.transaction_id,
      date: t.timestamp.slice(0, 10),
      description: t.description,
      amount: Math.abs(t.amount),
      currency: t.currency,
      merchant_name: t.merchant_name ?? null,
      transaction_category: t.transaction_category ?? null,
    }));

    await supabase
      .from("bank_transactions")
      .upsert(rows, { onConflict: "connection_id,transaction_id", ignoreDuplicates: true });
  }

  // Update last_synced_at
  await supabase
    .from("bank_connections")
    .update({ last_synced_at: new Date().toISOString() })
    .eq("id", id);

  // Return count of pending (not yet imported) transactions
  const { count } = await supabase
    .from("bank_transactions")
    .select("*", { count: "exact", head: true })
    .eq("connection_id", id)
    .eq("direction", "out")
    .is("expense_id", null);

  return NextResponse.json({ ok: true, synced: debits.length, pending: count ?? 0 });
}
