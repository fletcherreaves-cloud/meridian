// @ts-nocheck
// ── Minimal top-level shell — the single-purpose counterpart to AppSidebar+AppTopbar ──────────
//
// Dispatch 2026-12-06. A user restricted via `panel_access_overrides` (src/engine/permissions.js's
// canSeePanel/resolvePanelOverride, wired into App.js's seesPanel) down to EXACTLY the Time Off
// panel — see panel-registry.js's isRestrictedToTimeOffOnly, the pure predicate App.js calls to
// decide whether to render this file's MinimalTimeOffShell instead of the real AppSidebar/
// AppTopbar — gets this instead of the full power-user shell with everything else hidden/grayed
// out. The owner's own framing (dispatch instructions, this session): he wants this class of user
// to feel like they're in a dedicated Time Off app, not a mostly-empty corner of Meridian.
//
// Deliberately NOT a trimmed AppSidebar/AppTopbar, and not built by hiding most of either's
// props: every control either real shell carries — location pills, date range, SAGE shortcut,
// Pre-Brief, search, nav sections — describes a power-user app this person can't reach any other
// part of, so showing even a disabled/empty version of it would be confusing chrome around
// nothing, not a real affordance. There is also no sidebar at all: Time Off's own internal tabs
// (My Time Off / Team Calendar / Approvals / Admin, see src/views/time-off.js) ARE this person's
// whole navigation by definition of being restricted to one panel — a second nav surface here
// would just be a sidebar with one link in it.
//
// Visual shape matches the Time Off mockup's own standalone header (read directly from the
// artifact, project/Main.dc.html: a small rounded icon tile + "TIME OFF" wordmark on the left, a
// notification bell and a profile avatar on the right) — but every color here is one of this
// app's real theme tokens (var(--bg)/var(--surf)/var(--bdr)/var(--text)/var(--amber)/...), never
// the mockup's own literal hex palette (#0a0a0a/#ff5a1f/#f5f5f5/...). Same standing rule as every
// other visual-language pass referenced in CLAUDE.md's "Visual design language" bullet. Checked
// meridian.css's 8 theme/mode blocks before picking tokens — every one used here
// (--bg/--surf/--surf2/--bdr/--text/--text2/--text3/--amber/--sans) is defined in all 4 theme
// families × 2 modes, so this renders correctly regardless of which the signed-in user has set.
//
// Statically imported from App.js (this is top-level chrome, not a lazy panel) — kept small on
// purpose: it reuses NotificationBell (src/app/shell.js, already in the eager bundle) and
// SignOutBtn (src/components/AuthGate.js, already in the eager bundle) rather than adding new
// eager weight for notifications or sign-out, and does not import anything neither already pulls
// in. See the commit body for the measured eager-chunk delta.
import * as React from 'react';
import { NotificationBell } from './shell.js';
import { SignOutBtn } from '../components/AuthGate.js';
import { supabase } from '../lib/supabase.js';
import { Ph } from '../components/Ph.js';
import { UpdateAvailableBanner } from '../components/UpdateAvailableBanner.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const { useState, useEffect, useRef } = React;

// Avatar → Profile screen. The single-purpose counterpart to ProfileMenu (shell.js) — a fresh,
// small component rather than ProfileMenu with most of its props omitted, because every one of
// ProfileMenu's OTHER controls (theme mode, save/restore session, workflow guide,
// troubleshooting, Admin, Test Kitchen toggle, the view-as-role sandbox) is either meaningless
// or actively confusing for someone who can see exactly one panel.
//
// `onOpenProfile` — a HOOK for the parallel, still-in-flight dispatch building a dedicated
// Profile/Settings screen inside src/views/time-off.js (routing-chain card, notification
// toggles, account/email, sign-out — reached from this exact avatar circle per that dispatch's
// own design). That screen can't be imported here yet (different in-flight PR, not merged as of
// this file), so this component takes it as a callback instead of hardcoding a destination:
// clicking the avatar calls `onOpenProfile()` when the caller supplies one, and App.js is where
// a real one should be wired in once both PRs land (e.g. opening that screen the same way
// routePanel/goRoute opens any other panel today). Passing `onOpenProfile` is the ENTIRE
// integration step needed on this side — nothing else in this file needs to change.
//
// `onOpenProfile` omitted (today's real wiring, since the screen doesn't exist on `main` yet) —
// falls back to a small local dropdown with just Sign Out (reusing the real SignOutBtn,
// src/components/AuthGate.js, rather than reimplementing sign-out) so there is still something
// useful behind the avatar for screenshots/manual testing in the meantime. This fallback is
// explicitly NOT the permanent destination — see the comment above and this dispatch's own
// report for how to wire the real one in.
function MinimalAvatarMenu({ onOpenProfile, userName }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    let live = true;
    try {
      supabase?.auth?.getUser?.().then(({ data }) => { if (live) setEmail(data?.user?.email || ''); });
    } catch { /* no auth in this environment — avatar still renders, just with a generic initial */ }
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // The person's name first; the login email only until the name has loaded (or when there is none).
  const initial = ((String(userName || '').trim() || email || 'U').trim()[0] || 'U').toUpperCase();
  const toggle = () => { if (onOpenProfile) { onOpenProfile(); return; } setOpen(o => !o); };

  return div({ ref, style: { position: 'relative', flexShrink: 0 } },
    btn({
      onClick: toggle, title: onOpenProfile ? 'Profile' : 'Account', 'aria-label': onOpenProfile ? 'Profile' : 'Account',
      style: {
        width: 34, height: 34, borderRadius: '50%', border: '.5px solid var(--bdr)',
        background: 'var(--surf2)', color: 'var(--amber)', fontSize: 13, fontWeight: 800,
        cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
      },
    }, initial),
    // Fallback-only dropdown (see header comment) — never rendered once a real onOpenProfile is
    // wired in, since toggle() calls it directly instead of ever setting `open`.
    !onOpenProfile && open && div(
      { onClick: () => setOpen(false), style: { position: 'fixed', inset: 0, zIndex: 80 } },
    ),
    !onOpenProfile && open && div({
      style: {
        position: 'absolute', top: 42, right: 0, zIndex: 81, minWidth: 190,
        background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8,
        boxShadow: '0 8px 32px rgba(0,0,0,.4)', overflow: 'hidden', padding: '6px 0',
      },
    },
      email && div({
        style: {
          padding: '8px 12px 10px', borderBottom: '.5px solid var(--bdr)', fontSize: 11,
          fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        },
      }, email),
      div({ style: { padding: '8px 10px 4px' } },
        h(SignOutBtn, { style: { width: '100%', justifyContent: 'flex-start', fontSize: 11, padding: '7px 8px' } })),
    ),
  );
}

// Icon tile — owner-confirmed exact lockup (this session, live): a small rounded-square tile
// with a white calendar glyph, "let's go with this icon too, i like it". The mockup's own tile
// is a literal #0a0a0a square with a literal #fff stroke icon; per the owner's own follow-up
// instruction, the FILL here is a real theme token (var(--text)) rather than a hardcoded black,
// and the glyph stroke is var(--bg) rather than a hardcoded white — so in this app's light
// themes the tile reads as the intended near-black square with a white glyph (var(--text) is
// dark, var(--bg) is light there), and in dark mode it inverts to a near-white tile with a dark
// glyph instead of silently vanishing against a dark page the way a literal #0a0a0a/#fff pair
// would. Same calendar path as the mockup's own SVG (project/Main.dc.html), unchanged.
function TimeOffIconTile() {
  return div({
    style: {
      width: 32, height: 32, borderRadius: 11, background: 'var(--text)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    },
  },
    span({ style: { color: 'var(--bg)', display: 'inline-flex' } }, h(Ph, { name: 'calendar-check', size: 'lg' })),
  );
}

// `perm` — same hasPermission(effectiveRole, key)-backed function App.js already builds for the
// real AppSidebar/AppTopbar. `seesPanel` (owner-reported 2026-12-06, "notification bell leak") —
// App.js's own override-aware canSeePanel closure, passed straight through so NotificationBell
// decides per-source/per-row what THIS restricted account can actually see, instead of the old
// single perm('analytics.store') check that was blind to panel_access_overrides -- this is the
// one real call site that gate existed for (a Time-Off-only locked account is exactly the
// restriction seesPanel enforces), so wiring it through here is the actual fix landing, not just
// the real AppTopbar's copy of it. `onOpenModal` — NotificationBell's own deep-link callback; a
// restricted user has nothing else this app could route a click into, so App.js passes a no-op
// rather than this file inventing a destination. `onOpenProfile` — see MinimalAvatarMenu's own
// header comment just above: the hook for the parallel Profile-screen dispatch to wire a real
// destination into, once both PRs are merged.
export function MinimalTimeOffShell({ perm, seesPanel, onOpenModal, onOpenProfile, userName, children }) {
  return div({
    className: 'mf-app-root-minimal',
    // Pinned to the visible screen (owner phone test, 2026-12-21: opened from an email link, the top bar with the bell
    // and the profile initial sat above the screen and could not be scrolled back). height:100vh is the iPhone's
    // full-screen height, taller than what shows while the browser bar is up, so the page itself scrolled and the top
    // bar slid off. position:fixed + inset 0 sizes the shell to what is actually visible; only the content below
    // the bar scrolls. Safe-area padding keeps the bar clear of the notch.
    'data-minimal-shell': true,
    style: {
      position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, display: 'flex', flexDirection: 'column',
      paddingTop: 'env(safe-area-inset-top, 0px)', boxSizing: 'border-box',
      background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--sans)', overflow: 'hidden',
    },
  },
    div({
      style: {
        flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, padding: '10px 16px', borderBottom: '.5px solid var(--bdr)', background: 'var(--surf)',
        flexWrap: 'wrap',
      },
    },
      div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
        h(TimeOffIconTile, null),
        span({
          style: {
            fontSize: 16, fontWeight: 900, letterSpacing: '-0.02em', color: 'var(--text)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textTransform: 'uppercase',
          },
        }, 'TIME OFF'),
      ),
      div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 } },
        h(NotificationBell, { seesPanel, onOpenModal, phosphor: true }),
        h(MinimalAvatarMenu, { onOpenProfile, userName }),
      ),
    ),
    h(UpdateAvailableBanner, { appName: 'Time Off' }),
    // Same scroll-container class/shape as App.js's real '.mf-main-content' (every routePanel
    // renders inside it there too) — kept consistent so panel-screenshot.js's ancestor-scroll-
    // container lookup and any panel that assumes it's the one scrolling still behave the same
    // way under this shell as under the real one.
    div({ className: 'mf-main-content', style: { flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: '16px' } }, children),
  );
}
