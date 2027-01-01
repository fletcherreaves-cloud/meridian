# One move at a time: the simplified app (plan, 2027-01-01)

Status: plan and mockup only. Nothing here is built. Owner says go before each build step.

## Owner decisions (2027-01-01)
- Direction: merge the two mockups (one big card on top, small rows under it, color says what kind of action it is, an ending that says stop).
- **Speed goes on the daily card.** Food cost is the five minute job and month-end. Labor joins next, once it passes the same test.
- The card also shows **progress toward the target** and **reminders for recurring tasks**.
- **Who gets it, in order:** the owner-developer alone through one month-end, then the two operators, then supervisors, then GMs as their supervisor wants them on.
- **"Try this" is grounded advice, written like a conversation.** Work backwards from why the number is off to the policy, procedure or training for that station. Learn over time from what was tried and what happened.
- Today's app stays whole behind a switch. Old screens are hidden one at a time, later, on the owner's word.

## Rules we agreed on
- A rush that runs over target can be a card. "It got slower" alone never is.
- Nobody taps "done". The next numbers decide. An answer back ("what did you find?") is optional and feeds the learning.
- Praise only for progress that held for weeks. One slow week is "watch", not a visit.
- At most three small rows under a manager's card. One reminder at a time.
- Use full normal weeks. Say which dates a card used. Hide a card when its data is late.
- No made-up rules: until a procedure is loaded, the card says where to look and asks a question.

## Measurements
Source: QSRSoft's MCP connector, `serviceTimeStatsReport`, `segmentBy=peaks`, OEPE without parked, against `yearly_targets` 2027 `oepe_pk1..3`. Service-role/Management API reads for the checklist table.
- **Holds:** over target by 15+ s averaged over four weeks -> over again next week 89% (n=342).
- **Dinner is the miss.** Share of seconds past target x cars, Nov 30 to Dec 27: breakfast 15%, lunch 36%, dinner 50%. Dinner is largest at 22 of 27 stores. Dec 26 to 31 alone says lunch (70%): a holiday artifact.
- **Trend, 26 stores** (one opened in November): seconds past target per car, Oct 5 to Nov 1 vs Nov 30 to Dec 27: breakfast 16 -> 11, lunch 20 -> 18, dinner 38 -> 49. Rushes at target 8 -> 15 of 78.
- **The kitchen moves with slow dinners.** Daily, within store, Oct 26 to Dec 23 (no Thanksgiving): dinners in the slowest third for KVS time per order ran 64 s slower than the fastest third, at 26 of 27 stores (r 0.50). Car count barely matters (13 s, r 0.09). Dinner kitchen time is 30%+ above the same store's lunch at 18 of 27. It is an association: go look, don't assume.
- **Pay window is never the piece that grows most.** The food window is, at dinner, at 23 of 27.
- **Pre-shift:** on days it was filled out in the app, rushes ran about 5 s faster, same store and weekday, Aug 19 to Nov 16 (breakfast -4.8 [-8.8, -1.2], lunch -4.2 [-8.3, +0.1], dinner -4.7 [-9.6, -0.2]). Small, and better days may simply get better paperwork. Filled out on 17% of dinners.
- **Beverage cell times are not usable** (negative run times at some stores, 900+ s at others). Don't build advice on them.
- About 27 scheduled checklist tasks per store per day, so a reminder list must pick one.

## Data gaps for this plan
- `qsr_forms_completion` stopped 2026-11-17 with the retired login pulls, so a pre-shift reminder can't clear itself today. Squadle food safety checklists are current (20 stores).
- The live MCP pull asks for `segmentBy=summary`. It needs a second call with `peaks`.
- `qsrsoft_kb` (376 articles) teaches the software, not restaurant procedure. Station procedures for kitchen, drive-thru and drinks aren't loaded. When they are, they go in a private table, never in this repo.

## The owner's playbook (his words, lightly tidied, 2027-01-01): first source for "try this"
1. **React to danger zones, the rule of three.** 3+ orders on the KVS, 3+ customers in line at the window or front counter, 3+ cars past the order point, 3+ cars waiting on food, 3+ items on orders in the kitchen. The manager flexes in and out of the area a few minutes at a time to get it back on track before it cascades into more danger zones.
2. Manager on the floor, managing from the observation post.
3. Production manager or leader setting the pace in the kitchen, making decisions and supporting the shift manager.
4. Accurate, complete pre-shift checklists and travel paths through the shift, **that are acted on**.
5. Set up the shift with the DSPT (Dynamic Shift Positioning Tool) on purpose: aces in their places, best and fastest in key positions at peaks and other high volume.
6. Set, communicate and follow up on targets and results. Celebrate wins. For misses: what went right, what went wrong, what to do differently next time.
7. Post-shift follow-up and a handoff that sets up the next shift.

Also: react to weather and events in time to control labor; follow up on schedules against projected sales; coach and train constantly and never walk past a problem; praise the team and find something real to praise every day; set the tone through attitude and energy; don't avoid a bad situation, handling it may prevent more.

### How the playbook tests so far (association only)
- #3 kitchen: see above, 26 of 27 stores.
- #1 "3+ items": dinners in the top third for KVS items per order ran 34 s slower than the bottom third, 26 of 27 stores. Dinner median is 2.5 items, breakfast 1.9.
- #4 pre-shift: about 5 s faster. #4 travel paths: no measurable difference (-1.2 s [-3.9, +1.4], 16 stores), which fits "acted on", not ticked off.
- #1 live threes: not visible. `hme_dt_daily` carries a running average and car count for the day, not queue depth. #5: no feed of who was positioned where. **Owner idea, 2027-01-01:** an opt-in photo of the DSPT that the app reads. Needs a sample sheet first. Plan: manager confirms what was read, the photo is deleted after, names follow existing role/store access, never counted against anyone for skipping it.

### Positioning sheet photo: how names get matched (owner's design, 2027-01-01)
Sheets will mostly carry first names only. Fill in what we're sure of; the manager picks the missing or unclear ones from who's on and unplaced, or skips. Never guess silently. Save partial sheets. Learn each store's nicknames from the picks, as a first guess that can always be changed.

Measured (Management API SQL, totals only), dinners Nov 30 to Dec 27, people assigned to a LifeLenz shift covering 5:30-6:30 PM and not marked absent, 738 store-dinners, 14.5 people each:
- First name unique among people on that shift: 98.6%. Every first name unique: 671 of 738 dinners. Against the whole active store roster: 93.2%.
- Same or one letter off from someone else on shift: 3.0%. This is the "ask" pile even when the handwriting is clear.
- 883 people on those shifts: 718 match the roster name exactly; 56 share a last name but go by a different first name (only 4 are simple shortenings, so a nickname dictionary won't do it; the LifeLenz pull already gives both names). 103 had no active-roster match.
- Ceiling, not a forecast: assumes the person is on the schedule and the name is read right. Handwriting is untested until we have a sample sheet.
- We have: schedule (daily pull), roster, job titles. We don't have: clock-ins as they happen, availability. Schedule covers most of what availability would add.

### Duet's check of the merged page (2027-01-01) and what changed
- **Cards use the last four FULL weeks (Nov 30 to Dec 27), never a partial or holiday week.** Dec 26-31 looked better almost everywhere and hid real misses. Rule for the build: a card's number, its bar and its visit/call sort all use the same four full weeks.
- **A progress bar starts where the store was when the card appeared**, not "usual". Madill had got worse (180 to 197), so "usual" showed progress nobody made.
- On full weeks: Ada's visit is dinner (+52, about 145 cars) not lunch (+28, about 260). Ardmore-Cooper (dinner +47, over 12 of 12 weeks) moves to visit, Chipley (dinner +40) and Mossy Head (+33) and Tishomingo (+56) to call. Sulphur dinner is over in 11 of 12 weeks (Duet had 12; the week of Dec 7 was 165 against 180).
- **Problems have nights.** Madill Thu/Fri dinners average 234, other nights 165 (Oct 26 to Dec 23); Friday is highest in Aug 19 to Oct 25 too. Ada Thursdays: median 295 against 126-193 on other nights, and highest in the earlier period too. All stores: Thu/Fri about 20 s slower.
- Holds in weeks we didn't use (Duet, Aug 1 to Oct 25): slow kitchen +58 s at 26 of 26 stores, bigger orders +36 s at 25 of 26. Busy dinners +32 s there, so "how busy hardly mattered" was wrong: it matters, less than the kitchen. Kitchen explains about a quarter of night-to-night swing. More crew hours alone: no faster.
- Quick answer back from stores is LATER (owner: "nowhere near that yet"). "Talk it through" launches with set answers, so no cost per chat.
- **Use the 4-week average against target, not week-by-week, for "seconds past target per car"** (Duet's method, adopted): dinner 37 in Oct 5 to Nov 1, 48 in Nov 30 to Dec 27; breakfast 15 to 9; lunch 18 to 17 (26 stores, no Lindsay). The 38/49 and 16/11 above were week-by-week.
- Above-store list: one visit and one call per patch, everyone else "leave for now, their turn comes later" (7 / 7 / 13).
- Presentation: "Meridian, one move at a time" (private to the owner). Nothing is built until he answers its decisions 1 (direction) and 2 (start step 2 after GM Messages).

## Owner answers, Jan 1, 2027 (morning): approved

1. Is this the direction? **Yes.**
2. Start step 2 once GM Messages is done? **Yes.** Stop and show him before step 3 (his new front page).
3. Station procedures for kitchen and drive-thru: **he believes he can get them.** They go in a private table, never in this repo.
4. Can a store answer back on a card? **"Sure."** Leave room for it in the step 2 table; not built in step 2.
5. Owners and supervisors seeing more than Time Off: **only when decided together, staged one group at a time.**

Same morning, standing instruction while any of this is built: Time Off is live, so every change gets "lots of testing and verifying".
What that means in practice: full suite, database rules acted out as real roles and rolled back, and a line-by-line comparison of every
Time Off screen per role against the version that is live, before he is shown a preview.

## Step 1, GM Messages (v6.357)

- A GM writes to the managers at their own store, nobody else, in the app, by email or both. Managers don't send. Off by default;
  the switch is Settings > Teams ("GMs can message their managers").
- The send goes through four database functions (`supabase/schema-timeoff-gm-messages-2027-01-01.sql`), which decide who the managers are.
  No row policies changed. Limits: 120 characters for the subject, 2,000 for the message, 10 messages a day per GM.
- Measured before the preview, switch off: 31 Time Off screens across six roles identical to v6.354; 25 database checks as intended, rolled back;
  14,183 tests passed; eager size 760 KB of 850 KB.
- To turn it off for everyone: the switch. To remove it: the rollback notes at the top of the SQL file.
