// @ts-nocheck
// ── Plain-language names for data sources, for banners the owner/GMs read ───────────────────────
// Duet third-check card 9 (2026-12-15). supabase.js's data-load failure registry labels each failed
// read with whatever string the loader's author passed (`'squadle_checklist_records'`, `'hme_dt_daily'`,
// `'qsr act summary (rollup table)'`...), and the red banner printed that label verbatim:
//   "1 page(s) failed to load across 1 source(s): squadle_checklist_records. Figures from this source
//    are UNDERSTATED — reload before acting on them."
// A table name is a developer's word for it. This turns a label into the words an operator uses, and
// builds the one-sentence banner from them. Pure (no React, no Supabase) so it can be tested directly.

// Explicit names where the generic rule below would read badly or lose the meaning.
const PLAIN = {
  squadle_checklist_records: 'checklist',
  hme_dt_daily: 'drive-thru timer',
  qsr_daily_activity: 'daily sales and speed',
  'qsr act summary': 'daily sales',
  'daily sales': 'daily sales',
  daily_glimpse_daily: 'daily glimpse',
  glimpse: 'daily glimpse',
  cash_sheet_daily: 'cash sheet',
  salesledger: 'sales ledger',
  sales_ledger_daily: 'sales ledger',
  laborrows: 'labor',
  labor_rows: 'labor',
  opsrows: 'operations report',
  ops_rows: 'operations report',
  ctrl_rows: 'controls',
  audit_rows: 'register audit',
  dar_rows: 'drive-thru speed',
  dthistory: 'drive-thru history',
  lifelenz_schedule: 'schedule',
  qsr_fob: 'food cost',
  qsr_ebos_daily: 'supply purchases',
  smg_fullscale: 'guest voice',
  smg_comments: 'guest comments',
  org_events: 'events',
  'daypart activity': 'daypart sales',
};

const VENDOR_PREFIX = /^(qsr|lifelenz|smg|eom|org|inv|hme)_/;
const NOISE_SUFFIX = /_(daily|rows|records|summary|monthly|history|entries|stat|stats)$/;

/** A short operator-facing name for a data-load label — never a raw table name. */
export function plainSourceName(label) {
  const raw = String(label == null ? '' : label).trim();
  if (!raw) return 'some';
  const key = raw.toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();     // drop "(rollup table)" etc.
  if (PLAIN[key]) return PLAIN[key];
  if (PLAIN[raw.toLowerCase()]) return PLAIN[raw.toLowerCase()];
  let words = key;
  if (/^[a-z0-9_]+$/.test(key) && key.includes('_')) {                   // snake_case => a table name
    let t = key.replace(VENDOR_PREFIX, '');
    while (NOISE_SUFFIX.test(t)) t = t.replace(NOISE_SUFFIX, '');
    words = t.replace(/_/g, ' ');
  } else if (/[a-z][A-Z]/.test(raw)) {                                    // camelCase => split it
    words = raw.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  }
  words = words.trim();
  return words || 'some';
}

/** Distinct plain names for a list of data-error entries ({label}), in first-seen order. */
export function plainSourceNames(entries) {
  const out = [];
  for (const e of entries || []) {
    const n = plainSourceName(e && e.label);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

function joinWords(list) {
  if (list.length <= 1) return list[0] || '';
  return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
}

// Labels whose startup stage App.js re-runs on its own (after startup settles, up to 3 times, 20-60 s
// apart) while they are still incomplete. Only these get the "Retrying automatically." tail — the
// banner never promises a retry that nothing performs.
export const AUTO_RETRIED_LABELS = new Set(['squadle_checklist_records', 'hme_dt_daily']);

/**
 * The banner sentence. One source:   "Some checklist data didn't load, so checklist numbers may be low."
 * Several:                           "Some checklist and drive-thru timer data didn't load, so those numbers may be low."
 * Unknown/empty label:               "Some data didn't load, so some numbers may be low."
 */
export function dataIncompleteMessage(entries) {
  const names = plainSourceNames(entries).filter(n => n !== 'some');
  let head;
  if (!names.length) head = "Some data didn't load, so some numbers may be low.";
  else if (names.length === 1) head = `Some ${names[0]} data didn't load, so ${names[0]} numbers may be low.`;
  else head = `Some ${joinWords(names)} data didn't load, so those numbers may be low.`;
  const allRetried = (entries || []).length > 0 && (entries || []).every(e => AUTO_RETRIED_LABELS.has(e && e.label));
  return head + (allRetried ? ' Retrying automatically.' : ' Reload if it stays.');
}
