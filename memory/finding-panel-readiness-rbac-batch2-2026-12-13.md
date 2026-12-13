# Panel Readiness triage — Batch 2 (Priya, RBAC/gating), 2026-12-13

Dispatched from `memory/plan-panel-readiness-triage-2026-12-13.md`'s "Batch 2 — Priya: RBAC/gating
batch". Each item below was measured against the real code (`canSeePanel`/`hasPermission`/
`isPanelEnabledForRole`, or a direct render of the real component) before being fixed, per this
project's own "measure it, don't reason about it" standing rule — several of these turned out to
be a different, more specific bug than the one-line summary in the triage doc suggested.

## Fixed

### District Lens — real gap found and closed
`canSeePanel` (measured directly, not assumed) returned `true` for `area_supervisor` on
`district-lens`, because `SUPERVISOR_PERMS.analytics.district` is `true` (legitimately needed for
`priority-brief`, a real Patch-tier panel on the same key) — but `district-lens` is `kind:
'optional'`, so `rbac-tier-preset.js`'s own `PATCH_OUT` entry for it, and
`master-rbac-release-recommendation-2026-12-05.md` §2's explicit "district-lens (too abstract at
this altitude **despite having the permission**)" finding, never actually took effect:
`EXPRESSIBLE_KINDS` only lets the tier-preset mechanism suppress `nav`/`test-kitchen` panels, and
an optional panel's Panel Manager toggle runs through the identical `canSeePanel`/`sees()` gate —
nothing had ever closed this specific "despite having the permission" gap for this one panel.

**Fix:** one literal `disabledPanels: ['district-lens']` entry added directly to the
`area_supervisor` role in `DEFAULT_ROLES` (`src/engine/permissions.js`) — bypasses
`rbac-tier-preset.js`'s `EXPRESSIBLE_KINDS` filter entirely (that filter only governs what the
*tier-preset mechanism* writes; `isPanelEnabledForRole`/`canSeePanel` never cared about panel
`kind` at all). `analytics.district` itself is untouched, so `priority-brief` and every other
Patch-tier panel on that key are unaffected. Verified directly: `canSeePanel(districtLensPanel,
{roleId:'area_supervisor', roles: DEFAULT_ROLES})` now `false`; `om`/`do`/`vp`/`owner`/`admin`
still `true`; `priority-brief` still `true` for `area_supervisor`.

**Deliberately NOT done:** `aiscan`/`model-assign`/`dialedin` have the exact same "despite having
the permission" flag in the same §2 paragraph of the master-rbac doc, and would need the identical
treatment — not touched here, since they weren't named in this dispatch's scope. Flagging this as
a likely next Batch-2-style item rather than silently sweeping it in.

Also updated `dispatch-rbac-5tier-preset-2026-12-06.test.js`'s own "no optional panel is ever
disabled" guard test to allow this one named exception explicitly (its own prior comment already
anticipated this: "only allowed if it was in the pre-preset literal") — every other
role/optional-panel pair is still asserted clean.

### Stream Health — the real "not open to everyone" bug, and it's bigger than Stream Health
`data.opsVisibility` already correctly scopes the normal click path (nav entry, `onOpenModal`'s
`perm('data.opsVisibility')&&goRoute('stream-health')`) to District+ — that half shipped in
RBAC Stage 1 (#2201) and needed no further work. The actual live hole: `routePanel`'s initial
value is read straight from the URL (`routing.js`'s `parseRoute`, "a real URL always wins over the
stored default"), and **every** `routePanel===<id>&&h(...)` render site in `App.js` — Stream
Health included — renders the real component with *zero* permission check of its own. A
bookmarked/shared `?panel=stream-health` link lands any signed-in role, including `manager`/
`sm_am_dm` who can't even see the nav entry, directly on the real `StreamHealthPanel` — refresh
button (triggers a live GitHub Actions org-wide sync) included.

**Fix, two parts:**
1. A generic `routePanel` permission-guard `useEffect` in `App.js` (`if (routePanel &&
   !seesPanel(PANEL_BY_ID[routePanel])) goRoute(null)`) — closes this for **every** `route:true`
   panel, not just Stream Health, since there's no per-panel way to bail individually at the
   render sites. Keyed on `[routePanel, effectiveRole]` so a "View as Role" switch while a
   now-disallowed panel is open also backs out of it.
2. A synchronous `seesPanel(PANEL_BY_ID['stream-health'])&&` added directly at Stream Health's own
   render site, belt-and-suspenders against the one-frame flash an effect-only fix would still
   allow (the effect only runs *after* the first paint).

**Scope note:** the generic effect is a real, broad fix — it affects every `route:true` panel in
the registry, not just the six named in this batch. I judged this in-scope rather than a
sweep-beyond-mandate, because (a) it's the *mechanism*, not a new policy decision — it only ever
removes access that `seesPanel` already says is disallowed, never grants anything, and (b) doing
it panel-by-panel would mean leaving the identical hole open on every panel I didn't happen to
touch this round. Flagging it explicitly here rather than asserting it's obviously fine: **every
other `route:true` panel with a real (non-`null`, non-universal) perm key had this same latent
direct-URL bypass before this fix**, not just the ones this dispatch was asked to look at. Also
added the same synchronous render-site check to `my-reports` (Reports Hub) specifically, since it
was named in-scope; did not add it to every other route panel (that would be the sweep).

### Reports Hub — the real gating gap was the subscription launch path, not the catalog tiles
`reportsCatalog(can)` (`src/app/reports-catalog.js`) already perm-filters the direct-launch
catalog TILES correctly (`!d.perm || can(d.perm)`) — that part was never broken. The real gap:
the 5 "My Reports" **subscription** types (`above-store`/`calendar`/`visit-readiness`/
`smg-voice`/`weekly-count-status`) are deliberately *not* perm-filtered in the catalog ("reaching
this screen at all already requires `analytics.dashboard`" — true, but `above-store` itself needs
the much narrower `analytics.district`), and `App.js`'s `onLaunchSubscription` handler had no
gate of its own either — so any role (down to `manager`/`sm_am_dm`) could create and launch an
Above-Store One-Pager / district rollup subscription via My Reports with zero gate, bypassing the
panel's own registry perm entirely. The other 4 subscription types are gated on `analytics.store`
(universal across every role today) or `perm:null` (`events`), so this was a real, exploitable gap
specifically for `above-store`.

**Fix:** each `onLaunchSubscription` branch now checks the exact same perm its target panel's
registry entry requires before navigating (`analytics.district` for `above-store`, `analytics.
store` for the other three); `onOpenPanel` (the direct-launch tiles) now re-checks `seesPanel`
before `goRoute` too, as defense-in-depth against a future catalog entry that forgets to filter.

### What You Can Do (role-explainer) — now reflects real per-user/role overrides
Confirmed real: `RoleExplainerPanel` re-derived the OLD pre-override formula inline
(`(!p.perm||hasPermission(...))&&isPanelEnabledForRole(...)`) instead of reusing `App.js`'s
`seesPanel` (the composed `canSeePanel` + `panel_access_overrides` + systemwide-kill-switch gate
the real sidebar renders from) — exactly byte-identical to today's formula with no overrides in
play, and silently wrong the moment a real override row exists (a "Time Off only" DENY lockdown,
or a role-scoped ALLOW grant beyond the template). Fixed by threading `seesPanel` through as a
prop, with a fallback to the old formula when the prop isn't supplied (so an existing caller/test
that predates this still gets a sane answer). Verified with two new tests that would fail if this
reverted: a per-user DENY hiding a normally-visible panel, and a per-user ALLOW surfacing a
normally-hidden one (`pricing-engine`, already in `gm.disabledPanels`).

### Forms Library — gated by cascade-level tier (a judgment call, flagged as such)
Took no role prop at all before this — every blank review-form cascade level (Owner→DO district
scorecard, DO→Supervisor patch scorecard, Supervisor→GM store scorecard) rendered to every signed-
in role. `one-pager.js`'s own `resolveDiscussionNames` confirms the review direction each level
implies. Fix: `visibleCascadeLevels(userRole)` shows a level to the tier that fills it out
("the LEADER completes it before the discussion with their own superior" — this panel's own
header comment) plus every tier above it, reusing `rbac-tier-preset.js`'s existing `TIER_OF_ROLE`/
`TIERS` ordering rather than inventing a new one. **This is a judgment call, not a pre-existing
documented decision** — I'm confident in the direction (matches the owner's repeated "revealing
upstream is useful and warranted" principle, e.g. `shift-roster.js`'s 2026-11-11 quote) but the
exact tier cutoffs are my own reasoning from the panel's own content, not a verbatim owner
instruction. Easy to adjust (one object literal, `CASCADE_MIN_TIER`) if the owner wants a
different cut.

### Troubleshooting — already fixed, same day, before this dispatch started
Verified directly: `c383c2ae` (v6.086, "hide internal data-pipeline commentary from non-admin/
developer viewers", #2360) already gated the Developer-mode toggle behind `canSeePipelineDetail`
— the exact "gate its 2 sub-panels by role" ask. No action taken; re-verified rather than
re-implemented, per this project's "verify against the actual code before assuming a 'next up'
item is undone" rule.

## Flagged, not implemented — genuine design questions

### Task Queue — "scope to own items" needs a schema decision, not a filter flip
Measured: neither `tasks` nor `feature_requests` rows carry any user-identity column at all.
`feature_requests`' `submitted_by` is a free-text display name typed at submission (default
"Anonymous"), never a `profiles.id`; plain `tasks` rows (the original internal dev/ops queue, SAGE's
🐞 Log flow included) have no author field whatsoever. Every edit path (`canEditDevFields`, status
changes, etc.) is also unscoped by author today — this was never built as a per-user system.
Implementing "my own items only" for real needs: (1) a new `created_by`/`user_id` column — schema/
DDL, Tier C; (2) a product decision on whether Feature Requests (explicitly designed as a shared,
publicly-votable roadmap, dispatch #194) should ALSO be scoped per-user, which reverses that
documented design; (3) a decision on who still sees the whole backlog for triage (admin/owner
presumably, but not decided); (4) what the ~34 existing unowned rows show as, to whom. Flagged to
the owner rather than attempting a fragile `submitted_by`-name-matching approximation that
wouldn't even cover plain Task rows. Nav-destination move to Help is Reyes's half, untouched here.

### Security panel "unlock all names" — flagged, not applied; the cited policy's own precedent is split
Checked the primary source (`memory/finding-dossier-coaching-library-2026-11-11.md` §7, "PII
boundary — RESOLVED") directly rather than trusting the triage doc's own paraphrase. The dossier
resolution's *actual* text explicitly says the self-incrimination-avoidance instinct is **not**
the policy ("owner called it 'moot'... show every party by name... a subject sees their own
unmasked history"). But the dispatch's own framing of this task ("never self-incriminating") is
exactly the OLDER, since-superseded fragment of that same quote. Complicating it further: a
SEPARATE owner statement from the SAME day, in a different context
(`src/engine/shift-roster.js`'s header, verbatim: *"I am no longer concerned about masking names
except for the rule about masking when it self incriminates a user to that role or someone below
them"*) reaches the OPPOSITE conclusion for automated finding-text narration. Security panel's own
current mechanism (`securityPanelAccess` + `RevealName`, a logged click-to-reveal, last touched
2026-10-28) was never audited against either resolution. Given two directly conflicting resolved
precedents in the same domain on the same day, and no access to the owner's actual raw "unlock all
names" note (only the triage doc's secondhand summary), I'm not confident which one the Security
panel should follow — applying the wrong one risks either a real privacy overstep or leaving a
real owner ask unaddressed.

There's a third plausible reading too, found while checking the live mechanism: `org_config.
gm_identity_reveal_enabled` (the flag that already gates `manager`/`gm` reveal access) has a
`loadGmIdentityRevealEnabled()` read path but **no in-app write path anywhere** — it can only be
flipped via a direct SQL update today, never through Settings/Admin. "Unlock all names" could
just as plausibly mean "give me an in-app toggle for the flag that already exists" (a small,
unambiguous UI build) or "flip it to `true` right now" (a one-time data change) as it could mean
the dossier-policy re-application above. Three different scopes of work, three different answers
— stopped and flagging per this dispatch's own explicit instruction, rather than guessing which
one.

## Cross-cutting finding, for the record
The Stream Health direct-URL bypass (closed above with a generic fix) is evidence the "RBAC audit,
not just the notes that mention it" recommendation in the triage plan's own §"Cross-cutting
recommendations" is correctly aimed — this is a *mechanism* gap (every `route:true` panel's render
site trusts the click-path gate alone), not a per-panel oversight, and it's now closed for all of
them by the one generic guard. Worth keeping on the quarterly RBAC sweep the triage doc already
recommends, to catch it again if a future `route:true` panel's render site is added without going
through the same pattern.
