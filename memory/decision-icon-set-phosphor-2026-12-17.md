# Icon set: Phosphor (Lucide is the fallback). Owner decision, 2026-12-17

**Decision.** DayBreak card 6 (Pass req-1797366000006) standardizes on **Phosphor** (`@phosphor-icons`, MIT).
It replaces the emoji in the sidebar, panel headers and tiles. Owner, verbatim: "Let's go with phosphor and keep a
note in our memory that if we ever want an option and Lucide is it" (dictated; transcribed as "Lucifer").

**Fallback.** If Phosphor ever needs replacing, **Lucide** (`lucide`, ISC) is the agreed alternative. It covered all 20
of the items we compared, has the closest look to Meridian's original thin-line style, and its line thickness tunes to
any value. Do not reopen the full five-set comparison; Lucide is the pre-approved second choice.

**How to use Phosphor (why it won).** It ships six fixed styles (thin, light, regular, bold, fill, duotone). Use one job
per style:
- **regular** for sidebar and panel-header icons;
- **fill** for the selected or active nav item;
- **duotone** for Home / KPI tile icons.

Lucide has no filled or two-tone style, so its selected item could only get a thicker line, which read as too subtle
in the side-by-side.

**Watch-outs.**
- A few Phosphor icons have no visibly filled form. `trend-up` is one: an arrow looks identical in regular and fill.
  For an active item, check that the fill style actually differs, or pair it with the gold active background.
- Each style is a separate drawing. Import only the icons used (tree-shaken, a few hundred bytes each) and keep the
  eager bundle under budget (`node scripts/check-bundle-budget.mjs`).
- Colors come from the theme tokens (`currentColor`), never hardcoded.

**Comparison artifact** (five sets on Meridian's own 20 items, plus the Lucide-vs-Phosphor weights panel):
https://claude.ai/artifact/2FT9j4HQEGq12CbZGmhuVR. Of the other three, Heroicons is too small (6 of 20 items needed
stand-ins), Material Symbols is heavier with a Google look (2 stand-ins), and Tabler looks like Lucide with more detail.
