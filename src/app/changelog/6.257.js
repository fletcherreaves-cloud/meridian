// @ts-nocheck
export default {version:'6.257', date:'2026-12-19', headline:'Home stops redoing the same last-year comparisons over and over, so its long freezes get shorter.', changes:[
  'The vs-last-year comparisons on Home were being recomputed with identical inputs about three times out of four, each time re-scanning every sales row for every store. They are now computed once per set of data and reused until a source actually changes.',
  'The per-source day index used by the metric lookups is no longer thrown away every time any other data arrives, only when its own source changes. Numbers are unchanged.',
]};
