// scripts/lib/report-email-renderers.mjs -- server-side renderers for scheduled report email.
//
// A renderer turns ONE subscription into the flat table every export path already speaks:
//   ({ supabase, locs, sub, now }) -> { title, subtitle?, headers, rows }
// `locs` is already clamped to the recipient's own scope by the sender, so a renderer never has to
// re-check access; it must only read those stores. Keyed by the subscription's `report` value.
//
// ONLY the reports with a server-side data path are registered. The rest of the 17 render in the browser
// today (their data is assembled client-side from many loaders), so the sender records them as
// "no_renderer" in the dry-run log instead of faking an attachment. Adding a report = one entry here.
import { detectWeeklyCountDay, cycleCompliance } from '../../src/engine/count-cycle.js';
import { STORE_NAMES } from '../../src/constants.js';
import { ctParts } from '../../src/engine/report-email.js';

async function loadOnHand(supabase, period) {
  const { data, error } = await supabase.from('qsr_onhand').select('loc,cls,wrin,last_counted,active,recipe_item').eq('period', period);
  if (error) throw new Error('qsr_onhand: ' + error.message);
  return (data || []).map(r => ({ ...r, recipeItem: r.recipe_item }));
}

const unpad = (l) => String(l).replace(/^0+/, '') || '0';

export const RENDERERS = {
  // Same engine the Weekly Cycle Digest and the Count Cycle panel use (cycleCompliance), so the
  // attachment cannot disagree with the screen.
  'weekly-count-status': async ({ supabase, locs, now }) => {
    const ct = ctParts(now).date;
    const period = ct.slice(0, 7);
    const want = new Set(locs.map(unpad));
    const rows = (await loadOnHand(supabase, period)).filter(r => want.has(unpad(r.loc)));
    const compliance = cycleCompliance(rows, { asOf: ct });
    const detected = detectWeeklyCountDay([rows]);
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return {
      title: 'Weekly Count Status', subtitle: `As of ${ct}`,
      headers: ['Store', 'Status', 'Count day', 'What to do'],
      rows: compliance.filter(c => want.has(unpad(c.loc))).map(c => [
        STORE_NAMES[unpad(c.loc)] || unpad(c.loc), c.status, DAYS[detected[unpad(c.loc)]?.weekday] || '',
        (c.exceptions || []).map(e => e.detail).join(' | ') || 'On cycle',
      ]),
    };
  },
};
