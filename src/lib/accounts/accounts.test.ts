import { describe, expect, it } from "vitest";
import { TAX_YEARS } from "@/config/tax-rates";
import { corporationTax, estimateCompany, estimateSoleTrader, incomeTax } from "./tax";
import { summariseAccounts, ukTaxYear } from "./summary";

const y2627 = TAX_YEARS.find((y) => y.startYear === 2026)!;

describe("tax estimates (2026/27)", () => {
  it("sole trader on £50k profit", () => {
    const e = estimateSoleTrader({ profit: 50_000, otherIncome: 0, adjustments: 0 }, y2627);
    expect(e.incomeTax).toBe(7486);
    expect(e.class4).toBe(2245.8);
  });

  it("sole trader on £100k profit", () => {
    const e = estimateSoleTrader({ profit: 100_000, otherIncome: 0, adjustments: 0 }, y2627);
    expect(e.incomeTax).toBe(27432);
    expect(e.class4).toBe(3256.6);
  });

  it("tapers the personal allowance above £100k", () => {
    expect(incomeTax(110_000, 0, y2627).personalAllowance).toBe(7_570);
  });

  it("corporation tax with marginal relief", () => {
    expect(corporationTax(40_000, y2627)).toBe(7_600);
    expect(corporationTax(100_000, y2627)).toBe(22_750);
    expect(corporationTax(300_000, y2627)).toBe(75_000);
  });

  it("dividends stack on salary", () => {
    const e = estimateCompany({ profit: 80_000, adjustments: 0, directorSalary: 12_570, dividends: 50_000 }, y2627);
    expect(e.dividendTax).toBe(8396.25);
  });
});

describe("summariseAccounts", () => {
  const base = {
    from: "2026-04-06",
    to: "2027-04-05",
    currency: "GBP",
    vatRegistered: true,
    invoices: [
      { id: "a", issue_date: "2026-05-01", status: "paid", currency: "GBP", subtotal: 1000, vat_amount: 200, total: 1200 },
      { id: "b", issue_date: "2026-06-01", status: "sent", currency: "GBP", subtotal: 500, vat_amount: 100, total: 600 },
      { id: "c", issue_date: "2026-06-01", status: "draft", currency: "GBP", subtotal: 999, vat_amount: 0, total: 999 },
      { id: "d", issue_date: "2026-06-01", status: "sent", currency: "USD", subtotal: 50, vat_amount: 0, total: 50 },
    ],
    payments: [{ invoice_id: "a", amount: 1200, currency: "GBP", paid_at: "2026-05-10T10:00:00Z" }],
    creditNotes: [],
    expenses: [
      { date: "2026-05-02", category: "software" as const, amount: 120, vat_amount: 20, currency: "GBP" },
      { date: "2026-03-01", category: "software" as const, amount: 999, vat_amount: 0, currency: "GBP" },
    ],
  };

  it("accruals counts issued invoices, skips drafts and other currencies", () => {
    const s = summariseAccounts({ ...base, basis: "accruals" });
    expect(s.income.net).toBe(1500);
    expect(s.income.vat).toBe(300);
    expect(s.excluded.invoices).toBe(1);
    expect(s.expenses.net).toBe(100);
    expect(s.profit).toBe(1400);
    expect(s.vatReturn.box5).toBe(280);
  });

  it("cash counts money received", () => {
    const s = summariseAccounts({ ...base, basis: "cash" });
    expect(s.income.net).toBe(1000);
    expect(s.income.vat).toBe(200);
  });

  it("without VAT registration the expense cost is gross", () => {
    const s = summariseAccounts({ ...base, basis: "accruals", vatRegistered: false });
    expect(s.expenses.cost).toBe(120);
    expect(s.vatReturn.box1).toBe(0);
  });

  it("works out the UK tax year", () => {
    expect(ukTaxYear(new Date("2026-04-05")).label).toBe("2025/26");
    expect(ukTaxYear(new Date("2026-04-06")).label).toBe("2026/27");
  });
});
