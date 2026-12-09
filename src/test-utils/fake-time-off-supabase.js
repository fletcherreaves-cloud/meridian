// @ts-nocheck
// ── In-memory Supabase backend for the Time Off "test mode" (stress-test dispatch, 2026-12-06) ──
// Plugged in through this repo's existing convention for driving REAL src/lib/supabase.js
// loaders against a fake client (dispatch-218-fetchall-retry.test.js et al.):
//
//   vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeTimeOffBackend.client }));
//   vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'k');
//
// so loadTimeOffBalances / submitTimeOffRequest / decideTimeOffRequest / saveTimeOffApprovalSteps
// / awardTimeOff / ... run their real code (row mapping, loc normalization, audit-log writes)
// against this store instead of a network. Zero live Supabase I/O, ever.
//
// What it models, and what it deliberately does NOT:
//   - The PostgREST query-builder surface those loaders actually use (select/insert/update/upsert/
//     delete, eq/in/is/order/limit/range, single/maybeSingle, auth.getUser, rpc).
//   - Column defaults the schema declares (id, status 'pending', current_step 1, paid true,
//     created_at), and the NOT NULL / CHECK constraints the Time Off flows can trip.
//   - enforce_time_off_balance() (schema-time-off.sql) AS IT IS WRITTEN TODAY -- one remaining
//     verified hole (a request spanning Dec 31 books entirely to extract(year from start_date));
//     the no-rebook-on-edit hole is now closed by guardTimeOffRequestUpdateModel below, which
//     rejects the edit outright before this function would ever see it. The model is pinned to
//     the SQL by drift guards in time-off-e2e-harness.test.js: if someone edits either function,
//     those guards fail and say to update this model too, instead of the two silently disagreeing.
//   - guard_time_off_request_update() (supabase/schema-fix-time-off-request-self-approval-
//     2026-12-06.sql, applied live 2026-12-06, owner-approved same session) -- closes the self-
//     approval/balance-minting hole this dispatch found. See guardTimeOffRequestUpdateModel below.
//   - time_off_overlap_count() exactly as the SQL function computes it.
//   - NOT RLS. This backend answers as an unrestricted (service-role-like) caller. RLS behavior was
//     verified separately against the REAL policies in an embedded Postgres
//     (scripts/time-off-sql-probe.mjs) -- a JS re-implementation of RLS here would just be a
//     second copy that can drift.

const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
const rollback = undo => { for (let i = undo.length - 1; i >= 0; i--) undo[i][0].used_days = undo[i][1]; };
const ltrim0 = s => String(s ?? '').replace(/^0+/, '');

let _uuidN = 0;
const genUuid = () => `f0000000-0000-4000-8000-${String(++_uuidN).padStart(12, '0')}`;

// ── enforce_time_off_balance(), modeled line-for-line (see drift guard) ──
// `undo` (optional) collects [row, previousUsedDays] so a failed multi-row statement can roll back.
export function enforceTimeOffBalanceModel(tables, op, NEW, OLD, undo = null) {
  if (NEW.bucket === 'unpaid' || NEW.paid === false || NEW.awarded_by != null) return;
  const yr = Number(String(NEW.start_date).slice(0, 4));
  const find = (pid, bucket, y) => (tables.time_off_balances || []).find(b => b.person_id === pid && b.bucket === bucket && Number(b.year) === y);
  const book = (bal, delta) => { if (undo) undo.push([bal, bal.used_days]); bal.used_days = Number(bal.used_days) + delta; };
  if (NEW.status === 'approved' && (op === 'INSERT' || OLD.status !== 'approved')) {
    const bal = find(NEW.person_id, NEW.bucket, yr);
    if (!bal) throw new Error(`No ${NEW.bucket} balance on file for ${NEW.person_id} in ${yr}`);
    const avail = Number(bal.granted_days) + Number(bal.carried_in_days) + Number(bal.adjusted_days) - Number(bal.used_days);
    if (avail < Number(NEW.days_requested)) throw new Error(`Insufficient ${NEW.bucket} balance: ${avail} available, ${NEW.days_requested} requested`);
    book(bal, Number(NEW.days_requested));
  } else if (op === 'UPDATE' && OLD.status === 'approved' && NEW.status !== 'approved') {
    const bal = find(OLD.person_id, OLD.bucket, Number(String(OLD.start_date).slice(0, 4)));
    if (bal) book(bal, -Number(OLD.days_requested));
  }
}

// is_time_off_admin(uid), modeled against the live function (admin/owner role, OR a time_off_admins row).
function isTimeOffAdminModel(tables, uid) {
  if (uid == null) return false;
  const profile = (tables.profiles || []).find(p => p.id === uid);
  if (profile && (profile.role === 'admin' || profile.role === 'owner')) return true;
  return (tables.time_off_admins || []).some(ta => ta.person_id === uid);
}

// guard_time_off_request_update(), modeled line-for-line against the live BEFORE UPDATE trigger
// (applied 2026-12-06, supabase/schema-fix-time-off-request-self-approval-2026-12-06.sql) --
// closes the self-approval/balance-minting hole this dispatch found. Called before
// enforceTimeOffBalanceModel so a rejected update never reaches it, matching Postgres rolling
// back the whole statement (including any earlier BEFORE-trigger effects) when a later trigger
// raises -- order between the two real triggers doesn't matter, only atomicity does.
export function guardTimeOffRequestUpdateModel(tables, uid, NEW, OLD) {
  if (OLD.status === 'approved' && NEW.status === 'approved' && (
    NEW.days_requested !== OLD.days_requested || NEW.start_date !== OLD.start_date ||
    NEW.end_date !== OLD.end_date || NEW.bucket !== OLD.bucket ||
    NEW.person_id !== OLD.person_id || NEW.paid !== OLD.paid ||
    NEW.awarded_by !== OLD.awarded_by
  )) {
    throw new Error('An approved time off request cannot be edited; cancel it and submit a new one');
  }
  if (NEW.awarded_by !== OLD.awarded_by && !isTimeOffAdminModel(tables, uid)) {
    throw new Error('Only a Time Off Admin can award time off');
  }
  if (NEW.person_id === uid && NEW.status !== OLD.status && NEW.status !== 'cancelled' && !isTimeOffAdminModel(tables, uid)) {
    throw new Error('You cannot approve or deny your own time off request');
  }
}

const DEFAULTS = {
  time_off_requests: (now) => ({ id: genUuid(), status: 'pending', current_step: 1, paid: true, awarded_by: null, note: null, created_at: now(), decided_at: null }),
  time_off_approval_steps: () => ({ id: genUuid(), decision: 'pending', decided_at: null, escalated_at: null, comment: null }),
  time_off_audit_log: (now) => ({ id: genUuid(), created_at: now() }),
  time_off_approval_routing: () => ({ id: genUuid() }),
  time_off_blackout_dates: () => ({ id: genUuid() }),
  time_off_balances: () => ({ granted_days: 0, carried_in_days: 0, used_days: 0, adjusted_days: 0 }),
};

function checkConstraints(table, row) {
  if (table === 'time_off_requests') {
    if (row.loc == null) throw new Error('null value in column "loc" of relation "time_off_requests" violates not-null constraint');
    if (!(Number(row.days_requested) > 0)) throw new Error('new row violates check constraint "time_off_requests_days_requested_check"');
    if (row.end_date < row.start_date) throw new Error('new row violates check constraint "time_off_requests_check"');
    if (row.bucket === 'unpaid' && row.paid !== false) throw new Error('new row violates check constraint (unpaid must be paid=false)');
    if (!['pending', 'approved', 'denied', 'cancelled'].includes(row.status)) throw new Error('new row violates check constraint "time_off_requests_status_check"');
  }
  if (table === 'time_off_balances' && row.loc == null) throw new Error('null value in column "loc" of relation "time_off_balances" violates not-null constraint');
}

export function createFakeTimeOffBackend(initialTables = {}, { now = () => new Date().toISOString(), uid = null } = {}) {
  const state = { tables: {}, uid, now, calls: [] };
  // Auth-state listeners (dispatch 2026-12-09, auth.getUser() caching) -- src/lib/supabase.js's
  // getCachedUser() now caches the resolved user for the rest of the session and only
  // re-resolves when `onAuthStateChange` reports a real identity change. This harness's own
  // setUid() is how every test here simulates "a different real person is now acting" (approver,
  // admin, a different requester, ...) WITHOUT going through a real sign-out/sign-in -- so it has
  // to fire the same kind of event a real client would, or the cache would keep serving whichever
  // uid resolved first for the rest of the test file. Mirrors a real client closely enough for
  // this purpose: SIGNED_OUT when cleared to null, SIGNED_IN with the new id otherwise.
  const authListeners = [];
  for (const [k, v] of Object.entries(initialTables)) state.tables[k] = clone(v);
  const tbl = name => (state.tables[name] = state.tables[name] || []);

  function builder(table) {
    const q = { table, op: 'select', filters: [], cols: '*', order: null, limit: null, range: null, single: null, payload: null, onConflict: null, returning: false };
    const api = {
      select(cols = '*') { if (q.op === 'select') q.cols = cols; else q.returning = true; return api; },
      insert(p) { q.op = 'insert'; q.payload = p; return api; },
      update(p) { q.op = 'update'; q.payload = p; return api; },
      upsert(p, o = {}) { q.op = 'upsert'; q.payload = p; q.onConflict = o.onConflict || 'id'; return api; },
      delete() { q.op = 'delete'; return api; },
      eq(c, v) { q.filters.push(r => String(r[c]) === String(v)); return api; },
      neq(c, v) { q.filters.push(r => String(r[c]) !== String(v)); return api; },
      in(c, vs) { const s = new Set(vs.map(String)); q.filters.push(r => s.has(String(r[c]))); return api; },
      is(c, v) { q.filters.push(r => (v === null ? r[c] == null : r[c] === v)); return api; },
      gte(c, v) { q.filters.push(r => r[c] >= v); return api; },
      lte(c, v) { q.filters.push(r => r[c] <= v); return api; },
      order(c, o = {}) { q.order = { c, asc: o.ascending !== false }; return api; },
      limit(n) { q.limit = n; return api; },
      range(a, b) { q.range = [a, b]; return api; },
      single() { q.single = 'single'; return api; },
      maybeSingle() { q.single = 'maybe'; return api; },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
    };
    function project(rows) {
      if (q.cols === '*' || /\(/.test(q.cols)) return rows.map(clone);
      const cs = q.cols.split(',').map(s => s.trim()).filter(Boolean);
      return rows.map(r => Object.fromEntries(cs.map(c => [c, clone(r[c])])));
    }
    function finish(rows) {
      let out = rows;
      if (q.order) out = out.slice().sort((a, b) => (a[q.order.c] < b[q.order.c] ? -1 : a[q.order.c] > b[q.order.c] ? 1 : 0) * (q.order.asc ? 1 : -1));
      if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
      if (q.limit != null) out = out.slice(0, q.limit);
      out = project(out);
      if (q.single) {
        if (out.length === 0) return q.single === 'single' ? { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } } : { data: null, error: null };
        if (out.length > 1) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned' } };
        return { data: out[0], error: null };
      }
      return { data: out, error: null };
    }
    function run() {
      state.calls.push({ table, op: q.op });
      const rows = tbl(table);
      const match = r => q.filters.every(f => f(r));
      try {
        if (q.op === 'select') return finish(rows.filter(match));
        if (q.op === 'insert') {
          const list = (Array.isArray(q.payload) ? q.payload : [q.payload]).map(p => ({ ...(DEFAULTS[table] ? DEFAULTS[table](state.now) : {}), ...clone(p) }));
          // All-or-nothing, like a single INSERT statement: on any failure, undo every balance the
          // trigger model booked and drop every row this statement pushed.
          const undo = [], before = rows.length;
          try {
            for (const NEW of list) {
              checkConstraints(table, NEW);
              if (table === 'time_off_requests') enforceTimeOffBalanceModel(state.tables, 'INSERT', NEW, null, undo);
              rows.push(NEW);
            }
          } catch (e) { rollback(undo); rows.length = before; throw e; }
          return (q.returning || q.single) ? finish(list) : { data: null, error: null };
        }
        if (q.op === 'update' || q.op === 'delete') {
          const hit = rows.filter(match);
          if (q.op === 'delete') { state.tables[table] = rows.filter(r => !hit.includes(r)); return q.returning ? finish(hit) : { data: null, error: null }; }
          const undo = [], replaced = [];
          const live = tbl(table);
          try {
            const updated = []; // PostgREST returns the rows the UPDATE touched -- NOT a re-filter
            for (const OLD of hit) { // (a compare-and-swap on the column being changed would match nothing)
              const NEW = { ...OLD, ...clone(q.payload) };
              checkConstraints(table, NEW);
              if (table === 'time_off_requests') guardTimeOffRequestUpdateModel(state.tables, state.uid, NEW, OLD);
              if (table === 'time_off_requests') enforceTimeOffBalanceModel(state.tables, 'UPDATE', NEW, OLD, undo);
              const i = live.indexOf(OLD);
              live[i] = NEW; replaced.push([i, OLD]);
              updated.push(NEW);
            }
            return q.returning ? finish(updated) : { data: null, error: null };
          } catch (e) { rollback(undo); for (const [i, OLD] of replaced) live[i] = OLD; throw e; }
        }
        if (q.op === 'upsert') {
          const keys = q.onConflict.split(',').map(s => s.trim());
          for (const p of (Array.isArray(q.payload) ? q.payload : [q.payload])) {
            const live = tbl(table);
            const existing = live.find(r => keys.every(k => p[k] != null && String(r[k]) === String(p[k])));
            if (existing) { const NEW = { ...existing, ...clone(p) }; checkConstraints(table, NEW); live[live.indexOf(existing)] = NEW; }
            else { const NEW = { ...(DEFAULTS[table] ? DEFAULTS[table](state.now) : {}), ...clone(p) }; checkConstraints(table, NEW); live.push(NEW); }
          }
          return { data: null, error: null };
        }
        return { data: null, error: { message: `fake: unsupported op ${q.op}` } };
      } catch (e) {
        return { data: null, error: { message: e.message } };
      }
    }
    return api;
  }

  const client = {
    from: builder,
    auth: {
      getUser: async () => ({ data: { user: state.uid ? { id: state.uid } : null }, error: null }),
      onAuthStateChange: (cb) => {
        authListeners.push(cb);
        return { data: { subscription: { unsubscribe() { const i = authListeners.indexOf(cb); if (i >= 0) authListeners.splice(i, 1); } } } };
      },
    },
    async rpc(fn, args) {
      if (fn === 'time_off_overlap_count') {
        const exclude = args.p_exclude_person_id ?? state.uid ?? '00000000-0000-0000-0000-000000000000';
        const n = tbl('time_off_requests').filter(r => ltrim0(r.loc) === ltrim0(args.p_loc) && r.person_id !== exclude
          && (r.status === 'pending' || r.status === 'approved') && r.start_date <= args.p_end_date && r.end_date >= args.p_start_date).length;
        return { data: n, error: null };
      }
      return { data: null, error: { message: `fake: unknown rpc ${fn}` } };
    },
  };

  return {
    client, state,
    setUid(id) {
      const changed = id !== state.uid;
      state.uid = id;
      if (changed) {
        const event = id ? 'SIGNED_IN' : 'SIGNED_OUT';
        const session = id ? { user: { id } } : null;
        for (const cb of authListeners.slice()) cb(event, session);
      }
    },
    setNow(fn) { state.now = typeof fn === 'function' ? fn : () => fn; },
    table: name => tbl(name),
    reset(tables) { state.tables = {}; for (const [k, v] of Object.entries(tables)) state.tables[k] = clone(v); state.calls = []; },
  };
}
