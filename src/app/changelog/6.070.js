// @ts-nocheck
export default {version:'6.070', date:'2026-12-12', changes:[
  'New: Merge Duplicate Profiles (Time Off > Users & Balances, admin/owner only). When someone '
  + 'ends up with two real logins -- most often a manual invite PLUS a later LifeLenz-roster/bulk-'
  + 'onboarding account for the same person -- an admin can now merge them for real: every record '
  + 'tied to the duplicate profile (Time Off balances/requests/approvals, and 36 other tables app-'
  + 'wide, not just Time Off) moves onto the account you keep, and the duplicate\'s login is '
  + 'disabled right away. Owner: "bound to happen," asked for this to apply app-wide, not just Time '
  + 'Off.',
  'Automatic detection: a new possible-duplicates banner surfaces exact AND close-misspelling name '
  + 'matches ("Jon Smith" vs "John Smith") across every real profile, corroborated where available '
  + 'by a shared store or a still-unlinked LifeLenz roster identity. Reuses this app\'s existing '
  + 'fuzzy name-match scorer (src/engine/org-structure-match.js, built 2026-12-10 for the invite '
  + 'wizard) rather than a second implementation.',
  'Manual override, same modal: pick ANY two profiles directly and force a merge, for a case the '
  + 'detector misses or mismatches entirely -- no detected pair required.',
  'A disabled/merged login is a real, permanent block, not just a one-time nudge: checked on both '
  + 'a restored session AND a genuine fresh sign-in (AuthGate.js), and enforced at the RLS layer '
  + 'too (get_my_role()/my_locs() both now deny a merged/disabled profile), not only client-side.',
  'Schema: profiles.merged_into/disabled_at, profile_merges audit table, merge_profiles()/'
  + 'undo_profile_merge() RPCs (schema-profile-merge-2026-12-12.sql). Never a hard delete -- '
  + 'undo re-enables the login but, same as this repo\'s other reversible-admin-action tables, '
  + 'does not walk every moved record back.',
  '24 new tests (profile-dedup detector, the real AdminUsersTab call site, and the AuthGate '
  + 'session-security gate).',
]};
