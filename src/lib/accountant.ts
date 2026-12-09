import { NextResponse } from "next/server";
import { getOrg } from "@/lib/auth";
import { getUserOrgRole } from "@/lib/permissions";

/**
 * Accountants can read everything, work on expenses, record payments and
 * export, but never send anything to the business's clients. The database
 * blocks them from changing sales documents (trigger guard_accountant_writes);
 * this covers the routes that email clients, which must stop *before* sending.
 */
export async function denyAccountant(): Promise<NextResponse | null> {
  const org = await getOrg();
  if (!org) return null;
  const role = await getUserOrgRole(org.id);
  if (role === "accountant") {
    return NextResponse.json(
      { error: "Accountant access can't send emails to clients or change invoices." },
      { status: 403 }
    );
  }
  return null;
}
