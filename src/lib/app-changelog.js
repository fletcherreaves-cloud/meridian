// @ts-nocheck
// ── Technical changelog loader (restricted) ─────────────────────────────────────────────────────
// Owner-requested security fix, 2026-12-15: the full changelog carries district figures and internal
// debugging notes, so it no longer ships in the client bundle. It lives in `app_changelog`
// (supabase/schema-app-changelog-2026-12-15.sql), whose RLS policy returns rows only to
// admin / owner roles and profiles.is_developer. That policy is the real enforcement boundary; the
// role check below only decides whether the UI bothers to ask, so a non-privileged user never even
// issues the request (and never sees a misleading empty list).
//
// Rows are published by scripts/publish-changelog.mjs from src/app/changelog/*.js. NOTHING in the
// client imports those files -- src/__tests__/changelog-restricted-2026-12-15.test.js enforces it.
import { supabase } from './supabase.js';

// Roles whose RLS policy allows the read. Mirrors `get_my_role() in ('admin','owner')` in the DDL;
// the developer half is profiles.is_developer, passed in as a boolean.
export const TECHNICAL_CHANGELOG_ROLES = ['admin', 'owner'];

// Fail closed: an unknown/missing role without the developer flag gets nothing. `isDeveloper` must
// be exactly `true` -- a truthy string or 1 is not the flag.
export function canViewTechnicalChangelog({ role, isDeveloper } = {}) {
  return TECHNICAL_CHANGELOG_ROLES.includes(role) || isDeveloper === true;
}

const PAGE = 500; // PostgREST caps a response at 1000 rows by default and there are ~1500 versions

function isMissingTable(error) {
  const code = error?.code || '';
  const msg = String(error?.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|schema cache/i.test(msg);
}

export function mapChangelogRow(r) {
  return {
    version: String(r.version),
    date: r.released || '',
    changes: Array.isArray(r.entries) ? r.entries.filter(c => typeof c === 'string') : [],
  };
}

// Resolves { status, rows, message? }.
//   status 'ok'            -> rows (newest-released first; the panel re-sorts by version number)
//   status 'empty'         -> the query succeeded and returned nothing: unpublished, or RLS denied this login
//   status 'not-published' -> the table does not exist yet (DDL not run)
//   status 'unavailable'   -> no Supabase client (local no-backend run)
//   status 'error'         -> any other failure (message is the server's own text)
// `onPage(rowsSoFar)` fires after each page so the panel can paint the newest entries before the
// whole history (~1500 versions) has arrived.
export async function loadAppChangelog({ onPage } = {}) {
  if (!supabase) return { status: 'unavailable', rows: [] };
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('app_changelog')
      .select('version,released,entries')
      .eq('audience', 'technical')
      .order('released', { ascending: false })
      .order('version', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) {
      if (isMissingTable(error)) return { status: 'not-published', rows: [] };
      return { status: 'error', rows, message: String(error.message || 'request failed') };
    }
    const page = (data || []).map(mapChangelogRow);
    rows.push(...page);
    if (onPage && page.length) onPage(rows.slice());
    if (page.length < PAGE) break;
  }
  return { status: rows.length ? 'ok' : 'empty', rows };
}
