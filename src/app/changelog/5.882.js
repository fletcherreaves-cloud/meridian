// @ts-nocheck
export default {version:'5.882', date:'2026-12-02', changes:[
  '**New Settings → 🔄 Data Pulls panel (admin/owner only).** Lists every automated data pull ' +
  '(60 workflows), what each does, and lets you change its cadence or pause it — live, no ' +
  'code deploy. Since GitHub Actions cron can never be live-edited, this works by having each ' +
  "pull script check a Supabase-stored cadence/pause config and skip its own run when it isn't " +
  "due yet; the panel can never offer a cadence faster than a workflow's own schedule actually " +
  'fires. Phase 1: the full catalog + pause/cadence editor + pros/cons per category ship now; ' +
  'the live self-gating check is wired into one stream (LifeLenz DAR) as a proof of the full ' +
  'chain end to end — every other row says "⏳ not yet enforced" and saves its setting for when ' +
  "it's wired, rather than implying a control works before it does. See " +
  'memory/project-pull-frequency-control-2026-12-02.md.',
]};
