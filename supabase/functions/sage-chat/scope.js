// @ts-nocheck
// Caller scope for SAGE -- derived ONLY from the verified auth user's own profiles row, never from
// anything in the request body. Plain, Deno/Node-agnostic JS so supabase/functions/sage-chat/
// index.ts (Deno, at runtime) and its Vitest tests import the SAME code (same pattern as
// paginate.js / memory-kb.js). See memory/finding-sage-tool-scope-audit-2026-12-15.md.
//
// Failure direction, everywhere in this file: CLOSED. A caller whose scope cannot be established
// gets no scope (deriveScope returns ok:false and index.ts answers 403), never "admin / all stores".
// The pre-2026-12-15 inline code did the opposite -- its default scope object was
// {restricted:false, allowed:null, role:'admin'} and was only overwritten when the profile lookup
// returned a row, so a missing / unreadable / disabled profile ran as FULL ADMIN.

// profiles.role CHECK constraint (supabase/schema.sql). A drift test
// (src/__tests__/dispatch-sage-server-prompt-2026-12-15.test.js) parses schema.sql and fails if
// this list stops matching it.
export const KNOWN_ROLES = [
  'admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager',
  'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support',
];

// Store loc normalisation: "0003708" / "3708" / " 3708 " -> "3708". STRICT -- the previous
// parseInt() version turned "3708abc" into "3708", so a model-supplied "3708; x" passed an
// accessible-locs check that "3708" would also pass while the raw string was what got written.
// Non-numeric input is returned trimmed and unchanged, so it can never equal a real store.
export function normLoc(l) {
  const s = String(l == null ? '' : l).trim();
  return /^\d{1,9}$/.test(s) ? String(parseInt(s, 10)) : s;
}

// A real store loc: 1-7 digits. The '__none__' no-access sentinel (and any other junk) is not one.
export function isRealLoc(l) {
  return /^\d{1,7}$/.test(String(l == null ? '' : l).trim());
}

// Restrict a per-store list to the caller's accessible stores while keeping the district RANK +
// count for context. `allowed`=null -> unrestricted (return all). Same behaviour as the inline
// version it replaces.
export function applyScope(stores, allowed) {
  if (!allowed) return { stores, restricted: false, hidden: 0 };
  const ranked = stores.map((s, i) => ({ ...s, rank: i + 1, of_stores: stores.length }));
  const mine = ranked.filter(s => allowed.has(normLoc(s.loc)));
  return { stores: mine, restricted: true, hidden: stores.length - mine.length };
}

// Is this (model- or client-supplied) loc inside the caller's scope? allowed=null -> unrestricted.
// Rejects non-numeric input for EVERYONE: the '__none__' sentinel, "3708x", "" never match, even
// though the sentinel is literally a member of a no-access user's raw accessible_locs array.
export function locInScope(loc, allowed) {
  if (!isRealLoc(loc)) return false;
  return !allowed || allowed.has(normLoc(loc));
}

// Profile-name text goes into the system prompt ("You are assisting <name>"), so it is reduced to
// plain name characters -- a profile name can never carry a prompt-injection payload.
export function sanitizeName(name) {
  return String(name || '').replace(/[^A-Za-z0-9 .'’-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// profile = the verified user's profiles row (role, accessible_locs, name, tenant_id,
// disabled_at, merged_into) or null/undefined when none could be read.
export function deriveScope(profile, userId = null) {
  if (!profile || typeof profile !== 'object') return { ok: false, reason: 'no_profile' };
  if (profile.disabled_at || profile.merged_into) return { ok: false, reason: 'disabled' };

  const tenantId = profile.tenant_id || null;
  const name = sanitizeName(profile.name);
  const roleKnown = KNOWN_ROLES.includes(profile.role);
  // An unrecognised/missing role keeps its (voice-only) label as 'unknown' and can never be the
  // top tier; below, it also can never be UNRESTRICTED.
  const role = roleKnown ? profile.role : 'unknown';

  const al = profile.accessible_locs;
  // NULL / EMPTY accessible_locs: "no stores" for EVERY role except admin/owner (owner decision 2026-12-16, RLS hardening D --
  // public.my_locs() in the RLS layer now returns no stores for a non-admin/owner caller in this case, and SAGE has to agree
  // with the database or it would answer with data the caller's own login cannot read). Only admin/owner stay unrestricted
  // (their level-1 role bypasses accessible_locs everywhere in the app). A missing/unknown/NULL role can never be unrestricted.
  if (al == null || (Array.isArray(al) && al.length === 0)) {
    if (role === 'admin' || role === 'owner') return { ok: true, restricted: false, allowed: null, role, roleKnown, name, tenantId, userId };
    return { ok: true, restricted: true, allowed: new Set(), role, roleKnown, name, tenantId, userId };
  }
  if (!Array.isArray(al)) return { ok: true, restricted: true, allowed: new Set(), role, roleKnown, name, tenantId, userId };

  // A non-empty array is ALWAYS restricted. Entries that are not real store locs (the '__none__'
  // no-access sentinel an uninvited new sign-up carries, or any junk) are dropped, so a profile
  // whose only entry is the sentinel resolves to an EMPTY allowed set = zero stores, not "all".
  const allowed = new Set(al.filter(isRealLoc).map(normLoc));
  return { ok: true, restricted: true, allowed, role, roleKnown, name, tenantId, userId };
}

// "View as" preview (card req-1797516000001): narrow a VERIFIED scope to the stores the caller is previewing. The result is
// ALWAYS the intersection of the previewed stores and the caller's real stores -- never wider, whatever the client sends.
// previewLocs null -> no preview, scope unchanged. An unrestricted caller (allowed null) becomes restricted to exactly the
// previewed stores; a restricted caller keeps only the previewed stores they really have. `previewing` marks the request
// read-only (tool-policy.js). Role and tenant stay the caller's own (a preview never grants anything).
export function narrowScopeToPreview(scope, previewLocs) {
  if (!scope || !scope.ok || previewLocs == null) return scope;
  const want = new Set((previewLocs || []).filter(isRealLoc).map(normLoc));
  const allowed = scope.allowed == null ? want : new Set([...want].filter(l => scope.allowed.has(l)));
  return { ...scope, restricted: true, allowed, previewing: true };
}

// 4am-business-day "today" for the district, which is entirely one timezone (query_staffing_presence
// documents America/Chicago for every store). Pinned hourCycle:'h23' per CLAUDE.md's Intl rule.
// The old server helper (businessDateUtc) shifted by 4h in UTC, which flips the business day at
// 23:00 Central, not 04:00.
export function businessDateChicago(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => Number(parts.find(p => p.type === t).value);
  let y = get('year'), m = get('month'), d = get('day');
  if (get('hour') < 4) {
    const prev = new Date(Date.UTC(y, m - 1, d) - 86400000);
    y = prev.getUTCFullYear(); m = prev.getUTCMonth() + 1; d = prev.getUTCDate();
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// log_event guard. Returns { ok:true, loc:<canonical unpadded loc> } or { ok:false, message }.
// Canonicalising matters: the row is written with this value, not the raw model string.
export function checkLogEventScope(rawLoc, allowed) {
  const loc = String(rawLoc == null ? '' : rawLoc).trim();
  if (!loc) return { ok: false, message: 'A store loc ID is required to log an event.' };
  if (!isRealLoc(loc)) return { ok: false, message: `"${loc.slice(0, 40)}" is not a valid store number -- use the numeric store ID (for example 3708).` };
  if (!locInScope(loc, allowed)) {
    return { ok: false, message: `Cannot log an event for store ${loc} -- it is outside your accessible stores. Ask Fletcher if this looks wrong.` };
  }
  return { ok: true, loc: normLoc(loc) };
}

// check_delivery_tax_rates save_finding planning. sage_findings.loc NULL is a DISTRICT-WIDE finding
// that RLS shows to every role (schema-sage-findings.sql), so a null-loc write must carry only
// district aggregates -- never a per-store breakdown, which every GM in the district could then
// read. A store-specific finding (loc set) is filtered by RLS to people who can see that store.
// `scopedStoreLocs` = locs of the stores in the (already scope-filtered) result. Returns
// { loc, includePerStore }.
export function planFindingSave(requestedLocs, allowed, scopedStoreLocs) {
  const req = Array.isArray(requestedLocs) ? requestedLocs.filter(isRealLoc).map(normLoc) : [];
  const inScope = req.filter(l => !allowed || allowed.has(l));
  if (inScope.length === 1) return { loc: inScope[0], includePerStore: true };
  // Otherwise the finding is about whatever the (scope-filtered) result actually covers: exactly one store
  // -> that store (a model-supplied OUT-of-scope loc is never used); several or none -> district-wide.
  const stores = Array.isArray(scopedStoreLocs) ? scopedStoreLocs.map(normLoc) : [];
  if (stores.length === 1) return { loc: stores[0], includePerStore: true };
  return { loc: null, includePerStore: false };
}

// query_promo_roi's `coverage` ({covStart:{loc:date}, covEnd:{loc:date}}) is keyed by EVERY store's
// loc. A restricted caller gets only their own stores' windows.
export function scopeCoverage(coverage, allowed) {
  if (!coverage || !allowed) return coverage;
  const pick = (m) => Object.fromEntries(Object.entries(m || {}).filter(([k]) => allowed.has(normLoc(k))));
  return { covStart: pick(coverage.covStart), covEnd: pick(coverage.covEnd) };
}

// search_project_memory visibility, decided from the VERIFIED scope. Returns
// { excludeRestricted, productOnly }.
//  - excludeRestricted: only admin/owner see sensitivity='restricted' rows (unchanged).
//  - productOnly: sage_memory_kb's `tenant` rows are this operator's own findings, which routinely
//    name specific stores / people ("what did we find about padding at a store"); a STORE-RESTRICTED
//    caller must not read another store's investigation, and a caller with no tenant has no tenant
//    rows to see at all. Both are limited to the generic scope='product' knowledge.
export function memoryQueryPolicy({ role, restricted, tenantId, qualifiesForRestricted }) {
  return {
    excludeRestricted: !qualifiesForRestricted(role) || !!restricted,
    productOnly: !!restricted || !tenantId,
  };
}
