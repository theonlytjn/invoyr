import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/auth";
import { getUserOrgRole, roleCanDo } from "@/lib/permissions";
import { buildCsv } from "@/lib/exports/csv-utils";
import { buildInvoicePdfContext, renderInvoicePdf } from "@/lib/invoice-pdf";
import { loadAccountsData, summariseFor, clientNameOf } from "@/lib/accounts/load";
import { CATEGORY_MAP } from "@/config/expense-categories";

// Renders invoice PDFs and copies receipts: give it room.
export const maxDuration = 300;

/** PDFs render one at a time; past this the pack says to use bulk download. */
const MAX_PDFS = 200;

const query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  basis: z.enum(["cash", "accruals"]).default("accruals"),
  pdfs: z.enum(["0", "1"]).default("1"),
});

const safe = (s: string) => s.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "receipt";
const money = (n: number) => Number(n ?? 0).toFixed(2);

/**
 * The year-end pack: one ZIP with everything an accountant asks for at the end
 * of a period — invoices (CSV + PDFs), payments, credit notes, expenses with
 * their HMRC headings, every receipt renamed date_supplier_amount, a summary,
 * and a README explaining it all.
 */
export async function GET(req: NextRequest) {
  const org = await requireOrg();
  const role = await getUserOrgRole(org.id);
  if (!role || !roleCanDo(role, "export_csv")) {
    return NextResponse.json({ error: "You don't have permission to export." }, { status: 403 });
  }

  const parsed = query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success || parsed.data.from > parsed.data.to) {
    return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
  }
  const { from, to, basis, pdfs } = parsed.data;

  const supabase = await createClient();
  const data = await loadAccountsData(supabase, org.id, from, to);
  const summary = summariseFor(org, data, from, to, basis);
  const cur = org.currency ?? "GBP";

  const zip = new JSZip();
  const notes: string[] = [];

  // --- invoices ---------------------------------------------------------
  const periodInvoices = data.invoices.filter(
    (i) => i.status !== "draft" && i.issue_date >= from && i.issue_date <= to
  );
  zip.file(
    "invoices.csv",
    buildCsv(
      ["Invoice", "Client", "Issue date", "Due date", "Status", "Currency", "Net", "VAT", "Total", "Paid", "Paid on", "Late fee"],
      periodInvoices.map((i) => [
        i.invoice_number, clientNameOf(i), i.issue_date, i.due_date ?? "", i.status, i.currency,
        money(i.subtotal), money(i.vat_amount), money(i.total), money(i.amount_paid), i.paid_at?.slice(0, 10) ?? "",
        money(i.late_fee_amount ?? 0),
      ])
    )
  );

  const invNumber = new Map(data.invoices.map((i) => [i.id, i.invoice_number]));
  zip.file(
    "payments-received.csv",
    buildCsv(
      ["Date", "Invoice", "Amount", "Currency", "Method", "Reference"],
      data.payments.map((p) => [p.paid_at.slice(0, 10), invNumber.get(p.invoice_id) ?? "", money(p.amount), p.currency, p.method ?? "", p.reference ?? ""])
    )
  );

  zip.file(
    "credit-notes.csv",
    buildCsv(
      ["Credit note", "Invoice", "Issued", "Amount", "Reason"],
      data.creditNotes.map((c) => [c.credit_note_number, invNumber.get(c.invoice_id) ?? "", c.issued_at.slice(0, 10), money(c.amount), c.reason ?? ""])
    )
  );

  // --- expenses + receipts ---------------------------------------------
  const approved = data.expenses.filter((e) => e.status === "approved");
  const waiting = data.expenses.length - approved.length;
  if (waiting > 0) notes.push(`${waiting} scanned receipt(s) in this period are still waiting for review and are NOT included.`);

  const receiptName = new Map<string, string>();
  const used = new Set<string>();
  let missingReceipts = 0;
  for (const e of approved) {
    const path = e.receipt_path ?? (e.receipt_url?.split("/storage/v1/object/public/receipts/")[1] ?? null);
    if (!path) { missingReceipts++; continue; }
    const ext = path.split(".").pop()?.toLowerCase() ?? "pdf";
    let name = `${e.date}_${safe(e.supplier || e.title)}_${money(e.amount)}.${ext}`;
    for (let n = 2; used.has(name); n++) name = `${e.date}_${safe(e.supplier || e.title)}_${money(e.amount)}_${n}.${ext}`;
    used.add(name);
    const { data: blob, error } = await supabase.storage.from("receipts").download(decodeURIComponent(path));
    if (error || !blob) { notes.push(`Receipt for "${e.title}" (${e.date}) couldn't be copied.`); continue; }
    zip.file(`receipts/${name}`, new Uint8Array(await blob.arrayBuffer()));
    receiptName.set(e.id, name);
  }
  if (missingReceipts > 0) notes.push(`${missingReceipts} expense(s) have no receipt attached (marked in expenses.csv).`);

  zip.file(
    "expenses.csv",
    buildCsv(
      ["Date", "Supplier", "Description", "Category", "HMRC heading (SA103F)", "Box", "Net", "VAT", "Gross", "Currency", "Paid by", "Receipt file", "Notes"],
      approved.map((e) => {
        const info = CATEGORY_MAP[e.category];
        const vat = Number(e.vat_amount ?? 0);
        return [
          e.date, e.supplier ?? "", e.title, info?.label ?? e.category, info?.hmrc ?? "", info?.box ?? "",
          money(Number(e.amount) - vat), money(vat), money(e.amount), e.currency, e.payment_method ?? "",
          receiptName.get(e.id) ?? "NO RECEIPT", e.notes ?? "",
        ];
      })
    )
  );

  // --- summary ----------------------------------------------------------
  const s = summary;
  const rows: unknown[][] = [
    ["Business", org.name],
    ["Period", `${from} to ${to}`],
    ["Basis", basis === "cash" ? "Cash (money received)" : "Accruals (invoice date)"],
    ["Currency", cur],
    ["VAT registered", s.vatRegistered ? "Yes" : "No"],
    [],
    ["INCOME", ""],
    ["Sales (net of VAT)", money(s.income.net)],
    ["VAT charged", money(s.income.vat)],
    ["Credit notes deducted", money(s.income.creditNotes)],
    ["Late fees included", money(s.income.lateFees)],
    [],
    ["EXPENSES BY HMRC HEADING", "Box", "Count", "Net", "VAT", "Gross", "Cost to business"],
    ...s.expenses.byCategory.map((r) => [`${r.info.label} — ${r.info.hmrc}`, r.info.box ?? "", r.count, money(r.net), money(r.vat), money(r.gross), money(r.cost)]),
    ["Total", "", "", money(s.expenses.net), money(s.expenses.vat), money(s.expenses.gross), money(s.expenses.cost)],
    [],
    ["PROFIT (before tax adjustments)", money(s.profit)],
    [],
    ["VAT RETURN ESTIMATE", ""],
    ["Box 1 VAT due on sales", money(s.vatReturn.box1)],
    ["Box 4 VAT reclaimed on purchases", money(s.vatReturn.box4)],
    ["Box 5 Net VAT", money(s.vatReturn.box5)],
    ["Box 6 Sales ex VAT", s.vatReturn.box6],
    ["Box 7 Purchases ex VAT", s.vatReturn.box7],
  ];
  if (s.excluded.invoices + s.excluded.expenses + s.excluded.payments > 0) {
    notes.push(
      `Items in other currencies were left out of the summary: ${s.excluded.invoices} invoice(s), ${s.excluded.payments} payment(s), ${s.excluded.expenses} expense(s). They are still listed in the CSVs.`
    );
  }
  zip.file("summary.csv", buildCsv(["Item", "Value", "", "", "", "", ""], rows));

  // --- invoice PDFs -----------------------------------------------------
  if (pdfs === "1" && periodInvoices.length > 0) {
    const ctx = await buildInvoicePdfContext(supabase, org);
    const list = periodInvoices.filter((i) => i.status !== "void").slice(0, MAX_PDFS);
    for (const inv of list) {
      try {
        const rendered = await renderInvoicePdf(inv.id, ctx);
        if (rendered) zip.file(`invoice-pdfs/${safe(rendered.invoiceNumber)}.pdf`, rendered.buffer);
      } catch (err) {
        console.error("year-end pack: pdf failed", inv.id, err);
        notes.push(`PDF for ${inv.invoice_number} couldn't be generated — download it from the invoice page.`);
      }
    }
    if (periodInvoices.length > MAX_PDFS) {
      notes.push(`Only the first ${MAX_PDFS} invoice PDFs are included. Use bulk PDF download on the Invoices page for the rest.`);
    }
  }

  // --- README -----------------------------------------------------------
  zip.file(
    "README.txt",
    [
      `Year-end pack for ${org.name}`,
      `Period: ${from} to ${to} · Basis: ${basis} · Currency: ${cur}`,
      `Generated by Invoyr on ${new Date().toISOString().slice(0, 10)}`,
      "",
      "Contents",
      "  summary.csv            Income, expenses by HMRC heading, profit and a VAT return estimate",
      "  invoices.csv           Every issued invoice dated in the period",
      "  invoice-pdfs/          The invoices as PDFs",
      "  payments-received.csv  Money received in the period",
      "  credit-notes.csv       Credit notes issued in the period",
      "  expenses.csv           Approved expenses with category, HMRC heading, VAT and receipt file name",
      "  receipts/              Receipts, named date_supplier_amount",
      "",
      ...(notes.length ? ["Please note", ...notes.map((n) => `  - ${n}`), ""] : []),
      "Important",
      "  These figures come from the records kept in Invoyr. They are not a tax return and",
      "  must be checked by a qualified accountant before anything is filed with HMRC.",
    ].join("\n")
  );

  const archive = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const slug = safe(org.name).toLowerCase();
  return new NextResponse(Buffer.from(archive), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${slug}-year-end-${from}-to-${to}.zip"`,
    },
  });
}
