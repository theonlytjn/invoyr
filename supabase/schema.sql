-- ============================================================
--  INVOYR — Full Schema + RLS
--  Idempotent: safe to re-run on an existing database.
--  New databases: run this file once in Supabase SQL Editor.
--  Existing databases: ALTER TABLE blocks at the bottom add
--  any columns/tables introduced after the initial setup.
-- ============================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------
-- 0. AUTH TRIGGER — auto-create a profile row on signup
-- ----------------------------------------------------------------
create table if not exists public.profiles (
  id                   uuid primary key references auth.users(id) on delete cascade,
  full_name            text,
  -- Added 3 Oct 2026. Fourteen code paths read profiles.first_name for email
  -- personalisation and the admin create-user route writes both; neither column
  -- had ever existed, so those selects errored and every "Hi {name}" silently
  -- fell back to "there".
  first_name           text,
  last_name            text,
  avatar_url           text,
  onboarding_completed boolean not null default false,
  created_at           timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  resolved_name text;
begin
  resolved_name := coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1));

  insert into public.profiles (id, full_name, first_name, last_name)
  values (
    new.id,
    resolved_name,
    nullif(split_part(resolved_name, ' ', 1), ''),
    nullif(trim(substring(resolved_name from position(' ' in resolved_name) + 1)), '')
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- handle_new_user is only ever invoked by the trigger above (as the auth system),
-- so it must not be callable through the PostgREST RPC endpoint by API roles.
-- Revoke PUBLIC too: anon/authenticated inherit EXECUTE via the PUBLIC grant.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ----------------------------------------------------------------
-- 1. ORGANISATIONS
-- ----------------------------------------------------------------
create table if not exists public.organisations (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  slug                text unique not null,
  logo_url            text,
  address_line1       text,
  address_line2       text,
  city                text,
  postcode            text,
  country             text default 'GB',
  vat_number          text,
  email               text,
  phone               text,
  website             text,
  accent_color        text default '#111827',
  invoice_prefix      text not null default 'INV',
  next_invoice_number  integer not null default 1,
  next_estimate_number integer not null default 1,
  default_terms       text,
  default_notes       text,
  -- bank / payment details
  bank_account_name   text,
  bank_name           text,
  bank_account_number text,
  bank_sort_code      text,
  bank_iban           text,
  bank_bic            text,
  -- email settings (Pro)
  from_email          text,
  reminder_days       integer[],
  payment_reminder_days integer[],
  -- Stripe
  stripe_account_id   text,
  stripe_customer_id  text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- 2. ORG_MEMBERS
-- ----------------------------------------------------------------
create table if not exists public.org_members (
  id              bigint generated always as identity primary key,
  org_id          uuid not null references public.organisations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            text not null default 'owner',
  created_at      timestamptz not null default now(),
  unique (org_id, user_id)
);

create index if not exists org_members_user_idx on public.org_members(user_id);
create index if not exists org_members_org_idx  on public.org_members(org_id);

-- ----------------------------------------------------------------
-- 3. ORG_INVITES
-- ----------------------------------------------------------------
create table if not exists public.org_invites (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  email           text not null,
  role            text not null default 'member',
  invited_by      uuid references auth.users(id) on delete set null,
  token           text not null unique default encode(gen_random_bytes(32), 'hex'),
  accepted_at     timestamptz,
  expires_at      timestamptz not null default (now() + interval '7 days'),
  created_at      timestamptz not null default now(),
  unique (org_id, email)
);

create index if not exists invites_org_idx   on public.org_invites(org_id);
create index if not exists invites_token_idx on public.org_invites(token);

-- ----------------------------------------------------------------
-- SECURITY HELPERS
-- ----------------------------------------------------------------
create or replace function public.is_org_member(p_org_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.org_members
    where org_id = p_org_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_org_owner(p_org_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.org_members
    where org_id = p_org_id and user_id = auth.uid() and role = 'owner'
  );
$$;

-- ----------------------------------------------------------------
-- 4. CLIENTS
-- ----------------------------------------------------------------
create table if not exists public.clients (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  name            text not null,
  email           text,
  phone           text,
  company_name    text,
  address_line1   text,
  address_line2   text,
  city            text,
  postcode        text,
  country         text default 'GB',
  vat_number      text,
  notes           text,
  archived        boolean not null default false,
  -- `base64url` is not valid for encode() on PostgreSQL 17; this matches the live column.
  portal_token    text unique default translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists clients_org_idx on public.clients(org_id);

-- ----------------------------------------------------------------
-- 5. INVOICES
-- ----------------------------------------------------------------
do $$ begin
  create type public.invoice_status as enum ('draft', 'issued', 'sent', 'paid', 'overdue', 'void');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.invoice_template as enum ('tjn_classic', 'clean_minimal', 'bold_split', 'modern_studio');
exception when duplicate_object then null;
end $$;

create table if not exists public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organisations(id) on delete cascade,
  client_id           uuid references public.clients(id) on delete set null,
  invoice_number      text not null,
  status              public.invoice_status not null default 'draft',
  template            public.invoice_template not null default 'tjn_classic',
  issue_date          date not null default current_date,
  due_date            date,
  currency            text not null default 'GBP',
  po_number           text,
  subtotal            numeric(12,2) not null default 0,
  discount            numeric(12,2) not null default 0,
  vat_amount          numeric(12,2) not null default 0,
  total               numeric(12,2) not null default 0,
  amount_paid         numeric(12,2) not null default 0,
  notes               text,
  terms               text,
  stripe_payment_link text,
  -- `base64url` is not valid for encode() on PostgreSQL 17; this matches the live column
  -- exactly (18 bytes, and '+/' only — the live invoices default predates the estimates form).
  public_token        text unique default translate(encode(gen_random_bytes(18), 'base64'), '+/', '-_'),
  sent_at             timestamptz,
  paid_at             timestamptz,
  voided_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (org_id, invoice_number)
);

create index if not exists invoices_org_idx       on public.invoices(org_id);
create index if not exists invoices_client_idx    on public.invoices(client_id);
create index if not exists invoices_status_idx    on public.invoices(status);
create index if not exists invoices_due_date_idx  on public.invoices(due_date);
create index if not exists invoices_token_idx     on public.invoices(public_token);

-- ----------------------------------------------------------------
-- 6. INVOICE_ITEMS
-- ----------------------------------------------------------------
create table if not exists public.invoice_items (
  id              bigint generated always as identity primary key,
  invoice_id      uuid not null references public.invoices(id) on delete cascade,
  description     text not null,
  quantity        numeric(12,4) not null default 1,
  unit_price      numeric(12,2) not null,
  vat_rate        numeric(5,2) not null default 0,
  line_total      numeric(12,2) generated always as (quantity * unit_price) stored,
  sort_order      integer not null default 0
);

create index if not exists items_invoice_idx on public.invoice_items(invoice_id);

-- ----------------------------------------------------------------
-- 7. RECURRING_INVOICES
-- ----------------------------------------------------------------
do $$ begin
  create type public.recurring_frequency as enum ('weekly', 'monthly', 'quarterly', 'yearly');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.recurring_status as enum ('active', 'paused', 'ended');
exception when duplicate_object then null;
end $$;

create table if not exists public.recurring_invoices (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organisations(id) on delete cascade,
  client_id       uuid references public.clients(id) on delete set null,
  frequency       public.recurring_frequency not null,
  start_date      date not null,
  end_date        date,
  template        public.invoice_template not null default 'tjn_classic',
  currency        text not null default 'GBP',
  notes           text,
  terms           text,
  auto_send       boolean not null default false,
  -- Payment terms on each generated invoice, in days after issue.
  due_days        integer not null default 30 check (due_days between 0 and 365),
  status          public.recurring_status not null default 'active',
  next_run_at     date not null,
  -- Null until the schedule has generated at least once. Written by the
  -- recurring cron (src/app/api/cron/recurring/route.ts) from the same
  -- `YYYY-MM-DD` value it writes to next_run_at in the same statement, hence
  -- `date` rather than timestamptz. This column exists in production and was
  -- missing from this file: applying schema.sql to a fresh environment produced
  -- a table the cron then failed against on every run.
  last_run_at     date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists recurring_org_idx      on public.recurring_invoices(org_id);
create index if not exists recurring_next_run_idx on public.recurring_invoices(next_run_at);

-- ----------------------------------------------------------------
-- 8. RECURRING_INVOICE_ITEMS
-- ----------------------------------------------------------------
create table if not exists public.recurring_invoice_items (
  id                    bigint generated always as identity primary key,
  recurring_invoice_id  uuid not null references public.recurring_invoices(id) on delete cascade,
  description           text not null,
  quantity              numeric(12,4) not null default 1,
  unit_price            numeric(12,2) not null,
  vat_rate              numeric(5,2) not null default 0,
  sort_order            integer not null default 0
);

create index if not exists rec_items_rec_idx on public.recurring_invoice_items(recurring_invoice_id);

-- ----------------------------------------------------------------
-- 9. ESTIMATES
-- ----------------------------------------------------------------
do $$ begin
  create type public.estimate_status as enum ('draft', 'sent', 'approved', 'rejected', 'converted');
exception when duplicate_object then null;
end $$;

create table if not exists public.estimates (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references public.organisations(id) on delete cascade,
  client_id             uuid references public.clients(id) on delete set null,
  estimate_number       text not null,
  status                public.estimate_status not null default 'draft',
  template              public.invoice_template not null default 'tjn_classic',
  issue_date            date not null default current_date,
  expiry_date           date,
  currency              text not null default 'GBP',
  po_number             text,
  subtotal              numeric(12,2) not null default 0,
  discount              numeric(12,2) not null default 0,
  vat_amount            numeric(12,2) not null default 0,
  total                 numeric(12,2) not null default 0,
  notes                 text,
  terms                 text,
  public_token          text unique default translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_'),
  sent_at               timestamptz,
  approved_at           timestamptz,
  rejected_at           timestamptz,
  converted_at          timestamptz,
  converted_invoice_id  uuid references public.invoices(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (org_id, estimate_number)
);

create index if not exists estimates_org_idx    on public.estimates(org_id);
create index if not exists estimates_client_idx on public.estimates(client_id);
create index if not exists estimates_status_idx on public.estimates(status);
create index if not exists estimates_token_idx  on public.estimates(public_token);

-- ----------------------------------------------------------------
-- 10. ESTIMATE_ITEMS
-- ----------------------------------------------------------------
create table if not exists public.estimate_items (
  id              bigint generated always as identity primary key,
  estimate_id     uuid not null references public.estimates(id) on delete cascade,
  description     text not null,
  quantity        numeric(12,4) not null default 1,
  unit_price      numeric(12,2) not null,
  vat_rate        numeric(5,2) not null default 0,
  line_total      numeric(12,2) generated always as (quantity * unit_price) stored,
  sort_order      integer not null default 0
);

create index if not exists estimate_items_idx on public.estimate_items(estimate_id);

-- ----------------------------------------------------------------
-- 11. PAYMENTS
-- ----------------------------------------------------------------
do $$ begin
  create type public.payment_method as enum ('stripe', 'bank_transfer', 'cash', 'cheque', 'other');
exception when duplicate_object then null;
end $$;

-- 'paypal' was missing from the original enum while both PayPal paths insert it, so
-- every PayPal payment was rejected by the database and the row silently lost. Added
-- separately rather than in the create above, so existing databases pick it up too.
-- Applied to prod as migration add_paypal_to_payment_method_enum.
alter type public.payment_method add value if not exists 'paypal';

create table if not exists public.payments (
  id                          uuid primary key default gen_random_uuid(),
  org_id                      uuid not null references public.organisations(id) on delete cascade,
  invoice_id                  uuid not null references public.invoices(id) on delete cascade,
  amount                      numeric(12,2) not null,
  currency                    text not null default 'GBP',
  method                      public.payment_method not null default 'bank_transfer',
  reference                   text,
  stripe_payment_intent_id    text,
  paid_at                     timestamptz not null default now(),
  created_at                  timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- 10. SUBSCRIPTIONS
-- ----------------------------------------------------------------
do $$ begin
  create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'canceled', 'incomplete');
exception when duplicate_object then null;
end $$;

create table if not exists public.subscriptions (
  id                      uuid primary key default gen_random_uuid(),
  org_id                  uuid not null unique references public.organisations(id) on delete cascade,
  stripe_subscription_id  text unique,
  stripe_price_id         text,
  plan                    text,
  status                  public.subscription_status not null default 'trialing',
  trial_ends_at           timestamptz,
  current_period_start    timestamptz,
  current_period_end      timestamptz,
  cancel_at_period_end    boolean not null default false,
  billing_interval        text check (billing_interval in ('month', 'year')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- 11. AUDIT_LOGS
-- ----------------------------------------------------------------
create table if not exists public.audit_logs (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organisations(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  meta        jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists audit_org_idx  on public.audit_logs(org_id);
create index if not exists audit_time_idx on public.audit_logs(created_at desc);

-- ----------------------------------------------------------------
-- 12. EMAIL_LOGS
-- ----------------------------------------------------------------
do $$ begin
  create type public.email_log_status as enum ('sent', 'delivered', 'bounced', 'failed');
exception when duplicate_object then null;
end $$;

create table if not exists public.email_logs (
  id              bigint generated always as identity primary key,
  org_id          uuid references public.organisations(id) on delete cascade,
  user_id         uuid references auth.users(id) on delete set null,
  invoice_id      uuid references public.invoices(id) on delete set null,
  resend_id       text,
  to_email        text not null,
  subject         text not null,
  template_name   text not null,
  status          public.email_log_status not null default 'sent',
  opened_at       timestamptz,
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- 13. EMAIL_PREFERENCES
-- ----------------------------------------------------------------
create table if not exists public.email_preferences (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  marketing_consent   boolean not null default false,
  unsubscribe_token   text not null unique default encode(gen_random_bytes(32), 'hex'),
  unsubscribed_at     timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint email_preferences_user_unique unique (user_id)
);

-- ----------------------------------------------------------------
-- 14. MARKETING_CONTACTS
-- ----------------------------------------------------------------
create table if not exists public.marketing_contacts (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid references auth.users(id) on delete set null,
  email               text not null unique,
  first_name          text,
  last_name           text,
  resend_contact_id   text,
  subscribed          boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- ----------------------------------------------------------------
-- TRIGGERS — updated_at
-- ----------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end;
$$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_orgs_updated_at') then
    create trigger trg_orgs_updated_at before update on public.organisations
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_clients_updated_at') then
    create trigger trg_clients_updated_at before update on public.clients
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_invoices_updated_at') then
    create trigger trg_invoices_updated_at before update on public.invoices
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_recurring_updated_at') then
    create trigger trg_recurring_updated_at before update on public.recurring_invoices
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_subs_updated_at') then
    create trigger trg_subs_updated_at before update on public.subscriptions
      for each row execute function public.touch_updated_at();
  end if;
end $$;

-- ----------------------------------------------------------------
-- ROW-LEVEL SECURITY
-- ----------------------------------------------------------------
alter table public.profiles             enable row level security;
alter table public.organisations        enable row level security;
alter table public.org_members          enable row level security;
alter table public.org_invites          enable row level security;
alter table public.clients              enable row level security;
alter table public.invoices             enable row level security;
alter table public.invoice_items        enable row level security;
alter table public.estimates            enable row level security;
alter table public.estimate_items       enable row level security;
alter table public.recurring_invoices   enable row level security;
alter table public.recurring_invoice_items enable row level security;
alter table public.payments             enable row level security;
alter table public.subscriptions        enable row level security;
alter table public.audit_logs           enable row level security;
alter table public.email_logs           enable row level security;
alter table public.email_preferences    enable row level security;
alter table public.marketing_contacts   enable row level security;

-- PROFILES
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ORGANISATIONS
drop policy if exists orgs_select on public.organisations;
create policy orgs_select on public.organisations for select to authenticated using (is_org_member(id));
drop policy if exists orgs_insert on public.organisations;
-- No authenticated INSERT policy: orgs are created server-side via the service
-- client (src/app/api/org/create). A blanket with-check(true) previously let any
-- signed-in user insert arbitrary organisation rows.
drop policy if exists orgs_update on public.organisations;
create policy orgs_update on public.organisations for update to authenticated using (is_org_owner(id)) with check (is_org_owner(id));
drop policy if exists orgs_delete on public.organisations;
create policy orgs_delete on public.organisations for delete to authenticated using (is_org_owner(id));

-- ORG_MEMBERS
drop policy if exists members_select on public.org_members;
create policy members_select on public.org_members for select to authenticated using (is_org_member(org_id));
drop policy if exists members_insert on public.org_members;
create policy members_insert on public.org_members for insert to authenticated with check (user_id = auth.uid() or is_org_owner(org_id));
drop policy if exists members_update on public.org_members;
create policy members_update on public.org_members for update to authenticated using (is_org_owner(org_id)) with check (is_org_owner(org_id));
drop policy if exists members_delete on public.org_members;
create policy members_delete on public.org_members for delete to authenticated using (is_org_owner(org_id) or user_id = auth.uid());

-- ORG_INVITES (service-role writes; authenticated users can read by token via invite page)
drop policy if exists invites_select on public.org_invites;
create policy invites_select on public.org_invites for select to authenticated using (is_org_member(org_id) or email = (select email from auth.users where id = auth.uid()));

-- CLIENTS
drop policy if exists clients_select on public.clients;
create policy clients_select on public.clients for select to authenticated using (is_org_member(org_id));
drop policy if exists clients_insert on public.clients;
create policy clients_insert on public.clients for insert to authenticated with check (is_org_member(org_id));
drop policy if exists clients_update on public.clients;
create policy clients_update on public.clients for update to authenticated using (is_org_member(org_id)) with check (is_org_member(org_id));
drop policy if exists clients_delete on public.clients;
create policy clients_delete on public.clients for delete to authenticated using (is_org_member(org_id));

-- INVOICES
drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated using (is_org_member(org_id));
drop policy if exists invoices_insert on public.invoices;
create policy invoices_insert on public.invoices for insert to authenticated with check (is_org_member(org_id));
drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated using (is_org_member(org_id)) with check (is_org_member(org_id));
drop policy if exists invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated using (is_org_member(org_id));
drop policy if exists invoices_public_token on public.invoices;
-- No anon SELECT policy: public invoice access (pay page + client portal) is
-- served server-side via the service client. A blanket "public_token is not
-- null" would let the anon key read every tokened invoice across all orgs.

-- INVOICE_ITEMS
drop policy if exists items_select on public.invoice_items;
create policy items_select on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and is_org_member(i.org_id)));
drop policy if exists items_insert on public.invoice_items;
create policy items_insert on public.invoice_items for insert to authenticated
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and is_org_member(i.org_id)));
drop policy if exists items_update on public.invoice_items;
create policy items_update on public.invoice_items for update to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and is_org_member(i.org_id)));
drop policy if exists items_delete on public.invoice_items;
create policy items_delete on public.invoice_items for delete to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and is_org_member(i.org_id)));
drop policy if exists items_public_token on public.invoice_items;
-- No anon SELECT policy (see invoices_public_token above).

-- ESTIMATES
drop policy if exists estimates_select on public.estimates;
create policy estimates_select on public.estimates for select to authenticated using (is_org_member(org_id));
drop policy if exists estimates_insert on public.estimates;
create policy estimates_insert on public.estimates for insert to authenticated with check (is_org_member(org_id));
drop policy if exists estimates_update on public.estimates;
create policy estimates_update on public.estimates for update to authenticated using (is_org_member(org_id)) with check (is_org_member(org_id));
drop policy if exists estimates_delete on public.estimates;
create policy estimates_delete on public.estimates for delete to authenticated using (is_org_member(org_id));
drop policy if exists estimates_public_token on public.estimates;
-- No anon SELECT policy (see invoices_public_token above).

-- ESTIMATE_ITEMS
drop policy if exists est_items_select on public.estimate_items;
create policy est_items_select on public.estimate_items for select to authenticated
  using (exists (select 1 from public.estimates e where e.id = estimate_id and is_org_member(e.org_id)));
drop policy if exists est_items_insert on public.estimate_items;
create policy est_items_insert on public.estimate_items for insert to authenticated
  with check (exists (select 1 from public.estimates e where e.id = estimate_id and is_org_member(e.org_id)));
drop policy if exists est_items_update on public.estimate_items;
create policy est_items_update on public.estimate_items for update to authenticated
  using (exists (select 1 from public.estimates e where e.id = estimate_id and is_org_member(e.org_id)));
drop policy if exists est_items_delete on public.estimate_items;
create policy est_items_delete on public.estimate_items for delete to authenticated
  using (exists (select 1 from public.estimates e where e.id = estimate_id and is_org_member(e.org_id)));
drop policy if exists est_items_public_token on public.estimate_items;
-- No anon SELECT policy (see invoices_public_token above).

-- RECURRING_INVOICES
drop policy if exists recurring_select on public.recurring_invoices;
create policy recurring_select on public.recurring_invoices for select to authenticated using (is_org_member(org_id));
drop policy if exists recurring_insert on public.recurring_invoices;
create policy recurring_insert on public.recurring_invoices for insert to authenticated with check (is_org_member(org_id));
drop policy if exists recurring_update on public.recurring_invoices;
create policy recurring_update on public.recurring_invoices for update to authenticated using (is_org_member(org_id)) with check (is_org_member(org_id));
drop policy if exists recurring_delete on public.recurring_invoices;
create policy recurring_delete on public.recurring_invoices for delete to authenticated using (is_org_member(org_id));

-- RECURRING_INVOICE_ITEMS
drop policy if exists rec_items_select on public.recurring_invoice_items;
create policy rec_items_select on public.recurring_invoice_items for select to authenticated
  using (exists (select 1 from public.recurring_invoices r where r.id = recurring_invoice_id and is_org_member(r.org_id)));
drop policy if exists rec_items_insert on public.recurring_invoice_items;
create policy rec_items_insert on public.recurring_invoice_items for insert to authenticated
  with check (exists (select 1 from public.recurring_invoices r where r.id = recurring_invoice_id and is_org_member(r.org_id)));
drop policy if exists rec_items_update on public.recurring_invoice_items;
create policy rec_items_update on public.recurring_invoice_items for update to authenticated
  using (exists (select 1 from public.recurring_invoices r where r.id = recurring_invoice_id and is_org_member(r.org_id)));
drop policy if exists rec_items_delete on public.recurring_invoice_items;
create policy rec_items_delete on public.recurring_invoice_items for delete to authenticated
  using (exists (select 1 from public.recurring_invoices r where r.id = recurring_invoice_id and is_org_member(r.org_id)));

-- PAYMENTS
drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated using (is_org_member(org_id));
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert to authenticated with check (is_org_member(org_id));

-- SUBSCRIPTIONS
drop policy if exists subs_select on public.subscriptions;
create policy subs_select on public.subscriptions for select to authenticated using (is_org_member(org_id));

-- AUDIT_LOGS
drop policy if exists audit_select on public.audit_logs;
create policy audit_select on public.audit_logs for select to authenticated using (is_org_member(org_id));

-- Without this INSERT policy the table is read-only to the application: RLS silently
-- rejects every audit write made through the cookie-bound client, which is what the
-- browser and every API route using createClient() use. Only service-role writers
-- (crons, webhooks) landed rows, so the per-invoice history sat empty and audit rows
-- added throughout the app were discarded without error. Added 2026-09-10.
--
-- The user_id clause stops an entry being attributed to somebody else; it stays
-- nullable because some server paths record an action with no acting user.
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated
with check (
  is_org_member(org_id)
  and (user_id is null or user_id = auth.uid())
);

-- EMAIL_LOGS
drop policy if exists email_select on public.email_logs;
create policy email_select on public.email_logs for select to authenticated
  using (
    (org_id is not null and is_org_member(org_id))
    or (user_id = auth.uid())
  );

-- EMAIL_PREFERENCES
drop policy if exists email_prefs_select on public.email_preferences;
create policy email_prefs_select on public.email_preferences for select to authenticated using (user_id = auth.uid());
drop policy if exists email_prefs_insert on public.email_preferences;
create policy email_prefs_insert on public.email_preferences for insert to authenticated with check (user_id = auth.uid());
drop policy if exists email_prefs_update on public.email_preferences;
create policy email_prefs_update on public.email_preferences for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- MARKETING_CONTACTS (service-role only)
drop policy if exists marketing_contacts_none on public.marketing_contacts;
create policy marketing_contacts_none on public.marketing_contacts for all to authenticated using (false);

-- ================================================================
-- MIGRATION — add columns/tables to EXISTING databases.
-- These are no-ops on a fresh database (columns already exist
-- from the CREATE TABLE statements above).
-- ================================================================

-- organisations: bank details
alter table public.organisations add column if not exists bank_account_name   text;
alter table public.organisations add column if not exists bank_name           text;
alter table public.organisations add column if not exists bank_account_number text;
alter table public.organisations add column if not exists bank_sort_code      text;
alter table public.organisations add column if not exists bank_iban           text;
alter table public.organisations add column if not exists bank_bic            text;

-- organisations: email settings (Pro)
alter table public.organisations add column if not exists from_email    text;
alter table public.organisations add column if not exists reminder_days integer[];
alter table public.organisations add column if not exists payment_reminder_days integer[];

-- organisations: company registration number, collected at onboarding. A UK
-- limited company must show it on its business correspondence.
alter table public.organisations add column if not exists company_number text;

-- organisations: registered office, for the invoice footer when it differs from
-- the trading address. company_number is the one company-number field; the older
-- company_registration_number was folded into it on 14 Oct 2026 and is unused.
alter table public.organisations add column if not exists registered_address text;
update public.organisations
   set company_number = company_registration_number
 where company_number is null and company_registration_number is not null;

-- clients: additional invoice recipients (CC), e.g. a client's accounts inbox
alter table public.clients add column if not exists cc_emails text[];
alter table public.clients drop constraint if exists clients_cc_emails_max;
alter table public.clients add constraint clients_cc_emails_max
  check (cc_emails is null or array_length(cc_emails, 1) <= 5);

-- invoices: PO number and discount
alter table public.invoices add column if not exists po_number text;
alter table public.invoices add column if not exists discount  numeric(12,2) not null default 0;

-- invoices: optional reason shown to the client beside the discount line
alter table public.invoices add column if not exists discount_reason text;
alter table public.invoices drop constraint if exists invoices_discount_reason_length;
alter table public.invoices add constraint invoices_discount_reason_length
  check (discount_reason is null or char_length(discount_reason) <= 200);

-- organisations: estimate number counter
alter table public.organisations add column if not exists next_estimate_number integer not null default 1;

-- clients: portal token (backfills existing rows automatically)
alter table public.clients add column if not exists portal_token text unique default translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');

-- organisations: late fee defaults
alter table public.organisations add column if not exists late_fee_type       text not null default 'none' check (late_fee_type in ('none','percentage','fixed'));
alter table public.organisations add column if not exists late_fee_value      numeric(10,2) not null default 0;
alter table public.organisations add column if not exists late_fee_grace_days integer not null default 0;

-- invoices: late fee tracking
alter table public.invoices add column if not exists late_fee_amount     numeric(12,2) not null default 0;
alter table public.invoices add column if not exists late_fee_applied_at timestamptz;
-- Per-invoice switch: false hides card (Stripe) and PayPal on the pay page; bank transfer only.
alter table public.invoices add column if not exists accept_card boolean not null default true;

-- invoices: total credits applied (from credit notes)
alter table public.invoices add column if not exists credit_applied numeric(12,2) not null default 0;

-- Invoices and estimates render client billing details from a live join. These hold a
-- copy written immediately before a client is deleted, so historical documents still
-- render. Nullable: only populated when a client is removed.
alter table public.invoices  add column if not exists client_snapshot jsonb;
alter table public.estimates add column if not exists client_snapshot jsonb;

-- organisations: credit note numbering
alter table public.organisations add column if not exists credit_note_prefix       text not null default 'CN';
alter table public.organisations add column if not exists next_credit_note_number  integer not null default 1;

-- organisations: PayPal
alter table public.organisations add column if not exists paypal_email text;

-- invoice_attachments
create table if not exists public.invoice_attachments (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organisations(id) on delete cascade,
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  file_name   text not null,
  file_url    text not null,
  file_size   integer not null,
  mime_type   text not null,
  created_at  timestamptz not null default now()
);

create index if not exists invoice_attachments_invoice_idx on public.invoice_attachments(invoice_id);
create index if not exists invoice_attachments_org_idx     on public.invoice_attachments(org_id);

alter table public.invoice_attachments enable row level security;

create policy "Org members can manage invoice attachments"
  on public.invoice_attachments for all
  using (exists (
    select 1 from public.org_members
    where org_id = invoice_attachments.org_id and user_id = auth.uid()
  ));

-- refunds
create table if not exists public.refunds (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organisations(id) on delete cascade,
  payment_id  uuid not null references public.payments(id) on delete cascade,
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  reason      text,
  refunded_at timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

create index if not exists refunds_org_idx     on public.refunds(org_id);
create index if not exists refunds_payment_idx on public.refunds(payment_id);
create index if not exists refunds_invoice_idx on public.refunds(invoice_id);

alter table public.refunds enable row level security;

create policy "Org members can manage refunds"
  on public.refunds for all
  using (exists (
    select 1 from public.org_members
    where org_id = refunds.org_id and user_id = auth.uid()
  ));

-- credit notes table
create table if not exists public.credit_notes (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organisations(id) on delete cascade,
  invoice_id          uuid not null references public.invoices(id) on delete cascade,
  client_id           uuid references public.clients(id) on delete set null,
  credit_note_number  text not null,
  amount              numeric(12,2) not null check (amount > 0),
  reason              text,
  status              text not null default 'issued' check (status in ('issued','void')),
  -- `base64url` is not a recognised encoding for encode() on PostgreSQL 17, so the
  -- previous default threw on every insert. Matches the estimates table's form.
  public_token        text unique default translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_'),
  issued_at           timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists credit_notes_org_idx     on public.credit_notes(org_id);
create index if not exists credit_notes_invoice_idx on public.credit_notes(invoice_id);

alter table public.credit_notes enable row level security;

create policy "Org members can manage credit notes"
  on public.credit_notes for all
  using (exists (
    select 1 from public.org_members
    where org_id = credit_notes.org_id and user_id = auth.uid()
  ));

-- SMTP settings columns on organisations
alter table public.organisations add column if not exists smtp_host text;
alter table public.organisations add column if not exists smtp_port integer default 587;
alter table public.organisations add column if not exists smtp_user text;
alter table public.organisations add column if not exists smtp_password text;
alter table public.organisations add column if not exists smtp_from_name text;
alter table public.organisations add column if not exists smtp_from_email text;

-- expenses table (v3)
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organisations(id) on delete cascade,
  client_id   uuid references public.clients(id) on delete set null,
  title       text not null,
  category    text not null default 'other'
                check (category in ('travel','software','office','meals','marketing','professional','equipment','other')),
  amount      numeric(12,2) not null check (amount > 0),
  currency    text not null default 'GBP',
  date        date not null,
  receipt_url text,
  notes       text,
  is_billable boolean not null default false,
  invoice_id  uuid references public.invoices(id) on delete set null,
  invoiced_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists expenses_org_idx    on public.expenses(org_id);
create index if not exists expenses_client_idx on public.expenses(client_id);
create index if not exists expenses_date_idx   on public.expenses(date desc);

alter table public.expenses enable row level security;

create policy "Org members can manage expenses"
  on public.expenses for all
  using (exists (
    select 1 from public.org_members
    where org_id = expenses.org_id and user_id = auth.uid()
  ));

-- SMTP columns
alter table public.organisations add column if not exists smtp_host text;
alter table public.organisations add column if not exists smtp_port integer default 587;
alter table public.organisations add column if not exists smtp_user text;
alter table public.organisations add column if not exists smtp_password text;
alter table public.organisations add column if not exists smtp_from_name text;
alter table public.organisations add column if not exists smtp_from_email text;

-- api_keys table (v3 — developer API access)
create table if not exists public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  name          text not null,
  key_prefix    text not null,
  key_hash      text not null unique,
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists api_keys_org_idx      on public.api_keys(org_id);
create index if not exists api_keys_hash_idx     on public.api_keys(key_hash);

alter table public.api_keys enable row level security;

create policy "Org members can manage api keys"
  on public.api_keys for all
  using (exists (
    select 1 from public.org_members
    where org_id = api_keys.org_id and user_id = auth.uid()
  ));

-- webhook_endpoints table (v3 — outbound webhooks)
create table if not exists public.webhook_endpoints (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organisations(id) on delete cascade,
  url                 text not null,
  events              text[] not null default '{}',
  secret              text not null,
  enabled             boolean not null default true,
  last_triggered_at   timestamptz,
  failure_count       integer not null default 0,
  created_at          timestamptz not null default now()
);

create index if not exists webhook_endpoints_org_idx on public.webhook_endpoints(org_id);

alter table public.webhook_endpoints enable row level security;

create policy "Org members can manage webhook endpoints"
  on public.webhook_endpoints for all
  using (exists (
    select 1 from public.org_members
    where org_id = webhook_endpoints.org_id and user_id = auth.uid()
  ));

-- webhook_deliveries table (v3 — delivery log)
create table if not exists public.webhook_deliveries (
  id            uuid primary key default gen_random_uuid(),
  endpoint_id   uuid not null references public.webhook_endpoints(id) on delete cascade,
  org_id        uuid not null references public.organisations(id) on delete cascade,
  event         text not null,
  status_code   integer,
  success       boolean not null default false,
  error         text,
  created_at    timestamptz not null default now()
);

create index if not exists webhook_deliveries_endpoint_idx on public.webhook_deliveries(endpoint_id);
create index if not exists webhook_deliveries_org_idx      on public.webhook_deliveries(org_id);

alter table public.webhook_deliveries enable row level security;

create policy "Org members can view webhook deliveries"
  on public.webhook_deliveries for all
  using (exists (
    select 1 from public.org_members
    where org_id = webhook_deliveries.org_id and user_id = auth.uid()
  ));

-- automation_rules table (v3 — event-driven automations)
create table if not exists public.automation_rules (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organisations(id) on delete cascade,
  name          text not null,
  trigger       text not null,
  conditions    jsonb not null default '{}',
  action_type   text not null,
  action_config jsonb not null default '{}',
  enabled       boolean not null default true,
  run_count     integer not null default 0,
  last_run_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists automation_rules_org_idx     on public.automation_rules(org_id);
create index if not exists automation_rules_trigger_idx on public.automation_rules(trigger);

alter table public.automation_rules enable row level security;

create policy "Org members can manage automation rules"
  on public.automation_rules for all
  using (exists (
    select 1 from public.org_members
    where org_id = automation_rules.org_id and user_id = auth.uid()
  ));

-- ─────────────────────────────────────────────
-- Open Banking
-- ─────────────────────────────────────────────

create table if not exists public.bank_connections (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organisations(id) on delete cascade,
  provider         text not null default 'truelayer',
  account_id       text not null,
  account_name     text not null,
  account_type     text,
  currency         text not null default 'GBP',
  access_token     text not null,
  refresh_token    text not null,
  token_expires_at timestamptz not null,
  last_synced_at   timestamptz,
  created_at       timestamptz not null default now(),
  unique(org_id, account_id)
);

create index if not exists bank_connections_org_idx on public.bank_connections(org_id);

alter table public.bank_connections enable row level security;

create policy "Org members can manage bank connections"
  on public.bank_connections for all
  using (exists (
    select 1 from public.org_members
    where org_id = bank_connections.org_id and user_id = auth.uid()
  ));

create table if not exists public.bank_transactions (
  id                   uuid primary key default gen_random_uuid(),
  org_id               uuid not null references public.organisations(id) on delete cascade,
  connection_id        uuid not null references public.bank_connections(id) on delete cascade,
  transaction_id       text not null,
  date                 date not null,
  description          text not null,
  amount               numeric(12,2) not null,
  currency             text not null default 'GBP',
  merchant_name        text,
  transaction_category text,
  expense_id           uuid references public.expenses(id) on delete set null,
  created_at           timestamptz not null default now(),
  unique(connection_id, transaction_id)
);

create index if not exists bank_transactions_org_idx        on public.bank_transactions(org_id);
create index if not exists bank_transactions_connection_idx on public.bank_transactions(connection_id);
create index if not exists bank_transactions_expense_idx    on public.bank_transactions(expense_id);

alter table public.bank_transactions enable row level security;

create policy "Org members can manage bank transactions"
  on public.bank_transactions for all
  using (exists (
    select 1 from public.org_members
    where org_id = bank_transactions.org_id and user_id = auth.uid()
  ));

-- ----------------------------------------------------------------
-- Complimentary / free access (founder, friends & family)
-- Decoupled from Stripe so subscription webhooks can never revoke it.
-- ----------------------------------------------------------------
alter table public.organisations add column if not exists comp_plan       text;
alter table public.organisations add column if not exists comp_reason     text;
alter table public.organisations add column if not exists comp_expires_at timestamptz;

comment on column public.organisations.comp_plan is
  'If set (starter|business|pro), overrides subscription and grants that plan for free. Null = billed normally.';
comment on column public.organisations.comp_reason is
  'Why this org is comped, e.g. founder, friends_family, partner, beta.';
comment on column public.organisations.comp_expires_at is
  'When the comp lapses back to billed. Null = never expires.';

-- ----------------------------------------------------------------
-- 20. STORAGE POLICIES
-- ----------------------------------------------------------------
-- These live on storage.objects, which Supabase manages, so they are not created
-- by the table definitions above. They were previously untracked here — the live
-- database had them and this file did not, so a fresh environment got a working
-- app with no storage access control at all. Recorded 2026-09-09.
--
-- Both buckets are public for reads via getPublicUrl (that path does not consult
-- RLS); these policies govern writes and the authenticated reads that RETURNING
-- requires.
--
-- Note the SELECT policy is load-bearing, not cosmetic: PostgreSQL requires a
-- SELECT policy whenever an INSERT uses RETURNING, which Supabase Storage's upload
-- does. Dropping it silently breaks every upload with "new row violates row-level
-- security policy" — which is exactly what happened to logo uploads between the
-- 2026-07-27 security pass and 2026-09-09.

-- logos bucket: raster images only, 2MB. SVG is refused: email clients don't
-- show it, the PDF renderer can't embed it, and it can carry script.
update storage.buckets
  set allowed_mime_types = array['image/png','image/jpeg','image/webp'], file_size_limit = 2097152
  where id = 'logos';

-- logos: scoped so an org member can only write inside their own org's folder.
drop policy if exists logos_select on storage.objects;
drop policy if exists logos_insert on storage.objects;
drop policy if exists logos_update on storage.objects;
drop policy if exists logos_delete on storage.objects;

create policy logos_select on storage.objects for select to authenticated
using (
  bucket_id = 'logos'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy logos_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'logos'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy logos_update on storage.objects for update to authenticated
using (
  bucket_id = 'logos'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy logos_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'logos'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

-- attachments: invoice attachments, written as `<org_id>/<invoice_id>/<file>`.
-- The bucket itself was MISSING in production until 25 Sep 2026 (migration
-- create_attachments_bucket_and_policies) — every upload had failed since the
-- feature shipped, and `invoice_attachments` had no rows.
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', true, 10485760)
on conflict (id) do nothing;

drop policy if exists attachments_select on storage.objects;
drop policy if exists attachments_insert on storage.objects;
drop policy if exists attachments_update on storage.objects;
drop policy if exists attachments_delete on storage.objects;

create policy attachments_select on storage.objects for select to authenticated
using (
  bucket_id = 'attachments'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy attachments_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'attachments'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy attachments_update on storage.objects for update to authenticated
using (
  bucket_id = 'attachments'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

create policy attachments_delete on storage.objects for delete to authenticated
using (
  bucket_id = 'attachments'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

-- receipts: the existing live policy, recorded here as-is.
drop policy if exists "Org members can manage receipts" on storage.objects;
create policy "Org members can manage receipts" on storage.objects for all
using (
  bucket_id = 'receipts'
  and exists (
    select 1 from public.org_members
    where org_members.org_id::text = (storage.foldername(storage.objects.name))[1]
      and org_members.user_id = auth.uid()
  )
);

-- ----------------------------------------------------------------
-- 21. DOCUMENT NUMBERING
-- ----------------------------------------------------------------
-- Claims the next document number for an organisation in one statement.
-- The app used to read the counter, then write counter + 1 as a separate
-- unchecked UPDATE. Two saves at once got the same number, and because
-- orgs_update is owner-only, RLS silently dropped the increment for every
-- admin or member, so their next invoice reused the number too.
-- security definer so members can claim; the membership check stands in for RLS.
create or replace function public.claim_document_number(p_org_id uuid, p_kind text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_org_member(p_org_id) then
    raise exception 'Not a member of this organisation' using errcode = '42501';
  end if;

  if p_kind = 'invoice' then
    update public.organisations set next_invoice_number = next_invoice_number + 1
      where id = p_org_id returning next_invoice_number - 1 into v_number;
  elsif p_kind = 'estimate' then
    update public.organisations set next_estimate_number = next_estimate_number + 1
      where id = p_org_id returning next_estimate_number - 1 into v_number;
  elsif p_kind = 'credit_note' then
    update public.organisations set next_credit_note_number = next_credit_note_number + 1
      where id = p_org_id returning next_credit_note_number - 1 into v_number;
  else
    raise exception 'Unknown document kind: %', p_kind;
  end if;

  if v_number is null then
    raise exception 'Organisation not found';
  end if;

  return v_number;
end;
$$;

revoke execute on function public.claim_document_number(uuid, text) from public, anon;
grant execute on function public.claim_document_number(uuid, text) to authenticated, service_role;

-- ----------------------------------------------------------------
-- 22. OWNERSHIP TRANSFER
-- ----------------------------------------------------------------
-- Both role changes in one statement. The route used to make two separate,
-- unchecked updates, so a failure between them left an org with two owners,
-- or, had the order been reversed, none.
create or replace function public.transfer_org_ownership(p_org_id uuid, p_to_member_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from_member_id bigint;
  v_target_role text;
  v_updated integer;
begin
  select id into v_from_member_id from public.org_members
    where org_id = p_org_id and user_id = auth.uid() and role = 'owner';
  if v_from_member_id is null then
    raise exception 'Only the owner can transfer ownership' using errcode = '42501';
  end if;

  select role into v_target_role from public.org_members
    where id = p_to_member_id and org_id = p_org_id;
  if v_target_role is null then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if v_target_role = 'owner' then
    raise exception 'Already owner' using errcode = '22023';
  end if;

  update public.org_members
    set role = case when id = p_to_member_id then 'owner' else 'admin' end
    where org_id = p_org_id and id in (p_to_member_id, v_from_member_id);
  get diagnostics v_updated = row_count;
  if v_updated <> 2 then
    raise exception 'Ownership transfer did not complete';
  end if;
end;
$$;

revoke execute on function public.transfer_org_ownership(uuid, bigint) from public, anon;
grant execute on function public.transfer_org_ownership(uuid, bigint) to authenticated;

-- ----------------------------------------------------------------
-- 23. TRIAL CODES (early access)
-- ----------------------------------------------------------------
-- A code typed at onboarding (or carried in /signup?code=…) swaps the standard
-- 14-day trial for trial_days. A card is still taken and Stripe bills when the
-- longer trial ends. Codes are managed by hand in the Supabase dashboard: add a
-- row to create one, set active = false to switch it off. Both tables are
-- service-role only (RLS on, no policies).
create table if not exists public.trial_codes (
  code             text primary key check (code = upper(code) and code ~ '^[A-Z0-9-]{3,32}$'),
  trial_days       integer not null check (trial_days between 1 and 365),
  max_redemptions  integer check (max_redemptions > 0),
  expires_at       timestamptz,
  active           boolean not null default true,
  note             text,
  -- Optional follow-up offer: this much off the first yearly payment, claimable
  -- in Billing from a week before the trial ends until two weeks after.
  yearly_offer_percent integer check (yearly_offer_percent between 1 and 90),
  created_at       timestamptz not null default now()
);

create table if not exists public.trial_code_redemptions (
  org_id            uuid primary key references public.organisations(id) on delete cascade,
  code              text not null references public.trial_codes(code) on update cascade,
  redeemed_at       timestamptz not null default now(),
  offer_claimed_at  timestamptz
);
create index if not exists trial_code_redemptions_code_idx on public.trial_code_redemptions(code);

alter table public.trial_codes enable row level security;
alter table public.trial_code_redemptions enable row level security;

-- Checks a code, and when p_org_id is given also reserves it for that org.
-- Returns the trial length in days, or null when the code can't be used.
-- An org keeps the first code it redeemed, so retrying checkout is free.
create or replace function public.redeem_trial_code(p_code text, p_org_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code public.trial_codes%rowtype;
  v_used integer;
  v_existing text;
begin
  if p_org_id is not null then
    select code into v_existing from public.trial_code_redemptions where org_id = p_org_id;
    if v_existing is not null then
      return (select trial_days from public.trial_codes where code = v_existing);
    end if;
  end if;

  select * into v_code from public.trial_codes where code = upper(trim(p_code)) for update;
  if not found or not v_code.active then return null; end if;
  if v_code.expires_at is not null and v_code.expires_at <= now() then return null; end if;

  if v_code.max_redemptions is not null then
    select count(*) into v_used from public.trial_code_redemptions where code = v_code.code;
    if v_used >= v_code.max_redemptions then return null; end if;
  end if;

  if p_org_id is not null then
    insert into public.trial_code_redemptions (org_id, code) values (p_org_id, v_code.code);
  end if;

  return v_code.trial_days;
end;
$$;

revoke all on function public.redeem_trial_code(text, uuid) from public, anon, authenticated;
grant execute on function public.redeem_trial_code(text, uuid) to service_role;

insert into public.trial_codes (code, trial_days, max_redemptions, yearly_offer_percent, note)
values ('FOUNDING', 30, 50, 25, 'Early adopters: 30-day trial, then 25% off the first yearly payment')
on conflict (code) do nothing;

-- 24. PRODUCT ROADMAP & FEEDBACK
-- ----------------------------------------------------------------
-- The public roadmap at invoyr.io/roadmap. Product-level data, not
-- organisation data, so these tables are keyed by user rather than org_id.
-- Anyone can read published items; signed-in users manage only their own
-- votes and ideas; everything else (creating and editing items, reviewing
-- ideas) goes through the service role from /admin/roadmap.
do $$ begin
  if not exists (select 1 from pg_type where typname = 'roadmap_status') then
    create type public.roadmap_status as enum ('considering', 'planned', 'in_progress', 'launched');
  end if;
  if not exists (select 1 from pg_type where typname = 'roadmap_importance') then
    create type public.roadmap_importance as enum ('not_important', 'nice_to_have', 'important', 'critical');
  end if;
  if not exists (select 1 from pg_type where typname = 'roadmap_idea_status') then
    create type public.roadmap_idea_status as enum ('new', 'reviewed', 'merged', 'published', 'declined');
  end if;
end $$;

create table if not exists public.roadmap_items (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  title         text not null check (length(title) between 3 and 120),
  summary       text not null default '' check (length(summary) <= 300),
  body          text not null default '' check (length(body) <= 5000),
  category      text not null default 'General' check (length(category) between 1 and 40),
  status        public.roadmap_status not null default 'considering',
  is_published  boolean not null default false,
  sort_order    integer not null default 0,
  launched_at   date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists roadmap_items_published_idx on public.roadmap_items(is_published, status);

create table if not exists public.roadmap_votes (
  id          bigint generated always as identity primary key,
  item_id     uuid not null references public.roadmap_items(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  importance  public.roadmap_importance not null,
  comment     text check (length(comment) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (item_id, user_id)
);
create index if not exists roadmap_votes_user_idx on public.roadmap_votes(user_id);

create table if not exists public.roadmap_ideas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null check (length(title) between 3 and 120),
  details     text not null default '' check (length(details) <= 2000),
  status      public.roadmap_idea_status not null default 'new',
  item_id     uuid references public.roadmap_items(id) on delete set null,
  admin_note  text check (length(admin_note) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists roadmap_ideas_status_idx on public.roadmap_ideas(status, created_at desc);

-- Guest suggestions (migration roadmap_ideas_guest_submissions, 19 Nov 2026):
-- signed-out visitors can suggest an idea by leaving a name and email. Those rows
-- have no user_id and are inserted by the API with the service role.
alter table public.roadmap_ideas alter column user_id drop not null;
alter table public.roadmap_ideas add column if not exists submitter_name text check (length(submitter_name) between 1 and 100);
alter table public.roadmap_ideas add column if not exists submitter_email text check (length(submitter_email) between 3 and 254);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'roadmap_ideas_has_submitter') then
    alter table public.roadmap_ideas add constraint roadmap_ideas_has_submitter
      check (user_id is not null or (submitter_name is not null and submitter_email is not null));
  end if;
end $$;

alter table public.roadmap_items enable row level security;
alter table public.roadmap_votes enable row level security;
alter table public.roadmap_ideas enable row level security;

drop policy if exists roadmap_items_read_published on public.roadmap_items;
create policy roadmap_items_read_published on public.roadmap_items
  for select to anon, authenticated using (is_published);

drop policy if exists roadmap_votes_own_select on public.roadmap_votes;
create policy roadmap_votes_own_select on public.roadmap_votes
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists roadmap_votes_own_insert on public.roadmap_votes;
create policy roadmap_votes_own_insert on public.roadmap_votes
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.roadmap_items i where i.id = item_id and i.is_published)
  );
drop policy if exists roadmap_votes_own_update on public.roadmap_votes;
create policy roadmap_votes_own_update on public.roadmap_votes
  for update to authenticated using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.roadmap_items i where i.id = item_id and i.is_published)
  );
drop policy if exists roadmap_votes_own_delete on public.roadmap_votes;
create policy roadmap_votes_own_delete on public.roadmap_votes
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists roadmap_ideas_own_select on public.roadmap_ideas;
create policy roadmap_ideas_own_select on public.roadmap_ideas
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists roadmap_ideas_own_insert on public.roadmap_ideas;
create policy roadmap_ideas_own_insert on public.roadmap_ideas
  for insert to authenticated with check (
    user_id = (select auth.uid()) and status = 'new' and item_id is null and admin_note is null
  );

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_roadmap_items_updated_at') then
    create trigger trg_roadmap_items_updated_at before update on public.roadmap_items
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_roadmap_votes_updated_at') then
    create trigger trg_roadmap_votes_updated_at before update on public.roadmap_votes
      for each row execute function public.touch_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_roadmap_ideas_updated_at') then
    create trigger trg_roadmap_ideas_updated_at before update on public.roadmap_ideas
      for each row execute function public.touch_updated_at();
  end if;
end $$;

-- ----------------------------------------------------------------
-- 25. ACCOUNTS TOOLKIT (Dec 2026) — receipt scanning, VAT on expenses,
--     HMRC-aligned categories, accountant role, reconciliation, period lock.
--     Applied as migrations accounts_toolkit_additive + accounts_toolkit_constraints.
-- ----------------------------------------------------------------
alter table public.expenses add column if not exists vat_amount numeric(12,2) not null default 0 check (vat_amount >= 0);
alter table public.expenses add column if not exists supplier text check (length(supplier) <= 200);
alter table public.expenses add column if not exists payment_method text check (payment_method in ('card','bank_transfer','direct_debit','cash','other'));
alter table public.expenses add column if not exists status text not null default 'approved' check (status in ('review','approved'));
alter table public.expenses add column if not exists source text not null default 'manual' check (source in ('manual','scan','bank'));
alter table public.expenses add column if not exists receipt_path text;
alter table public.expenses add column if not exists scan_notes text;
create index if not exists expenses_status_idx on public.expenses(org_id, status);

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in (
  'cost_of_sales','subcontractors','staff','travel','premises','insurance','repairs',
  'office','software','marketing','meals','loan_interest','bank_charges','bad_debts',
  'professional','training','equipment','other'));
alter table public.expenses drop constraint if exists expenses_amount_check;
alter table public.expenses add constraint expenses_amount_check check (amount > 0 or (status = 'review' and amount >= 0));
alter table public.org_invites drop constraint if exists org_invites_role_check;
alter table public.org_invites add constraint org_invites_role_check check (role in ('admin','member','finance','accountant'));

alter table public.organisations add column if not exists business_type text check (business_type in ('sole_trader','limited_company'));
alter table public.organisations add column if not exists books_locked_until date;

alter table public.bank_transactions add column if not exists invoice_id uuid references public.invoices(id) on delete set null;
alter table public.bank_transactions add column if not exists reconciled_at timestamptz;
alter table public.bank_transactions add column if not exists ignored boolean not null default false;
create index if not exists bank_transactions_invoice_idx on public.bank_transactions(invoice_id);

update storage.buckets
   set public = false,
       file_size_limit = 10485760,
       allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp','image/heic']
 where id = 'receipts';

create or replace function public.is_org_accountant(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.org_members where org_id = p_org and user_id = auth.uid() and role = 'accountant');
$$;
revoke execute on function public.is_org_accountant(uuid) from public, anon;

-- Accountants read everything, edit expenses/reconciliation and record
-- payments, but never create, change, send or void sales documents.
create or replace function public.guard_accountant_writes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_allowed text[] := coalesce(TG_ARGV::text[], '{}');
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if TG_OP = 'DELETE' then v_org := old.org_id; else v_org := new.org_id; end if;
  if not public.is_org_accountant(v_org) then return coalesce(new, old); end if;
  if TG_OP = 'UPDATE' and array_length(v_allowed, 1) > 0
     and (to_jsonb(new) - v_allowed) = (to_jsonb(old) - v_allowed) then
    return new;
  end if;
  raise exception 'Accountant access can''t change %', TG_TABLE_NAME using errcode = '42501';
end;
$$;

create or replace function public.guard_accountant_child_writes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_parent_table text := TG_ARGV[0];
  v_fk text := TG_ARGV[1];
  v_parent_id uuid;
  v_org uuid;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if TG_OP = 'DELETE' then v_parent_id := (to_jsonb(old) ->> v_fk)::uuid;
  else v_parent_id := (to_jsonb(new) ->> v_fk)::uuid; end if;
  execute format('select org_id from public.%I where id = $1', v_parent_table) into v_org using v_parent_id;
  if v_org is not null and public.is_org_accountant(v_org) then
    raise exception 'Accountant access can''t change %', TG_TABLE_NAME using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_invoices') then
    create trigger trg_accountant_guard_invoices before insert or update or delete on public.invoices
      for each row execute function public.guard_accountant_writes('amount_paid','status','paid_at','credit_applied','updated_at');
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_clients') then
    create trigger trg_accountant_guard_clients before insert or update or delete on public.clients
      for each row execute function public.guard_accountant_writes();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_estimates') then
    create trigger trg_accountant_guard_estimates before insert or update or delete on public.estimates
      for each row execute function public.guard_accountant_writes();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_recurring') then
    create trigger trg_accountant_guard_recurring before insert or update or delete on public.recurring_invoices
      for each row execute function public.guard_accountant_writes();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_credit_notes') then
    create trigger trg_accountant_guard_credit_notes before insert or update or delete on public.credit_notes
      for each row execute function public.guard_accountant_writes();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_invoice_items') then
    create trigger trg_accountant_guard_invoice_items before insert or update or delete on public.invoice_items
      for each row execute function public.guard_accountant_child_writes('invoices','invoice_id');
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_estimate_items') then
    create trigger trg_accountant_guard_estimate_items before insert or update or delete on public.estimate_items
      for each row execute function public.guard_accountant_child_writes('estimates','estimate_id');
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_accountant_guard_recurring_items') then
    create trigger trg_accountant_guard_recurring_items before insert or update or delete on public.recurring_invoice_items
      for each row execute function public.guard_accountant_child_writes('recurring_invoices','recurring_invoice_id');
  end if;
end $$;

-- Period lock: nothing dated on/before books_locked_until can be added,
-- changed or removed. Payments can still be recorded against a locked invoice.
create or replace function public.org_books_locked_until(p_org uuid)
returns date language sql stable security definer set search_path = public as $$
  select books_locked_until from public.organisations where id = p_org;
$$;
revoke execute on function public.org_books_locked_until(uuid) from public, anon;

create or replace function public.guard_locked_expenses()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_lock date;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  v_lock := public.org_books_locked_until(coalesce(new.org_id, old.org_id));
  if v_lock is null then return coalesce(new, old); end if;
  if (TG_OP in ('UPDATE','DELETE') and old.date <= v_lock)
     or (TG_OP in ('INSERT','UPDATE') and new.date <= v_lock) then
    raise exception 'The books are closed up to %. Reopen the period to change this expense.', to_char(v_lock, 'DD Mon YYYY') using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.guard_locked_invoices()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lock date;
  v_keys text[] := array['issue_date','subtotal','vat_amount','total','discount','currency','client_id','invoice_number'];
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  v_lock := public.org_books_locked_until(coalesce(new.org_id, old.org_id));
  if v_lock is null then return coalesce(new, old); end if;
  if TG_OP = 'INSERT' and new.issue_date <= v_lock then
    raise exception 'The books are closed up to %. Choose a later issue date.', to_char(v_lock, 'DD Mon YYYY') using errcode = '42501';
  end if;
  if TG_OP = 'DELETE' and old.issue_date <= v_lock then
    raise exception 'The books are closed up to %. This invoice can''t be deleted.', to_char(v_lock, 'DD Mon YYYY') using errcode = '42501';
  end if;
  if TG_OP = 'UPDATE' and (old.issue_date <= v_lock or new.issue_date <= v_lock) then
    if (select jsonb_object_agg(k, to_jsonb(new) -> k) from unnest(v_keys) k)
       is distinct from (select jsonb_object_agg(k, to_jsonb(old) -> k) from unnest(v_keys) k)
       or (new.status = 'void' and old.status <> 'void') then
      raise exception 'The books are closed up to %. This invoice''s figures can''t change.', to_char(v_lock, 'DD Mon YYYY') using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.guard_locked_invoice_items()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_lock date; v_org uuid; v_issue date;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select org_id, issue_date into v_org, v_issue from public.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if v_org is null then return coalesce(new, old); end if;
  v_lock := public.org_books_locked_until(v_org);
  if v_lock is not null and v_issue <= v_lock then
    raise exception 'The books are closed up to %. This invoice''s lines can''t change.', to_char(v_lock, 'DD Mon YYYY') using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_lock_expenses') then
    create trigger trg_lock_expenses before insert or update or delete on public.expenses
      for each row execute function public.guard_locked_expenses();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_lock_invoices') then
    create trigger trg_lock_invoices before insert or update or delete on public.invoices
      for each row execute function public.guard_locked_invoices();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_lock_invoice_items') then
    create trigger trg_lock_invoice_items before insert or update or delete on public.invoice_items
      for each row execute function public.guard_locked_invoice_items();
  end if;
end $$;

-- Bank transactions carry a direction (amount is always positive). TrueLayer
-- rows stored before this were all money out, hence the default.
alter table public.bank_transactions add column if not exists direction text not null default 'out' check (direction in ('in','out'));
create index if not exists bank_transactions_unreconciled_idx on public.bank_transactions(org_id, date desc) where reconciled_at is null and ignored = false;

-- ----------------------------------------------------------------
-- 26. API WRITE ACCESS (INV-011)
-- ----------------------------------------------------------------
-- What a key may do. Keys made before this stay read-only.
alter table public.api_keys add column if not exists scopes text[] not null default '{read}'
  check (scopes <@ array['read','write']::text[] and 'read' = any(scopes));

-- The caller's own reference for an invoice, so a retried API call can never
-- create a second one.
alter table public.invoices add column if not exists external_ref text;
create unique index if not exists invoices_external_ref_idx
  on public.invoices(org_id, external_ref) where external_ref is not null;

-- A write key can bill clients as the business. RLS on api_keys lets any member
-- insert or update rows directly, so without this an accountant or member could
-- give themselves write access through the API that their role doesn't have.
create or replace function public.guard_api_key_write_scope()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not ('write' = any(new.scopes)) then return new; end if;
  -- Revoking, renaming and similar edits to an existing write key are fine;
  -- swapping its secret, moving it or un-revoking it is the same as making one.
  if TG_OP = 'UPDATE' and new.scopes = old.scopes and new.key_hash = old.key_hash and new.org_id = old.org_id
     and (old.revoked_at is null or new.revoked_at is not null)
     and new.expires_at is not distinct from old.expires_at then
    return new;
  end if;
  if not exists (
    select 1 from public.org_members
    where org_id = new.org_id and user_id = auth.uid() and role in ('owner','admin')
  ) then
    raise exception 'Only owners and admins can create a read and write key.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_api_key_write_scope() from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_api_key_write_scope') then
    create trigger trg_api_key_write_scope before insert or update on public.api_keys
      for each row execute function public.guard_api_key_write_scope();
  end if;
end $$;
