import { NextResponse, type NextRequest } from "next/server";
import { validateApiKey, type ApiKeyAuth } from "@/lib/api-key-auth";
import { orgHasFeature } from "@/lib/billing";
import { rateLimit } from "@/lib/rate-limit";
import { apiError } from "./errors";

const WRITES_PER_MINUTE = 60;

/**
 * The checks every API write route starts with: a valid key, the `write` scope,
 * the rate limit, and a plan that still includes the API.
 */
export async function requireWriteAccess(
  req: NextRequest
): Promise<{ auth: ApiKeyAuth; denied?: undefined } | { auth?: undefined; denied: NextResponse }> {
  const auth = await validateApiKey(req.headers.get("authorization"));
  if (!auth) return { denied: apiError("Invalid or missing API key", 401) };
  if (!auth.scopes.includes("write")) {
    return { denied: apiError("This API key is read-only. Create a key with read and write access.", 403) };
  }

  const { success, retryAfter } = await rateLimit("api-write", auth.keyId, WRITES_PER_MINUTE, 60);
  if (!success) {
    const denied = apiError("Too many requests. Please try again shortly.", 429);
    denied.headers.set("Retry-After", String(retryAfter ?? 60));
    return { denied };
  }

  if (!(await orgHasFeature(auth.orgId, "api_access"))) {
    return { denied: apiError("API access requires the Pro plan.", 403) };
  }

  return { auth };
}

/** What API writes add to their audit rows. */
export function apiAuditMeta(auth: ApiKeyAuth) {
  return { source: "api", api_key_id: auth.keyId };
}
