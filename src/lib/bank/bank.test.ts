import { describe, expect, it } from "vitest";
import { parseMoney, parseStatement, parseStatementDate } from "./csv-statement";
import { suggestMatches, type MatchInvoice } from "./match";

describe("parseStatement", () => {
  it("reads a signed Amount column (Monzo/Starling style)", () => {
    const csv = 'Date,Counter Party,Reference,Amount (GBP),Balance\n03/11/2026,Finer Fleet,INV-0018,75.00,500\n04/11/2026,Adobe,,-19.97,480.03\n';
    const r = parseStatement(csv);
    expect(r.error).toBeUndefined();
    expect(r.lines).toEqual([
      { date: "2026-11-03", description: "Finer Fleet · INV-0018", amount: 75, direction: "in" },
      { date: "2026-11-04", description: "Adobe", amount: 19.97, direction: "out" },
    ]);
  });

  it("reads Paid in / Paid out columns and skips preamble", () => {
    const csv = 'Account,12345678\n\nDate,Description,Paid out,Paid in\n"5 Nov 2026","Rent, studio","1,200.00",\n2026-11-06,Client,,300\n';
    const r = parseStatement(csv);
    expect(r.lines.map((l) => [l.date, l.amount, l.direction])).toEqual([
      ["2026-11-05", 1200, "out"],
      ["2026-11-06", 300, "in"],
    ]);
  });

  it("explains a file it can't read", () => {
    expect(parseStatement("foo,bar\n1,2").error).toContain("Date");
  });

  it("parses odd money and dates", () => {
    expect(parseMoney("(12.50)")).toBe(-12.5);
    expect(parseMoney("£1,234.56")).toBe(1234.56);
    expect(parseMoney("10.00 DR")).toBe(-10);
    expect(parseStatementDate("31-12-26")).toBe("2026-12-31");
    expect(parseStatementDate("13/13/2026")).toBeNull();
  });
});

describe("suggestMatches", () => {
  const inv: MatchInvoice = {
    id: "i1", invoice_number: "INV-0018", issue_date: "2026-11-01", status: "sent", currency: "GBP",
    total: 75, amount_paid: 0, late_fee_amount: 0, credit_applied: 0, paid_at: null, client_name: "Finer Fleet",
  };

  it("suggests recording a payment for the matching invoice", () => {
    const s = suggestMatches({ id: "t", date: "2026-11-03", description: "FINER FLEET INV-0018", amount: 75, direction: "in", currency: "GBP" }, [inv], [], new Set());
    expect(s[0]).toMatchObject({ kind: "record_payment", invoice: { id: "i1" } });
  });

  it("ignores payments dated before the invoice", () => {
    const s = suggestMatches({ id: "t", date: "2026-10-03", description: "x", amount: 75, direction: "in", currency: "GBP" }, [inv], [], new Set());
    expect(s).toHaveLength(0);
  });

  it("matches money out to an expense of the same amount", () => {
    const s = suggestMatches(
      { id: "t", date: "2026-11-04", description: "ADOBE *CREATIVE", amount: 19.97, direction: "out", currency: "GBP" },
      [],
      [{ id: "e1", date: "2026-11-03", title: "Creative Cloud", supplier: "Adobe", amount: 19.97, currency: "GBP" }],
      new Set()
    );
    expect(s[0]).toMatchObject({ kind: "expense", reason: "Same amount and supplier" });
  });
});
