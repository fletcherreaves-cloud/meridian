// @ts-nocheck
export default {version:'6.115', date:'2026-12-14', changes:[
  'Daily Brief (Morning Intelligence Brief): real location/role scope selector + standard '
  + 'export/print controls, replacing the old one-off "📤 Export Brief" raw-.html-file download. '
  + 'Owner ask, verbatim: "swap out the export control for our standard print control options... '
  + 'figure out how we are originally intended it should drive off of the selection on the top '
  + 'nav bar... should arrive off of the roll gating and once we determine that, should we just '
  + 'simply have a scope selector on that panel."',
  'Investigated first, per CLAUDE.md\'s "measure it" rule, rather than guessing: this panel '
  + 'received NO `stores`/locScope/accessibleLocs prop at all. computeMorningBrief built its '
  + 'store list from the literal STORE_NAMES constant (all 27-28 stores, always), completely '
  + 'ignoring both the global top-nav All/OK/FL pill and the signed-in role\'s own access -- RLS '
  + 'already scopes `ds` itself server-side, but the brief still rendered a blank "NODATA" card '
  + 'for every OTHER store a restricted role has no access to, instead of simply not showing it.',
  'Fix: `stores` is a new, optional/additive prop (App.js now hands this panel the SAME '
  + 'role+locScope-scoped `aagStores` list At A Glance already uses) and the panel builds the '
  + 'identical All→State→Patch→Store LocationSelector every other scoped report in the app uses '
  + '(analytics.js\'s brief generator, Opportunity $, Pay Rate History) over that list -- '
  + 'narrowing further in-panel can only ever narrow within what the top nav + role already '
  + 'allow, never widen past it. `computeMorningBrief` gained a matching optional `scopeLocs` '
  + 'param; every existing caller that omits it (tests, CuratedHomePanel) keeps today\'s "every '
  + 'store" behavior byte-for-byte. Replaces the old `supervisorFilter` pill row, which only hid '
  + 'cards from the display list without touching the KPI pulse counts above them (its own '
  + 'inconsistency) and duplicated the same patch grouping LocationSelector\'s "patch" tier '
  + 'already derives from `supervisorOf()` -- a control that already existed here under a '
  + 'different name (CLAUDE.md\'s "check whether a helper exists before writing one").',
  'Export/print: the old "📤 Export Brief" button did a raw Blob+anchor-click .html FILE '
  + 'DOWNLOAD -- neither of the app\'s two real conventions (ExportDropdown\'s CSV/JSON, or '
  + 'printHtml()\'s in-page print overlay), and a user had to separately open the downloaded '
  + 'file and print it themselves. Now: a standard ExportDropdown (CSV/JSON of the scoped '
  + 'brief\'s per-store rows) + a dedicated 🖨 Print button that hands the SAME rich, formatted '
  + 'brief report (district pulse, color-coded store cards, flags, actions -- unchanged content, '
  + 'renamed exportBriefHTML → buildBriefHTML, now a pure string-builder) to printHtml()\'s shared '
  + 'in-page overlay, same mechanism every other print flow in the app already uses (and the '
  + 'reason it replaced window.open+document.write app-wide: that pattern silently failed to '
  + 'open a second tab on iOS, especially inside the home-screen PWA, with no way back short of '
  + 'force-quitting).',
  'Verified live against the real dev session pointed at production Supabase: Scope dropdown '
  + 'shows the real All/FL/OK/6 real supervisor patches/27 real stores; picking FL narrows the '
  + 'brief from 28 stores/26 flags to 7 stores/3 flags (confirms the KPI pulse itself is scoped, '
  + 'not just the card list below it); Export opens with real CSV/JSON/HTML-report options; '
  + 'Print opens the real formatted report in the standard overlay with working Print/Close '
  + 'buttons. 17 existing morning-brief/curated-home test files (134 tests) pass unmodified.',
]}
