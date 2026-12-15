// @ts-nocheck
export default {version:'6.155', date:'2026-12-15', changes:[
  'Performance Trends (Email Summary): Sales and GC comps now HEADLINE comparable stores only (owner '
  + 'approved, Pass decision dec-trends-comp-store-basis-2026-12-15). The all-stores comp stays as a small '
  + 'second line under each, e.g. "All stores (incl. 2 without last-year): +2.42%", so it still ties to the '
  + 'Operations Report. Labor % and FOB % are unchanged (true sum/sum).',
  'Why: the old comp counted store-days with no last-year base - the new Lindsay store (44689, open '
  + '2026-11-16), Ponce de Leon (43701), and a closed store\'s last-year dollars with no current twin. On the '
  + 'owner\'s Operations Reports: Nov sales +2.42% all-stores vs +0.20% comparable, GC -1.30% vs -3.26%; Dec '
  + '1-14 sales +4.22% vs +1.41%, GC -0.23% vs -2.86%. About $216K of December current sales has no LY base.',
  '"Comparable" = a store-day counts only when BOTH the current day AND the same calendar date one year '
  + 'earlier have real data (> 0) for that field, so numerator and denominator cover identical stores and '
  + 'days. This is the same rule matchedVsLY applies, on this table\'s own calendar-date pairing (not a '
  + 'weekday-shifted 364-day one). No store-open-date config needed. Closed stores\' in-window days still count.',
  'Comp columns now read "Sales comp" / "GC comp", show a +/- sign, and carry a plain-words note; CSV adds '
  + 'the all-stores comps as their own columns; print shows the second line.',
  '13 new tests (dispatch-trends-comp-store-basis-2026-12-15.test.js) run the real engine and the real panel '
  + 'against a fixture built from the owner\'s Nov and Dec Operations Report workbooks; reverting either the '
  + 'engine or the view fails them. No schema change, no live reads.',
]};
