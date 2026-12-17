import type { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import { apiError } from "./errors";

/**
 * Reads and validates a JSON body, naming the field that failed so an API
 * caller can fix it. An empty body counts as `{}`.
 */
export async function parseJsonBody<S extends z.ZodType>(
  req: NextRequest,
  schema: S
): Promise<{ data: z.infer<S>; denied?: undefined } | { data?: undefined; denied: NextResponse }> {
  const raw = await req.text();
  let body: unknown = {};
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      return { denied: apiError("The request body isn't valid JSON", 400) };
    }
  }

  const parsed = schema.safeParse(body);
  if (parsed.success) return { data: parsed.data };

  const issue = parsed.error.issues[0];
  const field = issue?.path.join(".");
  const message = issue?.message ?? "Invalid request";
  return { denied: apiError(field ? `${field}: ${message}` : message, 400) };
}
