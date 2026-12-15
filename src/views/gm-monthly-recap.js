// @ts-nocheck
// ── GM Monthly Recap (owner ask, 2026-12-08) ─────────────────────────────────────────────────────
// Digitizes the real paper "2026 Monthly Recaps" form GMs are scored/bonus-paid against today.
// Rendered as the FIRST/default tab inside PerformanceReviewsPanel (src/views/performance-
// reviews.js) -- the existing semi-annual Reviews/Customize tabs are unchanged and still reachable,
// per the owner's own framing ("make this primary, with other in a library of options or similar").
//
// All scoring/data-source logic lives in src/engine/gm-monthly-recap.js (pure, unit-tested) --
// this file is presentation + the Supabase round-trip for manual_inputs only.
import * as React from 'react';
const { useState, useMemo, useEffect } = React;
// Local element helpers, same convention every view file in this app uses (there is no shared
// app/shell.js or app/ui-kit.js module -- see e.g. src/views/time-off.js's own identical block).
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const lbl = (p, ...c) => h('label', p, ...c);
function card(children, style) {
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)', ...style } }, ...[].concat(children));
}
import { STORE_NAMES, sName, supervisorGroups, omGroups, doGroups, operatorGroups, activeStoreLocs, lazyRoster } from '../constants.js';
import {
  loadGmMonthlyRecap, saveGmMonthlyRecapInputs, loadGmMonthlyRecapsForLocs,
  settleGmMonthlyRecap, unsettleGmMonthlyRecap,
} from '../lib/supabase.js';
import {
  RECAP_LINE_ITEMS, RECAP_TOTAL_POINTS, computeMonthlyRecap,
  RECAP_PERIODS, rollupStorePeriod, rollupGroupPeriod,
  buildRecapSnapshot, recapFromSnapshot,
} from '../engine/gm-monthly-recap.js';
import { shareOrCopy } from '../utils/share.js';

const ALL_LOCS = lazyRoster(() => activeStoreLocs().sort((a, b) => sName(a).localeCompare(sName(b))));

const SOURCE_BADGE = {
  auto:   { label: 'Auto',   color: 'var(--good)' },
  visit:  { label: 'Visit',  color: 'var(--accent,#f5bc00)' },
  manual: { label: 'Manual', color: 'var(--text3)' },
};

function pctInput(value, onChange, disabled = false) {
  return h('input', { type: 'number', step: '0.01', value: value == null ? '' : (value * 100).toFixed(2), disabled,
    onChange: e => onChange(e.target.value === '' ? null : Number(e.target.value) / 100),
    style: { width: 80, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: disabled ? 'var(--surf2)' : 'var(--surf)', color: 'var(--text)' } });
}
function numInput(value, onChange, width = 80, disabled = false) {
  return h('input', { type: 'number', value: value == null ? '' : value, disabled,
    onChange: e => onChange(e.target.value === '' ? null : Number(e.target.value)),
    style: { width, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: disabled ? 'var(--surf2)' : 'var(--surf)', color: 'var(--text)' } });
}
function passFailInput(value, onChange, disabled = false) {
  return h('select', { value: value == null ? '' : (value ? 'pass' : 'fail'), disabled, onChange: e => onChange(e.target.value === '' ? null : e.target.value === 'pass'),
    style: { padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: disabled ? 'var(--surf2)' : 'var(--surf)', color: 'var(--text)' } },
    h('option', { value: '' }, '—'), h('option', { value: 'pass' }, 'Pass'), h('option', { value: 'fail' }, 'Fail'));
}

// The editable RESULT control for one line -- every item (auto/visit/manual alike) carries its
// own `inputKind` now, set once in src/engine/gm-monthly-recap.js, so this is a plain switch, not
// an inference. Editing an 'auto'/'visit' item's own field is the admin OVERRIDE path -- it reads
// the live-computed value by default and writing into it is what makes computeMonthlyRecap treat
// it as a manual override on the next compute.
// Plain-text summary for the Share button below (Sous Chef rollout, 2026-12-10) -- this panel
// has no print/PDF view yet (checked: no printHtml/export anywhere in this file), so rather than
// build a whole new printable report just to attach Share to, this shares the SAME line-item
// data already rendered on screen, as text -- closer in spirit to fob-eom.js's PrintReport (a
// formatted plain-text report) than to a screenshot of the editable grid itself.
function buildRecapShareText(storeName, monthLabel, recap) {
  const lines = [
    `GM MONTHLY RECAP — ${storeName} — ${monthLabel}`,
    '',
    ...recap.lines.map(l => `  ${l.label.padEnd(28)} ${l.result == null ? '—' : l.fmt(l.result)}  (${l.points == null ? '—' : (l.points > 0 && !l.penalty ? '+' : '') + l.points} pt)`),
    '',
    `Recap score: ${recap.earnedPoints.toFixed(0)} / ${RECAP_TOTAL_POINTS} (${(recap.scorePct * 100).toFixed(1)}%)`,
    `GM Payout Rate: ${recap.ratePct == null ? '—' : (recap.ratePct * 100).toFixed(0) + '%'}`,
  ];
  return lines.join('\n');
}

// `disabled` (owner ask, 2026-12-12) -- true once the month is settled/locked; every input kind
// renders read-only rather than hiding the control, so a settled month's values stay visible and
// comparable to a later correction, same "never just disappear a value" convention the rest of
// this panel already follows (an unresolved line shows "—", never a blank cell).
function resultEditor(line, onChange, disabled = false) {
  switch (line.inputKind) {
    case 'passfail': return passFailInput(line.result, onChange, disabled);
    case 'percent': return pctInput(line.result, onChange, disabled);
    case 'weeks': return numInput(line.result, v => onChange(v == null ? null : Math.max(0, Math.min(4, v))), 60, disabled);
    case 'dollars': return numInput(line.result, onChange, 90, disabled);
    case 'seconds': return numInput(line.result, onChange, 70, disabled);
    default: return numInput(line.result, onChange, 70, disabled);
  }
}

function MonthlyEntryTab({ ds, userId }) {
  const today = new Date();
  const [loc, setLoc] = useState(ALL_LOCS[0] || '');
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [saved, setSaved] = useState(null); // {manualInputs, updatedAt, settledAt, settledBy, computedSnapshot} from Supabase
  const [draftInputs, setDraftInputs] = useState({});
  const [saving, setSaving] = useState(false);
  const [settling, setSettling] = useState(false);
  const [msg, setMsg] = useState('');
  const [shareMsg, setShareMsg] = useState('');
  // Bumped by refresh() to force the live recompute below to re-run even though none of its own
  // real dependencies changed -- see refresh()'s own comment for exactly what it does and doesn't do.
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadGmMonthlyRecap({ loc, year, month }).then(row => {
      if (cancelled) return;
      setSaved(row);
      setDraftInputs(row?.manualInputs || {});
      setMsg('');
    });
    return () => { cancelled = true; };
  }, [loc, year, month]);

  // Settled/locked (owner ask, 2026-12-12) -- `isSettled` is the one gate every input/action below
  // checks. `liveRecap` always recomputes from current `ds` (same as before this change, and still
  // needed to drive the Settle action itself); `recap` -- what's actually rendered -- switches to
  // the FROZEN snapshot once settled, so a later correction to any underlying data stream can never
  // move an already-settled month's numbers. See gm-monthly-recap.js's buildRecapSnapshot/
  // recapFromSnapshot for the freeze/thaw shape.
  const isSettled = !!saved?.settledAt;
  const liveRecap = useMemo(() => computeMonthlyRecap({
    ds, loc, year, month, manualInputs: draftInputs,
    smgRows: ds?.smgRows || [], gradedVisits: ds?.gradedVisits || ds?.graded_visits || [],
  }), [ds, loc, year, month, draftInputs, refreshTick]);
  const recap = isSettled ? recapFromSnapshot(saved.computedSnapshot, { year, month, loc }) : liveRecap;

  function setInput(itemId, value) {
    if (isSettled) return; // belt-and-suspenders -- every input is already rendered disabled
    setDraftInputs(cur => ({ ...cur, [itemId]: value }));
  }

  // Share (Sous Chef rollout, 2026-12-10) -- shareOrCopy's native OS sheet first, falling back
  // to a clipboard-copy of the same text (shareOrCopy's existing fallback chain, now extended
  // to cover a text-only payload -- see src/utils/share.js), same pattern as every other share
  // button in the app.
  async function shareRecap() {
    setShareMsg('Sharing…');
    const text = buildRecapShareText(sName(loc), monthLabel, recap);
    const result = await shareOrCopy({ title: `GM Monthly Recap — ${sName(loc)} — ${monthLabel}`, text });
    if (result.cancelled) setShareMsg('');
    else if (result.ok) setShareMsg(result.method === 'share' ? '✓ Shared' : '✓ Copied to clipboard');
    else setShareMsg('Share failed');
    setTimeout(() => setShareMsg(''), 2500);
  }

  async function save() {
    if (isSettled) { setMsg('Could not save: this month is settled and locked.'); return; }
    setSaving(true); setMsg('');
    const res = await saveGmMonthlyRecapInputs({ loc, year, month, manualInputs: draftInputs, updatedBy: userId });
    setSaving(false);
    if (res.error) { setMsg('Could not save: ' + res.error); return; }
    setSaved(cur => ({ ...cur, loc, year, month, manualInputs: res.manualInputs, updatedAt: new Date().toISOString() }));
    setMsg('Saved.');
  }

  // Refresh (owner ask, 2026-12-12: "add in... a refresh button that fires based on the current
  // month") -- `liveRecap` above already recomputes automatically whenever `ds` itself changes
  // (it's a plain useMemo), so this button's real job is two things a passive recompute can't do:
  // (1) re-pull this store/month's saved row from Supabase, in case another admin's edit landed
  // since this page loaded, and (2) give an explicit, visible "yes, I want the latest" action with
  // its own confirmation, for a GM/supervisor who wants to be sure before trusting what's on
  // screen. It does NOT force a network re-fetch of the underlying QSRSoft/Glimpse/graded-visits
  // streams `ds` is built from -- those are owned and refreshed by the app's own data-load layer
  // (App.js), not this panel; if `ds` itself is stale, reloading the app is still the real fix.
  // Disabled once settled -- see isSettled's own comment above for why.
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    if (isSettled) return;
    setRefreshing(true); setMsg('');
    const row = await loadGmMonthlyRecap({ loc, year, month });
    setSaved(row);
    setDraftInputs(row?.manualInputs || {});
    setRefreshTick(t => t + 1);
    setRefreshing(false);
    setMsg('Refreshed.');
    setTimeout(() => setMsg(m => (m === 'Refreshed.' ? '' : m)), 2500);
  }

  // Settle/lock (owner ask, 2026-12-12: "guard against it being changed after the numbers are
  // committed and settled on after pac numbers come back") -- freezes the CURRENT liveRecap as
  // this month's permanent record. A real, one-way-feeling action (window.confirm, same house
  // convention every other destructive-feeling action in this app already uses, e.g.
  // time-off.js's force-fresh-login/revoke-admin confirms) -- "Unsettle" below is the explicit,
  // deliberate escape hatch for a genuine correction, never silent.
  async function settle() {
    if (isSettled) return;
    if (typeof window !== 'undefined' && window.confirm &&
        !window.confirm(`Settle ${sName(loc)}'s ${monthLabel} recap? This freezes the current numbers (score ${(liveRecap.scorePct * 100).toFixed(2)}%, payout rate ${liveRecap.ratePct == null ? '—' : (liveRecap.ratePct * 100).toFixed(0) + '%'}) and locks every field -- a later data correction upstream will never change them again. Use "Unsettle" afterward if you need to make a real correction.`)) return;
    setSettling(true); setMsg('');
    const snapshot = buildRecapSnapshot(liveRecap);
    const res = await settleGmMonthlyRecap({ loc, year, month, computedSnapshot: snapshot, settledBy: userId });
    setSettling(false);
    if (res.error) { setMsg('Could not settle: ' + res.error); return; }
    setSaved(cur => ({ ...cur, loc, year, month, settledAt: new Date().toISOString(), settledBy: userId, computedSnapshot: snapshot }));
    setMsg('Settled and locked.');
  }

  async function unsettle() {
    if (!isSettled) return;
    if (typeof window !== 'undefined' && window.confirm &&
        !window.confirm(`Unsettle ${sName(loc)}'s ${monthLabel} recap? This unlocks it for a correction -- it goes back to live-tracking current data until you settle it again.`)) return;
    setSettling(true); setMsg('');
    const res = await unsettleGmMonthlyRecap({ loc, year, month });
    setSettling(false);
    if (res.error) { setMsg('Could not unsettle: ' + res.error); return; }
    setSaved(cur => ({ ...cur, settledAt: null, settledBy: null, computedSnapshot: null }));
    setMsg('Unsettled -- open for editing again.');
  }

  function navMonth(delta) {
    let m = month + delta, y = year;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setMonth(m); setYear(y);
  }

  const monthLabel = new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const navBtnStyle = { width: 32, height: 32, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', cursor: 'pointer', fontSize: 14, fontWeight: 700 };
  const ratePct = recap.ratePct;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    // Scope note, visible up top -- this is a first build, not a finished product, and says so.
    div({ style: { fontSize: 11.5, color: 'var(--text3)', background: 'var(--surf2)', borderRadius: 8, padding: '8px 12px' } },
      'Digitized from the real paper "Monthly Recaps" form. Items marked ', h('b', null, 'Auto'), ' or ', h('b', null, 'Visit'),
      ' are pulled live from Meridian data and can still be overridden; everything marked ', h('b', null, 'Manual'), ' has no live source yet and is entered by hand -- see each line\'s own note for why.'),

    // Settled banner (owner ask, 2026-12-12) -- shown only once this store/month is locked, so
    // it's never ambiguous whether what's on screen is still live-tracking or a frozen record.
    isSettled && div({ style: { fontSize: 11.5, color: 'var(--text)', background: 'var(--surf2)', border: '.5px solid var(--good)', borderRadius: 8, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 8 } },
      span({ style: { fontWeight: 800 } }, '🔒 Settled'),
      span(null, `Locked ${new Date(saved.settledAt).toLocaleString()} -- every field is frozen and will not change even if underlying data is corrected later. Use "Unsettle" below to make a real correction.`)),

    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
        lbl({ style: { fontSize: 11.5, color: 'var(--text2)', fontWeight: 700 } }, 'Store'),
        h('select', { value: loc, onChange: e => setLoc(e.target.value),
          style: { padding: 8, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontWeight: 700 } },
          ALL_LOCS.map(l => h('option', { key: l, value: l }, sName(l))))),
      div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
        btn({ onClick: () => navMonth(-1), style: navBtnStyle, 'aria-label': 'Previous month' }, '←'),
        div({ style: { fontWeight: 800, fontSize: 15, minWidth: 160, textAlign: 'center' } }, monthLabel),
        btn({ onClick: () => navMonth(1), style: navBtnStyle, 'aria-label': 'Next month' }, '→')),
    ),

    card(div({ style: { padding: 0 } },
      div({ style: { display: 'grid', gridTemplateColumns: '2fr 90px 1fr 110px 80px 1.6fr', gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } },
        span(null, 'Line item'), span(null, 'Source'), span(null, 'Result'), span(null, 'Target'), span(null, 'Points'), span(null, 'Note')),
      recap.lines.map((line, idx) => {
        const badge = SOURCE_BADGE[line.resultSource];
        return div({ key: line.id, style: {
          display: 'grid', gridTemplateColumns: '2fr 90px 1fr 110px 80px 1.6fr', gap: 10, alignItems: 'center',
          padding: '10px 14px', borderBottom: idx < recap.lines.length - 1 ? '.5px solid var(--bdr)' : 'none',
          background: idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          div(null,
            span({ style: { fontWeight: 700, fontSize: 12.5 } }, line.label),
            span({ style: { fontSize: 10.5, color: 'var(--text3)', marginLeft: 6 } },
              `(${line.penalty ? '−1/ea' : line.bonus ? 'bonus ' : ''}${line.maxPoints}pt${line.maxPoints === 1 ? '' : 's'})`)),
          span({ style: { fontSize: 10.5, fontWeight: 700, color: badge.color, border: `.5px solid ${badge.color}`, borderRadius: 999, padding: '2px 8px', textAlign: 'center', width: 'fit-content' } }, badge.label),
          resultEditor(line, v => setInput(line.id, v), isSettled),
          span({ style: { fontSize: 12, color: 'var(--text3)' } }, line.target == null ? '—' : line.fmt(line.target)),
          span({ style: { fontSize: 13, fontWeight: 800, color: line.points == null ? 'var(--text3)' : line.points < 0 ? 'var(--crit)' : 'var(--text)' } },
            line.points == null ? '—' : (line.points > 0 && !line.penalty ? '+' : '') + line.points),
          span({ style: { fontSize: 10.5, color: 'var(--text3)' } }, line.note || ''),
        );
      }),
    )),

    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
      card(div({ style: { padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 24 } },
        div(null,
          div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, `Recap score (of ${RECAP_TOTAL_POINTS})`),
          div({ style: { fontSize: 24, fontWeight: 900, marginTop: 2 } }, `${recap.earnedPoints.toFixed(0)} · ${(recap.scorePct * 100).toFixed(1)}%`)),
        div(null,
          div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'GM Payout Rate'),
          div({ style: { fontSize: 24, fontWeight: 900, marginTop: 2, color: ratePct > 0 ? 'var(--good)' : 'var(--text)' } }, ratePct == null ? '—' : `${(ratePct * 100).toFixed(0)}%`)),
        recap.unresolvedCount > 0 && div({ style: { fontSize: 11.5, color: 'var(--warn)', fontWeight: 700 } }, `${recap.unresolvedCount} item${recap.unresolvedCount === 1 ? '' : 's'} still need${recap.unresolvedCount === 1 ? 's' : ''} entry`),
      )),
      div({ style: { display: 'flex', alignItems: 'center', gap: 12 } },
        shareMsg && div({ style: { fontSize: 12, color: shareMsg === 'Share failed' ? 'var(--crit)' : 'var(--good)' } }, shareMsg),
        msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
        saved?.updatedAt && !msg && !shareMsg && div({ style: { fontSize: 11, color: 'var(--text3)' } }, `Last saved ${new Date(saved.updatedAt).toLocaleString()}`),
        // Sous Chef rollout, 2026-12-10 -- shares this store's recap as text (no printable
        // report exists yet for this panel to attach an image-share button to, so this is a
        // deliberately lighter-weight text share, same shareOrCopy() primitive as every other
        // Share button in the app, see buildRecapShareText's own comment above).
        btn({ onClick: shareRecap, title: 'Share this store’s recap via your device’s share sheet, or copy it as text',
          style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontWeight: 700, cursor: 'pointer' } },
          '📤 Share'),
        // Refresh -- hidden once settled (nothing to refresh: the panel is rendering the frozen
        // snapshot, not a live recompute). See refresh()'s own comment for exactly what it does.
        !isSettled && btn({ onClick: refresh, disabled: refreshing, title: 'Re-check this store/month against the latest saved data',
          style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontWeight: 700, cursor: 'pointer', opacity: refreshing ? .6 : 1 } },
          refreshing ? 'Refreshing…' : '🔄 Refresh'),
        !isSettled && btn({ onClick: save, disabled: saving,
          style: { padding: '10px 20px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Saving…' : 'Save progress'),
        // Settle/Unsettle (owner ask, 2026-12-12) -- see settle()/unsettle()'s own comments for
        // the full guard this implements.
        !isSettled && btn({ onClick: settle, disabled: settling, title: 'Freeze this month\'s numbers permanently -- for once PAC has come back and the GM has been paid out',
          style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--good)', background: 'transparent', color: 'var(--good)', fontWeight: 700, cursor: 'pointer', opacity: settling ? .6 : 1 } },
          settling ? 'Settling…' : '🔒 Settle'),
        isSettled && btn({ onClick: unsettle, disabled: settling, title: 'Unlock this month to make a correction',
          style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--warn)', background: 'transparent', color: 'var(--warn)', fontWeight: 700, cursor: 'pointer', opacity: settling ? .6 : 1 } },
          settling ? 'Unsettling…' : '🔓 Unsettle to correct')),
    ),

    div({ style: { fontSize: 11, color: 'var(--text3)', fontStyle: 'italic' } },
      'PAC % typically arrives 2-3 weeks after month-end and is paid out to managers ~3 weeks after month-end -- a recap staying "in progress" for most of that window is expected, not a problem. Once PAC is in and the GM has been paid, use "Settle" to lock the month\'s numbers permanently.'),
  );
}

// ── Year Tracking: Quarterly/Half-Year/Full-Year rollups across Store/Patch/OM/DM/Operator ──
// (owner follow-up ask, 2026-12-08: "lets create store tracking for the year, broken into
// quarterly, half year, and end of year. need to have patch, om and dm roll up as well. might as
// well do operator too"). Reuses the SAME per-store/month computeMonthlyRecap() the Monthly Entry
// tab above already computes -- never a second scoring path -- and the SAME live grouping maps
// every other panel in this app already reads (src/constants.js's supervisorGroups()="patch",
// omGroups(), doGroups()="DM"/District per CLAUDE.md's RBAC table, operatorGroups()). All rollup
// math lives in src/engine/gm-monthly-recap.js's rollupStorePeriod/rollupGroupPeriod -- see that
// file's own header for the correct-math rationale (sums earned/possible points, never averages
// each month's/store's own percentage).
const GROUP_DIMENSIONS = [
  { key: 'store', label: 'Store' },
  { key: 'patch', label: 'Patch' },
  { key: 'om', label: 'OM' },
  { key: 'dm', label: 'DM (District)' },
  { key: 'operator', label: 'Operator' },
];
function groupMapForDimension(dim) {
  if (dim === 'patch') return supervisorGroups();
  if (dim === 'om') return omGroups();
  if (dim === 'dm') return doGroups();
  if (dim === 'operator') return operatorGroups();
  return null;
}
function pctCell(v) { return v == null ? '—' : `${(v * 100).toFixed(1)}%`; }

function pillBar(options, value, onChange) {
  return div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
    options.map(o => btn({
      key: o.key, onClick: () => onChange(o.key),
      style: {
        padding: '6px 12px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, cursor: 'pointer',
        border: `.5px solid ${value === o.key ? 'var(--accent,#f5bc00)' : 'var(--bdr)'}`,
        background: value === o.key ? 'var(--accent,#f5bc00)' : 'var(--surf)',
        color: value === o.key ? '#fff' : 'var(--text2)',
      },
    }, o.label)));
}

function YearTrackingTab({ ds }) {
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [periodKey, setPeriodKey] = useState('year');
  const [dim, setDim] = useState('store');
  const [storeLoc, setStoreLoc] = useState(ALL_LOCS[0] || '');
  const [expandedGroup, setExpandedGroup] = useState(null);
  const [savedByLoc, setSavedByLoc] = useState({}); // {loc: {month: manualInputs}}

  const groupMap = dim === 'store' ? null : groupMapForDimension(dim);
  const groupsAvailable = groupMap && Object.keys(groupMap).length > 0;

  // Which stores need loading/computing for the current scope -- every store in every group for
  // a group dimension (so every group's roll-up is ready at once without re-fetching per click),
  // or just the one picked store for the Store scope.
  const locsInScope = useMemo(() => {
    if (dim === 'store') return storeLoc ? [storeLoc] : [];
    if (!groupMap) return [];
    const set = new Set();
    for (const locs of Object.values(groupMap)) for (const l of (locs || [])) set.add(String(parseInt(l, 10)));
    return [...set].filter(l => STORE_NAMES[l]);
  }, [dim, storeLoc, groupMap]);

  useEffect(() => {
    let cancelled = false;
    if (!locsInScope.length) { setSavedByLoc({}); return; }
    loadGmMonthlyRecapsForLocs(locsInScope, year).then(rows => {
      if (cancelled) return;
      const byLoc = {};
      for (const r of rows) { (byLoc[r.loc] ||= {})[r.month] = r.manualInputs || {}; }
      setSavedByLoc(byLoc);
    });
    return () => { cancelled = true; };
  }, [locsInScope.join(','), year]);

  const period = RECAP_PERIODS.find(p => p.key === periodKey) || RECAP_PERIODS[RECAP_PERIODS.length - 1];
  const smgRows = ds?.smgRows || [];
  const gradedVisits = ds?.gradedVisits || ds?.graded_visits || [];

  // One computeMonthlyRecap() per store per calendar month (all 12, not just the selected
  // period's months) -- cheap to over-compute and lets switching periods/scope re-slice without
  // re-fetching; memoized on the real inputs that change its output.
  const monthlyByLocMonth = useMemo(() => {
    const out = {};
    for (const loc of locsInScope) {
      out[loc] = {};
      for (let m = 1; m <= 12; m++) {
        out[loc][m] = computeMonthlyRecap({
          ds, loc, year, month: m, manualInputs: savedByLoc[loc]?.[m] || {}, smgRows, gradedVisits,
        });
      }
    }
    return out;
  }, [ds, year, locsInScope.join(','), savedByLoc, smgRows, gradedVisits]);

  const asOf = { year, asOfYear: today.getFullYear(), asOfMonth: today.getMonth() + 1 };
  const storeRollup = loc => rollupStorePeriod(monthlyByLocMonth[loc] || {}, period.months, asOf);

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
        lbl({ style: { fontSize: 11.5, color: 'var(--text2)', fontWeight: 700 } }, 'Year'),
        numInput(year, v => setYear(v || today.getFullYear()), 70)),
      pillBar(RECAP_PERIODS.map(p => ({ key: p.key, label: p.label })), periodKey, setPeriodKey),
      pillBar(GROUP_DIMENSIONS, dim, k => { setDim(k); setExpandedGroup(null); }),
    ),

    dim === 'store'
      ? div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
          lbl({ style: { fontSize: 11.5, color: 'var(--text2)', fontWeight: 700 } }, 'Store'),
          h('select', { value: storeLoc, onChange: e => setStoreLoc(e.target.value),
            style: { padding: 8, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontWeight: 700 } },
            ALL_LOCS.map(l => h('option', { key: l, value: l }, sName(l)))))
      : null,

    dim === 'store'
      ? renderStorePeriodDetail(monthlyByLocMonth[storeLoc] || {}, period, storeRollup(storeLoc))
      : groupsAvailable
        ? renderGroupTable(dim, groupMap, storeRollup, expandedGroup, setExpandedGroup)
        : div({ style: { fontSize: 12, color: 'var(--text3)', padding: '20px 0', textAlign: 'center' } },
            `No ${GROUP_DIMENSIONS.find(g => g.key === dim)?.label} groups are configured yet -- set them up under Settings > Org Chart.`),
  );
}

function renderStorePeriodDetail(monthRecapsByMonth, period, rollup) {
  return card(div({ style: { padding: 0 } },
    div({ style: { display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr', gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } },
      span(null, 'Month'), span(null, 'Earned'), span(null, 'Score %'), span(null, 'Rate %'), span(null, 'Unresolved')),
    period.months.map((m, idx) => {
      const r = monthRecapsByMonth[m];
      const label = new Date(2000, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
      return div({ key: m, style: {
        display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr', gap: 10, alignItems: 'center',
        padding: '8px 14px', borderBottom: idx < period.months.length - 1 ? '.5px solid var(--bdr)' : 'none',
        background: idx % 2 ? 'var(--surf2)' : 'transparent',
      } },
        span({ style: { fontWeight: 700, fontSize: 12 } }, label),
        span({ style: { fontSize: 12 } }, r ? r.earnedPoints.toFixed(0) : '—'),
        span({ style: { fontSize: 12 } }, r ? pctCell(r.scorePct) : '—'),
        span({ style: { fontSize: 12 } }, r && r.ratePct != null ? pctCell(r.ratePct) : '—'),
        span({ style: { fontSize: 12, color: r?.unresolvedCount ? 'var(--warn)' : 'var(--text3)' } }, r ? r.unresolvedCount : '—'),
      );
    }),
    div({ style: { display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr', gap: 10, alignItems: 'center', padding: '12px 14px', borderTop: '1.5px solid var(--bdr)', background: 'var(--surf2)' } },
      span({ style: { fontWeight: 800, fontSize: 12.5 } }, `${period.label} total`),
      span({ style: { fontSize: 13, fontWeight: 800 } }, `${rollup.earnedPoints.toFixed(0)} / ${rollup.possiblePoints}`),
      span({ style: { fontSize: 13, fontWeight: 800 } }, pctCell(rollup.scorePct)),
      span({ style: { fontSize: 13, fontWeight: 800, color: rollup.ratePct > 0 ? 'var(--good)' : 'var(--text)' } }, rollup.ratePct == null ? '—' : pctCell(rollup.ratePct)),
      span({ style: { fontSize: 11, color: 'var(--text3)' } }, `${rollup.monthsIncluded}/${rollup.monthsEligible} mo.`),
    ),
  ));
}

function renderGroupTable(dim, groupMap, storeRollup, expandedGroup, setExpandedGroup) {
  const groups = Object.entries(groupMap)
    .map(([name, locs]) => {
      const locList = (locs || []).map(l => String(parseInt(l, 10))).filter(l => STORE_NAMES[l]);
      const rollups = locList.map(l => storeRollup(l));
      return { name, locList, group: rollupGroupPeriod(rollups), rollups };
    })
    .filter(g => g.locList.length)
    .sort((a, b) => a.name.localeCompare(b.name));

  return card(div({ style: { padding: 0 } },
    div({ style: { display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr 1fr', gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } },
      span(null, GROUP_DIMENSIONS.find(g => g.key === dim)?.label || 'Group'), span(null, 'Stores'), span(null, 'Earned'), span(null, 'Score %'), span(null, 'Rate %')),
    groups.map((g, idx) => {
      const expanded = expandedGroup === g.name;
      return div({ key: g.name },
        div({ onClick: () => setExpandedGroup(expanded ? null : g.name), style: {
          display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr 1fr', gap: 10, alignItems: 'center', cursor: 'pointer',
          padding: '10px 14px', borderBottom: '.5px solid var(--bdr)',
          background: idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          span({ style: { fontWeight: 700, fontSize: 12.5 } }, (expanded ? '▾ ' : '▸ ') + g.name),
          span({ style: { fontSize: 12 } }, `${g.group.storesIncluded}/${g.group.storesTotal}`),
          span({ style: { fontSize: 12 } }, `${g.group.earnedPoints.toFixed(0)} / ${g.group.possiblePoints}`),
          span({ style: { fontSize: 13, fontWeight: 800 } }, pctCell(g.group.scorePct)),
          span({ style: { fontSize: 13, fontWeight: 800, color: g.group.ratePct > 0 ? 'var(--good)' : 'var(--text)' } }, g.group.ratePct == null ? '—' : pctCell(g.group.ratePct)),
        ),
        expanded && div({ style: { padding: '4px 14px 10px 32px', background: 'var(--surf2)' } },
          g.locList.map((loc, i) => {
            const r = g.rollups[i];
            return div({ key: loc, style: { display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr 1fr 1fr', gap: 10, padding: '4px 0', fontSize: 11.5 } },
              span(null, sName(loc)),
              span(null, `${r.monthsIncluded}/${r.monthsEligible} mo.`),
              span(null, `${r.earnedPoints.toFixed(0)} / ${r.possiblePoints}`),
              span({ style: { fontWeight: 700 } }, pctCell(r.scorePct)),
              span(null, r.ratePct == null ? '—' : pctCell(r.ratePct)),
            );
          })),
      );
    }),
  ));
}

export function GmMonthlyRecapPanel({ ds, userId }) {
  const [tab, setTab] = useState('entry');
  const tabBtnStyle = active => ({
    padding: '8px 16px', borderRadius: 8, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
    border: `.5px solid ${active ? 'var(--accent,#f5bc00)' : 'var(--bdr)'}`,
    background: active ? 'var(--accent,#f5bc00)' : 'var(--surf)', color: active ? '#fff' : 'var(--text2)',
  });
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', gap: 8 } },
      btn({ onClick: () => setTab('entry'), style: tabBtnStyle(tab === 'entry') }, 'Monthly Entry'),
      btn({ onClick: () => setTab('year'), style: tabBtnStyle(tab === 'year') }, 'Year Tracking')),
    tab === 'entry' ? h(MonthlyEntryTab, { ds, userId }) : h(YearTrackingTab, { ds }),
  );
}
