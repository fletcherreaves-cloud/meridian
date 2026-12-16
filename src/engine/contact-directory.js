// @ts-nocheck
// src/engine/contact-directory.js — the owner's real GM/supervisor/operator/above-store names
// and emails, plus the scope-based email-routing logic (getReportRecipients) that reads them.
//
// Extracted out of src/features/morning-brief.js (2026-10-29) so a plain Node script
// (scripts/lib/eom-digest-notify.mjs) can import this data directly. morning-brief.js contains
// JSX (MorningBriefPanel) in the same file as this data always lived in, and a raw `node
// script.mjs` run has no JSX transform — importing morning-brief.js itself from a Node script
// would fail on the JSX syntax even though the specific exports needed here (CONTACTS,
// STORE_STAFF, getReportRecipients, ...) are themselves plain JS. This file is the plain-JS-only
// home for them; morning-brief.js now imports + re-exports the same names so every existing
// browser-side caller (pipeline.js, management.js, App.js) needs no changes at all — same
// pattern this project already used for SAGE's cross-boundary modules (paginate.js,
// daily-activity-agg.js, staffing-presence.js): one shared module, two runtimes.
//
// Behavior is byte-for-byte unchanged from what lived in morning-brief.js — this is a move, not
// a rewrite.
//
// ⚠️ 2026-12-15 (owner-approved security change — this repo is PUBLIC): the real GM / supervisor /
// operator / above-store EMAIL ADDRESSES no longer live in this file. The roster of NAMES and the
// routing logic stay (names are the join keys the rest of the app already uses: supervisorGroups,
// operators, GM assignments), but every email field below ships EMPTY and is filled at runtime
// from the admin-only Supabase table `org_contact_directory`
// (supabase/schema-org-contact-directory-2026-12-15.sql, seeded by
// scripts/seed-org-contact-directory.mjs from a local git-ignored JSON file):
//   * Node scripts (EOM digest etc.): service role, via loadContactDirectory(supabase) — called
//     from scripts/lib/eom-digest-notify.mjs's recipientsFor().
//   * Browser: the signed-in user's own session, ONLY for the admin/owner roles RLS lets read the
//     table (App.js, after the profile role resolves). Every other role keeps working exactly as
//     before except that addresses are absent (tooltips, the digest-recipients preview).
// EMPTY IS NEVER SILENT: an unseeded / unreachable / role-restricted directory leaves emails blank,
// getReportRecipients()/resolveDigestRecipients() drop blank entries (never return ['']), and
// contactDirectoryHealth() reports exactly why so every consumer can surface it (the digest
// scripts log it as an ::error:: and exit non-zero; the EOM digest modal shows a banner).
// There is deliberately NO fallback list of addresses in code or in org_email_directory (that table
// is world-readable by policy and its contents are not guaranteed to hold these people).
import { latestEffective } from '../constants.js';
import { businessDate } from '../utils/date.js';

export const CONTACTS = {
  aboveStore: [
    { name: 'Molly Mcgill', email: '', role: 'Above Store' },
    { name: 'Hugh Bonner', email: '', role: 'Above Store' },
    // The owner's own entry must be the address actually registered on the Resend account
    // (resend-notify.mjs's EMAIL_TO), NOT a work-domain address -- confirmed 2026-10-29. Resend's
    // shared sandbox sender can only deliver to that exact address, so the seeded
    // value has to match it byte-for-byte or the EOM digest's one working delivery -- the copy the
    // owner's own copy/paste stopgap depends on -- silently 403s like every other recipient did.
    { name: 'Fletcher Reaves', email: '', role: 'Above Store' },
  ],
  operators: {
    'Ryan Thorley': { emails: [], org: 'MCDOK/EA' },
    'Gary Mornhinweg': { emails: [], org: 'MCDOK' },
    'Rick/Kathy Thorley': { emails: [], org: 'MCDOK' },
    'Jacob Thorley': { emails: [], org: 'Emerald Arches' },
  },
  supervisors: {
    'Robert Spencer': { email: '' },
    'Krystiana Langford': { email: '' },
    'Ashley Podraza': { email: '' },
    'Steven Vaughn': { email: '' },
    'Amanda Estrada': { email: '' },
    'Brad Denley': { email: '' },
    // FL patch supervisor (Chipley/Defuniak/Bonifay/Mossy Head) -- confirmed by the owner
    // 2026-10-29, closing the gap PR #1571 flagged (her patch's digests previously had no
    // supervisor to resolve at all).
    'Mary Ratliff': { email: '' },
  },
};

// ── Contact registry: Supabase-with-constants-fallback (Track-B onboarding plumbing) ──
// CONTACTS/STORE_STAFF above are this owner's real GM/supervisor/operator names+emails —
// a future tenant's own people live in org_config key 'contact_registry' and are mutated
// IN PLACE onto these same exported objects at login sync (App.js, mirroring the
// setLiveStoreNames pattern in constants.js), so no consumer code needs to change. No row
// for this owner = identical behavior.
export function setLiveStoreStaff(staff) {
  if (staff && typeof staff === 'object' && Object.keys(staff).length) Object.assign(STORE_STAFF, staff);
}
export function setLiveContacts(contacts) {
  if (!contacts || typeof contacts !== 'object') return;
  if (Array.isArray(contacts.aboveStore) && contacts.aboveStore.length) CONTACTS.aboveStore = contacts.aboveStore;
  if (contacts.operators && typeof contacts.operators === 'object') Object.assign(CONTACTS.operators, contacts.operators);
  if (contacts.supervisors && typeof contacts.supervisors === 'object') Object.assign(CONTACTS.supervisors, contacts.supervisors);
}

// ── Directory loader: org_contact_directory -> the in-memory CONTACTS / STORE_STAFF above ───────
// Row shape (one row per (kind, key); see supabase/schema-org-contact-directory-2026-12-15.sql):
//   { kind: 'above_store'|'operator'|'supervisor'|'gm', key, name, org, role, emails: string[] }
//   above_store/operator/supervisor: key = the person's name (the SAME key CONTACTS already uses);
//   gm: key = the store's unpadded loc (the SAME key STORE_STAFF already uses), name = the GM.
// applyContactDirectoryRows() is pure + synchronous (no DB), so tests and both runtimes share it.
const _isEmail = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+$/.test(e.trim());
const _cleanEmails = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).map(e => String(e).trim()).filter(_isEmail);
const _sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const _uniq = (list) => [...new Set(list.filter(e => typeof e === 'string' && e.trim()))];

const _dirStatus = { state: 'unloaded', rows: 0, error: null, loadedAt: null };
const _dirListeners = new Set();
const _notifyDir = () => { for (const fn of [..._dirListeners]) { try { fn(); } catch { /* a bad listener must not break loading */ } } };
// useEffect-friendly subscription (eom-dashboard.js re-resolves its recipients preview when the
// directory finishes loading AFTER the panel first rendered). Returns the unsubscribe function.
export function subscribeContactDirectory(fn) { _dirListeners.add(fn); return () => _dirListeners.delete(fn); }

export function applyContactDirectoryRows(rows) {
  let applied = 0, skipped = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const emails = _cleanEmails(r?.emails);
    if (!r || !r.kind || !r.key || !emails.length) { skipped++; continue; }
    if (r.kind === 'above_store') {
      const hit = CONTACTS.aboveStore.find(c => _sameName(c.name, r.key));
      if (hit) hit.email = emails[0];
      else CONTACTS.aboveStore.push({ name: r.name || r.key, email: emails[0], role: r.role || 'Above Store' });
    } else if (r.kind === 'operator') {
      const hit = CONTACTS.operators[r.key];
      if (hit) hit.emails = emails;
      else CONTACTS.operators[r.key] = { emails, org: r.org || '' };
    } else if (r.kind === 'supervisor') {
      CONTACTS.supervisors[r.key] = { ...(CONTACTS.supervisors[r.key] || {}), email: emails[0] };
    } else if (r.kind === 'gm') {
      // FILL-ONLY and only for the SAME person: a live GM-assignments timeline (setLiveGmAssignments)
      // may already have put a different GM in this store, and that person must never inherit the
      // previous GM's address from a flat table.
      const loc = String(parseInt(r.key, 10));
      const cur = STORE_STAFF[loc];
      if (!cur) STORE_STAFF[loc] = { gm: r.name || '', gmEmail: emails[0] };
      else if (!cur.gmEmail && (!cur.gm || _sameName(cur.gm, r.name))) STORE_STAFF[loc] = { ...cur, gmEmail: emails[0] };
      else { skipped++; continue; }
    } else { skipped++; continue; }
    applied++;
  }
  return { applied, skipped };
}

// What is actually in memory right now (counts only -- never the addresses themselves), whichever
// path put it there (the table, the legacy org_config 'contact_registry' overlay, a live GM timeline).
export function contactDirectoryCoverage() {
  const missing = [];
  let have = 0, expected = 0;
  const check = (label, v) => { expected++; (typeof v === 'string' ? v.trim() : v) ? have++ : missing.push(label); };
  for (const c of CONTACTS.aboveStore) check(`above_store:${c.name}`, c.email);
  for (const [n, o] of Object.entries(CONTACTS.operators)) check(`operator:${n}`, (o.emails || []).find(Boolean));
  for (const [n, o] of Object.entries(CONTACTS.supervisors)) check(`supervisor:${n}`, o.email);
  for (const [loc, st] of Object.entries(STORE_STAFF)) if (st?.gm) check(`gm:${loc}`, st.gmEmail);
  return { have, expected, missing };
}

export function contactDirectoryStatus() { return { ..._dirStatus }; }

// The one answer every consumer asks. ok = at least one above-store (owner/leadership) address is
// present; complete = no roster entry is missing an address. state explains an unhealthy answer:
//   'unloaded'   -- nothing tried to load the table (and nothing else filled emails)
//   'no-client'  -- no Supabase client/credentials in this runtime
//   'restricted' -- browser role that RLS does not let read the table (by design, not a fault)
//   'empty'      -- table readable but 0 rows: it has not been seeded
//   'error'      -- the read failed (DB down, table missing, RLS misconfigured)
//   'loaded'     -- rows applied
export function contactDirectoryHealth() {
  const cov = contactDirectoryCoverage();
  const aboveHave = CONTACTS.aboveStore.some(c => c.email);
  const ok = aboveHave && cov.have > 0;
  const complete = ok && cov.missing.length === 0;
  let message;
  if (complete) message = `Contact directory complete (${cov.have}/${cov.expected} roster entries have an address).`;
  else if (ok) message = `Contact directory INCOMPLETE: ${cov.missing.length}/${cov.expected} roster entries have no address (${cov.missing.slice(0, 8).join(', ')}${cov.missing.length > 8 ? ', ...' : ''}).`;
  else {
    const why = {
      unloaded: 'nothing loaded it', 'no-client': 'no Supabase credentials in this runtime',
      restricted: 'this role is not allowed to read it (Admin/Owner only)',
      empty: 'the table is empty -- run scripts/seed-org-contact-directory.mjs',
      error: `the read failed (${_dirStatus.error || 'unknown error'})`, loaded: 'rows loaded but none carried a usable address',
    }[_dirStatus.state] || _dirStatus.state;
    message = `Contact directory UNAVAILABLE: ${why}. Digest recipient lists will be EMPTY.`;
  }
  return { ok, complete, state: _dirStatus.state, have: cov.have, expected: cov.expected, missing: cov.missing, message };
}

// Never throws. `client` = a supabase-js client (service role in scripts, the user's session in the
// browser). `role`, when given, short-circuits to 'restricted' for any role RLS will not serve
// (saves a pointless request and tells the UI WHY the list is blank instead of looking empty).
export async function loadContactDirectory(client, { role } = {}) {
  const set = (patch) => { Object.assign(_dirStatus, patch, { loadedAt: new Date().toISOString() }); _notifyDir(); return contactDirectoryStatus(); };
  if (role && role !== 'admin' && role !== 'owner') return set({ state: 'restricted', rows: 0, error: null });
  if (!client) return set({ state: 'no-client', rows: 0, error: null });
  try {
    const { data, error } = await client.from('org_contact_directory').select('kind,key,name,org,role,emails');
    if (error) return set({ state: 'error', rows: 0, error: String(error.message || error.code || 'read failed') });
    if (!data || !data.length) return set({ state: 'empty', rows: 0, error: null });
    applyContactDirectoryRows(data);
    return set({ state: 'loaded', rows: data.length, error: null });
  } catch (e) {
    return set({ state: 'error', rows: 0, error: String(e?.message || e) });
  }
}

// Script-side convenience: a no-op when emails are already in memory (a test or an earlier call
// applied them), otherwise one load. Callers then check contactDirectoryHealth().
export async function ensureContactDirectory(client) {
  if (contactDirectoryHealth().ok) return contactDirectoryStatus();
  return loadContactDirectory(client);
}

// Email routing for reports
export function getReportRecipients(scope, stores, settings) {
  const above = CONTACTS.aboveStore.map(c => c.email);
  const allOps = Object.values(CONTACTS.operators).flatMap(o => o.emails);
  if (scope === 'all') return _uniq([...above, ...allOps]);
  if (scope === 'MCDOK') {
    const ops = Object.values(CONTACTS.operators).filter(o => o.org === 'MCDOK').flatMap(o => o.emails);
    return _uniq([...above, ...ops]);
  }
  if (scope === 'Emerald Arches') {
    const ops = Object.values(CONTACTS.operators).filter(o => o.org === 'Emerald Arches').flatMap(o => o.emails);
    return _uniq([...above, ...ops]);
  }
  if (scope === 'patch' && stores.length) {
    const supName = stores[0].sup;
    const supEmail = supName ? CONTACTS.supervisors[supName]?.email : '';
    const opEmails = stores.flatMap(s => {
      const op = Object.entries(CONTACTS.operators).find(([k]) => k === s.operator || k.replace(' (EA)', '') === s.operator);
      return op ? op[1].emails : [];
    });
    return _uniq([...above, ...(supEmail ? [supEmail] : []), ...opEmails]);
  }
  if (scope === 'store' && stores.length) {
    const s = stores[0];
    const gmEmail = s.gmEmail ? [s.gmEmail] : [];
    const supEmail = s.supEmail ? [s.supEmail] : [];
    return _uniq([...gmEmail, ...supEmail, ...above]);
  }
  return _uniq(above);
}

// resolveDigestRecipients(level, groupKey, stores) — the EOM digest's own per-(level,group)
// role-based + GM routing (owner req 2026-10-29: "if I wanted to resend a digest report to just
// one location" + the follow-up "make the pre-determined email group selectable... unselect that
// person"). Extracted out of scripts/lib/eom-digest-notify.mjs's recipientsFor() so the EOM
// Dashboard panel (browser) can compute the SAME resolved list recipientsFor() would, to show a
// checkable recipients list BEFORE sending -- recipientsFor() itself stays Node-only (it layers
// the opt-in-subscribers DB read, email_digest_subscriptions, on top of this), but everything
// this function touches (getReportRecipients/STORE_STAFF/CONTACTS above) was already browser-safe.
// Pure, synchronous, no DB -- intentionally does NOT include opt-in subscribers (those are a
// separate, self-service list; this function is only the automatic routing a viewer can see and
// choose to exclude from one send).
export function resolveDigestRecipients(level, groupKey, stores = []) {
  let roleBased;
  if (level === 'store' && stores.length) {
    roleBased = getReportRecipients('patch', stores.map(s => ({ ...s, sup: s.patch })), {});
  } else if (level === 'patch' && stores.length) {
    roleBased = getReportRecipients('patch', stores.map(s => ({ ...s, sup: groupKey })), {});
  } else if (level === 'org') {
    const scope = groupKey === 'mcdok' ? 'MCDOK' : groupKey === 'emerald' ? 'Emerald Arches' : null;
    roleBased = scope ? getReportRecipients(scope, [], {}) : getReportRecipients('all', [], {});
  } else if (level === 'operator') {
    const opEmails = CONTACTS.operators[groupKey]?.emails || [];
    roleBased = _uniq([...opEmails, ...CONTACTS.aboveStore.map(c => c.email)]);
  } else {
    // 'district' (one group, everyone) and any unrecognized level -- district-wide leadership.
    roleBased = getReportRecipients('all', [], {});
  }
  const gmEmails = stores
    .map(s => STORE_STAFF[String(parseInt(s.loc, 10))]?.gmEmail)
    .filter(Boolean);
  return [...new Set([...roleBased, ...gmEmails])];
}

// #363 — sup/supEmail dropped (were a frozen loc->supervisor-name literal, the same class of
// staleness bug SUPERVISOR_PATCHES had above — this table's copy happened to still agree
// with the live org, but nothing kept it that way). pipeline.js resolves sup/supEmail LIVE
// via whoRan + CONTACTS.supervisors now, so gm/gmEmail (person data that doesn't move with
// org reassignments) is all this table carries.
export const STORE_STAFF = {
  '3708': { gm: 'Cinthya Armedariz', gmEmail: '' },
  '5183': { gm: 'Mukarram Norman', gmEmail: '' },
  '5985': { gm: 'Stacey Hyatt', gmEmail: '' },
  '6972': { gm: 'Nick Rice', gmEmail: '' },
  '10422': { gm: 'Ashleyh Hegwer', gmEmail: '' },
  '10915': { gm: 'Caleb Nunnelley', gmEmail: '' },
  '11657': { gm: 'Jessie Hiatt', gmEmail: '' },
  '13113': { gm: 'Chris Abbey', gmEmail: '' },
  '18213': { gm: 'Cora Bahling', gmEmail: '' },
  '20475': { gm: 'Derek McGirt', gmEmail: '' },
  '24471': { gm: 'Mystykal Abbey', gmEmail: '' },
  '29760': { gm: 'Heather Danforth', gmEmail: '' },
  '31357': { gm: 'Brady Giambaresi', gmEmail: '' },
  '32525': { gm: 'Aliyah Richardson', gmEmail: '' },
  '33109': { gm: 'Rey Araiz', gmEmail: '' },
  '33222': { gm: 'Carol Escusa', gmEmail: '' },
  '33704': { gm: 'Candy Barksdale', gmEmail: '' },
  '34222': { gm: 'Hunter McKee', gmEmail: '' },
  '35064': { gm: 'Lynsey Yahola', gmEmail: '' },
  // ZüKarr Eaves promoted to Supervisor (Ardmore-Broadway/NEC Cooper/Tishomingo patch),
  // effective 2026-10-05 -- see src/constants.js DEF_SETTINGS.supervisorGroups and the live
  // orgAssignments reassignment of the same date. Sabrina Turner is the new GM here.
  '43380': { gm: 'Sabrina Turner', gmEmail: '' },
  '6178': { gm: 'Janet Jeter', gmEmail: '' },
  '6838': { gm: 'Stephanie Harris', gmEmail: '' },
  // Melissa Hagerman is the real, current GM as of the owner's 2026-10-14 org-chart correction
  // (confirmed against a re-uploaded, corrected workbook) -- Harlee Yates moved on/transferred.
  '10034': { gm: 'Melissa Hagerman', gmEmail: '' },
  '35242': { gm: 'Michele Nixon', gmEmail: '' },
  '37566': { gm: 'Debra Herndon', gmEmail: '' },
  '38609': { gm: 'Christina Bencokzy', gmEmail: '' },
  '43701': { gm: 'Shannon Hardin', gmEmail: '' },
};

// ── GM assignments: effective-dated timeline (2026-10-06 follow-up to the Supervisor one) ────
// STORE_STAFF above is a flat "current" snapshot -- swapping a GM (like Tishomingo's
// ZüKarr Eaves -> Sabrina Turner) just overwrote the name with no record of who held it before
// or when the change took effect. This mirrors constants.js's orgAssignments()/whoRan() pattern
// for Supervisor exactly, reusing the SAME "latest start ≤ date wins" primitive
// (latestEffective(), constants.js) rather than a second copy of that tie-break loop: a row is
// { loc, gm, gmEmail, start }, '' start = since-always, a later row's start implicitly ends the
// prior one. The flat STORE_STAFF table is the seed/default (same role DEF_SETTINGS.
// supervisorGroups plays for orgAssignments); the live timeline lives in app settings
// (settings.gmAssignments, org_config 'app_settings', same blob orgAssignments already lives
// in) and management.js's GmAssignmentsEditor writes to it + logs to org_assignment_audit
// (assignment_type:'gm') exactly like SupervisorAssignmentsEditor does.
export function seedGmAssignmentsFromStaff(staff) {
  const out = [];
  for (const [loc, s] of Object.entries(staff || {})) {
    if (s?.gm) out.push({ loc: String(parseInt(loc, 10)), gm: s.gm, gmEmail: s.gmEmail || '', start: '' });
  }
  return out;
}
let _liveGmAssignments = null;
// Sets the live timeline AND mutates STORE_STAFF in place to today's resolved gm/gmEmail per
// loc -- the SAME "sync a live singleton onto the existing flat table" technique
// setLiveStoreStaff() above already uses for the (currently unused, future-tenant)
// contact_registry overlay, so every existing STORE_STAFF[loc].gm/.gmEmail reader (pipeline.js,
// getReportRecipients above, etc.) sees the current holder with no call-site changes, while
// whoIsGM()/gmAssignments() stay available for anyone who needs the FULL history or an
// as-of-a-past-date answer.
export function setLiveGmAssignments(list) {
  if (!Array.isArray(list) || !list.length) return;
  _liveGmAssignments = list;
  // businessDate(), not new Date().toISOString().slice(0,10) -- the UTC calendar day is already
  // tomorrow for a US timezone past 6pm CST/7pm CDT, which would misattribute the CURRENT GM for
  // a store whose GM transition takes effect "today" (same bug class as the Daypart Pace fix,
  // 2026-11-12).
  const today = businessDate();
  const current = {};
  for (const loc of [...new Set(list.map(a => String(parseInt(a.loc, 10))))]) {
    const rec = whoIsGM(loc, today, list);
    if (rec) {
      // A live row with no email of its own used to blank the flat table's address. Addresses now
      // arrive from org_contact_directory (fill-only, same-person -- applyContactDirectoryRows), so
      // keep an address already on file for the SAME GM rather than erasing it just because the
      // timeline row never carried one; a DIFFERENT GM never inherits it.
      const prev = STORE_STAFF[loc] || {};
      const kept = (!rec.gmEmail && prev.gmEmail && _sameName(prev.gm, rec.gm)) ? prev.gmEmail : '';
      current[loc] = { ...prev, gm: rec.gm, gmEmail: rec.gmEmail || kept };
    }
  }
  if (Object.keys(current).length) Object.assign(STORE_STAFF, current);
}
export function gmAssignments() {
  if (_liveGmAssignments && _liveGmAssignments.length) return _liveGmAssignments;
  return seedGmAssignmentsFromStaff(STORE_STAFF);
}
// GM (+ email) of a store as-of a date -- same precedence rule as constants.js's whoRan(),
// via the shared latestEffective() primitive. Returns {gm, gmEmail} or null.
export function whoIsGM(loc, date, list) {
  return latestEffective(loc, date, list || gmAssignments(), a => ({ gm: a.gm, gmEmail: a.gmEmail || '' }));
}
