// @vitest-environment node
import { createHash, createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FakeSupabase } from "@/test/fake-supabase";

// Only the edges are faked: the database, Resend, the network and the rate
// limiter's Redis. Everything between a request and those runs for real.
const h = vi.hoisted(() => ({
  db: null as unknown,
  sendEmail: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => h.db,
  createClient: async () => {
    throw new Error("API-key routes have no signed-in user");
  },
}));
vi.mock("@/lib/resend/client", () => ({ getResend: () => ({ emails: { send: h.sendEmail } }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));

import { GET as listClients, POST as createClientRoute } from "./clients/route";
import { GET as listInvoices, POST as createInvoiceRoute } from "./invoices/route";
import { GET as getInvoice } from "./invoices/[id]/route";
import { POST as sendRoute } from "./invoices/[id]/send/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const WRITE = "inv_write";
const READ = "inv_read";
const OTHER = "inv_other";
const HOOK_SECRET = "whsec_test";

let db: FakeSupabase;
let fetchMock: ReturnType<typeof vi.fn>;

function seedKey(token: string, orgId: string, scopes: string[]) {
  return db.seed("api_keys", {
    org_id: orgId,
    key_hash: createHash("sha256").update(token).digest("hex"),
    scopes,
    revoked_at: null,
    expires_at: null,
  });
}

function seedOrg(id: string, extra: Record<string, unknown> = {}) {
  return db.seed("organisations", {
    id,
    name: "TJN Agency",
    invoice_prefix: "TJN",
    next_invoice_number: 127,
    default_notes: "Thank you",
    default_terms: "7 days",
    books_locked_until: null,
    comp_plan: "pro",
    comp_expires_at: null,
    ...extra,
  });
}

beforeEach(() => {
  db = new FakeSupabase();
  h.db = db;
  seedOrg(ORG);
  seedOrg(OTHER_ORG, { name: "Other", invoice_prefix: "OTH", next_invoice_number: 1 });
  seedKey(WRITE, ORG, ["read", "write"]);
  seedKey(READ, ORG, ["read"]);
  seedKey(OTHER, OTHER_ORG, ["read", "write"]);
  db.seed("webhook_endpoints", {
    org_id: ORG,
    url: "https://hub.example/hook",
    secret: HOOK_SECRET,
    enabled: true,
    events: ["invoice.sent", "client.created"],
    failure_count: 0,
  });
  h.sendEmail.mockReset().mockResolvedValue({ data: { id: "re_1" }, error: null });
  h.rateLimit.mockReset().mockResolvedValue({ success: true });
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function request(path: string, token: string | null, body?: unknown, raw?: string) {
  return new NextRequest(`https://app.invoyr.io/api/v1${path}`, {
    method: body === undefined && raw === undefined ? "GET" : "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

const postInvoice = (body: unknown, token: string | null = WRITE) => createInvoiceRoute(request("/invoices", token, body));
const postClient = (body: unknown, token = WRITE) => createClientRoute(request("/clients", token, body));
const postSend = (id: string, body: unknown = {}, token = WRITE) =>
  sendRoute(request(`/invoices/${id}/send`, token, body), { params: Promise.resolve({ id }) });

const org = () => db.rows("organisations").find((o) => o.id === ORG)!;
const actions = () => db.rows("audit_logs").map((r) => r.action);
const hooks = () =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body) as { event: string; data: Record<string, unknown> });

const JANE = { name: "Jane Smith", email: "jane@example.com", company_name: "Example Ltd" };
const deposit = (extra: Record<string, unknown> = {}) => ({
  client: JANE,
  items: [{ description: "Deposit (50%)", quantity: 1, unit_price: 500, vat_rate: 20 }],
  issue_date: "2026-12-16",
  due_date: "2026-12-23",
  external_ref: "tjn-proposal:abc123:deposit",
  send: true,
  ...extra,
});

describe("who may write", () => {
  it.each([
    ["POST /clients", () => postClient(JANE, READ)],
    ["POST /invoices", () => postInvoice(deposit(), READ)],
    ["POST /invoices/:id/send", () => postSend("00000000-0000-4000-8000-000000000001", {}, READ)],
  ])("answers 403 to a read-only key on %s", async (_name, call) => {
    expect((await call()).status).toBe(403);
    expect(db.rows("invoices")).toHaveLength(0);
    expect(db.rows("clients")).toHaveLength(0);
  });

  it("answers 401 without a key", async () => {
    expect((await postInvoice(deposit(), null)).status).toBe(401);
  });

  it("answers 403 when the plan no longer includes API access", async () => {
    org().comp_plan = "business";
    expect((await postInvoice(deposit())).status).toBe(403);
    expect(db.rows("invoices")).toHaveLength(0);
  });

  it("answers 429 with Retry-After once the key is over its limit", async () => {
    h.rateLimit.mockResolvedValue({ success: false, retryAfter: 12 });
    const res = await postInvoice(deposit());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("12");
  });
});

describe("GET /clients?email=", () => {
  beforeEach(() => {
    db.seed("clients", { org_id: ORG, name: "Jane", email: "Jane@Example.com" });
    db.seed("clients", { org_id: ORG, name: "Not Jane", email: "janeXexample.com@x.com" });
    db.seed("clients", { org_id: ORG, name: "Old", email: "old@example.com", archived: true });
    db.seed("clients", { org_id: OTHER_ORG, name: "Elsewhere", email: "jane@example.com" });
  });
  const names = async (email: string) => {
    const res = await listClients(request(`/clients?email=${encodeURIComponent(email)}`, READ));
    return ((await res.json()).data as { name: string }[]).map((c) => c.name);
  };

  it("matches whatever the case, within the org only", async () => {
    expect(await names("jane@example.com")).toEqual(["Jane"]);
  });
  it("leaves out archived clients", async () => {
    expect(await names("old@example.com")).toEqual([]);
  });
  it("treats wildcard characters literally", async () => {
    expect(await names("%@example.com")).toEqual([]);
    expect(await names("jan_@example.com")).toEqual([]);
    expect(await names("*@example.com")).toEqual([]);
  });
  it("rejects an empty email instead of listing everyone", async () => {
    expect((await listClients(request("/clients?email=", READ))).status).toBe(400);
  });
});

describe("POST /clients", () => {
  it("creates a client, logs it and fires client.created", async () => {
    const res = await postClient(JANE);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.created).toBe(true);
    expect(json.data).toMatchObject({ name: "Jane Smith", email: "jane@example.com", country: "GB" });
    expect(actions()).toEqual(["client.created"]);
    await vi.waitFor(() => expect(hooks().map((x) => x.event)).toEqual(["client.created"]));
  });

  it("returns the existing client for a known email", async () => {
    const existing = db.seed("clients", { org_id: ORG, name: "Jane S", email: "JANE@example.com" });
    const res = await postClient(JANE);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: false, data: { id: existing.id, name: "Jane S" } });
    expect(db.rows("clients")).toHaveLength(1);
    expect(actions()).toEqual([]);
  });

  it.each([[{ name: "Jane" }], [{ email: "jane@example.com" }], [{ name: "Jane", email: "nope" }]])(
    "rejects %j",
    async (body) => {
      expect((await postClient(body)).status).toBe(400);
    }
  );
});

describe("POST /invoices", () => {
  it("creates the client and a numbered invoice, and sends it", async () => {
    const res = await postInvoice(deposit());
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.sent).toBe(true);
    expect(json.data).toMatchObject({
      invoice_number: "TJN-0127",
      status: "sent",
      total: 600,
      currency: "GBP",
      due_date: "2026-12-23",
      external_ref: "tjn-proposal:abc123:deposit",
      client: { name: "Jane Smith", email: "jane@example.com", created: true },
    });

    const invoice = db.rows("invoices")[0]!;
    expect(json.data.pay_url).toMatch(new RegExp(`/pay/${invoice.public_token}$`));
    expect(invoice).toMatchObject({ status: "sent", subtotal: 500, vat_amount: 100, total: 600, notes: "Thank you", terms: "7 days" });
    expect(invoice.sent_at).toBeTruthy();
    expect(db.rows("invoice_items")).toHaveLength(1);

    expect(h.sendEmail).toHaveBeenCalledTimes(1);
    expect(h.sendEmail.mock.calls[0]![0]).toMatchObject({ to: "jane@example.com" });
    expect(h.sendEmail.mock.calls[0]![0].html).toContain(json.data.pay_url);
    expect(db.rows("email_logs")).toMatchObject([{ invoice_id: invoice.id, status: "sent", template_name: "invoice-sent" }]);
  });

  it("records the source and key on the audit rows", async () => {
    await postInvoice(deposit());
    const key = db.rows("api_keys")[0]!;
    for (const action of ["invoice.created", "invoice.issued"]) {
      expect(db.rows("audit_logs").find((r) => r.action === action)?.meta).toMatchObject({ source: "api", api_key_id: key.id });
    }
  });

  it("fires a signed invoice.sent webhook the hub can match without a second call", async () => {
    await postInvoice(deposit());
    await vi.waitFor(() => expect(hooks().some((x) => x.event === "invoice.sent")).toBe(true));
    const invoice = db.rows("invoices")[0]!;
    expect(hooks().find((x) => x.event === "invoice.sent")!.data).toMatchObject({
      invoice_id: invoice.id,
      invoice_number: "TJN-0127",
      external_ref: "tjn-proposal:abc123:deposit",
      status: "sent",
      total: 600,
      amount_paid: 0,
      client_id: invoice.client_id,
    });
    const [, init] = fetchMock.mock.calls.find(([, i]) => i.body.includes("invoice.sent"))!;
    const [t, v1] = init.headers["X-Invoyr-Signature"].split(",").map((p: string) => p.split("=")[1]);
    expect(v1).toBe(createHmac("sha256", HOOK_SECRET).update(`${t}.${init.body}`).digest("hex"));
  });

  it("reuses the client with that email", async () => {
    const existing = db.seed("clients", { org_id: ORG, name: "Jane S", email: "JANE@example.com" });
    const json = await (await postInvoice(deposit())).json();
    expect(json.data.client).toMatchObject({ id: existing.id, created: false });
    expect(db.rows("clients")).toHaveLength(1);
  });

  it("does nothing the second time it sees an external_ref", async () => {
    const first = await (await postInvoice(deposit())).json();
    const res = await postInvoice(deposit());
    expect(res.status).toBe(200);
    const again = await res.json();
    expect(again.data.id).toBe(first.data.id);
    expect(again.sent).toBe(true);
    expect(db.rows("invoices")).toHaveLength(1);
    expect(h.sendEmail).toHaveBeenCalledTimes(1);
    expect(org().next_invoice_number).toBe(128);
  });

  it("survives a retry that overlaps the first call", async () => {
    const winnerClient = db.seed("clients", { org_id: ORG, name: "Jane Smith", email: "someone-else@example.com" });
    db.beforeInsert.invoices = () => {
      db.beforeInsert.invoices = undefined;
      db.seed("invoices", {
        org_id: ORG, client_id: winnerClient.id, invoice_number: "TJN-0126", status: "sent", total: 600,
        currency: "GBP", external_ref: "tjn-proposal:abc123:deposit", sent_at: "2026-12-16T10:00:00Z",
      });
    };
    const res = await postInvoice(deposit());
    expect(res.status).toBe(200);
    expect((await res.json()).data.invoice_number).toBe("TJN-0126");
    expect(h.sendEmail).not.toHaveBeenCalled();
    // The client this call created is not left behind as a duplicate.
    expect(db.rows("clients").map((c) => c.id)).toEqual([winnerClient.id]);
  });

  it("keeps external_ref separate between orgs", async () => {
    await postInvoice(deposit());
    expect((await postInvoice(deposit(), OTHER)).status).toBe(201);
    expect(db.rows("invoices")).toHaveLength(2);
  });

  it("leaves a draft when send is not asked for", async () => {
    const json = await (await postInvoice(deposit({ send: undefined }))).json();
    expect(json).toMatchObject({ sent: false, data: { status: "draft" } });
    expect(h.sendEmail).not.toHaveBeenCalled();
    expect(actions()).not.toContain("invoice.issued");
  });

  it("keeps the invoice when the email fails, and says so", async () => {
    h.sendEmail.mockResolvedValue({ data: null, error: { message: "Mailbox unavailable" } });
    const res = await postInvoice(deposit());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ sent: false, error: "Mailbox unavailable", data: { status: "issued" } });
    expect(db.rows("invoices")).toHaveLength(1);
  });

  it("keeps the invoice when the mail provider throws", async () => {
    h.sendEmail.mockRejectedValue(new Error("socket hang up"));
    const res = await postInvoice(deposit());
    expect(res.status).toBe(201);
    expect((await res.json()).sent).toBe(false);
  });

  it("removes the header if its lines can't be saved", async () => {
    db.failInsert.invoice_items = "boom";
    expect((await postInvoice(deposit())).status).toBe(500);
    expect(db.rows("invoices")).toHaveLength(0);
    expect(h.sendEmail).not.toHaveBeenCalled();
  });

  const line = { description: "x", quantity: 1, unit_price: 1, vat_rate: 0 };
  it.each([
    ["no items", { items: [] }],
    ["neither client nor client_id", { client: undefined }],
    ["both client and client_id", { client_id: "33333333-3333-4333-8333-333333333333" }],
    ["a negative price", { items: [{ ...line, unit_price: -1 }] }],
    ["a fraction of a penny", { items: [{ ...line, unit_price: 0.005 }] }],
    ["an impossible date", { issue_date: "2026-02-31" }],
    ["a due date before the issue date", { due_date: "2026-12-01" }],
    ["an unknown currency", { currency: "ZZZ" }],
    ["a bad cc address", { compose: { cc: ["nope"] } }],
  ])("rejects %s without using up a number", async (_name, extra) => {
    expect((await postInvoice(deposit(extra))).status).toBe(400);
    expect(org().next_invoice_number).toBe(127);
    expect(db.rows("clients")).toHaveLength(0);
  });

  it("rejects a body that isn't JSON", async () => {
    expect((await createInvoiceRoute(request("/invoices", WRITE, undefined, "{nope"))).status).toBe(400);
  });

  it("ignores totals sent by the caller", async () => {
    const json = await (await postInvoice(deposit({ total: 1, subtotal: 1, status: "paid", amount_paid: 600 }))).json();
    expect(json.data.total).toBe(600);
    expect(db.rows("invoices")[0]).toMatchObject({ status: "sent", amount_paid: 0 });
  });

  it("refuses another org's client_id", async () => {
    const theirs = db.seed("clients", { org_id: OTHER_ORG, name: "T", email: "t@example.com" });
    expect((await postInvoice(deposit({ client: undefined, client_id: theirs.id }))).status).toBe(400);
    expect(org().next_invoice_number).toBe(127);
  });

  it("refuses to send to a client with no email before using up a number", async () => {
    const c = db.seed("clients", { org_id: ORG, name: "No Mail", email: null });
    expect((await postInvoice(deposit({ client: undefined, client_id: c.id }))).status).toBe(400);
    expect(org().next_invoice_number).toBe(127);
  });

  it("refuses an issue date in a closed period", async () => {
    org().books_locked_until = "2026-12-16";
    expect((await postInvoice(deposit())).status).toBe(400);
    expect(org().next_invoice_number).toBe(127);
  });
});

describe("POST /invoices/:id/send", () => {
  const draft = async () => (await (await postInvoice(deposit({ send: false }))).json()).data.id as string;

  it("issues a draft, then sends it", async () => {
    const id = await draft();
    const res = await postSend(id, { subject: "Your deposit" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: true, data: { id, status: "sent" } });
    expect(actions()).toContain("invoice.issued");
    expect(h.sendEmail.mock.calls[0]![0].subject).toBe("Your deposit");
  });

  it("accepts an empty body", async () => {
    const id = await draft();
    const res = await sendRoute(request(`/invoices/${id}/send`, WRITE, undefined, ""), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
  });

  it.each(["void", "paid"])("refuses a %s invoice", async (status) => {
    const id = await draft();
    db.rows("invoices")[0]!.status = status;
    expect((await postSend(id)).status).toBe(400);
    expect(h.sendEmail).not.toHaveBeenCalled();
  });

  it.each(["partial", "overdue"])("re-sends a %s invoice without changing its status", async (status) => {
    const id = await draft();
    db.rows("invoices")[0]!.status = status;
    expect((await postSend(id)).status).toBe(200);
    expect(db.rows("invoices")[0]!.status).toBe(status);
  });

  it("reports an email failure", async () => {
    const id = await draft();
    h.sendEmail.mockResolvedValue({ data: null, error: { message: "Mailbox unavailable" } });
    const res = await postSend(id);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ sent: false, error: "Mailbox unavailable" });
  });

  it("can't reach another org's invoice, to send or to read", async () => {
    const id = await draft();
    expect((await postSend(id, {}, OTHER)).status).toBe(404);
    const read = await getInvoice(request(`/invoices/${id}`, OTHER), { params: Promise.resolve({ id }) });
    expect(read.status).toBe(404);
    expect(h.sendEmail).not.toHaveBeenCalled();
  });
});

describe("GET invoices", () => {
  it("include pay_url", async () => {
    const { data } = await (await postInvoice(deposit())).json();
    const list = await (await listInvoices(request("/invoices", READ))).json();
    expect(list.data[0].pay_url).toBe(data.pay_url);
    const one = await getInvoice(request(`/invoices/${data.id}`, READ), { params: Promise.resolve({ id: data.id }) });
    expect((await one.json()).data.pay_url).toBe(data.pay_url);
  });
});
