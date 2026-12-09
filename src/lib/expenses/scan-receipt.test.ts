import { describe, expect, it } from "vitest";
import { scanToExpense, type ReceiptScan } from "./scan-receipt";
import { expenseCreateSchema, receiptPathBelongsTo } from "./schema";

const base: ReceiptScan = {
  is_receipt: true,
  supplier: "Adobe",
  description: "Creative Cloud subscription",
  date: "2026-11-03",
  total: 19.97,
  vat: 3.33,
  currency: "gbp",
  category: "software",
  payment_method: "card",
  confidence: "high",
  notes: null,
};
const fallback = { currency: "GBP", today: "2026-12-09", fileName: "scan.pdf" };

describe("scanToExpense", () => {
  it("maps a clean scan", () => {
    const e = scanToExpense(base, fallback);
    expect(e).toMatchObject({ title: "Creative Cloud subscription", supplier: "Adobe", amount: 19.97, vat_amount: 3.33, currency: "GBP", date: "2026-11-03", category: "software", scan_notes: null });
  });

  it("never invents a total or date", () => {
    const e = scanToExpense({ ...base, total: null, date: null, confidence: "low" }, fallback);
    expect(e.amount).toBe(0);
    expect(e.date).toBe("2026-12-09");
    expect(e.scan_notes).toContain("Total couldn't be read");
    expect(e.scan_notes).toContain("Date couldn't be read");
  });

  it("drops VAT larger than the total and bad dates", () => {
    const e = scanToExpense({ ...base, vat: 50, date: "03/11/2026" }, fallback);
    expect(e.vat_amount).toBe(0);
    expect(e.date).toBe("2026-12-09");
  });
});

describe("expense schema", () => {
  it("rejects VAT above the total", () => {
    const r = expenseCreateSchema.safeParse({ title: "x", category: "office", amount: 10, vat_amount: 12, date: "2026-01-01" });
    expect(r.success).toBe(false);
  });
  it("keeps receipts inside the org folder", () => {
    expect(receiptPathBelongsTo("org1/a.pdf", "org1")).toBe(true);
    expect(receiptPathBelongsTo("org2/a.pdf", "org1")).toBe(false);
    expect(receiptPathBelongsTo("org1/../org2/a.pdf", "org1")).toBe(false);
    expect(receiptPathBelongsTo(null, "org1")).toBe(true);
  });
});
