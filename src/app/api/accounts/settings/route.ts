import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";

const schema = z
  .object({
    business_type: z.enum(["sole_trader", "limited_company"]).nullable().optional(),
    /** Close the books up to and including this date; null reopens everything. */
    books_locked_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  })
  .refine((v) => v.business_type !== undefined || v.books_locked_until !== undefined, { message: "Nothing to change" });

/**
 * Bookkeeping settings an accountant needs to change: the business type the
 * tax estimate uses, and the period lock. Written with the service client
 * (organisations updates are owner-only under RLS), so the role check here is
 * what guards it.
 */
export async function PATCH(req: NextRequest) {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);
  if (!role || !roleCanDo(role, "manage_books")) {
    return NextResponse.json({ error: "You don't have permission to change this." }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });

  if (parsed.data.books_locked_until && parsed.data.books_locked_until > new Date().toISOString().slice(0, 10)) {
    return NextResponse.json({ error: "You can only close periods that have already ended." }, { status: 400 });
  }

  const service = await createServiceClient();
  const { error } = await service.from("organisations").update(parsed.data).eq("id", org.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (parsed.data.books_locked_until !== undefined) {
    await supabase.from("audit_logs").insert({
      org_id: org.id,
      user_id: user?.id ?? null,
      action: parsed.data.books_locked_until ? "books.locked" : "books.reopened",
      entity_type: "organisation",
      entity_id: org.id,
      meta: { from: org.books_locked_until ?? null, to: parsed.data.books_locked_until },
    });
  }

  return NextResponse.json({ ok: true });
}
