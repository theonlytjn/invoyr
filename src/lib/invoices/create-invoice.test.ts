import { describe, expect, it } from "vitest";
import { buildInvoiceFields } from "./create-invoice";

const items = [{ description: "x", quantity: 2, unit_price: 50, vat_rate: 20 }];

describe("buildInvoiceFields", () => {
  it("computes the totals and blanks empty text", () => {
    expect(buildInvoiceFields({ clientId: "", issueDate: "2026-12-16", dueDate: "", notes: "", items })).toEqual({
      client_id: null, template: "tjn_classic", issue_date: "2026-12-16", due_date: null, currency: "GBP",
      subtotal: 100, vat_amount: 20, discount: 0, discount_reason: null, total: 120,
      notes: null, terms: null, po_number: null, accept_card: true,
    });
  });

  it("keeps a discount reason only beside a discount", () => {
    const base = { clientId: null, issueDate: "2026-12-16", items, discountReason: " Loyalty " };
    expect(buildInvoiceFields(base).discount_reason).toBeNull();
    expect(buildInvoiceFields({ ...base, discount: 20 })).toMatchObject({ discount_reason: "Loyalty", total: 100 });
  });
});
