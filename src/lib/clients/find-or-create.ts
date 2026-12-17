import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { runInBackground } from "@/lib/background";
import { isValidEmail } from "@/lib/email-recipients";
import { dispatchWebhook } from "@/lib/webhooks/dispatch";
import type { Client } from "@/lib/supabase/types";

const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => v || null);

/** A client as the API accepts it. Email is required: the point is to send to them. */
export const apiClientSchema = z.object({
  name: z.string().trim().min(1, "Client name is required").max(200),
  email: z.string().trim().max(320).refine(isValidEmail, "A valid client email is required"),
  company_name: optionalText(200),
  phone: optionalText(50),
  address_line1: optionalText(200),
  address_line2: optionalText(200),
  city: optionalText(100),
  postcode: optionalText(20),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Country must be a two-letter code").transform((v) => v.toUpperCase()).default("GB"),
  vat_number: optionalText(50),
  notes: optionalText(5000),
});

export type ApiClientInput = z.infer<typeof apiClientSchema>;

/**
 * Live clients in the org with this email, oldest first, whatever the case.
 *
 * `ilike` is the only case-insensitive operator PostgREST has, so the wildcards
 * are escaped. `*` can't be (PostgREST reads it as `%`), hence the second check.
 */
export async function findClientsByEmail(
  supabase: SupabaseClient,
  orgId: string,
  email: string
): Promise<{ data: Client[]; error: { message: string } | null }> {
  const wanted = email.trim().toLowerCase();
  const { data, error } = await supabase
    .from("clients")
    .select("*")
    .eq("org_id", orgId)
    .eq("archived", false)
    .ilike("email", wanted.replace(/[\\%_]/g, "\\$&"))
    .order("created_at", { ascending: true });

  const matches = ((data ?? []) as Client[]).filter((c) => c.email?.toLowerCase() === wanted);
  return { data: matches, error };
}

export async function findOrCreateClient(
  supabase: SupabaseClient,
  orgId: string,
  input: ApiClientInput
): Promise<{ client: Client; created: boolean; error?: undefined } | { client?: undefined; error: string }> {
  const { data: existing, error: findError } = await findClientsByEmail(supabase, orgId, input.email);
  if (findError) return { error: findError.message };
  if (existing[0]) return { client: existing[0], created: false };

  const { data: client, error } = await supabase
    .from("clients")
    .insert({ org_id: orgId, ...input })
    .select()
    .single();

  if (error || !client) return { error: error?.message ?? "Failed to create client" };
  return { client: client as Client, created: true };
}

/** The audit row and `client.created` webhook for a client the API created. */
export async function announceClientCreated(
  supabase: SupabaseClient,
  client: Client,
  auditMeta: Record<string, unknown>
): Promise<void> {
  const { error } = await supabase.from("audit_logs").insert({
    org_id: client.org_id,
    action: "client.created",
    entity_type: "client",
    entity_id: client.id,
    meta: { name: client.name, ...auditMeta },
  });
  if (error) console.error("client.created audit log failed", error);

  runInBackground("webhook client.created", () =>
    dispatchWebhook(client.org_id, "client.created", {
      id: client.id,
      client_id: client.id,
      name: client.name,
      email: client.email,
      company_name: client.company_name,
    })
  );
}
