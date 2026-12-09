# Time Off Users & Balances table — mobile name column, two failed attempts then a measured fix (2026-12-09)

## The report(s)

Same day, two separate owner phone screenshots of the Admin Users tab (Time Off → Users &
Balances): names showing as a single character + ellipsis ("A...") with avatar circles but no
readable name text, even though the row has its own horizontal scroll.

**First attempt** (already shipped earlier the same day, PR #2272): diagnosed the Name column's
desktop share (`2.3fr` out of `2.3fr .7fr 300px .5fr .5fr`) as netting under 100px once the fixed
300px Actions column and gaps were subtracted. Shipped a mobile-only override giving Name `1fr`
and shrinking Actions to 160px.

**That didn't fix it** — the owner sent a second screenshot the same day showing the identical
symptom. This time, instead of reasoning about CSS Grid in the abstract, the fix was measured:
rendered the real row markup (avatar + name + StatusPill + Actions + Vacation/PTO, same classes
and inline styles the component actually uses) with the real `meridian.css` loaded, in a headless
Chromium at a 390px viewport (iPhone width), and screenshotted it before touching anything.

## What the measurement showed

**Attempt 2 (minmax):** gave every flexible column `minmax(0, Nfr)` instead of a bare `Nfr`, on
the theory that a bare `fr` track can't shrink below its content's min-content width (true — the
Status column's StatusPill, `whiteSpace:'nowrap'`, and its "Last login: …" line both demanded
their full un-wrapped width, which was never actually constrained by its nominal `.6fr` share).
Screenshotted this: the pill now wrapped onto multiple lines (proving the mechanism was right),
but Name's column still only grew to ~70-85px — nowhere near enough for a human name once
avatar+gap+padding came out of it.

**Why minmax alone couldn't work:** at 390px CSS width, with a 160px fixed Actions column and 12px
gaps, there just isn't enough leftover width to proportionally split among Name/Status/Vacation/PTO
and still leave Name a readable amount. The "give Name a bigger fr share" framing was the wrong
tool for a genuinely tight budget — fr-proportional sizing only works when there's enough total
space that the shares matter; here the shares were fighting over scraps.

## The actual fix

Abandoned proportional (`fr`) columns for this mobile layout entirely. Fixed pixel widths, sized
to what each column really needs on a roster screen dominated by "NO LOGIN YET" + one "Invite"
button:

```
.to-users-grid { grid-template-columns: 140px 90px 90px 50px 50px !important; min-width: 470px !important; }
```

Name=140px (room for a full first+last name after the avatar+gap), Status=90px (fits a wrapped
2-line pill or "Last login: …"), Actions=90px (one button per line, more wrap via the existing
`flexWrap:'wrap'`), Vacation/PTO=50px each (short numbers). `.to-status-cell` (min-width:0 +
overflow:hidden on the cell, `white-space: normal !important` on the pill span) is still needed so
the Status column's content doesn't overflow its new fixed width.

Verified with a second screenshot of the real markup at the same viewport: "Aaron Fields" shows in
full; a deliberately long test name ("Bartholomew Beaumont") degrades to a clean ellipsis rather
than a single letter — the correct, expected behavior for an unusually long name in a fixed-width
cell, not a regression.

## Tests

`src/__tests__/dispatch-timeoff-users-mobile-name-column-2026-12-09.test.js` — asserts the
`to-status-cell` class is applied to both the "no login yet" and "active + last login" row shapes
(JS side), and that `meridian.css`'s mobile `.to-users-grid` rule uses the five fixed pixel values
with no `fr` unit anywhere (CSS side), plus the `.to-status-cell` shrink/wrap rules.

## Lesson

This is the third `.to-users-grid` mobile iteration on the same underlying report, and the second
one (minmax) shipped without being rendered — it was reasoned through CSS Grid's spec behavior,
which was directionally correct but still wrong about whether the fix was *sufficient*, not just
*directionally helpful*. CLAUDE.md's "measure it, don't reason about it" rule applies here exactly
as written for backend data bugs — it applies the same way to a CSS layout claim. A screenshot
before shipping would have caught the minmax attempt's insufficiency in the same session it was
written, instead of needing a second owner report.
