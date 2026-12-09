import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_VALUES } from "@/config/expense-categories";
import type { ExpenseCategory } from "@/lib/supabase/types";

/**
 * Reads a receipt or supplier invoice (PDF or photo) and pulls out the fields
 * an expense needs. The result is only ever a suggestion: scanned expenses are
 * saved with status "review" and a person approves them (AI principle: never
 * change financial records without confirmation).
 */

export const RECEIPT_MEDIA_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type ReceiptMediaType = (typeof RECEIPT_MEDIA_TYPES)[number];

const ScanResult = z.object({
  is_receipt: z.boolean().describe("False if the document isn't a receipt, bill or supplier invoice"),
  supplier: z.string().nullable().describe("Business that was paid, e.g. 'Adobe' or 'Shell'"),
  description: z.string().describe("Short description of what was bought, max 80 characters"),
  date: z.string().nullable().describe("Date of purchase or invoice date as YYYY-MM-DD"),
  total: z.number().nullable().describe("Total amount paid including VAT"),
  vat: z.number().nullable().describe("VAT included in the total; 0 if none shown"),
  currency: z.string().nullable().describe("ISO 4217 code, e.g. GBP"),
  category: z.enum(EXPENSE_CATEGORY_VALUES),
  payment_method: z.enum(["card", "bank_transfer", "direct_debit", "cash", "other"]).nullable(),
  confidence: z.enum(["high", "medium", "low"]).describe("How sure you are of the total and date"),
  notes: z.string().nullable().describe("Anything the reviewer should check, e.g. unreadable total; null if nothing"),
});
export type ReceiptScan = z.infer<typeof ScanResult>;

const CATEGORY_GUIDE = EXPENSE_CATEGORIES.map((c) => `- ${c.value}: ${c.label} — ${c.hint}`).join("\n");

const SYSTEM = `You extract expense details from UK small-business receipts and supplier invoices for bookkeeping.
Read only what the document shows. Never guess a total or date you can't see: use null and say so in notes.
"total" is the full amount paid including VAT. "vat" is the VAT within that total (0 if the document shows no VAT).
Pick the closest category:
${CATEGORY_GUIDE}`;

export function isScanningConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/** Model is configurable so cost can be tuned without a code change. */
const MODEL = process.env.RECEIPT_SCAN_MODEL || "claude-opus-4-8";

export interface ScanOutcome {
  ok: boolean;
  scan?: ReceiptScan;
  error?: string;
}

export async function scanReceipt(bytes: Buffer, mediaType: ReceiptMediaType): Promise<ScanOutcome> {
  if (!isScanningConfigured()) return { ok: false, error: "Receipt scanning isn't set up yet." };

  const client = new Anthropic();
  const data = bytes.toString("base64");
  const source =
    mediaType === "application/pdf"
      ? ({ type: "document", source: { type: "base64", media_type: "application/pdf", data } } as const)
      : ({ type: "image", source: { type: "base64", media_type: mediaType, data } } as const);

  try {
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      messages: [{ role: "user", content: [source, { type: "text", text: "Extract the expense details." }] }],
      output_config: { format: zodOutputFormat(ScanResult) },
    });

    if (response.stop_reason === "refusal") return { ok: false, error: "This file couldn't be read." };
    const scan = response.parsed_output;
    if (!scan) return { ok: false, error: "This file couldn't be read." };
    return { ok: true, scan };
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return { ok: false, error: "Too many receipts at once — try again in a minute." };
    if (err instanceof Anthropic.APIError) {
      console.error("[scan-receipt] API error", err.status, err.message);
      return { ok: false, error: "The receipt reader is unavailable right now." };
    }
    console.error("[scan-receipt] failed", err);
    return { ok: false, error: "This file couldn't be read." };
  }
}

/** Turn a scan into safe expense column values. Pure, so it's testable. */
export function scanToExpense(scan: ReceiptScan, fallback: { currency: string; today: string; fileName: string }) {
  const total = scan.total != null && Number.isFinite(scan.total) && scan.total > 0 ? round2(scan.total) : 0;
  let vat = scan.vat != null && Number.isFinite(scan.vat) && scan.vat > 0 ? round2(scan.vat) : 0;
  if (vat > total) vat = 0;
  const date = scan.date && /^\d{4}-\d{2}-\d{2}$/.test(scan.date) && !Number.isNaN(Date.parse(scan.date)) ? scan.date : fallback.today;
  const currency = scan.currency && /^[A-Z]{3}$/.test(scan.currency.toUpperCase()) ? scan.currency.toUpperCase() : fallback.currency;
  const title = (scan.description || scan.supplier || fallback.fileName).trim().slice(0, 255) || fallback.fileName;
  const notes: string[] = [];
  if (!scan.is_receipt) notes.push("This may not be a receipt.");
  if (total === 0) notes.push("Total couldn't be read — enter it before approving.");
  if (!scan.date) notes.push("Date couldn't be read — set to today.");
  if (scan.confidence !== "high") notes.push(`Reader confidence: ${scan.confidence}.`);
  if (scan.notes) notes.push(scan.notes);
  return {
    title,
    supplier: scan.supplier?.trim().slice(0, 200) || null,
    amount: total,
    vat_amount: vat,
    currency,
    date,
    category: scan.category as ExpenseCategory,
    payment_method: scan.payment_method,
    scan_notes: notes.length ? notes.join(" ").slice(0, 1000) : null,
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
