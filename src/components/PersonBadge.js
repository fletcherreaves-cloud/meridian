// @ts-nocheck
// ── Shared person-row UI: avatar circle + status pill ───────────────────────────────────────
// Extracted 2026-12-06 from the Time Off panel's visual-design pass (owner decision, same day:
// "I really like the mockup look... ok to adopt everywhere... a refreshing and professional
// look that meets pretty much all of my hopes and asks"). This is the reusable form of that
// language -- a new panel, or an existing one being touched, should import these rather than
// re-deriving its own avatar/pill markup. See memory/plan-visual-design-language-2026-12-06.md
// for the full decision and what it does and doesn't mandate (NOT a retrofit of every existing
// panel in one pass).
//
// Avatar follows the EXACT same role-colored-circle-with-initials convention src/views/admin.js's
// real (already-shipped) Users tab already uses for its own user rows -- this generalizes that,
// it doesn't invent a new visual idiom from the mockup alone.
import * as React from 'react';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

export function initialsOf(name) {
  return (name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase() || '?';
}

// `color` is a hex/CSS color string (e.g. a role's DEFAULT_ROLES.color) -- callers own the color
// lookup; this component has no opinion on what a color means, only how to render one.
export function Avatar({ name, color, size = 32 }) {
  return div({ style: {
    width: size, height: size, borderRadius: '50%', flexShrink: 0, background: color || '#64748b',
    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.round(size * 0.36), fontWeight: 700, color: '#000',
  } }, initialsOf(name));
}

// Solid-fill pair (Daybreak pass, 2026-12-10 — owner go-ahead on the "Pastel vs Pop" mockup
// comparison: "Pop, all day. Looks great"). Was pale colored-text-on-`--surf3` before; now a
// real filled chip, same move `--crit-fill`/`badge-crit` already made for the same reason a month
// earlier (2026-11-09 "Today vs Bolder" study). Each tone's BG is a fixed, theme-independent
// `-fill` token (meridian.css), never the theme's own `--good`/`--warn`/`--text3` directly — see
// that file's long comment next to `--good-fill` for why: those vary per theme (Daybreak's own
// light mode, now the DEFAULT theme, darkens `--good`/`--warn` for text/border use in a way that
// fails AA contrast as a fill background), and StatusPill renders in all 10 real
// html[data-theme][data-mode] blocks, not just the one being looked at. FG is each fill's matching
// `--on-*-fill` token, picked per-tone for real contrast (measured, not assumed) rather than one
// color for all four: #06231a on good-fill = 6.55:1, #1a1200 on warn-fill = 8.65:1, white on
// crit-fill = 4.70:1 (pre-existing), white on muted-fill = 4.76:1 — all comfortably clear of the
// 4.5:1 AA floor for this size text, and none of the four depends on which theme is active.
const STATUS_PILL_FILLS = { good: 'var(--good-fill)', warn: 'var(--warn-fill)', crit: 'var(--crit-fill)', muted: 'var(--muted-fill)' };
const STATUS_PILL_TEXT = { good: 'var(--on-good-fill)', warn: 'var(--on-gold-fill)', crit: 'var(--on-crit-fill)', muted: 'var(--on-muted-fill)' };

// Exported (2026-12-13, Daybreak alert-banner/heatmap pass) so a status GRID/CELL -- not just
// StatusPill's own pill shape -- can use the identical good/warn/crit/muted fill+text pair
// instead of re-deriving it. First real consumers: patch-heatmap.js's store/patch grid cells and
// smg-voice.js's Daypart/Performance tables, both converted off a hand-rolled alpha-tint
// (`color + '18'`/`'22'`) onto this. Same "check whether a helper exists before writing one" rule
// this file's own header already states for avatar/pill markup, extended to status-colored cells.
export function statusFill(tone) {
  return { bg: STATUS_PILL_FILLS[tone] || STATUS_PILL_FILLS.muted, fg: STATUS_PILL_TEXT[tone] || STATUS_PILL_TEXT.muted };
}

// Inline glyphs matching the mockup's own icon+pill pattern exactly (checkmark/clock/x), read
// directly off its real markup rather than guessed -- no new dependency, same `currentColor`
// trick the rest of this file's icon-ish glyphs (StepCircle's checkmark, IconButton) already use
// so the glyph always matches the pill's own tone color with zero extra color plumbing.
const PILL_ICON_PATHS = { check: 'M20 6 9 17l-5-5', x: 'M18 6 6 18M6 6l12 12' };
function PillIcon({ icon }) {
  // flexShrink is CSS, not an SVG attribute -- it has to live inside `style`, not spread as a
  // top-level prop, or React warns about an unrecognized DOM attribute on every StatusPill icon.
  const svgProps = { width: 10, height: 10, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round', style: { flexShrink: 0 } };
  // Clock is a real circle + hands, same as the mockup's own pending-icon, not a single path --
  // drawn as its own two-element case rather than forced into PILL_ICON_PATHS' one-path shape.
  if (icon === 'clock') return h('svg', svgProps, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7v5l4 2' }));
  const d = PILL_ICON_PATHS[icon];
  if (!d) return null;
  return h('svg', svgProps, h('path', { d }));
}

// `icon` (Daybreak 3rd pass, 2026-12-09, memory/plan-daybreak-rollout-2026-12-09.md) -- optional,
// `null`/omitted by default, so every existing call site across time-off.js/task-queue.js/
// admin.js/bulk-import.js and this file's own at-a-glance.js calls (none of which pass it) keeps
// rendering the exact same bare `<span>label</span>` as before -- verified by reading every call
// site before adding this, not assumed. One of `'check'|'clock'|'x'`; an unrecognized or omitted
// value renders nothing extra, same as today. Stays a `<span>` root even with an icon (now
// `display:inline-flex` instead of the default inline) -- `admin.js`'s mobile Status-cell fix
// depends on `.to-status-cell > span` selecting StatusPill's own root tag directly, not a wrapper.
// `title` (Daybreak AAG hero rewrite, 2026-12-10) -- optional native-tooltip passthrough,
// `undefined` by default (renders no `title` attribute, identical to every call site that still
// omits it). Added because the hero's sales-reconciliation badge carries a real multi-line
// DAR-vs-Ledger detail tooltip that would otherwise be lost converting it to this component.
export function StatusPill({ label, tone = 'muted', icon = null, title }) {
  const hasIcon = icon === 'clock' || !!PILL_ICON_PATHS[icon];
  return span({ title, style: {
    fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 999,
    background: STATUS_PILL_FILLS[tone] || STATUS_PILL_FILLS.muted,
    color: STATUS_PILL_TEXT[tone] || STATUS_PILL_TEXT.muted, textTransform: 'uppercase', letterSpacing: '.03em', whiteSpace: 'nowrap',
    display: hasIcon ? 'inline-flex' : undefined, alignItems: hasIcon ? 'center' : undefined, gap: hasIcon ? 4 : undefined,
  } }, hasIcon && h(PillIcon, { icon }), label);
}

// A panel-header pattern the mockup uses repeatedly: a small uppercase eyebrow line (scope/
// context) above a large bold title. Purely presentational -- callers supply both strings.
export function Eyebrow({ children }) {
  return div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em' } }, children);
}
// `color`/`size` added for the At A Glance hero-title redesign (owner follow-up, 2026-12-09) --
// both optional and backward-compatible: every existing call site (time-off.js, admin.js,
// bulk-import.js) passes neither and keeps rendering at the original fixed 22px/default color,
// unchanged. `size` takes a px number (not a CSS string) so a caller can drive it straight off
// numeric state (e.g. a scroll-collapse toggle) without string-building on every render.
export function PageTitle({ children, color, size = 22 }) {
  return div({ style: { fontSize: size, fontWeight: 800, marginTop: 2, color, transition: 'font-size .2s ease' } }, children);
}

// A row of pill-style options where exactly one is active -- the SAME visual idiom this app
// already used inline in several places (the admin-tab switcher, the bucket/scope toggles in
// Time Off) before this extraction (2026-12-06, Time Off visual-polish pass). Generalizes that
// existing pattern into one component instead of a 6th hand-rolled copy. `options` is
// [{ id, label, sub }] -- `sub` (optional) renders a smaller second line under the label, e.g. a
// live count ("12.5 available"). Wraps onto a second line at narrow widths rather than
// overflowing or clipping (CLAUDE.md mobile rule).
export function SegmentedPills({ options, value, onChange, fill = false }) {
  return div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, (options || []).map(opt => {
    const active = opt.id === value;
    return h('button', {
      key: opt.id, onClick: () => onChange(opt.id), type: 'button',
      style: {
        flex: fill ? 1 : 'none', minWidth: fill ? 0 : undefined, padding: '10px 16px', borderRadius: 10,
        border: active ? '1.5px solid var(--accent)' : '.5px solid var(--bdr)',
        background: active ? 'var(--surf2)' : 'transparent', color: 'var(--text)',
        fontWeight: 700, fontSize: 12.5, cursor: 'pointer', textAlign: 'left',
      },
    },
      div(null, opt.label),
      opt.sub != null && div({ style: { fontSize: 10.5, fontWeight: 600, color: active ? 'var(--text2)' : 'var(--text3)', marginTop: 2 } }, opt.sub));
  }));
}

// A numbered circle for a step in a chain (an approval route, a routing policy) -- connected by a
// line the CALLER draws (a flex row with a border-top/border-left segment between circles), since
// the line's orientation differs by caller (horizontal in the Request stepper, vertical in the
// Routing editor). `state`: 'done' (filled, checkmark) | 'active' (filled, number) | 'pending'
// (outlined, number).
export function StepCircle({ n, state = 'pending', size = 28 }) {
  const done = state === 'done';
  const active = state === 'active';
  return div({ style: {
    width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: Math.round(size * 0.42), fontWeight: 800, lineHeight: 1,
    background: done || active ? 'var(--accent)' : 'transparent',
    color: done || active ? '#000' : 'var(--text3)',
    border: done || active ? 'none' : '1.5px solid var(--bdr2)',
  } }, done ? '✓' : n);
}

// A small month/day block, the mockup's little date-chip -- for a request row where the date is
// the thing the eye should land on first.
export function DateChip({ iso }) {
  const d = iso ? new Date(iso + 'T00:00:00Z') : null;
  const valid = d && !isNaN(+d);
  return div({ style: {
    width: 40, textAlign: 'center', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)',
    overflow: 'hidden', flexShrink: 0,
  } },
    div({ style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', padding: '2px 0', background: 'var(--surf3)' } },
      valid ? d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) : '—'),
    div({ style: { fontSize: 14, fontWeight: 800, color: 'var(--text)', padding: '3px 0' } }, valid ? d.getUTCDate() : '?'));
}

// A circular icon-button (check / x), the mockup's approve/deny affordance. `kind` picks the
// glyph; `tone` picks the color -- callers decide both, this just renders.
const ICON_GLYPH = { check: '✓', x: '✕' };
// `glyph` (optional) swaps the text glyph for a caller-supplied element (Time Off passes Phosphor
// check/x); `aria-label` mirrors `title` so an icon-only button always has an accessible name.
export function IconButton({ kind, tone = 'good', onClick, disabled, title, size = 32, glyph }) {
  return h('button', {
    onClick, disabled, title, 'aria-label': title, type: 'button',
    style: {
      width: size, height: size, borderRadius: '50%', border: `1.5px solid var(--${tone})`, background: 'transparent',
      color: `var(--${tone})`, fontSize: Math.round(size * 0.44), fontWeight: 800, cursor: disabled ? 'default' : 'pointer',
      opacity: disabled ? .5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, lineHeight: 1,
    },
  }, glyph || ICON_GLYPH[kind] || kind);
}

// A flat row of PEER tabs -- bold text + a bottom border on the active one, muted/borderless on
// the rest. This is the mockup's own top-nav idiom (owner, 2026-12-06: "the tabs at top...
// really want the look and feel of the mockup here" -- AdminReports.dc.html/AdminUsers.dc.html's
// real nav is flat underline tabs, not nested pill groups). NOT a new visual invention: the
// identical shape (border-bottom: 2px solid <accent> on active, transparent on inactive, bold
// active / muted inactive text) is already hand-rolled inline in ~15 files across this codebase
// (record-day.js's `S.tab`, src/views/admin.js, store-dash.js, labor-tools.js, fob-eom.js,
// performance-reviews.js, task-queue.js, yearly-projections.js, store-analytics.js, analytics.js,
// among others) -- found by grepping `borderBottom.*2px solid` before writing this, per CLAUDE.md's
// "check whether a helper exists before writing one" rule. None of those had been promoted to a
// shared component yet, so this is the first extraction, not a 16th hand-copy -- new/touched
// peer-tab bars (starting with Time Off's own restructure) should use this instead of adding a
// 17th. `tabs`: [{id,label}]; `value`/`onChange` same contract as SegmentedPills above.
export function UnderlineTabs({ tabs, value, onChange }) {
  // Scrolls horizontally on one line instead of wrapping to a second row (owner report, live,
  // 2026-12-07: "where the reports are listed let's make those scrollable in the same line...
  // makes a difference on mobile") -- a wrapped tab bar breaks the underline look (the active
  // tab's border no longer lines up under its own label once a sibling wraps below it), so this
  // is the fix, not a narrower one. `overflowX:'auto'`, not `hidden`, per the panel contract's
  // existing mobile-scroll convention for wide content.
  // overflowY pinned to 'hidden' explicitly (owner report, 2026-12-08: "remove the vertical
  // scroll altogether" on exactly this component) -- per the CSS overflow spec, leaving
  // overflow-y unset while overflow-x is a scrolling value computes it to 'auto' on that axis
  // too, so this row could still show an unwanted vertical scrollbar the moment it's a pixel
  // taller than its box. Pinning it removes that axis entirely.
  return div({ style: { display: 'flex', gap: 4, flexWrap: 'nowrap', overflowX: 'auto', overflowY: 'hidden', WebkitOverflowScrolling: 'touch', borderBottom: '.5px solid var(--bdr)' } },
    (tabs || []).map(t => h('button', {
      key: t.id, type: 'button', onClick: () => onChange(t.id),
      style: {
        padding: '10px 14px', border: 'none', background: 'none', cursor: 'pointer',
        fontSize: 13, fontWeight: value === t.id ? 800 : 600,
        color: value === t.id ? 'var(--text)' : 'var(--text3)',
        borderBottom: value === t.id ? '2px solid var(--accent,#f5bc00)' : '2px solid transparent',
        marginBottom: -1, whiteSpace: 'nowrap', flexShrink: 0,
      },
    }, t.label)));
}

// A flat, neutral capsule holding borderless pill buttons, exactly one of them solid-filled --
// the mockup's own top-nav "Desktop/Mobile" and "Employee/Admin" toggle groups (read directly off
// the real markup, claude.ai Design artifact 9y6YPJf7buXooGipc2uZ6J, project/Main.dc.html, not
// guessed from a screenshot): a container `background:#f5f5f5;border-radius:11px;padding:4px`
// holding buttons with NO individual border; the active one is
// `padding:7px 13px;border-radius:7px;font-weight:800;font-size:12.5px;background:#0a0a0a;color:#fff`,
// an inactive one is the same padding/radius/font with no background and muted text color.
//
// This is a genuinely different visual idiom from the two toggle styles already in this codebase
// -- `SegmentedPills` just above (each option individually bordered, `var(--accent)` ring on the
// active one) and `PanelControls.js`'s `_pillStyle` (bordered pill, amber-tint background on
// active) -- not a variant of either, so this ships as its own component rather than a third prop
// bolted onto `SegmentedPills`. Colors are this app's real theme tokens, never the mockup's literal
// hex: the container uses `var(--surf2)` (the same "neutral secondary surface" role `#f5f5f5` plays
// against the mockup's white canvas), and the active pill is `var(--text)` background on
// `var(--surf)` text. Checked directly against all 8 `html[data-theme][data-mode]` blocks in
// `meridian.css` before picking this pair: `--text`/`--surf` are always a high-contrast, legible
// opposite pair in every one of the 4 theme families -- near-black text on a near-white surface in
// light mode (so the active pill reads exactly like the mockup's solid-black-on-white), and that
// inverts to near-white on a near-dark surface in dark mode, never a low-contrast or coincidental
// match. `options`: [{id,label}]; same value/onChange contract as `SegmentedPills` above.
// `activeBg`/`activeFg` (both optional, default `var(--text)`/`var(--surf)` -- the original
// mockup-matched pair above): lets a caller request a different active-fill color while keeping
// every other part of the shape (shared neutral pill container, borderless inactive options,
// only the active one filled) -- added 2026-12-10 for curated-home.js's format/view pickers,
// which use this exact shape but fill the active chip with the app's real McDonald's-gold brand
// accent (`var(--amber)`), not black/white (owner go-ahead: "add an optional color prop"). Every
// pre-existing call site (time-off.js x3, shell.js, both tests) passes neither prop and is
// unaffected -- verified by reading each one before adding these.
// ── AlertBanner (Daybreak alert-banner pass, 2026-12-13) ────────────────────────────────────
// Owner, live, looking at the Swing Alarm's banners: "lets do the redesign with daybreak to the
// those alerts as well. and anywhere else we are using the faded/pastel look. Need to button up
// with the crisp and sharp unless there is a good reason not to." Before this, the app's whole
// family of full-width top-of-app alert strips (shell.js's DataErrorBanner/ViewAsBanner/
// UpdateAvailableBanner/AnnouncementBanner, SwingAlarm.js's two banners) each hand-rolled the
// SAME shape -- `background:'rgba(color,.14)'` + `.5px solid rgba(color,.45)'` border, a 10%-tint-
// on-border look -- independently, four and five separate times. That's the exact "faded/pastel"
// idiom the Daybreak pass already replaced for StatusPill above (see --good-fill/--warn-fill's own
// comment in meridian.css, "flat full-saturation backgrounds... replacing the old 10%-tint-on-
// border look everywhere it's used") -- this is that same move for the alert-banner shape, pulled
// into one shared component per CLAUDE.md's "check whether a helper exists before writing one"
// instead of a 6th/7th hand copy. Solid -fill background, matching -on-*-fill text, no border --
// the tint-on-border look is gone entirely, same as StatusPill's own conversion.
// `tone`: 'crit'|'warn'|'info'|'muted' -- 'info' is new here (ALERT_TONE_FILL/_TEXT below), for
// the neutral/informational banners (UpdateAvailableBanner, AnnouncementBanner's info severity)
// that have no equivalent in StatusPill's good/warn/crit/muted set. var(--info-fill)/
// var(--on-info-fill) (meridian.css) are fixed, theme-independent tokens, same reasoning and same
// measured-contrast discipline as --good-fill/--warn-fill/--muted-fill's own comment there.
const ALERT_TONE_FILL = { crit: 'var(--crit-fill)', warn: 'var(--warn-fill)', info: 'var(--info-fill)', muted: 'var(--muted-fill)' };
const ALERT_TONE_TEXT = { crit: 'var(--on-crit-fill)', warn: 'var(--on-gold-fill)', info: 'var(--on-info-fill)', muted: 'var(--on-muted-fill)' };

// Exported so a call site can color its OWN extra markup (an action button, an icon) to match
// the banner's tone without re-deriving the tone->color map itself -- every converted call site
// below uses this rather than hand-copying the two consts above.
export function alertTone(tone = 'info') {
  return { bg: ALERT_TONE_FILL[tone] || ALERT_TONE_FILL.info, fg: ALERT_TONE_TEXT[tone] || ALERT_TONE_TEXT.info };
}

// `children` is read defensively (single value OR an array -- React.createElement only wraps
// 2+ variadic args into an array; exactly one stays unwrapped) rather than assumed to be one
// shape, then spread as POSITIONAL children of the inner div -- never rendered as a single raw
// array child, which is what would trigger React's "each child in a list needs a key" warning
// for callers passing more than one child (an action button alongside the message text).
export function AlertBanner({ tone = 'info', label, children, onClick, title }) {
  const { bg, fg } = alertTone(tone);
  const kids = children == null ? [] : Array.isArray(children) ? children : [children];
  return div({
    onClick, title,
    style: {
      display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '6px 12px',
      background: bg, color: fg, fontSize: 11, fontFamily: 'var(--mono)',
      cursor: onClick ? 'pointer' : 'default',
    },
  },
    label != null && span({ style: { fontWeight: 800, flexShrink: 0 } }, label),
    ...kids);
}

export function CapsuleToggle({ options, value, onChange, activeBg, activeFg }) {
  // Same mobile-scroll fix as UnderlineTabs above (owner report, 2026-12-07) -- a wrapped capsule
  // (e.g. the Reports "Scope" tier picker, which can run to 7 options) used to stack onto a
  // second row on a narrow screen; this keeps it one line and scrollable instead.
  // overflowY:'hidden' pinned explicitly, same reasoning as UnderlineTabs above.
  return div({ style: {
    display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--surf2)',
    borderRadius: 11, padding: 4, flexWrap: 'nowrap', overflowX: 'auto', overflowY: 'hidden', WebkitOverflowScrolling: 'touch', maxWidth: '100%',
  }, role: 'group' },
    (options || []).map(opt => {
      const active = opt.id === value;
      return h('button', {
        key: opt.id, type: 'button', onClick: () => onChange(opt.id),
        style: {
          padding: '7px 13px', borderRadius: 7, border: 'none', cursor: 'pointer', flexShrink: 0,
          fontSize: 12.5, fontWeight: 800, lineHeight: 1.2, whiteSpace: 'nowrap',
          background: active ? (activeBg || 'var(--text)') : 'transparent',
          color: active ? (activeFg || 'var(--surf)') : 'var(--text3)',
        },
      }, opt.label);
    }));
}
