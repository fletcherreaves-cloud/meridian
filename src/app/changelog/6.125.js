// @ts-nocheck
export default {version:'6.125', date:'2026-12-15', changes:[
  'Location selector re-audit (owner, live: "location selector work needs the same rigo[r]. '
  + 'still wrong here, and still lots not converted") -- reproduced the real Opportunity $ panel '
  + 'in a headless browser against real data before touching anything. The PATCH/OPERATOR circle '
  + 'rows the owner screenshotted are NOT raw HTML radio inputs (confirmed zero exist anywhere in '
  + 'src/) and are not unconverted -- LocationSelector\'s own `checklist` variant, working '
  + 'correctly, per the owner\'s own 2026-12-08/12-14 design requests. The real bug: '
  + 'LocationSelector\'s shared pill style (`_pillStyle`) still used the pre-Daybreak '
  + '10%-tint-on-border look (measured: `rgba(255,90,31,.1)` background) while the topbar scope '
  + 'filter one screen above it (shell.js\'s OK/FL/All CapsuleToggle) was already converted to a '
  + 'solid fill back in the 2026-12-10 Daybreak pass -- two design eras stacked in one screenshot.',
  'Added `_pillStyleSolid` (solid var(--accent,#f5bc00) fill + black text when active, same fill '
  + 'the checklist variant\'s own circle indicator already uses) and swapped it into every pill '
  + 'render INSIDE LocationSelector (23 call sites: checklist/dropdown toolbars\' All/Clear, every '
  + 'multi-mode tier pill, every single-pick State/Patch/Operator/Group/Store pill) -- one shared '
  + 'component, fixed once, reaches all 84 LocationSelector call sites app-wide. '
  + 'DateRangeControl\'s own pill variant deliberately left on the old style this pass -- a '
  + 'different control the owner did not flag, flagged as a separate follow-on rather than '
  + 'widening this dispatch\'s blast radius.',
  'Re-measured (not trusted) the adoption numbers from the prior sweep: shared `simpleSelectStyle` '
  + 'is still 8 of 161 raw `<select>` call sites app-wide (unchanged, nothing regressed or newly '
  + 'converted); zero raw `<input type=radio>` anywhere in src/. Verified live against the running '
  + 'app both before and after the fix (Opportunity $ and above-store-onepager.js, the two named '
  + 'reference panels), plus 4 new tests asserting the raw serialized style attribute (not a '
  + 'happy-dom style getter, which reconstructs border shorthand lossily). Full writeup incl. '
  + 'what was flagged but left out of scope: '
  + 'memory/finding-location-selector-pill-solid-fill-2026-12-15.md.',
]};
