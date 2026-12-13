// @ts-nocheck
export default {version:'6.100', date:'2026-12-13', changes:[
  'Panel Readiness triage (Batch 5) — Data Manager: the ~11-of-13 QSRSoft-compliance-paused '
  + '"extended auto-synced" streams (Ops Cash/Labor/Service/Sales Mix, Inventory Summary, Roster '
  + 'Stats/Employee Roster/Turnover/Digital App/McDelivery/Shift Manager) no longer render as raw '
  + '"—" rows by default — collapsed behind a single "⏸ N more streams — QSRSoft compliance '
  + 'pause" line, click to expand. Same click-to-expand treatment for the VOICE Performance '
  + 'per-period sub-rows and the whole "☁ Cloud-Persisted · Manual Upload" section, de-cluttering '
  + 'the Overview tab. Cross-checked the panel\'s own displayed auto-sync schedule text against '
  + 'the real GitHub Actions crons: dropped a stale "+ intraday" claim on the Auto-Synced header '
  + '(the only non-paused stream there, LifeLenz Schedule, is daily-only — every live QSRSoft '
  + 'workflow\'s cron is commented out, confirmed directly against .github/workflows/*.yml).',
  'Forecast Brief (analytics.js\'s LocationBrief): three owner asks. (1) A real wait-screen — '
  + 'switched from callSageOnce (returns only once fully done) to callSageStream, so the brief '
  + 'visibly writes itself in real time, same mechanism SAGE\'s own chat panel already uses, plus '
  + 'an elapsed-seconds + animated-dots readout before the first token arrives. (2) A real '
  + 'in-panel location/patch scope selector (LocationSelector, multi:true) replacing the old '
  + 'scope fixed at open-time. (3) The one that mattered most: any "$ annualized opportunity" '
  + 'claim is now grounded in a real, computed figure (engine/opportunity-district.js\'s '
  + 'districtOpportunity/annualizedFromSixMo — the same engine the Opportunity $ panel uses), '
  + 'shown on-screen in a labeled "📐 The Math" box (trailing 6 months, labor/food/GC breakdown, '
  + '×2 annualized) and fed into the AI prompt as the one number it\'s instructed to cite rather '
  + 'than inventing its own.',
]}
