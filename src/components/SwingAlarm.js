// @ts-nocheck
// ── Swing alarm ──────────────────────────────────────────────────────────────
// Notes 58 #4, the surface half. The owner's requirement: a large one-directional swing
// in sales or guest counts must light up the app, with "no reason it is not surfaced and
// made aware," and a click acknowledgement so it cannot be scrolled past.
//
// Two surfaces, deliberately:
//   · a persistent BAR at the top of the app for anything unacknowledged. Watch-level
//     swings live here quietly.
//   · a MODAL for critical swings, which cannot be dismissed by clicking away or by
//     pressing Escape. Acknowledging is the only exit, and it records who and when.
//
// The modal is the one place in Meridian that deliberately ignores the universal Escape
// hatch (App.js v4.215). That hatch exists so a stuck panel always has a way out; this
// is not stuck, it is waiting for a decision the owner explicitly asked to be forced.
// It shows one store at a time so acknowledging is a considered act per store rather
// than one dismissal that clears everything.

import * as React from 'react';
import { KIND_LABEL } from '../engine/swing-detect.js';
import { ackKey, swingWindowAgeDays, SWING_MAX_WINDOW_AGE_DAYS } from '../engine/swing-feed.js';
import { contextSummary, aiScourForSwing } from '../engine/swing-context.js';
import { canSeePipelineDetail } from '../engine/permissions.js';
import { AlertBanner, StatusPill } from './PersonBadge.js';

const metricRow = (m) => span({ key: m.key, style: { fontSize: 11.5, color: 'var(--text2,#9aa4b2)', padding: '3px 0', lineHeight: 1.45, display: 'block' } },
  span({ style: { color: 'var(--text,#e8eaed)', fontWeight: 600 } }, m.label + ': '),
  m.beforeFmt, ' → ',
  span({ style: { color: m.worse ? '#ef4444' : 'var(--text,#e8eaed)', fontWeight: 700 } }, m.duringFmt),
  span({ style: { color: 'var(--text3,#6b7280)', marginLeft: 6, fontSize: 10 } }, '(prior window → during)'));

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

const money = (n) => Math.round(Math.abs(n || 0)).toLocaleString('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const pct = (n) => `${n >= 0 ? '+' : ''}${(n || 0).toFixed(1)}%`;

/** The blocking modal for a single critical swing. */
function CriticalSwing({ item, onAck, onOpenStore, context = [], metricContext = [] }) {
  const s = item.swing || {};
  const down = s.direction === 'down';
  const col = down ? '#ef4444' : '#10b981';

  // Notes 58 #4's 4th requirement ("use AI to scour for anything missed") — on demand only,
  // since it's a real API call, not fired automatically for every swing. Reset per mount:
  // SwingAlarm below gives this component a fresh `key` per swing item, so switching stores
  // never carries a stale AI result over.
  const [aiResult, setAiResult] = React.useState({ loading: false, text: '', error: null });

  return div({
    style: {
      position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(0,0,0,.86)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    },
    // No onClick handler — clicking the backdrop must NOT dismiss this.
  },
    div({ style: {
      width: '100%', maxWidth: 560, background: 'var(--surf,#151821)', borderRadius: 14,
      border: `1px solid ${col}`, boxShadow: `0 24px 70px rgba(0,0,0,.7), 0 0 0 1px ${col}33`,
      overflow: 'hidden',
    } },
      div({ style: { padding: '14px 20px', background: `${col}1f`, borderBottom: `.5px solid ${col}55`,
                     display: 'flex', alignItems: 'center', gap: 10 } },
        span({ style: { fontSize: 22 } }, item.icon || '📉'),
        div({ style: { flex: 1 } },
          div({ style: { fontSize: 10, fontWeight: 800, letterSpacing: '.08em', color: col, textTransform: 'uppercase' } },
            down ? 'Critical — sustained decline' : 'Critical — sustained swing'),
          div({ style: { fontSize: 15, fontWeight: 800, color: 'var(--text,#e8eaed)', marginTop: 2 } }, item.title))),

      div({ style: { padding: '18px 20px' } },
        div({ style: { display: 'flex', gap: 22, marginBottom: 14 } },
          div(null,
            div({ style: { fontSize: 28, fontWeight: 800, color: col, lineHeight: 1 } }, pct(s.pct)),
            div({ style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', marginTop: 3 } }, 'sales vs LY')),
          s.guestPct != null ? div(null,
            div({ style: { fontSize: 28, fontWeight: 800, color: col, lineHeight: 1 } }, pct(s.guestPct)),
            div({ style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', marginTop: 3 } }, 'guest count')) : null,
          div(null,
            div({ style: { fontSize: 28, fontWeight: 800, color: 'var(--text,#e8eaed)', lineHeight: 1 } }, money(s.dollars)),
            div({ style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', marginTop: 3 } }, 'behind LY'))),

        div({ style: { fontSize: 12, color: 'var(--text2,#9aa4b2)', lineHeight: 1.55, marginBottom: 6 } },
          `${s.run} consecutive weeks · ${s.from} → ${s.to}`),
        // The first-pass diagnosis the owner asked for: operational or otherwise.
        div({ style: { fontSize: 12, color: 'var(--text,#e8eaed)', lineHeight: 1.55, padding: '9px 12px',
                       background: 'var(--surf2,#0f1117)', borderRadius: 8, border: '.5px solid var(--bdr,#2a2f3a)' } },
          span({ style: { fontWeight: 700 } }, 'What this looks like: '),
          KIND_LABEL[s.kind] || ''),

        // Local context. Deliberately headed "worth checking" and never "why this
        // happened" — roadworks and a sales drop in the same month is a coincidence
        // until somebody checks. The engine ranks candidates; it does not establish cause.
        context.length ? div({ style: { marginTop: 10 } },
          div({ style: { fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--text3,#6b7280)', marginBottom: 5 } },
            'Worth checking — ' + (contextSummary(context) || 'local news around this window')),
          ...context.slice(0, 3).map((n, i) => div({ key: i, style: { fontSize: 11.5, color: 'var(--text2,#9aa4b2)', padding: '3px 0', lineHeight: 1.45 } },
            n.url
              ? h('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--text,#e8eaed)', textDecoration: 'none' } }, n.title)
              : span({ style: { color: 'var(--text,#e8eaed)' } }, n.title),
            span({ style: { color: 'var(--text3,#6b7280)', marginLeft: 6, fontSize: 10 } }, '· ' + n.whenRelative)))) : null,

        // The store's own other operational metrics during the window, same "worth checking"
        // framing as the news section above — a metric moving alongside the sales swing is a
        // candidate to look at, not an explanation.
        metricContext.length ? div({ style: { marginTop: 10 } },
          div({ style: { fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--text3,#6b7280)', marginBottom: 5 } },
            'Worth checking — this store\'s own metrics'),
          ...metricContext.map(metricRow)) : null,

        // AI scour — the one requirement the engine comments flagged as not yet wired.
        // Same "candidates, never cause" framing as the two sections above.
        div({ style: { marginTop: 10, paddingTop: 10, borderTop: '.5px solid var(--bdr,#2a2f3a)' } },
          !aiResult.loading && !aiResult.text && !aiResult.error ? h('button', {
            onClick: () => aiScourForSwing(item, { context, metricContext }, setAiResult),
            style: { background: 'rgba(99,102,241,.15)', border: '1px solid rgba(99,102,241,.4)',
                     borderRadius: 7, color: '#a5b4fc', padding: '6px 12px', cursor: 'pointer', fontSize: 11.5, fontWeight: 600 },
          }, '🤖 AI Scour — anything else that could explain this?') : null,
          aiResult.loading ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#a5b4fc' } },
            span(null, 'Searching for what the local-news and metric checks could have missed…')) : null,
          aiResult.text ? div(null,
            div({ style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 } },
              span({ style: { fontSize: 10.5, fontWeight: 700, color: '#a5b4fc', textTransform: 'uppercase', letterSpacing: '.05em' } }, '🤖 AI scour'),
              h('button', {
                onClick: () => setAiResult({ loading: false, text: '', error: null }),
                style: { background: 'none', border: 'none', color: 'var(--text3,#6b7280)', fontSize: 11, cursor: 'pointer', marginLeft: 'auto' },
              }, '× clear')),
            div({ style: { fontSize: 11.5, color: 'var(--text2,#9aa4b2)', lineHeight: 1.55, whiteSpace: 'pre-line',
                           background: 'rgba(99,102,241,.07)', border: '.5px solid rgba(99,102,241,.2)', borderRadius: 8, padding: '8px 10px' } },
              aiResult.text)) : null,
          aiResult.error ? div({ style: { fontSize: 11.5, color: '#ef4444', lineHeight: 1.5 } }, aiResult.error) : null)),

      div({ style: { padding: '12px 20px', borderTop: '.5px solid var(--bdr,#2a2f3a)',
                     display: 'flex', gap: 8, alignItems: 'center' } },
        h('button', {
          onClick: () => onOpenStore && onOpenStore(item.loc),
          style: { background: 'none', border: '1px solid var(--bdr2,#3a4050)', borderRadius: 7,
                   color: 'var(--text2,#9aa4b2)', padding: '7px 12px', cursor: 'pointer', fontSize: 12 },
        }, 'Open store →'),
        div({ style: { flex: 1 } }),
        h('button', {
          onClick: () => onAck(item),
          style: { background: col, border: 'none', borderRadius: 7, color: '#0b0d12',
                   padding: '8px 16px', cursor: 'pointer', fontSize: 12, fontWeight: 800 },
        }, 'Acknowledge'))));
}

const _fmtFreshDate = (d) => d instanceof Date
  ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  : '';

// Quiet indicator for staleness that's a known, already-acknowledged standing condition (the dar
// stream's QSR_COMPLIANCE_PAUSE) rather than a new, unexplained problem — owner, live, 2026-12-13,
// looking at this exact banner: "we need to account for the fact that will remain that way until
// and if i can resolve auto pulls from qsrsoft. until then, no need to show that constantly."
// This does NOT turn the staleness check off — it still runs, still has a real verdict, still
// shows SOMETHING — it just downshifts from a full-width shouting banner to a small badge, since
// a standing, already-known condition is not an alert. Muted tone (not warn/crit): this is a
// statement of fact ("here's why it's old"), not a severity escalation. StatusPill, not a new
// one-off badge — PersonBadge.js's own shared primitive, per CLAUDE.md's "check PersonBadge.js
// before writing new avatar/pill markup."
//
// `inline` (header-condensing pass, 2026-12-13 — owner, live, looking at the stacked DAR-paused
// row sitting directly above the Swing Watch banner: "let's condense the title bar area and buy
// back some real estate. A lot of wasted space in prime location.") -- when a Swing Watch banner
// is already on screen, this quiet badge has nowhere left to earn its own full-width row: both
// are "data freshness / worth a glance" topics, so SwingAlarm below embeds this SAME pill as an
// extra right-aligned child of that banner's row instead of stacking a second row above it.
// `inline:true` returns just the bare StatusPill (no wrapping flex row / background / padding) so
// the CALLER's own flex row lays it out; every existing caller (SwingFreshnessBanner just below,
// used for the alone/no-pending-swing case and the critical-modal case) omits it and keeps
// getting the original full-width row, unchanged.
function SwingFreshnessBadge({ freshness, inline = false }) {
  const dateStr = _fmtFreshDate(freshness.latestDate);
  const pill = h(StatusPill, {
    tone: 'muted', icon: 'clock',
    label: `DAR paused — data as of ${dateStr}`,
    title: `Swing Alarm's underlying sales data (qsrActSummaryRows) last advanced on ${dateStr}, `
      + `${freshness.staleDays} day${freshness.staleDays === 1 ? '' : 's'} ago. This is the `
      + `already-known standing condition${freshness.pausedReason ? ' (' + freshness.pausedReason + ')' : ''}, `
      + `not a new problem — the alarm keeps showing the most recent complete week it has.`,
  });
  if (inline) return pill;
  return div({ style: { display: 'flex', justifyContent: 'flex-end', padding: '3px 12px 0', background: 'var(--surf)' } }, pill);
}

// Staleness banner for the alarm's own underlying feed (Wren's finding #1, 2026-12-12 —
// memory/finding-dar-pause-ripple-audit-2026-12-12.md). Pure observability: this does not
// change what the alarm reads, it only says out loud when the rows it's already reading
// haven't advanced in a while, same "as of"/fallback-warning convention at-a-glance.js's
// `_spanTag` already uses (amber, italic, a tooltip with the full explanation) so this reads
// as the same kind of note a Meridian user has already seen elsewhere, not a new idiom.
//
// Daybreak alert-banner pass (2026-12-13) — reserve THIS loud, full-width, solid-fill banner for
// staleness that is NOT already explained by a flagged stream pause (a genuine new problem); a
// staleness verdict the pause already explains gets the quiet badge above instead. See
// `swingFeedFreshness`'s own `explainedByPause` comment (swing-feed.js) for how that's decided.
function SwingFreshnessBanner({ freshness, userRole, isDeveloper }) {
  if (!freshness || freshness.severity === 'ok') return null;
  if (freshness.explainedByPause) return h(SwingFreshnessBadge, { freshness });
  const dateStr = _fmtFreshDate(freshness.latestDate);
  const crit = freshness.severity === 'crit';
  const headline = crit
    ? `🧊 Swing Alarm data frozen since ${dateStr}`
    : `⚠ Swing Alarm data last updated ${dateStr}`;
  const detail = crit
    ? `may be missing swings since then — nothing newer than ${dateStr} has been checked`
    : 'may be missing events since then';
  // End-user-facing gate (owner report, live, 2026-12-13): the headline/detail above are
  // already plain restaurant language and stay visible to everyone. Only this tooltip names a
  // raw internal field/table name (qsrActSummaryRows) -- that half is admin/developer-only
  // (canSeePipelineDetail, engine/permissions.js); everyone else gets the same plain-English
  // "as of" wording with the technical name left out.
  const plainTitle = `This alarm's sales data last advanced on ${dateStr}, `
      + `${freshness.staleDays} day${freshness.staleDays === 1 ? '' : 's'} ago. It keeps `
      + `showing the most recent complete week it has — it cannot see anything that happened `
      + `after ${dateStr}.`;
  const devTitle = `Swing Alarm's underlying sales data (qsrActSummaryRows) last advanced on ${dateStr}, `
      + `${freshness.staleDays} day${freshness.staleDays === 1 ? '' : 's'} ago. The alarm keeps `
      + `showing the most recent complete week it has — it cannot see anything that happened `
      + `after ${dateStr}.`;
  return h(AlertBanner, {
    tone: crit ? 'crit' : 'warn', label: headline,
    title: canSeePipelineDetail(userRole, isDeveloper) ? devTitle : plainTitle,
  },
    span(null, '— ' + detail));
}

/**
 * Top-level alarm. Renders a modal for the first unacknowledged critical swing and a
 * bar for everything else outstanding.
 *
 * props: { items, acks, onAck(item), onOpenStore(loc), onOpenPanel(), freshness, noCurrentWindow }
 * `freshness` (optional): swingFeedFreshness()'s return — { latestDate, staleDays, severity }
 * — rendered as a standing banner whenever the alarm's own underlying rows are stale, visible
 * whether or not there happen to be any pending swing items right now.
 */
export function SwingAlarm({ items = [], acks = {}, onAck, onOpenStore, onOpenPanel, contextFor = null, metricContextFor = null, freshness = null, userRole = null, isDeveloper = false, noCurrentWindow = false }) {
  const staleBanner = h(SwingFreshnessBanner, { freshness, userRole, isDeveloper });
  const pending = (items || []).filter(i => !acks || !acks[ackKey(i)]);
  const crits = pending.filter(i => i.requiresAck);
  const rest = pending.filter(i => !i.requiresAck);

  // One at a time — acknowledging should be a decision per store, not a bulk dismissal.
  if (crits.length) {
    return h(React.Fragment, null,
      staleBanner,
      h(CriticalSwing, { item: crits[0], onAck, onOpenStore,
        context: contextFor ? contextFor(crits[0]) : [],
        metricContext: metricContextFor ? metricContextFor(crits[0]) : [] }),
      crits.length > 1
        ? div({ style: { position: 'fixed', bottom: 'calc(18px + env(safe-area-inset-bottom,0px))', left: '50%', transform: 'translateX(-50%)',
                         zIndex: 9001, fontSize: 11, color: '#fca5a5', fontFamily: 'var(--mono)' } },
            `${crits.length - 1} more store${crits.length > 2 ? 's' : ''} awaiting acknowledgement`)
        : null);
  }

  // Silent-hide fix (2026-12-16): buildSwingFeedFromDs hides the banner when no store has a recent run of full
  // weeks with last-year numbers to judge, and the DAR-paused pill only shows when freshness is not ok -- so
  // an empty alarm could not tell "all quiet" from "cannot tell". Say so, small and muted, never a banner.
  if (!rest.length) {
    return noCurrentWindow
      ? h(React.Fragment, null, staleBanner,
          div({ 'data-testid': 'swing-no-window', style: { padding: '3px 12px', fontSize: 11, lineHeight: 1.4,
                         color: 'var(--text3,#6b7280)', background: 'var(--surf)' },
                title: 'Momentum Watch compares each full week to the same days last year. Until a recent week has last-year numbers for every day, it has nothing current to judge.' },
            'Momentum Watch: no full recent week with last-year numbers to compare yet, so it is not checking the latest days.'))
      : staleBanner;
  }

  // NOTE (item 2, UI/UX review 2026-12-15): the review also asked to hide this banner
  // entirely once its underlying data is >7 days old. That's deliberately NOT done here —
  // `dispatch-header-condense-2026-12-13.test.js` already pins the opposite, owner-directed
  // behaviour for the exact case that would trigger (staleDays well past 7, explainedByPause
  // true): keep Momentum Watch showing, merged with a quiet "DAR paused" pill, rather than
  // disappearing (the header-condense pass, same day). Hiding it outright would silently
  // undo that. This is explicitly Wren's parallel dispatch's territory (staleness-hiding
  // logic for stale paused-source data shown as live) — coordinate there instead of
  // duplicating/conflicting with it here. What IS fixed in this file: the sentence/icon
  // sign bug below, which is wrong regardless of how fresh or stale the data is.

  // Header-condensing pass (2026-12-13) — a pause-explained staleness verdict no longer gets its
  // own stacked row here: it rides inside THIS banner's own row as an extra right-aligned pill
  // (see SwingFreshnessBadge's `inline` doc comment above). An staleness verdict that is NOT
  // pause-explained (a genuine new problem, not the standing QSRSoft pause) still gets its own
  // full loud banner, stacked above this one, same as before -- two real alerts on two different
  // topics both still get full-width attention; only the quiet "FYI, already-known" case merges.
  const inlineFreshBadge = freshness && freshness.severity !== 'ok' && freshness.explainedByPause
    ? h(SwingFreshnessBadge, { freshness, inline: true })
    : null;
  const loudFreshBanner = freshness && freshness.severity !== 'ok' && !freshness.explainedByPause
    ? staleBanner
    : null;

  const worst = rest[0];
  // Icon must match the WORST item's actual direction — this used to be a hardcoded 📉
  // regardless of sign, so a banner headlining a sales/guest GAIN (e.g. Pauls Valley
  // +22.1%/+16%, item 2, UI/UX review 2026-12-15) still showed a falling-icon. `swingItem`
  // already sets `icon` correctly per-item (📈 up / 📉 down) — reuse it instead of a literal.
  const dirIcon = worst.icon || (worst.swing && worst.swing.direction === 'up' ? '📈' : '📉');
  // Date range for the worst item's run, so the banner states WHEN the swing it's reporting
  // happened instead of reading as live/today's data (same review finding).
  const fmtShort = (iso) => {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  // Defense in depth (owner report 2026-12-16, "the momentum watch is not current. list Nov 10-17"):
  // buildSwingFeedFromDs already refuses to emit a window older than SWING_MAX_WINDOW_AGE_DAYS, but
  // this component is the one place that knows what it is about to put on screen -- if a caller
  // ever hands it an older window (a different feed, a stale cache), the banner SAYS how old the
  // window is and greys out instead of reading as live.
  const windowAge = worst.swing && worst.swing.to ? swingWindowAgeDays(worst.swing.to) : null;
  const windowStale = windowAge != null && windowAge > SWING_MAX_WINDOW_AGE_DAYS;
  const rangeTxt = (worst.swing && worst.swing.from && worst.swing.to
    ? ` (${fmtShort(worst.swing.from)}–${fmtShort(worst.swing.to)})` : '')
    + (windowStale ? ` — window ended ${windowAge} days ago, not current` : '');
  // 2026-12-15 (dispatch, production data check, owner report: the banner "still headlines a
  // 4-week-old alert ... with contradictory wording"). These items are built from
  // ds.qsrActSummaryRows, which froze on 2026-11-17 (QSR compliance pause) — buildSwingFeed has
  // no staleness awareness of its own, so once the feed stops moving it keeps re-detecting and
  // re-displaying the SAME swing, forever, with no visual difference from a fresh one. The
  // SwingFreshnessBanner/Badge above already measures and explains this — but only as a
  // SEPARATE row; the loud warn-tone "📉 MOMENTUM WATCH" bar itself was untouched by it. Once the
  // feed is frozen badly enough to be 'crit' (same threshold the freshness banner itself already
  // uses), grey this bar out (tone 'muted', same treatment the freshness badge uses) and say so
  // in both the label and the title, rather than headlining a month-old swing with the same
  // visual weight as a brand-new one.
  const feedFrozen = freshness && freshness.severity === 'crit';
  // Daybreak alert-banner pass (2026-12-13) — same solid-fill AlertBanner as the staleness
  // banner above, replacing the old `rgba(245,158,11,.13)` pastel bar (the exact look the owner
  // flagged live, in this same screenshot, as needing the crisp/Daybreak treatment).
  // Relabeled "Swing Watch" -> "Momentum Watch" (owner, live, 2026-12-13) -- on-screen label only;
  // "Swing Alarm"/`SwingAlarm` (the component name, the staleness-banner headlines just above, and
  // the critical-swing modal's own copy) is left exactly as-is -- the owner named this one label,
  // not the other, and they are two different states of the same feature (an active swing vs. a
  // stale/frozen feed), not guaranteed to be the same rename.
  return h(React.Fragment, null,
    loudFreshBanner,
    h(AlertBanner, {
      tone: feedFrozen || windowStale ? 'muted' : 'warn',
      label: feedFrozen ? `${dirIcon} MOMENTUM WATCH (frozen data)` : windowStale ? `${dirIcon} MOMENTUM WATCH (old window)` : `${dirIcon} MOMENTUM WATCH`,
      onClick: () => onOpenPanel && onOpenPanel(),
      title: (feedFrozen
        ? `This data hasn't advanced since the underlying feed froze — not a new finding. `
        : '') + rest.map(i => `${i.title} — ${i.detail}`).join('\n'),
    },
      span({ style: { flex: '1 1 240px', minWidth: 0 } }, (rest.length === 1
        ? worst.title
        : `${rest.length} stores moving sharply vs LY — worst: ${worst.title}`) + rangeTxt),
      inlineFreshBadge,
      onOpenPanel && span({ style: { opacity: .85, flexShrink: 0 } }, 'view →')));
}
