// @ts-nocheck
export default {version:'6.054', date:'2026-12-10', changes:[
  'Fixed a duplicated, broken Close button on every print/export preview in the app (owner ' +
  'report, screenshots of the Signal Lab report showing a second black toolbar stacked above ' +
  'the real one). Root cause: ten report builders (analytics, at-a-glance, dt-speedofservice, ' +
  'promo-roi, record-day, schedule-summary, security-panel, signals, troubleshooting, ' +
  'yearly-projections) still embedded their own OLD window.open()-era navy header, with its own ' +
  'window.close() button, inside the HTML they hand to the shared printHtml() overlay. Once ' +
  'this app moved to that same-page iframe overlay, the embedded header became pure visual ' +
  'duplication and its window.close() call became a permanent no-op (an iframe cannot close ' +
  'itself via window.close() -- only a real window.open()\'d window can). Removed the dead ' +
  'embedded header from all ten files; printHtml()\'s own working Print/Close toolbar is now the ' +
  'single source for every report. Also corrected two stale window.open()-era comments in ' +
  'troubleshooting.js that no longer matched how it actually prints.',
  'Fixed Signal Lab\'s Projection Accuracy tab returning "No data yet for this window" whenever a ' +
  'single store was selected (owner report). loadHourlyProjectionAccuracy() was the one loc ' +
  'loader in supabase.js missing the usual padStart(7,\'0\') -- hourly_projection_accuracy\'s own ' +
  'loc column is zero-padded (copied verbatim from qsr_daily_activity), but the per-store ' +
  'dropdown passes the short/UI-facing loc. Verified against live Supabase data before and after ' +
  '(padded query returns real rows, unpadded returned none).',
]};
