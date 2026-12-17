// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FakeSupabase } from "@/test/fake-supabase";

// Every way an invoice can be paid or voided has to tell webhook subscribers.
const h = vi.hoisted(() => ({ db: null as unknown as FakeSupabase, role: "owner", stripeEvent: null as unknown }));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const INV = "33333333-3333-4333-8333-333333333333";

vi.mock("@/lib/supabase/server", () => {
  const client = () =>
    Object.assign(h.db, {
      auth: {
        getUser: async () => ({ data: { user: { id: "user-1" } } }),
        admin: { getUserById: async () => ({ data: null }) },
      },
    });
  return { createServiceClient: client, createClient: async () => client() };
});
vi.mock("@/lib/auth", () => {
  const org = async () => h.db.rows("organisations")[0];
  return { requireOrg: org, getOrg: org };
});
vi.mock("@/lib/permissions", async (load) => {
  const real = await load<typeof import("@/lib/permissions")>();
  return {
    ...real,
    getUserOrgRole: async () => h.role,
    requireOrgPermission: async (_org: string, action: Parameters<typeof real.roleCanDo>[1]) =>
      real.roleCanDo(h.role, action) ? null : { error: "Insufficient permissions", status: 403 },
  };
});
vi.mock("@/lib/resend/client", () => ({
  getResend: () => ({ emails: { send: async () => ({ data: { id: "re_1" }, error: null }) } }),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ success: true }), clientIp: () => "ip" }));
vi.mock("@/lib/paypal/client", () => ({
  verifyPayPalWebhook: async () => true,
  capturePayPalOrder: async () => ({
    status: "COMPLETED",
    purchase_units: [{ payments: { captures: [{ id: "cap_1", amount: { value: "600.00", currency_code: "GBP" } }] } }],
  }),
}));
vi.mock("@/lib/stripe/client", () => ({ getStripe: () => ({ webhooks: { constructEvent: () => h.stripeEvent } }) }));

import { POST as recordPayment } from "@/app/api/invoices/[id]/record-payment/route";
import { POST as bulkMarkPaid } from "@/app/api/invoices/bulk/mark-paid/route";
import { POST as voidOne } from "@/app/api/invoices/[id]/void/route";
import { POST as voidMany } from "@/app/api/invoices/bulk/void/route";
import { GET as overdueCron } from "@/app/api/cron/overdue/route";
import { POST as paypalHook } from "@/app/api/webhooks/paypal/route";
import { POST as paypalCapture } from "@/app/api/pay/[token]/paypal/capture/route";
import { POST as stripeHook } from "@/app/api/webhooks/stripe/route";
import PayPage from "@/app/pay/[token]/page";
import { POST as createKey } from "@/app/api/developer/keys/route";
import { POST as createEndpoint } from "@/app/api/developer/webhooks/route";
import { WEBHOOK_EVENTS } from "./events";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  h.db = new FakeSupabase();
  h.role = "owner";
  h.db.seed("organisations", {
    id: ORG_ID, name: "TJN", comp_plan: "pro", comp_expires_at: null,
    credit_note_prefix: "CN", next_credit_note_number: 1, late_fee_type: "none",
  });
  h.db.seed("clients", { id: "client-1", org_id: ORG_ID, name: "Jane", email: "jane@example.com" });
  h.db.seed("invoices", {
    id: INV, org_id: ORG_ID, client_id: "client-1", invoice_number: "TJN-0127", status: "sent", total: 600,
    currency: "GBP", external_ref: "tjn-proposal:abc:deposit", public_token: "tok", issue_date: "2019-12-01", due_date: "2020-01-01",
  });
  h.db.seed("webhook_endpoints", {
    org_id: ORG_ID, url: "https://hub.example/hook", secret: "s", enabled: true, failure_count: 0,
    events: WEBHOOK_EVENTS.map((e) => e.value),
  });
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec");
});

const req = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("https://app.invoyr.io/api/x", { method: "POST", body: JSON.stringify(body), headers });
const withId = { params: Promise.resolve({ id: INV }) };

type Event = { event: string; data: Record<string, unknown> };
async function events(count: number): Promise<Event[]> {
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(count));
  return fetchMock.mock.calls
    .map(([, init]) => JSON.parse((init as { body: string }).body) as Event)
    .sort((a, b) => a.event.localeCompare(b.event));
}

const standard = {
  invoice_id: INV, invoice_number: "TJN-0127", external_ref: "tjn-proposal:abc:deposit",
  total: 600, client_id: "client-1",
};

describe("payments", () => {
  const paid = (method: string) => [
    { event: "invoice.paid", data: { ...standard, status: "paid", amount_paid: 600 } },
    { event: "payment.received", data: { ...standard, status: "paid", amount_paid: 600, amount: 600, method } },
  ];

  it("recorded by hand in full", async () => {
    expect((await recordPayment(req({ amount: 600, method: "bank_transfer" }), withId)).status).toBe(200);
    expect(await events(2)).toMatchObject(paid("bank_transfer"));
  });

  it("recorded by hand in part", async () => {
    await recordPayment(req({ amount: 200, method: "cash" }), withId);
    expect(await events(2)).toMatchObject([
      { event: "invoice.partial_payment", data: { ...standard, status: "partial", amount_paid: 200 } },
      { event: "payment.received", data: { amount: 200, method: "cash" } },
    ]);
  });

  it("recorded by hand with the rest written off", async () => {
    await recordPayment(req({ amount: 500, method: "cash", writeOffRemainder: true }), withId);
    expect(await events(2)).toMatchObject([
      { event: "invoice.paid", data: { status: "paid", amount_paid: 500 } },
      { event: "payment.received" },
    ]);
  });

  it("marked as paid in bulk", async () => {
    await bulkMarkPaid(req({ ids: [INV] }));
    expect(await events(2)).toMatchObject(paid("bank_transfer"));
  });

  it("taken by PayPal, through its webhook", async () => {
    await paypalHook(req({
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: { custom_id: INV, id: "cap_1", amount: { value: "600.00", currency_code: "GBP" } },
    }));
    expect(await events(2)).toMatchObject(paid("paypal"));
  });

  it("taken by PayPal, captured on the pay page", async () => {
    await paypalCapture(req({ orderId: "o_1" }), { params: Promise.resolve({ token: "tok" }) });
    expect(await events(2)).toMatchObject(paid("paypal"));
  });

  it("taken by Stripe", async () => {
    h.stripeEvent = {
      type: "checkout.session.completed",
      data: { object: {
        id: "cs_1", mode: "payment", payment_intent: "pi_1", amount_total: 60000, currency: "gbp",
        metadata: { invoice_id: INV, org_id: ORG_ID },
      } },
    };
    expect((await stripeHook(req({}, { "stripe-signature": "x" }))).status).toBe(200);
    expect(await events(2)).toMatchObject(paid("stripe"));
  });
});

describe("other invoice events", () => {
  it("voided from the invoice page", async () => {
    await voidOne(req({}), withId);
    expect(await events(1)).toMatchObject([{ event: "invoice.void", data: { ...standard, status: "void", amount_paid: 0 } }]);
  });

  it("voided in bulk", async () => {
    await voidMany(req({ ids: [INV] }));
    expect(await events(1)).toMatchObject([{ event: "invoice.void", data: { ...standard, status: "void" } }]);
  });

  it("overdue", async () => {
    await overdueCron(new NextRequest("https://app.invoyr.io/api/cron/overdue", { headers: { authorization: "Bearer cron" } }));
    expect(await events(1)).toMatchObject([{ event: "invoice.overdue", data: { ...standard, status: "overdue" } }]);
  });

  it("viewed, once, when the client first opens the pay page", async () => {
    const open = () => PayPage({ params: Promise.resolve({ token: "tok" }), searchParams: Promise.resolve({}) });
    await open();
    await open();
    expect(await events(1)).toMatchObject([{ event: "invoice.viewed", data: standard }]);
  });
});

describe("developer settings", () => {
  it("accepts every event the hub subscribes to", async () => {
    const hub = ["invoice.sent", "invoice.viewed", "invoice.paid", "invoice.partial_payment", "invoice.overdue", "invoice.void", "payment.received"];
    const res = await createEndpoint(req({ url: "https://hub.example/h", events: hub }));
    expect(res.status).toBe(200);
  });

  it("makes keys read-only unless asked", async () => {
    await createKey(req({ name: "Reader" }));
    expect(h.db.rows("api_keys")[0]!.scopes).toEqual(["read"]);
  });

  it("lets an owner make a read and write key", async () => {
    expect((await createKey(req({ name: "Hub", access: "write" }))).status).toBe(200);
    expect(h.db.rows("api_keys")[0]!.scopes).toEqual(["read", "write"]);
  });

  it.each(["member", "finance", "accountant"])("doesn't let a %s make a write key", async (role) => {
    h.role = role;
    expect((await createKey(req({ name: "Hub", access: "write" }))).status).toBe(403);
    expect(h.db.rows("api_keys")).toHaveLength(0);
  });
});
