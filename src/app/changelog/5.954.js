// @ts-nocheck
export default {version:'5.954', date:'2026-12-06', changes:[
  'Time Off > Users & Balances: new "Name A–Z / Group by tier" control. Tiers, in order: General ' +
  'Manager, Shift Manager, Department Manager, Supervisor, OM, DO, VP, Unclassified -- name-sorted ' +
  'within each. Store-level tiers come from the confirmed LifeLenz job codes (00641 GM; 00647/00739 ' +
  'Shift Manager; 10001 Department Manager -- new `tierForJobCode()` in lifelenz-shift-jobs.js); ' +
  'Supervisor/OM/DO/VP come from the Meridian role, unchanged. People never synced from LifeLenz ' +
  'fall back to their Meridian role (a profile-only GM groups as General Manager). The two real but ' +
  'unnamed codes (00671/10002), the `sm_am_dm`/`manager` roles (no single tier) and anything ' +
  'unknown show as Unclassified -- listed, never hidden or guessed into a named tier.',
  'Each row now shows email AND phone (from lifelenz_employee_contact) on its own line, or "No email ' +
  'or phone on file". Rows with no Time Off account get an Invite button right in the table -- the ' +
  'same real send the "Invite from LifeLenz Roster" modal uses (extracted to one shared ' +
  '`sendRosterInvite()`, not a second copy).',
  'Direct reports: GM-tier rows expand to list the other managers at the same store; Supervisor/OM/' +
  'DO rows list who reports to them via the existing reports-to assignments (unchanged). Same-store ' +
  'grouping is deliberate -- the assignment graph keeps one holder per store, so it cannot express ' +
  '"a GM plus four shift managers" (memory/finding-timeoff-tiers-direct-reports-2026-12-06.md).',
  'Approval routing suggestions: for anyone with no individual routing override, the org structure ' +
  '(their store GM, or the reports-to chain above a GM) is offered as a suggested approver -- on the ' +
  'GM card ("Review in Routing →") and in a new "Suggested from org structure" list on the Routing ' +
  'tab. Pre-fill only fills the existing add-step form; nothing is saved until "Add step" is ' +
  'clicked, existing overrides are never suggested over, and the manual editor is unchanged.',
]}
