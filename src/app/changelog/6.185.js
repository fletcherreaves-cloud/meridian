// @ts-nocheck
export default {version:'6.185', date:'2026-12-16', headline:'A nightly check now compares what the app shows with the newest Operations Report and flags any day that differs.', changes:[
  'New nightly job (Nightly Drift Alert): for each of the last 35 closed business days it compares Product Net Sales, All Net Sales, guest count, OEPE without parked cars and cash over/short, store by store, with the newest Operations Report on file. Dollars must be within $1, guest count exact, OEPE within 1 second.',
  'It uses the app\'s own loaders and source chains, and records which source the app used for each day. Where the app was simply reading the Operations Report tables back, the day is counted as not independent and never as a clean pass.',
  'Findings go to one GitHub issue, with a comment only when a store-day newly differs or an old difference clears. Nothing in the app changed: no panel, source order or chain was touched.',
  'The Supabase client file now imports in plain Node with the environment passed in (no behavior change in the browser).',
]};
