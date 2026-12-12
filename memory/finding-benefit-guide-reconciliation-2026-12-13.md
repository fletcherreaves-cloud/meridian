# Benefit Guide reconciliation (2026-12-13)

## The ask

Owner uploaded a fresh "2027_MCDOK_MANAGER_BENEFIT_GUIDE.pdf" (20 pages), described as containing
"updated revisions to benefit guide" relative to whatever `src/engine/time-off-grants.js` currently
encodes, and asked for it to be reconciled against the code. He also volunteered a clarification
(live, verbatim) on vacation/PTO eligibility timing, plus an unconfirmed note on what happens if
someone takes time before they're officially eligible and then quits.

## Numbers: no change needed

Read the full 20 pages. Every vacation-schedule step, every PTO-days-per-year figure, and the
GM/Area-Supervisor-only 3-holiday allotment already in `GRANT_TABLE_BY_JOB_CODE` matches this new
PDF exactly:

| Tier (JTC) | Vacation | PTO | Holidays | Matches code? |
|---|---|---|---|---|
| Certified Shift Manager (647) | 1wk after 1yr | 2 | 0 | ✅ |
| Hourly Asst/Dept Mgr (10001, 10002) | 1wk after 1yr | 3 | 0 | ✅ |
| Salaried Asst Mgr, FT/Open Avail (845/846/847) | 1wk/1yr, 2wk/5yr | 3 | 0 | ✅ |
| GM / Area Supervisor Dept 30 (045/541/641) | 2wk annually | 5 | 3 | ✅ |

So this pass is a **confirmation, not a migration** -- nothing in `GRANT_TABLE_BY_JOB_CODE` changed.

## Eligibility timing: owner's clarification matches existing code exactly

Owner, live, verbatim (2026-12-13): *"every reference to vacation and pto belong[s] eligible after
1 year of service plays out like this. They will [be] awarded their pto, regardless of their start
date or promotion date[,] at the beginning of the year on Jan 1."*

This is precisely the cliff `computeAutoGrantEntitlement()` already implements
(`time-off-grants.js:270-320`, built 2026-12-06/07 off the PDF's own page-5 example: hired/promoted
anytime in year N -> eligible for the full, unprorated bank on Jan 1 of year N+1):

```js
const yearsOfService = year - hireYear;          // asOfYear - hireYear, NOT an anniversary diff
if (yearsOfService < 1) { /* 0 entitlement -- 'not_yet_eligible', not a fraction */ }
```

Hired in March 2024 or December 2024, same result: 0 for all of 2024, full bank on 1/1/2025. No
anniversary-date math anywhere, which is exactly what "regardless of their start date or promotion
date" requires. Already covered by `src/__tests__/time-off-grants.test.js` (`not_yet_eligible` for
a mid-year hire, `yearsOfService === 1` on the following Jan 1). **No code change made here** --
this reconciliation confirmed existing, already-shipped behavior rather than finding a gap.

## Termination clawback: flagged, not built

Owner, live, verbatim, explicitly caveated as *not yet found in the guide's own text*: *"if they
take the time prior to being officially eligible and quit prior to that time, then the paid time
will be deducted from their final check."*

This is a **payroll-side** policy (a deduction from a final paycheck), not something Meridian's
Time Off system computes, stores, or needs to compute for the policy to work. More specifically:
Meridian's own `enforce_time_off_balance()` trigger (`supabase/schema-time-off.sql:222`) already
keeps a person's available balance at 0 until their Jan-1 cliff hits, so the request flow in this
app structurally can't let someone draw down vacation/PTO they haven't been granted yet. The only
way the scenario in the quote could occur through Meridian at all is a manual admin
`balance.adjust` override made before a person's real eligibility date -- not something
`computeAutoGrantEntitlement`'s math would ever produce on its own.

**Not building anything for this** -- there's no concrete Meridian feature request behind it yet,
just the policy fact for the record (now also noted inline in `time-off-grants.js`). If the owner
ever wants Meridian to flag "terminated employee whose final balance.adjust history shows an
early/manual grant before their real eligibility date" as an audit item for payroll, that's a
small, well-scoped follow-on report -- not a change to the entitlement engine itself.

## Two real PDF items that are out of this engine's scope

Both are genuine benefits in the new PDF, neither is vacation/PTO/holiday, and neither is modeled
anywhere in Meridian today. Flagging rather than guessing at an encoding:

### Shoe Benefit -- the PDF contradicts itself

- **Pages 2-3 (summary bullets):** Certified Shift Manager = "$75 annual Credit"; Hourly
  Assistant/Dept Manager = "$150 annual Credit"; Salaried Assistant Manager & GM/Area Supervisor =
  "2 pair per year" (no dollar figure).
- **Page 11 (detailed Shoe Policy table, by POSITION not JTC):** Shift Manager = **$25**;
  Department Manager = **$50**; Assistant Manager / General Manager / Supervisor = "2 pair per
  year" (up to 3 pairs/year orderable, employee pays the difference for non-suggested shoes, order
  via shoes@mcdok.com).

Pages 2-3 say $75/$150; page 11 says $25/$50 for the exact same two roles. This is a real internal
inconsistency in the single document, not a misread on this end -- **not encoding anything for
Shoe Benefit until the owner says which number (or whether both tables need correcting at the
source) is right.**

### Bereavement Pay -- salaried-management-only, not currently modeled

Page 7: "Only salaried management is eligible for bereavement pay." Immediate family (spouse,
mother, father, siblings, grandparents) = up to 3 days; non-immediate (in-laws, aunts, uncles,
cousins) = up to 1 day; additional days needed come from vacation, or unpaid if none available.
No code or schema exists for this in Meridian today (no `bereavement` bucket in
`time_off_balances`/`time_off_requests`). Deliberately not built in this pass -- flagging it as a
real, named benefit the guide documents, in case the owner wants it tracked the way vacation/PTO/
holiday already are.

## Confirmed out of scope, no Time Off change

Bonus Program (Monthly, Quarterly PAC, Annual/per-event Graded Visit), 401(k), HSA matching, and
company insurance contributions are all real content in the new PDF but are compensation/benefits
programs with no vacation/PTO/holiday entitlement component -- none of them belong in
`time-off-grants.js` or any Time Off balance bucket, same as the existing file's own 401(k)/HSA
scope notes already establish for prior versions of this document.

## Owner decision (2026-12-12, same day as this reconciliation)

Reviewed the flagged items above, live: *"on the other benefit questions you raised, let's not
worry with them at the moment. they don't affect anything for time off."* **Closing Shoe Benefit
and Bereavement Pay as deliberately deferred** -- real benefits, correctly identified as
unmodeled, but explicitly NOT a Time Off build item right now. Don't resurface either as an open
question without new owner input.

**Termination clawback is the one exception, and it's conditional, not a go-ahead to build:**
*"exception could be the termination clawback, but only if we definitively have the promotion
start dates and verify them, otherwise we will manage it outside the app."* So the bar to build
anything here is a VERIFIED, trustworthy promotion/eligibility-anchor date per person -- not the
best-effort `job_title_started_at` this app already derives (see `eligibilityAnchorDate()` above,
whose own header is explicit that job-title-change tracking only starts building a real history
from when it shipped forward; for anyone promoted earlier it's indistinguishable from hire_date).
Until that verification bar is cleared, the clawback stays a manual/payroll-side process outside
Meridian, same as today -- this is NOT a standing green light to add a clawback feature once dates
merely exist in the table.
