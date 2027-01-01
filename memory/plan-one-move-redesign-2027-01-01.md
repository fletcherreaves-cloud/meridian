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
