// @ts-nocheck
// ── Stream Health panel (task #Wren-1, owner request 2026-12-04) ───────────────────────────
// Owner's own ask: "a single place showing, for every data stream Meridian pulls or accepts:
// what it is, its source, its pull frequency, its CURRENT measured freshness, and (where a
// real automated pull is attached) a button to refresh it on demand... puts it in front of me
// in a new way to manage, hopefully better." Built as a dedicated nav entry alongside Data
// Manager (CLAUDE.md: "lives alongside (or inside) Data Manager") rather than folded into
// DataManagerPanel's own 2000+-line component in analytics.js — a separate, focused view,
// same "sibling panel, not a mode of an existing one" shape as EOM Dashboard sitting next to
// Data Manager rather than inside it.
//
// REUSES, DOES NOT REINVENT (the dispatch's own explicit instruction):
//   - src/engine/stream-freshness.js's STREAMS/streamFreshness/severityColor — the exact
//     per-stream freshness check #171 built (and CLAUDE.md documents) is the ONLY freshness
//     verdict this panel shows. It reads the same function Data Manager's staleDot, the EOM
//     Dashboard's freshBadge, and the At-A-Glance checklist already read, so this panel can
//     never disagree with any of them about the same stream.
//   - src/lib/supabase.js's triggerSync() + the trigger-dar-sync Edge Function — the SAME
//     on-demand dispatch mechanism Data Manager's "↻ Sync" buttons and the EOM Dashboard's
//     On-Hand/Variance buttons already use. No new dispatch path invented.
//
// VERIFIED vs ASSUMED (CLAUDE.md's "measure it, don't reason about it" rule) — before this
// panel, CLAUDE.md's Top Priorities section claimed "In-app Sync buttons (Data Manager)
// dispatch any pull workflow." Read directly against the real code (trigger-dar-sync/
// index.ts's WORKFLOWS allowlist as it stood before this PR, plus every triggerSync(...) call
// site in src/ — not assumed, not taken on the doc's word): the MECHANISM is real and
// genuinely works (a live GitHub Actions workflow_dispatch, gated on a valid Supabase
// session), but "any" was false. Only 9 of STREAMS' 31 streams had any dispatch wired at all
// (dar/ebos/fob/lifelenz_dar/ops/lifelenz/onhand/variance/secevents), and 4 of those 9
// (dar/ebos/fob/secevents) are deliberately DISABLED client-side (QSRSoft Operator Security
// Notice compliance pause, no compliant replacement yet — same precedent as analytics.js's
// DataManagerPanel / EOMDataRefreshButton.js). This PR's Edge Function change
// (supabase/functions/trigger-dar-sync/index.ts) adds 11 more entries for the real,
// non-paused, currently-undispatchable streams — see that file's own comment on the addition
// for exactly which, and why the paused ones deliberately do NOT get a new entry.
// DISPATCH_WF below is the client-side map of which STREAMS key gets a working button, a
// disabled/paused one, or none at all.
//
// NOT store-scoped — freshness here is a single district-wide verdict per stream (the latest
// date across ALL stores' rows), the same scope streamFreshness() itself operates at. A
// LocationSelector would imply a per-store breakdown this panel does not (and should not, per
// its own job: "is the PULL healthy", not "how much data does store X have") attempt to offer.
import * as React from 'react';
import { STREAMS, GROUPS, streamFreshness, severityColor } from '../engine/stream-freshness.js';
import { triggerSync } from '../lib/supabase.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

// STREAMS key -> trigger-dar-sync Edge Function workflow key, for every stream with a genuine
// on-demand dispatch path today. A key absent from this map has NO Edge Function entry at all
// — the row shows its paused reason (if any) instead of a button, rather than a button that
// would 400 against an unknown workflow key.
export const DISPATCH_WF = {
  dar: 'dar', fob: 'fob', ebos: 'ebos', securityEvents: 'secevents',
  onHand: 'onhand', variance: 'variance',
  lifelenz: 'lifelenz', lifelenzDar: 'lifelenz_dar',
  glimpse: 'glimpse', cashSheet: 'cashSheet', salesLedger: 'salesLedger',
  lifelenzAttendance: 'lifelenzAttendance', scheduleVariance: 'scheduleVariance',
  complianceAudit: 'complianceAudit', employeePerformance: 'employeePerformance',
  hmeDt: 'hmeDt', squadle: 'squadle', qsrMcp: 'qsrMcp',
  forecastWeekCache: 'forecastWeekCache',
};

// Of the keys above, these are wired in the Edge Function but DELIBERATELY DISABLED
// client-side — the underlying workflow is a QSRSoft credential-login scraper with no
// compliant replacement yet. Text matches analytics.js's DataManagerPanel / EOMDataRefreshButton.js
// word-for-word on purpose, so the same stream never carries two different explanations in two
// different panels.
export const DISPATCH_DISABLED_REASON = {
  dar: 'Paused for QSRSoft compliance — live views already fall back to LifeLenz DAR automatically; no manual sync available for this row right now.',
  fob: 'Paused for QSRSoft compliance — upload the FOB Excel export manually instead.',
  ebos: 'Paused for QSRSoft compliance — no replacement source yet; data stays at its last pull.',
  securityEvents: 'Paused for QSRSoft compliance — no replacement source yet; data stays at its last pull.',
};

export function cadenceLabel(s) {
  if (s.cadenceHours != null) return s.cadenceHours === 1 ? 'Hourly' : `Every ${s.cadenceHours}h`;
  if (s.cadenceDays === 31) return 'Monthly';
  if (s.cadenceDays === 1) return 'Daily';
  return `Every ${s.cadenceDays}d`;
}

export function ageLabel(f) {
  if (!f) return 'not loaded this session';
  if (f.staleDays === Infinity) return 'no usable date yet';
  if (f.staleDays === 0) {
    if (f.staleHours != null && f.staleHours < 24) {
      const hrs = Math.floor(f.staleHours);
      return hrs <= 0 ? 'moments ago' : `${hrs}h ago`;
    }
    return 'today';
  }
  return `${f.staleDays}d ago`;
}

function severityLabel(sev) {
  return sev === 'crit' ? 'STALE' : sev === 'warn' ? 'AGING' : sev === 'paused' ? 'PAUSED' : 'FRESH';
}

function Row({ s, fresh, onRefresh, busy, note }) {
  const sev = fresh ? fresh.severity : null;
  const wf = DISPATCH_WF[s.key];
  const disabledReason = DISPATCH_DISABLED_REASON[s.key];
  return div({
    'data-stream': s.key,
    style: {
      display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 10px',
      borderBottom: '.5px solid var(--bdr)', flexWrap: 'wrap',
    },
  },
    div({ style: { width: 64, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, paddingTop: 2 } },
      span({ style: {
        display: 'inline-block', width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
        background: sev ? severityColor(sev) : 'var(--bdr2)',
      } }),
      span({ style: { fontSize: '8px', fontWeight: 700, color: sev ? severityColor(sev) : 'var(--text3)', letterSpacing: '.3px' } },
        sev ? severityLabel(sev) : '—'),
    ),
    div({ style: { flex: '1 1 260px', minWidth: 200 } },
      div({ style: { fontWeight: 700, fontSize: '11px', color: 'var(--text)' } }, s.label),
      s.what && div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: 1, lineHeight: 1.35 } }, s.what),
      div({ style: { fontSize: '8px', color: 'var(--text3)', marginTop: 2 } },
        `${s.vendor || 'Meridian'} · ${cadenceLabel(s)} · last data: ${ageLabel(fresh)}`),
    ),
    div({ style: { flexShrink: 0, minWidth: 110, textAlign: 'right' } },
      wf
        ? h('button', {
            onClick: () => onRefresh(s.key, wf, s.label, disabledReason),
            disabled: busy === s.key,
            title: disabledReason || 'Pull fresh data now',
            style: {
              fontSize: '9px', fontWeight: 700, padding: '3px 9px', borderRadius: 4,
              cursor: busy === s.key ? 'default' : 'pointer', whiteSpace: 'nowrap',
              background: disabledReason || busy === s.key ? 'var(--surf3)' : 'rgba(245,188,0,.15)',
              color: disabledReason || busy === s.key ? 'var(--text3)' : 'var(--accent)',
              border: '.5px solid ' + (disabledReason || busy === s.key ? 'var(--bdr2)' : 'rgba(245,188,0,.4)'),
            },
          }, busy === s.key ? '…' : '↻ Refresh')
        : (s.paused
          ? span({ style: { fontSize: '7.5px', fontWeight: 700, color: '#94a3b8', cursor: 'help' }, title: s.pausedReason }, '⏸ no refresh')
          : null),
      note && note.key === s.key &&
        div({ style: { fontSize: '8px', marginTop: 4, maxWidth: 220, color: note.err ? '#ef4444' : '#10b981', whiteSpace: 'normal' } }, note.msg),
    ),
  );
}

export function StreamHealthPanel({ ds, onClose }) {
  const { useState: uSt, useMemo: uMemo } = React;
  const fresh = uMemo(() => {
    const m = new Map();
    for (const f of streamFreshness(ds)) m.set(f.key, f);
    return m;
  }, [ds]);

  const [busy, setBusy] = uSt(null);
  const [note, setNote] = uSt(null);

  const onRefresh = async (key, wf, label, disabledReason) => {
    if (disabledReason) { setNote({ key, err: false, msg: disabledReason }); return; }
    setBusy(key); setNote(null);
    let r;
    try { r = await triggerSync(wf, {}); }
    catch (e) { r = { error: e && e.message || 'Network error' }; }
    setBusy(null);
    if (r && r.error) { setNote({ key, err: true, msg: `✗ ${r.error}` }); return; }
    setNote({ key, err: false, msg: `✓ ${(r && r.message) || label + ' sync started.'}` });
  };

  const freshList = [...fresh.values()];
  const critCount = freshList.filter(f => f.severity === 'crit').length;
  const warnCount = freshList.filter(f => f.severity === 'warn').length;
  const pausedCount = STREAMS.filter(s => s.paused && !DISPATCH_WF[s.key]).length;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { fontSize: '10px', color: 'var(--text3)' } },
      `${STREAMS.length} data streams tracked · ${critCount} stale · ${warnCount} aging · ${pausedCount} schedule-paused (QSRSoft compliance, no refresh available).`),
    ...GROUPS.map(g => {
      const members = STREAMS.filter(s => s.group === g.key);
      if (!members.length) return null;
      return div({ key: g.key, style: { border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'hidden' } },
        div({
          style: {
            padding: '6px 10px', fontSize: '10px', fontWeight: 700, letterSpacing: '.4px',
            color: 'var(--text3)', background: 'var(--surf2)', borderBottom: '.5px solid var(--bdr)',
          },
        }, `${g.icon} ${g.label.toUpperCase()}`),
        div({ style: { overflowX: 'auto' } },
          members.map(s => h(Row, { key: s.key, s, fresh: fresh.get(s.key) || null, onRefresh, busy, note })),
        ),
      );
    }),
  );
}
