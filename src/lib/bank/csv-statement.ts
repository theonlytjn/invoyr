/**
 * Parses a bank statement exported as CSV. UK banks all lay these out a bit
 * differently, so columns are found by name:
 * - a date column ("Date", "Transaction date", "Posting date"…)
 * - a description ("Description", "Details", "Counter Party", "Reference", "Name"…)
 * - either one signed "Amount" column, or separate "Paid in"/"Paid out"
 *   (also "Money in"/"Money out", "Credit"/"Debit")
 * Dates may be DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD or "03 Nov 2026".
 */

export interface StatementLine {
  date: string;
  description: string;
  amount: number;
  direction: "in" | "out";
}

export interface ParseResult {
  lines: StatementLine[];
  skipped: number;
  error?: string;
}

/** RFC-4180-ish CSV splitting with quoted fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");
const find = (headers: string[], names: string[]) => headers.findIndex((h) => names.includes(norm(h)));

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

export function parseStatementDate(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    const month = m[2].padStart(2, "0");
    const day = m[1].padStart(2, "0");
    if (Number(month) > 12 || Number(day) > 31) return null;
    return `${year}-${month}-${day}`;
  }
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

export function parseMoney(raw: string | undefined): number | null {
  if (raw == null) return null;
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/\s*(DR|CR)$/i.test(s)) { negative = /DR$/i.test(s); s = s.replace(/\s*(DR|CR)$/i, ""); }
  s = s.replace(/[£$€,\s]/g, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export function parseStatement(text: string): ParseResult {
  const rows = parseCsv(text);
  // Some banks put account details above the header row: find the first row
  // that has a date-ish column.
  const headerAt = rows.findIndex((r) => find(r, ["date", "transactiondate", "postingdate", "completeddate", "valuedate"]) >= 0);
  if (headerAt < 0) return { lines: [], skipped: 0, error: "Couldn't find a Date column. Export the statement as CSV from your bank and try again." };
  const headers = rows[headerAt];

  const dateIdx = find(headers, ["date", "transactiondate", "postingdate", "completeddate", "valuedate"]);
  const descIdx = find(headers, ["description", "details", "transactiondescription", "narrative", "counterparty", "name", "payee", "merchant", "reference", "memo"]);
  const refIdx = find(headers, ["reference", "paymentreference", "notes", "memo"]);
  const amountIdx = find(headers, ["amount", "value", "amountgbp", "transactionamount"]);
  const inIdx = find(headers, ["paidin", "moneyin", "credit", "creditamount", "in"]);
  const outIdx = find(headers, ["paidout", "moneyout", "debit", "debitamount", "out"]);

  if (amountIdx < 0 && inIdx < 0 && outIdx < 0) {
    return { lines: [], skipped: 0, error: "Couldn't find an Amount (or Paid in / Paid out) column." };
  }

  const lines: StatementLine[] = [];
  let skipped = 0;
  for (const r of rows.slice(headerAt + 1)) {
    const date = parseStatementDate(r[dateIdx] ?? "");
    let amount: number | null = null;
    if (amountIdx >= 0) amount = parseMoney(r[amountIdx]);
    else {
      const paidIn = parseMoney(r[inIdx]) ?? 0;
      const paidOut = parseMoney(r[outIdx]) ?? 0;
      amount = paidIn !== 0 ? Math.abs(paidIn) : paidOut !== 0 ? -Math.abs(paidOut) : null;
    }
    if (!date || amount == null || amount === 0) { skipped++; continue; }
    const desc = [r[descIdx], refIdx >= 0 && refIdx !== descIdx ? r[refIdx] : ""]
      .map((v) => (v ?? "").trim())
      .filter(Boolean)
      .join(" · ");
    lines.push({
      date,
      description: (desc || "Bank transaction").slice(0, 300),
      amount: Math.round(Math.abs(amount) * 100) / 100,
      direction: amount > 0 ? "in" : "out",
    });
  }
  return { lines, skipped };
}

/** Stable id for a statement line so re-uploading the same file adds nothing. */
export function statementLineId(line: StatementLine, occurrence: number): string {
  return `csv:${line.date}:${line.direction}:${line.amount.toFixed(2)}:${line.description.toLowerCase().replace(/\s+/g, " ").slice(0, 80)}:${occurrence}`;
}
