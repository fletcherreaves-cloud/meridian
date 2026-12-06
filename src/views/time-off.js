// @ts-nocheck
// ── Time Off (Vacation + PTO) panel -- owner request 2026-12-05, schema live 2026-12-06,
// real build 2026-12-06 ────────────────────────────────────────────────────────────────────────
// Four surfaces in one panel, gated by who's looking:
//   - My Time Off   -- everyone: balances, submit a request (overlap-count-only warning, never
//                       names -- see below), my own request list, draft autosave/resume.
//   - Approvals     -- anyone who oversees at least one pending request not their own: full
//                       names, approve/deny.
//   - Admin         -- Time Off Admins only (role admin/owner, or an explicit time_off_admins
//                       grant): Users & Balances, Sync Exceptions, Policies.
//
// Privacy guardrail (owner decision, 2026-12-05): the requester NEVER sees who else is off on
// their dates -- only a count, via the time_off_overlap_count() RPC (SECURITY DEFINER, returns
// an int, never rows -- src/lib/supabase.js's getTimeOffOverlapCount). The approver reads
// time_off_requests directly and sees full names, by design, unchanged from the mockup.
//
// Deferred, documented rather than silently dropped (scope note for the next pass):
//   - Approval-routing mass-edit UI -- Policies tab shows the resolved chain read-only; editing
//     one row at a time is possible via src/lib/supabase.js's saveTimeOffApprovalRoutingRow but
//     has no dedicated UI yet.
//   - Escalation timers firing automatically -- needs a scheduled job (not a UI concern).
//   - A separate mobile layout -- this one is responsive instead of a second page.
import * as React from 'react';
import {
  supabase, loadTimeOffPolicies, saveTimeOffPolicies, loadTimeOffAdmins, grantTimeOffAdmin, revokeTimeOffAdmin,
  loadTimeOffBalances, saveTimeOffBalance, loadTimeOffRequests, submitTimeOffRequest, decideTimeOffRequest,
  cancelTimeOffRequest, awardTimeOff, getTimeOffOverlapCount, loadTimeOffApprovalRouting, loadTimeOffBlackoutDates,
  loadTimeOffRequestDraft, saveTimeOffRequestDraft, clearTimeOffRequestDraft, loadTimeOffAccountStatus,
  setTimeOffAccountStatus, loadTimeOffExceptionDismissals, dismissTimeOffException, undoTimeOffExceptionDismissal,
  loadTimeOffEligibleProfiles, loadLifelenzEmployeeRoster, loadLifelenzEmployeeContact, loadStaffAssignments,
  loadLifelenzRosterStatusChanges,
  saveTimeOffApprovalSteps, writeTimeOffAuditLog, saveTimeOffApprovalRoutingRow, deleteTimeOffApprovalRoutingRow,
  saveTimeOffBlackoutDate, deleteTimeOffBlackoutDate,
} from '../lib/supabase.js';
import { buildEligibleRoster, detectSyncExceptions, resolveApprovalChain, availableDays, blackoutConflicts, daysRequested } from '../engine/time-off.js';
import { resolveJobTitleByCode } from '../engine/lifelenz-shift-jobs.js';
import { sNameC, unpadLoc, STORE_NAMES } from '../constants.js';
import { DEFAULT_ROLES } from '../engine/permissions.js';
import { Avatar, StatusPill, Eyebrow, PageTitle } from '../components/PersonBadge.js';

function roleColor(roleId) {
  return DEFAULT_ROLES.find(r => r.id === roleId)?.color || '#64748b';
}

// Dedup DEFAULT_ROLES by level for the blackout "who can override" picker -- several role ids
// share a level (admin/owner both 1, do/manager both 3), and the picker is choosing a LEVEL
// (requires_level), not a specific role id, so showing every id at the same level would just be
// confusing duplicate options for the same actual gate.
const OVERRIDE_LEVELS = (() => {
  const byLevel = new Map();
  for (const r of DEFAULT_ROLES) {
    if (!byLevel.has(r.level)) byLevel.set(r.level, []);
    byLevel.get(r.level).push(r.label);
  }
  return [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map(([level, labels]) => ({ level, label: labels.join(' / ') }));
})();

const { useState, useEffect, useCallback, useMemo, useRef } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const lbl = (p, ...c) => h('label', p, ...c);

const YEAR = () => new Date().getFullYear();
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(+d) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
const STATUS_COLOR = { pending: 'var(--warn)', approved: 'var(--good)', denied: 'var(--crit)', cancelled: 'var(--text3)' };
const BUCKET_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid' };
const PROVENANCE_TITLE = {
  both: 'Confirmed by LifeLenz (active roster) and the app’s own org assignments.',
  lifelenz: 'Sourced from the LifeLenz roster only -- no org-assignment row on file yet.',
  staff_assignment: 'Sourced from the app’s own org assignments only -- not on the LifeLenz roster (or LifeLenz roster unavailable to your role).',
};

function InfoDot({ title }) {
  return span({
    title, style: {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 14, height: 14,
      borderRadius: '50%', background: 'var(--surf3)', color: 'var(--text2)', fontSize: 9, fontWeight: 700,
      marginLeft: 6, cursor: 'help', verticalAlign: 'middle',
    },
  }, 'i');
}

function card(children, style) {
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)', ...style } }, ...[].concat(children));
}

function Banner({ tone = 'info', children }) {
  const colors = { info: ['var(--surf2)', 'var(--text2)'], warn: ['var(--surf2)', 'var(--warn)'], crit: ['var(--surf2)', 'var(--crit)'] };
  const [bg, fg] = colors[tone] || colors.info;
  return div({ style: { background: bg, color: fg, borderRadius: 10, padding: '10px 14px', fontSize: 12, lineHeight: 1.5 } }, children);
}

// ============================================================================
// My Time Off
// ============================================================================
function RequestTab({ me, balances, requests, blackouts, routing, profilesById, staffAssignments, roster, onSubmitted }) {
  const [bucket, setBucket] = useState('vacation');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [overlapCount, setOverlapCount] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [draftLoaded, setDraftLoaded] = useState(false);
  const saveTimer = useRef(null);

  const loc = me?.accessible_locs?.length === 1 ? unpadLoc(me.accessible_locs[0]) : null;
  const myYear = YEAR();
  const vacBal = balances.find(b => b.personId === me?.id && b.bucket === 'vacation' && b.year === myYear);
  const ptoBal = balances.find(b => b.personId === me?.id && b.bucket === 'pto' && b.year === myYear);
  const myRequests = requests.filter(r => r.personId === me?.id);
  const nDays = daysRequested(startDate, endDate);
  const conflicts = blackoutConflicts({ startDate, endDate, loc, blackoutRows: blackouts.map(b => ({ loc: b.loc, startDate: b.startDate, endDate: b.endDate })) });

  // Draft resume -- owner decision 2026-12-05: a session timing out mid-form must neither
  // silently discard what was typed nor silently submit it.
  useEffect(() => {
    if (!me?.id || draftLoaded) return;
    (async () => {
      const d = await loadTimeOffRequestDraft(me.id);
      if (d?.payload) {
        setBucket(d.payload.bucket || 'vacation');
        setStartDate(d.payload.startDate || '');
        setEndDate(d.payload.endDate || '');
        setNote(d.payload.note || '');
      }
      setDraftLoaded(true);
    })();
  }, [me?.id, draftLoaded]);

  useEffect(() => {
    if (!me?.id || !draftLoaded) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      if (startDate || endDate || note) saveTimeOffRequestDraft({ personId: me.id, payload: { bucket, startDate, endDate, note } });
    }, 1200);
    return () => clearTimeout(saveTimer.current);
  }, [me?.id, draftLoaded, bucket, startDate, endDate, note]);

  useEffect(() => {
    if (!startDate || !endDate || !loc) { setOverlapCount(null); return; }
    let cancelled = false;
    getTimeOffOverlapCount({ loc, startDate, endDate }).then(n => { if (!cancelled) setOverlapCount(n); });
    return () => { cancelled = true; };
  }, [startDate, endDate, loc]);

  async function submit() {
    if (!me?.id || !startDate || !endDate || nDays <= 0) { setMsg('Pick a valid start and end date.'); return; }
    setSaving(true); setMsg('');
    const { error, id } = await submitTimeOffRequest({ personId: me.id, loc, bucket, startDate, endDate, daysRequested: nDays, note });
    if (error) { setMsg('Could not submit: ' + error); setSaving(false); return; }
    // Snapshot the resolved chain onto this request NOW -- schema-time-off.sql's own documented
    // design: a later routing edit must never rewrite a request already in flight. A district/
    // patch-tier requester (loc null, e.g. an AS/OM/DO submitting their OWN time off) with no
    // person override falls back to the reports-to graph (resolveApprovalChain's `personKey`
    // branch) -- that step carries `approverPersonKey` (a geid/name), not a real profile id, so
    // it's resolved through the roster here; the engine itself stays pure and makes no DB-shape
    // assumption. A graph overseer with no Meridian login yet resolves to a null approverPersonId
    // (still a real, named step -- just without a specific person wired up yet).
    const rawChain = resolveApprovalChain({ personId: me.id, loc, routingRows: routing, personKey: me?.person, staffAssignments });
    const chain = rawChain.map(step => {
      const approverPersonId = step.approverPersonId
        || (step.approverPersonKey ? (roster.find(r => r.personKey === step.approverPersonKey)?.personId || null) : null);
      return { stepOrder: step.stepOrder, approverPersonId, escalateAfterHours: step.escalateAfterHours, approverRole: profilesById[approverPersonId]?.role || 'manager' };
    });
    if (chain.length) await saveTimeOffApprovalSteps(id, chain);
    await clearTimeOffRequestDraft(me.id);
    setStartDate(''); setEndDate(''); setNote(''); setMsg('Request submitted.');
    setSaving(false);
    onSubmitted();
  }

  async function cancel(id) {
    const { error } = await cancelTimeOffRequest(id);
    if (error) setMsg('Could not cancel: ' + error);
    else onSubmitted();
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Vacation available'),
        div({ style: { fontSize: 28, fontWeight: 800, marginTop: 4 } }, vacBal ? availableDays(vacBal).toFixed(1) : '—'),
        vacBal && div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, `${vacBal.usedDays} used of ${(vacBal.grantedDays + vacBal.carriedInDays + vacBal.adjustedDays).toFixed(1)} granted`),
      )),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'PTO available'),
        div({ style: { fontSize: 28, fontWeight: 800, marginTop: 4 } }, ptoBal ? availableDays(ptoBal).toFixed(1) : '—'),
        ptoBal && div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, `${ptoBal.usedDays} used of ${(ptoBal.grantedDays + ptoBal.carriedInDays + ptoBal.adjustedDays).toFixed(1)} granted`),
      )),
    ),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div({ style: { fontSize: 14, fontWeight: 700 } }, 'Request time off'),
      div({ style: { display: 'flex', gap: 8 } },
        ['vacation', 'pto'].map(b => btn({
          key: b, onClick: () => setBucket(b),
          style: { flex: 1, padding: '10px', borderRadius: 8, border: bucket === b ? '1.5px solid var(--good)' : '.5px solid var(--bdr)',
            background: bucket === b ? 'var(--surf2)' : 'transparent', fontWeight: 700, color: 'var(--text)', cursor: 'pointer' },
        }, BUCKET_LABEL[b])),
      ),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
          h('input', { type: 'date', value: startDate, onChange: e => setStartDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
          h('input', { type: 'date', value: endDate, onChange: e => setEndDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      nDays > 0 && div({ style: { fontSize: 11, color: 'var(--text3)' } }, `${nDays} day${nDays === 1 ? '' : 's'} requested`),
      overlapCount > 0 && Banner({ tone: 'warn' }, `${overlapCount} teammate${overlapCount === 1 ? '' : 's'} already off these dates. Who, specifically, is visible to your approver, not to you -- they'll weigh it when they decide.`),
      conflicts.length > 0 && Banner({ tone: 'crit' }, `Falls inside a blackout window: ${conflicts.map(c => c.reason || 'restricted period').join('; ')}.`),
      h('textarea', { value: note, onChange: e => setNote(e.target.value), placeholder: 'Note (optional)', rows: 2,
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' } }),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      btn({ onClick: submit, disabled: saving || !startDate || !endDate,
        style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Submitting…' : 'Submit request'),
    )),
    card(div({ style: { padding: 16 } },
      div({ style: { fontSize: 14, fontWeight: 700, marginBottom: 10 } }, 'My requests'),
      !myRequests.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No requests yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, myRequests.map(r =>
          div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null,
              span({ style: { fontWeight: 700, fontSize: 12.5 } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)}–${fmtDate(r.endDate)}`),
              span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } }, `${r.daysRequested} day${r.daysRequested === 1 ? '' : 's'}`)),
            div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
              span({ style: { fontSize: 11, fontWeight: 700, color: STATUS_COLOR[r.status] || 'var(--text2)', textTransform: 'uppercase' } }, r.status),
              r.status === 'pending' && btn({ onClick: () => cancel(r.id),
                style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Cancel')),
          ))),
    )),
  );
}

// ============================================================================
// Approvals
// ============================================================================
function ApprovalsTab({ me, requests, profilesById, onDecided }) {
  const [busyId, setBusyId] = useState(null);
  const pending = requests.filter(r => r.status === 'pending' && r.personId !== me?.id);

  async function decide(id, status) {
    setBusyId(id);
    await decideTimeOffRequest({ id, status });
    setBusyId(null);
    onDecided();
  }

  if (!pending.length) return div({ style: { fontSize: 12, color: 'var(--text3)', padding: 16 } }, 'Nothing waiting on your decision.');
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, pending.map(r => {
    const who = profilesById[r.personId];
    return card(div({ style: { padding: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 } },
        h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role) }),
        div(null,
          div({ style: { fontWeight: 700, fontSize: 13.5 } }, (who?.name || who?.email || r.personId) + ' · ' + (BUCKET_LABEL[r.bucket] || r.bucket)),
          div({ style: { fontSize: 12, color: 'var(--text2)', marginTop: 2 } }, `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)} · ${r.daysRequested} day${r.daysRequested === 1 ? '' : 's'}`),
          r.note && div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 4 } }, r.note),
        ),
      ),
      div({ style: { display: 'flex', gap: 8, flex: 'none' } },
        btn({ onClick: () => decide(r.id, 'denied'), disabled: busyId === r.id,
          style: { padding: '8px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', fontWeight: 700, cursor: 'pointer' } }, 'Deny'),
        btn({ onClick: () => decide(r.id, 'approved'), disabled: busyId === r.id,
          style: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer' } }, 'Approve'),
      ),
    ), { key: r.id });
  }));
}

// ============================================================================
// Admin > Users & Balances
// ============================================================================
function AdminUsersTab({ roster, balances, admins, onChanged, onGoToSync, statusChanges, accountStatus, dismissals }) {
  const [editing, setEditing] = useState(null); // key of row being edited
  const [form, setForm] = useState({ vacation: '', pto: '' });
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const year = YEAR();

  // Role filter pills only show roles actually present in the roster -- never a dead filter for
  // a role this district has nobody in.
  const presentRoles = useMemo(() => {
    const s = new Set();
    for (const r of roster) if (r.role) s.add(r.role);
    return ['gm', 'area_supervisor', 'sm_am_dm', 'manager', 'om', 'do', 'vp'].filter(id => s.has(id));
  }, [roster]);
  const roleLabel = id => DEFAULT_ROLES.find(r => r.id === id)?.label || id;

  const filtered = useMemo(() => roster.filter(r => {
    if (roleFilter !== 'all' && r.role !== roleFilter) return false;
    if (search && !r.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [roster, roleFilter, search]);

  // Same exception count Sync Exceptions itself computes (detectSyncExceptions, real LifeLenz
  // change-log detection when available) -- read-only here, just a summary banner pointing at
  // that tab; no detection logic duplicated or reimplemented.
  const exceptionCount = useMemo(() => {
    const { newOrEligible, flaggedInactive } = detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals });
    return newOrEligible.length + flaggedInactive.length;
  }, [roster, statusChanges, accountStatus, dismissals]);

  function openEdit(row) {
    const vac = balances.find(b => b.personId === row.personId && b.bucket === 'vacation' && b.year === year);
    const pto = balances.find(b => b.personId === row.personId && b.bucket === 'pto' && b.year === year);
    setForm({ vacation: vac ? String(vac.grantedDays) : '10', pto: pto ? String(pto.grantedDays) : '5' });
    setEditing(row.key);
  }

  async function save(row) {
    if (!row.personId) { setEditing(null); return; }
    await Promise.all([
      saveTimeOffBalance({ personId: row.personId, loc: row.loc, bucket: 'vacation', year, grantedDays: Number(form.vacation) || 0 }),
      saveTimeOffBalance({ personId: row.personId, loc: row.loc, bucket: 'pto', year, grantedDays: Number(form.pto) || 0 }),
    ]);
    setEditing(null);
    onChanged();
  }

  async function toggleAdmin(row) {
    const isAdmin = admins.some(a => a.personId === row.personId);
    if (isAdmin) await revokeTimeOffAdmin(row.personId);
    else await grantTimeOffAdmin({ personId: row.personId });
    onChanged();
  }

  const COLS = '2.4fr .9fr .7fr .7fr auto';

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div(null, h(Eyebrow, null, 'All locations · OK & FL'), h(PageTitle, null, 'Users & Balances')),
    exceptionCount > 0 && div({ style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
      borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--warn)',
    } },
      span({ style: { fontSize: 12, color: 'var(--text)' } },
        span({ style: { fontWeight: 700 } }, 'LifeLenz roster sync'), ` — ${exceptionCount} exception${exceptionCount === 1 ? '' : 's'} found`),
      onGoToSync && btn({ onClick: onGoToSync, style: { fontSize: 12, fontWeight: 700, color: 'var(--warn)', background: 'none', border: 'none', cursor: 'pointer' } }, 'Review exceptions →')),
    div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
      h('input', { type: 'text', value: search, onChange: e => setSearch(e.target.value), placeholder: 'Search by name…',
        style: { flex: '1 1 220px', padding: '8px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } }),
      div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        ['all', ...presentRoles].map(id => btn({
          key: id, onClick: () => setRoleFilter(id),
          style: { padding: '6px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', cursor: 'pointer', fontSize: 11.5, fontWeight: 700,
            background: roleFilter === id ? 'var(--surf2)' : 'transparent', color: roleFilter === id ? 'var(--text)' : 'var(--text2)' },
        }, id === 'all' ? 'All Roles' : roleLabel(id)))),
    ),
    card(div(null,
      div({ style: { display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
        fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
        span(null, 'Name'), span(null, 'Status'), span(null, 'Vacation'), span(null, 'PTO'), span(null, '')),
      !filtered.length
        ? div({ style: { padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No one matches.')
        : filtered.map((row, idx) => {
          const vac = balances.find(b => b.personId === row.personId && b.bucket === 'vacation' && b.year === year);
          const pto = balances.find(b => b.personId === row.personId && b.bucket === 'pto' && b.year === year);
          const isAdmin = row.personId && admins.some(a => a.personId === row.personId);
          const isEditing = editing === row.key;
          return div({ key: row.key, style: {
            display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center', padding: '10px 14px',
            borderBottom: idx < filtered.length - 1 ? '.5px solid var(--bdr)' : 'none',
            background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
              h(Avatar, { name: row.name, color: roleColor(row.role) }),
              div({ style: { minWidth: 0 } },
                div({ style: { fontWeight: 700, fontSize: 12.5, display: 'flex', alignItems: 'center' } },
                  span({ style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name),
                  h(InfoDot, { title: PROVENANCE_TITLE[row.provenance] })),
                div({ style: { fontSize: 11, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  (row.loc ? sNameC(row.loc) : 'District/patch') + (row.email ? ' · ' + row.email : '')),
              )),
            h(StatusPill, row.personId ? { label: 'Active', tone: 'good' } : { label: 'No login yet', tone: 'muted' }),
            isEditing
              ? h('input', { type: 'number', value: form.vacation, onChange: e => setForm({ ...form, vacation: e.target.value }),
                  style: { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })
              : div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text)' } }, vac ? availableDays(vac).toFixed(1) : '—'),
            isEditing
              ? h('input', { type: 'number', value: form.pto, onChange: e => setForm({ ...form, pto: e.target.value }),
                  style: { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })
              : div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text)' } }, pto ? availableDays(pto).toFixed(1) : '—'),
            isEditing
              ? div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
                  btn({ onClick: () => save(row), style: { padding: '6px 12px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 11.5, cursor: 'pointer' } }, 'Save'),
                  btn({ onClick: () => setEditing(null), style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontSize: 11.5, cursor: 'pointer' } }, 'Cancel'))
              : div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
                  row.personId && btn({ onClick: () => openEdit(row), style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontSize: 11.5 } }, 'Adjust'),
                  row.personId && btn({ onClick: () => toggleAdmin(row),
                    style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: isAdmin ? 'var(--surf2)' : 'transparent', color: isAdmin ? 'var(--good)' : 'var(--text2)', cursor: 'pointer', fontSize: 11.5, whiteSpace: 'nowrap' } },
                    isAdmin ? '✓ Admin' : 'Make admin')),
          );
        }),
    )),
  );
}

// ============================================================================
// Admin > Sync Exceptions -- reversible + always logged (owner decision, 2026-12-05)
// ============================================================================
// Detection lives in src/engine/time-off.js's detectSyncExceptions() (2026-12-06): driven by the
// real LifeLenz roster change log (lifelenz_roster_status_changes) when it exists, snapshot-only
// fallback when it doesn't. This used to filter inline on the status equalling lowercase
// "inactive" -- a value real LifeLenz data never carries ('Active'/'Terminated'/'LOA', measured live), so
// "Flagged inactive" could never fire and "New" listed terminated people.
function _syncReasonText(row) {
  const title = resolveJobTitleByCode(row.jobTitleCode) || (row.jobTitleCode ? `job ${row.jobTitleCode}` : '');
  const when = row.changedAt ? ` ${row.changedAt}` : '';
  const why = row.reason === 'first_seen' ? `New in LifeLenz${when}`
    : row.reason === 'returned' ? `Back to ${row.newStatus || 'Active'} in LifeLenz${when} (was ${row.priorStatus || 'inactive'})`
    : row.reason === 'assignment' ? 'Assigned in org roster, no Time Off account yet'
    : row.reason === 'inactive' ? (row.signal === 'change_log'
      ? `LifeLenz: ${row.priorStatus || '?'} → ${row.newStatus || 'inactive'}${when}`
      : `LifeLenz shows ${row.newStatus || 'inactive'} (since before change tracking began)`)
    : 'Active in LifeLenz, no Time Off account yet';
  return title ? `${why} · ${title}` : why;
}

function AdminSyncTab({ roster, accountStatus, dismissals, statusChanges, onChanged }) {
  const { mode, newOrEligible, flaggedInactive, baselineCount } = useMemo(
    () => detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals }),
    [roster, statusChanges, accountStatus, dismissals]);
  const recentlyActioned = [
    ...accountStatus.filter(s => s.status === 'deactivated').map(s => ({ kind: 'deactivated', ...s })),
    ...dismissals.filter(d => !d.undoneAt).map(d => ({ kind: 'dismissed', ...d })),
  ];

  async function invite(row) { await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'invited' }); onChanged(); }
  async function dismiss(row) { await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'not eligible' }); onChanged(); }
  async function deactivate(row) { await setTimeOffAccountStatus({ personId: row.personId, status: 'deactivated', reason: `LifeLenz shows ${row.newStatus || 'inactive'}${row.changedAt ? ` as of ${row.changedAt}` : ''}, no transfer confirmed` }); onChanged(); }
  // No account_status/exception_dismissals row makes sense for "transfer" (the person isn't
  // deactivated and isn't a dismissed candidate) -- the DB triggers that auto-log those two
  // tables don't cover this action, so it needs an explicit audit write of its own, same as the
  // owner's "all other actions logged appropriately" ask. The flag itself simply won't re-surface
  // once LifeLenz shows them active at a store again -- nothing to clear or undo.
  async function markTransfer(row) {
    await writeTimeOffAuditLog({ action: 'account.mark_transfer', targetType: 'time_off_account_status', targetId: row.personId, after: { loc: row.loc, name: row.name } });
    onChanged();
  }
  async function reactivate(personId) { await setTimeOffAccountStatus({ personId, status: 'active', reason: 'reactivated' }); onChanged(); }
  async function undoDismiss(id) { await undoTimeOffExceptionDismissal(id); onChanged(); }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    Banner({ tone: 'info' }, 'Runs against the live LifeLenz + org-assignment roster. Nothing here changes anyone’s access on its own -- every row is a suggestion that needs a click. Every action is logged with who did it and when, and nothing below is a dead end: anything actioned by mistake has a one-click way back.'),
    mode === 'snapshot'
      ? Banner({ tone: 'warn' }, 'LifeLenz change history isn’t available yet, so this is a point-in-time comparison only: it can’t tell who is new since the last sync from who has been on the roster all along.')
      : baselineCount > 0 && div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        `Comparing against LifeLenz’s day-over-day change history. ${baselineCount} other LifeLenz ${baselineCount === 1 ? 'person was' : 'people were'} already on the roster before change tracking began and ${baselineCount === 1 ? 'is' : 'are'} not listed as new. Invite them from Users & Balances if needed.`),
    card(div({ style: { padding: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `New or possibly eligible · ${newOrEligible.length}`),
      !newOrEligible.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, newOrEligible.map(row =>
          div({ key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null,
              span({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name), span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } }, row.loc ? sNameC(row.loc) : ''),
              div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, _syncReasonText(row))),
            div({ style: { display: 'flex', gap: 8 } },
              btn({ onClick: () => dismiss(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Dismiss'),
              btn({ onClick: () => invite(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer' } }, 'Invite')),
          ))),
    )),
    card(div({ style: { padding: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Flagged inactive · ${flaggedInactive.length}`),
      !flaggedInactive.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, flaggedInactive.map(row =>
          div({ key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null, span({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name), span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } }, row.loc ? sNameC(row.loc) : ''),
              div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, _syncReasonText(row))),
            div({ style: { display: 'flex', gap: 8 } },
              btn({ onClick: () => markTransfer(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Mark as transfer'),
              btn({ onClick: () => deactivate(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--crit)', color: '#fff', cursor: 'pointer' } }, 'Deactivate')),
          ))),
    )),
    card(div({ style: { padding: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 4 } }, 'Recently actioned'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)', marginBottom: 8 } }, 'Everything here can be reversed -- mistakes aren’t permanent.'),
      !recentlyActioned.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'Nothing actioned yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, recentlyActioned.map((a, i) =>
          div({ key: i, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null,
              span({ style: { fontWeight: 700, fontSize: 12.5 } }, a.kind === 'deactivated' ? 'Deactivated' : 'Dismissed'),
              span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } }, a.reason || '')),
            btn({ onClick: () => a.kind === 'deactivated' ? reactivate(a.personId) : undoDismiss(a.id),
              style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } },
              a.kind === 'deactivated' ? '↺ Reactivate' : '↺ Undo'),
          ))),
    )),
  );
}

// ============================================================================
// Admin > Policies
// ============================================================================
// ============================================================================
// Admin > Routing -- who approves what. Resolution order (engine/time-off.js's
// resolveApprovalChain, unchanged by this UI): an individual override > a store override >
// the org-wide default. Without at least an org-wide default row, a submitted request's
// approval chain snapshots to [] -- not a crash, just no formally resolvable approver, so the
// banner below says that plainly rather than letting an admin discover it by submitting a test
// request.
// ============================================================================
const STORE_OPTIONS = Object.keys(STORE_NAMES).sort((a, b) => sNameC(a).localeCompare(sNameC(b)));

function AdminRoutingTab({ routing, roster, onChanged }) {
  const [scope, setScope] = useState('org');
  const [loc, setLoc] = useState(STORE_OPTIONS[0] || '');
  const [personId, setPersonId] = useState('');
  const [stepOrder, setStepOrder] = useState('1');
  const [approverPersonId, setApproverPersonId] = useState('');
  const [escalateAfterHours, setEscalateAfterHours] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const approverOptions = roster.filter(r => r.personId); // only a real login can be an approver
  const requesterOptions = roster.filter(r => r.personId);
  const nameOf = pid => roster.find(r => r.personId === pid)?.name || pid;

  async function addRow() {
    if (!approverPersonId) { setMsg('Pick an approver first.'); return; }
    if (scope === 'store' && !loc) { setMsg('Pick a store first.'); return; }
    if (scope === 'person' && !personId) { setMsg('Pick a person first.'); return; }
    setSaving(true); setMsg('');
    const { error } = await saveTimeOffApprovalRoutingRow({
      loc: scope === 'store' ? loc : null,
      personId: scope === 'person' ? personId : null,
      stepOrder: Number(stepOrder) || 1,
      approverPersonId,
      escalateAfterHours: escalateAfterHours ? Number(escalateAfterHours) : null,
    });
    setSaving(false);
    if (error) { setMsg('Could not save: ' + error); return; }
    setApproverPersonId(''); setEscalateAfterHours(''); setStepOrder('1'); setMsg('Added.');
    onChanged();
  }

  async function removeRow(id) {
    await deleteTimeOffApprovalRoutingRow(id);
    onChanged();
  }

  const orgRows = routing.filter(r => !r.loc && !r.personId);
  const storeRows = routing.filter(r => r.loc);
  const personRows = routing.filter(r => r.personId);

  function rowLine(r) {
    return `step ${r.stepOrder} → ${nameOf(r.approverPersonId)}` + (r.escalateAfterHours ? ` (escalates after ${r.escalateAfterHours}h)` : '');
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    Banner({ tone: orgRows.length ? 'info' : 'warn' },
      orgRows.length
        ? 'Resolution order for a new request: an individual override, then a store override, then this org-wide default.'
        : 'No org-wide default is configured yet -- any store or person without their own override will submit with no resolvable approver. Add at least one org-wide row below.'),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Add a routing step'),
      div({ style: { display: 'flex', gap: 8 } },
        [['org', 'Org-wide default'], ['store', 'Store override'], ['person', 'Individual override']].map(([id, label]) => btn({
          key: id, onClick: () => setScope(id),
          style: { flex: 1, padding: '8px', borderRadius: 8, border: scope === id ? '1.5px solid var(--good)' : '.5px solid var(--bdr)',
            background: scope === id ? 'var(--surf2)' : 'transparent', fontWeight: 700, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' },
        }, label)),
      ),
      scope === 'store' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store'),
        h('select', { value: loc, onChange: e => setLoc(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          STORE_OPTIONS.map(l => h('option', { key: l, value: l }, sNameC(l))))),
      scope === 'person' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'For this specific person'),
        h('select', { value: personId, onChange: e => setPersonId(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: '' }, '— choose —'),
          requesterOptions.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
      div({ style: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Approver'),
          h('select', { value: approverPersonId, onChange: e => setApproverPersonId(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            h('option', { value: '' }, '— choose —'),
            approverOptions.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Step'),
          h('input', { type: 'number', min: 1, value: stepOrder, onChange: e => setStepOrder(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Escalate after (hrs)'),
          h('input', { type: 'number', min: 1, value: escalateAfterHours, placeholder: 'never', onChange: e => setEscalateAfterHours(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      btn({ onClick: addRow, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Saving…' : 'Add step'),
    )),
    [
      ['Org-wide default', orgRows],
      ['Store overrides', storeRows],
      ['Individual overrides', personRows],
    ].map(([title, rows]) => card(div({ style: { padding: 16 }, key: title },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `${title} · ${rows.length}`),
      !rows.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, rows.map(r =>
          div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div({ style: { fontSize: 12, color: 'var(--text2)' } },
              (r.loc ? sNameC(unpadLoc(r.loc)) + ' · ' : r.personId ? nameOf(r.personId) + ' · ' : '') + rowLine(r)),
            btn({ onClick: () => removeRow(r.id), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove'),
          ))),
    ), { key: title })),
  );
}

// ============================================================================
// Admin > Policies' blackout-dates section -- was read-only text (saveTimeOffBlackoutDate/
// deleteTimeOffBlackoutDate already existed in src/lib/supabase.js, same gap shape Routing had
// before this pass). `requiresLevel` null = "no override allowed, period" (schema-time-off.sql's
// own wording); a chosen level lets anyone at or above that seniority override the window for an
// approval -- the picker shows role LABELS but stores the LEVEL int, since several roles share a
// level and the gate is level-based, not role-id-based (src/engine/permissions.js's own ladder).
// ============================================================================
function AdminBlackoutsTab({ blackouts, onChanged }) {
  const [scope, setScope] = useState('org');
  const [loc, setLoc] = useState(STORE_OPTIONS[0] || '');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [requiresLevel, setRequiresLevel] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  async function addRow() {
    if (!startDate || !endDate) { setMsg('Pick a start and end date first.'); return; }
    setSaving(true); setMsg('');
    const { error } = await saveTimeOffBlackoutDate({
      loc: scope === 'store' ? loc : null,
      startDate, endDate, reason: reason || null,
      requiresLevel: requiresLevel === '' ? null : Number(requiresLevel),
    });
    setSaving(false);
    if (error) { setMsg('Could not save: ' + error); return; }
    setStartDate(''); setEndDate(''); setReason(''); setRequiresLevel(''); setMsg('Added.');
    onChanged();
  }

  async function removeRow(id) {
    await deleteTimeOffBlackoutDate(id);
    onChanged();
  }

  return card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
    div({ style: { fontWeight: 700, fontSize: 13 } }, 'Blackout dates'),
    div({ style: { display: 'flex', gap: 8 } },
      [['org', 'Org-wide'], ['store', 'Specific store']].map(([id, label]) => btn({
        key: id, onClick: () => setScope(id),
        style: { flex: 1, padding: '8px', borderRadius: 8, border: scope === id ? '1.5px solid var(--good)' : '.5px solid var(--bdr)',
          background: scope === id ? 'var(--surf2)' : 'transparent', fontWeight: 700, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' },
      }, label)),
    ),
    scope === 'store' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store'),
      h('select', { value: loc, onChange: e => setLoc(e.target.value),
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
        STORE_OPTIONS.map(l => h('option', { key: l, value: l }, sNameC(l))))),
    div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
        h('input', { type: 'date', value: startDate, onChange: e => setStartDate(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
        h('input', { type: 'date', value: endDate, onChange: e => setEndDate(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
    ),
    div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Reason (optional)'),
      h('input', { type: 'text', value: reason, onChange: e => setReason(e.target.value), placeholder: 'e.g. Christmas blackout',
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
    div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Who can override this window'),
      h('select', { value: requiresLevel, onChange: e => setRequiresLevel(e.target.value),
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
        h('option', { value: '' }, 'No override allowed, period'),
        OVERRIDE_LEVELS.map(({ level, label }) => h('option', { key: level, value: level }, label + ' and above')))),
    msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
    btn({ onClick: addRow, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
      saving ? 'Saving…' : 'Add blackout window'),
    div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 10, marginTop: 4 } },
      !blackouts.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No blackout windows on file.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, blackouts.map(b =>
          div({ key: b.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div({ style: { fontSize: 12, color: 'var(--text2)' } },
              `${fmtDate(b.startDate)} – ${fmtDate(b.endDate)} · ${b.loc ? sNameC(unpadLoc(b.loc)) : 'org-wide'}${b.reason ? ' · ' + b.reason : ''}` +
              (b.requiresLevel != null ? ` · overridable by ${(OVERRIDE_LEVELS.find(o => o.level === b.requiresLevel)?.label) || 'level ' + b.requiresLevel} and above` : ' · no override allowed')),
            btn({ onClick: () => removeRow(b.id), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove'),
          ))),
    ),
  ));
}

function AdminPoliciesTab({ policies, routing, blackouts, admins, roster, onChanged }) {
  const [form, setForm] = useState(policies || {});
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(policies || {}); }, [policies]);

  async function save() {
    setSaving(true);
    await saveTimeOffPolicies(form);
    setSaving(false);
    onChanged();
  }

  const nameOf = personId => roster.find(r => r.personId === personId)?.name || personId;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Org-wide defaults'),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Vacation days / year'),
          h('input', { type: 'number', value: form.vacationDaysPerYear ?? '', onChange: e => setForm({ ...form, vacationDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'PTO days / year'),
          h('input', { type: 'number', value: form.ptoDaysPerYear ?? '', onChange: e => setForm({ ...form, ptoDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Carryover rule'),
        h('select', { value: form.carryoverRule || 'use_it_or_lose_it', onChange: e => setForm({ ...form, carryoverRule: e.target.value }),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: 'use_it_or_lose_it' }, 'Use it or lose it'),
          h('option', { value: 'capped_carryover' }, 'Capped carryover'),
          h('option', { value: 'unlimited_carryover' }, 'Unlimited carryover'))),
      btn({ onClick: save, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Saving…' : 'Save defaults'),
    )),
    h(AdminBlackoutsTab, { blackouts, onChanged }),
    card(div({ style: { padding: 16 } },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, 'Time Off Admins'),
      !admins.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No explicit grants yet -- admin/owner roles already bypass this.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } }, admins.map(a =>
          div({ key: a.personId, style: { fontSize: 12, color: 'var(--text2)' } }, `${nameOf(a.personId)}${a.superAdmin ? ' (super admin)' : ''}`))),
    )),
  );
}

// ============================================================================
// Shell
// ============================================================================
export function TimeOffPanel({ onClose }) {
  const [me, setMe] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [tab, setTab] = useState('request');
  const [adminTab, setAdminTab] = useState('users');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [policies, setPolicies] = useState(null);
  const [balances, setBalances] = useState([]);
  const [requests, setRequests] = useState([]);
  const [routing, setRouting] = useState([]);
  const [blackouts, setBlackouts] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [eligibleRoster, setEligibleRoster] = useState([]);
  const [accountStatus, setAccountStatus] = useState([]);
  const [dismissals, setDismissals] = useState([]);
  const [staffAssignments, setStaffAssignments] = useState([]);
  const [statusChanges, setStatusChanges] = useState(null);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      let myProfile = null;
      if (supabase) {
        const { data: userRes } = await supabase.auth.getUser();
        const uid = userRes?.user?.id || null;
        if (uid) {
          const { data } = await supabase.from('profiles').select('id, name, email, role, accessible_locs, person').eq('id', uid).maybeSingle();
          myProfile = data || null;
        }
      }
      setMe(myProfile);
      const [adminRows, pol, bal, reqs, route, black, profRows, lzRoster, lzContact, assignRows, status, dism] = await Promise.all([
        loadTimeOffAdmins(), loadTimeOffPolicies(), loadTimeOffBalances({ year: YEAR() }), loadTimeOffRequests({}),
        loadTimeOffApprovalRouting(), loadTimeOffBlackoutDates(), loadTimeOffEligibleProfiles(),
        loadLifelenzEmployeeRoster(), loadLifelenzEmployeeContact(), loadStaffAssignments(),
        loadTimeOffAccountStatus(), loadTimeOffExceptionDismissals(),
      ]);
      setAdmins(adminRows);
      setPolicies(pol);
      setBalances(bal);
      setRequests(reqs);
      setRouting(route);
      setBlackouts(black);
      setProfiles(profRows);
      setAccountStatus(status);
      setDismissals(dism);
      setStaffAssignments(assignRows);
      setEligibleRoster(buildEligibleRoster({ profiles: profRows, staffAssignments: assignRows, lifelenzRoster: lzRoster, lifelenzContact: lzContact }));
      const amIAdmin = !!myProfile && (myProfile.role === 'admin' || myProfile.role === 'owner' || adminRows.some(a => a.personId === myProfile.id));
      setIsAdmin(amIAdmin);
      // Only Sync Exceptions reads the roster change log, and only admins see that tab -- skip the
      // request for everyone else. null = log unavailable (draft migration not run yet) -> the
      // tab falls back to snapshot-only detection; see detectSyncExceptions().
      setStatusChanges(amIAdmin ? await loadLifelenzRosterStatusChanges() : null);
    } catch (e) {
      setError('Failed to load Time Off data: ' + (e?.message || String(e)));
    }
    setLoading(false);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const profilesById = useMemo(() => {
    const m = {};
    for (const p of profiles) m[p.id] = p;
    return m;
  }, [profiles]);

  if (loading) return div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…');
  if (!supabase) return div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Time Off needs a live connection -- not available in local-only mode.');

  const iOversee = requests.some(r => r.personId !== me?.id && r.status === 'pending');
  const TABS = [
    { id: 'request', label: 'My Time Off' },
    iOversee && { id: 'approvals', label: 'Approvals' },
    isAdmin && { id: 'admin', label: 'Admin' },
  ].filter(Boolean);

  return div({ style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    error && div({ style: { padding: '8px 14px', color: 'var(--crit)', fontSize: 12 } }, error),
    div({ style: { display: 'flex', gap: 6, padding: '10px 14px', borderBottom: '.5px solid var(--bdr)' } },
      TABS.map(t => btn({
        key: t.id, onClick: () => setTab(t.id),
        style: { padding: '8px 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 700, fontSize: 12.5,
          background: tab === t.id ? 'var(--surf2)' : 'transparent', color: tab === t.id ? 'var(--text)' : 'var(--text2)' },
      }, t.label)),
    ),
    div({ style: { flex: 1, overflowY: 'auto', padding: 16 } },
      tab === 'request' && h(RequestTab, { me, balances, requests, blackouts, routing, profilesById, staffAssignments, roster: eligibleRoster, onSubmitted: loadAll }),
      tab === 'approvals' && h(ApprovalsTab, { me, requests, profilesById, onDecided: loadAll }),
      tab === 'admin' && div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        div({ style: { display: 'flex', gap: 6 } },
          ['users', 'sync', 'routing', 'policies'].map(id => btn({
            key: id, onClick: () => setAdminTab(id),
            style: { padding: '6px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', cursor: 'pointer', fontSize: 11.5, fontWeight: 700,
              background: adminTab === id ? 'var(--surf2)' : 'transparent', color: adminTab === id ? 'var(--text)' : 'var(--text2)' },
          }, id === 'users' ? 'Users & Balances' : id === 'sync' ? 'Sync Exceptions' : id === 'routing' ? 'Routing' : 'Policies')),
        ),
        adminTab === 'users' && h(AdminUsersTab, { roster: eligibleRoster, balances, admins, onChanged: loadAll, onGoToSync: () => setAdminTab('sync'), statusChanges, accountStatus, dismissals }),
        adminTab === 'sync' && h(AdminSyncTab, { roster: eligibleRoster, accountStatus, dismissals, statusChanges, onChanged: loadAll }),
        adminTab === 'routing' && h(AdminRoutingTab, { routing, roster: eligibleRoster, onChanged: loadAll }),
        adminTab === 'policies' && h(AdminPoliciesTab, { policies, routing, blackouts, admins, roster: eligibleRoster, onChanged: loadAll }),
      ),
    ),
  );
}
