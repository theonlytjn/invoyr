import { buildCsv } from "./csv-utils";

export interface QboInvoiceRow {
  invoiceNo: string;
  customer: string;
  invoiceDate: string;
  dueDate: string;
  description: string;
  quantity: number;
  rate: number;
  vatRate: number;
  currency: string;
}

export function buildQboInvoiceCsv(rows: QboInvoiceRow[]): string {
  const headers = [
    "InvoiceNo",
    "Customer",
    "InvoiceDate",
    "DueDate",
    "Item(Product/Service)",
    "ItemDescription",
    "ItemQuantity",
    "ItemRate",
    "ItemTaxCode",
    "Currency",
  ];

  const dataRows = rows.map((r) => [
    r.invoiceNo,
    r.customer,
    r.invoiceDate,
    r.dueDate || r.invoiceDate,
    "Service",
    r.description,
    r.quantity,
    r.rate.toFixed(2),
    r.vatRate > 0 ? "TAX" : "NON",
    r.currency,
  ]);

  return buildCsv(headers, dataRows);
}

export interface QboCustomerRow {
  displayName: string;
  companyName: string;
  email: string;
  billingStreet: string;
  billingCity: string;
  billingPostcode: string;
  billingCountry: string;
}

export function buildQboCustomersCsv(rows: QboCustomerRow[]): string {
  const headers = [
    "Customer Display Name",
    "Company Name",
    "Email",
    "Billing Street",
    "Billing City",
    "Billing Postal Code",
    "Billing Country",
  ];

  const dataRows = rows.map((r) => [
    r.displayName,
    r.companyName,
    r.email,
    r.billingStreet,
    r.billingCity,
    r.billingPostcode,
    r.billingCountry,
  ]);

  return buildCsv(headers, dataRows);
}

export interface QboExpenseRow {
  txnDate: string;
  vendor: string;
  description: string;
  category: string;
  amount: number;
  currency: string;
}

// Map expense category → QuickBooks account name
export function categoryToQboAccount(category: string): string {
  const map: Record<string, string> = {
    cost_of_sales:  "Cost of Goods Sold",
    subcontractors: "Subcontractors",
    staff:          "Payroll Expenses",
    travel:         "Travel",
    premises:       "Rent or Lease",
    insurance:      "Insurance",
    repairs:        "Repairs and Maintenance",
    office:         "Office Supplies & Materials",
    software:       "Computer and Internet Expenses",
    marketing:      "Advertising/Promotional",
    meals:          "Meals and Entertainment",
    loan_interest:  "Interest Paid",
    bank_charges:   "Bank Charges",
    bad_debts:      "Bad Debts",
    professional:   "Legal and Professional Fees",
    training:       "Training",
    equipment:      "Equipment",
    other:          "Other Business Expenses",
  };
  return map[category] ?? "Other Business Expenses";
}

export function buildQboExpensesCsv(rows: QboExpenseRow[]): string {
  const headers = [
    "TxnDate",
    "Vendor/Payee",
    "Description",
    "Account",
    "Amount",
    "Currency",
  ];

  const dataRows = rows.map((r) => [
    r.txnDate,
    r.vendor,
    r.description,
    r.category,
    r.amount.toFixed(2),
    r.currency,
  ]);

  return buildCsv(headers, dataRows);
}
