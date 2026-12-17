# INV-011: API write access (create clients, create and send invoices)

Status: built 17 December 2026
Brief written: 16 December 2026

The API reference comes first, then where the build differs from the brief, then
the original brief.

## API reference

Base URL `https://app.invoyr.io/api/v1`. Send `Authorization: Bearer inv_...`.
Keys are made in Settings → Developer. Writes need a **Read and write** key, which
only an owner or admin can create, and a plan with API access (Pro).

| Route | Scope | Does |
|---|---|---|
| `GET /invoices`, `GET /invoices/:id` | read | Invoices with items, client and `pay_url` |
| `GET /clients?email=` | read | Clients; `email` is an exact match, any case, live clients only |
| `GET /payments` | read | Payments |
| `POST /clients` | write | Creates a client (`201`), or returns the live one with that email (`200`, `created: false`) |
| `POST /invoices` | write | Creates an invoice; `send: true` also issues and emails it |
| `POST /invoices/:id/send` | write | Sends or re-sends; a draft is issued first |

Request and response bodies are as in the brief below.

### Status codes

| Code | Meaning |
|---|---|
| `200` | Found or repeated: nothing new was created |
| `201` | Created. Check `sent`: if the email failed it is `false`, with `error`, and the invoice stays `issued` |
| `400` | Invalid input. `error` names the field. No invoice number is used |
| `401` / `403` | Missing or invalid key / read-only key, or a plan without API access |
| `404` | No such invoice in this organisation |
| `429` | Over 60 writes a minute for this key. Wait `Retry-After` seconds |
| `500` | Failed on our side. Safe to retry with the same `external_ref` |
| `502` | Send route only: the email couldn't be sent. Safe to retry |

### Retrying

Always send an `external_ref`. Repeating it returns the first invoice with `200`
and sends nothing, even if the two calls overlap. So if the first call made the
invoice but its email failed, repeating the create call will **not** send it: when
`sent` is `false`, call `POST /invoices/:id/send`.

### Webhooks

`invoice.sent`, `invoice.viewed`, `invoice.partial_payment`, `invoice.paid`,
`invoice.overdue`, `invoice.void`, `payment.received`.

Body: `{ event, data, created_at }`. For these events `data` always has
`invoice_id`, `invoice_number`, `external_ref`, `status`, `total`, `amount_paid`,
`currency` and `client_id`. Payment events add `amount` and `method`.

A payment fires `payment.received` plus either `invoice.paid` or
`invoice.partial_payment`, so act on one of them, not both. Verify
`X-Invoyr-Signature: t=...,v1=...` as `HMAC-SHA256(secret, "<t>.<raw body>")`.
Deliveries are attempted once and not retried, so treat `GET /invoices/:id` as the
source of truth if one is missed.

## Where the build differs from the brief

- **`client_snapshot` is not filled on create.** `InvoiceForm` never did: it is
  written only just before a client is deleted, and live invoices read the client.
- **`client.created` was not being fired by the app.** The API now fires and logs
  it. Clients made in the app's own forms still don't.
- **Payment events had gaps.** Only Stripe fired any. PayPal, payments recorded by
  hand, bulk mark-as-paid and bulk void now fire too.
- **`invoice.viewed` was added.** The flow asks for it, section 7 omits it. It fires
  the first time the client's pay page is opened.
- **A paid invoice can't be re-sent** (`400`, like void): the email asks for payment.
- **Re-sending never changes a part-paid or overdue status.** It used to reset any
  invoice to `sent`; this also applies to sends from the app.
- **The period lock is checked in the route.** The database trigger only covers
  signed-in users, so the service client would have bypassed it.
- **Write keys are also guarded in the database** (`trg_api_key_write_scope`), because
  RLS on `api_keys` lets any member write rows directly.
- **Webhooks run in `after()`** so Vercel can't freeze the function before they go.
- **Editing an invoice keeps its currency.** The form used to reset it to GBP.

## Code map

- `src/lib/api/write-access.ts`: key, scope, rate limit and plan checks
- `src/lib/invoices/create-invoice.ts`: shared by `InvoiceForm` and the API
- `src/lib/invoices/api-invoice.ts`, `api-schema.ts`, `src/lib/clients/find-or-create.ts`
- `src/lib/webhooks/events.ts` (event list), `invoice-events.ts` (standard payload)
- Tests: `src/app/api/v1/write-access.test.ts`, `src/lib/webhooks/payment-events.test.ts`

---

# Original brief

## Why

TJN Hub (a separate admin app) needs to raise a deposit invoice in Invoyr when a client accepts a proposal. The flow is:

1. Client accepts a proposal on proposals.theonlytjn.com.
2. The hub sends a thank-you email straight away: "an invoice for the deposit will follow shortly".
3. About 15 minutes later the hub calls Invoyr: find or create the client, create the invoice, send it.
4. Invoyr emails the invoice with its pay link, exactly as a manual send does.
5. Invoyr tells the hub by webhook when the invoice is sent, viewed, paid or overdue.

The 15-minute delay is the hub's job. Invoyr acts as soon as it is called.

## What exists today (read from the repo on 16 December 2026)

- `src/app/api/v1/` has four routes, all `GET`: `invoices`, `invoices/[id]`, `clients`, `payments`.
- Auth is `validateApiKey()` in `src/lib/api-key-auth.ts`: `Authorization: Bearer inv_...`, SHA-256 hash looked up in `api_keys`, returns `{ orgId }`.
- `api_keys` has no scopes column. Every key can do everything the API offers.
- Invoices are created in the app through `InvoiceForm.tsx`. Numbers come from `claimDocumentNumber(supabase, orgId, "invoice")` plus `formatDocumentNumber(prefix, n)`.
- `generateInvoiceNumber()` in `src/lib/invoice-number.ts` calls `createClient()`, which needs a signed-in user. It will not work in an API-key route as written.
- Sending is `sendInvoiceEmail(supabase, invoiceId, { compose, source })` in `src/lib/invoices/send-invoice-email.ts`. It takes any Supabase client, builds the pay link from `public_token`, logs the email, runs automations and fires `invoice.sent`.
- Totals come from `computeTotals()` in `src/lib/invoice-totals.ts`.
- Outbound webhooks exist: `dispatchWebhook(orgId, event, payload)`, signed with `X-Invoyr-Signature: t=...,v1=...`. Events already fired include `invoice.sent`, `invoice.paid`, `invoice.overdue`, `invoice.void` and `payment.received`.

## What to build

### 1. Key scopes

Add `scopes text[] not null default '{read}'` to `api_keys`. Existing keys stay read-only.

- `validateApiKey()` returns `{ orgId, scopes, keyId }`.
- Every new write route requires the `write` scope and returns `403` without it.
- Settings → Developer: choose "Read only" or "Read and write" when creating a key.

### 2. Idempotency

The hub may retry a call after a timeout. A retry must never create a second invoice.

- Add `external_ref text` to `invoices`, with a unique index on `(org_id, external_ref)` where `external_ref is not null`.
- `POST /api/v1/invoices` with an `external_ref` that already exists returns the existing invoice with `200`, and does not send it again.
- The hub will send values like `tjn-proposal:<proposal id>:deposit`.

### 3. `GET /api/v1/clients?email=`

Add an optional `email` filter (case-insensitive exact match, archived clients excluded) so the hub can look a client up before creating one.

### 4. `POST /api/v1/clients`

Creates a client. Scope: `write`.

```json
{
  "name": "Jane Smith",
  "email": "jane@example.com",
  "company_name": "Example Ltd",
  "phone": "optional",
  "address_line1": "optional",
  "address_line2": "optional",
  "city": "optional",
  "postcode": "optional",
  "country": "GB",
  "vat_number": "optional",
  "notes": "optional"
}
```

- `name` is required. `email` is required for API-created clients, because the point is to send to them.
- If a non-archived client with the same email already exists in the org, return it with `200` and `"created": false`. Otherwise `201` and `"created": true`.
- Fire `client.created` and write an audit log row, as the app does.

### 5. `POST /api/v1/invoices`

Creates an invoice, and optionally issues and sends it in the same call. Scope: `write`.

```json
{
  "client_id": "uuid",
  "client": { "name": "Jane Smith", "email": "jane@example.com", "company_name": "Example Ltd" },
  "items": [
    { "description": "Deposit (50%): website design and build, proposal P-0042", "quantity": 1, "unit_price": 0.00, "vat_rate": 0 }
  ],
  "issue_date": "2026-12-16",
  "due_date": "2026-12-23",
  "currency": "GBP",
  "po_number": "optional",
  "notes": "optional",
  "terms": "optional",
  "discount": 0,
  "external_ref": "tjn-proposal:abc123:deposit",
  "send": true,
  "compose": { "subject": "optional", "message": "optional", "cc": ["optional@example.com"] }
}
```

Rules:

- Give either `client_id` or `client`. With `client`, find by email or create, using the same logic as `POST /api/v1/clients`.
- `items` needs at least one line. Validate everything with Zod.
- Totals are computed on the server with `computeTotals()`. Never accept totals from the caller.
- Claim the number with `claimDocumentNumber()` using the service client and the org's `invoice_prefix`. Either refactor `generateInvoiceNumber()` to accept a client, or add a service-side variant. Claim the number only after validation passes, so a bad request does not burn a number.
- Fill `client_snapshot` and any other columns the same way `InvoiceForm.tsx` does. Extract that logic into a shared function in `src/lib/invoices/` so the form and the API cannot drift apart.
- `send: false` (default) leaves the invoice as `draft`.
- `send: true` sets it to `issued`, then calls `sendInvoiceEmail(serviceClient, id, { compose, source: "api" })`. Add `"api"` to the `SendSource` type.
- If the invoice is created but the email fails, return `201` with `"sent": false` and the error message. Do not roll the invoice back. The caller can retry with the send route.
- Enforce the org's plan limits and entitlements exactly as the app does for a manual invoice.
- Write audit log rows (`invoice.created`, `invoice.issued`) with `meta.source = "api"` and the key id.

Response:

```json
{
  "data": {
    "id": "uuid",
    "invoice_number": "TJN-0127",
    "status": "sent",
    "total": 0.00,
    "currency": "GBP",
    "due_date": "2026-12-23",
    "client": { "id": "uuid", "name": "Jane Smith", "email": "jane@example.com", "created": true },
    "pay_url": "https://app.invoyr.io/pay/<public_token>",
    "external_ref": "tjn-proposal:abc123:deposit"
  },
  "sent": true
}
```

Return `pay_url` from the existing `GET` invoice routes too, so the hub can always link to the pay page.

### 6. `POST /api/v1/invoices/[id]/send`

Sends or re-sends an existing invoice. Scope: `write`. Body is the same optional `compose` object. A draft is issued first. A void invoice returns `400`.

### 7. Webhooks the hub will subscribe to

Confirm each of these is a valid `WebhookEventType` and can be selected in Settings → Developer → Webhooks:

- `invoice.sent`
- `invoice.paid`
- `invoice.partial_payment`
- `invoice.overdue`
- `invoice.void`
- `payment.received`

Every payload should include `invoice_id`, `invoice_number`, `external_ref`, `status`, `total`, `amount_paid` and `client_id`, so the hub can match the event to a project without a second call.

### 8. Rate limit

Add a simple per-key limit on write routes (for example 60 requests a minute) and return `429` with `Retry-After`.

## Rules from CLAUDE.md that apply here

- Scope every query by `org_id`. The service client bypasses RLS, so the `org_id` filter is the only guard.
- Validate all input with Zod.
- Never mark an invoice paid through this API. Stripe webhooks and server-side verification stay the source of truth for payment state.
- Log every transactional email in `email_logs`.
- Update the docs: add the new routes to the developer documentation and to `docs/development-status.md`.

## Tests

- Read-only key gets `403` on every write route.
- Create with a new client creates both and returns `"created": true`.
- Create with an existing client email reuses the client.
- The same `external_ref` twice returns the first invoice and sends one email in total.
- Invalid body returns `400` and does not consume an invoice number.
- `send: true` sets `sent_at`, writes an `email_logs` row and fires `invoice.sent`.
- A key from one org cannot read or send another org's invoice.

## Done when

A single `POST /api/v1/invoices` call with `send: true`, a `client` object and an `external_ref` results in: the client existing in Invoyr, a correctly numbered invoice, the standard invoice email delivered with a working pay link, and an `invoice.sent` webhook received by a test endpoint. Calling it a second time changes nothing.

## Out of scope

- Any change to how payments are taken or verified.
- Estimates, recurring invoices and credit notes through the API.
- The 15-minute delay and the thank-you email. Those live in TJN Hub.
