// @ts-nocheck
// ── Reports Hub catalog (v6.200, owner-approved 2026-12-16) ───────────────────────────────────
// EXACTLY 17 reports, grouped by the question a reader is asking: Today, Sales, Speed, Cash and
// food cost, People, Guests, Leadership, Custom. Replaces the earlier ~40-tile, seven-category
// cross-listing (memory/project-reports-redesign.md) and the five "subscription" tiles.
//
// Owner condition (Dec 16): NO unique report is lost. Every old Reports screen is accounted for in
// memory/plan-reports-hub-mapping-2026-12-16.md. Until each one becomes a real tab inside its new
// home, it is a `member` here: reachable from its report's card ("Also in this report") and by deep
// link, never deleted. Nothing below deletes or renames a panel id.
//
// Gating: ONE gate, the same one the sidebar uses -- `sees(panel)` is App.js's seesPanel (bundles /
// panel_access_overrides / systemwide hold / legacy perm). A report is listed only if the reader can
// open at least one of its screens, and it opens the first screen they can open. There is no second
// permission list in this file; label/icon/perm all come from panel-registry.js's PANEL_BY_ID.
import { PANEL_BY_ID } from './panel-registry.js';

export const REPORT_GROUPS = [
  'Today', 'Sales', 'Speed', 'Cash and food cost', 'People', 'Guests', 'Leadership', 'Custom',
];

// id = stable hub key (stored in pins/recents -- never rename). screens[0] is the primary screen.
export const REPORTS_17 = [
  { id: 'scorecard', label: 'Scorecard', icon: '📄', group: 'Today',
    desc: 'The store, leadership and above-store one-pagers, org summary, targets vs actual and the store profile.',
    screens: ['one-pager', 'above-store', 'operator-summary', 'targets-vs-actual', 'location-dossier', 'loc-intel'] },
  { id: 'form-completions', label: 'Form completions', icon: '✅', group: 'Today',
    desc: 'Which checklists and forms got done, by store and occurrence.',
    screens: ['forms-completion'] },

  { id: 'sales-channels', label: 'Sales channels', icon: '🔀', group: 'Sales',
    desc: 'Drive-thru, delivery, mobile order, kiosk and front counter: share of sales and its trend.',
    screens: ['channel-mix', 'delivery-mix'] },
  { id: 'item-velocity', label: 'Item velocity', icon: '🔥', group: 'Sales',
    desc: "What's selling and what's dying, across the stores you pick.",
    screens: ['item-velocity'] },
  { id: 'what-moved-sales', label: 'What moved sales', icon: '🌦️', group: 'Sales',
    desc: 'Weather, repricing and promo or discount effects on sales and guest counts.',
    screens: ['weather-impact', 'price-change-impact', 'promo-roi'] },
  { id: 'performance-trends', label: 'Performance trends', icon: '📊', group: 'Sales',
    desc: 'Month to date, last month and two months back by store, plus the rolling projections trend table.',
    screens: ['trend-report', 'fob-reference-table'] },
  { id: 'forecast-accuracy', label: 'Forecast accuracy', icon: '🎯', group: 'Sales',
    desc: 'How close the forecast came, by model, plus the labor forecast accuracy comparison.',
    screens: ['forecast-reports'] },

  { id: 'drive-thru-speed', label: 'Drive-thru speed', icon: '🚗', group: 'Speed',
    desc: 'Speed of service by station, plus OEPE without parked time, overall and by daypart.',
    screens: ['dt-sos', 'dt-oepe-report', 'daypart-oepe-report'] },

  { id: 'cash-and-controls', label: 'Cash and controls', icon: '🛡️', group: 'Cash and food cost',
    desc: 'T-Reds, cash over/short, refunds and POS overrides, plus the day-of-week cash pattern.',
    screens: ['loss-prevention', 'cash-variance-pattern'] },
  { id: 'food-cost-and-inventory', label: 'Food cost and inventory', icon: '📦', group: 'Cash and food cost',
    desc: 'Inventory control, the controls to food cost link, weekly count status and the weekly inventory check.',
    screens: ['eom-dashboard', 'controls-food-cost-link', 'weekly-count-status', 'spot-check-ruler-report'] },
  { id: 'supplier-efficiency', label: 'Supplier efficiency', icon: '🍟', group: 'Cash and food cost',
    desc: 'Food and oil use against target, with the dollar opportunity, from the supplier programs.',
    screens: ['conversion-efficiency', 'oil-efficiency'] },

  { id: 'labor-opportunity-cost', label: 'Labor opportunity cost', icon: '⏱️', group: 'People',
    desc: 'Overtime, overstaffing and understaffing dollars, broken into drivers, by store.',
    screens: ['labor-opportunity-cost'] },
  { id: 'pay-rate-history', label: 'Pay rate history', icon: '💰', group: 'People',
    desc: 'Every raise and review-cycle event with its real dollar impact, per employee.',
    screens: ['pay-rate-history'] },

  { id: 'guest-experience', label: 'Guest experience', icon: '💬', group: 'Guests',
    desc: 'Guest Voice scores and comments, graded visits and logged customer complaints.',
    screens: ['smg-voice', 'graded-visits', 'customer-complaints'] },
  { id: 'visit-readiness', label: 'Visit readiness', icon: '🛡️', group: 'Guests',
    desc: 'How ready each store is for a graded visit, with the top risk drivers.',
    screens: ['visit-readiness'] },

  { id: 'leaderboards', label: 'Leaderboards', icon: '🏆', group: 'Leadership',
    desc: 'Rankings, record days and top and bottom performers.',
    screens: ['ranking'] },

  { id: 'custom-reports', label: 'Custom reports', icon: '🧩', group: 'Custom',
    desc: 'Pick any metrics side by side over a date range and scope. Save and share. Daily Performance Scorecard is the starter template.',
    screens: ['custom-reports', 'report'] },
];

/** Builds the Reports Hub list for one reader. `sees` is the panel predicate (App.js's seesPanel).
 *  Returns one entry per report the reader can open at least one screen of, in the fixed order above:
 *  { id, label, icon, group, desc, openId, members:[{id,label}] }. `openId` is the first screen the
 *  reader can open; `members` are the OTHER screens of the same report they can open. */
export function reportsCatalog(sees) {
  const out = [];
  for (const r of REPORTS_17) {
    const open = r.screens.map(id => PANEL_BY_ID[id]).filter(p => p && sees(p));
    if (!open.length) continue;
    out.push({
      id: r.id, label: r.label, icon: r.icon, group: r.group, desc: r.desc,
      openId: open[0].id,
      members: open.slice(1).map(p => ({ id: p.id, label: p.label })),
    });
  }
  return out;
}
