// @ts-nocheck
// Read-only guard for the "View as" preview. While a preview is active, NOTHING the previewer does
// may write: edits, approvals, uploads and background saves all run under the previewer's REAL login,
// so without this they would really happen. One module-level switch (App.js flips it from the resolved
// preview state) and ONE choke point: the shared Supabase client is wrapped (lib/supabase.js) so every
// insert/update/upsert/delete, storage write and mutating RPC is refused with the same message, plus a
// few explicit checks at the places that bypass the client (edge-function fetches, the file-upload entry).
// Fail direction: while the flag is on, anything not known to be a read is refused.

export const PREVIEW_BLOCKED_MESSAGE = 'Preview mode: nothing was saved';

let previewing = false;
// Provisional-identity paint (lib/provisional-identity.js): a second, independent switch on the SAME choke point.  While it is on the UI shows
// the role the device REMEMBERS, so nothing may be written until the server-confirmed identity agrees.  Own flag so it can never switch
// the View-as preview off (or be switched off by it).
let provisional = false;
export function setProvisionalMode(on) { provisional = !!on; }
export function isProvisionalMode() { return provisional; }
let notifier = null;
let lastNotify = 0;

export function setPreviewMode(on) { previewing = !!on; }
export function isPreviewMode() { return previewing; }
// App registers one callback (a toast); it is throttled so a burst of blocked background writes is one message.
export function setPreviewNotifier(fn) { notifier = typeof fn === 'function' ? fn : null; }

export function notifyPreviewBlocked(what) {
  const now = Date.now();
  if (notifier && now - lastNotify > 3000) { lastNotify = now; try { notifier(PREVIEW_BLOCKED_MESSAGE, what); } catch (e) { /* never throw from a guard */ } }
}

// Explicit check for code paths that write without going through the wrapped client. Returns true when
// the write must NOT proceed (and has already told the user).
export function blockedByPreview(what) {
  if (!previewing && !provisional) return false;
  notifyPreviewBlocked(what);
  return true;
}

const blockedResult = () => ({ data: null, error: { message: PREVIEW_BLOCKED_MESSAGE, code: 'PREVIEW_READONLY' }, count: null, status: 403, statusText: PREVIEW_BLOCKED_MESSAGE });

// A chainable, awaitable stand-in for a PostgREST builder: every method returns itself, awaiting yields
// the blocked result. `.select().maybeSingle()` etc. after an upsert therefore keep working.
function blockedBuilder() {
  const result = blockedResult();
  const p = Promise.resolve(result);
  const handler = {
    get(_t, prop) {
      if (prop === 'then') return p.then.bind(p);
      if (prop === 'catch') return p.catch.bind(p);
      if (prop === 'finally') return p.finally.bind(p);
      return () => proxy;
    },
  };
  const proxy = new Proxy(function () {}, handler);
  return proxy;
}

const WRITE_METHODS = new Set(['insert', 'update', 'upsert', 'delete']);
// Usage telemetry is the one write a previewer's session is allowed to make: it records only the
// previewer's own usage row, tagged view_as_role, so reports can EXCLUDE preview sessions instead
// of never seeing them (usage-logging Phase 0, 2026-12-17). Nothing a preview user could edit is here.
export const PREVIEW_TELEMETRY_TABLES = new Set(['app_panel_sessions', 'app_access_log']);
// RPCs that only READ (or only validate). Anything else is treated as a write while previewing.
export const READ_ONLY_RPCS = new Set([
  'qsr_menu_item_activity_summary', 'time_off_overlap_count', 'has_timeoff_pin', 'verify_timeoff_pin',
  'reveal_employee_identity', 'reveal_employee_identities_bulk', 'report_client_error',
]);
const WRITE_STORAGE_METHODS = new Set(['upload', 'update', 'remove', 'move', 'copy']);

function wrapBuilder(builder, table) {
  return new Proxy(builder, {
    get(t, prop) {
      const v = t[prop];
      if (typeof prop === 'string' && WRITE_METHODS.has(prop) && typeof v === 'function') {
        return (...args) => {
          // Provisional (unconfirmed remembered-role) paint blocks EVERY write, usage telemetry included: nothing may be recorded under an identity the
          // server has not confirmed yet.  Telemetry is blocked silently (the viewer did nothing a toast could explain); a real write still toasts.
          if (provisional && PREVIEW_TELEMETRY_TABLES.has(table)) return blockedBuilder();
          if ((previewing && !PREVIEW_TELEMETRY_TABLES.has(table)) || provisional) { notifyPreviewBlocked(`${table}.${prop}`); return blockedBuilder(); }
          return v.apply(t, args);
        };
      }
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

function wrapStorage(storage) {
  return new Proxy(storage, {
    get(t, prop) {
      const v = t[prop];
      if (prop === 'from' && typeof v === 'function') {
        return (bucket) => {
          const bucketApi = v.call(t, bucket);
          return new Proxy(bucketApi, {
            get(bt, bp) {
              const bv = bt[bp];
              if (typeof bp === 'string' && WRITE_STORAGE_METHODS.has(bp) && typeof bv === 'function') {
                return (...args) => {
                  if (previewing || provisional) { notifyPreviewBlocked(`storage.${bp}`); return Promise.resolve({ data: null, error: { message: PREVIEW_BLOCKED_MESSAGE, code: 'PREVIEW_READONLY' } }); }
                  return bv.apply(bt, args);
                };
              }
              return typeof bv === 'function' ? bv.bind(bt) : bv;
            },
          });
        };
      }
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

// Wrap the one shared client. Reads, auth and realtime pass straight through.
export function wrapSupabaseClient(client) {
  if (!client || typeof client !== 'object') return client;
  return new Proxy(client, {
    get(t, prop) {
      const v = t[prop];
      if (prop === 'from' && typeof v === 'function') {
        return (table) => wrapBuilder(v.call(t, table), table);
      }
      if (prop === 'rpc' && typeof v === 'function') {
        return (name, ...rest) => {
          if ((previewing || provisional) && !READ_ONLY_RPCS.has(name)) { notifyPreviewBlocked(`rpc ${name}`); return blockedBuilder(); }
          return v.call(t, name, ...rest);
        };
      }
      if (prop === 'storage' && v) return wrapStorage(v);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}
