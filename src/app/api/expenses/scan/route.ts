import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getOrgPlan } from "@/lib/billing";
import { canAccess } from "@/config/plans";
import { rateLimit } from "@/lib/rate-limit";
import {
  RECEIPT_MEDIA_TYPES,
  isScanningConfigured,
  scanReceipt,
  scanToExpense,
  type ReceiptMediaType,
} from "@/lib/expenses/scan-receipt";

// Reading a batch of receipts takes a while; each is a separate model call.
export const maxDuration = 300;

const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const CONCURRENCY = 4;

/**
 * Upload receipts/supplier invoices (PDF or image). Each file is stored in the
 * private receipts bucket, read, and saved as an expense with status "review"
 * for a person to check and approve. Nothing is counted as an approved expense
 * until then.
 */
export async function POST(req: NextRequest) {
  const org = await requireOrg();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!canAccess(await getOrgPlan(org.id), "receipt_scanning")) {
    return NextResponse.json({ error: "Receipt scanning is on the Business plan and above." }, { status: 403 });
  }
  if (!isScanningConfigured()) {
    return NextResponse.json({ error: "Receipt scanning isn't switched on yet. You can still add expenses by hand." }, { status: 503 });
  }

  const form = await req.formData().catch(() => null);
  const files = (form?.getAll("files") ?? []).filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "Choose at least one file." }, { status: 400 });
  if (files.length > MAX_FILES) {
    return NextResponse.json({ error: `Upload up to ${MAX_FILES} files at a time.` }, { status: 400 });
  }

  const limit = await rateLimit("receipt-scan", org.id, 200, 24 * 3600);
  if (!limit.success) {
    return NextResponse.json({ error: "Daily scanning limit reached — try again tomorrow." }, { status: 429 });
  }

  const today = new Date().toISOString().slice(0, 10);
  const results: { file: string; ok: boolean; error?: string; expenseId?: string }[] = [];

  async function handle(file: File) {
    const type = (file.type === "image/jpg" ? "image/jpeg" : file.type) as ReceiptMediaType;
    if (!RECEIPT_MEDIA_TYPES.includes(type)) {
      results.push({ file: file.name, ok: false, error: "Use a PDF, JPG, PNG or WebP." });
      return;
    }
    if (file.size > MAX_BYTES) {
      results.push({ file: file.name, ok: false, error: "Files must be under 10 MB." });
      return;
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
    const path = `${org.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from("receipts")
      .upload(path, bytes, { contentType: type });
    if (uploadError) {
      results.push({ file: file.name, ok: false, error: "Upload failed — try again." });
      return;
    }

    const outcome = await scanReceipt(bytes, type);
    const fields = outcome.ok && outcome.scan
      ? scanToExpense(outcome.scan, { currency: org.currency ?? "GBP", today, fileName: file.name })
      : {
          title: file.name.slice(0, 255),
          supplier: null,
          amount: 0,
          vat_amount: 0,
          currency: org.currency ?? "GBP",
          date: today,
          category: "other" as const,
          payment_method: null,
          scan_notes: `${outcome.error ?? "Couldn't read this file."} Fill in the details before approving.`,
        };

    const { data, error } = await supabase
      .from("expenses")
      .insert({
        ...fields,
        org_id: org.id,
        status: "review",
        source: "scan",
        receipt_path: path,
      })
      .select("id")
      .single();

    if (error) {
      await supabase.storage.from("receipts").remove([path]);
      results.push({ file: file.name, ok: false, error: error.message });
      return;
    }
    results.push({ file: file.name, ok: true, expenseId: data.id, error: outcome.ok ? undefined : outcome.error });
  }

  for (let i = 0; i < files.length; i += CONCURRENCY) {
    await Promise.all(files.slice(i, i + CONCURRENCY).map(handle));
  }

  const added = results.filter((r) => r.ok).length;
  if (added > 0) {
    await supabase.from("audit_logs").insert({
      org_id: org.id,
      user_id: user.id,
      action: "expense.scanned",
      entity_type: "expense",
      entity_id: null,
      meta: { files: files.length, added },
    });
  }

  return NextResponse.json({ added, results });
}
