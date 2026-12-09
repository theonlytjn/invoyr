/**
 * Suggests what a bank line is: a client paying an invoice (money in) or an
 * expense (money out). Only suggestions — a person confirms every match.
 */

export interface MatchTxn {
  id: string;
  date: string;
  description: string;
  amount: number;
  direction: "in" | "out";
  currency: string;
}
export interface MatchInvoice {
  id: string;
  invoice_number: string;
  issue_date: string;
  status: string;
  currency: string;
  total: number;
  amount_paid: number;
  late_fee_amount: number | null;
  credit_applied: number | null;
  paid_at: string | null;
  client_name: string;
}
export interface MatchExpense {
  id: string;
  date: string;
  title: string;
  supplier: string | null;
  amount: number;
  currency: string;
}

export type Suggestion =
  | { kind: "record_payment"; invoice: MatchInvoice; score: number; reason: string }
  | { kind: "already_paid"; invoice: MatchInvoice; score: number; reason: string }
  | { kind: "expense"; expense: MatchExpense; score: number; reason: string };

const days = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000;
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));

export function balanceDue(inv: MatchInvoice): number {
  return Math.round((Number(inv.total) + Number(inv.late_fee_amount ?? 0) - Number(inv.amount_paid) - Number(inv.credit_applied ?? 0)) * 100) / 100;
}

export function suggestMatches(
  txn: MatchTxn,
  invoices: MatchInvoice[],
  expenses: MatchExpense[],
  linkedExpenseIds: Set<string>
): Suggestion[] {
  const out: Suggestion[] = [];
  const desc = txn.description.toLowerCase();

  if (txn.direction === "in") {
    for (const inv of invoices) {
      if (inv.currency !== txn.currency || inv.status === "draft" || inv.status === "void") continue;
      if (txn.date < inv.issue_date) continue;
      const mentionsNumber = desc.includes(inv.invoice_number.toLowerCase());
      const clientWords = [...words(inv.client_name)].some((w) => desc.includes(w));
      const open = ["sent", "issued", "overdue", "partial"].includes(inv.status);
      const due = balanceDue(inv);

      if (open && (near(due, txn.amount) || (mentionsNumber && txn.amount < due))) {
        let score = near(due, txn.amount) ? 60 : 30;
        if (mentionsNumber) score += 35;
        if (clientWords) score += 10;
        out.push({
          kind: "record_payment",
          invoice: inv,
          score,
          reason: mentionsNumber ? `Reference mentions ${inv.invoice_number}` : near(due, txn.amount) ? "Same amount as the balance due" : "Part payment",
        });
      } else if (inv.status === "paid" && near(Number(inv.total), txn.amount) && (!inv.paid_at || days(inv.paid_at, txn.date) <= 10)) {
        out.push({
          kind: "already_paid",
          invoice: inv,
          score: 40 + (mentionsNumber ? 35 : 0) + (clientWords ? 10 : 0),
          reason: "Invoice already marked paid for this amount",
        });
      }
    }
  } else {
    for (const e of expenses) {
      if (linkedExpenseIds.has(e.id) || e.currency !== txn.currency || !near(Number(e.amount), txn.amount)) continue;
      const gap = days(e.date, txn.date);
      if (gap > 10) continue;
      const nameHit = [...words(`${e.supplier ?? ""} ${e.title}`)].some((w) => desc.includes(w));
      out.push({
        kind: "expense",
        expense: e,
        score: 60 - gap * 2 + (nameHit ? 25 : 0),
        reason: nameHit ? "Same amount and supplier" : "Same amount, close date",
      });
    }
  }

  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
