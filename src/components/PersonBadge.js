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

const STATUS_PILL_COLORS = { good: 'var(--good)', warn: 'var(--warn)', crit: 'var(--crit)', muted: 'var(--text3)' };

export function StatusPill({ label, tone = 'muted' }) {
  return span({ style: {
    fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'var(--surf3)',
    color: STATUS_PILL_COLORS[tone] || STATUS_PILL_COLORS.muted, textTransform: 'uppercase', letterSpacing: '.03em', whiteSpace: 'nowrap',
  } }, label);
}

// A panel-header pattern the mockup uses repeatedly: a small uppercase eyebrow line (scope/
// context) above a large bold title. Purely presentational -- callers supply both strings.
export function Eyebrow({ children }) {
  return div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.06em' } }, children);
}
export function PageTitle({ children }) {
  return div({ style: { fontSize: 22, fontWeight: 800, marginTop: 2 } }, children);
}
