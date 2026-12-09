// @ts-nocheck
export default {version:'6.020', date:'2026-12-09', changes:[
  'Fixed two stale live-data bugs in Roles & Permissions, caught by direct screenshot review: the ' +
  '\'owner\' role was still showing its old \'Owner / Developer\' label (unchanged since the ' +
  '2026-12-09 rename) and \'manager\' was still showing level 6 instead of its code default of 3 ' +
  '-- both because getOrgRoles()\'s reconciliation chain only ever fills in MISSING roles/fields, ' +
  'never corrects an already-persisted stale value. New reconcileKnownStaleValues() (permissions.js) ' +
  'is a narrow, one-time fix for these two named corrections, not a standing re-apply-forever policy.',
  '\'Manager\' can no longer be deleted from Roles & Permissions -- it\'s the literal DB default ' +
  'every new, unconfigured signup lands on (profiles.role default \'manager\'), so deleting it was ' +
  'a real lockout risk, not a cosmetic choice. Now system:true (same protection every other ' +
  'built-in role already has) and shows a description explaining why.',
  '"Apply 5-tier preset" is now revertable, one level, owner/admin only: a "Revert last preset ' +
  'apply" button appears after an apply and restores the exact pre-apply panel-visibility state ' +
  '(snapshotted to Supabase org_config so it survives a device switch). Not a history stack -- ' +
  'applying the preset again overwrites the one snapshot, same as any single-undo affordance.',
  'Fixed a third, previously-missed spelling variant of Üükarr\'s name: src/constants.js\'s ' +
  'supervisorGroups() map -- the live data actually driving scope resolution, the contact ' +
  'directory, and huddle narratives -- still used \'Zukarr\' (no umlaut), a different location ' +
  'than the build.py dict already fixed in a prior PR. Corrected there plus 16 dependent test files.',
]}
