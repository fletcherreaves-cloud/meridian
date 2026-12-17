# Alert quality before any alert reaches a store role (card req-1797365100007, role plan 7 of 10), 2026-12-17

Written against main at v6.201. The card was written on v6.146; every item was re-measured on current code
first, then only what was still missing was built. No owner data values are recorded here (public repo).

## Re-measure: what was already true on main before this change

| Item | State on main at v6.201 | Evidence |
|---|---|---|
| (g) "Theft Signal" wording | ALREADY TRUE. Renamed "Sales and guest count moving apart" (card 4, 2026-12-15) with `onlyRoles` area_supervisor and up, so a GM never sees it. | `morning-brief.js` `GC_SALES_DIVERGE`; `dispatch-curated-home-role-arg-2026-12-15.test.js` |
| Cash card store identity | Already fixed (title carried no store name): `findingsToFeedItems` prefixes the store. | `dispatch-needs-you-today-cash-card-2026-12-15.test.js` |
| Cash numbers | Already one evaluator, settled-first: `cash-integrity.js` feeds `buildBrief`, so the card's figure is the evaluator's. | `cash-integrity.js`, `pipeline.js` `buildBrief` |
| Bell "99+" vs list | Mostly fixed by card 10 (badge and list share the same visibility predicate, list reaches 100 rows). Duplicate re-fired rows still counted separately. | `shell.js` `NotificationBell`, `app-notifications.js` `countVisibleUnread` |
| (a) one card per store per cause | NOT DONE. Nothing keyed on cause; a cash finding plus a deposit finding, or `dt-` plus the OEPE finding, plus `ly-` and `gc-`, were separate cards (the existing home test even asserted two cards for one store/cause). | `home-needs-you-today.test.js` before this change |
| (b) rank by dollars | NOT DONE. `rankAttention` was severity first, dollars second. | `attention-feed.js` |
| (c) at most 5 + "see all" | NOT DONE. The tile had been uncapped on purpose (owner report 2026-12-13, scroll body, every item reachable); card now asks for 5 with a link, so the tile shows 5 and the link opens the full list. | `at-a-glance.js` `NeedsYouTodayTile` |
| (d) number, target, one action | PARTIAL. Titles/detail carried number and target; the action was a canned prose tail, identical on every cash card. | `cash-integrity.js` text |
| (e) no fallback/missing-feed cards | NOT DONE. Findings had no evidence field; the Brief borrowed a Glimpse or Cash row up to 7 days away; sales/guest/speed detectors ran on stores with no recent data. | `morning-brief.js` `eMatch`, `attention-now.js` |
| (f) Brief OEPE = Service | NOT DONE. Brief took 3-Peaks average (manual) first, then Σuntilserve/Σcars (with parked time), and a hard 0 when 3-Peaks rows were all zero. dt-sos uses `oepeSeconds` (store and held time subtracted). | `morning-brief.js` `darOepe`, `dt-speedofservice.js` |

## What shipped

- `src/engine/alert-quality.js` (zero imports): `causeOf`, `isUsableAlert`, `dedupeAlerts`, `rankByDollars`, `actionFor`,
  `shortWhat`, `prepareAlerts`, `topAlertsFor(scope, n)`, `dedupeBriefFlags`, `dedupeNotifications`. One cause map for the
  feed, findings and Brief rule ids.
- `attention-feed.js` `buildAttentionFeed` runs `prepareAlerts` (usable, then deduped) and ranks by dollars, so Needs You Today,
  Needs Attention (`AttentionPanel`) and anything else reading the feed share it. `findingsToFeedItems` carries `rule` and `basis`.
- `finding-rules.js` `attachFindingMeta` sets `basis` from `p._cov` (fewer than 5 real days = thin) and from the cash evaluator's
  masked-zero level (unverified). `RULE_COVERAGE_KEY` is the rule to coverage-counter map.
- `attention-now.js`: `useAttentionFeed` drops sales/guest-count/speed rows for a store with no value in the last 3 closed days and
  all window rows when the range says `isFallback`; new `useTopAlerts({ds,stores,dateRange,locs,isAcked,n})`.
- `at-a-glance.js` tile: `topAlertsFor` (5 cards), "Do today:" line, "+N related flags folded in", "See all N alerts" link.
- `dt-station-math.js`: `stationAvgSec`/`fallbackSecFor`/`accumulateStation`/`newStationCell` moved verbatim out of
  `dt-speedofservice.js`; `dayOepeFromDarRows`. The Brief's `useBriefDarByLoc` finishes each store's day OEPE with them.
- Brief: OEPE order is DAR (dt-sos math), shared resolver, Glimpse, then 3-Peaks, each required to be positive; Glimpse/Cash/3-Peaks
  windows tightened from 7 or 3 days to the same plus/minus 1 calendar day `nearby` already used; flags deduped per cause per store
  with `dollars` on the two rules that have an honest figure.
- Bell: `countVisibleUnread` and the dropdown call the same `dedupeNotifications`; the poll selects `loc,resolve_key,created_at`.

## Judgement calls (flag these to the owner)

1. **Dollars first, severity only breaks ties.** Literal reading of "rank by dollars at stake". A critical with no honest dollar
   figure (food safety, stale data) sorts after every card that has one, so it can sit behind "See all". The one exception is a store-less
   critical (data health, e.g. stale sales data), which leads because every dollar below it is suspect. If the owner wants store
   criticals pinned too, it is a one-line change in `rankByDollars`.
2. **Authority rule for cash.** The cash evaluator's finding wins the cash cause even when a deposit finding has a larger own estimate;
   the deposit finding is folded in. Keeps one cash computation (standing rule), never a second.
3. **"Cash cards match cash_sheet_daily" now means match `cash-integrity.js`'s settled-first value** (owner ruling 2026-12-15, Operations
   Report first). Not reverted. The fixture has an emailed snapshot that breaches while the Operations Report is on target; no card.
4. **WATCH "unconfirmed" cash cards still show** (owner-approved 2026-12-15, they say plainly they are not escalated). Only the
   masked-zero "unverified" tier is treated as a fallback number and dropped from cards. Dropping unconfirmed too would hide the case
   where the ops_report feed has stopped.
5. **Findings flagged `suspect`** (input implausible before the cap) no longer reach a card at all; previously shown with a warning.
6. The Brief has no 5-card cap: it is the full per-store report. Its fix is dedupe, OEPE and the fallback-window tightening.

## Measurement (all through real consumers, happy-dom)

`src/__tests__/dispatch-alert-quality-2026-12-17.test.js`: tile render with duplicate causes, a thin-window value and a missing feed;
bell render; Brief vs a rendered Drive-Thru Speed of Service panel on the same rows (the old formula read 10 s high on the fixture).

## Open

- AttentionPanel (Needs Attention) still groups by store with its own crit/warn buckets; it reads the deduped, dollar-ranked feed but
  was not otherwise restyled.
- EOM count notifications (separate table) are not deduped by the bell; each is a distinct store/period row.
- Vera's "My store today" should call `topAlertsFor({ items, locs }, 3)` (or `useTopAlerts({..., n:3})`).
