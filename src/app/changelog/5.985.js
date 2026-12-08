// @ts-nocheck
export default {version:'5.985', date:'2026-12-08', changes:[
  'Invites: closed the real race the owner flagged ("once I hit send on the invite, the race is ' +
  'on!") -- every invite surface previously left role=\'manager\'/accessible_locs=null ' +
  '(unrestricted, every store) on the new profile until an admin separately fixed it afterward, ' +
  'because profiles.id is a foreign key to auth.users.id and the row cannot exist until ' +
  'signInWithOtp creates the auth user. New stagePendingInvite() writes role/accessible_locs/ ' +
  'position_tag to a pending_invites table BEFORE the invite is sent; a rewritten ' +
  'handle_new_user() trigger consumes a matching row ATOMICALLY in the same transaction that ' +
  'creates the profile -- no poll-then-UPDATE window for either RLS-governed field. Verified ' +
  'live end-to-end against the real Supabase project before any application code was built on ' +
  'it. Three invite surfaces (RosterInviteModal, AdminSyncTab\'s own invite(), Admin > Users\' ' +
  'quick-invite form) now collect Role + Store scope + Position tag up front and stage them; a ' +
  'fourth -- the one-click per-row "Invite" quick action, which has no form to collect a scope in ' +
  '-- gets a safer DEFAULT instead: sendRosterInvite() now scopes accessibleLocs to the ' +
  'candidate\'s own store when the caller passes none, rather than leaving it unrestricted. New ' +
  'profiles.position_tag column (admin-set free-form label, e.g. GM/AM/Office Staff -- ' +
  'deliberately independent of role and of the LifeLenz-driven job_title_code) surfaced via a ' +
  'suggestions datalist everywhere an admin sets role+store (RoleStoresEditModal included). 11 ' +
  'new tests (dispatch-pending-invites-2026-12-08.test.js). See ' +
  'memory/finding-pending-invites-race-2026-12-08.md for the full design and live verification.',
  'Removed the unused/undocumented "Deploy to GitHub Pages" GitHub Actions workflow -- confirmed ' +
  'not part of this app\'s deploy path (Vercel-only per CLAUDE.md), unreferenced anywhere in the ' +
  'repo, and its one real failure was a transient GitHub-side artifact-index propagation race, ' +
  'not a bug worth fixing in a workflow nobody uses.',
]}
