/**
 * An in-memory stand-in for the Supabase client, for tests that exercise a
 * whole route. It implements the slice of the query builder the routes use,
 * including the database behaviour they depend on: column defaults, the
 * `(org_id, external_ref)` unique index and the number counter.
 */

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number | null };

const CHILDREN: Record<string, { table: string; match: (parent: Row, child: Row) => boolean; many: boolean }> = {
  clients: { table: "clients", match: (p, c) => c.id === p.client_id, many: false },
  organisations: { table: "organisations", match: (p, c) => c.id === p.org_id, many: false },
  invoice_items: { table: "invoice_items", match: (p, c) => c.invoice_id === p.id, many: true },
};

function likeToRegExp(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "\\") out += (pattern[++i] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (ch === "%" || ch === "*") out += ".*"; // PostgREST treats * as %
    else if (ch === "_") out += ".";
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  /** Make the next insert into a table fail, e.g. `failInsert.invoice_items = "boom"`. */
  failInsert: Record<string, string | undefined> = {};
  /** Runs just before an insert lands, to simulate a concurrent request. */
  beforeInsert: Record<string, (() => void) | undefined> = {};
  private seq = 0;

  rows(table: string): Row[] {
    return (this.tables[table] ??= []);
  }

  seed(table: string, row: Row): Row {
    const full = this.withDefaults(table, row);
    this.rows(table).push(full);
    return full;
  }

  private withDefaults(table: string, row: Row): Row {
    const n = ++this.seq;
    const base: Row = {
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      created_at: new Date(1_700_000_000_000 + n * 1000).toISOString(),
    };
    if (table === "clients") Object.assign(base, { archived: false, cc_emails: null });
    if (table === "invoices") {
      Object.assign(base, {
        amount_paid: 0, sent_at: null, external_ref: null, late_fee_amount: 0, credit_applied: 0,
        public_token: `tok_${n}`,
      });
    }
    return { ...base, ...row };
  }

  async rpc(name: string, args: { p_org_id: string; p_kind: string }): Promise<Result> {
    if (name !== "claim_document_number") return { data: null, error: { message: `unknown rpc ${name}` } };
    const org = this.rows("organisations").find((o) => o.id === args.p_org_id);
    if (!org) return { data: null, error: { message: "Organisation not found" } };
    const key = `next_${args.p_kind}_number`;
    const claimed = org[key] as number;
    org[key] = claimed + 1;
    return { data: claimed, error: null };
  }

  from(table: string) {
    return new Query(this, table);
  }

  /** @internal */
  insertRows(table: string, rows: Row[]): Result {
    this.beforeInsert[table]?.();
    const failure = this.failInsert[table];
    if (failure) return { data: null, error: { message: failure } };
    const full = rows.map((r) => this.withDefaults(table, r));
    for (const row of full) {
      const clash =
        table === "invoices" &&
        row.external_ref != null &&
        this.rows(table).some((r) => r.org_id === row.org_id && r.external_ref === row.external_ref);
      if (clash) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
    }
    this.rows(table).push(...full);
    return { data: full, error: null };
  }
}

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private columns = "*";
  private values: Row | Row[] = {};
  private filters: ((r: Row) => boolean)[] = [];
  private mode: "many" | "single" | "maybe" = "many";
  private sort: { column: string; ascending: boolean } | null = null;
  private window: [number, number] | null = null;
  private returning = false;

  constructor(private db: FakeSupabase, private table: string) {}

  select(columns = "*", _options?: unknown) {
    this.columns = columns;
    this.returning = true;
    return this;
  }
  insert(values: Row | Row[]) { this.op = "insert"; this.values = values; return this; }
  update(values: Row) { this.op = "update"; this.values = values; return this; }
  delete() { this.op = "delete"; return this; }
  private where(f: (r: Row) => boolean) { this.filters.push(f); return this; }
  eq(c: string, v: unknown) { return this.where((r) => r[c] === v); }
  in(c: string, v: unknown[]) { return this.where((r) => v.includes(r[c])); }
  is(c: string, v: unknown) { return this.where((r) => (r[c] ?? null) === v); }
  lt(c: string, v: string) { return this.where((r) => r[c] != null && String(r[c]) < v); }
  not(c: string, _op: string, v: unknown) { return this.where((r) => (r[c] ?? null) !== v); }
  ilike(c: string, p: string) {
    const re = likeToRegExp(p);
    return this.where((r) => typeof r[c] === "string" && re.test(r[c] as string));
  }
  order(column: string, o?: { ascending?: boolean }) { this.sort = { column, ascending: o?.ascending ?? true }; return this; }
  limit(n: number) { this.window = [0, n - 1]; return this; }
  range(a: number, b: number) { this.window = [a, b]; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  private embed(row: Row): Row {
    const out: Row = { ...row };
    for (const [name, rel] of Object.entries(CHILDREN)) {
      if (!this.columns.includes(`${name}(`)) continue;
      const found = this.db.rows(rel.table).filter((c) => rel.match(row, c));
      out[name] = rel.many ? found : (found[0] ?? null);
    }
    return out;
  }

  private run(): Result {
    const matches = (r: Row) => this.filters.every((f) => f(r));
    let hit: Row[];
    if (this.op === "insert") {
      const res = this.db.insertRows(this.table, Array.isArray(this.values) ? this.values : [this.values]);
      if (res.error) return res;
      hit = res.data as Row[];
    } else {
      hit = this.db.rows(this.table).filter(matches);
      if (this.op === "update") hit.forEach((r) => Object.assign(r, this.values));
      if (this.op === "delete") this.db.tables[this.table] = this.db.rows(this.table).filter((r) => !hit.includes(r));
    }
    if (this.op !== "select" && !this.returning) return { data: null, error: null };

    let data = hit.map((r) => this.embed(r));
    const count = data.length;
    if (this.sort) {
      const { column, ascending } = this.sort;
      data.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1));
    }
    if (this.window) data = data.slice(this.window[0], this.window[1] + 1);
    if (this.mode === "many") return { data, error: null, count };
    if (data.length === 1) return { data: data[0], error: null };
    if (data.length === 0 && this.mode === "maybe") return { data: null, error: null };
    return { data: null, error: { message: `expected one row, got ${data.length}`, code: "PGRST116" } };
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    // Runs when awaited, like the real builder.
    return Promise.resolve().then(() => this.run()).then(ok, bad);
  }
}
