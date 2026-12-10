// @ts-nocheck
export default {version:'6.046', date:'2026-12-10', changes:[
  'Meal Discount % — cash-controls ↔ food-cost crossover (owner ask, mid-conversation, ' +
  'unprompted: "we have to link cash controls to food cost and report that... meal-discount % as ' +
  'a real crossover metric worth surfacing in the EOM/FOB report family... comp meals are real ' +
  'dollars leaving the food-cost bucket"). Audited signal-registry.js\'s Controls loss-prevention ' +
  'group first: no field is literally named "meal discount %", but engine/metric-source.js already ' +
  'resolves empMealAmt/mgrMealAmt (Daily Glimpse/Controls/Register-Audit, the same Controls-group ' +
  'atoms) -- and src/lib/supabase.js\'s loadOpsCashSheet (qsr_cash_sheet, the auto QSRSoft ops-pull ' +
  'API stream) turned out to ALREADY compute a field literally named `mealDiscAmt` ' +
  '(emp_meal_discount_amt + mgr_meal_discount_amt), wired into zero METRIC_SOURCES chains until ' +
  'now. New mealDiscAmt (opsCashRows primary, same leads-Glimpse-leads-Controls-leads-Audit order ' +
  'every sibling Controls $ field here already uses) + mealDiscPct (kind:\'ratio\', %-of-sales) ' +
  'give metricSumRatio a true dollar-weighted Σ$/Σsales rollup -- no raw-row reads, no new ' +
  'source wiring, the standing auto-first/never-average-averages rules throughout. Surfaced as a ' +
  'new, clearly-labeled reference line in Food Cost > FOB Analysis (analytics.js\'s ' +
  'FOBAnalysisPanel), right under the FOB Contributors table, next to the existing "Emp / Mgr ' +
  'Meals" row -- deliberately kept OUT of FOB_COMP/computeFOBMetrics\' own array (a different data ' +
  'source; folding it in would silently corrupt that table\'s Food-Over-Base sum and ' +
  'aboveCount/checklist logic), so the FOB report\'s own food-cost-side figure and the cash-' +
  'controls-side figure for the same real-world comp\'d meals are finally visible side by side for ' +
  'the first time, each named as its own system. direction left deliberately UNSET on both new ' +
  'keys, mirroring empMealAmt/mgrMealAmt\'s own already-adjudicated "operational fact, no ruled ' +
  'direction" comment rather than importing the FOB-side empMeal %\'s separate direction:\'lower\' ' +
  'cost framing. Full writeup: memory/finding-meal-discount-controls-food-cost-crossover-2026-12-10.md.',
]}
