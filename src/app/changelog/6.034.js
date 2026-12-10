// @ts-nocheck
export default {version:'6.034', date:'2026-12-10', changes:[
  'Daybreak hero rewrite — At A Glance\'s "WELCOME HEADER" block (src/views/at-a-glance.js), the ' +
  'one Daybreak surface 5 prior passes deliberately left as a hardcoded-always-dark gradient ' +
  '(#090e18). Owner, after seeing it still didn\'t match the mockup: "i want the app to look as ' +
  'close as possible, preferably match the mockup... Please make sure this is done right!" + ' +
  'explicit go-ahead for a full rewrite if needed. Rebuilt as a real theme-token-driven surface ' +
  '(var(--surf2) — the same elevated-bar tier cardHead() already uses for the 9 section headers ' +
  'below it, a deliberate choice over either a plain var(--surf) card or a new invented tint, ' +
  'reasoning recorded in the code and in memory/plan-daybreak-rollout-2026-12-09.md), with a ' +
  '36px icon-chip + amber-title treatment matching cardHead\'s own vocabulary, scaled up for a ' +
  'page-level hero. Every rgba(255,255,255,X) hardcode this header carried — the greeting (x2, ' +
  'undoing the 2026-12-10 stopgap patch rather than keeping it), the AI Narrative comment text, ' +
  'the date-range chip, and the Rule-Based/AI Narrative toggle\'s background pair — is gone with ' +
  'it; light-mode-white-alpha.test.js\'s ratchet lowered 43 → 38 to match the measured drop. Two ' +
  'real component conversions: the Rule-Based/AI Narrative toggle onto CapsuleToggle (already its ' +
  'exact shape, just never built on the shared component — kept the component\'s existing default ' +
  'var(--text)/var(--surf) active fill, already verified cross-theme, rather than inventing an ' +
  'unverified amber variant), and the sales-reconciliation badge onto StatusPill (a genuine good/ ' +
  'warn fit; StatusPill gained an optional, backward-compatible `title` passthrough so the real ' +
  'multi-line DAR-vs-Ledger tooltip isn\'t lost). The date-range chip stays a plain pill (no ' +
  'severity meaning, not forced through StatusPill) but moves onto real tokens and a true pill ' +
  'radius. #225\'s scroll-collapse behavior (22px → 14px title, hiding the icon chip/greeting/ ' +
  'comment row) is unchanged — still a real, independent UX win, verified to still read as ' +
  'intentional, not broken, via screenshot. Presentation only: no data-fetching, computation, or ' +
  'business logic touched anywhere in this pass (ruleComment\'s and ageClr\'s own computed color ' +
  'values are untouched, same as before). npm run build clean, eager-payload budget 786.55 KB of ' +
  '850 KB (flat vs the prior baseline — CapsuleToggle/StatusPill were already eagerly loaded by ' +
  'this view). Full vitest suite green (1091 files / 10348 tests) — one test\'s selector widened ' +
  '(div → div,span) to find the sales-reconciliation indicator after its tag changed from a div ' +
  'to a StatusPill span; the assertions themselves are unchanged and still pass against the real ' +
  'converted output. Visually verified with a scratch Playwright/Chromium harness mounting the ' +
  'real AtAGlance component with a mock ds at 1440×900 and 390×844, data-theme="daybreak", both ' +
  'data-mode="light" and "dark" (8 screenshots total, including both scrolled states) — confirmed ' +
  'directly from the images: no invisible or washed-out text in either mode, the toggle and badge ' +
  'invert correctly light-to-dark, no horizontal overflow at phone width, and the collapsed-scroll ' +
  'state still reads as a deliberate compact header rather than a broken one.',
]}
