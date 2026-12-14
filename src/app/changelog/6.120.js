// @ts-nocheck
export default {version:'6.120', date:'2026-12-14', changes:[
  'Time Off: scoped Reports access for Area Supervisors, Ops Managers, and DOs (owner\'s verbatim '
  + 'ask: "supervisors will need scope access to reporting as it pertains to what they need to do '
  + 'their job with managing time off and request nothing more"). Previously the Reports tab was '
  + 'all-or-nothing admin-only -- a non-admin AS/OM/DO with no explicit `time_off_admins` grant saw '
  + 'none of it, even for their own people.',
  'New `scopedReportsLock(me)` (src/views/time-off.js) resolves a scoped viewer\'s own locked '
  + '{tier,scopeValue} off their real role + `accessible_locs` -- area_supervisor -> their own '
  + 'Patch, om -> their own OM district, do -> their own DO district -- reusing the SAME free-pick '
  + 'scope plumbing (`viewerOwnLocationScope`, the `{level,id}` scopeValue shape) AdminReportsTab\'s '
  + 'full-admin picker already has, rather than a second scope-resolution path. Withheld entirely '
  + '(no tab at all, not an empty report) when the viewer has no group assigned yet.',
  'AdminReportsTab gains a `scopeLock` prop: when set, the component starts ON that locked scope, '
  + 'the tier-capsule picker and "change →" affordance are gone completely (no widening past it, '
  + 'not just a different default), and the sub-nav shows exactly 3 sections -- Balances Report, '
  + 'Detail, Overlapping Absences -- the owner\'s own "nothing more." Every other section (Payroll '
  + 'Entry List, Audit Log, Admin Actions, Eligibility, PTO Summary, At-Risk of Forfeiture, Manager '
  + 'Response Time, Denied Requests, Snapshot, Sync Exceptions, Invite Status) stays admin-only, as '
  + 'do Users & Balances, Settings edits, and Announcements -- this is visibility-only, nothing '
  + 'about who can edit/approve/grant/adjust anything changed.',
  'visibleTimeOffTabs() gains an additive `scopedReports` flag that widens the admin-only `reports` '
  + 'tab id to this narrower population, same posture as the existing `iManageHierarchy`/'
  + '`iManageDirectReports` flags -- never widens what a real admin already has.',
  'Verified the data itself was already the real security boundary, not just this UI lock: '
  + '`time_off_balances`/`time_off_requests` SELECT RLS (schema-time-off.sql) already scopes to '
  + '`public.my_locs()` for a non-admin, and `time_off_audit_log` SELECT RLS already restricts a '
  + 'non-admin to `actor_id = auth.uid()` (their own actions only) -- so even before this change, '
  + 'an AS/OM/DO\'s own balances/requests never left their own group, and a Detail Report\'s '
  + '"decided by"/deny-reason columns (which join the audit log) can never surface another '
  + 'approver\'s decisions to a scoped viewer. This PR adds no new DB access of any kind -- RLS/'
  + 'schema untouched, zero migrations.',
  'Extended to OM and DO, not just AS: same mechanism, their own wider scope '
  + '(OM/DO district vs. AS\'s Patch). Pre-existing precedent already treats OM/DO as able to see '
  + 'request-level detail at their own scope -- the Approvals tab\'s `iOversee` flag (cascading '
  + 'decide-authority via `accessible_locs`/RLS, documented in AdminReportsTab\'s own '
  + '`_CASCADE_TIERS` comment) already lets a non-admin OM/DO see and decide on pending requests '
  + 'across their whole district today. The 3 scoped reports are a read-only rollup of the SAME '
  + 'balances/requests rows RLS already scopes to them -- no wage/pay data in any of the three '
  + '(timeOffUtilizationReport/timeOffDetailReport/overlappingAbsencesReport all operate on days/'
  + 'dates/status only), so there is no new category of exposure at the wider OM/DO scope either.',
  '15 new tests (dispatch-timeoff-scoped-reports-supervisor-2026-12-14.test.js): scopedReportsLock\'s '
  + 'role gate + real-seed patch/OM/DO resolution + the unassigned-group edge case; '
  + 'visibleTimeOffTabs\' scopedReports composition with isAdmin/iOversee; AdminReportsTab rendered '
  + 'with scopeLock -- exactly the 3 allowed tabs and none of the 11 excluded ones, no tier-picker/'
  + '"change →" affordance, the report DATA itself filtered to the locked scope (not just '
  + 'defaulted there), the "not assigned yet" message, and a real admin (scopeLock: null) completely '
  + 'unaffected. Full suite 1163 files / 11179 tests passing; build clean.',
  'Lazy `time-off` chunk: 283.24 KB / 66.96 KB gzip -> 284.41 KB / 67.26 KB gzip (+1.17 KB / '
  + '+0.30 KB gzip) -- this panel is not in the eager entry/modulepreload set, so the 850 KB eager '
  + 'budget is unaffected (810.60 KB / 850 KB, 39.40 KB headroom, unchanged by this PR).',
]}
