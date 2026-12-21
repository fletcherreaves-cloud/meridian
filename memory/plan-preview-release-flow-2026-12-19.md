# Preview release flow for go-live (2026-12-19)

Owner ask: once employees are invited, new builds go to a preview link he evaluates before
anything reaches main; ship in off-hours.

**Start of this rule, owner-stated 2026-12-21:** "Until we push the first batch of invites you are fine to push updates to main." So the preview-first, off-hours flow starts when the first invite batch is sent (planned Dec 23 test group), not on a fixed date. Before that, verified changes merge to main as usual.

## What changed
- `vercel.json` `ignoreCommand` no longer skips preview builds. It now only skips docs-only
  commits (memory/ and *.md), on main and branches alike. Verified by running the literal
  command in a scratch repo: docs-only commit exits 0 (skip) and code commit exits 1 (build),
  each with VERCEL_ENV=production, preview and unset.
- Vercel Pro allows 6,000 deployments/day, so the old Hobby 100/day reason for skipping previews
  is gone.

## Measured facts (2026-12-19)
- One Supabase project only (`/v1/projects` returned 1). Vercel has VITE_SUPABASE_URL and
  VITE_SUPABASE_ANON_KEY set for the preview target too, so previews hit the live database.
- Supabase `uri_allow_list` covers meridianbi.vercel.app, localhost and old Netlify/GitHub Pages
  hosts, not preview hosts. Deliberately left that way: invite links are built from
  `window.location.origin` (time-off.js `_inviteRedirectTo`, bulk-import.js `_redirectTo`,
  admin.js), so if preview hosts were allowed, an invite sent from a preview page would send the
  employee to a preview they cannot open. Unallowed, Supabase falls back to the site URL
  (production).
- Sign-in on a preview works by typing the 6-digit code (AuthGate `verifyOtp`); the email's
  link goes to production.
- Vercel Authentication protects all deployments except the production domain, so preview URLs
  need the owner's Vercel login.
- Backups: daily physical backups, 7 kept, PITR off (`/database/backups`).
- `app_access_log`, last 30 days, non-test: ~40 events from 1-3 people. Too little to choose a
  quiet window; 10pm-5am Central is the starting guess. Re-measure mid-January 2027.

## Rule
See CLAUDE.md "Release rule once real employees are on the app".
