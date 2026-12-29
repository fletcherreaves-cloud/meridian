// @ts-nocheck
// ── Access Log panel (owner request 2026-10-17, "usage logs/reports for auditing") ───────────
// Admin/owner-only viewer over app_access_log (login + 5 sensitive panel_view events,
// supabase/schema-app-access-log.sql) AND, as of 2026-12-10, app_panel_sessions (owner's own
// live follow-on request: "what panels are viewed and how much time spent on them and if
// possible how much active time vs idle time" — supabase/schema-app-panel-sessions.sql, written
// by src/lib/panel-tracking.js). Deliberately a plain chronological list for the Timeline tab,
// not a ReportShell report — this content has no real store/date-range scope to filter on (it's
// "who accessed what, across the whole tenant"), so ReportShell's location-selector/date-range
// machinery doesn't fit. Same simple RoutePanelShell + inline-query style as Security/Signals.
//
// Five more tabs, all read from the SAME app_panel_sessions rows loaded once here — no second
// data source:
//   Panels   — (owner-approved scope addition, live 2026-12-10) per-panel totals + active/idle
//              split + last-viewed + "never opened recently", cross-joined against the FULL
//              live panel registry so a panel with zero sessions still shows up as a zero row,
//              not silently absent.
//   Bounces  — sessions under BOUNCE_THRESHOLD_MS, a different signal from low average time.
//   Cadence  — per (user, panel) repeat-view pattern over a rolling window.
//   Roles    — per-panel view counts broken out by the viewer's role.
//   Effectiveness — (The Pass decision card, 2026-12-10 — the owner's "Panel effectiveness
//              scorecard" ask from the 2026-12-04 strategic review) same panel-usage.js rows,
//              classified into healthy/attention/dead-weight/insufficient-data via
//              src/engine/panel-effectiveness.js. See that file's header for why every panel
//              reads insufficient-data as of this writing — real production app_panel_sessions
//              had 0 rows when this shipped — and memory/finding-panel-effectiveness-scorecard-
//              2026-12-10.md for the exact live measurement.
// Deliberately NOT built here or in panel-effectiveness.js: correlating usage with store
// performance (raised and declined by the owner directly — see memory/project-access-log.md).
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { supabase, loadAppAccessLog, loadAppPanelSessions } from '../lib/supabase.js';
import { filterRealUsage } from '../engine/panel-usage.js';
import { useSortedRows, SortTh } from '../components/SortableTh.js';
import {
  buildPanelSummary, buildBounceReport, buildUserPanelCadence, buildRoleBreakdown,
  buildActionTakenSummary,
} from '../engine/panel-usage.js';
import { buildPanelEffectiveness, buildEffectivenessOverview } from '../engine/panel-effectiveness.js';
import { getRoleById } from '../engine/permissions.js';

const { useState, useEffect, useCallback, useMemo } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const td = (p, ...c) => h('td', p, ...c);
const tr = (p, ...c) => h('tr', p, ...c);

const EVENT_LABELS = { login: '🔑 Login', panel_view: '👁 Panel View' };
const PANEL_LABELS = {
  'pay-rate-history': 'Pay Rate History',
  'security':         'Security',
  'admin-panel':      'User Management',
  'settings':         'Settings',
  'panel-manager':    'Panel Manager',
};
const TABS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'panels',   label: 'Panels' },
  { id: 'bounces',  label: 'Bounces' },
  { id: 'cadence',  label: 'Cadence' },
  { id: 'roles',    label: 'Roles' },
  { id: 'effectiveness', label: 'Effectiveness' },
];

const STATUS_LABELS = {
  'insufficient-data': '— Not enough data',
  healthy: '✅ Healthy',
  attention: '⚠️ Attention',
  'dead-weight': '🔴 Dead weight',
};
const STATUS_COLORS = {
  'insufficient-data': 'var(--text3)',
  healthy: 'var(--good)',
  attention: 'var(--warn)',
  'dead-weight': 'var(--crit)',
};

function fmtWhen(iso) {
  const d = new Date(iso);
  return isNaN(+d) ? '—' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function fmtDur(totalSeconds) {
  if (totalSeconds == null) return '—';
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60), rs = s % 60;
  if (m < 60) return m + 'm ' + rs + 's';
  const hh = Math.floor(m / 60), rm = m % 60;
  return hh + 'h ' + rm + 'm';
}
function pct(n, d) { return d > 0 ? Math.round((n / d) * 100) : 0; }
function thS(extra) { return { padding: '6px 10px', borderBottom: '.5px solid var(--bdr)', ...extra }; }
const tdS = { padding: '6px 10px', color: 'var(--text2)' };

function TabStrip({ tab, setTab }) {
  return div({ style: { display: 'flex', gap: 4, padding: '8px 14px 0', flexWrap: 'wrap' } },
    ...TABS.map(t => btn({
      key: t.id, className: 'btn btn-sm' + (tab === t.id ? ' on' : ''),
      onClick: () => setTab(t.id),
      style: { fontSize: '10.5px', padding: '4px 10px', fontWeight: tab === t.id ? 800 : 500,
        color: tab === t.id ? 'var(--text)' : 'var(--text3)',
        background: tab === t.id ? 'var(--surf2)' : 'transparent',
        border: '.5px solid ' + (tab === t.id ? 'var(--bdr2)' : 'transparent') },
    }, t.label)));
}

function EmptyNote(text) {
  return div({ style: { textAlign: 'center', color: 'var(--text3)', padding: 30, fontSize: '11px' } }, text);
}

// ── Timeline tab (original behavior, unchanged) ──────────────────────────────────────────────
function TimelineTab({ rows, actors }) {
  const [search, setSearch] = useState('');
  const displayRows = useMemo(() => (rows || []).map(r => {
    const actor = actors[r.actor_id];
    return { ...r, whoLabel: actor ? (actor.name || actor.email) : r.actor_id, panelLabel: r.panel_id ? (PANEL_LABELS[r.panel_id] || r.panel_id) : '' };
  }), [rows, actors]);
  const q = search.trim().toLowerCase();
  const filteredRows = useMemo(() => {
    if (!q) return displayRows;
    return displayRows.filter(r => [r.whoLabel, EVENT_LABELS[r.event_type] || r.event_type, r.panelLabel, fmtWhen(r.created_at)]
      .filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [displayRows, q]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(filteredRows, 'created_at', 'desc');

  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      'Sign-ins and views of five restricted-tier panels (Pay Rate History, Security, User Management, Settings, Panel Manager) — the most recent 500 events, newest first. ',
      'This list is deliberately narrow; the other tabs cover every route:true panel’s view DURATION instead.'),
    rows != null && rows.length ? div({ style: { padding: '8px 14px 0', display: 'flex', alignItems: 'center', gap: 8 } },
      h(SearchInput, {
        type: 'text', value: search, onChange: e => setSearch(e.target.value),
        placeholder: '🔎 Filter by who, event, panel, or date…',
        style: { flex: '1 1 260px', maxWidth: 320, background: 'var(--surf)', border: '.5px solid var(--bdr)',
          borderRadius: 'var(--r)', color: 'var(--text)', fontSize: '11px', padding: '5px 10px' },
      }),
      q && span({ style: { fontSize: '9.5px', color: 'var(--text3)' } }, filteredRows.length + ' of ' + rows.length)) : null,
    div({ style: { padding: '0 14px 14px' } },
      rows == null ? EmptyNote('Loading…')
        : !rows.length ? EmptyNote('No access events logged yet.')
        : !filteredRows.length ? EmptyNote(`No events match "${search.trim()}".`)
        : h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '11px', marginTop: 8 } },
          h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
            h(SortTh, { label: 'Who', colKey: 'whoLabel', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Event', colKey: 'event_type', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Panel', colKey: 'panelLabel', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'When', colKey: 'created_at', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          )),
          h('tbody', null, ...sorted.map((r, i) => {
            const actor = actors[r.actor_id];
            return tr({ key: r.id, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
              td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } },
                r.whoLabel,
                actor?.role ? span({ style: { marginLeft: 6, fontSize: '9px', color: 'var(--text3)' } }, '(' + actor.role + ')') : null),
              td(tdS, EVENT_LABELS[r.event_type] || r.event_type),
              td(tdS, r.panelLabel || '—'),
              td({ style: { ...tdS, textAlign: 'right', color: 'var(--text3)', fontFamily: 'var(--mono)' } }, fmtWhen(r.created_at)),
            );
          }))
        )));
}

// ── Panels tab — per-panel totals, active/idle split, last-viewed, never-opened ──────────────
function PanelsTab({ sessions, actionSummary }) {
  const [onlyNeverOpened, setOnlyNeverOpened] = useState(false);
  const summary = useMemo(() => buildPanelSummary(sessions, { neverOpenedDays: 30 }), [sessions]);
  const actionByPanel = useMemo(() => Object.fromEntries(actionSummary.map(a => [a.panelId, a])), [actionSummary]);
  const filtered = useMemo(() => onlyNeverOpened ? summary.filter(s => s.neverOpenedRecently) : summary, [summary, onlyNeverOpened]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(filtered, 'totalSeconds', 'desc');
  const neverCount = summary.filter(s => s.neverOpenedRecently).length;

  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      `Every panel in the registry (${summary.length}), cross-joined with real view sessions — a panel with zero views still shows up here as a zero row, not silently absent. `,
      span({ style: { fontWeight: 700, color: 'var(--crit)' } }, neverCount + ' of ' + summary.length + ' have not been opened in the last 30 days.')),
    div({ style: { padding: '8px 14px 0', display: 'flex', alignItems: 'center', gap: 8 } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: '10.5px', color: 'var(--text2)', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: onlyNeverOpened, onChange: e => setOnlyNeverOpened(e.target.checked) }),
        'Show only never-opened-in-30-days')),
    div({ style: { padding: '8px 14px 14px', overflowX: 'auto' } },
      h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11px' } },
        h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
          h(SortTh, { label: 'Panel', colKey: 'label', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Section', colKey: 'section', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Views', colKey: 'sessionCount', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h(SortTh, { label: 'Total time', colKey: 'totalSeconds', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h('th', { style: thS({ textAlign: 'right' }) }, 'Active / Idle / Hidden'),
          h(SortTh, { label: 'Bounces', colKey: 'bounceCount', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h(SortTh, { label: 'Last viewed', colKey: 'lastViewedAt', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h('th', { style: thS({ textAlign: 'right' }) }, 'Action'),
        )),
        h('tbody', null, ...sorted.map((p, i) => {
          const action = actionByPanel[p.panelId];
          return tr({ key: p.panelId, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent', opacity: p.inRegistry ? 1 : 0.6 } },
            td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } }, p.label, !p.inRegistry ? span({ style: { marginLeft: 6, fontSize: '9px', color: 'var(--text3)' } }, '(retired id)') : null),
            td(tdS, p.section || '—'),
            td({ style: { ...tdS, textAlign: 'right' } }, p.sessionCount),
            td({ style: { ...tdS, textAlign: 'right', fontFamily: 'var(--mono)' } }, fmtDur(p.totalSeconds)),
            td({ style: { ...tdS, textAlign: 'right', fontSize: '9.5px', color: 'var(--text3)' } },
              fmtDur(p.activeSeconds) + ' / ' + fmtDur(p.idleSeconds) + ' / ' + fmtDur(p.hiddenSeconds)),
            td({ style: { ...tdS, textAlign: 'right' } }, p.bounceCount || '—'),
            td({ style: { ...tdS, textAlign: 'right' } },
              p.neverOpenedRecently
                ? span({ style: { color: 'var(--crit)', fontWeight: 700 } }, p.lastViewedAt == null ? 'never' : p.daysSinceLastViewed + 'd ago')
                : span({ style: { color: 'var(--text3)' } }, p.daysSinceLastViewed + 'd ago')),
            td({ style: { ...tdS, textAlign: 'right', fontSize: '9.5px' } },
              action ? (action.taken + ' / ' + action.tracked + ' taken') : '—'),
          );
        }))
      )));
}

// ── Bounces tab — sessions under BOUNCE_THRESHOLD_MS, surfaced distinctly ────────────────────
function BouncesTab({ sessions, actors }) {
  const report = useMemo(() => buildBounceReport(sessions), [sessions]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(report.byPanel, 'count', 'desc');
  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      `A "bounce" is a view under 5 seconds — opened and immediately closed. Usually a wrong click or a naming/expectation mismatch, not real disengagement; kept separate from average time on purpose. ${report.rows.length} bounce${report.rows.length === 1 ? '' : 's'} across ${report.byPanel.length} panel${report.byPanel.length === 1 ? '' : 's'}.`),
    div({ style: { padding: '8px 14px 14px' } },
      !report.byPanel.length ? EmptyNote('No bounce visits recorded.')
        : h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '11px' } },
          h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
            h(SortTh, { label: 'Panel', colKey: 'label', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Bounce count', colKey: 'count', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          )),
          h('tbody', null, ...sorted.map((p, i) => tr({ key: p.panelId, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } }, p.label),
            td({ style: { ...tdS, textAlign: 'right' } }, p.count),
          )))
        )));
}

// ── Cadence tab — per (user, panel) repeat-view pattern ──────────────────────────────────────
function CadenceTab({ sessions, actors }) {
  const cadence = useMemo(() => buildUserPanelCadence(sessions, { windowDays: 28 }), [sessions]);
  const rows = useMemo(() => cadence.map(c => {
    const actor = actors[c.actorId];
    return { ...c, whoLabel: actor ? (actor.name || actor.email) : c.actorId, panelLabel: (PANEL_LABELS[c.panelId]) || c.panelId };
  }), [cadence, actors]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(rows, 'distinctDaysInWindow', 'desc');
  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      'How often each person comes back to each panel, over the last 28 calendar days (an approximation of "business days" — this counts distinct CALENDAR days viewed, not a holiday/weekend-aware business-day count). A high distinct-day count is a habitual, load-bearing panel; one or two views ever is curiosity, not reliance.'),
    div({ style: { padding: '8px 14px 14px', overflowX: 'auto' } },
      !rows.length ? EmptyNote('No panel sessions recorded yet.')
        : h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11px' } },
          h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
            h(SortTh, { label: 'Who', colKey: 'whoLabel', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Panel', colKey: 'panelLabel', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Days in last 28', colKey: 'distinctDaysInWindow', sortKey, sortDir, onSort, align: 'right', style: thS() }),
            h(SortTh, { label: 'Total views', colKey: 'totalViews', sortKey, sortDir, onSort, align: 'right', style: thS() }),
            h(SortTh, { label: 'First viewed', colKey: 'firstViewedAt', sortKey, sortDir, onSort, align: 'right', style: thS() }),
            h(SortTh, { label: 'Last viewed', colKey: 'lastViewedAt', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          )),
          h('tbody', null, ...sorted.map((r, i) => tr({ key: r.actorId + '|' + r.panelId, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } }, r.whoLabel),
            td(tdS, r.panelLabel),
            td({ style: { ...tdS, textAlign: 'right', fontWeight: 700, color: r.distinctDaysInWindow >= 10 ? 'var(--good)' : 'var(--text2)' } }, r.distinctDaysInWindow + ' / 28'),
            td({ style: { ...tdS, textAlign: 'right' } }, r.totalViews),
            td({ style: { ...tdS, textAlign: 'right', fontFamily: 'var(--mono)', fontSize: '9.5px', color: 'var(--text3)' } }, fmtWhen(new Date(r.firstViewedAt).toISOString())),
            td({ style: { ...tdS, textAlign: 'right', fontFamily: 'var(--mono)', fontSize: '9.5px', color: 'var(--text3)' } }, fmtWhen(new Date(r.lastViewedAt).toISOString())),
          )))
        )));
}

// ── Roles tab — per-panel view counts by viewer role ──────────────────────────────────────────
function RolesTab({ sessions, actors }) {
  const actorRoleOf = useCallback((actorId) => actors[actorId]?.role || null, [actors]);
  const breakdown = useMemo(() => buildRoleBreakdown(sessions, actorRoleOf), [sessions, actorRoleOf]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(breakdown, 'totalViews', 'desc');
  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      'Who’s actually viewing each panel, by role — a real signal for whether a panel’s targeting/tier-gating matches its real audience (e.g. a panel built for GMs mostly used by DOs).'),
    div({ style: { padding: '8px 14px 14px' } },
      !sorted.length ? EmptyNote('No panel sessions recorded yet.')
        : h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '11px' } },
          h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
            h(SortTh, { label: 'Panel', colKey: 'panelId', sortKey, sortDir, onSort, style: thS() }),
            h(SortTh, { label: 'Total views', colKey: 'totalViews', sortKey, sortDir, onSort, align: 'right', style: thS() }),
            h('th', { style: thS() }, 'By role'),
          )),
          h('tbody', null, ...sorted.map((p, i) => tr({ key: p.panelId, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } }, (PANEL_LABELS[p.panelId]) || p.panelId),
            td({ style: { ...tdS, textAlign: 'right' } }, p.totalViews),
            td(tdS, p.byRole.map(r => {
              const role = getRoleById(r.role);
              return span({ key: r.role, style: { marginRight: 10, fontSize: '10px' } },
                (role?.label || r.role) + ': ', span({ style: { fontWeight: 700, color: 'var(--text)' } }, r.count), ` (${pct(r.count, p.totalViews)}%)`);
            })),
          )))
        )));
}

// ── Effectiveness tab — The Pass decision card, 2026-12-10 ("Panel effectiveness scorecard",
// the owner's own UX-coherence ask, 2026-12-04 strategic review item 2) ─────────────────────────
// Classifies every registry panel via src/engine/panel-effectiveness.js. Deliberately shows the
// insufficient-data count up top rather than hiding it — this table is EXPECTED to read as
// "not enough data yet" for every row until real usage accumulates (see that engine file's
// header for the live measurement that confirmed 0 real rows as of this build), and hiding that
// reality behind a table that LOOKS scored would be worse than showing nothing.
function EffectivenessTab({ sessions }) {
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const rows = useMemo(() => buildPanelEffectiveness(sessions, { neverOpenedDays: 30 }), [sessions]);
  const overview = useMemo(() => buildEffectivenessOverview(rows), [rows]);
  const filtered = useMemo(() => onlyFlagged ? rows.filter(r => r.status === 'attention' || r.status === 'dead-weight') : rows, [rows, onlyFlagged]);
  const { sorted, sortKey, sortDir, onSort } = useSortedRows(filtered, 'sessionCount', 'desc');

  return div(null,
    div({ style: { padding: '8px 14px', fontSize: '10.5px', color: 'var(--text2)', lineHeight: 1.6, borderBottom: '.5px solid var(--bdr)' } },
      `Every panel in the registry (${overview.total}), classified from real view sessions + registry metadata (kind/section) — never from store performance. `,
      overview['insufficient-data'] === overview.total
        ? span({ style: { fontWeight: 700, color: 'var(--text3)' } },
          `All ${overview.total} panels currently read "not enough data" — app_panel_sessions had zero real rows as of this build (the tracker only just shipped). Scores will populate automatically as real usage accumulates; nothing below is a judgment about any panel's quality yet.`)
        : span(null,
          span({ style: { fontWeight: 700, color: 'var(--crit)' } }, overview['dead-weight'] + ' dead-weight'), ', ',
          span({ style: { fontWeight: 700, color: 'var(--warn)' } }, overview.attention + ' need attention'), ', ',
          span({ style: { fontWeight: 700, color: 'var(--good)' } }, overview.healthy + ' healthy'), ', ',
          overview['insufficient-data'] + ' still thin on data.')),
    div({ style: { padding: '8px 14px 0', display: 'flex', alignItems: 'center', gap: 8 } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: '10.5px', color: 'var(--text2)', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: onlyFlagged, onChange: e => setOnlyFlagged(e.target.checked) }),
        'Show only attention / dead-weight')),
    div({ style: { padding: '8px 14px 14px', overflowX: 'auto' } },
      h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11px' } },
        h('thead', null, h('tr', { style: { position: 'sticky', top: 0, background: 'var(--surf2)', zIndex: 2 } },
          h(SortTh, { label: 'Panel', colKey: 'label', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Kind', colKey: 'kind', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Section', colKey: 'section', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Status', colKey: 'status', sortKey, sortDir, onSort, style: thS() }),
          h(SortTh, { label: 'Sessions', colKey: 'sessionCount', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h(SortTh, { label: 'Bounce %', colKey: 'bounceRate', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h(SortTh, { label: 'Engagement %', colKey: 'engagementRatio', sortKey, sortDir, onSort, align: 'right', style: thS() }),
          h('th', { style: thS() }, 'Why'),
        )),
        h('tbody', null, ...sorted.map((p, i) => tr({ key: p.panelId, style: { borderBottom: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
          td({ style: { ...tdS, color: 'var(--text)', fontWeight: 600 } }, p.label),
          td({ style: { ...tdS, fontSize: '9.5px', color: 'var(--text3)' } }, p.kind || '—'),
          td(tdS, p.section || '—'),
          td({ style: { ...tdS, fontWeight: 700, color: STATUS_COLORS[p.status] } }, STATUS_LABELS[p.status] || p.status),
          td({ style: { ...tdS, textAlign: 'right' } }, p.sessionCount),
          td({ style: { ...tdS, textAlign: 'right' } }, p.bounceRate == null ? '—' : Math.round(p.bounceRate * 100) + '%'),
          td({ style: { ...tdS, textAlign: 'right' } }, p.engagementRatio == null ? '—' : Math.round(p.engagementRatio * 100) + '%'),
          td({ style: { ...tdS, fontSize: '9.5px' } }, p.reasons.join('; ') || '—'),
        )))
      )));
}

export function AccessLogPanel({ onClose }) {
  const [tab, setTab] = useState('timeline');
  const [rows, setRows] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [actors, setActors] = useState({}); // id -> {name, email, role}
  const [error, setError] = useState('');
  // Developer, test-account and View-as sessions are excluded by default (usage logging Phase 0).
  const [includeTest, setIncludeTest] = useState(false);

  const load = useCallback(async () => {
    setError('');
    const [logRows, sessionRows, profilesRes] = await Promise.all([
      loadAppAccessLog(500),
      loadAppPanelSessions(5000),
      supabase ? supabase.from('profiles').select('id, name, email, role') : Promise.resolve({ data: [] }),
    ]);
    if (profilesRes?.error) setError('Could not load user names: ' + profilesRes.error.message);
    const actorMap = {};
    for (const p of (profilesRes?.data || [])) actorMap[p.id] = p;
    setActors(actorMap);
    setRows(logRows);
    setSessions(sessionRows);
  }, []);

  useEffect(() => { load(); }, [load]);

  const realRows = useMemo(() => rows == null ? null : filterRealUsage(rows, includeTest), [rows, includeTest]);
  const realSessions = useMemo(() => sessions == null ? null : filterRealUsage(sessions, includeTest), [sessions, includeTest]);
  const hiddenCount = (rows && realRows ? rows.length - realRows.length : 0) + (sessions && realSessions ? sessions.length - realSessions.length : 0);
  const actionSummary = useMemo(() => buildActionTakenSummary(realSessions || []), [realSessions]);

  return div({ style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    h(TabStrip, { tab, setTab }),
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px', fontSize: '11px', color: 'var(--text3)' } },
      h('button', { 'data-testid': 'include-test-toggle', role: 'switch', 'aria-checked': includeTest, onClick: () => setIncludeTest(v => !v),
        style: { cursor: 'pointer', fontSize: '11px', padding: '2px 10px', borderRadius: 999, border: '1px solid var(--bdr2)', background: includeTest ? 'var(--accent)' : 'var(--surf2)', color: includeTest ? '#000' : 'var(--text2)' } },
        includeTest ? 'Including dev / test / View as' : 'Real users only'),
      includeTest ? 'Developer, test-account and View as sessions are included.' : `${hiddenCount} developer/test/View as rows hidden.`),
    error && div({ style: { padding: '8px 14px', color: 'var(--crit)', fontSize: '11px' } }, error),
    div({ style: { flex: 1, overflowY: 'auto' } },
      (rows == null || sessions == null)
        ? EmptyNote('Loading…')
        : tab === 'timeline' ? h(TimelineTab, { rows: realRows, actors })
        : tab === 'panels'   ? h(PanelsTab, { sessions: realSessions, actionSummary })
        : tab === 'bounces'  ? h(BouncesTab, { sessions: realSessions, actors })
        : tab === 'cadence'  ? h(CadenceTab, { sessions: realSessions, actors })
        : tab === 'roles'    ? h(RolesTab, { sessions: realSessions, actors })
        : tab === 'effectiveness' ? h(EffectivenessTab, { sessions: realSessions })
        : null));
}
