import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/server";
import { getOrgPlan } from "@/lib/billing";
import { canAccess } from "@/config/plans";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import { computeTotals, discountLabel } from "@/lib/invoice-totals";
import { needsBorderOnWhite, readableTextColor } from "@/lib/contrast";
import { resolveDocumentClient } from "@/lib/client-snapshot";
import { queueInvoiceWebhook } from "@/lib/webhooks/invoice-events";
import PayButton from "./PayButton";
import PayPalButton from "./PayPalButton";

interface Props {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ paid?: string }>;
}

export default async function PayPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { paid } = await searchParams;
  const supabase = await createServiceClient();

  const { data: invoice } = await supabase
    .from("invoices")
    .select("*, clients(*), invoice_items(*), late_fee_amount, late_fee_applied_at, client_snapshot")
    .eq("public_token", token)
    .single();

  if (!invoice || invoice.status === "void") notFound();

  const { data: orgRow } = await supabase
    .from("organisations")
    .select("name, logo_url, accent_color, email, stripe_account_id, bank_account_name, bank_name, bank_account_number, bank_sort_code, bank_iban, bank_bic, paypal_email, portal_tagline, portal_support_email, hide_invoyr_branding")
    .eq("id", invoice.org_id)
    .single();

  const plan = await getOrgPlan(invoice.org_id);
  const canPaypal = canAccess(plan, "paypal_payments");
  const showBranding = !canAccess(plan, "white_label");

  const items = invoice.invoice_items ?? [];
  // Live join wins when the client still exists; falls back to the snapshot
  // taken at delete-time otherwise. See src/app/(app)/invoices/[id]/page.tsx.
  const client = resolveDocumentClient(invoice);
  const totals = computeTotals(
    items.map((i: { quantity: number; unit_price: number; vat_rate: number }) => ({
      description: "",
      quantity: i.quantity,
      unit_price: i.unit_price,
      vat_rate: i.vat_rate,
    }))
  );

  // Record the first time the client opens this invoice, once only: the point
  // is "they have seen it", and a row per refresh would bury the real history.
  // Best-effort — a sender must never see an error because logging failed.
  const { data: alreadyViewed, error: viewLookupError } = await supabase
    .from("audit_logs")
    .select("id")
    .eq("entity_id", invoice.id)
    .eq("action", "invoice.page_viewed")
    .limit(1);

  if (!viewLookupError && !alreadyViewed?.length) {
    const { error: viewLogError } = await supabase.from("audit_logs").insert({
      org_id: invoice.org_id,
      action: "invoice.page_viewed",
      entity_type: "invoice",
      entity_id: invoice.id,
      meta: { source: "pay_page" },
    });
    // Without the row, the next visit would look like the first one again.
    if (viewLogError) console.error("invoice.page_viewed not recorded", viewLogError);
    else queueInvoiceWebhook(invoice.org_id, "invoice.viewed", invoice.id);
  }

  const lateFeeAmount = (invoice as { late_fee_amount?: number }).late_fee_amount ?? 0;
  const creditApplied = (invoice as { credit_applied?: number }).credit_applied ?? 0;
  const amountDue = invoice.total + lateFeeAmount - invoice.amount_paid - creditApplied;
  const accentColor = orgRow?.accent_color ?? "#111827";
  // A white or pale accent used to erase the header: the business name and
  // invoice number were white text on a white band.
  const headerTextColor = readableTextColor(accentColor);
  const headerNeedsBorder = needsBorderOnWhite(accentColor);
  const isPaid = invoice.status === "paid" || paid === "1";

  // Which payment methods are available, in display order. The leading "Or" on
  // a section heading only makes sense when a method is shown above it.
  // The sender can switch card payments off per invoice (e.g. to avoid fees on a
  // large job). That hides PayPal too, since PayPal checkout also takes cards.
  const acceptCard = (invoice as { accept_card?: boolean }).accept_card !== false;
  const showStripe = acceptCard && Boolean(orgRow?.stripe_account_id) && amountDue > 0;
  const showPaypal = acceptCard && canPaypal && Boolean(orgRow?.paypal_email) && amountDue > 0;
  const showBank = Boolean(orgRow?.bank_account_name || orgRow?.bank_account_number);
  const paypalHeading = showStripe ? "Or pay with PayPal" : "Pay with PayPal";
  const bankHeading = showStripe || showPaypal ? "Or pay by bank transfer" : "Pay by bank transfer";

  return (
    // text-gray-900 is load-bearing: this page forces a light card, but `body` inherits
    // --foreground, which the .dark class flips to near-white. Without an explicit colour
    // here, every unstyled span (invoice number, dates, billed-to, "Amount due") renders
    // white-on-white for any visitor whose device is in dark mode. The header below sets
    // its own text-white, so it is unaffected.
    <div className="min-h-screen bg-gray-50 text-gray-900 flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-xl bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        {/* Header */}
        <div
          className={cn("p-8", headerNeedsBorder && "border-b border-gray-200")}
          style={{ backgroundColor: accentColor, color: headerTextColor }}
        >
          {orgRow?.logo_url ? (
            <div
              className={cn("inline-flex items-center justify-center bg-white mb-4", headerNeedsBorder && "border border-gray-200")}
              style={{ width: 80, height: 80, padding: 1 }}
            >
              <img
                src={orgRow.logo_url}
                alt=""
                className="w-full h-full object-contain"
              />
            </div>
          ) : null}
          <h1 className="text-2xl font-bold">{orgRow?.name ?? "Invoice"}</h1>
          <p className="text-base opacity-75 mt-1">#{invoice.invoice_number}</p>
        </div>

        {/* Body */}
        <div className="p-8 space-y-5">
          {isPaid ? (
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-green-600">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <p className="text-xl font-semibold text-gray-900">Payment received</p>
              <p className="text-base text-gray-500 mt-1">
                Thank you! Invoice {invoice.invoice_number} has been paid.
              </p>
            </div>
          ) : (
            <>
              <div className="flex justify-between text-base">
                <span className="text-gray-500">Invoice number</span>
                <span className="font-medium">{invoice.invoice_number}</span>
              </div>
              <div className="flex justify-between text-base">
                <span className="text-gray-500">Issue date</span>
                <span>{formatDate(invoice.issue_date)}</span>
              </div>
              {invoice.due_date && (
                <div className="flex justify-between text-base">
                  <span className="text-gray-500">Due date</span>
                  <span className={new Date(invoice.due_date) < new Date() ? "text-red-600 font-medium" : ""}>
                    {formatDate(invoice.due_date)}
                  </span>
                </div>
              )}
              {client && (
                <div className="flex justify-between text-base">
                  <span className="text-gray-500">Billed to</span>
                  <span>{client.company_name ?? client.name}</span>
                </div>
              )}

              <div className="border-t border-gray-100 pt-5 space-y-2.5">
                {items.map((item: { id: number; description: string; quantity: number; unit_price: number; line_total: number }) => (
                  <div key={item.id} className="flex justify-between text-base">
                    <span className="text-gray-700">{item.description}</span>
                    <span>{formatCurrency(item.line_total, invoice.currency)}</span>
                  </div>
                ))}
              </div>

              <div className="border-t border-gray-200 pt-4 space-y-2">
                <div className="flex justify-between text-base text-gray-500">
                  <span>Subtotal</span>
                  <span>{formatCurrency(totals.subtotal, invoice.currency)}</span>
                </div>
                <div className="flex justify-between text-base text-gray-500">
                  <span>VAT</span>
                  <span>{formatCurrency(totals.vat_amount, invoice.currency)}</span>
                </div>
                {invoice.discount > 0 && (
                  <div className="flex justify-between gap-4 text-base text-gray-500">
                    <span className="min-w-0 break-words">{discountLabel(invoice.discount_reason)}</span>
                    <span className="shrink-0">−{formatCurrency(invoice.discount, invoice.currency)}</span>
                  </div>
                )}
                {lateFeeAmount > 0 && (
                  <div className="flex justify-between text-base text-orange-600">
                    <span>Late fee</span>
                    <span>+{formatCurrency(lateFeeAmount, invoice.currency)}</span>
                  </div>
                )}
                {creditApplied > 0 && (
                  <div className="flex justify-between text-base text-blue-600">
                    <span>Credit applied</span>
                    <span>−{formatCurrency(creditApplied, invoice.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-2xl border-t border-gray-200 pt-4">
                  <span>Amount due</span>
                  <span style={{ color: accentColor }}>
                    {formatCurrency(amountDue, invoice.currency)}
                  </span>
                </div>
              </div>

              {showStripe && (
                <PayButton token={token} accentColor={accentColor} />
              )}

              {showPaypal && (
                <div className="border-t border-gray-100 pt-5">
                  <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
                    {paypalHeading}
                  </h2>
                  <PayPalButton
                    token={token}
                    currency={invoice.currency}
                    accentColor={accentColor}
                  />
                </div>
              )}

              {showBank && (
                <div className="border-t border-gray-100 pt-5 space-y-3">
                  <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">
                    {bankHeading}
                  </h2>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                    {orgRow?.bank_account_name && (
                      <div>
                        <p className="text-sm text-gray-500">Account name</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_account_name}</p>
                      </div>
                    )}
                    {orgRow?.bank_name && (
                      <div>
                        <p className="text-sm text-gray-500">Bank</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_name}</p>
                      </div>
                    )}
                    {orgRow?.bank_account_number && (
                      <div>
                        <p className="text-sm text-gray-500">Account number</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_account_number}</p>
                      </div>
                    )}
                    {orgRow?.bank_sort_code && (
                      <div>
                        <p className="text-sm text-gray-500">Sort code</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_sort_code}</p>
                      </div>
                    )}
                    {orgRow?.bank_iban && (
                      <div className="col-span-2">
                        <p className="text-sm text-gray-500">IBAN</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_iban}</p>
                      </div>
                    )}
                    {orgRow?.bank_bic && (
                      <div>
                        <p className="text-sm text-gray-500">BIC / SWIFT</p>
                        <p className="text-base font-medium text-gray-900">{orgRow.bank_bic}</p>
                      </div>
                    )}
                  </div>
                  <p className="text-sm text-gray-500">
                    Reference: <span className="font-medium text-gray-600">{invoice.invoice_number}</span>
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-8 pb-6 text-center space-y-1.5">
          {orgRow?.portal_tagline && (
            <p className="text-sm text-gray-500">{orgRow.portal_tagline}</p>
          )}
          {orgRow?.portal_support_email && (
            <p className="text-sm text-gray-500">
              Need help?{" "}
              <a
                href={`mailto:${orgRow.portal_support_email}`}
                className="underline"
                style={{ color: accentColor }}
              >
                {orgRow.portal_support_email}
              </a>
            </p>
          )}
          {showBranding && (
            <p className="text-sm text-gray-500">Powered by Invoyr</p>
          )}
        </div>
      </div>
    </div>
  );
}
