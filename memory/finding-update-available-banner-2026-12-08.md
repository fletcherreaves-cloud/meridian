# Finding: update-available notification banner (2026-12-08)

## The ask

Owner, live, during the preview/main workflow discussion: with real users about to go live and
non-hotfix changes moving to an overnight-batch promote model, stale tabs running old JS become a
real (if mild) concern. His own framing: *"not force updates constantly, but somehow users have to
update from time to time."*

## What existed before this

Measured directly (no proactive mechanism existed at all): the only stale-build handling was
`App.js`'s `lazyPanel()` -- a REACTIVE catch for a dynamic-import 404 (an old tab's JS referencing
a chunk hash the server no longer has), which does one throttled `location.reload()` (15s cooldown
via `sessionStorage`). It only fires when a user happens to navigate into a panel whose chunk
changed, never notifies first, and does nothing for a tab that never hits a changed panel. No
service worker, no build-id polling, no banner.

## The fix

**`vite.config.ts`**: a `BUILD_ID` (`Date.now()`, one per `vite build` process) is now injected two
ways:
1. Via `define: { __MERIDIAN_BUILD_ID__: JSON.stringify(BUILD_ID) }` -- baked into the entry chunk
   at build time. An already-open tab's JS carries whatever id was baked in when IT was built.
2. Via a small `versionFilePlugin()` (a `writeBundle` hook) that writes `dist/version.json` with
   the SAME id -- deliberately a plain static file, never bundled into any JS chunk, since the
   whole point is that an old tab's already-loaded code can't self-report a new build exists; it
   has to ask the server for something fresh.

**`src/lib/update-check.js`** (new): `currentBuildId()` reads the baked-in constant (falls back to
`'dev'` outside a real vite build -- a dev tab never checks, there's no meaningful "stale build"
concept in local dev). `useUpdateAvailable()` polls `/version.json` (no-store, cache-busted query
param) every ~12 minutes AND on `visibilitychange` (tab regaining focus -- the moment a nudge is
least intrusive), comparing the fetched id against the tab's own. Returns `{ available,
latestBuildId, refresh }` -- `refresh()` is a plain `location.reload()`, called ONLY from an
explicit user click, never automatically. A failed fetch (offline, network error) is treated as
"no update," never surfaced as an error state.

**`src/app/shell.js`**: `UpdateAvailableBanner`, same visual/structural convention as the existing
`DataErrorBanner`/`ViewAsBanner` (a thin, dismissible top-of-shell strip) -- neutral blue tone
(not the red `DataErrorBanner` uses, since this isn't an error), "Refresh now" + dismiss (✕).
Dismissal tracks the specific `latestBuildId` that was dismissed, not a plain boolean -- if a
LATER poll detects a second, even-newer build after the first was dismissed, the banner reappears
for that one rather than being silenced forever.

This is deliberately the PROACTIVE half; the existing `lazyPanel()` dead-chunk catch stays as the
REACTIVE backstop for anyone who ignores the banner long enough to actually hit a dead chunk --
the two are complementary, not a replacement of each other.

## Tests

`src/__tests__/dispatch-update-available-banner-2026-12-08.test.js` (8 tests): `currentBuildId()`
with/without the define present; the hook never polls for a `'dev'` build; shows "available" when
a poll's fetched id differs from the tab's own; stays hidden when it matches; `refresh()` only
ever fires from the explicit button click, never on its own; dismissing one build's banner doesn't
suppress a later, different build's banner; a failed fetch is treated as "no update."

One snag caught by this repo's own `src/__tests__/src-no-undef.test.js` (an ESLint `no-undef`
sweep over all of `src/`): the bare `__MERIDIAN_BUILD_ID__` identifier, valid at runtime via vite's
`define` substitution, reads as an undeclared global to ESLint, which doesn't know about build-time
defines. Fixed with a `/* global __MERIDIAN_BUILD_ID__ */` comment at the top of
`update-check.js` -- scoped to that one file, not a project-wide ESLint config change.

## Also in this batch: sidebar nav font-size bump

Separate, small owner report in the same session: *"the menu side bar, lets increase the font size
a little. it is also pretty small on desktop and mobile."* `src/app/shell.js`'s `navItem` (main nav
rows) went `11px → 12.5px` label text (and icon `14px → 15px` to stay visually balanced) and `12px →
13.5px`... wait, see commit for the exact before/after -- both `navItem` and `navItemSub` labels
were bumped roughly a point and a half. No mobile-specific CSS override exists for the sidebar (it
reuses the same inline-styled JS functions on both breakpoints), so this single change covers both
desktop and the mobile drawer. The tiny all-caps section/nav-group captions (`sectionLabel`,
`navLabel`, 9px/7px) were left alone deliberately -- those are intentional micro-labels, not the
readable item text the owner was reporting on.
