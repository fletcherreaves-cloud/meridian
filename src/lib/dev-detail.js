// @ts-nocheck
// Who sees developer-only diagnostics -- card 10, 2026-12-15 "third check".
//
// The owner's report: a GM-role user saw the sidebar footer's "Very slow load" / "v6.146" with a
// "Startup load 105.6s · thresholds ..." tooltip, and the red DATA INCOMPLETE banner naming a raw
// table ("squadle_checklist_records"). Expected: admin-only.
//
// WHICH GATE (and why): engine/permissions.js's canSeePipelineDetail(userRole, isDeveloper) --
// literally `role === 'admin' || role === 'owner' || profiles.is_developer`. It already exists
// for exactly this class of content ("internal data-pipeline/engineering commentary -- which
// backend system is sourcing a column, a raw table/field name ... owner-directed to be
// admin/developer-only", 2026-12-13) and is what SwingAlarm, Store Assessments and the DT Speed
// panel use for the same kind of raw-table text. Reusing it keeps ONE definition of "may see
// engineering detail" instead of a third. It was not hasPermission(): that is keyed per
// permission string, and no key means "diagnostics" -- minting one would need a role-template
// migration for every saved role, for a rule that is simply "admin/developer". And it is not
// `is_developer` alone: CLAUDE.md scopes that flag to three explicitly-listed capabilities, and
// an admin with the flag unset (the owner's own business-operator tier) must still see the load
// timer -- "as admin they show".
//
// VIEW-AS: while an admin is previewing another role (App.js's viewAsRole sandbox) the preview
// must look like that role, so neither the real role nor the independent is_developer flag may
// leak through -- otherwise "View as GM" would still show the timer and could never be used to
// verify this very rule.
import { canSeePipelineDetail } from '../engine/permissions.js';

// `identityResolved` (2026-12-16 review): App.js initialises userRole to 'admin' (a local-dev
// convenience that CANNOT be removed -- AuthGate-bypassed sessions have no profile to read), so until
// the profile fetch lands the role is a placeholder, not a fact. Dev detail needs a RESOLVED
// admin/owner/developer: an explicit `false` here fails closed. Omitted = resolved (pure callers).
export function canSeeDevDetail({ userRole, isDeveloper, viewAsRole = null, effectiveRole = null, identityResolved = true } = {}) {
  if (identityResolved === false) return false;
  if (viewAsRole) return canSeePipelineDetail(effectiveRole || viewAsRole, false);
  return canSeePipelineDetail(userRole, isDeveloper);
}

// What a non-admin may be told about a failed data source. The banner's raw source labels are
// table/loader names ("squadle_checklist_records", "qsr_labor_summary", "lifelenz_dar") -- noise
// to a store manager and an internals leak. A non-admin keeps the honest "something didn't load,
// figures are understated" message; only the names (and the technical `detail` text carried in
// the hover title) are withheld. Pure, so the banner and its test share it.
export const REDACTED_SOURCE_LABEL = 'a data source';
export function redactDataError(err, canSeeDetail) {
  if (canSeeDetail || !err) return err;
  return { ...err, label: REDACTED_SOURCE_LABEL, detail: '' };
}
