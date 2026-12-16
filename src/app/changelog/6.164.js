// @ts-nocheck
export default {version:'6.164', date:'2026-12-15', headline:'Detailed release notes are now limited to administrators, owners and developers.', changes:[
  'Owner-requested security fix: the full technical changelog is now restricted to the admin and owner roles and to logins flagged '
  + 'is_developer, enforced in the database and API as well as in the UI. It used to be bundled into the client (every role, and '
  + 'anyone who fetched the script chunk, could read it) and it carries internal figures and debugging notes. The About modal now '
  + 'shows every other role a short generic "What\'s new" note: the version number, the build date and, when the newest version '
  + 'declares one, a single non-sensitive headline line.',
  'Database: new table app_changelog (version, released, entries jsonb, audience, tenant_id; primary key tenant_id + version) with '
  + 'row-level security on. SELECT is allowed only when get_my_role() is admin or owner, or the caller\'s profile has is_developer '
  + 'true (and the login is not disabled or merged). There is no insert, update or delete policy and those privileges are revoked '
  + 'from signed-in roles; anon has no privileges at all. DDL: supabase/schema-app-changelog-2026-12-15.sql (idempotent, NOT yet '
  + 'run).',
  'Publishing: scripts/publish-changelog.mjs reads src/app/changelog/<version>.js and upserts every version into app_changelog '
  + 'with the service role (dry run by default, --apply to write, credentials from env only, prints counts never text). A new '
  + 'workflow, Publish Changelog, runs it on a push to main that touches the changelog files, and can be run by hand. Until the DDL '
  + 'is run and the first publish is applied, an admin opening About sees an explicit "not published yet" message.',
  'Client: src/app/changelog/index.js (the glob that pulled every version file into a ~1 MB gzipped lazy chunk) is gone. No client '
  + 'module imports the changelog files any more; changelog-panel.js loads rows through the new src/lib/app-changelog.js only for '
  + 'admin, owner or developer, and never issues the request for anyone else. changelog-latest.js still carries only version and '
  + 'date, plus an optional one-line headline that scripts/gen-changelog-latest.mjs validates (single line, 140 characters at most, '
  + 'no dollar figures) from an optional headline field in the newest version file.',
  'Tests: real renderings of the panel as admin, owner and a developer versus gm, manager and area_supervisor, with the loader '
  + 'asserted never called for the latter; DDL text and revokes; a source scan that no client module imports the changelog '
  + 'directory; the generator and its sync check. scripts/audit-changelog-exposure.mjs lists, by version number only, which existing '
  + 'entries look like they hold dollar or district figures or debugging notes, because the files remain in the public repository '
  + '(memory/finding-changelog-restricted-2026-12-15.md has the counts and the owner decision that leaves).',
]};
