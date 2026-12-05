---
name: finding-insight-ledger-second-reading-2026-12-05
description: "The second reading of the Insight Ledger fire-volume gate (memory/project-insight-ledger.md), which the project's own doc says never happened after the 2026-08-11 day-1 reading. Re-measured live against real Supabase user_settings data (now 14 and 45 days of real multi-week usage on two accounts, not one day): distinctKeys growth plateaus rather than growing linearly with days (the gate's own decisive test), confirmed independently on both accounts. Verdict: dedup is stable enough to build on, with two concrete schema refinements the flat single-value design doc didn't anticipate (severity needs to be mutable, not captured once; and a real detector-wiring gap exists among the 10 claimed producers). Investigation only -- no table, no panel, no writer built."
sensitivity: open
metadata:
  node_type: memory
  type: finding
---

# Insight Ledger — second reading of the fire-volume gate (2026-12-05)

Requested as a direct follow-up to `memory/project-insight-ledger.md`, whose own sequencing says
step 1 (fire-volume instrumentation) is a hard gate in front of step 2 (table + writers) and
explicitly flags: *"the decisive test is whether `distinctKeys` plateaus or grows linearly with
days... this needs roughly a week of real multi-device usage... Do not start step 2 until someone
has actually run the read-side snippet... and reported real numbers."* Only a `daysMeasured:1`
reading (2026-08-11) exists in that file, which it itself says is **structurally uninformative**
(`collapseRatio` is forced to 1.0 on day 1, full stop). That second reading never happened.

**Investigation only. No table created, no writer wired, no panel built.**

---

## 1. What "stable enough to dedupe" means in this project's own framing

From `project-insight-ledger.md` itself, precisely, so this reading answers the actual question
asked rather than a restated one:

- **Two findings count as "the same finding recurring"** if they produce the identical
  **situation key** — the attention-feed item's own `.id` (e.g. `ly-6178`, `finding-5183-oepe`,
  `dt-6838`), the exact key `analytics.js`'s `feedKeyFn` already acks on. Not store+detector+date;
  not a fuzzy match — a literal stable string the detector itself emits, store+metric keyed, that
  is expected to **persist across days** for as long as the underlying condition persists.
- **A design that collapses correctly** looks like: a detector firing for the same store 40 days
  running produces ONE row with `fire_count:40`, not 40 rows. The failure mode the doc worried
  about is **every day's fire minting a new key for the same real-world situation** — i.e.
  `distinctKeys` tracking `totalFires` 1:1 forever (`collapseRatio` pinned near 1.0 no matter how
  many days accumulate).
- **The specific decisive test the doc names:** does `distinctKeys` *plateau* as `daysMeasured`
  grows (→ collapse works, build it) or does it *grow ≈linearly* with days (→ every fire is a new
  situation, dedup fails, redesign the key before building)? The doc is explicit that
  `collapseRatio`'s raw value is secondary to that trend — "read the trend, not the value."
- **What the first reading actually found (day 1 only):** 142 distinct situations fired in a
  single day, which it correctly read only as "the firehose premise is real" — not as evidence
  either way on collapse, since one day cannot distinguish the two hypotheses above. **The open
  follow-up question it explicitly left for a second reading:** does `distinctKeys` stay ≈142 as
  more days accumulate (collapse works) or does it keep climbing by ≈142/day (collapse fails)?

---

## 2. Re-measurement — method, credential, and the live data found

**Credential:** `SUPABASE_SERVICE_ROLE_KEY` (service-role — `user_settings` RLS is "own row
only" per-user per `schema-multitenant-phase2-rls.sql`; an anon-scoped key would see at most the
caller's own single row, never every account's blob in one read, so service-role is required
here exactly as in every other `measure-*.mjs` script in this repo).

**Method:** reused the existing instrumentation's own method, not a new one. The original step-0
build (`src/engine/insight-ledger-measure.js`, issue #143) is **still live in the codebase,
unchanged** — `recordFireVolume`/`hydrateFireVolume` still wired into `attention-now.js`'s
`useAttentionFeed` (verified by grep before writing anything). It has been quietly collecting
real data in production for four months since the day-1 reading. Nobody had re-run the read-side
query since.

New script, `scripts/measure-insight-ledger-fire-volume.mjs` (committed, read-only, reusable),
queries `user_settings` for `key='insight_ledger_fire_volume'` directly and re-derives
`summarizeFireVolume`'s exact math server-side (same `collapseRatio = totalFires / distinctKeys`,
same `byDetectorTotal`, same per-key `firstSeen`/`lastSeen`/`fireDays`) — not a reinvented
approach. It adds one thing the original browser console snippet never produced: a day-by-day
**cumulative** `distinctKeys` trend, which is the literal plateau-vs-linear test above. Run live:

```
$ node scripts/measure-insight-ledger-fire-volume.mjs
Observation: SUPABASE_SERVICE_ROLE_KEY (service-role) read of user_settings where
key='insight_ledger_fire_volume'
content-range style count: 2 row(s) returned (requested count=2)
```

**Only 2 accounts have ever written this blob** (expected — `user_settings` is user-scoped, and
this is still a single-owner deployment):

| account | role / scope | daysMeasured | window |
|---|---|---|---|
| `fletcher.reaves@mcreaves.com` | admin, `accessible_locs: null` (unrestricted, full district) | **45** (the instrumentation's own `MAX_DAYS` cap) | 2026-10-13 → 2026-12-05, mostly contiguous |
| `freaves@gmail.com` | manager, `accessible_locs: ["3708","24471","6972"]` (3-store scope) | 14 (non-contiguous) | 2026-08-17 → 2026-11-19 |

Both are real production usage, not test fixtures — profiles confirmed via the same
`profiles` table lookup this repo's other "measure it" findings use.

---

## 3. The actual numbers — owner's account (district-wide, 45 days, the primary reading)

```
daysMeasured=45  firstDay=2026-10-13  lastDay=2026-12-05
totalFires=9632  distinctKeys=516  collapseRatio=18.667  anyCapped=true
byDetectorTotal: {"slowDT":516,"staleData":0,"visitRisk":453,"gcBehindLY":785,"fobOutliers":52,
"signalDecay":0,"fobOverTarget":381,"salesBehindLY":584,"integrityFlags":0,"coachingReviews":47,
"countExceptions":0,"opportunityAlerts":930,"findingsToFeedItems":4710,"daypartErosionAlerts":0,
"csatOpportunityAlerts":882,"transferOpportunities":0,"trafficDivergenceAlerts":292}
```

**Real fire volume now: ~214 fires/day on average** (9632 ÷ 45), ranging roughly 100–285/day day
to day — the same order of magnitude as the day-1 reading's 142, not an outlier. `anyCapped:true`
holds on every account: the rendered Needs Attention feed (`rankAttention`'s cap) is still showing
a small fraction of what actually fires, same "~10% visible" condition the first reading flagged
in 2026-08-11 — still true four months later, independent of the ledger question.

**The decisive test — cumulative `distinctKeys` vs. day, walked in order:**

| day | newDistinctToday | cumDistinctKeys | cumTotalFires |
|---|---|---|---|
| 2026-10-13 (day 1) | 227 | 227 | 227 |
| 2026-10-21 (day 9) | 5 | 279 | 2032 |
| 2026-11-01 (day ~16) | 10 | 350 | 3172 |
| 2026-11-14 (day ~27) | 14 | 450 | 5594 |
| 2026-11-26 (day ~38) | 4 | 487 | 7581 |
| 2026-12-04 (day 44) | 2 | 516 | 9401 |
| 2026-12-05 (day 45) | 0 | 516 | 9632 |

**This is the plateau the gate asked for, not linear growth.** Day 1 alone contributes 227 of the
516 total distinct keys ever seen (44%); the remaining 56% of situations trickle in slowly over
the next 44 days at a decelerating rate (several days add 0–2 new keys while still contributing
100–280 *fires* that day). If collapse had failed — every day minting ~200+ brand-new
situations — `cumDistinctKeys` would track `cumTotalFires` almost 1:1 and the ratio would sit near
1.0 throughout, exactly like day 1 did in isolation. Instead it climbed to **18.667**, meaning the
average situation that ever fired, fired on **~18.7 of the 45 measured days** — hard, real
collapse, not an artifact of the math.

**Independent corroboration, second account (3-store scope, 14 non-contiguous days,
2026-08-17→2026-11-19):** `totalFires=2835`, `distinctKeys=477`, `collapseRatio=5.943` — a
smaller window and a smaller store set, so a lower ratio is expected, but the **same qualitative
pattern**: day 1 alone contributes 144 of the eventual 477 keys (30%), and the same top recurring
keys (`finding-5183-oepe`, `finding-6972-oepe`, store-level `ly-*` behind-LY findings) fire on
literally every one of the 14 measured days. Two independently-usage-driven accounts landing on
the same shape is meaningfully stronger evidence than one account alone.

---

## 4. Where the collapse is NOT uniform — the nuance the flat design sketch misses

Collapsing "on average" is not the same as collapsing *correctly* everywhere. Per-detector
persistence (fraction of a detector's keys that are near-permanent standing situations —
fired on ≥80% of the 45 days — vs. genuinely one-off, fired on ≤2 days):

| detector | nKeys | avg fireDays (of 45) | persistent (≥80%) | one-off (≤2d) |
|---|---|---|---|---|
| `findingsToFeedItems` | 290 | 16.2 | 56 | **43** |
| `opportunityAlerts` | 28 | 33.2 | 11 | 0 |
| `csatOpportunityAlerts` | 27 | 32.7 | 0 | 0 |
| `gcBehindLY` | 26 | 30.2 | 0 | 0 |
| `salesBehindLY` | 26 | 22.5 | 7 | 0 |
| `slowDT` | 27 | 19.1 | 3 | 1 |
| `visitRisk` | 30 | 15.1 | 5 | **14** |
| `fobOverTarget` | 25 | 15.2 | 0 | 0 |
| `trafficDivergenceAlerts` | 26 | 11.2 | 0 | 1 |
| `fobOutliers` | 9 | 5.8 | 0 | **5** |
| `coachingReviews` | 2 | 23.5 | 0 | 0 |

**`findingsToFeedItems` is the single biggest contributor to fire volume (4710 of 9632 fires,
49%) and it is genuinely bimodal**, not uniformly persistent: a majority-weight core of ~56
per-store standing "WATCH"/"CRITICAL" situations that fire nearly every day the whole window
(`finding-5183-oepe`, `finding-3708-cashOS`, etc. — all 45/45), plus a real tail of 43 keys (15%
of this detector's own distinct-key count) that fire once or twice and stop. **Both halves are
correct behavior, not a dedup defect** — a standing out-of-tolerance condition should collapse to
one row; a flag that appears and resolves within a day or two should not be force-merged into
something else, and isn't. `visitRisk` (14/30 one-off) and `fobOutliers` (5/9 one-off) skew even
more transient, which matches their nature — a scheduled-visit risk window and a daily FOB
correction are supposed to be short-lived.

**Severity drifts within the SAME key — the one real gap in the original flat schema sketch.**
Of 476 keys that fired on ≥2 days, **169 (35.5%) changed severity at least once** (info↔warn↔crit),
and of 142 keys that ever reached `crit`, **43 later showed a non-crit day after being crit**
(de-escalated — some of those then re-escalate again later). Example transition sequence for
`finding-43380-tolCrewlbr`: `warn → crit (10/18) → warn (10/19) → crit (10/21) → warn (10/28) →
crit (12/01) → warn (12/03)`. The design doc's row sketch has one flat `severity` field captured
presumably once — that would misrepresent a situation that has genuinely moved between warn and
crit six times over seven weeks. **This needs a mutable "current severity" (+ a "peak severity
ever reached," or a short capped severity history) rather than a single static value.**

**A real, small producer-wiring gap exists among the "10 detectors."** Six of the sixteen keys
`byDetectorTotal` tracks recorded **zero** fires across both accounts over the entire multi-month
window: `staleData`, `signalDecay`, `integrityFlags`, `countExceptions`, `daypartErosionAlerts`,
`transferOpportunities`. Spot-checked one: `transferOpportunities` is structurally dead in this
instrumentation, not evidence of "no transfer opportunities exist" — `attention-now.js`'s actual
`buildAttentionFeed(...)` call site does not pass a `transferRows` argument at all, so
`transferOpportunities(transferRows=[], ...)` always runs on the default empty array regardless
of what the real transfer data looks like. The other five were not individually re-diagnosed in
this pass (out of scope — this task is about the dedup question, not auditing every detector's
wiring) and may be genuinely quiet rather than broken, but **"may be genuinely quiet" and "is
actually wired" are different claims, and only one of the six was checked.** Anyone building the
real ledger should re-verify each of these six before writing its "producers" list as "all 10
detectors feed this," per the same measure-before-trusting discipline this file follows.

---

## 5. Verdict

**Build it — the gate's own criterion is now measured and satisfied, on two independent
accounts, across 14 and 45 days of real usage respectively.** `distinctKeys` plateaus rather than
growing linearly with `daysMeasured`; the average situation key that ever fires recurs on ~18.7
of 45 days on the richer account and the top standing-watch situations recur on literally every
measured day on both accounts. Raw fire volume (9632 fires in 45 days on one account alone) would
be an unmanageable table if written one row per fire; the same data collapses 18.7× to 516
distinct situations under the existing, already-proven key scheme (`item.id`, the same key
`swing-feed.js`'s ack machinery already uses) — that satisfies "collapse works, build the ledger"
exactly as the gate was framed.

**But do not build the flat single-`severity`-field version the original sketch drew.** Two
concrete, evidence-backed refinements before any real build, both small:

1. **`severity` must be a mutable "current" value (+ a `peak_severity` or short capped history),
   not captured once at row creation.** 35.5% of recurring situations change severity at least
   once; a static field would silently misreport over a third of rows the moment they move.
2. **An auto-write-threshold design (crit+warn only, per the original owner decision — unchanged,
   not revisited here) needs a grace window before auto-closing a row, not a single quiet day.**
   43 of 142 ever-crit situations de-escalate and several of those later re-escalate again — a
   ledger that marks a row "resolved" the first day it goes quiet (an `info` day under the
   write-filter) will reopen-and-close the same real situation repeatedly instead of tracking it
   as one ongoing thing.

**Minimal honest first version, if the owner wants to proceed (a decision for the owner/a
follow-up dispatch — new table is Tier C, not applied here):**

- **Table:** `insights`, as the original design doc sketched, with `severity` replaced by
  `last_severity` + `peak_severity` (both plain text, no new types) rather than one static field.
- **Dedup key:** unchanged — the attention-feed item's own `.id`, reusing `swing-feed.js`'s
  existing `ackKey`/`keyFn` machinery exactly as the original design intended. No new keying
  scheme is needed; this reading is direct evidence the existing one already works.
- **Write filter:** unchanged — crit + warn only (`findingsToFeedItems` already drops
  info/ok/fc). Add a short grace window (a handful of consecutive non-firing days, not one) before
  flipping an unacknowledged row to a closed/resolved state automatically.
- **Producers, phase 1:** wire the detectors this reading actually confirmed produce stable,
  dedup-friendly keys at meaningful volume — `findingsToFeedItems`, `opportunityAlerts`,
  `csatOpportunityAlerts`, `gcBehindLY`, `salesBehindLY`, `slowDT`, `trafficDivergenceAlerts`,
  `fobOverTarget`, `visitRisk`, `fobOutliers`, `coachingReviews` (the ten that actually fired).
  **Hold the always-zero six** (`staleData`, `signalDecay`, `integrityFlags`, `countExceptions`,
  `daypartErosionAlerts`, `transferOpportunities`) until each is individually confirmed to fire
  (or its wiring gap fixed, in `transferOpportunities`'s case, which is confirmed broken, not
  confirmed quiet) — a ledger silently missing 6 of its claimed 10 producers from day one is
  exactly the "inert field nothing checks" trap CLAUDE.md's panel-contract rule already warns
  about for `section:`, just applied to producers instead of placement.
- Everything else in the original design (standalone panel, graduate-to-task, the outcome-loop
  snapshot/recompute mechanic) is untouched by this reading and not reassessed here — it was
  never in question; only the dedup-stability gate was.

---

## What this corrects in `memory/project-insight-ledger.md`

That file's "First real reading" section ends with an explicit open table (`distinctKeys stays
≈142` → build it, `distinctKeys grows ≈142/day` → redesign) and says the next reading is "the
actual gate." **That gate is now cleared** — `distinctKeys` plateaued, not grew linearly, on two
independent accounts. Left unedited here per this task's own investigation-only scope (same
precedent as `memory/finding-graded-visit-predictor-scoping-2026-12-04.md`'s closing section) —
flagging for whoever next touches that doc or acts on this finding to append a "second reading"
entry pointing here, and to update the roadmap's Insight Ledger line from "measurement pending"
to "dedup gate cleared 2026-12-05 — build decision is the owner's."
