// @ts-nocheck
export default {version:'5.874', date:'2026-12-01', changes:[
  '**On-Hand / Variance Stat manual uploads now save to Supabase immediately**, instead of ' +
  'staying session-only — reverses the "device-local only" call from 2026-11-28, which rested ' +
  'on an RLS/blast-radius worry that turned out false once actually measured: `qsr_onhand`/' +
  '`qsr_variance_stat` already carry the same open client-write policy as `audit_rows`/' +
  '`fob_rows`, which already write from the client this exact way. A new `source` column ' +
  '(\'auto\' | \'manual\') makes the real automated QSRSoft pull always outrank a manual upload ' +
  'for the same (loc,period,wrin) — whichever source is actually present populates what it ' +
  'can, but a manual row never clobbers a real pull\'s row. See ' +
  '`memory/finding-onhand-variance-manual-upload-2026-11-28.md` (2026-12-01 correction).',
]};
