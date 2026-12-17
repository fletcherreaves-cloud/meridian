// @ts-nocheck
// Smart Targets, 2027 Daily-tab targets for the seven metrics the yearly file has no column for
// (card req-1797474900003, follow-up A). Review screen: a proposal per store, the peer median beside it, and an Accept
// that writes store-scope target_overrides for every month of 2027. Engine and rules: src/engine/gap-targets.js.
import * as React from 'react';
import { STORE_NAMES, DEFAULT_TARGETS, activeStoreLocs } from '../constants.js';
import { OFFICIAL_TARGETS_REFUSAL } from '../engine/panel-ownership.js';
import { saveTargetOverridesBatch, saveGapTargetRules, loadOrgConfig } from '../lib/supabase.js';
import {
  GAP_METRICS, GAP_WINDOWS, GAP_TARGETS_YEAR, GAP_MIN_DAYS, PEER_MIN, GAP_RULES_KEY, DEFAULT_GAP_RULES, normalizeGapRules, validateGapRules,
  computeGapProposals, buildGapOverrideRows, acceptedValue, fmtGap,
} from '../engine/gap-targets.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const storeNm = l => STORE_NAMES[String(parseInt(l, 10))] || String(parseInt(l, 10));

const TH = { textAlign: 'right', fontSize: 9, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--text3)', padding: '6px 8px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap' };
const TD = { padding: '5px 8px', borderBottom: '.5px solid var(--bdr)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontSize: 11 };
const pill = on => ({ padding: '3px 10px', borderRadius: 999, border: '1px solid ' + (on ? 'var(--amber)' : 'var(--bdr)'), background: on ? 'var(--adim)' : 'var(--surf)', color: on ? 'var(--amber)' : 'var(--text2)', fontSize: 11, fontWeight: 700, cursor: 'pointer' });

export function GapTargetsSection({ ds, canEditTargets, canEditGapRules, userId, userName, onBack }) {
  const { useState, useMemo, useEffect } = React;
  const [metricKey, setMetricKey] = useState(GAP_METRICS[0].key);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [savedLocal, setSavedLocal] = useState({}); // `${metric}|${loc}` -> value written this session
  const metric = GAP_METRICS.find(m => m.key === metricKey) || GAP_METRICS[0];
  // Adjustable rules (org_config 'gap_target_rules'). Missing or bad => defaults. Changing them recomputes the proposals only;
  // overrides already accepted are never rewritten.
  const [rules, setRules] = useState(DEFAULT_GAP_RULES);
  const [draft, setDraft] = useState(null);       // { cashFloor, cashCap, flagPct } as percent strings while editing
  const [rulesMsg, setRulesMsg] = useState('');
  const [openPeers, setOpenPeers] = useState({}); // row key -> peer list open
  useEffect(() => {
    let live = true;
    Promise.resolve(loadOrgConfig(GAP_RULES_KEY)).then(v => { if (live && v) setRules(normalizeGapRules(v)); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const toPct = v => String(Math.round(v * 1e6) / 1e4);
  const startEdit = () => setDraft({ cashFloor: toPct(rules.cashFloor), cashCap: toPct(rules.cashCap), flagPct: toPct(rules.flagPct) });
  const saveRules = async () => {
    const v = validateGapRules({ cashFloor: Number(draft.cashFloor) / 100, cashCap: Number(draft.cashCap) / 100, flagPct: Number(draft.flagPct) / 100 });
    if (!v.ok) { setRulesMsg('⚠ ' + v.error); return; }
    const res = await saveGapTargetRules(v.rules, { canEdit: canEditGapRules === true });
    if (res.error) { setRulesMsg('⚠ ' + res.error); return; }
    setRules(v.rules); setDraft(null);
    setRulesMsg('✓ Saved. Proposals recomputed; targets you already accepted are unchanged.');
  };
  const model = useMemo(() => computeGapProposals(ds, activeStoreLocs(), { rules }), [ds, rules]);
  const rows = (model.byMetric[metric.key] || []).slice().sort((a, b) => storeNm(a.loc).localeCompare(storeNm(b.loc)));
  const acceptedFor = r => savedLocal[metric.key + '|' + r.loc] ?? acceptedValue(ds && ds.targetOverrides, r.loc, metric.key);
  const builtIn = r => { const t = DEFAULT_TARGETS[String(parseInt(r.loc, 10))]; const v = t && t[metric.field]; return typeof v === 'number' ? v : null; };
  const canAccept = canEditTargets === true;
  const withProposal = rows.filter(r => r.value != null);
  const unflagged = withProposal.filter(r => !r.flag);
  const flagged = rows.filter(r => r.flag);

  const accept = async (list, label) => {
    if (busy) return;
    if (!canAccept) { setMsg('⚠ ' + OFFICIAL_TARGETS_REFUSAL); return; }
    const payload = buildGapOverrideRows(list);
    if (!payload.length) { setMsg('Nothing to accept.'); return; }
    setBusy(true); setMsg('Saving ' + list.length + ' store(s)…');
    const res = await saveTargetOverridesBatch(payload, { canEdit: true, userId, label: userName || null });
    setBusy(false);
    if (res.error) { setMsg('⚠ ' + res.error + (res.saved ? ' (' + res.saved + ' rows were saved before the error)' : '')); return; }
    setSavedLocal(p => { const n = { ...p }; list.forEach(r => { n[metric.key + '|' + r.loc] = r.value; }); return n; });
    setMsg('✓ Accepted ' + label + ' for all 12 months of ' + GAP_TARGETS_YEAR + '. The Daily tab serves them from Jan 1 ' + GAP_TARGETS_YEAR + ' (reload to see them in this session).');
  };

  const flagCell = r => {
    if (r.value == null) return span({ style: { color: 'var(--text3)' } }, '—');
    if (r.peerN < PEER_MIN) return span({ style: { color: 'var(--text3)' }, title: r.peerBasis }, 'no peers');
    const pctTxt = (r.gap > 0 ? '+' : '-') + Math.abs(Math.round(r.gap * 100)) + '%';
    if (!r.flag) return span({ style: { color: 'var(--text2)' } }, pctTxt);
    return span({ style: { color: r.flag === 'worse' ? 'var(--crit)' : 'var(--good)', fontWeight: 800 } }, (r.flag === 'worse' ? '⚑ ' : '') + pctTxt);
  };

  const body = rows.map(r => {
    const acc = acceptedFor(r);
    const prof = model.profiles[r.loc];
    return h('tr', { key: r.loc, 'data-gap-row': r.loc, style: r.flag === 'worse' ? { background: 'color-mix(in srgb, var(--crit) 8%, transparent)' } : null },
      h('td', { style: { ...TD, textAlign: 'left', fontWeight: 700 } }, storeNm(r.loc),
        prof ? span({ style: { fontWeight: 400, color: 'var(--text3)', fontSize: 9, marginLeft: 6 } }, (prof.state || '') + ' · ' + prof.band) : null),
      h('td', { style: { ...TD, fontWeight: 800, color: 'var(--amber)' } }, r.value == null ? '—' : fmtGap(metric, r.value)),
      h('td', { style: TD }, fmtGap(metric, r.windows.t3m)),
      h('td', { style: TD }, fmtGap(metric, r.windows.t6w)),
      h('td', { style: TD }, fmtGap(metric, r.windows.t3w)),
      h('td', { style: TD, title: r.peerBasis }, r.peerMedian == null ? '—' : fmtGap(metric, r.peerMedian) + ' (' + r.peerN + ')'),
      h('td', { style: TD }, flagCell(r)),
      h('td', { style: { ...TD, color: 'var(--text3)' } }, fmtGap(metric, builtIn(r))),
      h('td', { style: { ...TD, color: acc != null ? 'var(--good)' : 'var(--text3)', fontWeight: acc != null ? 700 : 400 } }, acc != null ? '✓ ' + fmtGap(metric, acc) : '—'),
      h('td', { style: { ...TD, textAlign: 'left', fontSize: 10, color: 'var(--text2)', minWidth: 300, whiteSpace: 'normal' } }, r.line,
        r.reason ? div({ 'data-gap-reason': r.loc, style: { marginTop: 3, color: r.flag === 'worse' ? 'var(--crit)' : 'var(--text2)' } }, r.reason) : null,
        r.peerLocs && r.peerLocs.length ? div({ style: { marginTop: 2 } },
          btn({ 'data-gap-peers-toggle': r.loc, onClick: () => setOpenPeers(p => ({ ...p, [r.loc]: !p[r.loc] })), style: { background: 'none', border: 'none', padding: 0, color: 'var(--amber)', fontSize: 10, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' } }, openPeers[r.loc] ? 'Hide the ' + r.peerLocs.length + ' similar stores' : 'Show the ' + r.peerLocs.length + ' similar stores'),
          openPeers[r.loc] ? div({ 'data-gap-peers': r.loc, style: { marginTop: 2, color: 'var(--text3)' } }, r.peerLocs.map(storeNm).sort().join(', ')) : null) : null),
      canAccept ? h('td', { style: { ...TD, textAlign: 'center' } },
        r.value == null ? null : btn({ onClick: () => accept([r], storeNm(r.loc)), disabled: busy, title: 'Make this the official ' + metric.label + ' target for every month of ' + GAP_TARGETS_YEAR + ' at this store', style: { padding: '2px 8px', borderRadius: 6, border: '1px solid var(--amber)', background: 'var(--adim)', color: 'var(--amber)', fontSize: 10, fontWeight: 700, cursor: busy ? 'default' : 'pointer' } }, 'Accept')) : null);
  });

  return div({ 'data-gap-targets': '1', style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--surf)' } },
    div({ style: { padding: '10px 16px', borderBottom: '.5px solid var(--bdr)', background: 'var(--surf2)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      onBack ? btn({ onClick: onBack, style: { ...pill(false) } }, '← Smart Targets') : null,
      span({ style: { fontSize: 14, fontWeight: 800 } }, GAP_TARGETS_YEAR + ' Daily targets: the seven metrics with no yearly column'),
      span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'Proposals only. Nothing is official until accepted.')),
    div({ style: { flex: 1, overflow: 'auto', padding: '12px 16px' } },
      div({ 'data-gap-rules': '1', style: { border: '1px solid var(--bdr)', borderRadius: 8, padding: '8px 10px', marginBottom: 10, fontSize: 11, background: 'var(--surf2)' } },
        div({ style: { fontWeight: 800, marginBottom: 4 } }, 'Gap target rules'),
        draft ? div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
          ...[['cashFloor', 'Cash O/S floor %'], ['cashCap', 'Cash O/S cap %'], ['flagPct', 'Peer flag %']].map(([k, lab]) => h('label', { key: k, style: { display: 'flex', gap: 4, alignItems: 'center' } }, lab,
            h('input', { 'data-gap-rule-input': k, value: draft[k], onChange: e => setDraft(d => ({ ...d, [k]: e.target.value })), style: { width: 60, padding: '2px 4px', border: '1px solid var(--bdr)', borderRadius: 4, background: 'var(--surf)', color: 'var(--text)' } }))),
          btn({ 'data-gap-rules-save': '1', onClick: saveRules, style: { ...pill(true) } }, 'Save'),
          btn({ onClick: () => { setDraft(null); setRulesMsg(''); }, style: pill(false) }, 'Cancel'))
        : div({ 'data-gap-rules-values': '1', style: { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', color: 'var(--text2)' } },
          span(null, 'Cash O/S floor ' + (rules.cashFloor * 100).toFixed(2) + '%'),
          span(null, 'Cash O/S cap ' + (rules.cashCap * 100).toFixed(2) + '%'),
          span(null, 'Peer flag ' + Math.round(rules.flagPct * 100) + '%'),
          canEditGapRules === true ? btn({ 'data-gap-rules-edit': '1', onClick: startEdit, style: pill(false) }, 'Edit')
            : span({ style: { color: 'var(--text3)' } }, 'Read only: set by the person in charge of targets, or an admin or owner.')),
        div({ style: { color: 'var(--text3)', fontSize: 10, marginTop: 4 } }, 'Floor: a cash target is never tighter than this. Cap: never looser than this (default is the critical line); a store past it is held at the cap and flagged. Peer flag: how far from similar stores a proposal may sit before it is flagged. Changing a rule recomputes proposals here; targets already accepted are not rewritten.'),
        rulesMsg ? div({ 'data-gap-rules-msg': '1', style: { marginTop: 4, fontWeight: 600, color: rulesMsg.startsWith('⚠') ? 'var(--crit)' : 'var(--good)' } }, rulesMsg) : null),
      div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 } },
        ...GAP_METRICS.map(m => btn({ key: m.key, 'data-gap-metric': m.key, onClick: () => { setMetricKey(m.key); setMsg(''); }, style: pill(m.key === metric.key) }, m.label + (model.counts.flagged[m.key] ? ' ⚑' + model.counts.flagged[m.key] : '')))),
      div({ 'data-gap-summary': '1', style: { fontSize: 11, color: 'var(--text2)', marginBottom: 6, lineHeight: 1.5 } },
        span({ style: { fontWeight: 800 } }, withProposal.length + ' of ' + rows.length + ' open stores have a proposal; ' + flagged.length + ' sit far from their peers.'),
        ' ' + (metric.better === 'higher' ? 'Higher is better.' : metric.kind === 'cash' ? 'Closer to zero is better (over and short both count).' : 'Lower is better.'),
        canAccept ? null : span({ style: { color: 'var(--crit)', marginLeft: 8 } }, 'Review only: ' + OFFICIAL_TARGETS_REFUSAL + '.')),
      div({ style: { fontSize: 10, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
        'Proposal = the median of the store\'s own trailing ' + GAP_WINDOWS.map(w => w.label).join(' / ') + ' (ending the last closed business day; rates are dollar-weighted, never an average of daily percentages), the same simple-trailing family Smart Targets already uses. A store needs at least two windows and ' + GAP_MIN_DAYS + ' days of data. '
        + 'Peers = open stores in the same state and the same sales-volume third (average daily sales, last 13 weeks); a state with too few stores is widened to the volume third across states. Flagged = more than ' + Math.round(rules.flagPct * 100) + '% from the peer median and outside the peers\' own range. '
        + (metric.kind === 'cash' ? 'Cash O/S uses the one cash evaluator (Operations Report first); the target is the size of the miss, never tighter than ' + (rules.cashFloor * 100).toFixed(2) + '% and never above ' + (rules.cashCap * 100).toFixed(2) + '% (the cap, default the critical line), stored negative like the built-in values. ' : '')
        + 'Built-in = what the Daily tab shows today and keeps showing for any store you do not accept.'),
      canAccept ? div({ style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' } },
        btn({ 'data-gap-accept-all': '1', disabled: busy || !unflagged.length, onClick: () => { if (window.confirm('Accept ' + unflagged.length + ' unflagged ' + metric.label + ' proposal(s) as the official ' + GAP_TARGETS_YEAR + ' Daily target, every month? Flagged stores are not included.')) accept(unflagged, unflagged.length + ' unflagged store(s)'); }, style: { padding: '3px 10px', borderRadius: 6, border: '1px solid var(--amber)', background: 'var(--adim)', color: 'var(--amber)', fontSize: 11, fontWeight: 700, cursor: busy || !unflagged.length ? 'default' : 'pointer' } }, 'Accept all unflagged (' + unflagged.length + ')'),
        flagged.length ? span({ style: { fontSize: 10, color: 'var(--text3)' } }, flagged.length + ' flagged store(s) are accepted one at a time, after a look.') : null) : null,
      msg ? div({ 'data-gap-msg': '1', style: { fontSize: 11, fontWeight: 600, marginBottom: 8, color: msg.startsWith('⚠') ? 'var(--crit)' : 'var(--good)' } }, msg) : null,
      div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 900 } },
          h('thead', null, h('tr', null,
            h('th', { style: { ...TH, textAlign: 'left' } }, 'Store'),
            h('th', { style: TH }, 'Proposed ' + GAP_TARGETS_YEAR),
            ...GAP_WINDOWS.map(w => h('th', { key: w.key, style: TH, title: 'Own level over the trailing ' + w.label }, w.key.toUpperCase())),
            h('th', { style: TH, title: 'Median of the peers\' proposals (number of peers)' }, 'Peer median'),
            h('th', { style: TH, title: 'How far this store\'s proposal is from the peer median' }, 'vs peers'),
            h('th', { style: TH }, 'Built-in today'),
            h('th', { style: TH }, 'Accepted'),
            h('th', { style: { ...TH, textAlign: 'left' } }, 'What it means'),
            canAccept ? h('th', { style: { ...TH, textAlign: 'center' } }, '') : null)),
          h('tbody', null, ...body)))));
}
