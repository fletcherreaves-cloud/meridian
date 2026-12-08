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
import { STORE_NAMES, sName } from '../constants.js';
import { loadGmMonthlyRecap, saveGmMonthlyRecapInputs } from '../lib/supabase.js';
import {
  RECAP_LINE_ITEMS, RECAP_TOTAL_POINTS, computeMonthlyRecap,
} from '../engine/gm-monthly-recap.js';

const ALL_LOCS = Object.keys(STORE_NAMES).sort((a, b) => sName(a).localeCompare(sName(b)));

const SOURCE_BADGE = {
  auto:   { label: 'Auto',   color: 'var(--good)' },
  visit:  { label: 'Visit',  color: 'var(--accent,#f5bc00)' },
  manual: { label: 'Manual', color: 'var(--text3)' },
};

function pctInput(value, onChange) {
  return h('input', { type: 'number', step: '0.1', value: value == null ? '' : (value * 100).toFixed(1),
    onChange: e => onChange(e.target.value === '' ? null : Number(e.target.value) / 100),
    style: { width: 80, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } });
}
function numInput(value, onChange, width = 80) {
  return h('input', { type: 'number', value: value == null ? '' : value,
    onChange: e => onChange(e.target.value === '' ? null : Number(e.target.value)),
    style: { width, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } });
}
function passFailInput(value, onChange) {
  return h('select', { value: value == null ? '' : (value ? 'pass' : 'fail'), onChange: e => onChange(e.target.value === '' ? null : e.target.value === 'pass'),
    style: { padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
    h('option', { value: '' }, '—'), h('option', { value: 'pass' }, 'Pass'), h('option', { value: 'fail' }, 'Fail'));
}

// The editable RESULT control for one line -- every item (auto/visit/manual alike) carries its
// own `inputKind` now, set once in src/engine/gm-monthly-recap.js, so this is a plain switch, not
// an inference. Editing an 'auto'/'visit' item's own field is the admin OVERRIDE path -- it reads
// the live-computed value by default and writing into it is what makes computeMonthlyRecap treat
// it as a manual override on the next compute.
function resultEditor(line, onChange) {
  switch (line.inputKind) {
    case 'passfail': return passFailInput(line.result, onChange);
    case 'percent': return pctInput(line.result, onChange);
    case 'weeks': return numInput(line.result, v => onChange(v == null ? null : Math.max(0, Math.min(4, v))), 60);
    case 'dollars': return numInput(line.result, onChange, 90);
    case 'seconds': return numInput(line.result, onChange, 70);
    default: return numInput(line.result, onChange, 70);
  }
}

export function GmMonthlyRecapPanel({ ds, userId }) {
  const today = new Date();
  const [loc, setLoc] = useState(ALL_LOCS[0] || '');
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [saved, setSaved] = useState(null); // {manualInputs, updatedAt} from Supabase
  const [draftInputs, setDraftInputs] = useState({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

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

  const recap = useMemo(() => computeMonthlyRecap({
    ds, loc, year, month, manualInputs: draftInputs,
    smgRows: ds?.smgRows || [], gradedVisits: ds?.gradedVisits || ds?.graded_visits || [],
  }), [ds, loc, year, month, draftInputs]);

  function setInput(itemId, value) {
    setDraftInputs(cur => ({ ...cur, [itemId]: value }));
  }

  async function save() {
    setSaving(true); setMsg('');
    const res = await saveGmMonthlyRecapInputs({ loc, year, month, manualInputs: draftInputs, updatedBy: userId });
    setSaving(false);
    if (res.error) { setMsg('Could not save: ' + res.error); return; }
    setSaved({ loc, year, month, manualInputs: res.manualInputs, updatedAt: new Date().toISOString() });
    setMsg('Saved.');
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
          resultEditor(line, v => setInput(line.id, v)),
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
        msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
        saved?.updatedAt && !msg && div({ style: { fontSize: 11, color: 'var(--text3)' } }, `Last saved ${new Date(saved.updatedAt).toLocaleString()}`),
        btn({ onClick: save, disabled: saving,
          style: { padding: '10px 20px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Saving…' : 'Save progress')),
    ),

    div({ style: { fontSize: 11, color: 'var(--text3)', fontStyle: 'italic' } },
      'PAC % typically arrives 2-3 weeks after month-end and is paid out to managers ~3 weeks after month-end -- a recap staying "in progress" for most of that window is expected, not a problem.'),
  );
}
