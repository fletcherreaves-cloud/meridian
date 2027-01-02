// @ts-nocheck
// ── Report Shell (Reports redesign Phase 2, 2026-10-15) ──────────────────────────────────────
// The one criteria-bar + export-menu chrome every NEW report built on it gets for free: date
// range + LocationSelector + Run, then Print/CSV/Excel/PDF once a run has produced data. Wraps
// RoutePanelShell (which already gives the back button + 📸 Share for free) rather than
// reinventing header chrome. Existing hand-rolled reports (DateRangeReport, AboveStoreOnePager,
// etc.) are untouched -- they adopt this opportunistically later, per the panel-contract
// "touch a panel, bring it into line" convention, not a retrofit sweep now.
//
// The caller owns what the report actually computes and renders (via `onRun`/`children`) --
// this component only owns the criteria controls and the export actions, which all resolve to
// one shared data contract: `getExportData()` must return {title, subtitle?, headers, rows},
// the exact shape report-export.js's four actions already consume.
import * as React from 'react';
import { RoutePanelShell } from './ModalShell.js';
import {
  DateRangeControl, DATE_RANGE_PRESETS, resolveDatePreset,
  LocationSelector, buildLocationHierarchy, locationSelectorLocs, ActionMenu, useCustomLocationGroups,
} from './PanelControls.js';
import { buildReportFilename } from '../utils/report-export.js';
import { useReportExport, pdfStatusLine } from './ReportExportMenu.js';
import { sNameC } from '../constants.js';
import { InfoIcon } from '../engine/forecast.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

// Pure: a LocationSelector value -> the short, filename/display-safe scope label every export
// filename and the on-screen subtitle use. Exported so a report's own body/subtitle can reuse
// the identical label the export filenames carry, instead of a second ad-hoc rendering of it.
export function reportScopeLabel(value, tree) {
  if (!value || value.level === 'all') return 'AllStores';
  if (value.level === 'store') return sNameC(value.id) || value.id;
  if (value.level === 'state') return (tree.states.find(s => s.id === value.id) || {}).label || value.id;
  if (value.level === 'patch') return (tree.patches.find(p => p.id === value.id) || {}).label || value.id;
  // 'multi' (2026-12-13, Batch 5 — locationMulti opt-in below) — same "Custom (N stores)" label
  // every other multi:true LocationSelector call site already uses (count-timing-report.js,
  // pay-rate-history.js, visit-readiness.js, weekly-count-status-report.js); this used to fall
  // through to 'AllStores' here, which would have mislabeled a custom subset.
  if (value.level === 'multi') {
    const n = (value.ids || []).length;
    return `Custom (${n} store${n === 1 ? '' : 's'})`;
  }
  return 'AllStores';
}

export function ReportShell({
  title, icon, subtitlePrefix, stores, invOrgCoords, storeNames,
  defaultPresetId = '28d', datePresets = DATE_RANGE_PRESETS, locationMode = 'full',
  // locationMulti (2026-12-13, Panel Readiness triage Batch 5) — opt-in, default false, so
  // every existing ReportShell consumer (Loss Prevention Summary, Targets vs Actual, Item
  // Velocity, etc.) keeps its current single-pick dropdown unchanged. Custom Report Builder
  // turns this on to match the cascading/multi-select dropdown (grouped-by-state multi-select
  // listbox + "+ Add group" quick-pick) that's already the dominant LocationSelector pattern
  // elsewhere in the app (dozens of panels use variant:'dropdown', multi:true) -- ReportShell's
  // own single-pick dropdown was the outlier, not the house style.
  locationMulti = false,
  onRun, getExportData, getPrintHTML, onBack, children, articleKey,
}) {
  const { useState, useMemo, useCallback } = React;
  const [range, setRange] = useState(() => resolveDatePreset(defaultPresetId, datePresets));
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const [running, setRunning] = useState(false);
  const [hasRun, setHasRun] = useState(false);
  // pdfStatus: null | 'busy' | 'done' | {error} -- owner report, live, 2026-11-15: "i was able to
  // successfully run one pdf report, subsequent attempts yield nothing. It will not generate on
  // screen for me." The PDF path (unlike CSV/Excel/Print) can run for several real seconds on a
  // multi-store report -- html2canvas rasterizes one store page at a time -- and the click handler
  // previously gave ZERO visible feedback while that ran or if it failed, so a slow run or a
  // silently-thrown error both looked identical to "nothing happened." The other strong suspect,
  // which this can't fix from inside the page at all: Chrome/Edge silently block a page's SECOND+
  // automatic download in a session without an explicit "Allow multiple downloads" click (no JS
  // API can detect this), which matches "one worked, then nothing" exactly -- so the done-state
  // message says to check for that, since a user who doesn't know to look for the address-bar icon
  // has no way to connect it to this feature.
  // Only meaningful (and only fetched) for the multi:true consumers -- a single-pick caller
  // (locationMulti:false, the majority) keeps the plain native-select dropdown, which has no
  // circle-row/custom-group UI to feed. Called unconditionally per the Rules of Hooks; the fetch
  // itself is cheap and harmless even when unused (task: location-selector rollout, 2026-12-14).
  const customGroups = useCustomLocationGroups();

  const tree = useMemo(() => buildLocationHierarchy(stores, invOrgCoords, storeNames, customGroups), [stores, invOrgCoords, storeNames, customGroups]);
  const locs = useMemo(() => locationSelectorLocs(locValue, tree), [locValue, tree]);
  const scope = reportScopeLabel(locValue, tree);

  const run = useCallback(async () => {
    if (!range) return;
    setRunning(true);
    try {
      await onRun?.({ range, locs, locValue, scope });
      setHasRun(true);
    } finally {
      setRunning(false);
    }
  }, [onRun, range, locs, locValue, scope]);

  const filenameFor = useCallback(() => buildReportFilename({ name: title, start: range?.s, end: range?.e, scope }), [title, range, scope]);

  // Print/CSV/Excel/PDF come from the one shared menu (ReportExportMenu.js, extracted from here in
  // v6.201 so every hub report uses the same code). getPrintHTML is optional: with none, Print/PDF
  // render the flat table off getExportData(); a report that supplies it keeps its own print layout
  // for BOTH Print and PDF (bug fixed 2026-11-15: PDF used to ignore it).
  const { items: exportItems, pdfStatus } = useReportExport({ title, filename: filenameFor, getExportData, getPrintHTML, enabled: hasRun });

  const subtitleText = (subtitlePrefix ? subtitlePrefix + ' — ' : '') + scope + (range ? ` · ${range.s} to ${range.e}` : '');

  // Visible confirmation/error for the PDF export (the one action that can run for seconds and fail).
  const pdfStatusNode = pdfStatusLine(pdfStatus, true);

  return h(RoutePanelShell, {
    title, icon, onBack,
    subtitle: articleKey
      ? div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('span', null, subtitleText),
          h(InfoIcon, { articleKey }))
      : subtitleText,
    headerExtra: h(ActionMenu, { label: 'Export ▾', items: exportItems }),
  },
    // Rendered as its own full-width line in the BODY, not alongside the header's title -- an
    // earlier version put this next to headerExtra's ActionMenu, inside the header's own flex row,
    // and the success message's length squeezed the title's `flex:1,minWidth:0` column down to a
    // sliver, wrapping "Targets vs Actual" into an unreadable single-character-wide column
    // (caught live, screenshot-verified, before shipping).
    pdfStatusNode && div({ style: { padding: '6px 18px 0' } }, pdfStatusNode),
    div({ style: { padding: '12px 18px', borderBottom: '.5px solid var(--bdr)', display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' } },
      div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h(DateRangeControl, { presets: datePresets, value: range, onChange: setRange, variant: 'dropdown' }),
        // variant: locationMulti's own circle-row UI (2026-12-14, owner's 2nd message: "make
        // sure they both have the circle selection options") only exists for the multi:true
        // picker (LocationSelector's 'checklist' branch is nested inside its `if (multi)` check)
        // -- passing 'checklist' with multi:false would silently fall through to the DEFAULT
        // flat-pill single-pick render instead of the dropdown every non-multi ReportShell
        // consumer (Loss Prevention Summary, Targets vs Actual, etc.) still expects, so this
        // stays conditional rather than a blanket swap.
        h(LocationSelector, { stores, invOrgCoords, storeNames, customGroups, value: locValue, onChange: setLocValue, mode: locationMode, variant: locationMulti ? 'checklist' : 'dropdown', multi: locationMulti, collapsed: true, pickOne: !locationMulti && locationMode === 'store' }),
      ),
      btn({ className: 'btn btn-primary btn-sm', disabled: running || !range, onClick: run }, running ? 'Running…' : 'Run Report'),
    ),
    div({ style: { padding: '14px 18px' } }, children),
  );
}
