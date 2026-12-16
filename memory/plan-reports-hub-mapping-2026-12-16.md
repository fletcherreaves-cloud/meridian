# Reports hub: old-to-new mapping (2026-12-16)

Owner approved the 17-report Reports hub (The Pass card req-1797366000001 (c), plan cards
req-1797366000007/8/9) on one condition: *"I don't want to totally lose any reports that may be
unique or used in the future... Can always hide things if we think we ever need to come back to
them."*

**Rule for every merge:** no screen is deleted. Each old report either becomes a tab of its new
home or stays as a hidden panel (`kind:'internal'` in `src/app/panel-registry.js`) that its old
link and deep links still open. Anything only that old screen does (a print layout, a
subscription email format, a drill-down) is carried into the new home as a tab or option before
the old entry leaves the nav.

Measured against `panel-registry.js` on main at the time of writing: 26 panels carry
`section:'reports'`. Every one is accounted for below.

## The 17 reports and what goes into each

| New report | Built from (current screens) |
|---|---|
| Scorecard | Store One-Pager, Leadership One-Pager, Above-Store One-Pager (subscription email), Org Summary, Targets vs Actual (vs-target view), Location Dossier and Market Intelligence (store profile tab) |
| Leaderboards | Leaderboards (unchanged) |
| Drive-thru speed | DT Speed of Service (Analytics), DT OEPE w/o Parked, OEPE w/o Parked by Daypart |
| Cash and controls | Controls Summary (rebuilt), Cash Variance Pattern (day-of-week tab) |
| Food cost and inventory | Inventory Control (entry), Controls and Food Cost Linkage, Weekly Count Status (subscription), Weekly Inventory Check |
| Supplier efficiency | Conversion Efficiency Ratio, Oil Efficiency |
| Performance trends | Performance Trends, Projections Trend (FOB L3M/L6W table) |
| Sales channels | Channel Mix, 3PO Delivery |
| Item velocity | Item Velocity (unchanged) |
| What moved sales | Weather Impact, Price Change Impact, Promo / Discount ROI (Operations) |
| Labor opportunity cost | Labor Opportunity Cost (rebuilt with the one-sentence answer) |
| Pay rate history | Pay Rate History (unchanged) |
| Forecast accuracy | Forecast Reports, District View's MAPE leaderboard |
| Guest experience | Guest Voice (subscription), Graded Visits, Customer Complaints |
| Form completions | Form Completions (unchanged) |
| Visit readiness | Visit Readiness (unchanged) |
| Custom reports | Custom Report Builder, with Daily Performance Scorecard as a starter template |

## Moved out of Reports, not removed

- Delivery Reconciliation, GM Letters, Pricing Engine go to Tools.
- Events Calendar goes to Planning.
- Performance Reviews go to People and HR only.

## Where unique content is most at risk (check before each merge)

- **Scorecard** collapses seven screens. Keep each one-pager's print layout as a format option.
  Keep the Above-Store subscription email exactly as sent today. Targets vs Actual must stay a
  full tab with its per-metric tolerance colors (direction-aware since v6.184), not shrink to a
  single column.
- **Location Dossier** carries the coaching library (`finding-dossier-coaching-library-2026-11-11`).
  It moves whole, as a tab.
- **Weekly Count Status** and **Guest Voice** are subscriptions. The email must keep going out
  unchanged after the screen moves.
