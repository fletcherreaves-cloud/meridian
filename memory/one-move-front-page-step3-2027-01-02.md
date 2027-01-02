# One move a day, step 3: the owner's front page (on paper, 2027-01-02)

Status: **paper and a mockup only. Do not build until the owner has seen it and said go.** Wider plan:
`memory/plan-one-move-redesign-2027-01-01.md`. Picks it stands on: `memory/one-move-speed-picks-2027-01-01.md`.

## What it does that nothing in the app does now
It sorts all 27 stores into four piles, so he knows which ones he can leave alone today. Every store is in exactly one pile.
1. **Work on it.** The store has a pick and its last full week was 15 or more seconds over target. Biggest cost first. One big card, then a short list.
2. **Don't change anything.** The store has a pick, but its last full week was within 15 seconds of target. Keep doing what they're doing.
3. **No move needed.** No pick, close to target.
4. **We don't know yet.** Not enough weeks, a day missing, or numbers late. One line that says which and why.
Then it ends. On Jan 1's picks: 15, 9, 2 and 1.

## Why pile 2 doesn't say "fixed" (measured 2027-01-02)
Connector data by day, Aug 24 to Dec 20, full weeks only, holiday weeks skipped, against the 2027 rush targets. The rule's pick is made
from four weeks and checked against the next normal week: 218 picks over 12 weeks.

| Last week of the pick | Picks | 15+ over again the next week |
|---|---|---|
| at target | 11 | 27% |
| 1 to 14 over | 28 | 57% |
| 15 to 39 over | 73 | 73% |
| 40 or more over | 106 | 82% |

So one good week is a reason to wait, not to cheer. That backs the rule as built: a pick goes away after two weeks at target.

## The "8 in 10" test needs a better yardstick (proposal, not decided)
Same 12 weeks: 80% of picked rushes were still 10+ over the next week, and the rushes we didn't pick were 51%. Averages: 39 over against 13.
Two things follow.
- The pick works. It finds the rushes that stay slow.
- "8 in 10 still 10+ over" is the usual rate, so a working rule passes or fails it by luck. Single weeks ran from 50% to 93%. It also fails
  if stores fix the rush, which is the point.
Better question for Jan 4-10 and Jan 11-17: are picked rushes still over more often than the ones left alone? That was true in 11 of 12 weeks.

## Mockup lessons
- Say "the week of Dec 14", never "last week": holiday weeks are skipped, so the newest full week can be weeks old.
- Nine "leave it alone" rows with the same sentence is a wall. They are small tiles now, and a tap opens the four weeks.
- Seconds leave parked cars out, so before calling a big drop real, check that the time with parked cars fell too.

## Not in it
No scores, no charts on the first screen, no food cost yet (that is step 4), no dollars. Each row opens the reason: four weeks against
target, and what grows on slow days.

## Before it could ship
Its own switch, only his login, today's home page kept as it is behind it, and the full Time Off check before and after.
