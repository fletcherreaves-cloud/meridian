// @ts-nocheck
// Read-only guard for PROVISIONAL identity paint.  A twin of the "View as" preview guard (lib/preview-guard.js on the unmerged
// claude/view-as-whole-app branch, PR v6.214) -- same mechanism: one module-level switch and ONE choke point, the shared Supabase
// client is wrapped (lib/supabase.js) so every insert/update/upsert/delete, storage write and mutating RPC is refused while the
// switch is on.  It is a separate module (own flag) so the two features can never switch each other off; when the preview guard
// reaches main the two wrappers can be folded into one.  Reads, auth and realtime pass straight through.
// While provisional, the UI is showing the role the device REMEMBERS, not the one the server has confirmed: nothing may be written
// until AuthGate's own profile + overrides read agrees with it (lib/provisional-identity.js).

export const PROVISIONAL_BLOCKED_MESSAGE = 'Confirming your sign-in: nothing was saved';
let provisional = false;
export function setProvisionalMode(on) { provisional = !!on; }
export function isProvisionalMode() { return provisional; }
export function blockedByProvisional() { return provisional; }

const blocked = () => ({ data: null, error: { message: PROVISIONAL_BLOCKED_MESSAGE, code: 'PROVISIONAL_READONLY' }, count: null, status: 403, statusText: PROVISIONAL_BLOCKED_MESSAGE });
function blockedBuilder() {
  const p = Promise.resolve(blocked());
  const proxy = new Proxy(function () {}, { get(_t, k) { return k === 'then' || k === 'catch' || k === 'finally' ? p[k].bind(p) : () => proxy; } });
  return proxy;
}
export const PROVISIONAL_READ_ONLY_RPCS = new Set(['qsr_menu_item_activity_summary', 'time_off_overlap_count', 'has_timeoff_pin', 'verify_timeoff_pin',
  'reveal_employee_identity', 'reveal_employee_identities_bulk', 'report_client_error']);
// Wrap `target` so every method named in `names` is refused while provisional (`mk` builds the refusal for that surface).
const guardMethods = (target, names, mk) => new Proxy(target, { get(t, k) {
  const v = t[k];
  if (typeof v !== 'function') return v;
  return names.has(k) ? (...a) => (provisional ? mk() : v.apply(t, a)) : v.bind(t);
} });
const WRITES = new Set(['insert', 'update', 'upsert', 'delete']);
const STORAGE_WRITES = new Set(['upload', 'update', 'remove', 'move', 'copy']);
export function wrapProvisionalClient(client) {
  if (!client || typeof client !== 'object') return client;
  return new Proxy(client, { get(t, k) {
    const v = t[k];
    if (k === 'from' && typeof v === 'function') return table => guardMethods(v.call(t, table), WRITES, blockedBuilder);
    if (k === 'rpc' && typeof v === 'function') return (n, ...r) => (provisional && !PROVISIONAL_READ_ONLY_RPCS.has(n) ? blockedBuilder() : v.call(t, n, ...r));
    if (k === 'storage' && v) return new Proxy(v, { get(st, sk) { const sv = st[sk]; return sk === 'from' && typeof sv === 'function' ? b => guardMethods(sv.call(st, b), STORAGE_WRITES, () => Promise.resolve(blocked())) : typeof sv === 'function' ? sv.bind(st) : sv; } });
    return typeof v === 'function' ? v.bind(t) : v;
  } });
}
