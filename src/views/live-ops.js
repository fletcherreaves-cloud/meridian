// @ts-nocheck
import * as React from 'react';
import { LiveOpsTab, liveOpsExportSpec, liveOpsPrintHtml } from './signals.js';
import { printHtml } from '../utils/print-html.js';

// Dispatch #143's ExportDropdown lives in store-dash.js, a 145 KB module this panel would
// otherwise drag into its own chunk on every open -- same lazy-import pattern signals.js,
// dt-speedofservice.js, record-day.js etc. already use (dispatch #130/#136).
const LazyExportDropdown = React.lazy(() =>
  import('./store-dash.js').then(m => ({ default: m.ExportDropdown }))
);

const h = React.createElement;
const { useState: uSt, useMemo: uM, useCallback: uCB } = React;
const muted = '#6b7280', bdr = 'var(--bdr)';

/** Live Ops -- standalone panel (relocated out of Signals, owner decision 2026-12-11, verbatim:
 *  "I would also propose that Live Ops really doesn't belong in Signals. Seems to be more of an
 *  operational panel. That's how it is generally used in restaurants. no one will look for it
 *  in Signals."). Signals' whole mission is correlation discovery (Scanner, Signal Lab); Live
 *  Ops is the real-time "what's happening right now" hour-by-hour table a GM checks mid-shift --
 *  an unrelated job that happened to share one panel, not a sibling of Signals' real work.
 *
 *  This wrapper renders the SAME LiveOpsTab component Signals used to host (src/views/
 *  signals.js, internals untouched) with its own export/print toolbar, reusing Signals' own
 *  liveOpsExportSpec/liveOpsPrintHtml builders verbatim rather than inventing new ones --
 *  identical shape to how SignalsPanel wired them for the (now-removed) 'liveops' tab.
 *
 *  RoutePanelShell wraps this from App.js's routePanel==='live-ops' case, same as every other
 *  routed panel -- this component is just the body, not its own shell. */
export function LiveOpsPanel({ darRows, refreshDar, userRole, isDeveloper }) {
  const [liveOpsData, setLiveOpsData] = uSt(null);

  const exportSpec = uM(
    () => (liveOpsData && liveOpsData.stores.length ? liveOpsExportSpec(liveOpsData) : null),
    [liveOpsData]
  );

  const handlePrintReport = uCB(() => {
    if (!liveOpsData) return;
    printHtml(liveOpsPrintHtml(liveOpsData), { autoPrint: false });
  }, [liveOpsData]);

  return h('div', { style: { padding: 16, maxWidth: 920, margin: '0 auto' } },
    // Same "hide entirely until there's something to export" convention every other panel's
    // print/export toolbar uses (Signals included) -- exportSpec is null before the first fetch.
    exportSpec && h('div', { style: { display: 'flex', gap: 8, marginBottom: 16, justifyContent: 'flex-end' } },
      h(React.Suspense, {
        fallback: h('button', { style: { fontSize: 11, padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, opacity: .5 }, disabled: true }, '⬇ Export') },
        h(LazyExportDropdown, { rows: exportSpec.rows, columns: exportSpec.columns, title: exportSpec.title, filename: exportSpec.filename }),
      ),
      h('button', { onClick: handlePrintReport, style: { fontSize: 11, padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, cursor: 'pointer' } }, '🖨 Print Report'),
    ),
    h(LiveOpsTab, { darRows, refreshDar, onExportReady: setLiveOpsData, userRole, isDeveloper }),
  );
}
