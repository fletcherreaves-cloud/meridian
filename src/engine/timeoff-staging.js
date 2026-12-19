// @ts-nocheck
// ── Time Off staging import: pure logic (owner ask, 2026-12-19) ──────────────────────────────────
// "build the staging import with LifeLenz email default" -- the owner's 14-column sheet (the Bulk Import
// template: Name, Email, Role, Position Tag, Store(s), Account Access, Home Store, First/Second/Third
// Email Approver, Job Code or Job Title, Hire Date, 2027 PTO Override, 2027 Vacation Override) turned into
// a DRY-RUN preview first, then staged rows. Nothing here talks to Supabase or React; the view
// (src/views/bulk-import-staging.js) and the IO file (src/lib/timeoff-staging-io.js) do that.
//
// Rules this file owns (all unit-tested in src/__tests__/timeoff-staging-import-2026-12-19.test.js):
//   * Email: the LifeLenz email on file wins when exactly one confident LifeLenz match has a real address;
//     otherwise the sheet email; a @noop.lifelenz.net placeholder is never used. A blank sheet Email is
//     normal (the owner leaves it blank on purpose when LifeLenz has it) and is only a problem when there is
//     no LifeLenz email either. The admin can switch any row between the two addresses.
//   * Role: obvious aliases only (GM*, AS, DO, OM, VP, Owner, and the manager titles the owner ruled map to
//     sm_am_dm on 2026-12-19). Anything else is flagged for the admin to pick -- never guessed.
//   * Stores: "ALL" = every ACTIVE store for roles below admin/owner (NULL there means NO stores), a state
//     code, "Assigned Patch" from the org-chart maps the app already uses, or store numbers/names.
//   * Approvers: a name must resolve to exactly one person among accounts, this sheet's own rows, or
//     staged invites (case, accents and a doubled letter tolerated only while the match stays unique).
//   * Nothing in this file decides to write anything: it returns a plan; the view writes only after the
//     admin presses Stage, and only the rows whose status is 'ready'.
import { parseCsvLines, resolveStoreTokens, STAGING_COLUMNS, detectStagingColumns, isStagingSheet } from './bulk-onboarding.js';
export { isStagingSheet, detectStagingColumns };
import { allStoresAccessFor, isUnrestrictedStoreRole } from './accessible-locs.js';
import { isSyntheticLifelenzEmail } from './time-off.js';
import { normalizeLifelenzStatus } from './lifelenz-roster-status.js';
import { JOB_TITLE_CODE_NAMES } from './lifelenz-shift-jobs.js';
import { computeAutoGrantEntitlement, GRANT_TABLE_BY_JOB_CODE } from './time-off-grants.js';
import { DEFAULT_ROLES } from './permissions.js';
import { normalizePersonName } from '../utils/person-name.js';
import { unpadLoc } from '../constants.js';

export const STAGING_GRANT_YEAR = 2027;
const ALLOT_FLAG = '\u200b'; // marks the missing-allotment blocker so it can be dropped for rows that stage no invite

// ── Columns ── (the alias list and isStagingSheet live in bulk-onboarding.js, which the eager Bulk Import
// screen imports; this engine is loaded lazily, only once a staging sheet is detected.)
// -> { rows: [{rowNum, name, sheetEmail, roleRaw, positionTag, storesRaw, accessRaw, homeStoreRaw,
//              approverRaw: [a1,a2,a3], jobRaw, hireRaw, ptoRaw, vacationRaw}], missingColumns }
// rowNum is the 1-based spreadsheet row (header = row 1), so the admin can find the line in their file.
export function parseStagingSheet(text) {
  const lines = parseCsvLines(text);
  if (!lines.length) return { rows: [], missingColumns: Object.keys(STAGING_COLUMNS) };
  const cols = detectStagingColumns(lines[0]);
  const get = (cells, f) => (cols[f] >= 0 && cols[f] < cells.length) ? String(cells[cols[f]] ?? '').trim() : '';
  const rows = [];
  lines.slice(1).forEach((cells, i) => {
    const name = get(cells, 'name');
    const sheetEmail = get(cells, 'email').toLowerCase();
    if (!name && !sheetEmail) return;
    rows.push({
      rowNum: i + 2, name, sheetEmail,
      roleRaw: get(cells, 'role'), positionTag: get(cells, 'positionTag'), storesRaw: get(cells, 'stores'),
      accessRaw: get(cells, 'access'), homeStoreRaw: get(cells, 'homeStore'),
      approverRaw: [get(cells, 'approver1'), get(cells, 'approver2'), get(cells, 'approver3')],
      jobRaw: get(cells, 'jobCode'), hireRaw: get(cells, 'hireDate'),
      ptoRaw: get(cells, 'ptoOverride'), vacationRaw: get(cells, 'vacationOverride'),
    });
  });
  const missingColumns = Object.keys(STAGING_COLUMNS).filter(f => cols[f] < 0);
  return { rows, missingColumns };
}

// ── Role ────────────────────────────────────────────────────────────────────────────────────────
const _normText = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Owner rulings 2026-12-19: AGM, CSM, KDM, PDM, GDM and the Department/Swing manager titles are all
// sm_am_dm; every General Manager variant is gm. Store maintenance titles are not part of this import.
const ROLE_ALIASES = [
  [/^(gm|general manager)( |$)/, 'gm'],
  [/^(agm|assistant gm|assistant general manager|csm|certified shift manager|cert swing mgr|kdm|pdm|gdm|(kitchen|people|guest service|guest services) department manager|dept mgr (i|ii|iii)( w crew punches)?|department manager (i|ii|iii))$/, 'sm_am_dm'],
  [/^(as|area supervisor|supervisor)$/, 'area_supervisor'],
  [/^(do|director of operations|district operations|district ops)$/, 'do'],
  [/^(om|ops manager|operations manager)$/, 'om'],
  [/^vp$/, 'vp'],
  [/^(owner|owner operator|operator)$/, 'owner'],
];
const DEPARTMENT_ROLES = new Set(['maintenance', 'it_tech', 'people_training', 'store_support']);
const STORE_MAINTENANCE = /^(primary main person|primary maintenance person|backup maintenance person)$/;
// Suggestions only -- shown first in the picker, never applied without the admin choosing.
const ROLE_SUGGESTIONS = [
  [/maint/, ['maintenance', 'office_staff']],
  [/(^| )it( |$)|tech/, ['it_tech', 'office_staff']],
  [/train|people/, ['people_training', 'office_staff']],
  [/rgr|graded/, ['store_support', 'office_staff']],
  [/admin|consult|office|account|payroll|specialist/, ['office_staff']],
];

// -> { roleId|null, via: 'alias'|'exact'|null, suggestions: [roleId], excluded?: true }
export function resolveStagingRole(raw, roles = DEFAULT_ROLES) {
  const v = _normText(raw);
  if (!v) return { roleId: null, via: null, suggestions: [] };
  if (STORE_MAINTENANCE.test(v)) return { roleId: null, via: null, suggestions: [], excluded: true };
  for (const [re, id] of ROLE_ALIASES) if (re.test(v)) return { roleId: id, via: 'alias', suggestions: [] };
  // The department roles (maintenance, it_tech, people_training, store_support) are never auto-picked, even on
  // an exact id match: the owner was told to put company maintenance/IT under office_staff with the title in
  // Position Tag, while those dedicated roles also exist live -- that is his call, so the row is flagged with
  // both options instead.
  const exact = roles.find(r => !DEPARTMENT_ROLES.has(r.id) && (_normText(r.id) === v || _normText(r.label) === v));
  if (exact) return { roleId: exact.id, via: 'exact', suggestions: [] };
  const suggestions = [];
  for (const [re, ids] of ROLE_SUGGESTIONS) if (re.test(v)) for (const id of ids) if (!suggestions.includes(id)) suggestions.push(id);
  return { roleId: null, via: null, suggestions };
}

// ── Account access ──────────────────────────────────────────────────────────────────────────────
// -> { accessType, grantAdmin, superAdmin, defaulted? } or { error }
export function resolveStagingAccess(raw) {
  const v = _normText(raw);
  if (!v) return { accessType: 'timeoff_only', grantAdmin: false, superAdmin: false, defaulted: true };
  const timeOffOnly = /time ?off only|pto only/.test(v);
  const superAdmin = /super admin/.test(v);
  const admin = superAdmin || /(^| )admin( |$)/.test(v.replace(/time ?off only/, ''));
  if (timeOffOnly) return { accessType: 'timeoff_only', grantAdmin: admin, superAdmin };
  if (/^(full|full access|standard|standard access|normal|regular)$/.test(v)) return { accessType: 'full', grantAdmin: false, superAdmin: false };
  return { error: `Account Access "${raw}" is not recognized -- use Time Off only, Full Access, or Time Off only - Super Admin.` };
}

// ── Stores ──────────────────────────────────────────────────────────────────────────────────────
const STATE_TOKENS = { ok: 'OK', oklahoma: 'OK', fl: 'FL', florida: 'FL' };
const _foldDoubled = s => String(s || '').replace(/([a-z])\1+/g, '$1');

// Splits STORE_NAMES-shaped storeNames into active ones and closed ones, by activeLocs.
function _activeNames(storeNames, activeLocs) {
  const active = new Set((activeLocs || []).map(String));
  const out = {};
  for (const [k, v] of Object.entries(storeNames || {})) if (active.has(String(k))) out[k] = v;
  return out;
}

// One store, required to be active. -> { loc } | { loc:null, blank:true } | { error }
export function resolveHomeStore(raw, { storeNames = {}, activeLocs = [] } = {}) {
  const text = String(raw || '').trim();
  if (!text) return { loc: null, blank: true };
  const res = resolveStoreTokens(text, _activeNames(storeNames, activeLocs));
  if (res.scope === 'own' && res.locs.length === 1 && !res.unresolvedTokens) return { loc: unpadLoc(res.locs[0]) };
  if (res.locs && res.locs.length > 1) return { error: `Home Store "${text}" names more than one store -- give one.` };
  const closed = resolveStoreTokens(text, storeNames);
  if (closed.locs && closed.locs.length === 1) return { error: `Home Store "${text}" is a closed store.` };
  return { error: `Home Store "${text}" does not match an active store.` };
}

// Who an "Assigned Patch" cell belongs to: the org-chart map for that role first, then any map, by name.
const PATCH_MAPS_BY_ROLE = { area_supervisor: ['supervisor'], om: ['om'], do: ['do'], owner: ['operator'], vp: ['operator'] };
export function resolveAssignedPatch(personName, roleId, groupMaps = {}) {
  const want = normalizePersonName(personName);
  if (!want) return { error: 'Assigned Patch needs the person\'s name to find their patch.' };
  const order = PATCH_MAPS_BY_ROLE[roleId] || [];
  const tryMaps = (mapNames, fold) => {
    const hits = new Map(); // locs key -> locs
    for (const m of mapNames) {
      for (const [key, locs] of Object.entries(groupMaps[m] || {})) {
        const k = normalizePersonName(key);
        if (fold ? _foldDoubled(k) === _foldDoubled(want) : k === want) {
          const list = [...new Set((locs || []).map(l => unpadLoc(l)))].sort();
          hits.set(list.join(','), list);
        }
      }
    }
    return [...hits.values()];
  };
  for (const fold of [false, true]) {
    for (const maps of [order, ['supervisor', 'om', 'do', 'operator']]) {
      if (!maps.length) continue;
      const hits = tryMaps(maps, fold);
      if (hits.length === 1 && hits[0].length) return { locs: hits[0] };
      if (hits.length > 1) return { error: `Assigned Patch: "${personName}" matches more than one patch in the org chart -- pick stores instead.` };
    }
  }
  return { error: `Assigned Patch: no patch found for "${personName}" in the org chart (Settings) -- pick stores instead.` };
}

// -> { locs: string[]|null, label, note? } | { error }
export function resolveStagingStores(raw, { roleId, personName, homeLoc, storeNames = {}, activeLocs = [], stateOfLoc = () => null, groupMaps = {} } = {}) {
  const text = String(raw || '').trim();
  const v = _normText(text);
  const unrestricted = isUnrestrictedStoreRole(roleId);
  if (!v) {
    if (unrestricted) return { locs: null, label: 'All stores' };
    if (homeLoc) return { locs: [homeLoc], label: storeNames[homeLoc] || homeLoc, note: 'Store(s) is blank -- set to the home store.' };
    return { error: 'No Store(s) and no Home Store -- this person would see no stores.' };
  }
  if (/^(all|all stores)$/.test(v) || text === '*') {
    const locs = allStoresAccessFor(roleId, activeLocs);
    return { locs, label: locs == null ? 'All stores' : `All ${locs.length} active stores` };
  }
  if (STATE_TOKENS[v]) {
    const st = STATE_TOKENS[v];
    const locs = activeLocs.map(String).filter(l => stateOfLoc(l) === st);
    if (!locs.length) return { error: `No active stores found for ${st}.` };
    return { locs, label: `All ${locs.length} ${st} stores` };
  }
  if (/patch/.test(v)) {
    const p = resolveAssignedPatch(personName, roleId, groupMaps);
    if (p.error) return { error: p.error };
    const active = new Set(activeLocs.map(String));
    const locs = p.locs.filter(l => active.has(l));
    if (!locs.length) return { error: 'Assigned Patch resolved, but none of its stores are active.' };
    return { locs, label: `Assigned patch (${locs.length} stores)` };
  }
  const res = resolveStoreTokens(text, _activeNames(storeNames, activeLocs));
  if (res.unresolvedTokens || res.scope === 'unresolved') {
    const bad = res.unresolvedTokens || [text];
    return { error: `Store(s): could not match ${bad.map(t => `"${t}"`).join(', ')} to an active store.` };
  }
  const locs = res.locs.map(l => unpadLoc(l));
  return { locs, label: locs.length === 1 ? (storeNames[locs[0]] || locs[0]) : `${locs.length} stores` };
}

// ── Job code / hire date / overrides ───────────────────────────────────────────────────────────
// -> { code|null, title|null, note? }. A code goes to profiles.job_title_code (what the grant engine
// reads); a title that is not a known LifeLenz job title is shown, not staged.
export function resolveJobCode(raw, names = JOB_TITLE_CODE_NAMES) {
  const text = String(raw || '').trim();
  if (!text) return { code: null, title: null };
  if (/^\d{1,5}$/.test(text)) {
    const code = text.padStart(5, '0');
    return names[code] ? { code, title: names[code] } : { code, title: null, note: `Job code ${code} is not a known LifeLenz job code -- staged as given.` };
  }
  const v = _normText(text);
  const hits = Object.entries(names).filter(([, nm]) => _normText(nm) === v);
  if (hits.length === 1) return { code: hits[0][0], title: hits[0][1] };
  return { code: null, title: text, note: `Job title "${text}" is not a LifeLenz job title -- not staged (the grant engine reads a job code).` };
}

// Accepts 2019-03-04, 3/4/2019, 3/4/19 and a spreadsheet serial day number. -> { date|null, error? }
export function parseSheetDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return { date: null };
  const pad = n => String(n).padStart(2, '0');
  const valid = (y, m, d) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; return valid(y, mo, d) ? { date: `${y}-${pad(mo)}-${pad(d)}` } : { date: null, error: `Hire Date "${text}" is not a real date.` }; }
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += (y <= 40 ? 2000 : 1900);
    const [mo, d] = [+m[1], +m[2]];
    return valid(y, mo, d) ? { date: `${y}-${pad(mo)}-${pad(d)}` } : { date: null, error: `Hire Date "${text}" is not a real date.` };
  }
  if (/^\d{5}$/.test(text)) {
    const serial = +text;
    if (serial > 20000 && serial < 80000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
      return { date: `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}` };
    }
  }
  return { date: null, error: `Hire Date "${text}" is not a date this import reads (use M/D/YYYY).` };
}

// Days. "5", "5 days", "2.5". Blank = no override. -> { days|null, error? }
export function parseOverrideDays(raw, label) {
  const text = String(raw || '').trim();
  if (!text) return { days: null };
  const m = text.match(/^(\d+(?:\.\d+)?)\s*(d|day|days)?$/i);
  if (!m) return { days: null, error: `${label} "${text}" is not a number of days.` };
  const days = +m[1];
  if (days > 60) return { days: null, error: `${label} "${text}" is more than 60 days -- check the value.` };
  return { days };
}

// ── LifeLenz match + email choice ───────────────────────────────────────────────────────────────
// roster rows: loadLifelenzEmployeeRoster()'s shape {loc, personKey, fullName, jobTitleCode, status}.
// contacts: loadLifelenzEmployeeContact()'s shape {loc, personKey, email}.
// Name tiers, most to least specific; the first tier with any candidate decides. A full name matched at
// another store is still a name match (people transfer; 15 active names sit at 2+ stores, measured live
// 2026-12-19) and still has to come down to ONE distinct real email. Terminated people never match. The
// job-code tier is the same "unique candidate by job title at this store" idea scripts/lifelenz-pull.mjs's
// resolveRosterPersonKeys() uses, and like there it is never treated as a confirmed identity.
export function buildContactIndex(contacts = []) {
  const m = new Map();
  for (const c of contacts) m.set(`${unpadLoc(c.loc)}|${String(c.personKey || '').trim()}`, c.email || null);
  return m;
}

export function matchLifelenzPerson({ name, homeLoc, jobCode }, { roster = [], contactIndex = new Map() } = {}) {
  const active = roster.filter(r => normalizeLifelenzStatus(r.status) !== 'inactive');
  const want = normalizePersonName(name);
  const emailsOf = (cands) => {
    const real = new Set(); let noop = 0, none = 0;
    for (const r of cands) {
      const e = contactIndex.get(`${unpadLoc(r.loc)}|${String(r.personKey || '').trim()}`);
      if (!e) none++; else if (isSyntheticLifelenzEmail(e)) noop++; else real.add(String(e).trim().toLowerCase());
    }
    return { real: [...real], noop, none };
  };
  const decide = (cands, via, confident) => {
    const { real, noop } = emailsOf(cands);
    if (real.length === 1) return { status: confident ? 'match' : 'job_code', email: real[0], via, rows: cands };
    if (real.length > 1) return { status: 'ambiguous', via, count: real.length };
    if (noop) return { status: 'noop_only', via };
    return { status: 'no_email', via };
  };
  if (want) {
    const tiers = [
      ['name at home store', r => normalizePersonName(r.fullName) === want && homeLoc && unpadLoc(r.loc) === homeLoc],
      ['name at another store', r => normalizePersonName(r.fullName) === want],
      ['name (spelling variant) at home store', r => _foldDoubled(normalizePersonName(r.fullName)) === _foldDoubled(want) && homeLoc && unpadLoc(r.loc) === homeLoc],
      ['name (spelling variant)', r => _foldDoubled(normalizePersonName(r.fullName)) === _foldDoubled(want)],
    ];
    for (const [via, pred] of tiers) {
      const cands = active.filter(pred);
      if (cands.length) return decide(cands, via, true);
    }
  }
  if (homeLoc && jobCode) {
    const cands = active.filter(r => unpadLoc(r.loc) === homeLoc && String(r.jobTitleCode || '').trim() === jobCode);
    if (cands.length === 1) return decide(cands, 'job code at home store (not by name)', false);
  }
  return { status: 'none' };
}

// choice: 'auto' | 'lifelenz' | 'sheet'. -> { email|null, source: 'lifelenz'|'sheet'|null, reason, canUseLifelenz }
export function chooseStagingEmail({ sheetEmail, ll, choice = 'auto' }) {
  const sheet = sheetEmail && !isSyntheticLifelenzEmail(sheetEmail) ? sheetEmail : null;
  const llEmail = (ll && (ll.status === 'match' || ll.status === 'job_code')) ? ll.email : null;
  const why = !ll || ll.status === 'none' ? 'no LifeLenz match'
    : ll.status === 'noop_only' ? 'LifeLenz has only a placeholder address'
    : ll.status === 'no_email' ? 'LifeLenz has no email on file'
    : ll.status === 'ambiguous' ? `${ll.count} LifeLenz people share this name`
    : ll.status === 'job_code' ? 'LifeLenz match is by job code only -- switch if it is the same person'
    : '';
  if (choice === 'sheet' && sheet) return { email: sheet, source: 'sheet', reason: 'Sheet email (chosen by admin)', canUseLifelenz: !!llEmail };
  if (choice === 'lifelenz' && llEmail) return { email: llEmail, source: 'lifelenz', reason: `LifeLenz email (chosen by admin; ${ll.via})`, canUseLifelenz: true };
  if (ll && ll.status === 'match' && llEmail) return { email: llEmail, source: 'lifelenz', reason: `LifeLenz email on file (${ll.via})`, canUseLifelenz: true };
  if (sheet) return { email: sheet, source: 'sheet', reason: `Sheet email: ${why}`, canUseLifelenz: !!llEmail };
  return { email: null, source: null, reason: `No email: ${why}${sheetEmail && !sheet ? ', and the sheet email is a placeholder' : ' and the sheet Email is blank'}`, canUseLifelenz: !!llEmail };
}

// ── 2027 allotment (owner ask, 2026-12-19: "can we assign time off allotments before inviting") ──────
// The SAME engine Users & Balances' Apply Auto Grants runs (time-off-grants.js computeAutoGrantEntitlement,
// with the live benefit tiers' job-code and role tables and the Grant & Carryover fallback numbers), for
// grant year 2027. Inputs: the sheet's job code and hire date first; when the sheet leaves one blank and the
// person has a CONFIDENT LifeLenz match, that roster record's job code / hire date. A filled 2027 PTO or
// Vacation Override wins over the computed number for that bucket. Holiday is staged only when the tier
// names holidays (same as Apply Auto Grants). Nothing here writes a balance: the numbers are staged on the
// invite and handle_new_user() writes them when the account is created.
// -> { vacation, pto, holiday, computed: {vacation, pto, holiday}|null, reason, label, source, missing: [..], stage: bool }
export function computeStagedAllotment({ role, jobCode, hireDate, ptoOverride = null, vacationOverride = null }, { jobCodeTable = GRANT_TABLE_BY_JOB_CODE, roleTable = null, fallback = null, year = STAGING_GRANT_YEAR } = {}) {
  const auto = computeAutoGrantEntitlement({ jobTitleCode: jobCode || null, hireDate: hireDate || null, asOfYear: year, fallback, jobCodeTable, role, roleTable });
  const computed = auto.eligible
    ? { vacation: auto.vacationDays, pto: auto.ptoDaysPerYear, holiday: auto.holidaysPerYear > 0 ? auto.holidaysPerYear : null }
    : null;
  const missing = [];
  if (!auto.eligible) {
    if (auto.reason === 'no_hire_date') missing.push('hire date');
    if (auto.reason === 'unmapped_job_code') missing.push(jobCode ? 'a job code in the benefit guide' : 'job code');
  }
  const vacation = vacationOverride != null ? vacationOverride : (computed ? computed.vacation : null);
  const pto = ptoOverride != null ? ptoOverride : (computed ? computed.pto : null);
  const holiday = computed ? computed.holiday : null;
  const stage = vacation != null || pto != null || holiday != null;
  const source = auto.matchedByRole ? 'role' : auto.usedFallback ? 'fallback' : auto.eligible ? 'job code' : null;
  return { vacation, pto, holiday, computed, reason: auto.reason, label: auto.label, source, missing, stage,
    overridden: ptoOverride != null || vacationOverride != null };
}

// ── Approvers ───────────────────────────────────────────────────────────────────────────────────
// pool: [{ name, email, source: 'account'|'sheet'|'staged' }]. Staged invites carry no name, so they
// are reachable by email only.
const NOT_USED = /^(not used|n a|na|none|no|nope|unused)$/;
export function resolveApprover(raw, pool = [], { selfEmail = null } = {}) {
  const text = String(raw || '').trim();
  if (!text || /^-+$/.test(text) || NOT_USED.test(_normText(text))) return { status: 'none' };
  const self = selfEmail ? String(selfEmail).toLowerCase() : null;
  const finish = (email, via) => (self && email === self)
    ? { status: 'self', error: 'An approver cannot be the person themselves.' } : { status: 'ok', email, via };
  if (/@/.test(text)) {
    const email = text.toLowerCase();
    return pool.some(p => p.email === email) ? finish(email, 'email')
      : { status: 'unmatched', error: `Approver ${text} is not an account, a row in this sheet, or a staged invite.` };
  }
  const want = normalizePersonName(text);
  for (const fold of [false, true]) {
    const hits = pool.filter(p => p.name && (fold ? _foldDoubled(normalizePersonName(p.name)) === _foldDoubled(want) : normalizePersonName(p.name) === want));
    if (!hits.length) continue;
    const emails = [...new Set(hits.map(p => p.email).filter(Boolean))];
    if (emails.length === 1) return finish(emails[0], fold ? 'name (spelling variant)' : 'name');
    if (emails.length > 1) return { status: 'ambiguous', candidates: emails, error: `Approver "${text}" matches ${emails.length} people -- pick one.` };
    return { status: 'unmatched', error: `Approver "${text}" is in this sheet but has no email yet.` };
  }
  return { status: 'unmatched', error: `Approver "${text}" does not match an account, a row in this sheet, or a staged invite.` };
}

// ── The preview ─────────────────────────────────────────────────────────────────────────────────
// ctx: { profiles: [{id,name,email,role,accessible_locs,position_tag,merged_into,disabled_at}],
//        pendingInvites: loadPendingInvites() shape, roster, contacts, storeNames, activeLocs, stateOfLoc, groupMaps }
// edits: { [rowNum]: { emailChoice, roleId, approvers: {1:'email'|'' ...}, confirmTopRole, confirmSuperAdmin, skip } }
// -> rows: [{ ...parsed, rowNum, status: 'ready'|'attention'|'skipped', blockers: [str], notes: [str],
//             role, roleSuggestions, access, stores, homeLoc, ll, emailPick, approvers: [{step, raw, ...}],
//             job, hireDate, pto, vacation, mode, needsConfirm: {topRole, superAdmin}, plan }]
export function buildStagingPreview(parsedRows = [], ctx = {}, edits = {}) {
  const { profiles = [], pendingInvites = [], roster = [], contacts = [], storeNames = {}, activeLocs = [], stateOfLoc, groupMaps = {},
    jobCodeTable = GRANT_TABLE_BY_JOB_CODE, roleTable = null, grantFallback = null, hireDateByKey = new Map() } = ctx;
  const contactIndex = buildContactIndex(contacts);
  const liveProfiles = profiles.filter(p => !p.merged_into && !p.disabled_at);
  const profileByEmail = new Map(liveProfiles.filter(p => p.email).map(p => [String(p.email).toLowerCase(), p]));
  const pendingByEmail = new Map(pendingInvites.filter(p => p.email).map(p => [String(p.email).toLowerCase(), p]));

  // Pass 1: everything except approvers (they need every row's final email first).
  const first = parsedRows.map(r => {
    const e = edits[r.rowNum] || {};
    const blockers = [], notes = [];
    const roleRes = resolveStagingRole(r.roleRaw);
    const role = e.roleId || roleRes.roleId;
    if (roleRes.excluded && !e.roleId) blockers.push('Store maintenance staff are not part of this import (owner decision) -- skip this row.');
    else if (!role) blockers.push(r.roleRaw ? `Role "${r.roleRaw}" is not a role this import maps -- pick one.` : 'Role is blank -- pick one.');
    const top = isUnrestrictedStoreRole(role);

    const home = resolveHomeStore(r.homeStoreRaw, { storeNames, activeLocs });
    if (home.error) blockers.push(home.error);
    else if (home.blank && !top) blockers.push('Home Store is required -- a request from someone with no store is invisible to every approver below owner.');
    const homeLoc = home.loc || null;

    const stores = role ? resolveStagingStores(r.storesRaw, { roleId: role, personName: r.name, homeLoc, storeNames, activeLocs, stateOfLoc, groupMaps }) : { error: null, locs: undefined };
    if (stores.error) blockers.push(stores.error);
    if (stores.note) notes.push(stores.note);
    if (homeLoc && Array.isArray(stores.locs) && stores.locs.length && !stores.locs.includes(homeLoc)) notes.push('Home Store is not one of their Store(s).');

    const access = resolveStagingAccess(r.accessRaw);
    if (access.error) blockers.push(access.error);
    if (access.defaulted) notes.push('Account Access is blank -- defaulted to Time Off only.');
    if (top && access.accessType === 'timeoff_only') notes.push('"Time Off only" does not apply to owner/admin -- they see everything.');

    const job = resolveJobCode(r.jobRaw);
    if (job.note) notes.push(job.note);
    const hire = parseSheetDate(r.hireRaw);
    if (hire.error) blockers.push(hire.error);
    const pto = parseOverrideDays(r.ptoRaw, '2027 PTO Override');
    const vac = parseOverrideDays(r.vacationRaw, '2027 Vacation Override');
    if (pto.error) blockers.push(pto.error);
    if (vac.error) blockers.push(vac.error);

    const ll = matchLifelenzPerson({ name: r.name, homeLoc, jobCode: job.code }, { roster, contactIndex });
    const emailPick = chooseStagingEmail({ sheetEmail: r.sheetEmail, ll, choice: e.emailChoice || 'auto' });
    if (!emailPick.email) blockers.push(emailPick.reason);
    if (r.sheetEmail && isSyntheticLifelenzEmail(r.sheetEmail)) notes.push('The sheet email is a LifeLenz placeholder and cannot receive mail.');

    // Job code / hire date for the allotment: the sheet first, then a CONFIDENT LifeLenz match's own record.
    const llRows = ll.status === 'match' ? (ll.rows || []) : [];
    const llCodes = [...new Set(llRows.map(x => String(x.jobTitleCode || '').trim()).filter(Boolean))];
    const llHires = [...new Set(llRows.map(x => hireDateByKey.get(String(x.personKey || '').trim())).filter(Boolean))];
    const allotJob = job.code || (llCodes.length === 1 ? llCodes[0] : null);
    const allotHire = hire.date || (llHires.length === 1 ? llHires[0] : null);
    const allotment = computeStagedAllotment({ role, jobCode: allotJob, hireDate: allotHire, ptoOverride: pto.days, vacationOverride: vac.days },
      { jobCodeTable, roleTable, fallback: grantFallback });
    allotment.jobCode = allotJob; allotment.hireDate = allotHire;
    allotment.jobFrom = job.code ? 'sheet' : allotJob ? 'LifeLenz' : null;
    allotment.hireFrom = hire.date ? 'sheet' : allotHire ? 'LifeLenz' : null;
    if (allotment.stage && !homeLoc) notes.push(`No Home Store, so the ${STAGING_GRANT_YEAR} allotment is not staged (balances need a store).`);
    if (allotment.reason === 'not_yet_eligible' && !allotment.stage) notes.push(`Not yet eligible in ${STAGING_GRANT_YEAR} by the benefit guide -- no allotment staged.`);
    if (allotment.missing.length && !allotment.stage && role && !e.noAllotment) {
      blockers.push(ALLOT_FLAG + `No ${STAGING_GRANT_YEAR} allotment: missing ${allotment.missing.join(' and ')}. Add it to the sheet, or tick "Stage without allotment".`);
    }

    const needsConfirm = { topRole: top, superAdmin: !!(access.grantAdmin), allotment: !!(allotment.missing.length && !allotment.stage && role) };
    if (top && !e.confirmTopRole) blockers.push('Owner-level role from a spreadsheet -- tick "Confirm owner-level access".');
    if (access.grantAdmin && !e.confirmSuperAdmin) blockers.push(`${access.superAdmin ? 'Time Off super admin' : 'Time Off admin'} from a spreadsheet -- tick the confirm box.`);

    return { ...r, e, blockers, notes, role, roleSuggestions: roleRes.suggestions, roleExcluded: !!roleRes.excluded, access, stores, homeLoc, ll, emailPick, job, hireDate: hire.date, pto: pto.days, vacation: vac.days, allotment, needsConfirm };
  });

  // Duplicate final emails across rows.
  const byEmail = new Map();
  for (const row of first) if (row.emailPick.email && !row.e.skip) {
    const k = row.emailPick.email; byEmail.set(k, [...(byEmail.get(k) || []), row.rowNum]);
  }
  for (const row of first) {
    const dupes = row.emailPick.email ? (byEmail.get(row.emailPick.email) || []).filter(n => n !== row.rowNum) : [];
    if (dupes.length && !row.e.skip) row.blockers.push(`Same email as row ${dupes.join(', ')}.`);
  }

  // Approver pool: accounts, this sheet (with each row's final email), staged invites (email only).
  const pool = [];
  for (const p of liveProfiles) if (p.email) pool.push({ name: p.name || '', email: String(p.email).toLowerCase(), source: 'account' });
  for (const row of first) if (!row.e.skip) pool.push({ name: row.name, email: row.emailPick.email || null, source: 'sheet' });
  for (const p of pendingInvites) if (p.email) pool.push({ name: '', email: String(p.email).toLowerCase(), source: 'staged' });

  return first.map(row => {
    const { e } = row;
    const approvers = row.approverRaw.map((raw, i) => {
      const step = i + 1;
      const override = e.approvers && Object.prototype.hasOwnProperty.call(e.approvers, step) ? e.approvers[step] : undefined;
      const res = override !== undefined
        ? (override ? resolveApprover(override, pool, { selfEmail: row.emailPick.email }) : { status: 'none' })
        : resolveApprover(raw, pool, { selfEmail: row.emailPick.email });
      if (res.error) row.blockers.push(`${['First', 'Second', 'Third'][i]} approver: ${res.error}`);
      return { step, raw, overridden: override !== undefined, ...res };
    });
    const chain = approvers.filter(a => a.status === 'ok');
    if (chain.some(a => a.step === 3) && !chain.some(a => a.step === 1)) row.notes.push('A third approver with no first approver will never be asked.');
    if (!chain.length && !isUnrestrictedStoreRole(row.role)) row.notes.push('No approvers -- their requests route by store/patch only.');

    // What already exists for the final email.
    const email = row.emailPick.email;
    const profile = email ? profileByEmail.get(email) : null;
    const pending = email ? pendingByEmail.get(email) : null;
    let mode = 'new';
    if (profile) mode = 'account';
    else if (pending && pending.consumedAt) mode = 'consumed';
    else if (pending) mode = 'update';
    if (mode === 'account' || mode === 'consumed') {
      row.blockers = row.blockers.filter(b => !b.startsWith(ALLOT_FLAG));
      row.needsConfirm = { ...row.needsConfirm, allotment: false };
    }
    row.blockers = row.blockers.map(b => b.startsWith(ALLOT_FLAG) ? b.slice(1) : b);
    if (mode === 'account') row.notes.push('Already has an account -- the invite is not staged; their approvers are. Change role/stores in Admin > Users.');
    if (mode === 'consumed') row.notes.push('This invite was already used to create an account -- it is not changed; their approvers are staged.');
    if (mode === 'account') row.notes.push(`Already has an account: use Grant & Carryover for the ${STAGING_GRANT_YEAR} allotment (nothing is staged for them; hire date and job code are not changed).`);
    if (!profile && row.name) {
      const sameName = liveProfiles.filter(p => normalizePersonName(p.name) === normalizePersonName(row.name) && String(p.email || '').toLowerCase() !== email);
      if (sameName.length) row.notes.push('An account with this name already exists under a different email -- check this is not a second account for the same person.');
    }

    const status = e.skip ? 'skipped' : (row.blockers.length ? 'attention' : 'ready');
    const plan = status === 'ready' ? stagingPlanFor({ ...row, approvers, mode }) : null;
    return { ...row, approvers, mode, profileId: profile?.id || null, existingPending: pending || null, status, plan };
  });
}

// The write for one ready row. pendingRow is null when the email already has an account or the invite was
// already consumed -- those rows are never touched (the IO layer re-checks consumed_at at write time too).
// Allotment: when computeStagedAllotment produced any number and there is a Home Store (the balances' loc),
// staged_grant_year=2027 plus the three day counts. staged_grant_source is 'auto' for a purely computed set
// (Apply Auto Grants may refresh it later from the same engine) and 'manual' when either override is filled.
// There is one source column per invite, so an override makes the whole staged set 'manual' -- Apply Auto
// Grants then leaves all three alone (the computed ones came from the same engine, so they match anyway).
// With no allotment, the grant columns are left out, so an allotment staged by another screen is kept.
export function stagingPlanFor(row) {
  const chain = row.approvers.filter(a => a.status === 'ok').map(a => ({ stepOrder: a.step, approverEmail: a.email }));
  let pendingRow = null;
  if (row.mode === 'new' || row.mode === 'update') {
    pendingRow = {
      role: row.role,
      accessible_locs: row.stores.locs === undefined ? null : row.stores.locs,
      position_tag: row.positionTag || null,
      access_type: row.access.accessType,
      grant_admin: !!row.access.grantAdmin,
      super_admin: !!row.access.superAdmin,
      staged_loc: row.homeLoc,
      staged_hire_date: row.hireDate || null,
      staged_job_title_code: row.job.code || null,
    };
    const a = row.allotment;
    if (a && a.stage && row.homeLoc) {
      Object.assign(pendingRow, {
        staged_grant_year: STAGING_GRANT_YEAR, staged_vacation_days: a.vacation, staged_pto_days: a.pto, staged_holiday_days: a.holiday,
        staged_grant_source: a.overridden ? 'manual' : 'auto',
      });
    }
  }
  return { email: row.emailPick.email, mode: row.mode, pendingRow, chain };
}

// ── Apply approver routing ──────────────────────────────────────────────────────────────────────
// staged: [{email, stepOrder, approverEmail}] (time_off_staged_approvers). profiles: [{id,email,merged_into,
// disabled_at}]. routingRows: loadTimeOffApprovalRouting() shape. Idempotent: an existing person-level row
// for the same (person, step) is updated in place, never duplicated (the table's unique key treats NULL
// loc/patch as distinct, so the database would NOT catch a duplicate). Never deletes a routing row.
export function planApproverRouting({ staged = [], profiles = [], routingRows = [] } = {}) {
  const live = profiles.filter(p => p.email && !p.merged_into && !p.disabled_at);
  const idsByEmail = new Map();
  for (const p of live) { const k = String(p.email).toLowerCase(); idsByEmail.set(k, [...(idsByEmail.get(k) || []), p.id]); }
  const one = (email) => {
    const ids = idsByEmail.get(String(email || '').toLowerCase()) || [];
    return ids.length === 1 ? { id: ids[0] } : ids.length > 1 ? { ambiguous: true } : {};
  };
  const writes = [], waiting = [];
  let unchanged = 0;
  for (const s of staged) {
    const person = one(s.email), approver = one(s.approverEmail);
    if (person.ambiguous || approver.ambiguous) { waiting.push({ ...s, reason: 'more than one account has this email' }); continue; }
    if (!person.id && !approver.id) { waiting.push({ ...s, reason: 'neither person nor approver has an account yet' }); continue; }
    if (!person.id) { waiting.push({ ...s, reason: 'person has no account yet' }); continue; }
    if (!approver.id) { waiting.push({ ...s, reason: 'approver has no account yet' }); continue; }
    if (person.id === approver.id) { waiting.push({ ...s, reason: 'person and approver are the same account' }); continue; }
    const existing = routingRows.filter(r => r.personId === person.id && !r.loc && !r.patch && r.stepOrder === s.stepOrder);
    if (existing.some(r => r.approverPersonId === approver.id)) { unchanged++; continue; }
    writes.push({
      id: existing[0]?.id || null, kind: existing.length ? 'update' : 'insert',
      personId: person.id, stepOrder: s.stepOrder, approverPersonId: approver.id,
      escalateAfterHours: existing[0]?.escalateAfterHours ?? null, // kept on update (the save writes it)
      email: s.email, approverEmail: s.approverEmail,
    });
  }
  return { writes, waiting, unchanged };
}
