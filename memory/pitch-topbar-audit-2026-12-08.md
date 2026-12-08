# Topbar / Status-Strip Audit — Pitch & Recommendations (2026-12-08)

**Scope:** `src/app/shell.js`'s `AppTopbar`, the banners that render above it (`DataErrorBanner`,
`ViewAsBanner`, `UpdateAvailableBanner`), `AppSidebar`'s footer status block, and everything the
owner flagged live. This is a **pitch, not an implementation** — no application code was written.
Every claim below is grounded in the real current code (symbol names, not line numbers, per
CLAUDE.md's citation rule); where I couldn't verify something directly, I say so rather than
assume it.

**TL;DR table**

| # | Item | Verdict | Confidence |
|---|---|---|---|
| 1 | SAGE exposed to everyone | Real gap — `perm:null`, no role gate at all | High |
| 2 | Log Something togglability | Same gap — `perm:null`, no gate, no on/off switch | High |
| 3 | "Pre-Brief panel" retirable | Partially right — the *topbar shortcut* is a safe-to-cut duplicate; the underlying feature is live and load-bearing inside Projections | High |
| 4 | Duplicate search | Not a code duplicate (same index) — but not a risk-free delete either; real reachability gap if cut outright | High |
| 5 | Role-based visibility, per item | See each item below | — |
| 6 | Settings gear too small | Confirmed — doesn't match its own neighbors' sizing convention | High |
| 7 | Live / Auto-saved indicators | Real, narrow-audience signals; good Dev Strip candidates | High |
| 8 | Developer Strip | Clear existing precedent to build on (`DevDashboard`, `canViewAsRole` gate) | Medium-High (design is mine; nothing like it exists yet) |
| 9 | Sidebar footer status (stores/rows) | The row count is measuring a legacy manual-upload table, not live cloud data | High |

---

## 1. SAGE surfaced to everyone

**What exists today.** `panel-registry.js`'s `sage` entry:
```
{ id:'sage', label:'SAGE', icon:'🧠', perm:null, kind:'nav', section:'analytics' }
```
`perm:null` means `hasPermission` is never even consulted — every signed-in role sees it. It is
**not** `kind:'test-kitchen'` (that's the mechanism that groups a panel under "⚗ TEST KITCHEN" and
lets an admin collapse that whole section locally via `betaMode`/"Hide Test Kitchen" — see
`ProfileMenu`'s `onToggleBeta`). SAGE is a first-class `kind:'nav'` panel, and it also gets its own
dedicated, always-visible "🧠 SAGE" button in `AppTopbar` (`onOpenModal('sage')`), independent of
the sidebar nav entry — two reachable paths, neither gated.

I checked whether `kind:'test-kitchen'` would even solve this if applied: it wouldn't by itself.
`testKitchenPanels`/`renderTestKitchen` only hide the section when the *viewer's own* `betaMode`
(a personal, device-local `localStorage` flag, `mf_beta_mode`) is on — it does not vary by role.
Any role with the panel's `perm` key still sees it in Test Kitchen unless they've personally
toggled Hide Test Kitchen on their own device. It's a lifecycle/grouping label, not an access
control.

**What the repo already has for this, properly.** Two real, already-wired mechanisms in
`src/engine/permissions.js`, both already flowing through `App.js`'s `seesPanel`/`canSeePanel`:
- **`disabledPanels` per role** (`isPanelEnabledForRole`) — an admin-managed, per-role on/off list,
  with a live admin UI already built: `RolesTab` in `src/views/admin.js` (owner request
  2026-11-02, "role-based panel active/inactive toggles"). Admin/owner (`role.level<=1`) always
  bypass this, which is exactly the shape wanted here.
- **`panel_access_overrides`** (`resolvePanelOverride`/`canSeePanel`) — a newer, per-user-or-role
  ALLOW/DENY table (dispatch 2026-12-06), already live and wired into `seesPanel` in `App.js`
  (`panelAccessOverrides` state, loaded from Supabase). A DENY here wins even over the level-1
  admin/owner bypass, so it's strictly more powerful than `disabledPanels` if you ever needed to
  restrict a *specific* non-owner tester too, not just "everyone but owner/admin."

**Recommendation.** Don't invent a flag. Two clean options, in order of how little they touch:
1. **Simplest:** give `sage` a real `perm:` key instead of `null` (e.g. a new `analytics.sageBeta`
   key, or reuse `analytics.ai`), and leave that key ungranted on every role template except
   `admin`/`owner` (and `vp`/whichever testers he names) in `DEFAULT_ROLES`. This is a one-line
   registry change plus a role-template edit — no schema, no new table.
2. **If he wants to flip it on/off without a deploy** (e.g. opening SAGE to one trusted tester
   next week without touching code): use `RolesTab`'s existing `disabledPanels` toggle — mark
   `sage` disabled for every role except admin/owner right now, then un-disable it per-role from
   the UI as testing expands. No new mechanism, no schema change, works today.
Either way, keep the AppTopbar "🧠 SAGE" button's `onClick` guarded the same way the modal-router
already guards every other permissioned button (wrap it in `(!perm||perm('analytics.sageBeta'))&&...`),
so the button doesn't render for someone who can't open the panel either.

**Confidence:** High that the gap is real and that these are the right existing primitives.
Medium on which of the two mechanisms he'll prefer — that's a judgment call for him, not me.

**Tradeoff:** A `perm:` key is cleaner long-term (matches how every other gated panel works,
shows up correctly in role-template audits) but needs a code change per role expansion.
`disabledPanels` is editable live from the UI with no deploy, but it's a second, overlapping
mechanism next to `perm:` for this one panel, which is more state to keep straight later. I'd
lead with option 1 and only reach for option 2 if he wants same-day flips without me in the loop.

---

## 2. "Log Something" (Quick-Capture)

**What exists today.** `panel-registry.js`:
```
{ id:'quick-capture', label:'Log Something', icon:'‼', perm:null, kind:'nav', section:'analytics' }
```
Same shape as SAGE: `perm:null`, no gate at all, plus its own dedicated "‼ Log something" button
in `AppTopbar` (`onOpenModal('quick-capture')`) with no permission check wrapping that click
either (confirmed in `App.js`'s modal router — `if(modal==='quick-capture') setShowQuickCapture(true);`
has no `perm(...)&&` guard, unlike almost every other modal case right next to it). It feeds
`log_event`, SAGE's tool for writing to `org_events` (per CLAUDE.md's SAGE tools list) — a
legitimate "every user should be able to log something about their own store's day" self-service
action, per the registry comment's own stated intent.

**What "needs to be able to be active or not active" most likely means.** Nothing in the current
code lets this be turned off — not per-role, not app-wide, not even for Test Kitchen testing. The
owner's phrasing reads as wanting the same kind of control knob the other mechanisms above already
give other panels, not a brand-new concept.

**Recommendation.** This is a product-judgment call (Tier C — a genuine "should this be on or off,
and for whom" decision), so I'm laying out the options rather than picking one:
- If the ask is **"let me turn the whole feature off while I'm not ready for people to use it"** —
  use the existing **systemwide kill switch** (`globalDisabledPanels`/`isPanelGloballyEnabled`,
  owner request 2026-11-12, "for developer/admin role add a secondary toggle to disable
  systemwide"). It's already live, has no per-role bypass (not even for him), and is exactly the
  "big red switch" shape for "active or not active" read literally.
- If the ask is **"some roles shouldn't see this, others should"** — same `disabledPanels`/
  `RolesTab` mechanism as SAGE above.
- If the ask is **"I want to limit who can post, not just toggle visibility"** — give it a real
  `perm:` key (today it's `null`) so it's governed by the normal role-template ladder, same fix
  as SAGE's option 1.
My best read of "active or not active **somehow**" is the systemwide kill switch — it's the one
mechanism that's a pure binary with an admin UI already built for exactly this framing (owner's
own words from the 2026-11-12 request match "active or not active" almost verbatim) — but this is
his call, not mine to decide in a pitch.

**Confidence:** High on what exists (nothing gates it today); Medium on which control he actually
wants — flagging as Tier C rather than guessing further.

**Tradeoff:** The kill switch is all-or-nothing for every role including his own — fine for "not
ready yet," wrong if he ever wants "on for me, off for everyone else" (that needs `disabledPanels`
or a `perm:` key instead, same two-tier logic as SAGE).

---

## 3. "Pre-Brief" panel

**Confirmed it still exists, and it is not dead code** — but the owner's framing ("a full panel
that can just be retired") is half right and half not, and I want to say that plainly rather than
nod along.

**What exists today.** `panel-registry.js`'s `proj-brief` entry:
```
{ id:'proj-brief', label:'Proj Brief', icon:'', perm:'analytics.forecasting', kind:'internal', section:'daily' }
```
`kind:'internal'` already means it renders nowhere in the sidebar, Test Kitchen, or the nav search
index (`panelsForSection`/`testKitchenPanels` only match `kind:'nav'`/`'test-kitchen'`
respectively) — so it was never a "full panel" with its own nav presence to begin with. The actual
UI, `PreForecastBrief` in `src/features/projections.js`, is a substantial, real, actively-computed
preflight analysis: 4-week sales trend, calendar-event/LY-anchor risk, district OEPE/TPPH/labor%,
DI calibration coverage, estimated weekly total, and an optional AI-generated summary
(`callSageOnce`) — not a stub.

**It has exactly two entry points, and they are not equivalent:**
1. **Embedded inside Projections itself** — `projections.js`'s `showPFBrief` state, triggered by
   the "📋 Brief & Refresh" button that already lives in the Projections panel's own week-nav
   toolbar, right next to a "↻ Quick Refresh" button that explicitly skips it. This is the real,
   load-bearing use: a preflight check before refreshing a week's projections, native to the
   workflow it belongs to.
2. **A standalone shortcut from the topbar** — `AppTopbar`'s "📋 Pre-Brief" button
   (`onOpenModal('proj-brief')` → `App.js`'s `showProjBriefSA` → the exact same `PreForecastBrief`
   component, standalone) — which, once you click "▶ Run Projections →" inside it, just does
   `goRoute('proj')` to land you in the Projections panel anyway.

I grepped every call site of `'proj-brief'` in `src/` — only `shell.js`'s topbar button and
`App.js`'s two generic modal-router cases (which just flip `showProjBriefSA`, the same as any
other `onOpenModal` id) reference it. Nothing else deep-links to it, and because it's
`kind:'internal'` it can't be reached via search or Test Kitchen either.

**So the honest verdict:** the *feature* (the brief/preflight analysis) is not retirable — it's
exactly what Projections' own "📋 Brief & Refresh" button runs, and that stays. What **is** a
clean, safe retirement is the **standalone topbar shortcut** — it's a second door into a feature
that already has a front door inside the panel it belongs to, and reaching it from the topbar
before you've even opened Projections buys nothing: clicking "Run" just takes you to Projections
anyway, where the same brief is one click away natively.

**Recommendation.** Remove `AppTopbar`'s "📋 Pre-Brief" button and its `onClick` wiring. Leave
`PreForecastBrief` itself and its embedded use in `projections.js` (`showPFBrief`) completely
alone — that's the real feature, used from the right place. For the registry: `proj-brief` can
either stay exactly as-is (`kind:'internal'`, already invisible everywhere a user could stumble
into it) purely to keep `App.js`'s `showProjBriefSA` plumbing named, or be deleted along with that
one state variable/its two router cases if you want zero remaining references — either is safe
since nothing else points at the id.

**Confidence:** High. This isn't a guess — I traced every reference to `proj-brief` and to the
`PreForecastBrief` component and both call sites use the identical component with identical
"run → go to Projections" behavior.

**Tradeoff:** None of substance. The only thing lost is a half-step shortcut (open the brief
*before* opening Projections, instead of one click after) — not a capability, a sequencing
convenience, and a minor one given both paths end at the same place.

---

## 4. Duplicate search (topbar vs. side nav)

**What exists today — and the honest technical read, not a reflexive "yes, duplicate."** The
comment at `AppSidebar`'s command-palette block says it plainly: *"a reachable-from-anywhere
presentation of the SAME navIndex/navResults/goNavResult the inline sidebar search below already
computes; no second search implementation."* I verified this is true, not just claimed:
- **One index:** `navIndex` (built once, in `AppSidebar`) is the single source — every `kind:'nav'`
  panel per real section (`panelsForSection`), every Test Kitchen panel when visible
  (`testKitchenPanels`), every toggled-on Deep Dive/optional panel (`OPTIONAL_PANELS` filtered by
  `panelVis`), all gated through the same override-aware `sees(p)` check.
- **One matcher:** `navResults` is a plain case-insensitive substring `.includes()` against
  `label`/`groupLabel`, capped at 8 results, shared verbatim by both UIs.
- **Two presentations of that same state:** `navSearchBox` (an inline `<input>` rendered inside
  the sidebar itself, only when the sidebar is expanded — gated on `!navCollapsed && !fullyHidden`)
  and the **command palette** (a centered modal overlay, opened either by `Ctrl/⌘K` globally or by
  `AppTopbar`'s "🔍 Search" button, which just does
  `window.dispatchEvent(new CustomEvent('mf:openPalette'))`).

So there is **no code duplication** to clean up — it's one index and one matcher. But "retire the
topbar one" isn't risk-free either, and I want to say exactly where the real gap is rather than
wave it away:
- When the sidebar is **collapsed to the icon rail** (`collapsed===true`, desktop-only) or
  **fully hidden / hamburger-only** (`navHidden===true`), `navSearchBox` renders **nothing at
  all** — those are states the user explicitly chose (clicking/double-clicking the logo), and
  getting the inline box back is one click away (re-expand), but while collapsed there is no
  visible search affordance except `Ctrl/⌘K`, which a lot of users simply don't know exists.
- On **mobile**, the sidebar drawer (which does contain the same inline box once opened) is one
  hamburger-tap away, so the topbar button isn't rescuing a broken state there — it's one fewer
  tap, not a missing capability.
- The topbar button is the **only on-screen, mouse-discoverable entry point for someone who has
  never used `Ctrl/⌘K` and currently has the sidebar collapsed/hidden.** That is a real, if narrow,
  discoverability loss if you delete it outright with nothing replacing it.

**Recommendation.** Retire the topbar button, but don't just delete it silently — either (a) keep
`Ctrl/⌘K` as the sole remaining trigger and accept that collapsed/hidden-sidebar users need to know
the shortcut (lowest effort, matches "retire the topbar one" literally), or (b) make re-expanding
the sidebar's search reachable from the collapsed rail itself (e.g. clicking the rail's own search
icon, if one is added, expands just far enough to show the box) so there's always *some* click
target without resurrecting a second full button in the topbar. I'd default to (a) — it's what was
asked for, and the loss is genuinely small (a keyboard shortcut most desktop power users this app
targets will pick up fast) — but flagging (b) since "fully optimized" (the second half of this ask)
is explicitly about not losing ground.

**What "fully optimized" should mean for the one search that remains**, grounded in what it does
and doesn't do today:
- **Scope stays panel/navigation-only, not data** — and that's a deliberate, correct choice, not
  a gap. The comment on `navIndex` is explicit that this is so "a search result is never something
  the user couldn't also have found by scrolling." Searching actual data (store names inside a
  report, specific metrics, specific dates) is a materially bigger feature — it would need to
  index live `ds.*` content, not just 80-ish static registry entries — and should be scoped and
  pitched separately if ever wanted, not folded into "finish this."
- **Add fuzzy/typo-tolerant matching.** Today it's a bare substring `.includes()` — "projctions"
  or "pvsa" style initials won't surface "Projections"/"Proj vs Actuals." A small local
  fuzzy-match (e.g. subsequence scoring) would meaningfully help without adding scope.
- **Add an `aliases:` field per registry entry** for the abbreviations staff actually use (OEPE,
  TPPH, DAR, etc.) that don't appear in the panel's display label.
- **Raise or remove the hard 8-result cap** — today both UIs share the same `navResults.slice(0,8)`,
  so a broad query (e.g. "report") silently truncates with no "show more."
- **Rank, don't just order-by-registry-position.** Today results come back in whatever order
  `SECTIONS` → Test Kitchen → Deep Dive produces; an exact-prefix match should outrank a mid-string
  match.
- **Add arrow-key navigation.** Right now `onKeyDown` only handles `Enter` (picks result[0]) and
  `Escape` — there's no up/down to move through the other 7 results without a mouse.

**Confidence:** High that this is one index/one matcher, not a duplicate — I traced the actual
code, not the comment's claim about itself. Medium-high on the discoverability tradeoff being
real but narrow.

**Tradeoff:** Deleting the topbar button loses a small amount of discoverability for keyboard-naive
users on a collapsed/hidden sidebar; it costs nothing functionally for anyone who keeps the sidebar
expanded (the normal state) or knows `Ctrl/⌘K`.

---

## 5. Role-based dynamic visibility — item by item

Grounded in the existing ladder (`src/engine/permissions.js`'s `DEFAULT_ROLES`,
`hasPermission`/`isPanelEnabledForRole`/`canSeePanel`) — no parallel mechanism proposed anywhere
below; every recommendation reuses one of: a panel's `perm:` key, `RolesTab`'s `disabledPanels`,
the systemwide kill switch, or `panel_access_overrides`.

- **SAGE (#1):** Yes, vary by role — gate to `admin`/`owner` (and named testers) via a real
  `perm:` key or `disabledPanels`, as above.
- **Log Something (#2):** Tier-C judgment call on *whether* to restrict by role at all (vs. a
  blanket on/off) — if restricted, the same `disabledPanels` mechanism applies cleanly; if it's
  meant to stay a self-service action for every signed-in user once it's "active," no role
  variation is needed beyond the on/off switch itself.
- **Pre-Brief (#3):** No role variation needed — it already carries `perm:'analytics.forecasting'`,
  the same gate as Projections itself, so it's already role-consistent with its host panel.
  Retiring the topbar shortcut doesn't change this.
- **Search (#4):** No role variation — search only ever surfaces panels the viewer's own `sees(p)`
  already permits (it reuses the exact same registry-driven visibility the sidebar itself renders
  from), so it's automatically role-correct today and needs nothing new here.
- **Settings gear (#6):** No role variation beyond what's already there —
  `(!perm||perm('settings.view'))` already gates its render; the fix here is purely visual
  (size/contrast), not access.
- **Live / Auto-saved (#7):** See below — recommend hiding by default for ordinary roles and
  surfacing for admin/owner (i.e., in the Developer Strip), not a new RBAC permission key, since
  neither indicator represents a decision an ordinary GM/AS/OM ever acts on.
- **Developer Strip (#8):** Gated to `admin`/`owner` only (`role.level<=1` / the existing
  `userRole==='admin'||userRole==='owner'` idiom), full detail below.
- **Sidebar footer status (#9):** Version number stays for everyone (owner's own call); store/row
  count and any new performance indicator move to admin/owner only — detail below.

---

## 6. Settings gear icon

**What exists today.** `AppTopbar`'s gear button:
```
btn({className:'btn btn-sm', style:{fontSize:'10px'}, title:'Settings', onClick:...}, '⚙')
```
`.btn-sm` (`meridian.css`) is `padding:3px 9px; font-size:10px` — a generic small-button class with
no fixed width/height. Sitting immediately to its left in the exact same row are `NotificationBell`
and `ProfileMenu`'s own toggle buttons, both of which are explicit, fixed-size circular icon
buttons: `width:26, height:26, borderRadius:'50%'`, bordered, centered. The gear is the one control
in that row that doesn't follow that convention — it's sized by its glyph + 3px/9px padding rather
than a fixed hit target, which is exactly why it reads smaller and harder to hit next to its
neighbors.

**Recommendation.** Match the bell/profile convention exactly rather than inventing a third
sizing rule: `width:26, height:26, borderRadius:'50%', border:'.5px solid var(--bdr)',
background:'var(--surf2)'`, font-size bumped to ~14-15px (matching the bell's `🔔` at `fontSize:'12px'`
inside a 26px circle — the gear glyph reads slightly smaller than the bell glyph at the same size,
so err a touch larger, ~15-16px) so the glyph is visually comparable in weight to its neighbors.
This is a same-file, same-pattern change — no new convention introduced.

**Confidence:** High — this is a direct, mechanical comparison against two controls three pixels
away in the same row, not a subjective guess.

**Tradeoff:** None meaningful. A 26px circular hit target is already the established minimum in
this row; this brings the gear in line with it instead of leaving it as the one undersized icon.

---

## 7. "Live" and "Auto-saved [today]" indicators

**What exists today.** Both live in `AppTopbar`'s left title cluster, visible only on desktop
(`!isMb`):
- **"LIVE"** — a small green pill, shown whenever `ds && ds.loaded`: `'● LIVE'` styled green, no
  click behavior, no tooltip beyond its own text. It answers one question: "has this session's
  data load completed." It does not indicate freshness of any specific stream (that's a separate
  concern `stream-freshness.js` already owns, surfaced in Data Manager and At-A-Glance's
  checklist, not here).
- **"Auto-saved [today]" / "Session: Nd old"** — derived from `sessionBanner?.savedAt` (falls back
  to `ds?.loaded?0:null`), colored green/amber/red by age, clickable (`onClick:onClearSession`),
  with a tooltip warning to load a fresh Operations Report past 3 days old. This is about the
  **local session cache's age** (the client-side save of whatever was last loaded), not about
  whether the *cloud* data (which, per CLAUDE.md's whole cloud-first architecture, is the real
  source of truth) is current.

**Who plausibly cares.** Both are diagnostic/operational-health signals about *this specific
session's own load*, not business decisions a GM, AS, OM, or DO would ever act on — nobody coaches
a store differently because "LIVE" is or isn't lit, and "Session: 2d old" is only meaningful to
someone who understands the manual-upload/session-cache model well enough to know what action it's
asking for (reload a report). That's squarely the owner's own "Voice by role" standing rule in
CLAUDE.md: *"before adding a metric, name the decision it changes and who makes it — if neither has
an answer, it belongs in a drill-down, not on a tile."* Neither indicator names a decision for an
ordinary user today.

**Recommendation.** Hide both from the default topbar for every role except admin/owner, and
surface them in the Developer Strip (#8) instead — they're exactly the kind of "is the plumbing
healthy" signal the owner is already asking the Strip to hold. Don't delete the underlying
`onClearSession` affordance — it's still a legitimate "my local cache feels stale, clear it" escape
hatch; just stop putting it in front of every role by default.

**Confidence:** High on "most roles don't act on these"; Medium on exactly where the line should
sit (e.g., should a DO/AS who does their own manual uploads still see session age?) — that's worth
a quick confirm from him since it touches which roles manually upload vs. rely purely on auto
streams.

**Tradeoff:** A power user who *does* manually upload Operations Reports regularly (maybe him,
maybe a store-level admin) loses a glance-able staleness cue from the main bar and has to open the
Developer Strip instead — acceptable if the Strip is one click/toggle away, as proposed below.

---

## 8. Developer Strip

**No such surface exists yet** — this is a genuinely new UI element, not a rename of something
already there. But the *gating pattern* and the *kind of content* both have strong, direct
precedent already in the codebase, so this isn't invented from nothing either.

**Precedent for the gate.** `ProfileMenu`'s role-view sandbox section is gated by
`canViewAsRole` in `App.js`:
```
const canViewAsRole = userRole === 'admin' || userRole === 'owner';
```
— the exact same `admin`/`owner` (level-1) pairing used for `management.js`'s existing "🛠 Dev"
tab (`userRole==='admin'||userRole==='owner'` → shows `DevDashboard`) and `task-queue.js`'s
`isDev`. This is the house convention for "owner-only, but also admin" surfaces — I'd reuse it
verbatim rather than writing a parallel `userRole==='owner'`-only check (which would exclude his
own `admin` logins, if he ever uses one, for no real reason — the RBAC table explicitly treats
`admin`/`owner` as the same top tier).

**Precedent for the content type.** `management.js`'s existing `DevDashboard` already does exactly
this shape of thing at smaller scale: a Supabase connectivity check, a measured `localStorage` size
readout, and configurable dev links — real, already-measured facts, not mockups. The Developer
Strip is the same idea, surfaced persistently instead of buried in a Management tab.

**Where it should live.** A **collapsible strip, off by default**, toggled from `ProfileMenu`
(same place `canViewAsRole`'s block already lives, same admin/owner gate) — not a permanent fixture
even for him, so it doesn't crowd the topbar further (which, per `AppTopbar`'s own 2026-11-10
comment, already needed an `overflowX:'auto'` fix for portrait phones because it's crowded).
Persist the toggle state the same way `betaMode` does — `localStorage`, a `mf_dev_strip_v1` key —
since this is personal UI preference, not data (no Supabase round-trip needed, same tier as
`collapsed`/`betaMode`). Visually, reuse the existing banner convention (`DataErrorBanner`/
`ViewAsBanner`/`UpdateAvailableBanner`'s shared shape: a thin, full-width, monospace-font row,
dismiss or collapse control on the right) so it reads as part of the same banner family rather than
a fourth visual language, rendered *below* those banners, directly above or below the 44px topbar.

**Concrete starter list — only things genuinely buildable from data this app already has:**
1. **App version** — `window.__MERIDIAN_VERSION__`, already read today in the sidebar footer (#9).
   Trivial to include; not new.
2. **Supabase connectivity** — `DevDashboard`'s own existing check, generalized: a simple
   ok/error ping, same as today's Management tab already does.
3. **Local session cache age** — exactly today's "Auto-saved [today]" / "Session: Nd old"
   computation, moved here per #7's recommendation, not rebuilt.
4. **"LIVE" / data-loaded state** — exactly today's indicator, moved here per #7.
5. **Last sign-in per user** — `loadTimeOffLastLogins()` in `src/lib/supabase.js` already calls a
   real Edge Function (`time-off-last-logins`) that reads `auth.users.last_sign_in_at` via
   service-role (not reachable any other way — no RLS path to `auth.users` exists). Today it's
   scoped to Time Off admins for the Users & Balances tab; the same function/pattern generalizes
   to "who's logged in recently" for the Strip. **Caveat, stated plainly:** this is *last sign-in*,
   not *currently active* — there is no live-presence/concurrent-session tracking anywhere in this
   app today. If "active users" means "online right now," that does not exist yet and would need
   new instrumentation (e.g. a heartbeat row); if it means "who's used the app recently," this is
   real and already buildable today with zero new backend work.
6. **Startup load-time waterfall** — `src/utils/load-trace.js` (`?trace=1`) already measures, per
   Supabase table, request start/duration, wall-clock vs. busy-vs-idle time, and a serialization
   ratio — genuinely real instrumentation, just currently console-only and gated behind a URL
   flag. Promoting its summary number (e.g. total wall-clock startup time) into a Strip tile is a
   small lift, not new measurement work — the numbers already exist, they just print to
   `console.table` instead of rendering.
7. **Entry-chunk size budget (2.8MB / 850KB gzip)** — I checked: this is currently a build-time/CI
   check, not something the running app can read about itself. It would need a small supporting
   build step (write the real post-build size to a manifest the client fetches) before it could
   show live — flagging this honestly as "not ready today," not claiming it's already available.
8. **Store/row counts** — exactly today's sidebar-footer numbers, moved here per #9 (with the
   caveat below about what they're actually counting).

**Deliberately left out, per the owner's own framing:** error/crash rate (he said "once that
lands" — confirmed via `error-boundary-reports-crash-2026-11-06.test.js` that crash-boundary
*tagging* exists but is explicitly "NOT yet wired to any capture/reporting backend — that's task
#103, deliberately out of scope" per `App.js`'s own comment; add it to the Strip once #103 ships,
not before). "Active users" as a live-presence count — not a real signal today, don't fake it with
"last login" relabeled.

**What migrates in, concretely:** SAGE's and Log Something's *visibility controls* stay where they
are (role/perm gates, not UI placement — those buttons, once properly gated, are legitimate
everyday tools for whoever they're gated open to, not developer diagnostics); what migrates is
items #6's Live/Auto-saved indicators (per #7's recommendation) and #9's store/row counts, both of
which are genuinely "me things," not SAGE or Log Something themselves.

**Confidence:** Medium-High. The gate and the "reuse what's measured" discipline are solid; the
exact tile list is my design, not something the owner has specified, so treat the list as a
starting menu to edit, not a committed spec.

**Tradeoff:** Building this is new surface area (a new component, a new localStorage key, a new
toggle entry) even though every individual *number* in it already exists somewhere in the app —
the cost is assembly and placement, not new measurement.

---

## 9. Sidebar footer status strip (stores/rows/version)

**What exists today.** `AppSidebar`'s footer block (bottom-left, below the nav, above nothing):
```
// Data live indicator
div({... background: ds&&ds.loaded?'#10b981':'#64748b' ...})
div(...,
  div(..., ds&&ds.loaded?'Data loaded':'No data'),
  div(..., 'v'+(window.__MERIDIAN_VERSION__||'—')),
  ds&&ds.storeIds&&div(..., ds.storeIds.length+' stores · '+
    (ds.laborRows&&ds.laborRows.length>0?Math.floor(ds.laborRows.length/1000)+'K rows':'no data'))
)
```
Three pieces: a pulsing dot + "Data loaded"/"No data" label, the version string, and
"`N` stores · `M`K rows."

**The store/row count is a real finding, not a style nit — I traced what it's actually counting.**
`ds.laborRows` is populated by `loadLaborRows()` in `src/lib/supabase.js`, which reads the
**`labor_rows`** table — the exact manual-upload table CLAUDE.md names explicitly: *"Manual uploads
(`laborRows`/`ctrlRows`/`opsRows`/FOB Excel) are last-resort fill only... must never override
auto/emailed data or be a tile's primary source."* `ds.storeIds` is *also* derived from this same
table (`[...new Set(labor.map(r=>r.loc))].sort()` in `App.js`), not from the full set of
auto-pulled streams (`lifelenz_schedule`, `qsr_daily_activity`, etc.) that are the actual
cloud-first source of truth for the rest of the app per CLAUDE.md's whole "Architecture
(Cloud-First)" section.

So "28 stores · 13K rows" is telling a normal user how big the **legacy manual Operations Report
upload** is this session — a number that can legitimately read as healthy-looking ("13K rows!")
while being functionally disconnected from whether the auto-pulled cloud data (what panels
actually render from, per `metric-source.js`) is current or complete. It's not lying, but it's
answering a question ("is there manually-uploaded data loaded") that most users never asked and
wouldn't know to interpret, while *looking* like a general "how much data do we have" readout.

**Recommendation, item by item:**
- **Version number: keep, for everyone.** Owner's own call, and it costs nothing — it's already
  just reading `window.__MERIDIAN_VERSION__`, no computation, no interpretation needed by the
  viewer.
- **"Data loaded"/"No data" dot: keep, but reconsider wording** — it's a reasonable low-key health
  cue ("did this session's load finish ok"), though it's duplicated with `AppTopbar`'s own "LIVE"
  pill (#7) — two different places showing variants of the same `ds.loaded` boolean. I'd keep one
  of them (this footer dot is the less crowded, less demanding-of-attention of the two) and retire
  the topbar "LIVE" pill into the Developer Strip per #7, rather than keeping both.
- **Store/row count: move to the Developer Strip, and fix what it counts while you're there.**
  For a normal user this answers no question they'd act on, and as measured above it's reporting
  on the manual-upload table specifically, which risks reading as "the data" when it's one
  last-resort fallback source among many. In the Strip, where the audience already understands the
  cloud-first/manual-fallback split, I'd either relabel it explicitly ("Manual upload: N stores,
  MK rows") so it's honest about scope, or — better, if it's easy — swap it for a real cloud-side
  count (e.g. distinct `loc`s seen across the auto streams this session loaded) so "how much data
  do we have" actually answers the question a normal reading of that line implies.
- **Site-performance green/yellow/red indicator (owner's new ask):** ground it in **startup
  load-time**, the one real, already-measured signal available today — `load-trace.js`'s existing
  waterfall (wall-clock time from first Supabase request to "quiet," already computed by
  `_summarize()`), thresholded into green/yellow/red (e.g. green <3s, yellow 3-8s, red >8s — exact
  cutoffs are his call, I'm not asserting measured thresholds I don't have). This needs the same
  "promote console-only instrumentation into a UI number" lift as Strip item #6 above — it is not
  new measurement, just new surfacing. Do **not** wire it to the build-budget numbers (not
  runtime-readable today, see #8) or to error/crash rate (not instrumented yet, see #8) — both
  would be fabricating a signal rather than reporting one that exists.

**Confidence:** High on what the store/row count is actually counting (traced directly, not
inferred) and that it's a legitimate normal-user-facing miscue; Medium on the exact green/yellow/
red thresholds (that's a judgment call for him once the number is surfaced at all).

**Tradeoff:** Relabeling or swapping the count's data source is a very small code change but does
change what number appears where today — worth a quick gut-check with him before touching it,
since "13K rows" might already be a number he personally watches for a different, legitimate
reason (e.g. noticing when a manual upload hasn't landed) that a blind swap to a cloud-count would
remove. Flagging, not blocking — this is exactly the kind of "ask before reversing a meaning
someone may rely on" case CLAUDE.md's Tier C routing is for.

---

## Summary of what moves where

| Stays on main topbar, everyone | Gated by role/perm, stays on topbar | Moves into Developer Strip (admin/owner only) | Retired |
|---|---|---|---|
| Settings gear (resized, #6) | SAGE (#1) | "LIVE" pill (#7, #9) | Topbar "📋 Pre-Brief" shortcut (#3) |
| Side-nav search (#4) | Log Something (#2, pending his on/off-mechanism choice) | "Auto-saved/Session age" (#7) | Topbar "🔍 Search" button (#4, keep ⌘K) |
| Version number (#9) | | Store/row count, relabeled or re-sourced (#9) | |
| "Data loaded" dot (#9, keep one copy) | | Supabase connectivity, last-login, startup load-time, (future) error rate (#8) | |

No application code was written for this pass, per the ask. Happy to scope implementation for any
one of these once you've picked which to move on.
