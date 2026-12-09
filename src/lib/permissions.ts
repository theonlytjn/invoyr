import { createClient } from "./supabase/server";

/**
 * accountant: an outside bookkeeper/accountant. Reads everything, works on
 * expenses and reconciliation, records payments, exports and closes periods,
 * but can't create, change or send sales documents. Free on every plan and
 * not counted as a seat.
 */
export type OrgRole = "owner" | "admin" | "finance" | "member" | "accountant";

export type OrgAction =
  | "create_invoice"
  | "send_invoice"
  | "void_invoice"
  | "delete_invoice"
  | "record_payment"
  | "export_csv"
  | "manage_team"
  | "manage_billing"
  | "manage_settings"
  | "view_reports"
  | "manage_books"
  | "transfer_ownership";

const ROLE_PERMISSIONS: Record<OrgAction, OrgRole[]> = {
  create_invoice:     ["owner", "admin", "finance", "member"],
  send_invoice:       ["owner", "admin", "finance", "member"],
  void_invoice:       ["owner", "admin"],
  delete_invoice:     ["owner", "admin"],
  record_payment:     ["owner", "admin", "finance", "accountant"],
  export_csv:         ["owner", "admin", "finance", "accountant"],
  manage_team:        ["owner", "admin"],
  manage_billing:     ["owner"],
  manage_settings:    ["owner", "admin"],
  view_reports:       ["owner", "admin", "finance", "accountant"],
  manage_books:       ["owner", "admin", "finance", "accountant"],
  transfer_ownership: ["owner"],
};

export function roleCanDo(role: string, action: OrgAction): boolean {
  return (ROLE_PERMISSIONS[action] as string[]).includes(role);
}

export async function getUserOrgRole(orgId: string): Promise<OrgRole | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .single();

  return (data?.role as OrgRole) ?? null;
}

export async function requireOrgPermission(orgId: string, action: OrgAction): Promise<{ error: string; status: number } | null> {
  const role = await getUserOrgRole(orgId);
  if (!role) return { error: "Unauthorized", status: 401 };
  if (!roleCanDo(role, action)) return { error: "Insufficient permissions", status: 403 };
  return null;
}
