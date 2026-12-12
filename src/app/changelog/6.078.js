// @ts-nocheck
export default {version:'6.078', date:'2026-12-12', changes:[
  'Fixed a real data-corruption bug found while verifying a roster of above-store invites before '
  + 'sending them: the plain per-row "Invite" button in Time Off\'s Users & Balances table '
  + '(inviteRow) called sendRosterInvite() with no role/store-scope/access-type options at all -- '
  + 'every one of those then got coerced to a hardcoded default (role unset, Full Meridian access, '
  + 'no Time Off Admin) and silently UPSERTED over anyone who already had a carefully staged '
  + 'pending_invites row (a real role, a scoped store list, "Time Off only", a Time Off Admin '
  + 'grant) -- clicking that one button would wipe the staging with zero warning. stagePendingInvite() '
  + '(src/lib/supabase.js) now reads the existing unconsumed row first and falls back to its '
  + 'already-staged value for any field this call didn\'t explicitly specify, rather than a '
  + 'hardcoded default; sendRosterInvite() no longer collapses an omitted field to a concrete '
  + 'value before that point. A genuinely new invite with nothing staged yet behaves exactly as '
  + 'before.',
  'Added "Store Support" -- a new role for Mario Reeves\' dedicated, full-time above-store role '
  + '(preparing every Oklahoma location for its annual RGR graded visit). Same shape as Office '
  + 'Staff/the 3 department roles: conservative MANAGER_PERMS-copy baseline, outside the store/'
  + 'district operational ladder. profiles.role CHECK constraint widened live; schema.sql kept in '
  + 'sync.',
  '\'owner\' is now Time-Off eligible (ELIGIBLE_ROLES, engine/time-off.js) -- previously only '
  + '\'admin\'/\'owner\' were excluded from Time Off entirely, on the theory that both bypass the '
  + 'app\'s permission system and never need a tracked balance. \'admin\' stays excluded (it\'s '
  + 'this app\'s engineering/developer-flavored top tier, per is_developer\'s own separation), but '
  + '\'owner\' is the real business-owner/operator tier -- a second, separate \'owner\'-role login, '
  + 'distinct from an \'admin\' identity, can now have its own tracked vacation/PTO like any other '
  + 'employee.',
  'Audit Log: added a field-by-field plain-English diff ("What changed, field by field") to the '
  + 'expanded Details view, one level deeper than the existing one-line summary and sitting above '
  + 'the raw before/after JSON, which is unchanged -- a 15-key policy-settings payload where one '
  + 'number moved now reads as one line ("Carryover cap (days): (none) -> 15"), not a wall of raw '
  + 'JSON. Known id-shaped fields (approver, covering person, store) resolve to a real name/label '
  + 'via the same nameOf/storeLabelOf the existing summary already uses.',
]};
