// @ts-nocheck
// Minimal in-memory PostgREST-style client for the Time Off communication console tests (2026-12-22): just the
// query-builder surface scripts/timeoff-invite-reminders.mjs, scripts/timeoff-comm-summary.mjs,
// supabase/functions/_shared/email-log.js and supabase/functions/resend-webhook/handler.js use, so those run their REAL
// code against plain arrays. Not RLS: it answers like the service role. Zero network.

let n = 0;
const uuid = () => `c0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));

const DEFAULTS = {
  email_log: () => ({ id: uuid(), created_at: new Date().toISOString(), status_at: new Date().toISOString(), status: 'sent', provider: 'resend', tenant_id: 't1' }),
  email_suppressions: () => ({ tenant_id: 't1', first_seen_at: new Date().toISOString(), last_event_at: new Date().toISOString(), cleared_at: null }),
};
const UNIQUE = { email_log: ['provider_message_id'] };

class Query {
  constructor(db, table) { Object.assign(this, { db, table, op: 'select', filters: [], orderBy: null, lim: null, rng: null, single: false, payload: null, returning: false, onConflict: null }); }
  select() { if (this.op !== 'select') this.returning = true; return this; }
  insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  upsert(rows, opts = {}) { this.op = 'upsert'; this.payload = rows; this.onConflict = (opts.onConflict || '').split(',').filter(Boolean); return this; }
  delete() { this.op = 'delete'; return this; }
  eq(c, v) { this.filters.push(r => r[c] === v); return this; }
  neq(c, v) { this.filters.push(r => r[c] !== v); return this; }
  gte(c, v) { this.filters.push(r => r[c] != null && String(r[c]) >= String(v)); return this; }
  in(c, vs) { this.filters.push(r => vs.includes(r[c])); return this; }
  is(c, v) { this.filters.push(r => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c, op, v) { if (op === 'is' && v === null) this.filters.push(r => r[c] != null); return this; }
  ilike(c, v) { const t = String(v).replace(/\\/g, '').toLowerCase(); this.filters.push(r => String(r[c] || '').toLowerCase() === t); return this; }
  order(c, { ascending = true } = {}) { this.orderBy = [c, ascending]; return this; }
  limit(k) { this.lim = k; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  maybeSingle() { this.single = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.exec()).then(res, rej); }
  rows() { return (this.db.tables[this.table] ||= []); }
  match(r) { return this.filters.every(f => f(r)); }
  exec() {
    const fail = this.db.failOn && this.db.failOn(this.table, this.op);
    if (fail) return { data: null, error: { message: fail } };
    const t = this.rows();
    if (this.op === 'select') {
      let out = t.filter(r => this.match(r));
      if (this.orderBy) { const [c, asc] = this.orderBy; out = [...out].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : String(a[c]) > String(b[c]) ? 1 : 0) * (asc ? 1 : -1)); }
      if (this.rng) out = out.slice(this.rng[0], this.rng[1] + 1);
      if (this.lim != null) out = out.slice(0, this.lim);
      return this.single ? { data: clone(out[0] || null), error: null } : { data: clone(out), error: null };
    }
    if (this.op === 'insert' || this.op === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      const written = [];
      for (const p of list) {
        const row = { ...(DEFAULTS[this.table] ? DEFAULTS[this.table]() : {}), ...clone(p) };
        if (this.op === 'upsert' && this.onConflict.length) {
          const hit = t.find(r => this.onConflict.every(c => r[c] === row[c]));
          if (hit) { Object.assign(hit, clone(p)); written.push(hit); continue; }
        }
        for (const c of UNIQUE[this.table] || []) {
          if (row[c] != null && t.some(r => r[c] === row[c])) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        t.push(row); written.push(row);
      }
      return { data: this.returning ? (this.single ? clone(written[0]) : clone(written)) : null, error: null };
    }
    if (this.op === 'update') {
      const hit = t.filter(r => this.match(r));
      for (const r of hit) Object.assign(r, clone(this.payload));
      return { data: this.returning ? clone(hit) : null, error: null };
    }
    if (this.op === 'delete') {
      this.db.tables[this.table] = t.filter(r => !this.match(r));
      return { data: null, error: null };
    }
    return { data: null, error: { message: 'unsupported' } };
  }
}

export function createFakeCommsDb(tables = {}, { users = [], failOn = null } = {}) {
  const db = {
    tables, failOn,
    from: (t) => new Query(db, t),
    auth: {
      admin: {
        listUsers: async ({ page = 1, perPage = 50 } = {}) => ({ data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null }),
      },
    },
  };
  return db;
}
