// @ts-nocheck
// ── Bulk Onboarding Import — pure parsing/matching/diffing logic ───────────────────────────────
// Owner ask, live, 2026-12-08: a full bulk-import/editor to replace one-at-a-time invites ahead
// of onboarding dozens of real users. Builds on the SAME pending_invites staging primitive this
// same-day session shipped (stagePendingInvite/handle_new_user(), see supabase.js's and
// schema-pending-invites-2026-12-08.sql's own header comments) — this file adds zero schema and
// zero new tables, just the CSV→row→diff logic the review table (src/views/bulk-import.js) runs.
//
// Kept pure (no React, no Supabase) per this repo's own engine/lib split (time-off.js's own
// header comment above _currentUid says the same) so every rule here is unit-testable without
// mounting a component or mocking a network call.
//
// ── The "never silently overwrite an existing person" rule (the one hard rule in this feature's
// spec) lives here as diffAgainstExisting(): a bulk row is compared against the REAL current
// value of any already-staged pending_invites row or already-signed-up profiles row, and the
// caller (src/views/bulk-import.js) refuses to stage/apply a row with a non-empty diff unless the
// admin has explicitly acknowledged it. This file computes the diff; it never decides to apply
// one — that gate is in the component, driven by a per-row acknowledgment checkbox.

import { DEFAULT_ROLES } from './permissions.js';
import { isNoStoresScope, realLocs, allStoresAccessFor } from './accessible-locs.js';

// ── CSV parsing ──────────────────────────────────────────────────────────────────────────────

// Tolerant RFC4180-ish line/field splitter: handles double-quoted fields (embedded commas,
// newlines, and "" as an escaped quote) and plain comma-separated fields. Not a general CSV
// library — scoped to this feature's own Name/Email/Role/Position Tag/Store(s) shape. Blank
// lines are dropped so a trailing newline or a stray blank row never becomes a phantom person.
export function parseCsvLines(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const s = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === ',') { row.push(field); field = ''; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

const HEADER_ALIASES = {
  name: ['name', 'full name', 'fullname', 'employee name', 'employee'],
  email: ['email', 'e mail', 'email address', 'emailaddress'],
  role: ['role', 'access role', 'permission role'],
  positionTag: ['position tag', 'position', 'title', 'job title', 'tag', 'positiontag'],
  store: ['store', 'stores', 'location', 'locations', 'accessible stores', 'store s', 'accessible locs'],
  // Added for the CSV template download (owner ask, 2026-12-09) -- lets a mixed bulk import
  // (some new full-access managers alongside some Time-Off-only office/maintenance staff, the
  // exact mix this tool was originally built for) set each row's access type from the file
  // instead of every row defaulting to the same value and needing a manual per-row toggle after
  // upload. Deliberately does NOT cover Time Off Admin/Super Admin -- see resolveAccessType's own
  // comment for why that stays a post-upload UI-only action.
  accessType: ['account access', 'access type', 'access'],
};

export function normHeader(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Exported for its own test coverage — maps a header row to column indexes, -1 for "not found".
export function detectColumns(headerRow) {
  const norm = (headerRow || []).map(normHeader);
  const find = (aliases) => {
    for (const alias of aliases) {
      const i = norm.indexOf(alias);
      if (i >= 0) return i;
    }
    return -1;
  };
  return {
    name: find(HEADER_ALIASES.name),
    email: find(HEADER_ALIASES.email),
    role: find(HEADER_ALIASES.role),
    positionTag: find(HEADER_ALIASES.positionTag),
    store: find(HEADER_ALIASES.store),
    accessType: find(HEADER_ALIASES.accessType),
  };
}

// Matches a free-text role cell against DEFAULT_ROLES by id or label (case-insensitive). A
// loose contains-match is tried last, but ONLY resolves when exactly one role matches — same
// "never guess among several candidates" discipline resolveStoreTokens uses below. Returns a
// real role id or null; the caller applies its own baseline default for null, never a guess.
export function resolveRoleId(raw, roles = DEFAULT_ROLES) {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return null;
  const byId = roles.find(r => r.id.toLowerCase() === v);
  if (byId) return byId.id;
  const byLabel = roles.find(r => r.label.toLowerCase() === v);
  if (byLabel) return byLabel.id;
  const loose = roles.filter(r => r.label.toLowerCase().includes(v) || v.includes(r.label.toLowerCase()));
  return loose.length === 1 ? loose[0].id : null;
}

// Matches a free-text "Account Access" cell to one of the two values classifySeedRow's own
// `accessType` already supports in the per-row UI editor (SegmentedPills in bulk-import.js) --
// 'full' or 'timeoff_only'. Returns null (not a guessed default) for blank/unrecognized text, so
// the caller's own existing default behavior is unchanged when the column is absent or empty --
// same "never guess, fall back to the caller's baseline" discipline as resolveRoleId above.
// Deliberately does NOT resolve a Time Off Admin/Super Admin grant from the CSV at all (no such
// column exists) -- bulk-granting admin rights from a spreadsheet cell nobody double-checks
// row-by-row is a real privilege-escalation risk this tool should not invite; that stays a
// deliberate, visible, one-person-at-a-time action in the Users tab after the invite lands.
export function resolveAccessType(raw) {
  const v = String(raw || '').trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
  if (!v) return null;
  if (/^(full|full access|standard|standard access|normal|regular)$/.test(v)) return 'full';
  if (/^(time ?off only|pto only)$/.test(v)) return 'timeoff_only';
  return null;
}

// Parses the full CSV text into onboarding candidate rows (raw strings — role/store resolution
// happens in resolveRoleId/resolveStoreTokens below, since the latter needs the real store list).
// Missing/unrecognized optional columns never fail the parse — per this feature's spec, that just
// means the field starts blank for that row, never a hard parse failure. If neither Name nor
// Email is recognized in row 0, there is no header row at all; row 0 is then treated as data
// (first cell containing '@' = email, first non-'@' cell = name) rather than silently dropped.
// Duplicate emails within the same file are collapsed to their LAST occurrence (a corrected re-
// entry further down the file wins over an earlier typo) and reported via `duplicateEmails`.
export function parseInviteCsv(text) {
  const lines = parseCsvLines(text);
  if (!lines.length) return { rows: [], duplicateEmails: [], hasHeader: false };
  const cols = detectColumns(lines[0]);
  const hasHeader = cols.email >= 0 || cols.name >= 0;
  const body = hasHeader ? lines.slice(1) : lines;
  const get = (cells, idx) => (idx >= 0 && idx < cells.length) ? String(cells[idx] ?? '').trim() : '';

  const byEmail = new Map(); // email -> row, last occurrence wins
  const order = [];
  const duplicateEmails = [];
  body.forEach((cells) => {
    const email = (hasHeader ? get(cells, cols.email) : (cells.find(c => /@/.test(c)) || '').trim()).toLowerCase();
    const name = hasHeader ? get(cells, cols.name) : (cells.find(c => c && !/@/.test(c)) || '').trim();
    if (!email && !name) return;
    const row = {
      name: name || '',
      email,
      roleRaw: hasHeader ? get(cells, cols.role) : '',
      positionTagRaw: hasHeader ? get(cells, cols.positionTag) : '',
      storeRaw: hasHeader ? get(cells, cols.store) : '',
      accessTypeRaw: hasHeader ? get(cells, cols.accessType) : '',
    };
    if (email) {
      if (byEmail.has(email)) { if (!duplicateEmails.includes(email)) duplicateEmails.push(email); }
      else order.push(email);
      byEmail.set(email, row);
    } else {
      // No email at all (e.g. a name-only row) — kept, keyed by a synthetic unique key so it
      // doesn't collide with/overwrite real email-keyed rows; surfaced in review as its own row,
      // not silently dropped (the admin may still want to add an email inline before staging).
      const key = `__no-email-${order.length}__`;
      order.push(key);
      byEmail.set(key, row);
    }
  });

  return { rows: order.map(k => byEmail.get(k)), duplicateEmails, hasHeader };
}

// ── Store token matching ─────────────────────────────────────────────────────────────────────

// STORE_NAMES' own keys are the unpadded short loc (e.g. '3708'), the SAME convention
// buildLocationHierarchy/LocationSelector already use app-wide for this exact map -- never
// assume a fixed padding width here. `qsr_daily_activity`'s own loc IS zero-padded to 7 (see
// CLAUDE.md), but that is a different table's convention, not this map's.
function normLoc(l) {
  const s = String(l);
  const stripped = s.replace(/^0+/, '');
  return stripped || '0';
}

// Splits a loose Store(s) cell into tokens (comma/semicolon/pipe/slash separated) and resolves
// each against the real store list. 'all'/'all stores'/'*' anywhere in the cell short-circuits to
// scope:'all'. A numeric token is matched against `storeNames`' OWN keys (tried as-is, then with
// leading zeros stripped, then zero-padded to 7 -- so this works whether the caller's map is
// unpadded like STORE_NAMES or zero-padded like a raw DB table, without guessing which). A
// non-numeric token matches by store-NAME: exact (case-insensitive) first, then substring — but a
// substring match only counts when it names EXACTLY ONE store; an ambiguous token (matches 2+
// stores) is left unresolved rather than guessed, same discipline as resolveRoleId above.
export function resolveStoreTokens(raw, storeNames = {}) {
  const text = String(raw || '').trim();
  if (!text) return { scope: 'unresolved', locs: [] };
  if (/(^|\b)all(\b|$)|all stores|^\*$/i.test(text)) return { scope: 'all', locs: [] };
  const tokens = text.split(/[,;|/]+/).map(t => t.trim()).filter(Boolean);
  if (!tokens.length) return { scope: 'unresolved', locs: [] };
  const entries = Object.entries(storeNames);
  const locs = [];
  const unresolvedTokens = [];
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) {
      const stripped = normLoc(tok);
      const padded = tok.padStart(7, '0');
      if (storeNames[stripped] !== undefined) { locs.push(stripped); continue; }
      if (storeNames[tok] !== undefined) { locs.push(tok); continue; }
      if (storeNames[padded] !== undefined) { locs.push(padded); continue; }
      unresolvedTokens.push(tok);
      continue;
    }
    const lower = tok.toLowerCase();
    const exact = entries.find(([, nm]) => String(nm).toLowerCase() === lower);
    if (exact) { locs.push(exact[0]); continue; }
    const contains = entries.filter(([, nm]) => String(nm).toLowerCase().includes(lower));
    if (contains.length === 1) { locs.push(contains[0][0]); continue; }
    unresolvedTokens.push(tok);
  }
  const uniqueLocs = [...new Set(locs)];
  if (!uniqueLocs.length) return { scope: 'unresolved', locs: [], unresolvedTokens };
  return {
    scope: uniqueLocs.length === 1 ? 'own' : 'custom',
    locs: uniqueLocs,
    unresolvedTokens: unresolvedTokens.length ? unresolvedTokens : undefined,
  };
}

// storeScope ('own'|'all'|'custom') + the row's locs -> the actual accessibleLocs value to stage/
// write (null = unrestricted/all stores, matching stagePendingInvite's/profiles' own convention).
// 'own' always collapses to the single first loc (same meaning RosterInviteModal's "their own
// store" has — a single matched/selected store, not a district).
// `role` (2026-12-19): when given, 'all' goes through allStoresAccessFor -- NULL only for admin/owner,
// the explicit active-store list for everyone else (NULL means NO stores below admin/owner).
export function desiredLocsFor(storeScope, locs, role) {
  if (storeScope === 'all') return role === undefined ? null : allStoresAccessFor(role);
  if (storeScope === 'own') return (locs && locs.length) ? [locs[0]] : null;
  return (locs && locs.length) ? [...new Set(locs)] : []; // 'custom', explicitly empty when nothing picked
}

// ── Smart-default hints (nice-to-have — see this feature's spec: "an entirely acceptable
// baseline if smart-detection is too large a side quest") ──────────────────────────────────────
// Maps org_email_directory's roleHint vocabulary (parsers/index.js: 'operator'|'supervisor'|'gm'|
// 'directory_contact'|'manual_invite' — NOT DEFAULT_ROLES ids) to a position-tag suggestion only.
// Deliberately does NOT suggest a `role` from this hint: 'operator' means an Owner/Operator
// contact in the org structure workbook, which is often the highest-privilege person in the
// district — auto-granting a role from that would be exactly the kind of silent-privilege-
// assumption this codebase's RBAC rules warn against (CLAUDE.md: hasPermission fails closed, and
// an override design must preserve that direction of failure — the inverse mistake, silently
// granting MORE than intended, deserves the same caution). Role stays at the caller's own
// baseline default unless the CSV itself names one or the admin edits the cell.
export function positionTagHintFromRoleHint(roleHint) {
  if (roleHint === 'gm') return 'GM';
  if (roleHint === 'supervisor') return 'AS';
  if (roleHint === 'operator') return 'Owner';
  return '';
}

// ── Existing-person lookup maps ──────────────────────────────────────────────────────────────

// Normalizes raw `profiles` rows (snake_case, as every existing caller already loads them — see
// admin.js's UsersTab/time-off.js's loadTimeOffEligibleProfiles) into an email-keyed map of
// {id, role, accessibleLocs, positionTag}. Rows with no email are skipped (can't match by email).
export function buildProfileEmailMap(profiles = []) {
  const map = new Map();
  for (const p of profiles) {
    if (!p?.email) continue;
    map.set(String(p.email).toLowerCase(), {
      id: p.id, role: p.role ?? null, accessibleLocs: p.accessible_locs ?? null, positionTag: p.position_tag ?? null,
    });
  }
  return map;
}

// Normalizes loadPendingInvites()'s already-camelCase rows into the same email-keyed shape.
// Consumed rows (consumedAt set — the recipient already has a real profile) are excluded: that
// email is now a profiles-table match, not a pending_invites one, so buildProfileEmailMap is the
// one that should catch it (avoids matching the same person twice under two different reasons).
export function buildPendingEmailMap(pendingInvites = []) {
  const map = new Map();
  for (const p of pendingInvites) {
    if (!p?.email || p.consumedAt) continue;
    map.set(String(p.email).toLowerCase(), { role: p.role ?? null, accessibleLocs: p.accessibleLocs ?? null, positionTag: p.positionTag ?? null });
  }
  return map;
}

// ── Diffing ──────────────────────────────────────────────────────────────────────────────────

function roleLabel(id, roles = DEFAULT_ROLES) {
  if (!id) return '(unset — defaults to Manager)';
  return roles.find(r => r.id === id)?.label || id;
}
function locsLabel(locs, storeNames = {}) {
  if (isNoStoresScope(locs)) return 'No stores assigned yet';
  if (locs == null || !locs.length) return 'All stores';
  if (locs.length === 1) { const l = locs[0]; return storeNames[l] ?? storeNames[normLoc(l)] ?? l; }
  return `${locs.length} stores`;
}
// Compares two loc lists ignoring leading-zero padding -- see normLoc's own comment above on why
// a real existing profiles.accessible_locs row can legitimately be zero-padded (staged via a
// LifeLenz-roster invite, e.g. RosterInviteModal) OR unpadded (staged via admin.js's/this tool's
// own LocationSelector, which both run over STORE_NAMES' unpadded keys) for the SAME store — this
// tool's diff must never report a false "change" over that formatting difference alone.
function sameLocs(a, b) {
  const na = (a == null || !a.length) ? null : [...a].map(normLoc).sort();
  const nb = (b == null || !b.length) ? null : [...b].map(normLoc).sort();
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  return na.length === nb.length && na.every((v, i) => v === nb[i]);
}

// The one hard requirement in this feature's spec: computes the field-level diff between a bulk
// row's DESIRED values and an EXISTING person's (profile or still-pending invite) CURRENT ones.
// Scoped to exactly the three fields pending_invites/handle_new_user() and profiles both carry —
// role, accessibleLocs, positionTag (access_type/grant_admin/super_admin are a brand-new-signup-
// only concern per that schema file's own header, not something this bulk tool re-applies to an
// already-existing person). Returns [] when nothing would change — the "Existing — no changes"
// case the spec says needs no acknowledgment.
export function diffAgainstExisting(desired, existing, { storeNames } = {}) {
  if (!existing) return [];
  const diffs = [];
  if (desired.role && desired.role !== (existing.role || null)) {
    diffs.push({ field: 'role', label: 'Role', from: roleLabel(existing.role), to: roleLabel(desired.role) });
  }
  if (!sameLocs(desired.accessibleLocs, existing.accessibleLocs)) {
    diffs.push({ field: 'accessibleLocs', label: 'Store scope', from: locsLabel(existing.accessibleLocs, storeNames), to: locsLabel(desired.accessibleLocs, storeNames) });
  }
  const existingTag = existing.positionTag || '';
  const desiredTag = desired.positionTag || '';
  if (desiredTag !== existingTag && (desiredTag || existingTag)) {
    diffs.push({ field: 'positionTag', label: 'Position tag', from: existingTag || '(none)', to: desiredTag || '(none)' });
  }
  return diffs;
}

// ── Per-row seeding ──────────────────────────────────────────────────────────────────────────

// Classifies one parsed CSV row against the existing-person maps and seeds its initial editable
// state. The seeding rule that keeps diffs meaningful rather than noisy: for an EXISTING match,
// any field the CSV left blank is seeded from the EXISTING value (so an admin who bulk-imports a
// file with no Role column never sees every current GM/DO/etc. flagged as "changing to Manager"
// — only a field the CSV (or the admin, afterward, in the table) actually specifies produces a
// diff). For a genuinely NEW row, blanks fall back to this feature's documented baseline default
// (role: 'manager', access_type: 'timeoff_only', no tag) — never the existing person's values,
// since there isn't one.
export function classifySeedRow(csvRow, { profilesByEmail, pendingByEmail, orgDirectoryByEmail, storeNames } = {}) {
  const email = String(csvRow.email || '').toLowerCase();
  const profile = email ? profilesByEmail?.get(email) : null;
  const pending = (!profile && email) ? pendingByEmail?.get(email) : null;
  const existing = profile || pending || null;
  const matchType = profile ? 'profile' : pending ? 'pending' : 'new';

  const csvRole = resolveRoleId(csvRow.roleRaw);
  const storeMatch = resolveStoreTokens(csvRow.storeRaw, storeNames);
  const directoryHint = email ? orgDirectoryByEmail?.get(email) : null;

  let role, positionTag, storeScope, locs;
  if (existing) {
    role = csvRole || existing.role || 'manager';
    positionTag = csvRow.positionTagRaw || existing.positionTag || '';
    if (storeMatch.scope !== 'unresolved') { storeScope = storeMatch.scope; locs = storeMatch.locs; }
    else {
      locs = existing.accessibleLocs;
      storeScope = (locs == null || !locs.length) ? 'all' : (locs.length === 1 ? 'own' : 'custom');
    }
  } else {
    role = csvRole || 'manager';
    positionTag = csvRow.positionTagRaw || positionTagHintFromRoleHint(directoryHint?.roleHint) || '';
    storeScope = storeMatch.scope === 'unresolved' ? 'custom' : storeMatch.scope;
    locs = storeMatch.locs;
  }

  // 'timeoff_only' stays the default when the CSV carries no recognizable Account Access value
  // (blank column, or unrecognized text) -- unchanged behavior from before the CSV template added
  // this column, since this tool was built for exactly that audience (Time-Off-only office/
  // maintenance/IT onboarding). A real 'full'/'timeoff_only' CSV value now overrides it per row.
  const accessType = resolveAccessType(csvRow.accessTypeRaw) || 'timeoff_only';

  return {
    name: csvRow.name || '', email,
    role, positionTag, storeScope, locs: locs || [],
    accessType,
    matchType, existing,
    unresolvedStoreTokens: storeMatch.unresolvedTokens || null,
  };
}

// Live diff for a row object as classifySeedRow (and the table's own edits) produce/update it —
// called on every render so an admin's own edits immediately update the "N changes" count.
export function liveDiffForRow(row, storeNames) {
  if (!row.existing) return [];
  const desired = { role: row.role, accessibleLocs: desiredLocsFor(row.storeScope, row.locs, row.role), positionTag: row.positionTag };
  return diffAgainstExisting(desired, row.existing, { storeNames });
}

// ── Downloadable CSV template (owner ask, 2026-12-09; layout changed 2026-12-19) ───────────────
// A plain {headers, rows} shape so the caller (bulk-import.js) can hand it straight to the same
// exportReportCSV() every other CSV download in this app already uses.
// 2026-12-19, owner ask: the template is now the owner's own 14-column staging layout, BLANK (no
// example rows), so it can be filled in for the Time Off go-live without deleting sample people
// first. The first six headers are the ones detectColumns/HEADER_ALIASES already recognize; the
// other eight (home store, three approvers, job code/title, hire date, two 2027 overrides) are
// read by the staging load for approvers and balances, not by this importer, which ignores
// headers it does not know. Nothing here imports anything.
export const INVITE_TEMPLATE_HEADERS = [
  'Name', 'Email', 'Role', 'Position Tag', 'Store(s)', 'Account Access',
  'Home Store', 'First Email Approver', 'Second Email Approver', 'Third Email Approver',
  'Job Code or Job Title', 'Hire Date', '2027 PTO Override', '2027 Vacation Override',
];
export function buildInviteCsvTemplateRows() {
  return { headers: [...INVITE_TEMPLATE_HEADERS], rows: [] };
}

// ── Time Off staging layout detection (2026-12-19) ─────────────────────────────────────────────
// Kept here (small, already loaded with Bulk Import) so detecting the owner's staging sheet does not pull
// the staging engine into the eager bundle; engine/timeoff-staging.js imports these.
// ── Columns ─────────────────────────────────────────────────────────────────────────────────────
// Matched after normHeader (lowercase, non-alphanumerics to single spaces): "Store(s)" -> "store s".
// "2027 Vacation Overide" is the owner's own spelling and is accepted on purpose.
export const STAGING_COLUMNS = {
  name: ['name', 'full name', 'employee name', 'employee'],
  email: ['email', 'e mail', 'email address'],
  role: ['role'],
  positionTag: ['position tag', 'position'],
  stores: ['store s', 'stores', 'store', 'accessible stores'],
  access: ['account access', 'access type', 'access'],
  homeStore: ['home store', 'home location', 'home'],
  approver1: ['first email approver', 'first approver', '1st approver', 'approver 1', 'primary approver'],
  approver2: ['second email approver', 'second approver', '2nd approver', 'approver 2', 'secondary approver'],
  approver3: ['third email approver', 'third approver', '3rd approver', 'approver 3'],
  jobCode: ['job code or job title', 'job code', 'job title', 'job code title'],
  hireDate: ['hire date', 'date of hire', 'hired'],
  ptoOverride: ['2027 pto override', '2027 pto overide', 'pto override', 'pto overide'],
  vacationOverride: ['2027 vacation override', '2027 vacation overide', 'vacation override', 'vacation overide'],
};
// Columns that only the staging layout has. A sheet carrying any of them is a staging sheet.
const STAGING_ONLY = ['homeStore', 'approver1', 'approver2', 'approver3', 'ptoOverride', 'vacationOverride', 'hireDate'];

export function detectStagingColumns(headerRow) {
  const norm = (headerRow || []).map(normHeader);
  const out = {};
  for (const [field, aliases] of Object.entries(STAGING_COLUMNS)) {
    out[field] = -1;
    for (const a of aliases) { const i = norm.indexOf(a); if (i >= 0) { out[field] = i; break; } }
  }
  return out;
}

export function isStagingSheet(text) {
  const lines = parseCsvLines(text);
  if (!lines.length) return false;
  const cols = detectStagingColumns(lines[0]);
  return STAGING_ONLY.some(f => cols[f] >= 0);
}

