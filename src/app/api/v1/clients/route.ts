import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { validateApiKey } from "@/lib/api-key-auth";
import { parseJsonBody } from "@/lib/api/body";
import { apiError, serverError } from "@/lib/api/errors";
import { apiAuditMeta, requireWriteAccess } from "@/lib/api/write-access";
import {
  announceClientCreated,
  apiClientSchema,
  findClientsByEmail,
  findOrCreateClient,
} from "@/lib/clients/find-or-create";
import { isValidEmail } from "@/lib/email-recipients";

export async function GET(req: NextRequest) {
  const auth = await validateApiKey(req.headers.get("authorization"));
  if (!auth) return NextResponse.json({ error: "Invalid or missing API key" }, { status: 401 });

  const { searchParams } = req.nextUrl;
  const limit = Math.min(Number(searchParams.get("limit") ?? 50), 100);
  const offset = Number(searchParams.get("offset") ?? 0);

  const supabase = createServiceClient();

  const email = searchParams.get("email");
  if (email !== null) {
    // Refused rather than ignored: ignoring a blank filter would return every
    // client, and a caller taking the first would bill the wrong one.
    if (!isValidEmail(email)) return apiError("email: Not a valid email address", 400);
    const { data, error } = await findClientsByEmail(supabase, auth.orgId, email);
    if (error) return serverError("v1/clients: find by email", error);
    return NextResponse.json({ data: data.slice(offset, offset + limit), total: data.length, limit, offset });
  }

  const { data, error, count } = await supabase
    .from("clients")
    .select("*", { count: "exact" })
    .eq("org_id", auth.orgId)
    .eq("archived", false)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) return serverError("v1/clients: list", error);
  return NextResponse.json({ data, total: count ?? 0, limit, offset });
}

/** Creates a client, or returns the live one that already has this email. */
export async function POST(req: NextRequest) {
  const { auth, denied } = await requireWriteAccess(req);
  if (denied) return denied;

  const body = await parseJsonBody(req, apiClientSchema);
  if (body.denied) return body.denied;

  const supabase = createServiceClient();
  const result = await findOrCreateClient(supabase, auth.orgId, body.data);
  if (!result.client) return serverError("v1/clients: create", result.error);

  if (result.created) await announceClientCreated(supabase, result.client, apiAuditMeta(auth));

  return NextResponse.json(
    { data: result.client, created: result.created },
    { status: result.created ? 201 : 200 }
  );
}
