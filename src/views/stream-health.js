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
import { healthColor, healthLabel } from '../engine/supabase-health.js';
import { triggerSync, loadClaudeDataHealthRows } from '../lib/supabase.js';
import { lastBusinessDays, morningCheckLine } from '../engine/data-health-badge.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

// STREAMS key -> trigger-dar-sync Edge Function workflow key, for every stream with a genuine
// on-demand dispatch path today. A key absent from this map has NO Edge Function entry at all
// — the row shows its paused reason (if any) instead of a button, rather than a button that
// would 400 against an unknown workflow key.
export const DISPATCH_WF = {
  // dar/fob/ebos/securityEvents were removed 2026-12-17: their QSRSoft login pulls are archived
  // (archive/qsrsoft-login-pulls/) and trigger-dar-sync no longer has entries for them (#2551).
  // onHand/variance KEEP a button: it dispatches qsrsoft-email-parse.yml (not the archived pull),
  // which re-parses on-hand/variance files dropped in the watched folder.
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
// Empty since 2026-12-17: the four streams that used to carry a disabled-button reason here
// (dar/fob/ebos/securityEvents) are retired and have no button at all now (see DISPATCH_WF).
export const DISPATCH_DISABLED_REASON = {};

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

// "Ngo how long ago" for the Supabase-reachability heartbeat's own checked_at — a much finer
// grain than ageLabel() above (minutes, not days), since this check runs every ~30 min, not
// daily. Deliberately a SEPARATE function from ageLabel(), not a shared one, because the two
// read different shapes of input (a STREAMS freshness entry vs. a plain ISO timestamp) and
// exist to answer different questions (data current? vs. database reachable?) — see this
// file's supabase-health.js import comment and memory/finding-supabase-spend-cap-outage-and-
// resilience-2026-12-11.md for why the two are never merged.
export function healthAgeText(checkedAt) {
  if (!checkedAt) return null;
  const ms = Date.now() - new Date(checkedAt).getTime();
  if (!Number.isFinite(ms)) return null;
  const mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 1) return 'moments ago';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// The checker itself runs every ~30 min (supabase-health-check.yml). A heartbeat row older
// than this is itself a warning sign independent of its stored `status` — either the scheduled
// workflow stopped firing, or (the exact 2026-12-11 shape) a real outage kept it from writing
// its own result. 90 min = 3x the cadence, the same 1x-cadence-plus-grace shape stream-
// freshness.js's WARN_GRACE_HOURS uses, loosened slightly for GitHub Actions' own best-effort
// scheduling jitter (see scheduled-pull-watchdog.yml's header on dropped cron triggers).
const HEALTH_STALE_MINUTES = 90;

function DbReachabilityBanner({ health }) {
  if (!health) {
    return div({
      style: {
        padding: '8px 10px', borderRadius: 8, border: '.5px solid var(--bdr)',
        background: 'var(--surf2)', fontSize: '10px', color: 'var(--text3)',
      },
    }, '⬤ Database reachability: not checked yet this session.');
  }
  const color = healthColor(health.status);
  const label = healthLabel(health.status);
  const ageText = healthAgeText(health.checkedAt);
  const ms = Date.now() - new Date(health.checkedAt).getTime();
  const heartbeatStale = Number.isFinite(ms) && ms / 60000 > HEALTH_STALE_MINUTES;
  return div({
    'data-health-status': health.status,
    style: {
      padding: '8px 10px', borderRadius: 8, border: `.5px solid ${color}55`,
      background: `${color}14`, fontSize: '10px', color: 'var(--text)',
      display: 'flex', flexDirection: 'column', gap: 3,
    },
  },
    div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
      span({ style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 } }),
      span({ style: { fontWeight: 700 } }, `Database: ${label}`),
      health.latencyMs != null && span({ style: { color: 'var(--text3)' } }, `· responded in ${health.latencyMs}ms`),
      ageText && span({ style: { color: 'var(--text3)' } }, `· checked ${ageText}`),
    ),
    health.status === 'unreachable' && health.error &&
      div({ style: { fontSize: '9px', color: 'var(--text3)' } }, health.error),
    heartbeatStale &&
      div({ style: { fontSize: '9px', color: '#f59e0b' } },
        `⚠ Last checked ${ageText} — the checker runs every ~30 min, so this is overdue. It may not be running, or (same symptom as 2026-12-11) a real outage is also blocking the check's own write-back.`),
  );
}

function severityLabel(sev, retired) {
  if (retired) return 'RETIRED';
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
        sev ? severityLabel(sev, s.retired) : '—'),
    ),
    div({ style: { flex: '1 1 260px', minWidth: 200 } },
      div({ style: { fontWeight: 700, fontSize: '11px', color: 'var(--text)' } }, s.label),
      s.what && div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: 1, lineHeight: 1.35 } }, s.what),
      // `caveat` (2026-12-15, dispatch — production data check) -- a known accuracy gap against
      // the stream's own real-world comparison basis, not a staleness issue (staleness already
      // has its own dot/label). Deliberately a SEPARATE, visibly-amber line, never silently
      // folded into `what`'s neutral description -- see stream-freshness.js's lifelenzDar entry
      // for why this exists and what was actually measured.
      // Retired (2026-12-17): a deliberate end-of-life, not an outage -- say so on the row itself.
      s.retired && div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: 2, lineHeight: 1.35, fontStyle: 'italic' } },
        s.pausedReason + '. Data stays at its last pull; the app\'s existing fallbacks (emailed reports, manual upload, LifeLenz, the MCP pull) keep feeding every panel.'),
      s.caveat && div({ style: { fontSize: '9px', color: 'var(--warn,#f59e0b)', marginTop: 2, lineHeight: 1.35, fontWeight: 600 } }, '⚠ ' + s.caveat),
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
          ? span({ style: { fontSize: '7.5px', fontWeight: 700, color: '#94a3b8', cursor: 'help' }, title: s.pausedReason }, s.retired ? 'Retired — no refresh' : '⏸ no refresh')
          : null),
      note && note.key === s.key &&
        div({ style: { fontSize: '8px', marginTop: 4, maxWidth: 220, color: note.err ? '#ef4444' : '#10b981', whiteSpace: 'normal' } }, note.msg),
    ),
  );
}

// Admin/owner-only: how often Claude's morning data check has actually run. This is also the
// mechanism that resurfaces the parked Claude integration cards (owner: "parked somewhere that it
// will resurface when the time is right") -- at 14 of 14 it names them.
function MorningCheckLine() {
  const [rows, setRows] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const since = lastBusinessDays(new Date(), 14).slice(-1)[0];
    Promise.resolve(loadClaudeDataHealthRows(since)).then(r => { if (live) setRows(Array.isArray(r) ? r : []); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);
  if (!rows) return null;
  const line = morningCheckLine(rows);
  return div({ 'data-morning-check': line.n, style: { fontSize: '10px', color: 'var(--text2)', display: 'flex', flexDirection: 'column', gap: 2 } },
    div(null, line.text),
    line.parked && div({ 'data-parked-cards': true, style: { fontWeight: 700, color: 'var(--text)' } }, line.parked));
}

export function StreamHealthPanel({ ds, role, onClose }) {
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
  const retiredCount = STREAMS.filter(s => s.retired).length;
  const pausedCount = STREAMS.filter(s => s.paused && !s.retired && !DISPATCH_WF[s.key]).length;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    // Database reachability — deliberately its own banner, visually separate from the
    // per-stream rows below, so "is Supabase itself up" is never mistaken for "is this one
    // data stream fresh." See src/engine/supabase-health.js and memory/finding-supabase-
    // spend-cap-outage-and-resilience-2026-12-11.md.
    h(DbReachabilityBanner, { health: ds?.supabaseHealth || null }),
    (role === 'admin' || role === 'owner') && h(MorningCheckLine),
    div({ style: { fontSize: '10px', color: 'var(--text3)' } },
      `${STREAMS.length} data streams tracked · ${critCount} stale · ${warnCount} aging · ${retiredCount} retired (QSRSoft login pulls stopped per QSRSoft's security notice, 2026-12-17)${pausedCount ? ` · ${pausedCount} paused` : ''}.`),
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
