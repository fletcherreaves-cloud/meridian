# Reports hub: what shipped in v6.200 and what is deferred (2026-12-17)

Card req-1797366000009 ("Reports 3: the Reports hub"). Follows `plan-reports-hub-mapping-2026-12-16.md`.
Owner condition (Dec 16): no unique report is lost. Nothing was deleted or renamed; no schema.

## Shipped

- **Exactly 17 reports** in `src/app/reports-catalog.js` (`REPORTS_17`), in eight question groups
  (`REPORT_GROUPS`): Today (Scorecard, Form completions), Sales (Sales channels, Item velocity, What moved
  sales, Performance trends, Forecast accuracy), Speed (Drive-thru speed), Cash and food cost (Cash and
  controls, Food cost and inventory, Supplier efficiency), People (Labor opportunity cost, Pay rate history),
  Guests (Guest experience, Visit readiness), Leadership (Leaderboards), Custom (Custom reports).
  The old ~40 cross-listed tiles, seven categories and five subscription tiles are gone from the hub.
- **Role gating through the one existing gate.** `reportsCatalog(sees)` takes App.js's `seesPanel`
  (bundles, `panel_access_overrides`, systemwide hold, legacy perm). A report is listed only if the reader can
  open at least one of its screens; the card opens the first screen they can open and lists only the other
  screens they can open. No second permission list.
- **Pins and recents** in `src/views/reports-hub.js`. Pins: `user_settings` key `reports_hub_pins` through
  `blob-sync.js` (`pushBlob`/`hydrateBlob`), cross-device. Recents: last 5, `localStorage` only. A saved pin
  the reader can no longer open is not shown.
- **Moves.** New `tools` section in `SECTIONS`; Delivery Reconciliation (still `test-kitchen`), GM Letters and
  Pricing Engine moved there. Events (already `planning`) and Performance Reviews (already `people`) are no
  longer cross-listed in the hub. No panel id changed.
- **No old report lost.** Every one of the 26 old `section:'reports'` screens is still a registry panel with
  its route. 22 of them are a screen of one of the 17 (shown on its card under "Also in this report"),
  and the other four are `my-reports` (the hub), `leader-one-pager` (folded into Above-Store behind a scope
  selector since #190) and the two moved to Tools (`gm-brief`, `delivery-reconciliation`). Tests pin this.

## Where each old screen went

| Report | Primary screen | Also in this report |
|---|---|---|
| Scorecard | one-pager | above-store (Leadership view + subscription email), operator-summary, targets-vs-actual, location-dossier, loc-intel |
| Form completions | forms-completion | |
| Sales channels | channel-mix | delivery-mix |
| Item velocity | item-velocity | |
| What moved sales | weather-impact | price-change-impact, promo-roi |
| Performance trends | trend-report | fob-reference-table (Projections Trend) |
| Forecast accuracy | forecast-reports | |
| Drive-thru speed | dt-sos | dt-oepe-report, daypart-oepe-report |
| Cash and controls | loss-prevention | cash-variance-pattern |
| Food cost and inventory | eom-dashboard | controls-food-cost-link, weekly-count-status, spot-check-ruler-report |
| Supplier efficiency | conversion-efficiency | oil-efficiency |
| Labor opportunity cost | labor-opportunity-cost | |
| Pay rate history | pay-rate-history | |
| Guest experience | smg-voice | graded-visits, customer-complaints |
| Visit readiness | visit-readiness | |
| Leaderboards | ranking | |
| Custom reports | custom-reports | report (Daily Performance Scorecard, the starter template) |

What a GM reader sees today (bundle model, default bundles): Scorecard (opens Targets vs Actual, then
Location Dossier) and Custom reports (opens the Daily Performance Scorecard). The GM bundles do not hold
`one-pager`, the builder, the cash, speed or guest screens, so the hub shows less than the old hub did.
That is the sidebar's own decision applied honestly, not a hub rule.

## Deferred, and why

1. **Members are links, not tabs.** The mapping plan says old screens become tabs of their new home. Building
   a tabbed Scorecard (seven screens, three print layouts, the Above-Store subscription email, Targets vs
   Actual as a full tab) is a separate, risky build. Until it lands the members open as their own screens.
2. **Members keep their own sidebar entries.** I tried `kind:'internal'` + `host:` for the 13 secondary Reports
   screens and **reverted it**: `rbac-tier-preset.js`'s `EXPRESSIBLE_KINDS` is `nav` + `test-kitchen`, so an
   `internal` panel can no longer be restricted by a role's `disabledPanels`. The tier-preset tests caught it
   (sm_am_dm/price-change-impact, sm_am_dm/fob-reference-table, area_supervisor/controls-food-cost-link,
   vp/dt-oepe-report all flipped from hidden to visible for a role on the legacy model). Hiding them from the
   sidebar needs a deliberate RBAC mapping (host's perm or bundle), so it waits for the tab build.
3. **DONE WHEN 2, the same export menu (Print, PDF, CSV, Excel, Share) on all 17: NOT DONE.** Measured per
   primary screen (`ReportShell` = Print/CSV/Excel/PDF in the Export menu, plus Share from `RoutePanelShell`):
   - On the shared menu (7): Sales channels, Item velocity, What moved sales, Cash and controls, Supplier
     efficiency, Labor opportunity cost, Custom reports.
   - Own partial export, not the shared menu (3): Performance trends (CSV, print), Food cost and inventory
     (CSV, print), Guest experience (CSV, print).
   - No export menu on the primary screen (7): Scorecard (one-pager prints its own layout), Form completions,
     Forecast accuracy, Drive-thru speed (the two OEPE members do have the shared menu), Pay rate history,
     Visit readiness, Leaderboards.
   Fix is to move each onto `ReportShell` (or lift its export menu into `RoutePanelShell`), per report.
   No fake menu items were added.
4. **DONE WHEN 4, any report emailed weekly from My Reports: NOT DONE, and it is bigger than a UI change.**
   `report_subscriptions` rows are saved launch configurations (`{id, report, scope, period, panels, label}`),
   not scheduled sends: nothing in `scripts/` or `supabase/functions/` reads them. The scheduled emails that
   exist are the separate `email_digest_subscriptions` digests (`email-digest-catalog.js`). Needs: a schedule
   field on the subscription, a server-side renderer per report, and a sender. The five saved-launch report
   types (Above-Store, Events Calendar, Visit Readiness, Guest Voice, Weekly Count Status) keep working; the
   Above-Store subscription email format is untouched. Needs an owner decision on schema (a `schedule` field
   inside the existing `subs` jsonb needs no DDL; a send log would).
5. **Forecast accuracy** does not yet carry District View's MAPE leaderboard (it is a nav view, not a registry
   panel). **Location Dossier** coaching library moves whole when the Scorecard tab build happens.
6. **SAGE.** `supabase/functions/sage-chat/prompt-snapshots.js` was regenerated (the nav directory now has a
   Tools section). It goes live only when `sage-chat` is redeployed; that is an owner step.

## Tests

`src/__tests__/dispatch-reports-hub-17-2026-12-17.test.js`: exactly 17 for a reader who can open everything,
the 17 names and 8 groups, every screen id real, the 26-screen accounting, moves, GM-role render (listed set
is exactly Scorecard and Custom reports, never a screen the role cannot open), systemwide hold, pins,
recents. Retired as superseded (they pinned the old ~40-tile catalog): `reports-catalog-phase3/4/5`,
`reports-catalog-tier1`, `reports-catalog-tier3`, `reports-hub.test.js`. Updated: `shell-nav-snapshot`
(Tools section), `dispatch-panel-access-overrides-wiring` (pricing-engine section), KB reports-hub article
test. Bundle: eager 835.94 KB before, 836.00 KB after (budget 850).
