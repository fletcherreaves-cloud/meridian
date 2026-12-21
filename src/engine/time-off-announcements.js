// @ts-nocheck
// Time Off Announcements -- audience resolution (owner ask, live, 2026-12-12). Pure, no React, no
// network -- same "resolution logic lives in src/engine/, I/O lives in src/lib/supabase.js" split
// CLAUDE.md's own Dev Rules call for and this file's own supabase.js sibling comment restates for
// Time Off specifically. The one job here: given an announcement's audience_type/audience_value
// and the SAME eligibleRoster buildEligibleRoster() already produces for AdminUsersTab, decide
// exactly who it resolves to -- and separate "resolves to this person" from "this person can
// actually receive it" (a forced-login splash can only ever fire for someone who has a real
// account to log into).
//
// Audience shapes (mirrors supabase/schema-time-off-announcements-2026-12-12.sql's own comment):
//   individual -- { personIds: [profiles.id, ...] }
//   group      -- { roles: [roleId, ...] | null, locs: [loc, ...] | null } -- either/both may be
//                 omitted ("no filter on that axis"); roster rows with no `loc` (AS/OM/DO, whose
//                 scope is a set of stores, not one) never match a locs filter, same as every
//                 other loc-scoped check in this codebase.
//   bulk       -- audience_value ignored entirely; every eligible roster row.
import { unpadLoc } from '../constants.js';
import { rowMatchesRolePill } from './time-off.js';

export const AUDIENCE_TYPES = ['individual', 'group', 'bulk'];

// `roster`: buildEligibleRoster()'s output (src/engine/time-off.js) -- the SAME array
// AdminUsersTab/Sync Exceptions already build from profiles+staffAssignments+lifelenzRoster, never
// a fresh query against the whole `profiles` table. Returns:
//   eligible   -- matched rows that HAVE a real account (personId set) -- these actually get a
//                 time_off_announcement_reads row and a best-effort push.
//   noAccount  -- matched rows with no personId (roster-only candidates: LifeLenz-only hires,
//                 AS/OM/DO staff_assignments holders who've never logged in) -- correctly excluded
//                 from delivery, surfaced separately so the authoring UI can show "N cannot
//                 receive -- no account yet" rather than silently dropping them with no count.
//   matchedCount -- eligible.length + noAccount.length, for a UI summary line.
// `stagedInvites` (owner ask, 2026-12-21: "it says 337 matched, that needs to scale back to staged
// and actual users only"): loadPendingInvites()'s rows. When passed, a no-account roster row only
// counts toward `noAccount`/`matchedCount` if it has an unconsumed staged invite (matched by email,
// then by staged name) -- LifeLenz-only people nobody has staged yet are dropped from the count
// entirely instead of inflating it. Omitted (undefined) keeps the old every-roster-row behavior.
const _normInviteName = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
export function stagedInviteMatcher(stagedInvites) {
  const emails = new Set();
  const names = new Set();
  for (const inv of stagedInvites || []) {
    if (!inv || inv.consumedAt) continue;
    if (inv.email) emails.add(String(inv.email).trim().toLowerCase());
    if (inv.stagedName) names.add(_normInviteName(inv.stagedName));
  }
  return (row) => !!row && (
    (row.email && emails.has(String(row.email).trim().toLowerCase()))
    || (row.name && names.has(_normInviteName(row.name))));
}

export function resolveAnnouncementAudience({ audienceType, audienceValue } = {}, { roster = [], stagedInvites } = {}) {
  const pool = Array.isArray(roster) ? roster : [];
  let matched;

  if (audienceType === 'bulk') {
    matched = pool;
  } else if (audienceType === 'individual') {
    const ids = new Set((audienceValue?.personIds || []).filter(Boolean));
    matched = ids.size ? pool.filter(r => ids.has(r.personId)) : [];
  } else if (audienceType === 'group') {
    const roles = Array.isArray(audienceValue?.roles) && audienceValue.roles.length
      ? new Set(audienceValue.roles) : null;
    const locs = Array.isArray(audienceValue?.locs) && audienceValue.locs.length
      ? new Set(audienceValue.locs.map(unpadLoc)) : null;
    if (!roles && !locs) {
      matched = []; // a 'group' send with neither axis set resolves to nobody, not everybody --
                     // "everyone" is what the 'bulk' type is for; this prevents an empty/cleared
                     // group picker from silently acting as a bulk send.
    } else {
      // Roles may be plain role ids or the Users tab's special pills (office, OM, Dept/Shift Mgr
      // tiers); rowMatchesRolePill handles both, and a row matches if it fits ANY picked pill.
      matched = pool.filter(r =>
        (!roles || [...roles].some(id => rowMatchesRolePill(r, id))) && (!locs || (r.loc != null && locs.has(unpadLoc(r.loc)))));
    }
  } else {
    matched = [];
  }

  const eligible = matched.filter(r => r.personId);
  let noAccount = matched.filter(r => !r.personId);
  if (Array.isArray(stagedInvites)) {
    const isStaged = stagedInviteMatcher(stagedInvites);
    noAccount = noAccount.filter(isStaged);
  }
  return { eligible, noAccount, matchedCount: eligible.length + noAccount.length };
}

// Whether a given roster row is even a legal audience candidate at all -- used by the "individual"
// picker to grey out / label a roster-only row "cannot receive -- no account yet" instead of
// letting an admin pick someone who can never actually see the forced splash.
export function canReceiveAnnouncement(rosterRow) {
  return !!rosterRow?.personId;
}

// Pure predicate the forced-login gate's own "do I have anything pending" check reduces to, once
// it has the caller's own pending rows (loadPendingTimeOffAnnouncements's output) in hand -- kept
// here, not inlined in App.js, so it's unit-testable without React or a live session.
export function hasPendingAnnouncements(pendingRows) {
  return Array.isArray(pendingRows) && pendingRows.length > 0;
}
