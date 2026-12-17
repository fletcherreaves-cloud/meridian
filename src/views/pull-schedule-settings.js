// @ts-nocheck
// Settings → 🔄 Data Pulls (owner request 2026-12-02): "a panel... in settings that would allow
// me (and scope it's rbac at admin or higher) where we can dynamically change the pull
// frequency of any and all data, including the ability to pause any streams... We would need to
// list all available pulls that are relevant to supplying data in app and give a great
// explanation as to what each does and list any known pros and cons of changing either
// direction in frequency."
//
// See memory/project-pull-frequency-control-2026-12-02.md for the full design writeup,
// including why "live, no deploy" cadence control works by having each pull SCRIPT self-gate
// against this config rather than by editing GitHub Actions' own cron (which can never be
// live-edited at all). Phase 1 of this feature wires that self-gating into exactly one script
// (lifelenz-dar-pull.mjs) as a proof of the full chain end to end -- every other row's cadence/
// pause change is SAVED here immediately (so wiring the rest later needs no re-entry), but has
// no live effect on that stream's actual run until its own script is wired. Every row that
// isn't wired yet says so plainly, right on the row -- this panel never implies a control works
// when it doesn't.
import * as React from 'react';
import { loadPullScheduleConfig, saveStreamCadence, saveStreamPaused } from '../lib/supabase.js';
import { PULL_CATALOG, COMPLIANCE_PAUSED_WORKFLOWS, PULL_CATEGORIES, CATEGORY_TRADEOFFS, cadenceLabel, cadenceOptionsFor } from '../engine/pull-catalog.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const sel = (p, ...c) => h('select', p, ...c);
const opt = (p, ...c) => h('option', p, ...c);
const { useState, useEffect, useMemo } = React;

const muted = 'var(--text3)', amber = 'var(--amber)', grn = '#10b981', red = 'var(--crit)';

function StreamRow({ stream, cfg, onCadenceChange, onPauseToggle, saving }) {
  const [showTradeoffs, setShowTradeoffs] = useState(false);
  const cadenceMinutes = cfg?.cadenceMinutes ?? stream.defaultCadenceMinutes;
  const paused = !!cfg?.paused;
  const trade = CATEGORY_TRADEOFFS[stream.category];
  return div({ 'data-stream': stream.workflowFile, style: { border: '.5px solid var(--bdr)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, background: paused ? 'rgba(100,116,139,.05)' : 'var(--surf2)' } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      div({ style: { flex: '1 1 220px', minWidth: 180 } },
        div({ style: { fontWeight: 700, fontSize: 11, display: 'flex', alignItems: 'center', gap: 6 } },
          stream.label,
          paused && span({ style: { fontSize: 9, fontWeight: 700, color: muted, background: 'rgba(100,116,139,.15)', borderRadius: 99, padding: '1px 6px' } }, '⏸ PAUSED'),
          !stream.wiredForSelfGating && span({ title: 'Saved immediately, but this stream\'s own script has not been wired to check this config yet -- no live effect until it is (mechanical follow-up, see memory/project-pull-frequency-control-2026-12-02.md).',
            style: { fontSize: 9, fontWeight: 700, color: amber, background: 'rgba(245,158,11,.12)', borderRadius: 99, padding: '1px 6px', cursor: 'help' } }, '⏳ not yet enforced'),
        ),
        div({ style: { fontSize: 10, color: muted, marginTop: 2, lineHeight: 1.4 } }, stream.description),
      ),
      !stream.selfGated && div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
        span({ style: { fontSize: 9, color: muted, textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Cadence'),
        sel({ value: cadenceMinutes, disabled: paused || saving,
          onChange: e => onCadenceChange(stream, Number(e.target.value)),
          style: { fontSize: 11, padding: '3px 6px', borderRadius: 4, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          ...cadenceOptionsFor(stream).map(m => opt({ key: m, value: m }, cadenceLabel(m) + (m === stream.cronTickMinutes ? ' (fastest possible)' : ''))),
        ),
      ),
      stream.selfGated && div({ style: { fontSize: 9, color: muted, fontStyle: 'italic' } }, 'sends on its own configured hour'),
      btn({ onClick: () => onPauseToggle(stream, !paused), disabled: saving,
        style: { fontSize: 10, fontWeight: 700, padding: '4px 10px', borderRadius: 4, cursor: 'pointer',
          border: paused ? '.5px solid rgba(16,185,129,.4)' : '.5px solid rgba(100,116,139,.4)',
          background: paused ? 'rgba(16,185,129,.1)' : 'rgba(100,116,139,.08)',
          color: paused ? grn : muted } },
        paused ? '▶ Resume' : '⏸ Pause'),
      btn({ onClick: () => setShowTradeoffs(!showTradeoffs), style: { fontSize: 10, color: muted, background: 'none', border: 'none', cursor: 'pointer' } },
        showTradeoffs ? '▲ hide pros/cons' : '▼ pros/cons'),
    ),
    showTradeoffs && trade && div({ style: { marginTop: 8, paddingTop: 8, borderTop: '.5px solid var(--bdr)', fontSize: 10, lineHeight: 1.5 } },
      div({ style: { color: grn, marginBottom: 4 } }, '▲ Faster: ', span({ style: { color: 'var(--text2)' } }, trade.faster)),
      div({ style: { color: amber } }, '▼ Slower / paused: ', span({ style: { color: 'var(--text2)' } }, trade.slower)),
      stream.cronTickMinutes > 60 && div({ style: { marginTop: 4, color: muted } },
        `Cannot go faster than ${cadenceLabel(stream.cronTickMinutes)} without a code change -- the workflow's own schedule only fires that often.`),
    ),
  );
}

export function PullScheduleEditor() {
  const [config, setConfig] = useState(null); // null = loading
  const [saving, setSaving] = useState(null); // workflowFile currently saving, or null
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    loadPullScheduleConfig().then(c => { if (live) setConfig(c); }).catch(e => { if (live) { setConfig({}); setError(e.message); } });
    return () => { live = false; };
  }, []);

  const byCategory = useMemo(() => {
    const out = {};
    for (const s of PULL_CATALOG) (out[s.category] || (out[s.category] = [])).push(s);
    return out;
  }, []);

  const handleCadenceChange = async (stream, cadenceMinutes) => {
    setSaving(stream.workflowFile);
    const useDefault = cadenceMinutes === stream.defaultCadenceMinutes;
    const res = await saveStreamCadence(stream.workflowFile, useDefault ? null : cadenceMinutes);
    setSaving(null);
    if (res.saved) setConfig(prev => ({ ...prev, [stream.workflowFile]: { ...(prev?.[stream.workflowFile] || {}), cadenceMinutes: useDefault ? null : cadenceMinutes } }));
    else setError(res.error);
  };

  const handlePauseToggle = async (stream, paused) => {
    setSaving(stream.workflowFile);
    const reason = paused ? (window.prompt(`Pausing "${stream.label}" -- optional note for why (shown in this panel):`) || null) : null;
    const res = await saveStreamPaused(stream.workflowFile, paused, reason);
    setSaving(null);
    if (res.saved) setConfig(prev => ({ ...prev, [stream.workflowFile]: { ...(prev?.[stream.workflowFile] || {}), paused, pausedReason: reason } }));
    else setError(res.error);
  };

  if (config === null) return div({ className: 'set-sec' }, div({ className: 'set-note' }, 'Loading pull schedule…'));

  return div({ className: 'set-sec' },
    div({ className: 'set-sec-t' }, '🔄 Data Pull Schedule'),
    div({ className: 'set-note' },
      'Admin/owner only. Change how often an automated pull runs, or pause one entirely. A GitHub Actions ' +
      'workflow\'s own schedule can never be edited live (that needs a code deploy) -- changes here work by having ' +
      'each pull check this config and skip its own run when it isn\'t due yet or is paused, so the panel can ' +
      'never offer a cadence faster than the workflow\'s own schedule actually fires.'),
    error && div({ style: { color: red, fontSize: 10, margin: '8px 0' } }, `Save failed: ${error}`),
    Object.entries(PULL_CATEGORIES).filter(([k]) => k !== 'compliance').map(([key, label]) =>
      byCategory[key]?.length && div({ key, style: { marginTop: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', marginBottom: 6 } }, label),
        ...byCategory[key].map(stream => h(StreamRow, {
          key: stream.workflowFile, stream, cfg: config[stream.workflowFile],
          onCadenceChange: handleCadenceChange, onPauseToggle: handlePauseToggle,
          saving: saving === stream.workflowFile,
        })),
      ),
    ),
    div({ style: { marginTop: 18 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', marginBottom: 6 } }, PULL_CATEGORIES.compliance),
      div({ style: { fontSize: 10, color: muted, marginBottom: 8, lineHeight: 1.5 } },
        'Retired 2026-12-17 after the QSRSoft Operator Security Notice (credential-login scraping): the workflows and ' +
        'scripts were archived (archive/qsrsoft-login-pulls/) and no longer run. Cannot be resumed from this panel -- ' +
        'that is an owner decision made outside this app, not a cadence/pause setting.'),
      div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
        ...COMPLIANCE_PAUSED_WORKFLOWS.map(f => span({ key: f, style: { fontSize: 9, color: muted, background: 'rgba(100,116,139,.08)', border: '.5px solid var(--bdr)', borderRadius: 99, padding: '2px 8px' } }, f)),
      ),
    ),
  );
}
