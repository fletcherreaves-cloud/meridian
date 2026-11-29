// @ts-nocheck
// Owner req (2026-11-02): after a late Business Day Close left Product Net Sales/Cash +/- stale
// for several stores (Elgin the example), a manual re-dispatch of the FOB and Operations Report
// pulls caught them up. This button did the same thing from inside the app, instead of needing
// a GitHub Actions dispatch run by hand — same `trigger-dar-sync` Edge Function + `triggerSync()`
// mechanism the Data Manager panel's own "↻ Sync" buttons already use (src/views/analytics.js).
//
// DISABLED 2026-11-29 (found during an unrelated EOM-routines pass, not owner-reported): this
// button called triggerSync('fob', {}) / triggerSync('ops', {}), which dispatch
// qsrsoft-pull.yml / qsrsoft-ops-pull.yml — both QSRSoft credential-login scrapers
// (scripts/qsrsoft-pull.mjs / qsrsoft-ops-pull.mjs, both import getFreshToken() and read
// QSRSOFT_USERNAME/PASSWORD), schedule-paused since 2026-11-16 for the QSRSoft Operator
// Security Notice compliance pause (CLAUDE.md) but with workflow_dispatch deliberately left
// enabled for manual/emergency runs — meaning this button, untouched, was STILL
// live-dispatchable and would run the real prohibited scrape on a click. Same bug class the
// Signals "⟳ Sync Now" button already had fixed for 'dar' (-> lifelenz_dar) and the EOM
// Dashboard's "↻ On-Hand"/"↻ Variance" buttons just got fixed for here too (-> qsrsoft-email-
// parse.yml) — but FOB/Ops have no automated compliant stand-in yet (CLAUDE.md: both are
// "📤 Manual" sourced during this pause, Excel upload in Data Manager), so there's nothing to
// redirect this button TO. Disabled rather than silently left dangerous; re-enable (point `run`
// back at triggerSync) once a compliant FOB/Ops refresh path exists — do not just uncomment
// this without one.
import * as React from 'react';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

/** compact: smaller footprint for a toolbar; omit for a standalone block. */
export function EOMDataRefreshButton({ compact = false }) {
  const [result, setResult] = React.useState(null); // { ok, msg }

  const run = () => {
    setResult({
      ok: false,
      msg: 'Paused for QSRSoft compliance — the automated FOB/Operations Report pull is off. ' +
           'Upload the FOB and Operations Report Excel exports in Data Manager instead.',
    });
  };

  return div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
    h('button', {
      onClick: run, title: 'Automated FOB/Operations Report refresh is paused for QSRSoft compliance — see Data Manager for manual upload',
      style: {
        fontSize: compact ? '9px' : '10px', fontWeight: 700, padding: compact ? '3px 8px' : '5px 10px',
        borderRadius: 'var(--r)', cursor: 'pointer', whiteSpace: 'nowrap',
        background: 'var(--surf3)', color: 'var(--text3)', border: '.5px solid var(--bdr2)',
      },
    }, '🔄 Refresh EOM Data'),
    result && span({ style: { fontSize: compact ? '8px' : '9px', color: result.ok ? '#10b981' : '#ef4444', maxWidth: 360 } },
      (result.ok ? '✓ ' : '✗ ') + result.msg),
  );
}
