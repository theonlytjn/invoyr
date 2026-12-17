export type InvoiceStatus = "draft" | "issued" | "sent" | "partial" | "paid" | "overdue" | "void";
export type EstimateStatus = "draft" | "sent" | "approved" | "rejected" | "converted";
export type InvoiceTemplate = "tjn_classic" | "clean_minimal" | "bold_split" | "modern_studio";
export type PaymentMethod = "stripe" | "paypal" | "bank_transfer" | "cash" | "cheque" | "other";
export type SubscriptionStatus = "trialing" | "active" | "past_due" | "canceled" | "incomplete";
export type OrgRole = "owner" | "admin" | "finance" | "member" | "accountant";

export interface Profile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  onboarding_completed: boolean;
  created_at: string;
}

export interface Estimate {
  id: string;
  org_id: string;
  client_id: string | null;
  estimate_number: string;
  status: EstimateStatus;
  template: InvoiceTemplate;
  issue_date: string;
  expiry_date: string | null;
  currency: string;
  po_number: string | null;
  subtotal: number;
  discount: number;
  vat_amount: number;
  total: number;
  notes: string | null;
  terms: string | null;
  public_token: string | null;
  sent_at: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  converted_at: string | null;
  converted_invoice_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EstimateItem {
  id: number;
  estimate_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  sort_order: number;
}

export interface EstimateWithClient extends Estimate {
  clients: Pick<Client, "id" | "name" | "email" | "company_name"> | null;
}

export interface EstimateWithItems extends Estimate {
  estimate_items: EstimateItem[];
  clients: Client | null;
}

export interface Organisation {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  postcode: string | null;
  country: string;
  vat_number: string | null;
  company_number: string | null;
  registered_address: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  accent_color: string;
  invoice_prefix: string;
  next_invoice_number: number;
  next_estimate_number: number;
  default_terms: string | null;
  default_notes: string | null;
  company_registration_number: string | null;
  vat_registered: boolean;
  business_type: "sole_trader" | "limited_company" | null;
  /** Books closed up to and including this date (period lock). */
  books_locked_until: string | null;
  default_vat_rate: number;
  currency: string;
  default_template: string;
  bank_name: string | null;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_sort_code: string | null;
  bank_iban: string | null;
  bank_bic: string | null;
  stripe_account_id: string | null;
  stripe_customer_id: string | null;
  from_email: string | null;
  reminder_days: number[] | null;
  payment_reminder_days: number[] | null;
  late_fee_type: 'none' | 'percentage' | 'fixed';
  late_fee_value: number;
  late_fee_grace_days: number;
  credit_note_prefix: string;
  next_credit_note_number: number;
  paypal_email: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_user: string | null;
  smtp_password: string | null;
  smtp_from_name: string | null;
  smtp_from_email: string | null;
  portal_tagline: string | null;
  portal_support_email: string | null;
  hide_invoyr_branding: boolean;
  comp_plan: string | null;
  comp_reason: string | null;
  comp_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrgMember {
  id: number;
  org_id: string;
  user_id: string;
  role: OrgRole;
  created_at: string;
}

export interface Client {
  id: string;
  org_id: string;
  name: string;
  email: string | null;
  /** Additional recipients copied on every invoice email for this client. */
  cc_emails: string[] | null;
  phone: string | null;
  company_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  postcode: string | null;
  country: string;
  vat_number: string | null;
  notes: string | null;
  archived: boolean;
  portal_token: string | null;
  created_at: string;
  updated_at: string;
}

export interface Invoice {
  id: string;
  org_id: string;
  client_id: string | null;
  invoice_number: string;
  status: InvoiceStatus;
  template: InvoiceTemplate;
  issue_date: string;
  due_date: string | null;
  currency: string;
  subtotal: number;
  vat_amount: number;
  total: number;
  amount_paid: number;
  po_number: string | null;
  discount: number;
  discount_reason: string | null;
  notes: string | null;
  terms: string | null;
  stripe_payment_link: string | null;
  public_token: string | null;
  sent_at: string | null;
  paid_at: string | null;
  voided_at: string | null;
  late_fee_amount: number;
  late_fee_applied_at: string | null;
  credit_applied: number;
  /** False = no card or PayPal on the pay page; bank transfer only. */
  accept_card: boolean;
  /** The caller's own reference for an invoice created through the API; unique per org. */
  external_ref?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceItem {
  id: number;
  invoice_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  sort_order: number;
}

export interface Payment {
  id: string;
  org_id: string;
  invoice_id: string;
  amount: number;
  currency: string;
  method: PaymentMethod;
  reference: string | null;
  stripe_payment_intent_id: string | null;
  paid_at: string;
  created_at: string;
}

export interface Subscription {
  id: string;
  org_id: string;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  plan: string | null;
  status: SubscriptionStatus;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  billing_interval: "month" | "year" | null;
  created_at: string;
  updated_at: string;
}

export interface RecurringInvoice {
  id: string;
  org_id: string;
  client_id: string | null;
  frequency: "weekly" | "monthly" | "quarterly" | "yearly";
  next_run_at: string;
  last_run_at: string | null;
  start_date: string;
  end_date: string | null;
  template: InvoiceTemplate;
  currency: string;
  notes: string | null;
  terms: string | null;
  auto_send: boolean;
  /** Payment terms on each generated invoice, in days after issue. */
  due_days: number;
  status: "active" | "paused" | "ended";
  created_at: string;
  updated_at: string;
}

export interface RecurringInvoiceItem {
  id: number;
  recurring_invoice_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  sort_order: number;
}

export interface RecurringInvoiceWithClient extends RecurringInvoice {
  clients: { name: string } | null;
  recurring_invoice_items: RecurringInvoiceItem[];
}

export interface OrgInvite {
  id: string;
  org_id: string;
  email: string;
  role: "admin" | "finance" | "member" | "accountant";
  token: string;
  invited_by: string | null;
  accepted_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface OrgMemberWithProfile extends OrgMember {
  profiles: { full_name: string | null } | null;
  users?: { email: string } | null;
}

export interface AuditLog {
  id: number;
  org_id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  meta: Record<string, unknown> | null;
  created_at: string;
}

export interface EmailLog {
  id: number;
  org_id: string | null;
  user_id: string | null;
  invoice_id: string | null;
  resend_id: string | null;
  to_email: string;
  subject: string;
  template_name: string;
  status: "sent" | "delivered" | "bounced" | "failed";
  opened_at: string | null;
  created_at: string;
}

export interface EmailPreferences {
  id: string;
  user_id: string;
  marketing_consent: boolean;
  unsubscribe_token: string;
  unsubscribed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BankConnection {
  id: string;
  org_id: string;
  provider: string;
  account_id: string;
  account_name: string;
  account_type: string | null;
  currency: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
  last_synced_at: string | null;
  created_at: string;
}

export interface BankTransaction {
  id: string;
  org_id: string;
  connection_id: string;
  transaction_id: string;
  date: string;
  description: string;
  amount: number;
  currency: string;
  merchant_name: string | null;
  transaction_category: string | null;
  expense_id: string | null;
  created_at: string;
}

export interface MarketingContact {
  id: string;
  user_id: string | null;
  email: string;
  first_name: string | null;
  last_name: string | null;
  resend_contact_id: string | null;
  subscribed: boolean;
  created_at: string;
  updated_at: string;
}

export type ExpenseCategory =
  | "cost_of_sales" | "subcontractors" | "staff" | "travel" | "premises" | "insurance" | "repairs"
  | "office" | "software" | "marketing" | "meals" | "loan_interest" | "bank_charges" | "bad_debts"
  | "professional" | "training" | "equipment" | "other";

export type ExpenseStatus = "review" | "approved";
export type ExpenseSource = "manual" | "scan" | "bank";
export type ExpensePaymentMethod = "card" | "bank_transfer" | "direct_debit" | "cash" | "other";

export interface Expense {
  id: string;
  org_id: string;
  client_id: string | null;
  title: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  date: string;
  receipt_url: string | null;
  notes: string | null;
  is_billable: boolean;
  invoice_id: string | null;
  invoiced_at: string | null;
  /** VAT included in `amount` (amount is the gross total paid). */
  vat_amount: number;
  supplier: string | null;
  payment_method: ExpensePaymentMethod | null;
  /** "review" = created from a scanned receipt and not yet checked. */
  status: ExpenseStatus;
  source: ExpenseSource;
  /** Path in the private `receipts` bucket; read via /api/expenses/[id]/receipt. */
  receipt_path: string | null;
  scan_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExpenseWithClient extends Expense {
  clients: Pick<Client, "id" | "name" | "company_name"> | null;
}

export interface InvoiceAttachment {
  id: string;
  org_id: string;
  invoice_id: string;
  file_name: string;
  file_url: string;
  file_size: number;
  mime_type: string;
  created_at: string;
}

export interface Refund {
  id: string;
  org_id: string;
  payment_id: string;
  invoice_id: string;
  amount: number;
  reason: string | null;
  refunded_at: string;
  created_at: string;
}

export interface CreditNote {
  id: string;
  org_id: string;
  invoice_id: string;
  client_id: string | null;
  credit_note_number: string;
  amount: number;
  reason: string | null;
  status: 'issued' | 'void';
  public_token: string | null;
  issued_at: string;
  created_at: string;
  updated_at: string;
}

export interface InvoiceWithClient extends Invoice {
  clients: Pick<Client, "id" | "name" | "email" | "company_name"> | null;
}

export interface InvoiceWithItems extends Invoice {
  invoice_items: InvoiceItem[];
  clients: Client | null;
}

export interface PaymentWithInvoice extends Payment {
  invoices: {
    invoice_number: string;
    clients: Pick<Client, "name"> | null;
  } | null;
}

export type AutomationTrigger =
  | "invoice.overdue"
  | "invoice.paid"
  | "invoice.sent"
  | "estimate.approved"
  | "estimate.expired";

export type AutomationActionType = "send_client_email" | "notify_owner";

export interface AutomationConditions {
  amount_gt?: number;
  days_overdue_gt?: number;
  currency?: string;
}

export interface AutomationActionConfig {
  subject?: string;
  body?: string;
}

export interface AutomationRule {
  id: string;
  org_id: string;
  name: string;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  action_type: AutomationActionType;
  action_config: AutomationActionConfig;
  enabled: boolean;
  run_count: number;
  last_run_at: string | null;
  created_at: string;
}

export type WebhookEventType =
  | "invoice.sent"
  | "invoice.viewed"
  | "invoice.partial_payment"
  | "invoice.paid"
  | "invoice.void"
  | "invoice.overdue"
  | "estimate.approved"
  | "estimate.rejected"
  | "payment.received"
  | "client.created";

export interface ApiKey {
  id: string;
  org_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes: ("read" | "write")[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface WebhookEndpoint {
  id: string;
  org_id: string;
  url: string;
  events: WebhookEventType[];
  secret: string;
  enabled: boolean;
  last_triggered_at: string | null;
  failure_count: number;
  created_at: string;
}

export interface WebhookDelivery {
  id: string;
  endpoint_id: string;
  org_id: string;
  event: string;
  status_code: number | null;
  success: boolean;
  error: string | null;
  created_at: string;
}

export interface TrialCode {
  code: string;
  trial_days: number;
  max_redemptions: number | null;
  expires_at: string | null;
  active: boolean;
  note: string | null;
  yearly_offer_percent: number | null;
  created_at: string;
}

export interface TrialCodeRedemption {
  org_id: string;
  code: string;
  redeemed_at: string;
  offer_claimed_at: string | null;
}

// Supabase Database type — matches the format expected by createClient<Database>
type TableDef<T> = {
  Row: T;
  Insert: Partial<T>;
  Update: Partial<T>;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      profiles: TableDef<Profile>;
      organisations: TableDef<Organisation>;
      org_members: TableDef<OrgMember>;
      clients: TableDef<Client>;
      invoices: TableDef<Invoice>;
      invoice_items: TableDef<InvoiceItem>;
      payments: TableDef<Payment>;
      subscriptions: TableDef<Subscription>;
      audit_logs: TableDef<AuditLog>;
      email_logs: TableDef<EmailLog>;
      email_preferences: TableDef<EmailPreferences>;
      marketing_contacts: TableDef<MarketingContact>;
      credit_notes: TableDef<CreditNote>;
      refunds: TableDef<Refund>;
      invoice_attachments: TableDef<InvoiceAttachment>;
      expenses: TableDef<Expense>;
      automation_rules: TableDef<AutomationRule>;
      api_keys: TableDef<ApiKey>;
      webhook_endpoints: TableDef<WebhookEndpoint>;
      webhook_deliveries: TableDef<WebhookDelivery>;
      trial_codes: TableDef<TrialCode>;
      trial_code_redemptions: TableDef<TrialCodeRedemption>;
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: {
      invoice_status: InvoiceStatus;
      invoice_template: InvoiceTemplate;
      payment_method: PaymentMethod;
      subscription_status: SubscriptionStatus;
    };
  };
};
