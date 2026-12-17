import type { WebhookEventType } from "@/lib/supabase/types";

/**
 * Every event a webhook endpoint can subscribe to. The settings form and the
 * API that validates it both read this, so an event can't be offered by one and
 * rejected by the other.
 */
export const WEBHOOK_EVENTS: { value: WebhookEventType; label: string; group: string }[] = [
  { value: "invoice.sent",            label: "Invoice sent",       group: "Invoices" },
  { value: "invoice.viewed",          label: "Invoice viewed",     group: "Invoices" },
  { value: "invoice.partial_payment", label: "Invoice part-paid",  group: "Invoices" },
  { value: "invoice.paid",            label: "Invoice paid",       group: "Invoices" },
  { value: "invoice.overdue",         label: "Invoice overdue",    group: "Invoices" },
  { value: "invoice.void",            label: "Invoice voided",     group: "Invoices" },
  { value: "estimate.approved",       label: "Estimate approved",  group: "Estimates" },
  { value: "estimate.rejected",       label: "Estimate rejected",  group: "Estimates" },
  { value: "payment.received",        label: "Payment received",   group: "Payments" },
  { value: "client.created",          label: "Client created",     group: "Clients" },
];
