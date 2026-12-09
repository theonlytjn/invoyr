---
title: INV-010 Accounts toolkit (accountant-ready books)
version: 1.0
status: Shipped
owner: Product / Engineering
last_updated: 2026-12-09
---

# INV-010 — Accounts toolkit

Makes an Invoyr account something an accountant can work from: expenses with
receipts and VAT, HMRC-aligned categories, bank reconciliation, a period
summary with VAT and tax estimates, a year-end pack, a free Accountant role and
a period lock.

User guides: `/help/getting-ready-for-your-accountant` (customers) and
`/help/accounts-for-accountants` (accountants).

## 1. Receipt scanning (Business+)

- `POST /api/expenses/scan` — multipart `files` (≤10 per request, ≤10 MB, PDF/JPG/PNG/WebP).
  Each file goes to the private `receipts` bucket at `<org_id>/…`, is read by
  Claude (`src/lib/expenses/scan-receipt.ts`, structured output via Zod), and is
  inserted as an expense with `status = 'review'`, `source = 'scan'`.
- Model: `RECEIPT_SCAN_MODEL` env, default `claude-opus-4-8`. Needs `ANTHROPIC_API_KEY`;
  without it the route returns 503 and the UI explains manual entry still works.
- Rate limit: 200 scans/org/day. Plan feature `receipt_scanning`.
- `scanToExpense` never invents a total or date: unreadable totals become 0 (allowed
  only while in review by `expenses_amount_check`) with a note for the reviewer.
- `POST /api/expenses/approve { ids }` approves review items that have an amount.
- AI principle: nothing scanned counts until a person approves it.

## 2. Expenses

New columns: `vat_amount` (VAT within the gross `amount`), `supplier`,
`payment_method`, `status` (`review` | `approved`), `source` (`manual` | `scan` | `bank`),
`receipt_path`, `scan_notes`. Validation: `src/lib/expenses/schema.ts`.

Categories live in `src/config/expense-categories.ts`, mapped to SA103F headings
and box numbers, with a tax treatment (`allowable` | `capital` | `review`). The
DB check constraint must match that list.

Receipts bucket is private. Read through `GET /api/expenses/[id]/receipt`
(5-minute signed URL; legacy public URLs are re-signed).

Only `approved` expenses appear in the main list, reports, Xero/QuickBooks
exports and the year-end pack.

## 3. Accountant role

`org_members.role = 'accountant'`. Free on every plan, not counted against
`TEAM_MEMBER_CAP`; Starter plans see an accountant-only invite on Settings → Team.

- Permissions (`src/lib/permissions.ts`): `record_payment`, `export_csv`,
  `view_reports`, `manage_books`.
- DB trigger `guard_accountant_writes` blocks accountants changing invoices
  (except payment columns), clients, estimates, recurring invoices, credit notes
  and their line items.
- `denyAccountant()` (`src/lib/accountant.ts`) stops client-emailing routes
  before they send (invoice send/remind/void, bulk send/remind/void, estimate
  send, statement email, credit notes).
- Invoice page shows read-only actions for accountants.

## 4. Accounts page (`/accounts`)

Maths in `src/lib/accounts/summary.ts` (pure, tested):

- Accruals: issued (non-draft, non-void) invoices by issue date, less credit
  notes, plus late fees (outside VAT scope). Cash: payments by `paid_at`.
- Discounts reduce gross, so net/VAT are scaled by `total / (subtotal + vat)`.
- Only the org currency is counted; others are reported as excluded.
- Not VAT registered → expense cost is gross and VAT boxes are 0.
- VAT return estimate: boxes 1, 3, 4, 5, 6, 7 (2, 8, 9 = 0).

Tax estimate in `src/lib/accounts/tax.ts` with rates in `src/config/tax-rates.ts`
(one object per tax year — add the new year each April). Sole trader: income tax
+ Class 4 NI with allowance taper; company: corporation tax with marginal relief,
director salary + dividends. England/Wales/NI only. Always labelled as an
estimate to be checked by a qualified accountant.

`PATCH /api/accounts/settings` saves `business_type` and `books_locked_until`
(role `manage_books`, audited).

## 5. Year-end pack

`GET /api/exports/year-end?from&to&basis&pdfs` → ZIP: `summary.csv`,
`invoices.csv`, `invoice-pdfs/` (max 200), `payments-received.csv`,
`credit-notes.csv`, `expenses.csv`, `receipts/` (renamed
`date_supplier_amount.ext`), `README.txt` listing gaps. CSV cells are guarded
against formula injection.

## 6. Reconciliation (`/accounts/reconcile`)

- `POST /api/bank/statement` — CSV statement upload (`src/lib/bank/csv-statement.ts`
  finds columns by name; signed amount or paid in/out). Stored under a
  `bank_connections` row with `provider = 'csv'`; stable `transaction_id` makes
  re-uploads idempotent.
- `bank_transactions.direction` (`in` | `out`, amount always positive),
  `invoice_id`, `reconciled_at`, `ignored`. TrueLayer sync now stores money in too.
- Suggestions (`src/lib/bank/match.ts`): money in → unpaid invoice with the same
  balance or whose number is in the reference (records the payment via
  `/api/invoices/[id]/record-payment`), or an already-paid invoice; money out →
  expense with the same amount within 10 days.
- `POST /api/bank/reconcile` — `match_invoice`, `match_expense`,
  `create_expense`, `ignore`, `undo` (audited).

## 7. Period lock

`organisations.books_locked_until`. Triggers `guard_locked_expenses`,
`guard_locked_invoices` (figures/dates/void) and `guard_locked_invoice_items`
reject changes dated on/before the lock for signed-in users. Payments can still
be recorded. Service-role jobs (crons, webhooks) are not blocked.

## Not yet

- Making Tax Digital (quarterly updates to HMRC) — needs HMRC recognition.
- Custom expense categories per business.
- Email-in receipts (forwarding address).
- Multi-currency conversion in the summary.
