// @ts-nocheck
// Registry of fields the Targets editor (src/views/targets-editor.js) exposes. Split out of
// target-overrides.js (card req-1797474900011) so its long editor-help strings stay out of the
// eager entry payload: target-overrides.js carries only the field NAMES (OVERRIDABLE_FIELD_NAMES),
// and target-overrides.test.js fails if the two lists ever differ.
// Scoped to what
// dispatch #132 was actually about, then extended by dispatch #135 to the REST of
// DEFAULT_REVIEW_CONFIG's `src:'manual'` metrics the owner explicitly asked to add — extending
// coverage further later is adding one row here, the UI and data model underneath are already
// generic.
//
// `reviewKey` cross-references review-engine.js's DEFAULT_REVIEW_CONFIG metric key, and `field`
// is the exact key REVIEW_METRIC_TARGET_FIELD maps that metric's target from — so this table and
// review-engine.js's map describe the same wiring from two directions and must stay in sync
// (src/__tests__/target-overrides.test.js checks that every reviewKey here really is in
// REVIEW_METRIC_TARGET_FIELD, not just documented as if it were).
export const TARGET_OVERRIDE_FIELDS = [
  { field: 'tMcdWait', reviewKey: 'delivWait', label: 'Delivery Wait (sec)', unit: 'sec',
    note: 'Workbook-sourced (yearly targets, "McDelivery Restaurant Wait Time"). Override to adjust without a re-upload.' },
  { field: 'tDigAppGCRD', reviewKey: 'digitalGC', label: 'Digital App GC/Rest/Day', unit: 'num',
    note: 'Workbook-sourced (yearly targets, "Digital App (GC/R/D)").' },
  { field: 'tMcdGCRD', reviewKey: 'delivGC', label: 'Delivery GC/Rest/Day', unit: 'num',
    note: 'Workbook-sourced (yearly targets, "McDelivery (GC/R/D)").' },
  { field: 'tHeadcount', reviewKey: 'headcount', label: 'Total Headcount', unit: 'num',
    note: 'Workbook-sourced (yearly targets, "Total Headcount Target").' },
  { field: 'tShiftLeaders', reviewKey: 'shiftCert', label: 'Shift Leader / Shift-Cert Mgr Target', unit: 'num',
    note: 'Workbook-sourced (yearly targets, "Shift Leader Target") — reused as the closest existing match for '
      + '"# Shift Certified Managers" (see review-engine.js REVIEW_METRIC_TARGET_FIELD comment; not confirmed to '
      + 'be the exact same concept). Override here if that mapping is wrong for a scope.' },
  { field: 'tFOBTarget', reviewKey: 'foodOB', label: 'FOB % Target', unit: 'pct',
    note: 'Workbook-sourced (yearly or monthly targets — monthly already wins when both exist). The review\'s '
      + 'Food-Over-Base % metric is scored directly against this target (metric-definition fix, review-engine.js '
      + '— no longer converted to a dollar figure via × the month\'s sales).' },
  // ── Dispatch #135 item 2 — re-verified, not just re-asserted (owner explicitly disputed #132's
  // "no workbook source" finding for these two). Re-checked parseYearlyTargets/parseMonthlyTargets
  // (src/parsers/index.js) header-by-header, the live production yearly_targets/monthly_targets
  // Supabase schema+data (service-role query, 2026-08-25), and supabase/schema-yearly-targets.sql's
  // own "Full column capture" column list. Neither table has a Total-Profit column, confirming
  // #132's finding stands for that one. Complaints is more nuanced — see its note below.
  { field: 'tTotalProfitTarget', reviewKey: 'totalProfit', label: 'Total Profit vs Target ($)', unit: 'usd',
    note: 'No column for this exists in yearly_targets or monthly_targets (parser + live production schema '
      + 're-checked 2026-08-25 — zero "profit" hits in src/parsers/index.js, and the real Supabase table columns '
      + 'confirm it). A DIFFERENT owner workbook, MFR_Performance_Review_ver_4.xlsm ("Metric Scoring" sheet, '
      + 'audited memory/perf-review-excel-audit.md), does define real Total Profit RATING BANDS (±0.42%/1.30%) — '
      + 'likely what "found in targets" refers to — but that is a scoring-threshold definition, not a per-store '
      + 'target VALUE, and is out of this dispatch\'s scope (see that file\'s open "align to Excel bands" item). '
      + 'Until an override is set here (at any scope), Total Profit scores on the interim rule: positive actual = '
      + 'passing, non-positive = not passing.' },
  { field: 'tComplaintsTarget', reviewKey: 'complaints', label: 'Complaint Contacts /100K', unit: 'num',
    note: 'The yearly workbook DOES carry a real, live column here — "1-800 Contacts" (t1800Contacts / '
      + 'contacts_1800 in Supabase; memory/qsrsoft-report-catalog.md records a real district value, LY 223.3 → '
      + '2026 target 197.0) — so the owner is right that something under this name is "in Yearly Targets". But '
      + 'it is a raw per-store COUNT target (plain parseFloat, no guest-count normalization anywhere near it), '
      + 'not the /100K RATE this review metric scores, and no guest-count-normalized actual is captured anywhere '
      + 'in the app either — re-checked 2026-08-25, unchanged from #132. Set an interim /100K target here rather '
      + 'than reusing the raw count.' },
  // ── Dispatch #135 item 1 — the REST of DEFAULT_REVIEW_CONFIG's src:'manual' metrics, now
  // explicitly requested by the owner. Investigated the same way as totalProfit/complaints above,
  // not assumed override-only: re-read parseYearlyTargets/parseMonthlyTargets in full (2026-08-25)
  // for EPB2B/FS Audits/EcoSure/FS Tablet/Shift Verifications/Retention — zero header matches for
  // any of the six. performance-reviews.js's own SRC() lines (Customize → Reviews help text)
  // independently confirm each ACTUAL comes from a system other than the targets workbook (SMG
  // FullScale, QSRSoft SimpleThink Forms, EcoSure visit-report emails, Squaddle/Jolt, Pace Portal,
  // QSRSoft shift-verification records, manual observation) — none of those systems' values flow
  // into yearly_targets/monthly_targets either. All six are genuinely override-only.
  { field: 'tEPB2BTarget', reviewKey: 'epb2b', label: 'EPB2B (Pace Portal, %)', unit: 'pct',
    note: 'No workbook target column (checked both parsers). Actual is sourced from SMG FullScale, "Experienced '
      + 'a Problem (Yes) → 1-rating %" (see performance-reviews.js SRC notes). Override-only.' },
  { field: 'tFSAuditsTarget', reviewKey: 'fsAudits', label: 'FS Audits Completed', unit: 'pct',
    note: 'No workbook target column. Actual is sourced from QSRSoft SimpleThink → Forms → Completed Forms '
      + '(filtered by manager/supervisor). Override-only.' },
  { field: 'tFSEcoSureTarget', reviewKey: 'fsEcoSure', label: 'Food Safety EcoSure (%)', unit: 'pct',
    note: 'No workbook target column. Actual is sourced from EcoSure visit reports (email) — see also '
      + 'memory/finding-ecosure-propel-api-2026-08-22.md for the Propel API sample now available for the '
      + 'separate Visit Readiness engine; that is real-visit ACTUAL data, not a workbook TARGET. Override-only.' },
  { field: 'tFSTabletTarget', reviewKey: 'fsTablet', label: 'FS Completion T-60 (%)', unit: 'pct',
    note: 'No workbook target column. Actual is sourced from the Squaddle or Jolt app. Override-only.' },
  { field: 'tShiftVerifTarget', reviewKey: 'shiftVerif', label: '# Shift Verifications by GM', unit: 'num',
    note: 'No workbook target column. Actual is sourced from QSRSoft shift-verification records — performance-'
      + 'reviews.js\'s own SRC note flags this as "not currently used by this org." Override-only.' },
  { field: 'tRetentionTarget', reviewKey: 'retention', label: 'Execution of Retention Prg.', unit: 'pct',
    note: 'No workbook target column. Actual is a manual Y/N judgment call ("observed execution") — '
      + 'memory/perf-review-excel-audit.md records this as a subjective/participation metric the owner flagged '
      + 'as possibly optional, not tied to a hard number. Override-only.' },
  // ── Dispatch #145 — EAP. Investigated the same way as the rows above: re-checked
  // parseYearlyTargets in full, no column maps to "overall problem" (or any EAP-shaped concept)
  // anywhere in the yearly workbook. Unlike the six rows above, EAP's ACTUAL is real and
  // auto-sourced (SMG FullScale `overall_problem`, wired in review-engine.js's autoPopulateKPIs)
  // — only the TARGET side is override-only. ead is NOT here: its target is real and
  // workbook-sourced (REVIEW_METRIC_TARGET_FIELD.ead = 'tVoiceEAD'), so it needs no override
  // entry, matching the same reviewKey/REVIEW_METRIC_TARGET_FIELD sync rule this file's own
  // header comment describes (and target-overrides.test.js checks in the other direction).
  { field: 'tEAPTarget', reviewKey: 'eap', label: 'EAP — Experienced A Problem (%)', unit: 'pct',
    note: 'No workbook target column (checked parseYearlyTargets in full — nothing maps to "overall problem"). '
      + 'Actual is real and auto-sourced from SMG FullScale, Overall section, "Experienced a Problem (Yes)" — '
      + 'the OVERALL question, not the B2B-qualified one epb2b above uses. Override-only until the owner sets one.' },
  // ── Follow-up A (card req-1797474900003): the seven Daily-tab metrics the 2027 yearly file has no column for. No
  // review metric reads them (reviewKey null), so they are exempt from the review-engine sync checks. Smart Targets
  // proposes a per-store value for each and writes these rows on accept (src/engine/gap-targets.js); this registry
  // is what lets the Targets editor set or correct the same fields by hand, at any scope.
  { field: 'tAvgCheck', reviewKey: null, label: 'Average Check ($)', unit: 'num',
    note: 'No yearly column. Daily tab target (higher is better). Smart Targets proposes it from the store\'s own trailing check.' },
  { field: 'tRedAPct', reviewKey: null, label: 'T-Red A % of sales', unit: 'pct',
    note: 'No yearly column. Daily tab target (lower is better).' },
  { field: 'tRedBPct', reviewKey: null, label: 'T-Red B % of sales', unit: 'pct',
    note: 'No yearly column. Daily tab target (lower is better).' },
  { field: 'tPosOverPct', reviewKey: null, label: 'POS Overring % of sales', unit: 'pct',
    note: 'No yearly column. Daily tab target (lower is better).' },
  { field: 'tCashOSPct', reviewKey: null, label: 'Cash Over/Short % of sales', unit: 'pct',
    note: 'No yearly column. Daily tab grades the size of the miss, over or short (closer to zero is better); stored as a negative number like the built-in values.' },
  { field: 'tDrawer', reviewKey: null, label: 'Drawer Opens per day', unit: 'num',
    note: 'No yearly column. Daily tab target (lower is better). It scales with store volume, so a company-wide number rarely fits.' },
  { field: 'tPromoPct', reviewKey: null, label: 'Promo % of sales', unit: 'pct',
    note: 'No yearly column. Daily tab target (lower is better).' },
];
