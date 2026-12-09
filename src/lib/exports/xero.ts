import { buildCsv } from "./csv-utils";

// Map VAT rate → Xero TaxType (UK defaults)
function xeroTaxType(vatRate: number): string {
  if (vatRate >= 20) return "OUTPUT2";
  if (vatRate >= 5) return "OUTPUT";
  return "NONE";
}

export interface XeroInvoiceRow {
  contactName: string;
  email: string;
  invoiceNumber: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
  description: string;
  quantity: number;
  unitAmount: number;
  vatRate: number;
  currency: string;
}

export function buildXeroInvoiceCsv(rows: XeroInvoiceRow[]): string {
  const headers = [
    "*ContactName",
    "EmailAddress",
    "*InvoiceNumber",
    "Reference",
    "*InvoiceDate",
    "*DueDate",
    "*Description",
    "*Quantity",
    "*UnitAmount",
    "AccountCode",
    "*TaxType",
    "Currency",
  ];

  const dataRows = rows.map((r) => [
    r.contactName,
    r.email,
    r.invoiceNumber,
    r.reference,
    r.invoiceDate,
    r.dueDate || r.invoiceDate,
    r.description,
    r.quantity,
    r.unitAmount.toFixed(2),
    "200",
    xeroTaxType(r.vatRate),
    r.currency,
  ]);

  return buildCsv(headers, dataRows);
}

export interface XeroContactRow {
  name: string;
  email: string;
  addressLine1: string;
  city: string;
  postcode: string;
  country: string;
}

export function buildXeroContactsCsv(rows: XeroContactRow[]): string {
  const headers = [
    "*Name",
    "EmailAddress",
    "POAddressLine1",
    "POCity",
    "POPostalCode",
    "POCountry",
  ];

  const dataRows = rows.map((r) => [
    r.name,
    r.email,
    r.addressLine1,
    r.city,
    r.postcode,
    r.country,
  ]);

  return buildCsv(headers, dataRows);
}

export interface XeroExpenseRow {
  contactName: string;
  date: string;
  description: string;
  /** Gross amount paid, including VAT. */
  amount: number;
  /** VAT within `amount`. */
  vatAmount?: number;
  currency: string;
  accountCode: string;
}

// Map expense category → Xero account code (Xero's default UK chart of accounts).
export function categoryToXeroAccount(category: string): string {
  const map: Record<string, string> = {
    cost_of_sales:  "310", // Cost of Goods Sold
    subcontractors: "310", // Cost of Goods Sold
    staff:          "477", // Salaries
    travel:         "493", // Travel - National
    premises:       "469", // Rent
    insurance:      "433", // Insurance
    repairs:        "473", // Repairs and Maintenance
    office:         "453", // Office Expenses
    software:       "485", // Subscriptions
    marketing:      "400", // Advertising
    meals:          "420", // Entertainment
    loan_interest:  "437", // Interest Expense
    bank_charges:   "404", // Bank Fees
    bad_debts:      "429", // General Expenses
    professional:   "412", // Consulting & Accounting
    training:       "429", // General Expenses
    equipment:      "720", // Computer Equipment (fixed asset)
    other:          "429", // General Expenses
  };
  return map[category] ?? "429";
}

export function buildXeroExpensesCsv(rows: XeroExpenseRow[]): string {
  const headers = [
    "*ContactName",
    "*InvoiceDate",
    "*Description",
    "*Quantity",
    "*UnitAmount",
    "AccountCode",
    "*TaxType",
    "TaxAmount",
    "Currency",
  ];

  // Amounts are exported tax-exclusive (Xero's default import setting), with
  // the VAT on its own so reclaimable input VAT lands in the VAT return.
  const dataRows = rows.map((r) => {
    const vat = r.vatAmount ?? 0;
    return [
      r.contactName,
      r.date,
      r.description,
      "1",
      (r.amount - vat).toFixed(2),
      r.accountCode,
      vat > 0 ? "INPUT2" : "NONE",
      vat.toFixed(2),
      r.currency,
    ];
  });

  return buildCsv(headers, dataRows);
}
