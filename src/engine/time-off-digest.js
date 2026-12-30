// @ts-nocheck
// Weekly Time Off coverage digest -- pure logic (owner, 2026-12-21: "send a short weekly coverage digest to each GM
// (pending requests, who's off next week, low balances), so approvals don't stall" + "probably should roll ups to above
// gms as well so everyone who needs to know has the info they need"; emailed by default with an opt-out; Monday 8am
// Central). Design + defaults: memory/plan-timeoff-weekly-digests-2026-12-22.md.
//
// Caller: scripts/timeoff-coverage-digest.mjs (does every read and send). Nothing here does I/O; every function takes
// plain camelCase rows and a `now`, so the whole digest is unit-testable.
//
// WHO GETS ONE
//   A signed-up profile (not disabled, merged or a test login) whose role is in DIGEST_ROLES, scoped to the stores in
//   its profiles.accessible_locs -- the SAME field public.my_locs() scopes every Time Off table by, so a digest never
//   shows a store the person can't open in the app. Office (99999) and stores in states Time Off is switched off for
//   (time_off_policies.enabled_states) are left out. One store in scope -> the store digest; more than one -> one
//   roll-up email over all of them, worst spots first, never one email per store. Anyone else (admin/owner, office
//   staff) gets one only when picked in Time Off > Communications > Settings (extraIds): every enabled store for
//   admin/owner and Time Off super admins (allStoreIds), their own accessible_locs otherwise.
//   Opt-out: user_settings 'timeoff_notif_prefs'.coverageEmail === false. Anything else (no row, never saved, key
//   missing) counts as ON -- same "only an explicit false opts out" rule send-push applies to push/email.
//
// WHAT IS IN IT (per store)
//   - Pending requests, oldest first, flagged "waiting on you" when the request's ACTIVE approval step
//     (step_order = current_step) names the recipient; the rest show who they are waiting on. The recipient's own
//     requests are left out (nobody approves their own).
//   - Approved time off this week and next (Monday-Sunday, Chicago calendar).
//   - Overlap warnings: overlappingAbsencesReport (src/engine/time-off.js), the same 2+-people-off-on-one-day rule
//     Reports > Overlapping Absences uses, over the same two weeks.
//   - Low balances: under lowBalanceDays left (Communications > Settings; default LOW_BALANCE_DAYS, 0 = never listed).
//
// "NOTHING TO REPORT" (default: skip). A digest is sent only when at least one store has a pending request, someone
// off this week or next, or an overlap. Low balances ride along but never trigger a send on their own: once someone
// has used their year's PTO they stay "low" every week, and a weekly email repeating the same names would teach
// people to ignore it. sendAllClear:true sends a one-line "all clear" instead of skipping.

import {
  overlappingAbsencesReport, availableDays, timeOffCurrentYear, fmtDaysAmount, isSyntheticLifelenzEmail,
} from './time-off.js';
import { chicagoHour, normEmail, DAY_MS, HOUR_MS } from './time-off-comms.js';
import { unpadLoc, OFFICE_LOC, INV_ORG_COORDS } from '../constants.js';
import { realLocs } from './accessible-locs.js';
import { timeOffEmailShell, emailButton } from '../../supabase/functions/_shared/invite-email.js';
import { isExemptOwner } from './time-off-grants.js';

// "Low" = under this many days of PTO or of vacation left for the current Time Off year. The default; the live value is
// time_off_comm_settings.low_balance_days (owner, 2026-12-22: "make it configurable in settings"). Only a bucket the person actually HAS (granted + carried + adjusted > 0)
// can be low: someone who was never granted vacation is not "out of vacation".
export const LOW_BALANCE_DAYS = 1;
export const MAX_LOW_BALANCE_DAYS = 30;
export const LOW_BALANCE_BUCKETS = ['vacation', 'pto'];
// A saved or typed value -> a usable threshold (0-30, one decimal); blank or junk -> the default.
export function normalizeLowBalanceDays(v) {
  if (v === null || v === undefined || String(v).trim() === '') return LOW_BALANCE_DAYS;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(MAX_LOW_BALANCE_DAYS, Math.max(0, n)) * 10) / 10 : LOW_BALANCE_DAYS;
}
// A request waiting this long is called out ("waiting over 3 days") and ranks its store first in a roll-up. Same 72h
// line Reports > Manager Response Time uses for a slow decision (managerResponseTimeReport's slowHoursThreshold).
export const STALE_PENDING_HOURS = 72;
const STALE_LABEL = `over ${STALE_PENDING_HOURS / 24} days`;
// Store roles get the store digest; above-store roles the roll-up (decided by how many stores are in scope, not by
// role, so an Area Supervisor with one store gets the simpler store email).
export const DIGEST_ROLES = ['gm', 'area_supervisor', 'om', 'do', 'vp'];
export const DIGEST_ADMIN_ROLES = ['admin', 'owner'];
// The prefs key the Time Off profile screen saves the "Weekly coverage email" toggle under.
export const COVERAGE_EMAIL_PREF = 'coverageEmail';
export const DIGEST_RESEND_GAP_MS = 6 * DAY_MS; // never two digests to one person within 6 days
export const DIGEST_MAX_ROWS = 25;

const BUCKET_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid', holiday: 'Holiday' };
export const bucketLabel = (b) => BUCKET_LABEL[b] || b || 'Time off';

// Does this role get a weekly coverage email on its own? (The profile screen shows the toggle only when it does.)
// An owner set up as VP (Position Tag Owner or Operator) is left out, the same as the owner role.
export function receivesCoverageDigest(role, positionTag = null) { return DIGEST_ROLES.includes(role) && !isExemptOwner({ role, positionTag }); }
export function coverageEmailOn(prefs) { return !(prefs && prefs[COVERAGE_EMAIL_PREF] === false); }

// ── Chicago calendar ────────────────────────────────────────────────────────────────────────────
const nowMs = (now) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now());
// YYYY-MM-DD in Chicago. formatToParts (not a locale's whole-date string) so the output can't change with the runtime's
// ICU version -- the Node 20 vs 22 trap CLAUDE.md records.
export function chicagoDateKey(now) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(nowMs(now)));
  const get = t => parts.find(p => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function addDaysKey(dk, n) {
  const d = new Date(`${dk}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dowOf = (dk) => new Date(`${dk}T00:00:00Z`).getUTCDay(); // 0 = Sunday
// This week = the Monday-Sunday containing today (Chicago); next week = the one after.
export function digestWeeks(now) {
  const today = chicagoDateKey(now);
  const thisMon = addDaysKey(today, -((dowOf(today) + 6) % 7));
  return {
    today,
    thisWeek: { from: thisMon, to: addDaysKey(thisMon, 6) },
    nextWeek: { from: addDaysKey(thisMon, 7), to: addDaysKey(thisMon, 13) },
  };
}
// Monday, in the 8 o'clock Chicago window. The workflow fires at both candidate UTC hours (13:xx and 14:xx); this keeps
// whichever lands at 8-something Chicago time (8-10 to tolerate a late GitHub start), so daylight saving needs no cron
// edit. The once-a-week guard (DIGEST_RESEND_GAP_MS) stops the second run in summer.
export function isDigestWindow(now) {
  if (dowOf(chicagoDateKey(now)) !== 1) return false;
  const h = chicagoHour(now);
  return h >= 8 && h < 10;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const md = (dk) => `${MON[Number(dk.slice(5, 7)) - 1]} ${Number(dk.slice(8, 10))}`;
export const dayLabel = (dk) => `${DOW[dowOf(dk)]} ${md(dk)}`;
// "Jan 5", "Jan 5-7", "Jan 30-Feb 2". Hand-built (no toLocaleDateString) for the same runtime-independence reason.
export function shortRange(start, end) {
  if (!start) return '';
  if (!end || end === start) return md(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${md(start)}-${Number(end.slice(8, 10))}`;
  return `${md(start)}-${md(end)}`;
}
export function waitedLabel(hours) {
  if (!(hours >= 0)) return '';
  if (hours < 24) { const hh = Math.max(1, Math.round(hours)); return `${hh} hour${hh === 1 ? '' : 's'}`; }
  const d = Math.floor(hours / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}

// ── Scope ───────────────────────────────────────────────────────────────────────────────────────
const isLive = (p) => p && !p.mergedInto && !p.merged_into && !p.disabledAt && !p.disabled_at && !p.isTest && !p.is_test;
export function storeInEnabledStates(loc, enabledStates = ['OK']) {
  const l = unpadLoc(loc);
  if (!l || l === OFFICE_LOC || l === 'NaN') return false;
  const st = INV_ORG_COORDS[l]?.state;
  return !!st && enabledStates.includes(st);
}
// The stores a person's digest covers. allLocs = every store the app knows (Object.keys(INV_ORG_COORDS) by default).
// extra = picked in Settings; allStores = a Time Off super admin, who already sees every store's requests in the app.
export function digestStoresFor(profile, { enabledStates = ['OK'], extra = false, allStores = false, allLocs = Object.keys(INV_ORG_COORDS) } = {}) {
  if (!profile || !(extra || receivesCoverageDigest(profile.role, profile.position_tag))) return [];
  const locs = extra && (allStores || (DIGEST_ADMIN_ROLES.includes(profile.role) && profile.accessible_locs == null))
    ? allLocs
    : (realLocs(profile.accessible_locs) || []); // null below admin/owner = no stores (public.my_locs())
  return [...new Set(locs.map(unpadLoc))].filter(l => storeInEnabledStates(l, enabledStates)).sort((a, b) => Number(a) - Number(b));
}

// ── One store's picture ─────────────────────────────────────────────────────────────────────────
// requests: [{id, personId, loc, bucket, startDate, endDate, daysRequested, status, currentStep, createdAt}]
// steps:    [{requestId, stepOrder, approverPersonId}]  (time_off_approval_steps)
// balances: [{personId, loc, bucket, year, grantedDays, carriedInDays, adjustedDays, usedDays}]
// nameOf(profileId) -> display name. Returns everything about the store that does not depend on who is reading.
export function buildStoreCoverage(loc, { requests = [], steps = [], balances = [], now, nameOf = (id) => id, year = null, lowBalanceDays = LOW_BALANCE_DAYS } = {}) {
  const l = unpadLoc(loc);
  const t = nowMs(now);
  const weeks = digestWeeks(now);
  const atStore = requests.filter(r => r && r.loc != null && unpadLoc(r.loc) === l);
  const activeApprover = new Map();
  for (const s of steps) {
    const r = atStore.find(x => x.id === s.requestId);
    if (r && Number(s.stepOrder) === Number(r.currentStep ?? 1)) activeApprover.set(r.id, s.approverPersonId || null);
  }
  const pending = atStore.filter(r => r.status === 'pending').map(r => {
    const created = Date.parse(r.createdAt);
    const waitingHours = Number.isFinite(created) ? Math.max(0, (t - created) / HOUR_MS) : null;
    const approverId = activeApprover.get(r.id) || null;
    return {
      id: r.id, personId: r.personId, name: nameOf(r.personId), bucket: r.bucket, startDate: r.startDate, endDate: r.endDate || r.startDate,
      days: Number(r.daysRequested) || 0, waitingHours, stale: waitingHours != null && waitingHours >= STALE_PENDING_HOURS,
      approverId, approverName: approverId ? nameOf(approverId) : null,
    };
  }).sort((a, b) => (b.waitingHours ?? -1) - (a.waitingHours ?? -1));

  const approved = atStore.filter(r => r.status === 'approved');
  const offIn = (w) => approved.filter(r => r.startDate <= w.to && (r.endDate || r.startDate) >= w.from)
    .map(r => ({ id: r.id, personId: r.personId, name: nameOf(r.personId), bucket: r.bucket, startDate: r.startDate, endDate: r.endDate || r.startDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || String(a.name).localeCompare(String(b.name)));
  const offThisWeek = offIn(weeks.thisWeek);
  const offNextWeek = offIn(weeks.nextWeek);

  const overlapReport = overlappingAbsencesReport({ requests: approved, scopeLocs: [l], dateFrom: weeks.thisWeek.from, dateTo: weeks.nextWeek.to, now });
  const overlaps = overlapReport.flaggedDays.map(g => ({ date: g.date, personIds: g.personIds, names: g.personIds.map(nameOf) }));

  const yr = year ?? timeOffCurrentYear(new Date(t));
  const lowBalances = balances
    .filter(b => b && b.loc != null && unpadLoc(b.loc) === l && Number(b.year) === Number(yr) && LOW_BALANCE_BUCKETS.includes(b.bucket))
    .filter(b => (Number(b.grantedDays) || 0) + (Number(b.carriedInDays) || 0) + (Number(b.adjustedDays) || 0) > 0)
    .map(b => ({ personId: b.personId, name: nameOf(b.personId), bucket: b.bucket, available: availableDays(b) }))
    .filter(b => lowBalanceDays > 0 && b.available < lowBalanceDays)
    .sort((a, b) => a.available - b.available || String(a.name).localeCompare(String(b.name)));

  const hasNews = pending.length > 0 || offThisWeek.length > 0 || offNextWeek.length > 0 || overlaps.length > 0;
  return { loc: l, pending, offThisWeek, offNextWeek, overlaps, lowBalances, hasNews, year: yr };
}

// The store view for one reader: their own requests left out of "to approve", the rest tagged onYou.
export function storeCoverageFor(store, recipientId) {
  const pending = store.pending.filter(p => p.personId !== recipientId).map(p => ({ ...p, onYou: !!recipientId && p.approverId === recipientId }));
  const hasNews = pending.length > 0 || store.offThisWeek.length > 0 || store.offNextWeek.length > 0 || store.overlaps.length > 0;
  return { ...store, pending, hasNews };
}

// Worst first: stale requests, then overlap days, then the most people off on one day, then pending, then low
// balances, then store number. Lexicographic on purpose -- easy to explain, no weights to argue about.
export function storeConcernKey(s) {
  return [
    s.pending.filter(p => p.stale).length,
    s.overlaps.length,
    Math.max(0, ...s.overlaps.map(o => o.personIds.length)),
    s.pending.length,
    s.offThisWeek.length + s.offNextWeek.length,
    s.lowBalances.length,
  ];
}
export function compareStoreConcern(a, b) {
  const ka = storeConcernKey(a), kb = storeConcernKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
  return Number(a.loc) - Number(b.loc);
}

// ── Every digest for this run ───────────────────────────────────────────────────────────────────
// profiles: raw profile rows (id, name, email, role, accessible_locs, merged_into, disabled_at, is_test).
// prefsByUserId: Map<profileId, timeoff_notif_prefs blob>. Returns { digests, skipped } -- skipped carries a reason per
// person (opted_out / no_stores / nothing_to_report) so the run log can say why someone got nothing.
export function planCoverageDigests({
  profiles = [], requests = [], steps = [], balances = [], prefsByUserId = new Map(), enabledStates = ['OK'],
  now, extraIds = new Set(), allStoreIds = new Set(), lowBalanceDays = LOW_BALANCE_DAYS, sendAllClear = false, allLocs,
} = {}) {
  const byId = new Map(profiles.map(p => [p.id, p]));
  const nameOf = (id) => {
    const p = byId.get(id);
    const n = p?.name && !String(p.name).includes('@') ? p.name : null;
    return n || 'Someone';
  };
  const storeCache = new Map();
  const storeOf = (loc) => {
    if (!storeCache.has(loc)) storeCache.set(loc, buildStoreCoverage(loc, { requests, steps, balances, now, nameOf, lowBalanceDays }));
    return storeCache.get(loc);
  };
  const digests = [], skipped = [];
  for (const p of profiles) {
    const byRole = receivesCoverageDigest(p.role, p.position_tag), extra = !byRole && extraIds.has(p.id);
    if (!isLive(p) || !(byRole || extra)) continue;
    if (!coverageEmailOn(prefsByUserId.get(p.id))) { skipped.push({ profileId: p.id, reason: 'opted_out' }); continue; }
    const locs = digestStoresFor(p, { enabledStates, extra, allStores: allStoreIds.has(p.id), ...(allLocs ? { allLocs } : {}) });
    if (!locs.length) { skipped.push({ profileId: p.id, reason: 'no_stores' }); continue; }
    const stores = locs.map(l => storeCoverageFor(storeOf(l), p.id)).sort(compareStoreConcern);
    const hasNews = stores.some(s => s.hasNews);
    if (!hasNews && !sendAllClear) { skipped.push({ profileId: p.id, reason: 'nothing_to_report' }); continue; }
    const waitingOnYou = stores.flatMap(s => s.pending.filter(x => x.onYou).map(x => ({ ...x, loc: s.loc })))
      .sort((a, b) => (b.waitingHours ?? -1) - (a.waitingHours ?? -1));
    digests.push({
      recipient: { id: p.id, name: nameOf(p.id), email: normEmail(p.work_email) || normEmail(p.email), role: p.role, extra }, // work address first: this is a manager email
      lowBalanceDays,
      kind: locs.length === 1 ? 'store' : 'rollup', stores, waitingOnYou, hasNews,
      totals: {
        pending: stores.reduce((s, x) => s + x.pending.length, 0),
        stale: stores.reduce((s, x) => s + x.pending.filter(y => y.stale).length, 0),
        offThisWeek: stores.reduce((s, x) => s + x.offThisWeek.length, 0),
        offNextWeek: stores.reduce((s, x) => s + x.offNextWeek.length, 0),
        overlapDays: stores.reduce((s, x) => s + x.overlaps.length, 0),
        lowBalances: stores.reduce((s, x) => s + x.lowBalances.length, 0),
      },
    });
  }
  return { digests, skipped, weeks: digestWeeks(now) };
}

// Who actually receives it, through the SAME gate every Time Off email uses (send-push's planTimeOffEmails +
// readTimeOffEmailConfig): owner_only -> the owner's address, marked as a preview of who it was meant for. recipient ->
// the person's own address, minus anyone not on the allowlist (when one is set) or with no usable address. Passed in
// as `planEmails` so this file stays free of the edge-function tree.
export function digestDelivery(digest, { config, planEmails }) {
  const email = digest.recipient.email;
  const emailByUserId = new Map([[digest.recipient.id, isSyntheticLifelenzEmail(email) ? '' : email]]);
  const plan = planEmails({ row: { type: 'time_off' }, recipientIds: [digest.recipient.id], emailByUserId, config });
  const to = plan.to[0] || null;
  const reason = to ? null : (plan.skipped.notAllowlisted ? 'not_allowlisted' : 'no_address');
  // For the owner's preview: would this person get it once emails are switched on? (a real address on file)
  const own = planEmails({ row: { type: 'time_off' }, recipientIds: [digest.recipient.id], emailByUserId, config: { ...config, mode: 'recipient', allowlist: null } });
  return { to, preview: config.mode === 'owner_only', reason, ownAddressOk: own.to.length > 0 };
}

// ── The email ───────────────────────────────────────────────────────────────────────────────────
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const ROLE_LABEL = { gm: 'GM', area_supervisor: 'Area Supervisor', om: 'OM', do: 'DO', vp: 'VP', admin: 'Admin', owner: 'Owner / Operator', office_staff: 'Office Staff' };

export function digestLinks(appUrl) {
  const base = String(appUrl || 'https://meridianbi.vercel.app').replace(/\/+$/, '');
  return {
    approvals: `${base}/?panel=time-off&tab=approvals`,
    calendar: `${base}/?panel=time-off&tab=calendar`,
    timeOff: `${base}/?panel=time-off`,
  };
}

function pendingLine(p, { withStore = null, storeName } = {}) {
  const bits = [`${p.name}`, `${bucketLabel(p.bucket)} ${shortRange(p.startDate, p.endDate)}`];
  if (withStore) bits.push(storeName(withStore));
  bits.push(`waiting ${waitedLabel(p.waitingHours)}${p.stale ? ` (${STALE_LABEL})` : ''}`);
  if (!p.onYou) bits.push(p.approverName ? `with ${p.approverName}` : 'no approver set');
  return bits.join(' · ');
}
const offLine = (o) => `${o.name} · ${bucketLabel(o.bucket)} ${shortRange(o.startDate, o.endDate)}`;
const overlapLine = (o) => `${dayLabel(o.date)}: ${o.personIds.length} people off (${o.names.join(', ')})`;
const lowLine = (b, policies) => `${b.name} · ${bucketLabel(b.bucket)} ${fmtDaysAmount(Math.max(0, b.available), policies, b.bucket)} left`;

// The one line at the top: what to do this week, in plain words (CLAUDE.md "say the number AND the decision").
export function digestHeadline(digest, { storeName = (l) => l } = {}) {
  const t = digest.totals;
  const mine = digest.waitingOnYou.length;
  const worstOverlap = digest.stores.flatMap(s => s.overlaps.map(o => ({ ...o, loc: s.loc })))
    .sort((a, b) => b.personIds.length - a.personIds.length || a.date.localeCompare(b.date))[0];
  const parts = [];
  if (mine) {
    const oldest = digest.waitingOnYou[0];
    parts.push(`Decide the ${plural(mine, 'request')} waiting on you (oldest: ${waitedLabel(oldest.waitingHours)}).`);
  } else if (t.pending) {
    parts.push(`${plural(t.pending, 'request')} pending, none waiting on you.`);
  }
  if (worstOverlap) {
    const where = digest.kind === 'rollup' ? `${storeName(worstOverlap.loc)}, ` : '';
    parts.push(`Check the schedule for ${where}${dayLabel(worstOverlap.date)}: ${worstOverlap.personIds.length} people off.`);
  }
  if (!parts.length) parts.push(digest.hasNews ? 'Nothing waiting on you this week.' : 'All clear: nothing pending and nobody off this week or next.');
  return parts.join(' ');
}

export function digestSubject(digest, { weeks, storeName = (l) => l, intendedFor = null } = {}) {
  const t = digest.totals;
  const where = digest.kind === 'store' ? storeName(digest.stores[0].loc) : `your ${digest.stores.length} stores`;
  const bits = [];
  if (t.pending) bits.push(`${t.pending} to approve`);
  if (t.offThisWeek) bits.push(`${t.offThisWeek} off this week`);
  if (t.overlapDays) bits.push(plural(t.overlapDays, 'overlap'));
  const tail = bits.length ? bits.join(', ') : 'all clear';
  const subject = `Time Off, week of ${md(weeks.thisWeek.from)}, ${where}: ${tail}`;
  return intendedFor ? `[For ${intendedFor}] ${subject}` : subject;
}

// digest: one entry from planCoverageDigests. preview: { name, email, noAddress } of who it was meant for (owner_only mode).
export function buildCoverageDigestEmail(digest, { now, appUrl, storeName = (l) => l, policies = null, preview = null, maxRows = DIGEST_MAX_ROWS } = {}) {
  const weeks = digestWeeks(now);
  const links = digestLinks(appUrl);
  const roleLabel = ROLE_LABEL[digest.recipient.role] || digest.recipient.role || '';
  const intendedFor = preview ? `${preview.name}${roleLabel ? ', ' + roleLabel : ''}` : null;
  const subject = digestSubject(digest, { weeks, storeName, intendedFor });
  const headline = digestHeadline(digest, { storeName });
  const a = (href, label) => `<a href="${esc(href)}" style="color:#1a1a1a">${esc(label)}</a>`;
  const H = (txt) => `<p style="font-size:15px;font-weight:700;margin:24px 0 4px">${esc(txt)}</p>`;
  const muted = (txt) => `<p style="font-size:14px;line-height:1.6;margin:0 0 10px;color:#666666">${esc(txt)}</p>`;
  // One line per person or day: the first part (the name, or the date) bold, the rest quieter beneath it.
  const row = (line) => {
    const m = /^(.*?)( · |: )(.*)$/.exec(line);
    return `<div style="padding:9px 0;border-bottom:1px solid #ececec;font-size:14px;line-height:1.5">` +
      (m ? `<strong>${esc(m[1])}</strong><br><span style="color:#555555">${esc(m[3])}</span>` : esc(line)) + '</div>';
  };
  const list = (items, render) => items.length
    ? items.slice(0, maxRows).map(i => row(render(i))).join('') + (items.length > maxRows ? muted(`…and ${items.length - maxRows} more in Time Off.`) : '')
    : '';
  const text = [];
  const tList = (title, items, render) => { if (!items.length) return; text.push('', title); for (const i of items.slice(0, maxRows)) text.push('- ' + render(i)); if (items.length > maxRows) text.push(`- …and ${items.length - maxRows} more in Time Off.`); };

  let body = '';
  if (preview) {
    body += `<p style="margin:0 0 12px;padding:8px 10px;background:#fff4d6;border-radius:6px;color:#5a4500">Preview: this weekly email was meant for <strong>${esc(preview.name)}</strong>${roleLabel ? ` (${esc(roleLabel)})` : ''}${preview.email ? `, ${esc(preview.email)}` : ''}. Time Off emails to employees are not switched on yet, so it came to you instead.${preview.noAddress ? ' <strong>No usable email is on file for them</strong>, so once emails are switched on they would not get it.' : ''}</p>`;
    text.push(`PREVIEW: meant for ${preview.name}${roleLabel ? ` (${roleLabel})` : ''}${preview.email ? `, ${preview.email}` : ''}. Employee emails are not switched on yet.${preview.noAddress ? ' No usable email is on file for them.' : ''}`, '');
  }
  const title = digest.kind === 'store' ? `Weekly coverage, ${storeName(digest.stores[0].loc)}` : `Weekly coverage, your ${digest.stores.length} stores`;
  const span = `This week ${shortRange(weeks.thisWeek.from, weeks.thisWeek.to)} and next week ${shortRange(weeks.nextWeek.from, weeks.nextWeek.to)}.`;
  // The one thing to do sits in the box with its button; everything under it is the detail.
  const askApprovals = digest.kind === 'store' ? digest.stores[0].pending.length > 0 : digest.waitingOnYou.length > 0;
  body += `<p style="font-size:17px;font-weight:700;line-height:1.4;margin:0 0 2px">${esc(title)}</p>${muted(span)}`;
  body += `<div style="background:#f6f6f6;border-radius:8px;padding:16px 18px 0;margin:14px 0 0;overflow:hidden"><p style="font-size:15px;font-weight:700;line-height:1.5;margin:0 0 14px">${esc(headline)}</p>` +
    `${askApprovals ? emailButton(esc(links.approvals), 'Open Approvals') : emailButton(esc(links.calendar), 'Open Team Calendar')}</div>`;
  text.push(title, span, '', headline);

  const fmtLow = (b) => lowLine(b, policies);
  const lowTitle = (n) => `Low balances (under ${plural(digest.lowBalanceDays ?? LOW_BALANCE_DAYS, 'day')} of PTO or vacation left for ${digest.stores[0]?.year ?? ''}) (${n})`;
  if (digest.kind === 'store') {
    const s = digest.stores[0];
    const mine = s.pending.filter(p => p.onYou), others = s.pending.filter(p => !p.onYou);
    if (mine.length) { body += H(`Waiting on you (${mine.length})`) + list(mine, p => pendingLine(p)); tList(`Waiting on you (${mine.length}):`, mine, p => pendingLine(p)); }
    if (others.length) { body += H(`Also pending at your store (${others.length})`) + list(others, p => pendingLine(p)); tList(`Also pending (${others.length}):`, others, p => pendingLine(p)); }
    if (s.overlaps.length) { body += H(`Overlaps: more than one person off (${s.overlaps.length})`) + list(s.overlaps, overlapLine); tList('Overlaps:', s.overlaps, overlapLine); }
    body += H(`Off this week (${s.offThisWeek.length})`) + (list(s.offThisWeek, offLine) || muted('Nobody.'));
    body += H(`Off next week (${s.offNextWeek.length})`) + (list(s.offNextWeek, offLine) || muted('Nobody.'));
    tList(`Off this week (${s.offThisWeek.length}):`, s.offThisWeek, offLine);
    tList(`Off next week (${s.offNextWeek.length}):`, s.offNextWeek, offLine);
    if (s.lowBalances.length) { body += H(lowTitle(s.lowBalances.length)) + list(s.lowBalances, fmtLow); tList(lowTitle(s.lowBalances.length) + ':', s.lowBalances, fmtLow); }
  } else {
    if (digest.waitingOnYou.length) {
      const render = p => pendingLine(p, { withStore: p.loc, storeName });
      body += H(`Waiting on you (${digest.waitingOnYou.length})`) + list(digest.waitingOnYou, render);
      tList(`Waiting on you (${digest.waitingOnYou.length}):`, digest.waitingOnYou, render);
    }
    const busy = digest.stores.filter(s => s.hasNews || s.lowBalances.length);
    const clear = digest.stores.filter(s => !s.hasNews && !s.lowBalances.length);
    if (busy.length) { body += H('By store, most to look at first'); text.push('', 'By store, most to look at first:'); }
    for (const s of busy) {
      const stale = s.pending.filter(p => p.stale).length;
      const facts = [
        s.pending.length && `${s.pending.length} pending${stale ? ` (${stale} ${STALE_LABEL})` : ''}`,
        `${s.offThisWeek.length} off this week`, `${s.offNextWeek.length} next week`,
        s.lowBalances.length && plural(s.lowBalances.length, 'low balance'),
      ].filter(Boolean).join(' · ');
      text.push(`* ${storeName(s.loc)}: ${facts}`);
      const notMine = s.pending.filter(p => !p.onYou);
      const lines = [...s.overlaps.map(o => overlapLine(o)), ...notMine.slice(0, 5).map(p => pendingLine(p))];
      if (notMine.length > 5) lines.push(`…and ${notMine.length - 5} more pending`);
      body += `<div style="border:1px solid #e2e2e2;border-radius:8px;padding:12px 16px;margin:8px 0 0"><p style="font-size:15px;font-weight:700;margin:0">${esc(storeName(s.loc))}</p>` +
        `<p style="font-size:14px;color:#555555;margin:2px 0 0">${esc(facts)}</p>${lines.map(x => `<p style="font-size:14px;line-height:1.5;margin:8px 0 0">${esc(x)}</p>`).join('')}</div>`;
      for (const x of lines) text.push('  - ' + x);
    }
    if (clear.length) { const names = clear.map(s => storeName(s.loc)).join(', '); body += `<div style="margin:12px 0 0">${muted(`All clear: ${names}.`)}</div>`; text.push('', `All clear: ${names}.`); }
    const lows = digest.stores.flatMap(s => s.lowBalances.map(b => ({ ...b, loc: s.loc })));
    if (lows.length) {
      const render = b => `${fmtLow(b)} · ${storeName(b.loc)}`;
      body += H(lowTitle(lows.length)) + list(lows, render);
      tList(lowTitle(lows.length) + ':', lows, render);
    }
  }
  body += `<p style="font-size:14px;margin:24px 0 0">${askApprovals ? a(links.calendar, 'Open Team Calendar') + ' · ' : ''}${a(links.timeOff, 'Open Time Off')}</p>`;
  const why = digest.kind === 'store' ? `you manage time off at ${storeName(digest.stores[0].loc)}` : 'you oversee these stores';
  // It skips a week with nothing to show (see the header), so it must not promise to come every Monday.
  const when = digest.hasNews ? 'This comes Mondays at 8am, only in weeks with something to show. You get it' : 'You get this every Monday at 8am';
  const foot = digest.recipient.extra
    ? `${when} because you were added in Time Off > Communications > Settings. To stop it, take your name off the Weekly coverage email list there.`
    : `${when} because ${why}. To stop it: Time Off, tap your name, Notifications, turn off Weekly coverage email.`;
  body += `<p style="font-size:13px;color:#666666;line-height:1.6;margin:20px 0 0">${esc(foot)}</p>`;
  text.push('', `Approvals: ${links.approvals}`, `Team Calendar: ${links.calendar}`, '', foot);

  const html = timeOffEmailShell(body);
  return { subject, html, text: text.join('\n') };
}

