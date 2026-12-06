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
import {
  buildEligibleRoster, detectSyncExceptions, resolveApprovalChain, availableDays, blackoutConflicts,
  daysRequested, roleLevel, teamCalendarMonth, timeOffUtilizationReport, timeOffReportCsvRows,
} from '../engine/time-off.js';
import { resolveJobTitleByCode } from '../engine/lifelenz-shift-jobs.js';
import { sNameC, unpadLoc, STORE_NAMES, INV_ORG_COORDS } from '../constants.js';
import { DEFAULT_ROLES } from '../engine/permissions.js';
import { Avatar, StatusPill, Eyebrow, PageTitle, SegmentedPills, StepCircle, DateChip, IconButton, UnderlineTabs } from '../components/PersonBadge.js';
import { ModalShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import { reportScopeLabel } from '../components/ReportShell.js';
import { exportReportCSV } from '../utils/report-export.js';
import { thisWeek, dKey } from '../utils/date.js';

// Shared location hierarchy for this panel's two NEW location controls (Users & Balances' "All
// Stores" filter, Reports' scope selector) -- same buildLocationHierarchy() every other
// LocationSelector consumer in this app uses (composite-indices.js, above-store-onepager.js),
// built once over every store the app knows about, not re-derived per render.
const ALL_LOCS = Object.keys(STORE_NAMES);
const _locTree = buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);

// Supabase's magic-link redirect target -- byte-identical to src/views/admin.js's own sendInvite()
// computation (not extracted into a shared helper for a 2-line, 2-call-site expression). Kept here
// rather than guessed at, since getting this wrong sends a real invite email with a dead link.
function _inviteRedirectTo() {
  return window.location.origin + (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
}

function roleColor(roleId) {
  return DEFAULT_ROLES.find(r => r.id === roleId)?.color || '#64748b';
}
function roleLabelOf(roleId) {
  return DEFAULT_ROLES.find(r => r.id === roleId)?.label || roleId || '—';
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
const BUCKET_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid' };
// Hoisted to module scope (2026-12-06, Team Calendar pass) -- was a local const inside RequestTab
// only; ApprovalsTab/TeamCalendarTab/PersonDrilldownModal all render the same status pill and must
// agree on its color, same "don't let two call sites drift" reasoning as everywhere else in this file.
const STATUS_TONE = { pending: 'warn', approved: 'good', denied: 'crit', cancelled: 'muted' };
// Request-type dot color for the Team Calendar's day cells -- theme tokens only (CLAUDE.md: never
// hardcode a mockup's literal hex). Vacation gets the accent gold (the mockup's primary color for
// its vacation legend swatch); PTO gets --good (a second, clearly distinct hue); unpaid --text3
// (deliberately muted -- it's the exception bucket, not a normal benefit day).
const BUCKET_DOT_COLOR = { vacation: 'var(--accent,#f5bc00)', pto: 'var(--good)', unpaid: 'var(--text3)' };
const DOW_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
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

// REAL BUG, found and fixed in this pass (2026-12-06 visual-polish): every call site in this file
// invokes this as a plain helper -- `Banner({ tone: 'warn' }, 'text')`, the SAME (props, ...children)
// convention `card()`/`div()`/`span()` above use -- never as a real React component via
// `h(Banner, {...}, 'text')`. The function used to be written as a genuine component
// (`function Banner({ tone, children })`, destructuring children OFF THE PROPS OBJECT), so every
// one of those plain-helper-style calls silently passed its message as a second, discarded JS
// argument -- `children` was always undefined, and EVERY banner in this panel rendered as an
// empty colored box with no text. Measured directly in the running app (not just inferred): the
// banner divs rendered with zero text content in the actual DOM. This affected banners already
// shipped before this pass (RequestTab's overlap/blackout banners, AdminSyncTab's two
// instructional banners, AdminRoutingTab's resolution-order banner) as well as the new
// blackout-conflict banner this pass adds to ApprovalsTab -- fixing the signature here fixes
// all of them at once, with no call-site changes needed. Regression coverage:
// src/__tests__/time-off-banner-render.test.js.
export function Banner(props = {}, children) {
  const { tone = 'info' } = props;
  // Supports BOTH calling conventions: every real call site in this file uses the (props,
  // ...children) helper style (`Banner({ tone: 'warn' }, 'text')`, same as `card()`/`div()`
  // above) -- that's `children` as this function's own second parameter. A genuine
  // `h(Banner, { tone, children: 'text' })` / JSX call instead puts it on `props.children`
  // (React only ever calls a component with ONE argument). Reading whichever is actually
  // present is what makes both work; reading `children` only off the destructured props (the
  // pre-fix signature) silently dropped every (props, ...children)-style call's message.
  const content = children !== undefined ? children : props.children;
  const colors = { info: ['var(--surf2)', 'var(--text2)'], warn: ['var(--surf2)', 'var(--warn)'], crit: ['var(--surf2)', 'var(--crit)'] };
  const [bg, fg] = colors[tone] || colors.info;
  return div({ style: { background: bg, color: fg, borderRadius: 10, padding: '10px 14px', fontSize: 12, lineHeight: 1.5 } }, content);
}

// ============================================================================
// My Time Off
// ============================================================================
export function RequestTab({ me, balances, requests, blackouts, routing, profilesById, staffAssignments, roster, onSubmitted }) {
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

  const currentBal = bucket === 'vacation' ? vacBal : ptoBal;
  const currentAvail = currentBal ? availableDays(currentBal) : null;
  const afterApproval = currentAvail != null ? currentAvail - nDays : null;

  // Approval-chain PREVIEW -- same resolution submit() snapshots, just read-only ahead of time so
  // the requester knows who will see this before they send it. Chain resolution never depends on
  // the dates themselves (loc/person only), so this is stable while the user is still picking dates.
  const previewChain = useMemo(() => {
    const rawChain = resolveApprovalChain({ personId: me?.id, loc, routingRows: routing, personKey: me?.person, staffAssignments });
    return rawChain.map(step => {
      const row = step.approverPersonId ? roster.find(r => r.personId === step.approverPersonId)
        : step.approverPersonKey ? roster.find(r => r.personKey === step.approverPersonKey) : null;
      return { name: row?.name || step.approverPersonKey || 'Unassigned', role: row?.role || null };
    });
  }, [me?.id, me?.person, loc, routing, staffAssignments, roster]);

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
    div(null, h(Eyebrow, null, loc ? sNameC(loc) : 'My Time Off'), h(PageTitle, null, 'My Time Off')),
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
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      div({ style: { fontSize: 14, fontWeight: 700 } }, 'Request time off'),
      h(SegmentedPills, {
        fill: true, value: bucket, onChange: setBucket,
        options: [
          { id: 'vacation', label: 'Vacation', sub: vacBal ? `${availableDays(vacBal).toFixed(1)} available` : '— available' },
          { id: 'pto', label: 'PTO', sub: ptoBal ? `${availableDays(ptoBal).toFixed(1)} available` : '— available' },
        ],
      }),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
          h('input', { type: 'date', value: startDate, onChange: e => setStartDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
          h('input', { type: 'date', value: endDate, onChange: e => setEndDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      nDays > 0 && div({ style: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
        borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)',
      } },
        div(null,
          div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Current balance'),
          div({ style: { fontSize: 16, fontWeight: 800 } }, currentAvail != null ? `${currentAvail.toFixed(1)} days` : '—')),
        span({ style: { fontSize: 18, color: 'var(--text3)' } }, '→'),
        div(null,
          div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'If approved'),
          div({ style: { fontSize: 16, fontWeight: 800, color: afterApproval != null && afterApproval < 0 ? 'var(--crit)' : 'var(--text)' } },
            afterApproval != null ? `${afterApproval.toFixed(1)} days` : '—')),
        div({ style: { fontSize: 11, color: 'var(--text3)', textAlign: 'right' } }, `${nDays} day${nDays === 1 ? '' : 's'} requested`),
      ),
      overlapCount > 0 && Banner({ tone: 'warn' }, `${overlapCount} teammate${overlapCount === 1 ? '' : 's'} already off these dates. Who, specifically, is visible to your approver, not to you -- they'll weigh it when they decide.`),
      conflicts.length > 0 && Banner({ tone: 'crit' }, `Falls inside a blackout window: ${conflicts.map(c => c.reason || 'restricted period').join('; ')}.`),
      h('textarea', { value: note, onChange: e => setNote(e.target.value), placeholder: 'Note (optional)', rows: 2,
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' } }),

      div(null,
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 8 } }, 'Who will review this'),
        div({ style: { display: 'flex', alignItems: 'flex-start', overflowX: 'auto', paddingBottom: 4 } },
          [{ name: me?.name || me?.email || 'You', role: me?.role, you: true }, ...previewChain].map((s, i, arr) => ([
            i > 0 && div({ key: 'line' + i, style: { height: 2, background: 'var(--bdr2)', flex: '1 0 20px', marginTop: 14, minWidth: 20 } }),
            div({ key: 'step' + i, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, width: 84, flexShrink: 0 } },
              h(StepCircle, { n: i + 1, state: i === 0 ? 'done' : 'pending' }),
              h(Avatar, { name: s.you ? 'You' : s.name, color: roleColor(s.role), size: 26 }),
              div({ style: { fontSize: 11, fontWeight: 700, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 84 } }, s.you ? 'You' : s.name),
              div({ style: { fontSize: 9.5, color: 'var(--text3)', textAlign: 'center' } }, s.you ? 'Requester' : roleLabelOf(s.role)),
            ),
          ])),
        ),
        !previewChain.length && div({ style: { fontSize: 11, color: 'var(--warn)', marginTop: 6 } }, 'No approver is configured for your store yet -- an admin needs to set up Routing before this can be sent.'),
      ),

      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      btn({ onClick: submit, disabled: saving || !startDate || !endDate,
        style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Submitting…' : 'Submit request'),
    )),
    card(div({ style: { padding: 16 } },
      div({ style: { fontSize: 14, fontWeight: 700, marginBottom: 10 } }, 'My requests'),
      !myRequests.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No requests yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, myRequests.map(r =>
          div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
              h(DateChip, { iso: r.startDate }),
              div(null,
                span({ style: { fontWeight: 700, fontSize: 12.5 } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)}–${fmtDate(r.endDate)}`),
                span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } }, `${r.daysRequested} day${r.daysRequested === 1 ? '' : 's'}`))),
            div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 } },
              h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
              r.status === 'pending' && btn({ onClick: () => cancel(r.id),
                style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Cancel')),
          ))),
    )),
  );
}

// ============================================================================
// Approvals -- blackout-conflict handling (2026-12-06 visual-polish pass): a pending request
// whose dates overlap an active blackout window gets a warn-tone treatment. Whether THIS viewer
// is senior enough to override it is a plain comparison of roleLevel(me.role) against the
// window's own requiresLevel (schema-time-off.sql's "N and above may override" rule, already
// surfaced read-only in Admin > Policies' blackout list) -- no new engine function needed, the
// data and roleLevel() both already exist. requiresLevel===null means "no override, ever," so
// that case never gets a button regardless of seniority. The override path still calls the SAME
// decideTimeOffRequest() a plain approve does (the DB enforces nothing about blackout windows
// today, so there is no separate code path to bypass) and additionally writes an explicit
// 'request.override_approve' audit entry so the override itself -- not just the approval -- is
// on the record.
// ============================================================================
// Pure (no hooks, no Supabase) so it's unit-testable on its own -- see
// src/__tests__/dispatch-time-off-visual-polish-2026-12-06.test.js. Returns null when the
// request has no blackout conflict at all; otherwise { conflicts, canOverride, others }.
// `others` is read straight off the SAME `requests` + `profilesById` the approver's own queue
// already loaded (the approver already sees full names on every request row, by design -- see
// this file's own header), never a new query or a name the requester themselves could see.
export function blackoutOverrideInfo({ request: r, blackouts = [], requests = [], profilesById = {}, myLevel = null }) {
  const conflicts = blackoutConflicts({ startDate: r.startDate, endDate: r.endDate, loc: r.loc, blackoutRows: blackouts });
  if (!conflicts.length) return null;
  const levels = conflicts.map(c => c.requiresLevel).filter(l => l != null);
  const neverOverridable = conflicts.some(c => c.requiresLevel == null);
  const minLevel = levels.length ? Math.min(...levels) : null;
  const canOverride = !neverOverridable && myLevel != null && minLevel != null && myLevel <= minLevel;
  const others = requests
    .filter(x => x.id !== r.id && x.loc && r.loc && unpadLoc(x.loc) === unpadLoc(r.loc)
      && (x.status === 'approved' || x.status === 'pending') && x.startDate <= r.endDate && x.endDate >= r.startDate)
    .map(x => profilesById[x.personId]?.name || profilesById[x.personId]?.email).filter(Boolean);
  return { conflicts, canOverride, others };
}

export function ApprovalsTab({ me, requests, profilesById, blackouts = [], onDecided, onOpenPerson }) {
  const [busyId, setBusyId] = useState(null);
  const pending = requests.filter(r => r.status === 'pending' && r.personId !== me?.id);
  const myLevel = roleLevel(me?.role);

  // KPI row -- both numbers read straight off data already loaded for this tab (no new query).
  const week = thisWeek();
  const weekStartKey = dKey(week.s), weekEndKey = dKey(week.e);
  const offThisWeekCount = requests.filter(r => r.status === 'approved' && r.startDate <= weekEndKey && r.endDate >= weekStartKey).length;

  const blackoutInfo = r => blackoutOverrideInfo({ request: r, blackouts, requests, profilesById, myLevel });

  async function decide(id, status) {
    setBusyId(id);
    await decideTimeOffRequest({ id, status });
    setBusyId(null);
    onDecided();
  }

  async function overrideApprove(r) {
    setBusyId(r.id);
    await decideTimeOffRequest({ id: r.id, status: 'approved' });
    await writeTimeOffAuditLog({
      action: 'request.override_approve', targetType: 'time_off_requests', targetId: r.id,
      after: { loc: r.loc, startDate: r.startDate, endDate: r.endDate, overriddenBy: me?.id },
    });
    setBusyId(null);
    onDecided();
  }

  const kpiRow = div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
    card(div({ style: { padding: 14 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Pending approvals'),
      div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, pending.length))),
    card(div({ style: { padding: 14 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Off this week'),
      div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, offThisWeekCount))),
  );

  if (!pending.length) return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } }, kpiRow,
    div({ style: { fontSize: 12, color: 'var(--text3)', padding: 16 } }, 'Nothing waiting on your decision.'));

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    kpiRow,
    div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, pending.map(r => {
      const who = profilesById[r.personId];
      const bl = blackoutInfo(r);
      return card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10, background: bl ? 'var(--surf2)' : undefined, border: bl ? '.5px solid var(--warn)' : undefined } },
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
          btn({
            onClick: () => onOpenPerson && onOpenPerson(r.personId),
            style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
          },
            h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role) }),
            div(null,
              div({ style: { fontWeight: 700, fontSize: 13.5 } }, (who?.name || who?.email || r.personId) + ' · ' + (BUCKET_LABEL[r.bucket] || r.bucket)),
              div({ style: { fontSize: 12, color: 'var(--text2)', marginTop: 2 } }, `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)} · ${r.daysRequested} day${r.daysRequested === 1 ? '' : 's'}`),
              r.note && div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 4 } }, r.note),
            ),
          ),
          div({ style: { display: 'flex', gap: 10, flex: 'none', alignItems: 'center' } },
            h(IconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => decide(r.id, 'denied') }),
            h(IconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
          ),
        ),
        bl && Banner({ tone: 'warn' },
          `Falls inside a blackout window: ${bl.conflicts.map(c => c.reason || 'restricted period').join('; ')}.` +
          (bl.others.length ? ` Also off those dates: ${bl.others.join(', ')}.` : '')),
        bl && div({ style: { display: 'flex', justifyContent: 'flex-end' } },
          bl.canOverride
            ? btn({ onClick: () => overrideApprove(r), disabled: busyId === r.id,
                style: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--warn)', color: '#000', fontWeight: 700, cursor: 'pointer', fontSize: 12 } }, 'Override & Approve')
            : div({ style: { fontSize: 11, color: 'var(--text3)' } },
                bl.conflicts.some(c => c.requiresLevel == null) ? 'No override is allowed for this window.' : 'Your role isn’t senior enough to override this window.')),
      ), { key: r.id });
    })),
  );
}

// ============================================================================
// Team Calendar (2026-12-06) -- month grid over the SAME `requests`/`blackouts` state every other
// tab already loads (teamCalendarMonth, src/engine/time-off.js -- see its header for why this
// never widens who sees what). Mirrors the mockup's Calendar.dc.html: a month grid color-coded by
// bucket, a banner for any blackout window active right now, click a day to see who's covered by
// it -- and from there, click a name to open that person's own drill-down (onOpenPerson, shared
// with Admin Users & Balances and Approvals -- see PersonDrilldownModal below), or decide a
// pending request without leaving the calendar (reuses the SAME decideTimeOffRequest the
// Approvals tab calls -- onDecided is wired to it one level up, in TimeOffPanel).
// ============================================================================
export function TeamCalendarTab({ me, requests, blackouts, profilesById, onOpenPerson, onDecided }) {
  const today = new Date();
  const [viewY, setViewY] = useState(today.getFullYear());
  const [viewM, setViewM] = useState(today.getMonth() + 1); // 1-12
  const [selectedDk, setSelectedDk] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const month = useMemo(() => teamCalendarMonth({ year: viewY, month: viewM, requests, blackouts }), [viewY, viewM, requests, blackouts]);
  const todayDk = dKey(today);
  const activeBlackouts = useMemo(() => blackouts.filter(b => b.startDate <= todayDk && b.endDate >= todayDk), [blackouts, todayDk]);
  const monthLabel = new Date(viewY, viewM - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  function navMonth(delta) {
    let m = viewM + delta, y = viewY;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setViewM(m); setViewY(y);
  }

  async function decide(id, status) {
    setBusyId(id);
    await onDecided(id, status);
    setBusyId(null);
  }

  const navBtnStyle = { width: 30, height: 30, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', cursor: 'pointer', fontSize: 14, fontWeight: 700 };
  const selectedCell = selectedDk != null ? month.cells.find(c => c.dk === selectedDk) : null;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Approved & pending requests, color-coded by type'), h(PageTitle, null, 'Team Calendar')),
    activeBlackouts.length > 0 && Banner({ tone: 'crit' },
      `Active blackout${activeBlackouts.length === 1 ? '' : 's'} right now: ${activeBlackouts.map(b => `${b.reason || 'restricted period'}${b.loc ? ' (' + sNameC(unpadLoc(b.loc)) + ')' : ' (org-wide)'}`).join('; ')}.`),
    card(div({ style: { padding: 16 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 } },
        btn({ onClick: () => navMonth(-1), style: navBtnStyle, 'aria-label': 'Previous month' }, '←'),
        div({ style: { fontWeight: 800, fontSize: 15 } }, monthLabel),
        btn({ onClick: () => navMonth(1), style: navBtnStyle, 'aria-label': 'Next month' }, '→'),
      ),
      div({ style: { display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 10, fontSize: 10.5, color: 'var(--text3)' } },
        Object.entries(BUCKET_LABEL).map(([id, label]) => div({ key: id, style: { display: 'flex', alignItems: 'center', gap: 5 } },
          span({ style: { width: 9, height: 9, borderRadius: '50%', background: BUCKET_DOT_COLOR[id], display: 'inline-block' } }), label))),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4, marginBottom: 4 } },
        DOW_LETTERS.map((l, i) => div({ key: i, style: { textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--text3)', padding: '2px 0' } }, l))),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4 } },
        ...Array.from({ length: month.firstDOW }).map((_, i) => div({ key: 'blank' + i })),
        ...month.cells.map(cell => {
          const isToday = cell.dk === todayDk;
          const hasBlackout = cell.blackouts.length > 0;
          const seen = new Set(), uniqPeople = [];
          for (const r of cell.people) { if (!seen.has(r.personId)) { seen.add(r.personId); uniqPeople.push(r); } }
          return btn({
            key: cell.dk, onClick: () => setSelectedDk(cell.dk),
            style: {
              minHeight: 58, borderRadius: 8, padding: 4, cursor: 'pointer', textAlign: 'left',
              border: isToday ? '1.5px solid var(--accent,#f5bc00)' : hasBlackout ? '.5px solid var(--crit)' : '.5px solid var(--bdr)',
              background: hasBlackout ? 'var(--surf2)' : 'var(--surf)',
              display: 'flex', flexDirection: 'column', gap: 3,
            },
          },
            div({ style: { fontSize: 11, fontWeight: 700, color: isToday ? 'var(--accent,#f5bc00)' : 'var(--text2)' } }, cell.day),
            div({ style: { display: 'flex', flexWrap: 'wrap', gap: 2 } },
              uniqPeople.slice(0, 4).map(r => h(Avatar, { key: r.id, name: profilesById[r.personId]?.name || profilesById[r.personId]?.email || '?', color: BUCKET_DOT_COLOR[r.bucket] || 'var(--text3)', size: 16 })),
              uniqPeople.length > 4 && span({ style: { fontSize: 9, color: 'var(--text3)', alignSelf: 'center' } }, `+${uniqPeople.length - 4}`)),
          );
        }),
      ),
    )),
    selectedCell && h(ModalShell, {
      title: new Date(selectedCell.dk + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
      subtitle: selectedCell.people.length ? `${selectedCell.people.length} request${selectedCell.people.length === 1 ? '' : 's'} cover this date` : 'No requests cover this date',
      onClose: () => setSelectedDk(null),
    },
      div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        selectedCell.blackouts.map(b => div({ key: b.id }, Banner({ tone: 'crit' },
          `Blackout: ${b.reason || 'restricted period'} · ${b.loc ? sNameC(unpadLoc(b.loc)) : 'org-wide'}`))),
        !selectedCell.people.length && div({ style: { fontSize: 12, color: 'var(--text3)', padding: '8px 0' } }, 'Nobody is off this date.'),
        selectedCell.people.map(r => {
          const who = profilesById[r.personId];
          const canDecide = r.status === 'pending' && r.personId !== me?.id;
          return div({ key: r.id }, card(div({ style: { padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 } },
            btn({
              onClick: () => onOpenPerson && onOpenPerson(r.personId),
              style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
            },
              h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role) }),
              div(null,
                div({ style: { fontWeight: 700, fontSize: 12.5 } }, who?.name || who?.email || r.personId),
                div({ style: { fontSize: 11, color: 'var(--text3)' } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`)),
            ),
            div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
              h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
              canDecide && h(IconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => decide(r.id, 'denied') }),
              canDecide && h(IconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
            ),
          )));
        }),
      ),
    ),
  );
}

// ============================================================================
// Person drill-down (2026-12-06) -- the ONE shared modal every "click a name" affordance in this
// panel opens (Admin > Users & Balances roster rows, Admin > Sync Exceptions rows, Approvals
// request rows, Team Calendar day cells) -- not three ad-hoc popups. Balance and request-history
// are read straight off `balances`/`requests`, the SAME state the rest of this panel already
// loaded under RLS (schema-time-off.sql: "self or overseer read" on both tables) -- if this
// viewer's RLS didn't return a row for this person, it simply isn't in those arrays and nothing
// renders for it here either. This modal adds NO new query and loosens NO existing check; it only
// reformats what the viewer's own RLS-scoped state already contains.
//
// Account status / sync history (owner ask: "for an admin viewer only") is gated explicitly by
// `isAdmin` here, on top of that -- `accountStatus`/`statusChanges` happen to already be loaded
// for every viewer (statusChanges is null unless the viewer IS an admin -- see TimeOffPanel's
// loadAll), but this modal deliberately never surfaces that section to a non-admin regardless,
// per CLAUDE.md's "Employee NAME visibility..." rule drawing the line at sensitive status/sync
// data rather than at names themselves.
// ============================================================================
export function PersonDrilldownModal({ person, me, isAdmin, balances, requests, accountStatus, statusChanges, onClose, onDecide }) {
  const [busyId, setBusyId] = useState(null);
  if (!person) return null;
  const year = YEAR();
  const vacBal = person.personId ? balances.find(b => b.personId === person.personId && b.bucket === 'vacation' && b.year === year) : null;
  const ptoBal = person.personId ? balances.find(b => b.personId === person.personId && b.bucket === 'pto' && b.year === year) : null;
  const history = person.personId ? requests.filter(r => r.personId === person.personId).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')) : [];
  const myStatus = person.personId ? accountStatus.find(s => s.personId === person.personId) : null;
  const myChanges = isAdmin && Array.isArray(statusChanges) && person.personKey
    ? statusChanges.filter(e => e.personKey === person.personKey).sort((a, b) => (b.detectedAt || '').localeCompare(a.detectedAt || ''))
    : [];

  async function decide(id, status) {
    setBusyId(id);
    await onDecide(id, status);
    setBusyId(null);
  }

  return h(ModalShell, {
    title: person.name, subtitle: `${roleLabelOf(person.role)}${person.loc ? ' · ' + sNameC(person.loc) : ''}`,
    icon: h(Avatar, { name: person.name, color: roleColor(person.role) }), onClose,
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      !person.personId && div({ style: { fontSize: 12, color: 'var(--text3)' } },
        'No Time Off account yet' + (person.lifelenzStatus ? ` -- LifeLenz shows them ${person.lifelenzStatus}.` : '.')),
      person.personId && div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
        card(div({ style: { padding: 12 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Vacation available'),
          div({ style: { fontSize: 22, fontWeight: 800, marginTop: 4 } }, vacBal ? availableDays(vacBal).toFixed(1) : '—'))),
        card(div({ style: { padding: 12 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'PTO available'),
          div({ style: { fontSize: 22, fontWeight: 800, marginTop: 4 } }, ptoBal ? availableDays(ptoBal).toFixed(1) : '—')))),
      person.personId && myStatus && myStatus.status === 'deactivated' && Banner({ tone: 'crit' }, `Account deactivated${myStatus.reason ? ': ' + myStatus.reason : ''}.`),
      person.personId && div(null,
        div({ style: { fontSize: 13, fontWeight: 700, marginBottom: 8 } }, `Request history · ${history.length}`),
        !history.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No requests on file.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, history.map(r => {
            const canDecide = r.status === 'pending' && r.personId !== me?.id;
            return div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
              div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                h(DateChip, { iso: r.startDate }),
                div(null,
                  span({ style: { fontWeight: 700, fontSize: 12 } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)}–${fmtDate(r.endDate)}`),
                  span({ style: { marginLeft: 8, fontSize: 10.5, color: 'var(--text3)' } }, `${r.daysRequested} day${r.daysRequested === 1 ? '' : 's'}`))),
              div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
                canDecide && h(IconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => decide(r.id, 'denied') }),
                canDecide && h(IconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
              ));
          }))),
      isAdmin && (myChanges.length > 0 || person.lifelenzStatus) && div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        div({ style: { fontSize: 13, fontWeight: 700, marginBottom: 8 } }, 'Account & sync (admin only)'),
        person.lifelenzStatus && div({ style: { fontSize: 11.5, color: 'var(--text3)', marginBottom: 6 } }, `LifeLenz status: ${person.lifelenzStatus}`),
        !myChanges.length ? div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'No sync-exception history on file.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } }, myChanges.slice(0, 8).map((e, i) =>
            div({ key: i, style: { fontSize: 11, color: 'var(--text3)' } },
              `${e.changedAt || '?'} -- ${e.priorStatus || '?'} → ${e.newStatus || '?'}`))),
      ),
    ),
  );
}

// ============================================================================
// Admin > Users & Balances
// ============================================================================
// "Invite from LifeLenz Roster" -- picks an eligibleRoster row that doesn't have a Time Off
// account yet (!row.personId) and sends it a REAL magic-link sign-in (supabase.auth.signInWithOtp,
// byte-identical to src/admin.js's own sendInvite() mechanism -- see _inviteRedirectTo() above),
// then marks the Sync Exception "invited" via the SAME dismissTimeOffException({reason:'invited'})
// AdminSyncTab's own invite() button already calls (grepped for it per the task's own instruction
// rather than inventing a second invite/dismiss path). AdminSyncTab's existing call only ever did
// the dismiss half -- it labeled a candidate "invited" without actually sending anything, which is
// a real pre-existing gap this modal closes for both entry points at once (any caller reusing
// `inviteFromRoster` below, including this one, now gets a real send).
export function RosterInviteModal({ roster, onChanged, onClose }) {
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState(null);
  const [msgByKey, setMsgByKey] = useState({});
  const candidates = useMemo(() => roster
    .filter(r => !r.personId)
    .filter(r => !search || r.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [roster, search]);

  async function invite(row) {
    if (!row.email) { setMsgByKey(m => ({ ...m, [row.key]: 'No email on file -- cannot send a sign-in link. Use "+ Add User Manually" instead.' })); return; }
    setBusyKey(row.key);
    const { error } = await supabase.auth.signInWithOtp({ email: row.email, options: { emailRedirectTo: _inviteRedirectTo(), data: { name: row.name } } });
    if (error) { setMsgByKey(m => ({ ...m, [row.key]: 'Could not send: ' + error.message })); setBusyKey(null); return; }
    await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'invited' });
    setMsgByKey(m => ({ ...m, [row.key]: `Sign-in link sent to ${row.email}.` }));
    setBusyKey(null);
    onChanged();
  }

  return h(ModalShell, { title: 'Invite from LifeLenz Roster', subtitle: `${candidates.length} on LifeLenz with no Time Off account yet`, onClose },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      h('input', { type: 'text', value: search, onChange: e => setSearch(e.target.value), placeholder: 'Search by name…',
        style: { padding: '8px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } }),
      !candidates.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '12px 0' } }, 'Nobody matches -- everyone active on LifeLenz already has an account, or is already dismissed.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, candidates.map(row =>
          div({ key: row.key, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
              div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
                div(null,
                  div({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name),
                  div({ style: { fontSize: 11, color: 'var(--text3)' } }, (row.loc ? sNameC(row.loc) : 'District/patch') + (row.email ? ' · ' + row.email : ' · no email on file'))),
              ),
              btn({ onClick: () => invite(row), disabled: busyKey === row.key,
                style: { fontSize: 11, padding: '6px 12px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: busyKey === row.key ? .6 : 1 } },
                busyKey === row.key ? 'Sending…' : 'Invite'),
            ),
            msgByKey[row.key] && div({ style: { fontSize: 11, color: msgByKey[row.key].startsWith('Could not') || msgByKey[row.key].startsWith('No email') ? 'var(--crit)' : 'var(--good)', padding: '0 10px' } }, msgByKey[row.key]),
          ))),
    ),
  );
}

// "+ Add User Manually" -- Full name / Email / Role / Store scope / App-access toggle, per the
// mockup's second screenshot. Sends the SAME real magic-link invite admin.js's own Users tab
// sends (supabase.auth.signInWithOtp) -- not a second, parallel user-creation path -- then makes
// a best-effort attempt to apply the chosen role + store scope immediately, via the SAME
// profiles.update({role})/({accessible_locs}) calls admin.js's own updateRole()/saveLocs() make.
// This can genuinely fail: supabase/schema.sql's "profiles: admin all" RLS policy only grants a
// profiles UPDATE to `get_my_role() = 'admin'` literally -- NOT 'owner', and NOT a Time Off Admin
// grant (time_off_admins is its own authority tier, scoped to the time_off_* tables only, per this
// file's own header and memory/project-time-off-system.md). A Time Off Admin who isn't role
// 'admin' will see the invite send successfully and the role/store apply attempt fail with a real
// RLS error, surfaced honestly below -- never silently swallowed or reported as success. (A brand
// new `auth.users` row -- and so its `profiles` row, via schema.sql's handle_new_user() trigger --
// is created as soon as the OTP is requested, not only after the person clicks the link; that's why
// this looks the profile up right after sending rather than waiting for a real login, matching
// admin.js's own sendInvite()'s ~2.5s reload-the-list timing.)
//
// The App-access toggle is REAL, interactive UI -- not disabled -- but per this dispatch's explicit
// instruction, its "Time Off only" position does not yet restrict anything: a parallel, separate
// dispatch is wiring the real panel_access_overrides table this would need, and this dispatch does
// not depend on code that may not exist yet. Every invite from this form ships with normal
// role-based access (what "Full Meridian access" means) regardless of which position is selected,
// with an honest inline note next to the toggle when "Time Off only" is picked -- never a silent
// pretend-restriction.
const MANUAL_ROLE_OPTIONS = DEFAULT_ROLES.filter(r => r.id !== 'admin' && r.id !== 'owner');

export function AddUserManuallyModal({ onChanged, onClose }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('manager');
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const [access, setAccess] = useState('full');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  async function send() {
    if (!name.trim() || !email.trim()) { setMsg('Full name and email are both required.'); return; }
    setSaving(true); setMsg('');
    const { error: inviteErr } = await supabase.auth.signInWithOtp({
      email: email.trim(), options: { emailRedirectTo: _inviteRedirectTo(), data: { name: name.trim() } },
    });
    if (inviteErr) { setMsg('Could not send invite: ' + inviteErr.message); setSaving(false); return; }

    const accessLocs = locValue.level === 'all' ? null : locationSelectorLocs(locValue, _locTree);
    // Best-effort only -- see this function's own header comment on why this can legitimately fail.
    await new Promise(r => setTimeout(r, 1500));
    const { data: prof, error: findErr } = await supabase.from('profiles').select('id').eq('email', email.trim()).maybeSingle();
    let applyNote;
    if (findErr || !prof?.id) {
      applyNote = 'Their account hasn’t shown up here yet -- set their role and store on their Users & Balances row once it appears (usually within a few seconds).';
    } else {
      const { error: updErr } = await supabase.from('profiles').update({ role, accessible_locs: accessLocs }).eq('id', prof.id);
      applyNote = updErr
        ? `Role/store could not be set automatically (${updErr.message}). An Owner/Admin will need to set them on the Users & Balances row.`
        : 'Role and store were set.';
    }
    setSaving(false);
    setMsg(`Invite sent to ${email.trim()}. ${applyNote}`);
    onChanged();
  }

  return h(ModalShell, { title: 'Add a user manually', subtitle: 'Sends a real sign-in link -- the same invite Admin > Users sends', onClose },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Full name'),
        h('input', { type: 'text', value: name, onChange: e => setName(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Email'),
        h('input', { type: 'email', value: email, onChange: e => setEmail(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Role'),
        h('select', { value: role, onChange: e => setRole(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          MANUAL_ROLE_OPTIONS.map(r => h('option', { key: r.id, value: r.id }, r.label)))),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store / scope'),
        h(LocationSelector, { stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, mode: 'full', variant: 'dropdown', value: locValue, onChange: setLocValue })),
      div(null,
        div({ style: { fontSize: 11, color: 'var(--text2)', marginBottom: 4 } }, 'App access'),
        h(SegmentedPills, { value: access, onChange: setAccess, options: [{ id: 'full', label: 'Full Meridian access' }, { id: 'timeoff_only', label: 'Time Off only' }] }),
        access === 'timeoff_only' && div({ style: { fontSize: 11, color: 'var(--warn)', marginTop: 6 } },
          'Scoped access takes effect once the access-control rollout lands -- this invite ships with normal role-based access for now.')),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--text2)' } }, msg),
      div({ style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
        btn({ onClick: onClose, style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontWeight: 700 } }, 'Cancel'),
        btn({ onClick: send, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Sending…' : 'Send Invite')),
    ),
  );
}

export function AdminUsersTab({ roster, balances, admins, onChanged, onGoToSync, statusChanges, accountStatus, dismissals, onOpenPerson }) {
  const [editing, setEditing] = useState(null); // key of row being edited
  const [form, setForm] = useState({ vacation: '', pto: '' });
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const [rosterInviteOpen, setRosterInviteOpen] = useState(false);
  const [addUserOpen, setAddUserOpen] = useState(false);
  const year = YEAR();

  // Role filter pills only show roles actually present in the roster -- never a dead filter for
  // a role this district has nobody in.
  const presentRoles = useMemo(() => {
    const s = new Set();
    for (const r of roster) if (r.role) s.add(r.role);
    return ['gm', 'area_supervisor', 'sm_am_dm', 'manager', 'om', 'do', 'vp'].filter(id => s.has(id));
  }, [roster]);
  const roleLabel = id => DEFAULT_ROLES.find(r => r.id === id)?.label || id;

  // "All Stores" location-scope filter -- the SAME shared LocationSelector every other admin
  // panel in this app already uses for exactly this job (composite-indices.js,
  // above-store-onepager.js), not a second hand-rolled dropdown. A district/patch-tier roster row
  // (loc===null -- AS/OM/DO) has no single store to test, so it's excluded once a specific
  // State/Patch/Store scope is picked (same documented tradeoff timeOffUtilizationReport's own
  // header makes for the Reports tab) -- visible again under "All Stores".
  const scopeLocs = useMemo(() => locValue.level === 'all' ? null : locationSelectorLocs(locValue, _locTree), [locValue]);

  const filtered = useMemo(() => roster.filter(r => {
    if (roleFilter !== 'all' && r.role !== roleFilter) return false;
    if (search && !r.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (scopeLocs && (!r.loc || !scopeLocs.includes(unpadLoc(r.loc)))) return false;
    return true;
  }), [roster, roleFilter, search, scopeLocs]);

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
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'All locations · OK & FL'), h(PageTitle, null, 'Users & Balances')),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: () => setRosterInviteOpen(true),
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          'Invite from LifeLenz Roster'),
        btn({ onClick: () => setAddUserOpen(true),
          style: { padding: '9px 14px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          '+ Add User Manually')),
    ),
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
      h(LocationSelector, { stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, mode: 'full', variant: 'dropdown', value: locValue, onChange: setLocValue }),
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
            btn({
              onClick: () => onOpenPerson && onOpenPerson(row),
              style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
            },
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
    rosterInviteOpen && h(RosterInviteModal, { roster, onChanged, onClose: () => setRosterInviteOpen(false) }),
    addUserOpen && h(AddUserManuallyModal, { onChanged, onClose: () => setAddUserOpen(false) }),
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

const SYNC_COLS = '2.2fr .9fr 2.6fr auto';

function _syncTableHeader() {
  return div({ style: { display: 'grid', gridTemplateColumns: SYNC_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
    fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: 560 } },
    span(null, 'Name'), span(null, 'Store'), span(null, 'Why they’re listed'), span(null, ''));
}

function AdminSyncTab({ roster, accountStatus, dismissals, statusChanges, onChanged, onOpenPerson }) {
  const { mode, newOrEligible, flaggedInactive, baselineCount } = useMemo(
    () => detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals }),
    [roster, statusChanges, accountStatus, dismissals]);
  const recentlyActioned = [
    ...accountStatus.filter(s => s.status === 'deactivated').map(s => ({ kind: 'deactivated', ...s })),
    ...dismissals.filter(d => !d.undoneAt).map(d => ({ kind: 'dismissed', ...d })),
  ];
  // "Last compared" -- the real most-recent detectedAt out of the change log we actually have,
  // never a fabricated precise time. Snapshot mode has no log at all, so it can only say "today"
  // (this comparison IS running right now, against whatever the roster loaders just returned).
  const lastComparedRaw = mode === 'change_log' && statusChanges.length
    ? statusChanges.reduce((max, e) => (e.detectedAt && e.detectedAt > max) ? e.detectedAt : max, statusChanges[0].detectedAt || '')
    : null;
  const lastComparedDate = lastComparedRaw ? new Date(lastComparedRaw) : null;
  const lastCompared = lastComparedDate && !isNaN(+lastComparedDate)
    ? lastComparedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;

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

  function syncRow(row, idx, total, actions) {
    return div({ key: row.key, style: {
      display: 'grid', gridTemplateColumns: SYNC_COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 560,
      borderBottom: idx < total - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
    } },
      btn({
        onClick: () => onOpenPerson && onOpenPerson(row),
        style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
      },
        h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
        span({ style: { fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name)),
      span({ style: { fontSize: 12, color: 'var(--text2)' } }, row.loc ? sNameC(row.loc) : 'District/patch'),
      span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, _syncReasonText(row)),
      div({ style: { display: 'flex', gap: 8, justifySelf: 'end' } }, actions(row)),
    );
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null,
      h(Eyebrow, null, 'Compared against the live LifeLenz roster pull'),
      h(PageTitle, null, 'Sync Exceptions'),
      div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, `Last compared: ${lastCompared || 'today'}`)),
    Banner({ tone: 'info' }, 'Runs against the live LifeLenz + org-assignment roster. Nothing here changes anyone’s access on its own -- every row is a suggestion that needs a click. Every action is logged with who did it and when, and nothing below is a dead end: anything actioned by mistake has a one-click way back.'),
    mode === 'snapshot'
      ? Banner({ tone: 'warn' }, 'LifeLenz change history isn’t available yet, so this is a point-in-time comparison only: it can’t tell who is new since the last sync from who has been on the roster all along.')
      : baselineCount > 0 && div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        `Comparing against LifeLenz’s day-over-day change history. ${baselineCount} other LifeLenz ${baselineCount === 1 ? 'person was' : 'people were'} already on the roster before change tracking began and ${baselineCount === 1 ? 'is' : 'are'} not listed as new. Invite them from Users & Balances if needed.`),
    card(div(null,
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderBottom: newOrEligible.length ? 'none' : undefined } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'New or possibly eligible'),
        h(StatusPill, { label: String(newOrEligible.length), tone: newOrEligible.length ? 'warn' : 'muted' })),
      !newOrEligible.length ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { overflowX: 'auto' } }, _syncTableHeader(), newOrEligible.map((row, idx) => syncRow(row, idx, newOrEligible.length, row => [
            btn({ key: 'd', onClick: () => dismiss(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Dismiss'),
            btn({ key: 'i', onClick: () => invite(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer' } }, 'Invite'),
          ]))),
    )),
    card(div(null,
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px' } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Flagged inactive'),
        h(StatusPill, { label: String(flaggedInactive.length), tone: flaggedInactive.length ? 'crit' : 'muted' })),
      !flaggedInactive.length ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { overflowX: 'auto' } }, _syncTableHeader(), flaggedInactive.map((row, idx) => syncRow(row, idx, flaggedInactive.length, row => [
            btn({ key: 't', onClick: () => markTransfer(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Mark as transfer'),
            btn({ key: 'x', onClick: () => deactivate(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--crit)', color: '#fff', cursor: 'pointer' } }, 'Deactivate'),
          ]))),
    )),
    card(div({ style: { padding: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 4 } }, 'Recently actioned'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)', marginBottom: 8 } }, 'Everything here can be reversed -- mistakes aren’t permanent.'),
      !recentlyActioned.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'Nothing actioned yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, recentlyActioned.map((a, i) =>
          div({ key: i, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null,
              h(StatusPill, { label: a.kind === 'deactivated' ? 'Deactivated' : 'Dismissed', tone: a.kind === 'deactivated' ? 'crit' : 'muted' }),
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
  const roleOf = pid => roster.find(r => r.personId === pid)?.role || null;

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

  // Group each scope's rows into its own ordered chain -- a store/person override can itself be
  // multiple steps (step 1 approves first, step 2 escalates to, etc.), and each distinct
  // store/person is its OWN chain, not one flat list. Purely a grouping of the same rows the
  // list already read; resolveApprovalChain's own resolution order is untouched.
  function groupChains(rows, keyFn) {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return [...m.entries()].map(([key, rs]) => ({ key, steps: rs.slice().sort((a, b) => a.stepOrder - b.stepOrder) }));
  }
  const orgChains = groupChains(orgRows, () => 'org');
  const storeChains = groupChains(storeRows, r => r.loc);
  const personChains = groupChains(personRows, r => r.personId);

  function renderChain(chain, heading) {
    return card(div({ style: { padding: 16 }, key: heading + ':' + chain.key },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 10 } }, heading),
      div({ style: { display: 'flex', alignItems: 'flex-start', overflowX: 'auto', paddingBottom: 4 } },
        chain.steps.map((r, i) => ([
          i > 0 && div({ key: 'line' + r.id, style: { height: 2, background: 'var(--bdr2)', flex: '1 0 20px', marginTop: 14, minWidth: 20 } }),
          div({ key: 'step' + r.id, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, width: 108, flexShrink: 0 } },
            h(StepCircle, { n: i + 1, state: i === 0 ? 'active' : 'pending' }),
            h(Avatar, { name: nameOf(r.approverPersonId), color: roleColor(roleOf(r.approverPersonId)), size: 26 }),
            div({ style: { fontSize: 11, fontWeight: 700, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 108 } }, nameOf(r.approverPersonId)),
            div({ style: { fontSize: 9.5, color: 'var(--text3)', textAlign: 'center' } }, roleLabelOf(roleOf(r.approverPersonId))),
            div({ style: { fontSize: 9.5, color: r.escalateAfterHours ? 'var(--warn)' : 'var(--text3)', textAlign: 'center' } },
              r.escalateAfterHours ? `escalates after ${r.escalateAfterHours}h` : 'never escalates'),
            btn({ onClick: () => removeRow(r.id), style: { fontSize: 10.5, padding: '3px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove'),
          ),
        ])),
      ),
    ));
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Who approves what'), h(PageTitle, null, 'Approval Routing')),
    Banner({ tone: orgRows.length ? 'info' : 'warn' },
      orgRows.length
        ? 'Resolution order for a new request: an individual override, then a store override, then this org-wide default.'
        : 'No org-wide default is configured yet -- any store or person without their own override will submit with no resolvable approver. Add at least one org-wide row below.'),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Add a routing step'),
      h(SegmentedPills, {
        value: scope, onChange: setScope,
        options: [
          { id: 'org', label: 'Org-wide default' },
          { id: 'store', label: 'Store override' },
          { id: 'person', label: 'Individual override' },
        ],
      }),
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
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Org-wide default · ${orgChains.length}`),
      !orgChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, orgChains.map(c => renderChain(c, 'Org-wide default')))),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Store overrides · ${storeChains.length}`),
      !storeChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, storeChains.map(c => renderChain(c, sNameC(unpadLoc(c.key)))))),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Individual overrides · ${personChains.length}`),
      !personChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, personChains.map(c => renderChain(c, nameOf(c.key))))),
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

  const BLACKOUT_COLS = '1.8fr 1.1fr 1.6fr 1.6fr auto';

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
  card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
    div({ style: { fontWeight: 700, fontSize: 13 } }, 'Add a blackout window'),
    h(SegmentedPills, { value: scope, onChange: setScope, options: [{ id: 'org', label: 'Org-wide' }, { id: 'store', label: 'Specific store' }] }),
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
    btn({ onClick: addRow, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
      saving ? 'Saving…' : '+ Add Blackout Date'),
  )),
  card(div(null,
    div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, `Blackout dates · ${blackouts.length}`),
    !blackouts.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No blackout windows on file.')
      : div({ style: { overflowX: 'auto' } },
        div({ style: { display: 'grid', gridTemplateColumns: BLACKOUT_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
          fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: 620 } },
          span(null, 'Dates'), span(null, 'Scope'), span(null, 'Reason'), span(null, 'Requires'), span(null, '')),
        blackouts.map((b, idx) => div({ key: b.id, style: {
          display: 'grid', gridTemplateColumns: BLACKOUT_COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 620,
          borderBottom: idx < blackouts.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          span({ style: { fontSize: 12.5, fontWeight: 700 } }, `${fmtDate(b.startDate)} – ${fmtDate(b.endDate)}`),
          span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.loc ? sNameC(unpadLoc(b.loc)) : 'Org-wide'),
          span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.reason || '—'),
          b.requiresLevel != null
            ? h(StatusPill, { label: `${(OVERRIDE_LEVELS.find(o => o.level === b.requiresLevel)?.label) || 'level ' + b.requiresLevel} +`, tone: 'warn' })
            : h(StatusPill, { label: 'No override', tone: 'crit' }),
          btn({ onClick: () => removeRow(b.id), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer', justifySelf: 'end' } }, 'Remove'),
        )),
      ),
  )),
  );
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
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Org-wide'), h(PageTitle, null, 'Grant & Carryover')),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Annual grant'),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Vacation days / year'),
          h('input', { type: 'number', value: form.vacationDaysPerYear ?? '', onChange: e => setForm({ ...form, vacationDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'PTO days / year'),
          h('input', { type: 'number', value: form.ptoDaysPerYear ?? '', onChange: e => setForm({ ...form, ptoDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Grant date -- when the annual grant runs each year'),
        div({ style: { display: 'flex', gap: 8 } },
          h('select', { value: form.grantMonth ?? 1, onChange: e => setForm({ ...form, grantMonth: Number(e.target.value) }),
            style: { flex: 2, padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            MONTH_NAMES.map((m, i) => h('option', { key: i, value: i + 1 }, m))),
          h('select', { value: form.grantDay ?? 1, onChange: e => setForm({ ...form, grantDay: Number(e.target.value) }),
            style: { flex: 1, padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            Array.from({ length: 28 }, (_, i) => i + 1).map(d => h('option', { key: d, value: d }, d))))),

      div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, 'Carryover rule'),
        h(SegmentedPills, {
          value: form.carryoverRule || 'use_it_or_lose_it', onChange: v => setForm({ ...form, carryoverRule: v }),
          options: [
            { id: 'use_it_or_lose_it', label: 'Use it or lose it' },
            { id: 'capped_carryover', label: 'Capped carryover' },
            { id: 'unlimited_carryover', label: 'Unlimited carryover' },
          ],
        }),
        form.carryoverRule === 'capped_carryover' && div({ style: { marginTop: 10, maxWidth: 220 } },
          lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Carryover cap (days)'),
          h('input', { type: 'number', min: 0, value: form.carryoverCapDays ?? '', onChange: e => setForm({ ...form, carryoverCapDays: e.target.value === '' ? null : Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }))),

      div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, 'New-hire proration'),
        h(SegmentedPills, {
          value: form.prorationMethod || 'full_grant_day_one', onChange: v => setForm({ ...form, prorationMethod: v }),
          options: [
            { id: 'full_grant_day_one', label: 'Full grant on day one' },
            { id: 'prorated_by_month', label: 'Prorated by month' },
            { id: 'prorated_by_day', label: 'Prorated by day' },
          ],
        })),

      btn({ onClick: save, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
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
// Admin > Reports (2026-12-06) -- utilization & balance reporting, per AdminReports.dc.html's own
// structure (eyebrow+title, scope selector, "Viewing: …" line, KPI row, utilization-by-store
// breakdown, at-risk-of-forfeiture banner, Export CSV). Everything here is a derivation over
// `balances`/`policies` this panel already loaded for other tabs -- see timeOffUtilizationReport's
// own header comment (engine/time-off.js) for why no new Supabase read was needed.
//
// Scope selector -- the mockup's own hierarchy is Organization / Operator / Patch / Location /
// Individual. This app's shared LocationSelector (components/PanelControls.js) already covers
// All -> State -> Patch -> Store, which maps onto the first four exactly ("Operator" = the
// State tier -- OK/FL ARE the two operators, MCDOK/Emerald Arches, per CLAUDE.md's Organization
// Context); it has no fifth "Individual" leaf, so that's added here as a second control that only
// appears once a single Location is picked (per the task's own "adapt if it needs a leaf this
// app's existing selector doesn't have" instruction) -- not a second parallel location picker.
// ============================================================================
const _OPERATOR_LABEL = { OK: 'Oklahoma (MCDOK)', FL: 'Florida (Emerald Arches)' };

function _reportsScopeLabel(scopeValue, individualPersonId, nameOf) {
  if (individualPersonId) return `Individual: ${nameOf(individualPersonId)}`;
  if (!scopeValue || scopeValue.level === 'all') return 'Organization (all stores)';
  if (scopeValue.level === 'state') return `Operator: ${_OPERATOR_LABEL[scopeValue.id] || scopeValue.id}`;
  if (scopeValue.level === 'patch') return `Patch: ${(_locTree.patches.find(p => p.id === scopeValue.id) || {}).label || scopeValue.id}`;
  if (scopeValue.level === 'store') return `Location: ${sNameC(scopeValue.id)}`;
  return 'Organization (all stores)';
}

export function AdminReportsTab({ balances, policies, roster }) {
  const [scopeValue, setScopeValue] = useState({ level: 'all', id: null });
  const [individualPersonId, setIndividualPersonId] = useState('');
  const year = YEAR();
  const nameOf = pid => roster.find(r => r.personId === pid)?.name || pid;
  const storeLabelOf = loc => sNameC(unpadLoc(loc));

  // A chosen Location's own roster -- the pool the Individual leaf picks from. Reset whenever the
  // location scope changes out from under it, so a stale Individual selection from a PREVIOUS
  // store can never silently keep narrowing the report to someone not even in the new scope.
  const locPeople = scopeValue.level === 'store' ? roster.filter(r => r.personId && r.loc && unpadLoc(r.loc) === unpadLoc(scopeValue.id)) : [];
  useEffect(() => { setIndividualPersonId(''); }, [scopeValue.level, scopeValue.id]);

  const scopeLocs = useMemo(() => scopeValue.level === 'all' ? null : locationSelectorLocs(scopeValue, _locTree), [scopeValue]);
  const report = useMemo(() => timeOffUtilizationReport({
    balances, policies, year, scopeLocs: individualPersonId ? null : scopeLocs, scopePersonId: individualPersonId || null,
  }), [balances, policies, year, scopeLocs, individualPersonId]);

  const scopeLabel = _reportsScopeLabel(scopeValue, individualPersonId, nameOf);
  // A plain noun phrase for the at-risk banner's sentence ("N people in <noun> are at risk…") --
  // kept separate from scopeLabel (the "Viewing: <label>" line's own tier-prefixed form) rather
  // than regex-stripping that prefix back off, which would be fragile the moment the label text
  // changes.
  const scopeNoun = individualPersonId ? 'this person'
    : scopeValue.level === 'all' ? 'the organization'
    : scopeValue.level === 'state' ? (_OPERATOR_LABEL[scopeValue.id] || scopeValue.id)
    : scopeValue.level === 'patch' ? `the ${(_locTree.patches.find(p => p.id === scopeValue.id) || {}).label || scopeValue.id} patch`
    : scopeValue.level === 'store' ? sNameC(scopeValue.id)
    : 'this scope';

  function doExportCsv() {
    const { headers, rows } = timeOffReportCsvRows(report, { nameOf, storeLabelOf });
    exportReportCSV({ filename: `time-off-utilization_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`, headers, rows });
  }

  const carryoverNote = report.carryoverRule === 'unlimited_carryover' ? null
    : report.carryoverRule === 'capped_carryover'
      ? `Carryover is capped at ${report.carryoverCapDays ?? '—'} day${report.carryoverCapDays === 1 ? '' : 's'} -- anything over that is forfeited when the year resets Jan 1.`
      : 'Carryover is use-it-or-lose-it -- any unused balance is forfeited when the year resets Jan 1.';

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Utilization & balance reporting'), h(PageTitle, null, 'Reports')),
      btn({ onClick: doExportCsv,
        style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
        '⬇ Export CSV')),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Scope'),
      h(LocationSelector, { stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, mode: 'full', variant: 'dropdown', value: scopeValue, onChange: setScopeValue }),
      scopeValue.level === 'store' && div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Individual (optional -- narrows to one person)'),
        h('select', { value: individualPersonId, onChange: e => setIndividualPersonId(e.target.value),
          style: { width: '100%', maxWidth: 320, padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: '' }, `— Whole location (${locPeople.length})`),
          locPeople.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
      div({ style: { fontSize: 12, color: 'var(--text3)' } }, `Viewing: ${scopeLabel} · ${report.peopleCount} ${report.peopleCount === 1 ? 'person' : 'people'} · FY${year}`),
    )),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days granted'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalGrantedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days used'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalUsedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Utilization %'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.utilizationPct == null ? '—' : (report.utilizationPct * 100).toFixed(1) + '%'))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'At risk of forfeiture'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, report.atRiskCount))),
    ),
    report.atRiskCount > 0 && Banner({ tone: 'warn' },
      `${report.atRiskCount} ${report.atRiskCount === 1 ? 'person' : 'people'} in ${scopeNoun} ` +
      `${report.atRiskCount === 1 ? 'is' : 'are'} at risk of losing unused vacation/PTO days.` + (carryoverNote ? ' ' + carryoverNote : '')),
    card(div(null,
      div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, 'Utilization by store'),
      !report.byStore.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No balances on file for this scope.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 0 } }, report.byStore.map((g, idx) =>
          div({ key: g.loc || 'district', style: {
            display: 'grid', gridTemplateColumns: '1.4fr 2fr auto', gap: 12, alignItems: 'center', padding: '10px 14px',
            borderBottom: idx < report.byStore.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              g.loc ? sNameC(g.loc) : 'District/patch'),
            div({ style: { height: 8, borderRadius: 4, background: 'var(--surf3)', overflow: 'hidden', width: '100%' } },
              div({ style: { height: '100%', width: `${Math.min(100, Math.max(0, (g.utilizationPct || 0) * 100))}%`, background: 'var(--accent,#f5bc00)', borderRadius: 4 } })),
            span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)', textAlign: 'right', whiteSpace: 'nowrap' } },
              g.utilizationPct == null ? '—' : `${(g.utilizationPct * 100).toFixed(0)}% · ${g.peopleCount} ${g.peopleCount === 1 ? 'person' : 'people'}`),
          ))),
    )),
  );
}

// Pure (no hooks, no Supabase) so the flat/nested restructure's actual RULE is independently
// testable without mounting the whole shell -- same reasoning as blackoutOverrideInfo() above.
// See TimeOffPanel's own call site for the full "why flat, why these tabs, why the Approvals
// judgment call" writeup; this is just the resulting list, extracted so a test can assert the
// rule directly rather than through a full render.
export function visibleTimeOffTabs({ isAdmin, iOversee }) {
  return [
    { id: 'request', label: 'My Time Off' },
    { id: 'calendar', label: 'Team Calendar' },
    (isAdmin || iOversee) && { id: 'approvals', label: 'Approvals' },
    isAdmin && { id: 'users', label: 'Users & Balances' },
    isAdmin && { id: 'sync', label: 'Sync Exceptions' },
    isAdmin && { id: 'routing', label: 'Routing' },
    isAdmin && { id: 'reports', label: 'Reports' },
    isAdmin && { id: 'policies', label: 'Policies' },
  ].filter(Boolean);
}

// ============================================================================
// Shell
// ============================================================================
export function TimeOffPanel({ onClose }) {
  const [me, setMe] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [tab, setTab] = useState('request');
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
  // Shared "click a name" drill-down (2026-12-06) -- one piece of state at the shell level so
  // Admin Users & Balances, Sync Exceptions, Approvals, and the new Team Calendar tab can all open
  // the SAME modal instead of each rolling its own. See PersonDrilldownModal's own header for why
  // this never needs a new query or a new permission check.
  const [personModal, setPersonModal] = useState(null);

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

  // Normalizes whatever a call site has in hand -- a full eligibleRoster row (Admin tables, which
  // already have one), or a bare personId (Approvals/Team Calendar, which only have requests'
  // person_id) -- into the shape PersonDrilldownModal expects. Never fetches anything new: a
  // personId with no roster match and no profile falls back to a name-only stub rather than
  // failing, so a stale/edge-case id still opens SOMETHING instead of silently doing nothing.
  const openPerson = useCallback((rowOrId) => {
    if (!rowOrId) return;
    if (typeof rowOrId === 'object') { setPersonModal(rowOrId); return; }
    const row = eligibleRoster.find(r => r.personId === rowOrId);
    if (row) { setPersonModal(row); return; }
    const prof = profilesById[rowOrId];
    if (prof) {
      setPersonModal({
        key: prof.id, personId: prof.id, personKey: prof.person || null, name: prof.name || prof.email || rowOrId,
        role: prof.role || null, loc: prof.accessible_locs?.length === 1 ? unpadLoc(prof.accessible_locs[0]) : null,
        email: prof.email || null, lifelenzStatus: null,
      });
      return;
    }
    setPersonModal({ key: String(rowOrId), personId: null, name: String(rowOrId), role: null, loc: null });
  }, [eligibleRoster, profilesById]);

  if (loading) return div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…');
  if (!supabase) return div({ style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Time Off needs a live connection -- not available in local-only mode.');

  const iOversee = requests.some(r => r.personId !== me?.id && r.status === 'pending');
  // Flat, peer-level tab structure (owner, 2026-12-06: "the tabs at top... really want the look
  // and feel of the mockup here"). The mockup's own real nav (read directly from
  // AdminReports.dc.html/AdminUsers.dc.html) is an Employee/Admin ROLE-VIEW toggle, and in Admin
  // view, Approvals / Users & Balances / Reports / Policies are flat peer tabs -- NOT nested under
  // one "Admin" wrapper tab with its own separate sub-tab row, which is how this file had it
  // before this pass. This app's admin surface is bigger than those four mockup screens (Sync
  // Exceptions, Approval Routing both pre-date this dispatch and have no mockup page of their
  // own) -- they're kept as additional flat peer tabs rather than removed or re-nested, since
  // folding working functionality back under a wrapper (or hiding it) was never asked for; only
  // the VISUAL/structural flatness was. Order: the mockup's own four first, then the two extras.
  //
  // Judgment call (task explicitly asked for one, documented here): for an admin, Approvals is
  // now ALWAYS one of the flat peer tabs, shown even with nothing pending (ApprovalsTab already
  // renders a clean "Nothing waiting on your decision" empty state) -- matching the mockup's own
  // always-present tab in Admin view. A NON-admin who merely oversees someone (iOversee, e.g. a
  // GM covering for their own AM) is not in "Admin view" at all; their Approvals visibility is
  // UNCHANGED from before this pass -- shown only when they actually have something to decide.
  const TABS = visibleTimeOffTabs({ isAdmin, iOversee });

  return div({ style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    error && div({ style: { padding: '8px 14px', color: 'var(--crit)', fontSize: 12 } }, error),
    div({ style: { padding: '10px 14px 0' } }, h(UnderlineTabs, { tabs: TABS, value: tab, onChange: setTab })),
    div({ style: { flex: 1, overflowY: 'auto', padding: 16 } },
      tab === 'request' && h(RequestTab, { me, balances, requests, blackouts, routing, profilesById, staffAssignments, roster: eligibleRoster, onSubmitted: loadAll }),
      tab === 'calendar' && h(TeamCalendarTab, { me, requests, blackouts, profilesById, onOpenPerson: openPerson, onDecided: async (id, status) => { await decideTimeOffRequest({ id, status }); await loadAll(); } }),
      tab === 'approvals' && h(ApprovalsTab, { me, requests, profilesById, blackouts, onDecided: loadAll, onOpenPerson: openPerson }),
      tab === 'users' && isAdmin && h(AdminUsersTab, { roster: eligibleRoster, balances, admins, onChanged: loadAll, onGoToSync: () => setTab('sync'), statusChanges, accountStatus, dismissals, onOpenPerson: openPerson }),
      tab === 'sync' && isAdmin && h(AdminSyncTab, { roster: eligibleRoster, accountStatus, dismissals, statusChanges, onChanged: loadAll, onOpenPerson: openPerson }),
      tab === 'routing' && isAdmin && h(AdminRoutingTab, { routing, roster: eligibleRoster, onChanged: loadAll }),
      tab === 'reports' && isAdmin && h(AdminReportsTab, { balances, policies, roster: eligibleRoster }),
      tab === 'policies' && isAdmin && h(AdminPoliciesTab, { policies, routing, blackouts, admins, roster: eligibleRoster, onChanged: loadAll }),
    ),
    personModal && h(PersonDrilldownModal, {
      person: personModal, me, isAdmin, balances, requests, accountStatus, statusChanges,
      onClose: () => setPersonModal(null),
      onDecide: async (id, status) => { await decideTimeOffRequest({ id, status }); await loadAll(); },
    }),
  );
}
