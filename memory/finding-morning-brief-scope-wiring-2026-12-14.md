---
name: finding-morning-brief-scope-wiring-2026-12-14
description: "Owner ask: swap Daily Brief's one-off 'Export Brief' for the standard export/print controls, and figure out whether the panel's store scope is meant to follow the top-nav location pill and role gating, or needs its own selector. Measured: neither was wired in -- the panel built its store list from the literal STORE_NAMES constant, ignoring both. Fixed by reusing the SAME role+locScope-scoped `aagStores` list At A Glance already receives, plus the same All->State->Patch->Store LocationSelector every other scoped report in the app uses."
metadata:
  type: finding
---

# Daily Brief (Morning Intelligence Brief): scope wiring + export/print controls (2026-12-14)

## The ask

Owner, verbatim: *"let's swap out the export control for our standard print control options. Well
formatted and also need to figure out a better way to adjust the scope of what we're looking at.
See if you can figure out how we are originally intended it should it drive off of the selection
on the top NAV bar should arrive off of the roll gating and once we determine that, should we just
simply have a scope selector on that panel to make it easy to see what we want to see."*

## What was measured, before changing anything

- `MorningBriefPanel` (`src/features/morning-brief.js`) was called from App.js as
  `h(MorningBriefPanel,{ds,settings,customSignalDefs,darRows,refreshDar,effectiveRole})` -- no
  `stores`, `locScope`, or `accessibleLocs` prop at all.
- `computeMorningBrief(ds, targetDate, darByLoc, managersByLoc)` built its own store list from
  `Object.keys(STORE_NAMES)` -- the literal, static, full-org constants map. Not derived from
  `ds`, not derived from any role- or nav-scoped list.
- Net effect: the global top-nav All/OK/FL pill had **zero** effect on this panel. A restricted
  role's own RLS-scoped `ds` meant their OWN store's data was correct, but every OTHER store in
  the org still got its own blank "NODATA" severity card -- the panel never knew to simply not
  list them.
- The panel DID have its own `supervisorFilter` ('ALL' + a button per `supervisorGroups()` key),
  but it only filtered the already-computed `brief.stores` DISPLAY list -- the KPI pulse counts
  (red/amber/green/noData, total flags) above it were always computed over the full unfiltered
  set regardless of which supervisor was picked. An inconsistency of its own, not a real fix.

## The established pattern this app already has for exactly this

`analytics.js`'s own scoped-brief generator (its "Opportunity $"-style AI brief) already solved
this identical shape of problem: a panel receives a role+locScope-pre-filtered `stores` list from
App.js (there, the SAME `aagStores` memo At A Glance consumes), then builds its OWN
`LocationSelector` (`mode:'full', variant:'dropdown'`) over THAT list via
`buildLocationHierarchy`/`locationSelectorLocs` (`src/components/PanelControls.js`). The
selector's "All" option means "everything in the pre-filtered list", never wider than what the
top nav + role already allow -- narrowing in-panel is always a subset operation on top of that,
never a way to escape it. This is also used by Pay Rate History and other scoped reports.

## The fix

1. **App.js**: `h(MorningBriefPanel,{...,stores:aagStores})` -- reuses the existing `aagStores`
   memo (role/View-As-Role scope ∩ the top-nav locScope pill), zero new derivation. Also fixed
   the subtitle's hardcoded `Object.keys(STORE_NAMES).length` (always "28 stores") to read
   `aagStores.length` instead, so it reflects the real scope too.
2. **`computeMorningBrief`**: gained a new, optional 5th param `scopeLocs`. `undefined` (every
   existing caller that doesn't pass it -- tests, `CuratedHomePanel`) keeps today's "every store
   in STORE_NAMES" behavior byte-for-byte. An explicit list (even `[]`) is respected as the real
   scope, including the "zero stores in scope" case (a role/patch selection matching nothing),
   which stays zero rather than silently falling back to everything.
3. **`MorningBriefPanel`**: added `stores` prop (optional), built a `locTree`/`locSel`/
   `LocationSelector` exactly matching analytics.js's own pattern, computed `activeLocs` via
   `locationSelectorLocs`, and passed it into `computeMorningBrief`. Removed the old
   `supervisorFilter` state + its pill row entirely -- the LocationSelector's "patch" tier
   (derived live from `supervisorOf()`, same source as `buildLocationHierarchy` everywhere else)
   replaces it, and now correctly narrows the KPI pulse too, not just the card list.
4. **Export/print**: the old `exportBriefHTML(brief)` built the SAME rich, formatted HTML report
   it always did (district pulse, color-coded store cards, flags + actions) but ended with a raw
   `Blob`+anchor-click **file download** -- neither of the app's two real export conventions
   (`ExportDropdown`'s CSV/JSON, or `printHtml()`'s in-page print overlay). Renamed to
   `buildBriefHTML` (pure string-builder, no side effect), and the button now calls
   `printHtml(buildBriefHTML(brief), {autoPrint:false})` -- the same shared overlay/iframe print
   flow that replaced `window.open`+`document.write` app-wide (see `print-html.js`'s own header:
   that old pattern silently failed to open a second tab on iOS, especially inside the
   home-screen PWA, with no way back short of force-quitting). Also added a standard
   `ExportDropdown` (CSV/JSON of the scoped brief's per-store rows: store, supervisor, severity,
   flags, sales, projected, vs-proj%, OEPE, KVS, labor%) alongside it -- `ExportDropdown`'s own
   built-in "HTML Report / Print" option is a separate, generic flat-table print (not the rich
   narrative brief), so keeping a dedicated Print button for the real brief report is correct,
   not redundant.

## Verification (live, against the real dev session pointed at production Supabase)

- Scope dropdown renders the real hierarchy: All Locations / FL / OK / the 6 real supervisor
  patches (Amanda Estrada, Ashley Podraza, Brad Denley, Krystiana Langford, Robert Spencer,
  Steven Vaughn, ZüKarr Eaves) / all 27 real stores.
- Picking "FL" narrowed the brief from **28 stores / 26 flags** to **7 stores / 3 flags** --
  confirms the KPI pulse itself is scoped now, not just the card list below it.
- Export dropdown opens with real "📊 Download CSV / 📋 Download JSON / 📄 HTML Report / Print"
  options (the generic ExportDropdown behavior, unmodified).
- The dedicated 🖨 Print button opened the real formatted brief report inside the standard
  printHtml overlay, with working Print/Close buttons -- confirmed via a real click + DOM check
  (one `<iframe>` appended to `document.body`, zero console/page errors).
- 17 existing morning-brief/curated-home test files (134 assertions) pass unmodified; the one
  existing direct-render test (`dispatch-morning-brief-date-picker-stays-put-2026-11-21.test.js`)
  mounts `MorningBriefPanel` with no `stores` prop at all and still passes, confirming the
  optional/additive contract holds.
