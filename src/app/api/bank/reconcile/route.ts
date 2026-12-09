import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";
import { EXPENSE_CATEGORY_VALUES } from "@/config/expense-categories";

const schema = z.discriminatedUnion("action", [
  /** Link money in to an invoice (its payment is recorded separately first). */
  z.object({ action: z.literal("match_invoice"), transaction_id: z.string().uuid(), invoice_id: z.string().uuid() }),
  z.object({ action: z.literal("match_expense"), transaction_id: z.string().uuid(), expense_id: z.string().uuid() }),
  z.object({
    action: z.literal("create_expense"),
    transaction_id: z.string().uuid(),
    category: z.enum(EXPENSE_CATEGORY_VALUES),
    title: z.string().trim().min(1).max(255).optional(),
  }),
  /** Transfers between your own accounts, owner's drawings, loans, refunds… */
  z.object({ action: z.literal("ignore"), transaction_id: z.string().uuid(), note: z.string().max(200).optional() }),
  z.object({ action: z.literal("undo"), transaction_id: z.string().uuid() }),
]);

export async function POST(req: NextRequest) {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);
  if (!role || !roleCanDo(role, "manage_books")) {
    return NextResponse.json({ error: "You don't have permission to reconcile." }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const body = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: txn } = await supabase
    .from("bank_transactions")
    .select("id, date, description, merchant_name, amount, currency, direction, expense_id, invoice_id")
    .eq("id", body.transaction_id)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!txn) return NextResponse.json({ error: "Transaction not found" }, { status: 404 });

  const now = new Date().toISOString();
  let patch: Record<string, unknown>;

  switch (body.action) {
    case "match_invoice": {
      if (txn.direction !== "in") return NextResponse.json({ error: "Only money in can be matched to an invoice." }, { status: 400 });
      const { data: inv } = await supabase.from("invoices").select("id").eq("id", body.invoice_id).eq("org_id", org.id).maybeSingle();
      if (!inv) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
      patch = { invoice_id: inv.id, reconciled_at: now, ignored: false };
      break;
    }
    case "match_expense": {
      if (txn.direction !== "out") return NextResponse.json({ error: "Only money out can be matched to an expense." }, { status: 400 });
      const { data: exp } = await supabase.from("expenses").select("id").eq("id", body.expense_id).eq("org_id", org.id).maybeSingle();
      if (!exp) return NextResponse.json({ error: "Expense not found" }, { status: 404 });
      patch = { expense_id: exp.id, reconciled_at: now, ignored: false };
      break;
    }
    case "create_expense": {
      if (txn.direction !== "out") return NextResponse.json({ error: "Only money out can become an expense." }, { status: 400 });
      const { data: exp, error } = await supabase
        .from("expenses")
        .insert({
          org_id: org.id,
          title: (body.title ?? txn.merchant_name ?? txn.description).slice(0, 255),
          supplier: txn.merchant_name ?? null,
          category: body.category,
          amount: txn.amount,
          vat_amount: 0,
          currency: txn.currency,
          date: txn.date,
          notes: txn.description,
          payment_method: "card",
          source: "bank",
          status: "approved",
        })
        .select("id")
        .single();
      if (error || !exp) {
        return NextResponse.json({ error: error?.message ?? "Couldn't create the expense." }, { status: error?.code === "42501" ? 409 : 500 });
      }
      patch = { expense_id: exp.id, reconciled_at: now, ignored: false };
      break;
    }
    case "ignore":
      patch = { ignored: true, reconciled_at: now };
      break;
    case "undo":
      // Unlinks only. An expense created from the line stays; delete it from Expenses if needed.
      patch = { ignored: false, reconciled_at: null, invoice_id: null, expense_id: null };
      break;
  }

  const { error: updateError } = await supabase
    .from("bank_transactions")
    .update(patch)
    .eq("id", txn.id)
    .eq("org_id", org.id);
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: org.id,
    user_id: user?.id ?? null,
    action: `bank.${body.action}`,
    entity_type: "bank_transaction",
    entity_id: txn.id,
    meta: { amount: txn.amount, direction: txn.direction, ...("invoice_id" in body ? { invoice_id: body.invoice_id } : {}), ...("expense_id" in body ? { expense_id: body.expense_id } : {}) },
  });

  return NextResponse.json({ ok: true, ...patch });
}
