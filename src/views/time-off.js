// @ts-nocheck
// ── Time Off (Vacation + PTO) panel -- owner request 2026-12-05, schema live 2026-12-06,
// real build 2026-12-06 ────────────────────────────────────────────────────────────────────────
// Four surfaces in one panel, gated by who's looking:
//   - My Time Off   -- everyone: balances, submit a request (overlap-count-only warning, never
//                       names -- see below), my own request list, draft autosave/resume.
//   - Approvals     -- anyone who oversees at least one pending request not their own: full
//                       names, approve/deny.
//   - Admin         -- Time Off Admins only (role admin/owner, or an explicit time_off_admins
//                       grant): Users & Balances, Sync Exceptions, Policies.
//
// Privacy guardrail (owner decision, 2026-12-05): the requester NEVER sees who else is off on
// their dates -- only a count, via the time_off_overlap_count() RPC (SECURITY DEFINER, returns
// an int, never rows -- src/lib/supabase.js's getTimeOffOverlapCount). The approver reads
// time_off_requests directly and sees full names, by design, unchanged from the mockup.
//
// Deferred, documented rather than silently dropped (scope note for the next pass):
//   - Approval-routing mass-edit UI -- Policies tab shows the resolved chain read-only; editing
//     one row at a time is possible via src/lib/supabase.js's saveTimeOffApprovalRoutingRow but
//     has no dedicated UI yet.
//   - Escalation timers firing automatically -- needs a scheduled job (not a UI concern).
//   - A separate mobile layout -- this one is responsive instead of a second page.
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import {
  supabase, loadTimeOffPolicies, saveTimeOffPolicies, loadTimeOffAdmins, grantTimeOffAdmin, revokeTimeOffAdmin,
  loadTimeOffBalances, saveTimeOffBalance, loadTimeOffRequests, loadTimeOffTeamDays, loadTimeOffTeamNames, submitTimeOffRequest, decideTimeOffRequest,
  cancelTimeOffRequest, awardTimeOff, getTimeOffOverlapCount, loadMayApproveOwnTimeOff, loadTimeOffApprovalRouting, loadTimeOffBlackoutDates, loadDecidableTimeOffKeys, loadOverseenTimeOffKeys,
  loadTimeOffRequestDraft, saveTimeOffRequestDraft, clearTimeOffRequestDraft, loadTimeOffAccountStatus,
  setTimeOffAccountStatus, loadTimeOffExceptionDismissals, dismissTimeOffException, undoTimeOffExceptionDismissal, setTimeOffDismissalsHiddenFromRecent,
  loadTimeOffEligibleProfiles, loadLifelenzEmployeeRoster, loadLifelenzEmployeeContact, loadStaffAssignments,
  loadLifelenzRosterStatusChanges,
  saveTimeOffApprovalSteps, writeTimeOffAuditLog, saveTimeOffApprovalRoutingRow, updateTimeOffApprovalRoutingStep, setTimeOffLeadersCanDecide, deleteTimeOffApprovalRoutingRow,
  loadTimeOffTempCoverage, saveTimeOffTempCoverageRow, deleteTimeOffTempCoverageRow,
  saveTimeOffBlackoutDate, deleteTimeOffBlackoutDate, savePanelAccessOverridesBatch, notifyTimeOffEvent,
  loadLifelenzHireDates, loadProfileRosterDates, applyAutoGrant, loadBalanceChangeRequests, proposeBalanceChange, decideBalanceChangeRequest,
  loadTimeOffAuditLog, loadTimeOffDecisionLog, undoTimeOffDenial, loadOrgEmailDirectory, saveOrgEmailDirectoryEntry,
  loadTimeOffIdentityLinks, linkTimeOffIdentity, undoTimeOffIdentityLink, loadTimeOffLastLogins,
  loadTimeOffBenefitTiers, saveTimeOffBenefitTier, deleteTimeOffBenefitTier,
  saveFeatureRequest, stagePendingInvite, loadPendingInvites, deletePendingInvites, loadQsrPayPeriods, setTimeOffPersonActive,
  loadQsrGeidLinks, loadQsrPayPeriodHistoryForGeids,
  hasTimeOffPin, setTimeOffPin, verifyTimeOffPin, adminForceRelogin, adminRequireNewPassword,
  loadTimeOffAnnouncements, createTimeOffAnnouncement, setTimeOffAnnouncementActive, loadTimeOffAnnouncementReadStats,
  mergeProfiles, updatePendingInviteStaging, changePendingInviteEmail,
} from '../lib/supabase.js';
import { sendInviteLink } from '../lib/invite-send.js';
import { sendStagedInvite, sendStagedInvites } from '../lib/staged-invite-send.js';
import { InviteMessageField, CopyEmailsModal, useInviteMessage } from './time-off-invite-tools.js';
import { saveInviteMessage } from '../lib/time-off-comms-data.js';
import { findDuplicateProfiles, describeDuplicateReason, validateMergePair } from '../engine/profile-dedup.js';
import { pushBlob, hydrateBlob } from '../lib/blob-sync.js';
import { ChangeEmailBtn, ChangePasswordBtn } from '../components/AuthGate.js';
import {
  buildEligibleRoster, detectSyncExceptions, suggestSyncMatch, exceptionDismissLoc, resolveApprovalChain, availableDays, balanceForRequest, blackoutConflicts, blackoutExempt,
  daysRequested, vacationDaysForRange, isValidPartialDays, roleLevel, teamCalendarMonth, timeOffUtilizationReport, timeOffReportCsvRows,
  timeOffBalanceDetailRows, timeOffDetailReport, timeOffDetailReportCsvRows,
  timeOffComprehensiveReport, timeOffComprehensiveReportRows,
  originalInviteFor, inviteAcceptanceReport, inviteStatusByGroup, payrollManualEntryList, currentOpenPayPeriod, recentPayPeriodsFromAnchor,
  inviteAcceptanceReportCsvRows, payrollManualEntryListCsvRows,
  timeOffAtRiskReportCsvRows, timeOffAdminActionReport, timeOffAdminActionReportCsvRows,
  managerResponseTimeReport, managerResponseTimeReportCsvRows,
  overlappingAbsencesReport, overlappingAbsencesReportCsvRows,
  timeOffAuditEntrySummary, auditActionLabel, distinctAuditActions, auditEntrySubjectPersonId, timeOffAuditDetails, tidyAuditLog, inReportScope,
  isManagerCandidate, rosterTierOf, groupRosterByTier, buildDirectReports, suggestApprovalRouting, activeRoutingRows, isWaitingRoutingRow, inviteEmailProblem, roleForStagedJobCode, rowInLocationScope, reportingChainForStore,
  fmtDaysAmount, fmtDaysCount, displayUnitLabel, toDisplayAmount, fromDisplayAmount, viewAsSimState, inSimScope,
  recordDefaultDays, canBackdateTimeOff,
  buildPatchByLoc, rankLabelForStep, DEFAULT_ESCALATE_HOURS, approverAccessGap, previewApprovalChain, approverNamesFromRouting, timeOffNoticeDetail, upcomingTimeOffFor, isTempCoverageActive, computeCoverageGaps,
  holidayMonthInfo, holidayMonthAlreadyUsed, holidayAdjacencyConflict, callerOverseesForTarget, rosterUnderHierarchy, usesTeamView, teamViewRequests, mergeTeamDays, mergeTeamNames,
  buildStagedInviteRows, usersPanelRows, isAboveStoreRow, stagedInviteWave, TIME_OFF_FIRST_YEAR, timeOffCurrentYear, takenScheduledSplit, isApproverViewer, showsApprovals, balanceCarryoverNote, mayOfferDecision, foldName, nameMatches,} from '../engine/time-off.js';
import {
  autoGrantForRosterRow, grantTableSummary, benefitTierSummaryRows, jobCodeTableFromTiers, roleTableFromTiers, scheduleTextOf,
  GRANT_TABLE_BY_JOB_CODE, resolveJobTitleDisplay, isExemptOwner, isViewOnlyOwner,
} from '../engine/time-off-grants.js';
import { upcomingTimeOff } from '../engine/time-off-approvals.js';
import { syncExceptionsReportRows, benefitEligibilityChangeRows, indexEligibilityEvents, benefitEligibilityEvents, eligibilityEventsForRow, eligibilityNotesForRow, describeEligibilityEvent } from '../engine/time-off.js';
import { avgHoursPerDayByGeid, classifyAndAverage } from '../engine/payroll-hours.js';
import { buildDemoTimeOffData } from '../engine/time-off-demo.js';
import { receivesCoverageDigest, COVERAGE_EMAIL_PREF } from '../engine/time-off-digest.js';
import { resolveAnnouncementAudience, canReceiveAnnouncement, stagedInviteMatcher } from '../engine/time-off-announcements.js';
import { FormattedText } from '../components/FormattedText.js';
import { FORMAT_COLORS, FORMAT_HIGHLIGHT, parseBlocks, imageMarkup } from '../engine/simple-format.js';
import { resolveJobTitleByCode, JOB_TIER } from '../engine/lifelenz-shift-jobs.js';
import { whoOversees } from '../engine/assignment-graph.js';
import { sName, sNameC, unpadLoc, STORE_NAMES, OFFICE_LOC, INV_ORG_COORDS, operatorGroups, doGroups, omGroups, POSITION_TAG_SUGGESTIONS, activeStoreLocs, lazyRoster } from '../constants.js';
import { realLocs, isNoStoresScope, singleRealLoc, NO_STORES_LOC } from '../engine/accessible-locs.js';
import { updateProfileAsAdmin, applyInviteToExistingProfile, tenantNote, TENANT_ADOPT_FAIL_NOTE } from '../lib/profile-tenant.js';
import { DEFAULT_ROLES, buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';
import { Avatar, StatusPill, Eyebrow, PageTitle, SegmentedPills, StepCircle, DateChip, IconButton, UnderlineTabs, CapsuleToggle } from '../components/PersonBadge.js';
import { ModalShell } from '../components/ModalShell.js';
import { TimeOffOverlay } from '../components/TimeOffOverlay.js';
import { confirmAction } from '../components/ConfirmDialog.js';
import { Ph, phLabel, registerPhIcons } from '../components/Ph.js';
import { PH_TIMEOFF } from './time-off-icons.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, useCustomLocationGroups } from '../components/PanelControls.js';
// Person Browse + forgiving name search (2026-12-21), kept on their own lines so they don't collide with other edits to the imports above.
import { simpleSelectStyle } from '../components/PanelControls.js';
import { searchPeopleByName, browsePeople, browseTierOptions, isOmRow, rolePillIds, rolePillLabel, rowMatchesRolePill, presentRolePillIds, presentTierPillIds, ROLE_TIER_PILLS } from '../engine/time-off.js';
import { exportReportCSV, exportReportPDF, printReportHTML } from '../utils/report-export.js';
import { printHtml } from '../utils/print-html.js';
import { withAlpha } from '../utils/fmt.js';
import { thisWeek, dKey } from '../utils/date.js';
import { BulkImportTool } from './bulk-import.js';
import { InfoIcon } from '../engine/forecast.js';

// Shared location hierarchy for this panel's two NEW location controls (Users & Balances' "All
// Stores" filter, Reports' scope selector) -- same buildLocationHierarchy() every other
// LocationSelector consumer in this app uses (composite-indices.js, above-store-onepager.js),
// built once over every store the app knows about, not re-derived per render.
const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const _fullLocTree = buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);
// States Time Off runs in (owner, 2026-12-19: Oklahoma only for now, Florida back on later with one
// switch). time_off_policies.enabled_states drives it; TimeOffPanel sets it once policies load.
// Every location picker, store list and scope tree in this view reads timeOffLocs()/locTree(), so
// Florida stores simply are not offered while it is off. Patch membership (_patchByLoc) still uses
// the full tree: it describes the org, not what is offered.
let _enabledStates = ['OK'];
let _treeCache = null;
export function setTimeOffEnabledStates(states) {
  const next = Array.isArray(states) && states.length ? states.map(String) : ['OK'];
  if (next.join(',') !== _enabledStates.join(',')) { _enabledStates = next; _treeCache = null; }
}
export function timeOffEnabledStates() { return _enabledStates.slice(); }
export function timeOffLocs() { return ALL_LOCS.filter(l => _enabledStates.includes(INV_ORG_COORDS[unpadLoc(l)]?.state)); }
// "All" while a state is switched off means every store in the enabled states, not "no filter":
// otherwise roster-only people at a switched-off state's stores would still show. Null (no filter)
// only when every state is on.
function allScopeLocs() {
  const allStates = new Set(ALL_LOCS.map(l => INV_ORG_COORDS[unpadLoc(l)]?.state).filter(Boolean));
  return [...allStates].every(st => _enabledStates.includes(st)) ? null : timeOffLocs();
}
function locTree() {
  if (!_treeCache) _treeCache = buildLocationHierarchy(timeOffLocs().map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);
  return _treeCache;
}
// Oklahoma stores: where Office people and anyone with no store count when the Users list is narrowed (rowScopeLocs).
const _OK_LOCS = ALL_LOCS.filter(l => INV_ORG_COORDS[unpadLoc(l)]?.state === 'OK');
// Teams' patch scope (2026-12-07) resolves through this SAME tree -- never a second patch
// definition -- so it can't silently disagree with the Patch tier every other LocationSelector
// consumer already shows. See engine/time-off.js's buildPatchByLoc/resolveApprovalChain.
const _patchByLoc = buildPatchByLoc(_fullLocTree.patches);

// Supabase's magic-link redirect target -- byte-identical to src/views/admin.js's own sendInvite()
// computation (not extracted into a shared helper for a 2-line, 2-call-site expression). Kept here
// rather than guessed at, since getting this wrong sends a real invite email with a dead link.
function _inviteRedirectTo() {
  return window.location.origin + (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
}

function roleColor(roleId) {
  return DEFAULT_ROLES.find(r => r.id === roleId)?.color || '#64748b';
}
function roleLabelOf(roleId) {
  return DEFAULT_ROLES.find(r => r.id === roleId)?.label || roleId || '—';
}

const { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } = React;
const h = React.createElement;
// Phosphor (owner decision 2026-12-17) -- the Time Off icon set rides this panel's lazy chunk; core icons
// (calendar, bell) are already eager via src/components/Ph.js. One weight (Regular), sizes sm/md/lg.
registerPhIcons(PH_TIMEOFF);
// Time Off modals/approve-deny buttons get a Phosphor close/check/x instead of the shared text glyphs.
// TimeOffOverlay: drawn at the top of the page, so iPhone Safari cannot trap the popup in the scrolling area.
const ToModal = (props) => h(TimeOffOverlay, null, h(ModalShell, { closeIcon: h(Ph, { name: 'x', size: 'md' }), ...props }));
const ToIconButton = (props) => h(IconButton, { ...props, glyph: h(Ph, { name: props.kind, size: 'md' }) });
// Communications tab (2026-12-22) is its own lazy chunk: only Time Off admins ever open it.
const LazyCommunicationsTab = React.lazy(() => import('./time-off-comms.js'));
const LazyGmMessages = React.lazy(() => import('./time-off-gm-messages.js'));
const LazyGmMessagesSwitch = React.lazy(() => import('./time-off-gm-messages.js').then(m => ({ default: m.GmMessagesSwitch })));
const LazyApprovalFlow = React.lazy(() => import('./time-off-approval-flow.js'));
const LazyApprovals = React.lazy(() => import('./time-off-approvals.js'));
const LazyUpcomingList = React.lazy(() => import('./time-off-approvals.js').then(m => ({ default: m.UpcomingList })));
const storeOrAbove = loc => !String(loc || '').trim() || unpadLoc(loc) === OFFICE_LOC ? 'Above store' : sName(unpadLoc(loc));
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const lbl = (p, ...c) => h('label', p, ...c);

// Time Off's first balance year is 2027 (owner, 2026-12-19: "2026 is not being used"), so the
// "current year" every balance screen shows is never earlier than that. From 2027 on it is
// simply the calendar year.
// (TIME_OFF_FIRST_YEAR / timeOffCurrentYear live in engine/time-off.js so tests and reports share them.)
const YEAR = () => timeOffCurrentYear();
export { TIME_OFF_FIRST_YEAR, timeOffCurrentYear };
// Owner-reported 2026-12-06 (screenshot: requested Dec 15, Team Calendar's day-click modal read
// "Monday, December 14, 2026"): both this function and the modal title below built a UTC-midnight
// Date from a date-only string (`iso + 'T00:00:00Z'`) but then called .toLocaleDateString() with
// NO `timeZone` option -- which renders in the BROWSER's local zone, not UTC. For any viewer west
// of UTC (every US timezone this app's stores are in), UTC midnight on the 15th is still the
// evening of the 14th locally, so every date silently rendered one day early. The underlying date
// value and the calendar grid's own day-of-month positioning were never wrong -- only this
// display step was. Fixed by pinning the format itself to UTC, the one true fix (not guessing a
// manual offset), since the Date object was already correctly built in UTC.
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(+d) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
// bl-20 (2026-12-07) -- last_sign_in_at is a full timestamp (unlike every other date this file
// formats), so it reuses fmtDate() off its own date slice -- same `.slice(0, 10)`-before-fmtDate
// pattern this file already uses for other full timestamps (e.g. `r.createdAt` above). 'Never' for
// null/missing is the fallback; the exact timestamp is still available via the caller's `title=`.
// Date and time in the viewer's own time zone (owner, 2026-12-19: "add time to last login").
// hourCycle is pinned so the output doesn't vary by runtime (see CLAUDE.md's Intl note).
export function fmtLastLogin(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
  return `${fmtDate(ymd)}, ${time}`;
}
const BUCKET_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid', holiday: 'Holiday' };
// Shown when the request form finds no balance row for the start date's year (see balanceForRequest).
const noBalanceMsg = (bucket, year) => `No ${BUCKET_LABEL[bucket] || bucket} balance is on file for ${year} yet, so this request can't be approved. Ask your supervisor or a Time Off admin to set up your ${year} balance, then send it again.`;
// The 3 buckets a per-bucket display-units override applies to (owner ask, 2026-12-09) -- i.e.
// BUCKET_LABEL minus `unpaid`, which is never balance-backed (schema-time-off.sql's own
// documented design) and so has no "balance/request length" to format in the first place. Order
// here is the order AdminGrantCarryoverTab's three Settings blocks render in.
const UNIT_BUCKETS = [{ id: 'vacation', label: 'Vacation' }, { id: 'pto', label: 'PTO' }, { id: 'holiday', label: 'Holiday' }];
// Hoisted to module scope (2026-12-06, Team Calendar pass) -- was a local const inside RequestTab
// only; ApprovalsTab/TeamCalendarTab/PersonDrilldownModal all render the same status pill and must
// agree on its color, same "don't let two call sites drift" reasoning as everywhere else in this file.
const STATUS_TONE = { pending: 'warn', approved: 'good', denied: 'crit', cancelled: 'muted' };
// Request-type dot color for the Team Calendar's day cells -- theme tokens only (CLAUDE.md: never
// hardcode a mockup's literal hex). Vacation gets the accent gold (the mockup's primary color for
// its vacation legend swatch); PTO gets --good (a second, clearly distinct hue); unpaid --text3
// (deliberately muted -- it's the exception bucket, not a normal benefit day).
const BUCKET_DOT_COLOR = { vacation: 'var(--accent,#f5bc00)', pto: 'var(--good)', holiday: 'var(--holiday,#7C3AED)', unpaid: 'var(--text3)' };
const bucketColorOf = b => BUCKET_DOT_COLOR[b] || 'var(--text3)';
// One calendar entry (owner, 2027-01-01: "event match color and denote somehow when it's approved while still showing indicated
// color"). The color is always the type; approved is filled with a check, waiting is a dashed outline.
const calPillStyle = (color, pending) => ({
  display: 'flex', alignItems: 'center', gap: 3, minWidth: 0, fontSize: 10, fontWeight: 700, borderRadius: 4,
  color: pending ? color : '#fff', background: pending ? 'var(--surf)' : color, border: `1.5px ${pending ? 'dashed' : 'solid'} ${color}`, padding: '1px 4px',
});
function CalPill({ request: r, label }) {
  const pending = r.status === 'pending';
  return span({ 'data-cal-pill': r.status, title: `${label} · ${r.bucket ? (BUCKET_LABEL[r.bucket] || r.bucket) + ' · ' : ''}${pending ? 'Waiting for approval' : 'Approved'}`, style: calPillStyle(bucketColorOf(r.bucket), pending) },
    !pending && h(Ph, { name: 'check', size: 9, label: 'Approved' }),
    span({ style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label));
}
const DOW_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
// 3-letter day-of-week headers for the Team Calendar's mockup-exact rebuild (2026-12-06) -- kept
// separate from DOW_LETTERS above (still used as-is; not worth touching its existing callers for
// a rebuild scoped to this one tab).
const DOW_LABELS_3 = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const PROVENANCE_TITLE = {
  both: 'Confirmed by LifeLenz (active roster) and the app’s own org assignments.',
  lifelenz: 'Sourced from the LifeLenz roster only -- no org-assignment row on file yet.',
  staff_assignment: 'Sourced from the app’s own org assignments only -- not on the LifeLenz roster (or LifeLenz roster unavailable to your role).',
};

// The mockup's top-nav brand lockup -- a small rounded-square tile with a calendar glyph,
// followed by the bold all-caps "TIME OFF" wordmark (owner-confirmed explicitly: "let's go with
// this icon too, i like it" / "even the all caps"). Exported in case the shell dispatch wants to
// reuse it (e.g. a breadcrumb back to this panel); every real call site in this file is inside
// the forced-light [data-timeoff-root] subtree (see meridian.css), so `var(--text)`/`var(--surf)`
// resolve to that panel's own fixed palette, not whatever theme/mode the rest of the app has --
// never the mockup's literal #0a0a0a/#fff.
export function TimeOffBrandMark() {
  return div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 } },
    div({ style: { width: 32, height: 32, borderRadius: 10, background: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } },
      span({ style: { color: 'var(--surf)', display: 'inline-flex' } }, h(Ph, { name: 'calendar-check', size: 'lg' }))),
    span({ style: { fontSize: 16, fontWeight: 900, letterSpacing: '-0.02em', textTransform: 'uppercase', color: 'var(--text)' } }, 'Time Off'));
}

function InfoDot({ title }) {
  return span({
    title, style: {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 14, height: 14,
      borderRadius: '50%', background: 'var(--surf3)', color: 'var(--text2)', fontSize: 9, fontWeight: 700,
      marginLeft: 6, cursor: 'help', verticalAlign: 'middle',
    },
  }, 'i');
}

// Auto vs. manual provenance badge (owner ask, 2026-12-06: "show, in the Users & Balances UI,
// which balances are auto-computed vs. manually set -- a small badge/label is enough"). Reads
// grant_source straight off the balance row (loadTimeOffBalances/time-off.js's `grantSource`,
// default 'manual' for any row that predates this column -- see
// schema-time-off-auto-grants-2026-12-06.sql's header for why that's the safe default). Renders
// nothing for a balance that doesn't exist yet (no grantSource to show).
function GrantSourceBadge({ grantSource }) {
  if (!grantSource) return null;
  const isAuto = grantSource === 'auto';
  return span({
    'data-grant-source-badge': grantSource,
    title: isAuto ? 'Computed by the auto grant-calculation engine -- safe to recompute, not yet touched by a human' : 'Set by an admin (or an approved balance-change request) -- never auto-recalculated',
    style: {
      fontSize: 9.5, fontWeight: 800, letterSpacing: '.03em', textTransform: 'uppercase',
      color: isAuto ? 'var(--text2)' : 'var(--good)', marginTop: 2, display: 'block',
    },
  }, isAuto ? 'Auto' : 'Manual');
}

function card(children, style) {
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)', ...style } }, ...[].concat(children));
}
// Same shape as card() above, but takes a React `key` directly -- card() can't (it returns a
// plain element with no way to pass one through), so every map() that needs a card-styled,
// individually-keyed tile (RequestTab's balance cards, below) uses this instead of hand-rolling
// the border/radius/background a second time.
function cardKeyed(key, children, style) {
  return div({ key, style: { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)', ...style } }, ...[].concat(children));
}
// Bucket display order for anything that lists a person's balances together (RequestTab's home
// cards, the request form's bucket toggle) -- vacation and PTO first (the two buckets every real
// policy grants), any other real bucket id after, alphabetically. Never hardcodes "just these
// two" as the full set -- a third granted bucket (new_hire future type, etc.) still renders, via
// the roster's own real balances/time_off_balances rows, not a fixed two-item list.
const _BUCKET_SORT = { vacation: 0, pto: 1 };
function sortBuckets(list) {
  return list.slice().sort((a, b) => (_BUCKET_SORT[a.bucket] ?? 9) - (_BUCKET_SORT[b.bucket] ?? 9) || a.bucket.localeCompare(b.bucket));
}
function dayPartOf(d) {
  const hrs = d.getHours();
  return hrs < 12 ? 'morning' : hrs < 18 ? 'afternoon' : 'evening';
}

// REAL BUG, found and fixed in this pass (2026-12-06 visual-polish): every call site in this file
// invokes this as a plain helper -- `Banner({ tone: 'warn' }, 'text')`, the SAME (props, ...children)
// convention `card()`/`div()`/`span()` above use -- never as a real React component via
// `h(Banner, {...}, 'text')`. The function used to be written as a genuine component
// (`function Banner({ tone, children })`, destructuring children OFF THE PROPS OBJECT), so every
// one of those plain-helper-style calls silently passed its message as a second, discarded JS
// argument -- `children` was always undefined, and EVERY banner in this panel rendered as an
// empty colored box with no text. Measured directly in the running app (not just inferred): the
// banner divs rendered with zero text content in the actual DOM. This affected banners already
// shipped before this pass (RequestTab's overlap/blackout banners, AdminSyncTab's two
// instructional banners, AdminRoutingTab's resolution-order banner) as well as the new
// blackout-conflict banner this pass adds to ApprovalsTab -- fixing the signature here fixes
// all of them at once, with no call-site changes needed. Regression coverage:
// src/__tests__/time-off-banner-render.test.js.
export function Banner(props = {}, children) {
  const { tone = 'info' } = props;
  // Supports BOTH calling conventions: every real call site in this file uses the (props,
  // ...children) helper style (`Banner({ tone: 'warn' }, 'text')`, same as `card()`/`div()`
  // above) -- that's `children` as this function's own second parameter. A genuine
  // `h(Banner, { tone, children: 'text' })` / JSX call instead puts it on `props.children`
  // (React only ever calls a component with ONE argument). Reading whichever is actually
  // present is what makes both work; reading `children` only off the destructured props (the
  // pre-fix signature) silently dropped every (props, ...children)-style call's message.
  const content = children !== undefined ? children : props.children;
  const colors = { info: ['var(--surf2)', 'var(--text2)'], warn: ['var(--surf2)', 'var(--warn)'], crit: ['var(--surf2)', 'var(--crit)'] };
  const [bg, fg] = colors[tone] || colors.info;
  return div({ style: { background: bg, color: fg, borderRadius: 10, padding: '10px 14px', fontSize: 12, lineHeight: 1.5 } }, content);
}

// Shared "Deny" reason prompt (owner ask, 2026-12-06: "add a text block to input a reason when
// denying a request please. needs to be logged and communicated to employee"). ONE modal reused
// by all three places a request can be denied (ApprovalsTab's list, TeamCalendarTab's day
// drill-down, PersonDrilldownModal's history list) rather than three ad-hoc popups -- same
// "don't invent a parallel UI language" posture this file already applies elsewhere. The
// logging + employee notification were ALREADY built (decideTimeOffRequest's own `comment`
// param already writes it into time_off_audit_log's after_data and into the requester's
// notifyTimeOffEvent detail) -- no UI call site ever passed one. This is the missing text box,
// not new plumbing. Reason is REQUIRED (owner, 2026-12-20: "make the deny note a requirement for
// records purposes"); decideTimeOffRequest also refuses a deny with no reason.
function DenyReasonModal({ request, who, busy, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  return h(ToModal, {
    title: 'Deny this request?',
    subtitle: `${who?.name || who?.email || request.personId} · ${BUCKET_LABEL[request.bucket] || request.bucket} · ${fmtDate(request.startDate)}${request.startDate !== request.endDate ? ` – ${fmtDate(request.endDate)}` : ''}`,
    onClose: onCancel,
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontSize: 12, fontWeight: 700 } }, 'Reason (required)'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Shown to the employee and recorded in the audit log.'),
      h('textarea', {
        value: reason, onChange: e => setReason(e.target.value), rows: 3, autoFocus: true,
        placeholder: 'e.g. Blackout window, already short-staffed those dates…',
        style: { width: '100%', resize: 'vertical', padding: 10, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' },
      }),
      div({ style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 } },
        btn({ onClick: onCancel, type: 'button', disabled: busy,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5 } }, 'Cancel'),
        btn({ onClick: () => onConfirm(reason.trim()), type: 'button', disabled: busy || !reason.trim(), 'data-deny-confirm': true,
          style: { padding: '9px 14px', borderRadius: 8, border: 'none', background: 'var(--crit)', color: '#fff', cursor: (busy || !reason.trim()) ? 'not-allowed' : 'pointer', opacity: (busy || !reason.trim()) ? .55 : 1, fontWeight: 700, fontSize: 12.5 } }, busy ? 'Denying…' : 'Deny request')),
  ));
}

// Opened by the Approve button in an approver's email, and by either button when there is nothing left to decide (owner,
// 2026-12-29). Deny opens DenyReasonModal instead. `needsReview` = a blackout or a short balance: those keep their own
// buttons and wording on the request card, so this popup sends the approver there rather than deciding.
function EmailDecisionModal({ request, who, policies, notice, needsReview, busy, onClose, onApprove }) {
  const b = (label, onClick, primary) => btn({ onClick, type: 'button', disabled: busy, ...(primary ? { 'data-email-approve': true } : {}),
    style: { padding: '11px 18px', borderRadius: 8, border: primary ? 'none' : '.5px solid var(--bdr)', background: primary ? 'var(--good)' : 'transparent', color: primary ? '#fff' : 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 13.5, opacity: busy ? .55 : 1 } }, label);
  const name = who?.name || who?.email || 'This person';
  return h(ToModal, { title: notice ? 'Time off request' : 'Approve this request?', onClose },
    div({ 'data-email-decision': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      notice ? div({ style: { fontSize: 14 } }, notice) : [
        div({ key: 'n', style: { fontSize: 15, fontWeight: 800 } }, name),
        div({ key: 'd', style: { fontSize: 13.5, color: 'var(--text2)' } },
          `${BUCKET_LABEL[request.bucket] || request.bucket} · ${fmtDate(request.startDate)}${request.startDate !== request.endDate ? ` – ${fmtDate(request.endDate)}` : ''} · ${fmtDaysCount(request.daysRequested, policies, request.bucket)}`),
        request.note && div({ key: 'o', style: { fontSize: 12.5, color: 'var(--text3)' } }, request.note),
        needsReview && div({ key: 'r' }, Banner({ tone: 'warn' }, needsReview)),
      ],
      div({ style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
        notice ? b('Close', onClose) : needsReview ? b('Review the request', onClose) : [
          h(React.Fragment, { key: 'c' }, b('Cancel', onClose)), h(React.Fragment, { key: 'a' }, b(busy ? 'Approving…' : 'Approve', onApprove, true))])));
}

// Owner ask, live, 2026-12-08: the vacation-lockdown contact-your-supervisor message is now
// admin-editable (AdminGrantCarryoverTab's `policies.vacationLockedMessage`) -- this is the
// fallback shown whenever that field is blank/never set, so clearing the field in settings never
// leaves employees with no message at all.
const VACATION_LOCKED_DEFAULT_MESSAGE = 'Vacation days are committed ahead of the year and can no longer be requested in the app. Contact your supervisor for any changes -- they\'ll be added to your record by an admin.';

// ============================================================================
// My Time Off
// ============================================================================
// Request Time Off date inputs. appearance:none lets iOS Safari honour width:100% (with its native look on, it sizes the
// input to its own content and overflowed the card on a phone); minHeight keeps an empty iOS date input from collapsing.
const _REQ_DATE_STYLE = {
  display: 'block', width: '100%', maxWidth: '100%', minWidth: 0, minHeight: 36, boxSizing: 'border-box',
  WebkitAppearance: 'none', appearance: 'none', textAlign: 'left',
  padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', font: 'inherit', fontSize: 16, // 16px: iOS zooms the page on focus below that
};

export function RequestTab({ me, balances, nextYearBalances = [], policies, requests, blackouts, routing, tempCoverage = [], profilesById, staffAssignments, roster, onSubmitted, onOpenPerson }) {
  const [bucket, setBucket] = useState('vacation');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [overlapCount, setOverlapCount] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [draftLoaded, setDraftLoaded] = useState(false);
  // The mockup's Home screen shows this form behind a "+ Request Time Off" button, not inline --
  // all the logic below (draft resume, overlap count, approval-chain preview, submit) is
  // unchanged from before this pass, just moved into a ModalShell triggered by that button
  // instead of always being on screen.
  const [requestOpen, setRequestOpen] = useState(false);
  const saveTimer = useRef(null);

  const loc = singleRealLoc(me?.accessible_locs) ? unpadLoc(singleRealLoc(me.accessible_locs)) : null;
  const myYear = YEAR();
  // Every real bucket this person actually has a balance row for -- never a hardcoded
  // vacation+PTO pair. `unpaid` is excluded: per this app's own documented design (schema-time-
  // off.sql, memory/project-time-off-system.md), it's never balance-backed (admin-award-only), so
  // there's no "days left out of granted" to show for it here.
  const myBalances = useMemo(() => sortBuckets(balances.filter(b => b.personId === me?.id && b.year === myYear && b.bucket !== 'unpaid')), [balances, me?.id, myYear]);
  const vacBal = myBalances.find(b => b.bucket === 'vacation');
  const ptoBal = myBalances.find(b => b.bucket === 'pto');
  const holBal = myBalances.find(b => b.bucket === 'holiday');
  const myRequests = useMemo(() => requests.filter(r => r.personId === me?.id)
    .slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.startDate.localeCompare(a.startDate)), [requests, me?.id]);
  const nDays = daysRequested(startDate, endDate);
  const conflicts = blackoutExempt({ role: me?.role, loc }) ? [] : blackoutConflicts({ startDate, endDate, loc, blackoutRows: blackouts });
  const blackoutHard = conflicts.some(c => !(c.overridePersonIds || []).length); // nobody could approve it, so don't take it

  // Holiday bucket (owner ask, 2026-12-08) -- 1 day at a time, only in its own named month, one
  // per named holiday per year, never adjacent to a vacation/PTO request. All three checks mirror
  // what the DB itself now enforces (schema-time-off-holiday-2026-12-08.sql's CHECK constraints/
  // partial unique index/trigger) -- this is a pre-submit warning so the requester sees WHY before
  // hitting the DB's own rejection, not a substitute for it.
  const holidayMonth = bucket === 'holiday' && startDate ? holidayMonthInfo(startDate) : null;
  const holidayAlreadyUsed = bucket === 'holiday' && startDate
    ? holidayMonthAlreadyUsed({ personId: me?.id, startDate, otherRequests: requests }) : null;
  const holidayAdjacent = bucket === 'holiday' && startDate
    ? holidayAdjacencyConflict({ personId: me?.id, startDate, otherRequests: requests }) : null;
  const holidayBlocked = bucket === 'holiday' && startDate && (!holidayMonth.valid || !!holidayAlreadyUsed || !!holidayAdjacent);

  // The DB checks the balance of the YEAR OF THE START DATE (enforce_time_off_balance), so read the
  // same row here; before a date is picked, fall back to this year's row as the form always did.
  const reqBal = balanceForRequest({ balances: [...balances, ...nextYearBalances], personId: me?.id, bucket, startDate, fallbackYear: myYear });
  const currentBal = startDate ? reqBal.row : (myBalances.find(b => b.bucket === bucket) || (bucket === 'vacation' ? vacBal : ptoBal));
  const currentAvail = currentBal ? availableDays(currentBal) : null;
  const afterApproval = currentAvail != null ? currentAvail - nDays : null;
  // Readiness audit B4 (2026-12-19): with no balance row for that year the request used to be accepted
  // as pending and only fail at approval with a raw "No vacation balance on file". Say so up front and
  // don't send it -- nobody can approve it until an admin grants that year's balance.
  const noBalanceOnFile = reqBal.missing;

  // Vacation self-service lockdown (owner ask, 2026-12-07, `time_off_policies.
  // vacation_self_service_locked`) -- "require [employees] to commit to their vacations prior
  // to the year beginning... lock down the ability to a user to actually use this app to
  // request a vacation day, rather notify them of their balance of vacation days only... give
  // the user a notification to contact their supervisor for changes." Scoped to the `vacation`
  // bucket ONLY -- `pto` stays fully self-service regardless of this setting's value, per the
  // owner's own explicit carve-out.
  const vacationLocked = bucket === 'vacation' && !!policies?.vacationSelfServiceLocked;

  // "Off this week" (Home card) -- teammates at THIS person's own store, approved, overlapping
  // the current calendar week. One row per person (first match wins if they have more than one
  // overlapping approved request, which shouldn't happen but is defensive). Needs exactly one
  // store on file for the viewer -- a district/patch-tier person (loc null) gets an honest empty
  // state instead of a silently-wrong "everyone" list.
  const week = thisWeek();
  const weekStartKey = dKey(week.s), weekEndKey = dKey(week.e);
  const offThisWeek = useMemo(() => {
    if (!loc) return [];
    const seen = new Set();
    const rows = [];
    for (const r of requests) {
      if (r.personId === me?.id || r.status !== 'approved') continue;
      if (!r.loc || unpadLoc(r.loc) !== loc) continue;
      if (r.startDate > weekEndKey || r.endDate < weekStartKey) continue;
      if (seen.has(r.personId)) continue;
      seen.add(r.personId);
      const who = profilesById[r.personId];
      rows.push({ id: r.id, personId: r.personId, name: who?.name || who?.email || NO_NAME, role: who?.role, bucket: r.bucket, startDate: r.startDate, endDate: r.endDate });
    }
    return rows;
  }, [requests, me?.id, loc, weekStartKey, weekEndKey, profilesById]);

  // Mini calendar strip for "Off this week" (owner ask, 2026-12-07, bl-21: "could show a simple
  // visual calendar ... highlighting the specific days teammates are already granted off -- so
  // someone deciding when to request their own time off can see at a glance which days would
  // stack coverage risk, before they even open the request form"). Deliberately a lightweight
  // day-strip for the current week, not a full month grid -- that's TeamCalendarTab's own job
  // (its own tab); this reuses offThisWeek's already-computed, already-store-scoped rows rather
  // than a new query or getTimeOffOverlapCount() call (that helper answers "would MY new request
  // overlap anyone," a different question from "which days already have someone off").
  const weekDays = useMemo(() => {
    const out = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(week.s.getTime() + i * 86400000);
      out.push({ dk: dKey(d), dow: d.toLocaleDateString('en-US', { weekday: 'short' }), num: d.getDate() });
    }
    return out;
  }, [week.s]);
  const offCountByDay = useMemo(() => {
    const m = {};
    for (const day of weekDays) m[day.dk] = offThisWeek.filter(r => r.startDate <= day.dk && r.endDate >= day.dk).length;
    return m;
  }, [weekDays, offThisWeek]);

  // A balance card's footer line (mockup: "2.5 days pending approval") -- real
  // pending days for that bucket when there are any, else the real carryover-policy outcome
  // (same three formulas AdminReportsTab's at-risk banner already derives from the same
  // policies row) rather than a guessed/generic reset date.
  function balanceFooterNote(bucketId, pendingDays) {
    if (pendingDays > 0) return `${fmtDaysCount(pendingDays, policies, bucketId)} pending approval`;
    return balanceCarryoverNote(policies, myYear);
  }

  // Approval-chain PREVIEW -- same resolution submit() snapshots, just read-only ahead of time so
  // the requester knows who will see this before they send it. Chain resolution never depends on
  // the dates themselves (loc/person only), so this is stable while the user is still picking dates.
  const previewChain = useMemo(() => {
    const rawChain = resolveApprovalChain({ personId: me?.id, loc, routingRows: routing, personKey: me?.person, staffAssignments, patchByLoc: _patchByLoc, tempCoverageRows: tempCoverage });
    return previewApprovalChain(rawChain, roster, approverNamesFromRouting(routing));
  }, [me?.id, me?.person, loc, routing, staffAssignments, roster, tempCoverage]);

  // Draft resume -- owner decision 2026-12-05: a session timing out mid-form must neither
  // silently discard what was typed nor silently submit it.
  useEffect(() => {
    if (!me?.id || draftLoaded) return;
    (async () => {
      const d = await loadTimeOffRequestDraft(me.id);
      if (d?.payload) {
        setBucket(d.payload.bucket || 'vacation');
        setStartDate(d.payload.startDate || '');
        setEndDate(d.payload.endDate || '');
        setNote(d.payload.note || '');
      }
      setDraftLoaded(true);
    })();
  }, [me?.id, draftLoaded]);

  useEffect(() => {
    if (!me?.id || !draftLoaded) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      if (startDate || endDate || note) saveTimeOffRequestDraft({ personId: me.id, payload: { bucket, startDate, endDate, note } });
    }, 1200);
    return () => clearTimeout(saveTimer.current);
  }, [me?.id, draftLoaded, bucket, startDate, endDate, note]);

  useEffect(() => {
    if (!startDate || !endDate || !loc) { setOverlapCount(null); return; }
    let cancelled = false;
    getTimeOffOverlapCount({ loc, startDate, endDate }).then(n => { if (!cancelled) setOverlapCount(n); });
    return () => { cancelled = true; };
  }, [startDate, endDate, loc]);

  // Holiday is "an extra day off", never a range (schema's own time_off_requests_holiday_one_day_
  // check) -- keep End pinned to Start automatically rather than exposing an End picker that can
  // only ever produce a rejected request.
  useEffect(() => {
    if (bucket === 'holiday' && startDate && endDate !== startDate) setEndDate(startDate);
  }, [bucket, startDate, endDate]);
  // End follows Start when it is empty or earlier (owner phone test, 2026-12-21: Start Jan 21 2027 next to an End of
  // Dec 22 2026). Picking Start first now gives a one-day range the person can stretch, never a backwards one.
  function onStartChange(v) {
    setStartDate(v);
    if (v && (!endDate || endDate < v)) setEndDate(v);
  }

  async function submit() {
    // Defense in depth -- the UI below never renders a submit button while vacationLocked, but
    // this guards the function itself against a stale draft-resume or any other path that could
    // still call submit() with bucket==='vacation' while the setting is on.
    if (vacationLocked) { setMsg('Vacation requests are locked -- contact your supervisor for any changes.'); return; }
    if (!me?.id || !startDate || !endDate || nDays <= 0) { setMsg('Pick a valid start and end date.'); return; }
    // Same defense-in-depth posture as the vacationLocked guard above -- the UI never renders a
    // live submit button while holidayBlocked, but this guards submit() itself.
    if (holidayBlocked) { setMsg('This holiday request can’t be submitted as-is -- see the message above.'); return; }
    // Owner-reported 2026-12-06: a request was accepted with zero available balance for that
    // bucket. `afterApproval` was already computed and shown in red when negative, but nothing
    // actually stopped the submit -- the preview was decorative. `unpaid` is excluded (never
    // balance-backed, see myBalances' own filter above), and a bucket with no balance row at all
    // (currentAvail == null -- "an admin hasn't set this up yet") is left to the existing routing/
    // admin visibility rather than blocked here, since that is a setup gap, not an overdraft.
    if (noBalanceOnFile) { setMsg(noBalanceMsg(bucket, reqBal.year)); return; }
    if (bucket !== 'unpaid' && afterApproval != null && afterApproval < 0) {
      setMsg(`Not enough ${BUCKET_LABEL[bucket] || bucket} balance -- you have ${fmtDaysAmount(currentAvail, policies, bucket)} available, this request needs ${fmtDaysCount(nDays, policies, bucket)}.`);
      return;
    }
    setSaving(true); setMsg('');
    const { error, id } = await submitTimeOffRequest({ personId: me.id, loc, bucket, startDate, endDate, daysRequested: nDays, note });
    if (error) { setMsg('Could not submit: ' + error); setSaving(false); return; }
    // Snapshot the resolved chain onto this request NOW -- schema-time-off.sql's own documented
    // design: a later routing edit must never rewrite a request already in flight. A district/
    // patch-tier requester (loc null, e.g. an AS/OM/DO submitting their OWN time off) with no
    // person override falls back to the reports-to graph (resolveApprovalChain's `personKey`
    // branch) -- that step carries `approverPersonKey` (a geid/name), not a real profile id, so
    // it's resolved through the roster here; the engine itself stays pure and makes no DB-shape
    // assumption. A graph overseer with no Meridian login yet resolves to a null approverPersonId
    // (still a real, named step -- just without a specific person wired up yet).
    const rawChain = resolveApprovalChain({ personId: me.id, loc, routingRows: routing, personKey: me?.person, staffAssignments, patchByLoc: _patchByLoc, tempCoverageRows: tempCoverage });
    const chain = rawChain.map(step => {
      const approverPersonId = step.approverPersonId
        || (step.approverPersonKey ? (roster.find(r => r.personKey === step.approverPersonKey)?.personId || null) : null);
      return { stepOrder: step.stepOrder, approverPersonId, escalateAfterHours: step.escalateAfterHours, approverRole: profilesById[approverPersonId]?.role || 'manager' };
    });
    if (chain.length) await saveTimeOffApprovalSteps(id, chain);
    // Email/bell text for the approver (owner, 2026-12-21: "offer more info such as balances and time off history or
    // at least current history"): who and where, type, dates and amount, balance now and if approved, their other
    // current and upcoming time off, and their note. Built from what this screen already shows; nothing new is fetched.
    const noticeDetail = timeOffNoticeDetail({
      mode: 'request', who: me?.name || me?.email || 'Someone', storeLabel: loc ? sName(loc) : null,
      bucket, startDate, endDate, days: nDays, policies,
      balanceNow: bucket !== 'unpaid' ? currentAvail : null, balanceAfter: bucket !== 'unpaid' ? afterApproval : null,
      others: upcomingTimeOffFor(requests, me?.id, { excludeId: id }), note,
    });
    // In-app bell notification for the FIRST approver (2026-12-06 dispatch) -- a graph-only step
    // (approverPersonId null, e.g. an overseer with no Meridian login yet) has nobody to notify,
    // so this is a no-op then, same as notifyTimeOffEvent()'s own guard.
    if (chain[0]?.approverPersonId) {
      // requestId (Task 3, 2026-12-07 push dispatch) -- the one lifecycle event where a push
      // notification's click should land the approver straight on the request itself, not just
      // the panel. See notifyTimeOffEvent()'s own header comment for the full deep-link chain.
      await notifyTimeOffEvent({
        userId: chain[0].approverPersonId, loc, requestId: id,
        title: 'New time off request to review',
        detail: noticeDetail,
      });
    } else {
      // No approver set up (or the first step has no login yet): the request goes to the Time Off
      // admins, so they get the notice instead (owner, 2026-12-20: "notifications should probably
      // be sent here as well"). Best-effort -- a failed notice never blocks the submit.
      try {
        const admins = await loadTimeOffAdmins();
        const ids = [...new Set((admins || []).map(a => a.personId).filter(pid => pid && pid !== me.id))];
        await Promise.all(ids.map(pid => notifyTimeOffEvent({
          userId: pid, loc, requestId: id,
          title: 'New time off request (no approver set up)',
          detail: noticeDetail,
        })));
      } catch (e) { console.warn('[time_off] admin fallback notice failed:', e?.message || e); }
    }
    await clearTimeOffRequestDraft(me.id);
    setStartDate(''); setEndDate(''); setNote(''); setMsg('Request submitted.');
    setSaving(false);
    setRequestOpen(false);
    onSubmitted();
  }

  async function cancel(r) {
    if (!(await confirmAction({ timeOff: true, title: 'Cancel this request?', confirmLabel: 'Cancel request',
      body: `${BUCKET_LABEL[r.bucket] || r.bucket}, ${fmtDate(r.startDate)}${r.startDate !== r.endDate ? ' to ' + fmtDate(r.endDate) : ''}. Your approver will no longer see it. To get those days you would need to request them again.` }))) return;
    const { error } = await cancelTimeOffRequest(r.id);
    if (error) setMsg('Could not cancel: ' + error);
    else onSubmitted();
  }

  const now = new Date();
  const firstName = (me?.name || me?.email || 'there').split(/\s+/)[0];

  // The request FORM itself -- unchanged logic, now rendered inside a modal rather than always
  // on screen (see `requestOpen` above).
  const requestForm = div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
      h(SegmentedPills, {
        fill: true, value: bucket, onChange: setBucket,
        options: [
          { id: 'vacation', label: 'Vacation', sub: vacBal ? `${fmtDaysAmount(availableDays(vacBal), policies, 'vacation')} available` : '— available' },
          { id: 'pto', label: 'PTO', sub: ptoBal ? `${fmtDaysAmount(availableDays(ptoBal), policies, 'pto')} available` : '— available' },
          // Holiday pill only shown to someone the benefit guide actually eligible-granted it to
          // (a real holBal row exists) -- otherwise this would offer a submission path that can
          // only ever fail the DB's own "No holiday balance on file" check, with no clearer
          // reason given than everyone else's generic "not enough balance" message.
          ...(holBal ? [{ id: 'holiday', label: 'Holiday', sub: `${fmtDaysAmount(availableDays(holBal), policies, 'holiday')} available` }] : []),
        ],
      }),
      // Locked vacation: replace the whole submission UI (dates/note/approval-chain preview/
      // submit button) with the balance + a contact-your-supervisor message -- "notify them of
      // their balance of vacation days only" rather than hide it (owner's own wording). PTO
      // (the `else` branch below, reached whenever bucket!=='vacation' or the setting is off) is
      // completely unchanged.
      ...(vacationLocked ? [
        div({ style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 16px',
          borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)',
        } },
          div(null,
            div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Your vacation balance'),
            div({ style: { fontSize: 28, fontWeight: 900, marginTop: 2 } }, vacBal ? fmtDaysAmount(availableDays(vacBal), policies, 'vacation') : '—')),
          span({ style: { fontSize: 13, color: 'var(--text3)', textAlign: 'right' } }, `${displayUnitLabel(policies, 'vacation')} available`),
        ),
        Banner({ tone: 'warn' }, policies?.vacationLockedMessage || VACATION_LOCKED_DEFAULT_MESSAGE),
        msg && div({ style: { fontSize: 12, color: 'var(--crit)' } }, msg),
      ] : [
        // Holiday is always exactly 1 day -- the End picker is replaced with a plain note rather
        // than left editable-but-ignored (endDate is force-synced to startDate by its own effect
        // above regardless, but showing a live End field next to that would read as a bug).
        bucket === 'holiday'
          ? div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Day'),
              h('input', { type: 'date', value: startDate, 'data-date-empty': !startDate || undefined, onChange: e => setStartDate(e.target.value),
                style: _REQ_DATE_STYLE }),
              div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } }, 'A holiday is one day off, any day in that holiday\'s month: May for Memorial Day, November for Thanksgiving, December for Christmas.'))
          // Phone fix (owner screenshots, Dec 21): iOS Safari gives a date input an intrinsic width wider than half a phone-width
          // card and ignores width:100% while its native appearance is on, so End ran past the card edge even with minWidth 0.
          // The row now wraps to one column below ~2 x 150px, and the inputs drop the native appearance so the width applies.
          : div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 } },
              div({ style: { minWidth: 0 } }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
                h('input', { type: 'date', value: startDate, 'data-req-start': true, 'data-date-empty': !startDate || undefined, onChange: e => onStartChange(e.target.value),
                  style: _REQ_DATE_STYLE })),
              div({ style: { minWidth: 0 } }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
                h('input', { type: 'date', value: endDate, min: startDate || undefined, 'data-req-end': true, 'data-date-empty': !endDate || undefined, onChange: e => setEndDate(e.target.value),
                  style: _REQ_DATE_STYLE })),
            ),
        nDays > 0 && div({ style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
          borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)',
        } },
          div(null,
            div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Current balance'),
            div({ style: { fontSize: 16, fontWeight: 800 } }, currentAvail != null ? fmtDaysAmount(currentAvail, policies, bucket) : '—')),
          span({ style: { color: 'var(--text3)', display: 'inline-flex' }, 'aria-hidden': 'true' }, h(Ph, { name: 'arrow-right', size: 'lg' })),
          div(null,
            div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'If approved'),
            div({ style: { fontSize: 16, fontWeight: 800, color: afterApproval != null && afterApproval < 0 ? 'var(--crit)' : 'var(--text)' } },
              afterApproval != null ? fmtDaysAmount(afterApproval, policies, bucket) : '—')),
          div({ style: { fontSize: 11, color: 'var(--text3)', textAlign: 'right' } }, `${fmtDaysCount(nDays, policies, bucket)} requested`),
        ),
        overlapCount > 0 && Banner({ tone: 'warn' }, `${overlapCount} teammate${overlapCount === 1 ? '' : 's'} already off these dates. Who, specifically, is visible to your approver, not to you -- they'll weigh it when they decide.`),
        noBalanceOnFile && Banner({ tone: 'crit' }, noBalanceMsg(bucket, reqBal.year)),
        conflicts.length > 0 && Banner({ tone: blackoutHard ? 'crit' : 'warn' }, `These dates are blacked out (${blackoutReasons(conflicts)}). ` + (blackoutHard ? 'Time off can\'t be requested on them. Pick other dates, or talk to your manager.' : 'You can still ask, but only certain people can approve it, so don\'t count on it.')),
        holidayMonth && !holidayMonth.valid && Banner({ tone: 'crit' },
          `That date isn't in a holiday month -- holidays can only be used in May (Memorial Day), November (Thanksgiving), or December (Christmas).`),
        holidayAlreadyUsed && Banner({ tone: 'crit' },
          `You've already used your ${holidayMonth?.label || 'holiday'} day this month (${fmtDate(holidayAlreadyUsed.startDate)}, ${holidayAlreadyUsed.status}) -- holidays don't carry over, so only one per named holiday per year.`),
        holidayAdjacent && Banner({ tone: 'crit' },
          `Holidays can't be used adjacent to a vacation or PTO day -- you have one on ${fmtDate(holidayAdjacent.startDate)}.`),
        h('textarea', { value: note, onChange: e => setNote(e.target.value), placeholder: 'Note (optional)', rows: 2,
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' } }),

        div(null,
          div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 8 } }, 'Who will review this'),
          div({ style: { display: 'flex', alignItems: 'flex-start', overflowX: 'auto', overflowY: 'hidden', paddingBottom: 4 } },
            [{ name: me?.name || me?.email || 'You', role: me?.role, you: true }, ...previewChain].map((s, i, arr) => ([
              i > 0 && div({ key: 'line' + i, style: { height: 2, background: 'var(--bdr2)', flex: '1 0 20px', marginTop: 14, minWidth: 20 } }),
              div({ key: 'step' + i, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, width: 84, flexShrink: 0 } },
                h(StepCircle, { n: i + 1, state: i === 0 ? 'done' : 'pending' }),
                h(Avatar, { name: s.you ? 'You' : s.name, color: roleColor(s.role), size: 26 }),
                div({ style: { fontSize: 11, fontWeight: 700, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 84 } }, s.you ? 'You' : s.name),
                div({ style: { fontSize: 9.5, color: 'var(--text3)', textAlign: 'center' } }, s.you ? 'Requester' : (s.role ? roleLabelOf(s.role) : 'Approver')),
              ),
            ])),
          ),
          !previewChain.length && div({ style: { fontSize: 11, color: 'var(--warn)', marginTop: 6 } }, 'No approver is set up for your store yet. You can still send it; a Time Off admin will review it.'),
        ),

        msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
        (() => { const overBalance = bucket !== 'unpaid' && afterApproval != null && afterApproval < 0; const disabled = saving || !startDate || !endDate || overBalance || holidayBlocked || noBalanceOnFile || blackoutHard; return btn({
          onClick: submit, disabled,
          title: noBalanceOnFile ? noBalanceMsg(bucket, reqBal.year) : blackoutHard ? 'These dates are blacked out' : holidayBlocked ? 'This holiday request can’t be submitted as-is -- see the message above' : overBalance ? `Not enough ${BUCKET_LABEL[bucket] || bucket} balance for these dates` : undefined,
          style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? .6 : 1 } },
          saving ? 'Submitting…' : noBalanceOnFile ? 'No balance on file' : blackoutHard ? 'Dates blacked out' : holidayBlocked ? 'Can’t submit' : overBalance ? 'Not enough balance' : 'Submit request'); })(),
      ]),
  );

  // Home layout, mockup-exact structure (Main.dc.html): greeting header with the request button
  // top-right, balance cards (one per real bucket, see myBalances above), then two side-by-side
  // cards -- "Your requests" and "Off this week".
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 20 } },
    div({ style: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
      div(null,
        div({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.07em' } },
          now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase()),
        div({ style: { fontSize: 28, fontWeight: 900, letterSpacing: '-0.02em', marginTop: 3 } }, `Good ${dayPartOf(now)}, ${firstName}`)),
      btn({ onClick: () => setRequestOpen(true),
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '13px 20px', borderRadius: 12, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', whiteSpace: 'nowrap' } },
        '+ Request Time Off'),
    ),

    !myBalances.length ? card(div({ style: { padding: 16, fontSize: 12, color: 'var(--text3)' } }, 'No balances on file yet -- an admin will set these up.'))
      : div({ style: { display: 'grid', gridTemplateColumns: myBalances.length > 1 ? 'repeat(auto-fit,minmax(220px,1fr))' : '1fr', gap: 16 } },
        myBalances.map(b => {
          const avail = availableDays(b);
          const granted = b.grantedDays + b.carriedInDays + b.adjustedDays;
          const pct = granted > 0 ? Math.max(0, Math.min(100, (avail / granted) * 100)) : 0;
          const pendingDays = myRequests.filter(r => r.bucket === b.bucket && r.status === 'pending').reduce((s, r) => s + (r.daysRequested || 0), 0);
          const note = balanceFooterNote(b.bucket, pendingDays);
          const isPrimary = b.bucket === 'vacation' || _BUCKET_SORT[b.bucket] === undefined;
          const accent = isPrimary ? 'var(--text)' : 'var(--accent,#f5bc00)';
          return cardKeyed(b.bucket, [
            div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
              span({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.06em' } }, BUCKET_LABEL[b.bucket] || b.bucket),
              span({ style: { fontSize: 12, fontWeight: 600, color: 'var(--text2)' } }, `${toDisplayAmount(granted, policies, b.bucket).toFixed(1)} granted`)),
            div({ style: { display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6 } },
              span({ style: { fontSize: 40, fontWeight: 900, letterSpacing: '-0.03em', color: accent } }, toDisplayAmount(avail, policies, b.bucket).toFixed(1)),
              span({ style: { fontSize: 15, fontWeight: 600, color: 'var(--text2)' } }, `${displayUnitLabel(policies, b.bucket)} left`)),
            h(TakenScheduledLine, { balance: b, requests: myRequests, policies }),
            div({ style: { height: 8, borderRadius: 5, background: 'var(--surf3)', marginTop: 10, overflow: 'hidden' } },
              div({ style: { width: pct + '%', height: '100%', background: accent, borderRadius: 5 } })),
            note && div({ style: { fontSize: 13, color: 'var(--text2)', marginTop: 6 } }, note),
          ], { padding: 26 });
        })),

    div({ className: 'to-home-grid', style: { display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 18 } },
      card(div({ style: { padding: 24, display: 'flex', flexDirection: 'column', gap: 2 } },
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 } },
          span({ style: { fontSize: 16.5, fontWeight: 800 } }, 'Your requests'),
          myRequests.length > 4 && span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)' } }, `${myRequests.length} total`)),
        !myRequests.length ? div({ style: { fontSize: 12.5, color: 'var(--text3)', padding: '10px 0' } }, 'No requests yet.')
          : myRequests.slice(0, 6).map((r, idx) => div({ key: r.id, style: {
              display: 'flex', alignItems: 'center', gap: 14, padding: '12px 0', borderTop: idx ? '.5px solid var(--bdr)' : 'none',
            } },
              h(DateChip, { iso: r.startDate }),
              div({ style: { flex: 1, minWidth: 0 } },
                div({ style: { fontSize: 14.5, fontWeight: 700 } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)}${r.startDate !== r.endDate ? '–' + fmtDate(r.endDate) : ''}`),
                div({ style: { fontSize: 12.5, color: 'var(--text2)', marginTop: 2 } },
                  `${fmtDaysCount(r.daysRequested, policies, r.bucket)}${r.createdAt ? ' · submitted ' + fmtDate(String(r.createdAt).slice(0, 10)) : ''}`)),
              div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
                r.status === 'pending' && btn({ onClick: () => cancel(r),
                  style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Cancel')),
            )),
      )),
      card(div({ style: { padding: 24, display: 'flex', flexDirection: 'column', gap: 2 } },
        div({ style: { fontSize: 16.5, fontWeight: 800, marginBottom: 8 } }, 'Off this week'),
        loc && div({ style: { display: 'flex', gap: 6, marginBottom: 14 } },
          weekDays.map(day => {
            const count = offCountByDay[day.dk] || 0;
            return div({
              key: day.dk, title: count ? `${count} teammate${count === 1 ? '' : 's'} off` : 'Nobody off',
              style: {
                flex: 1, textAlign: 'center', padding: '7px 4px', borderRadius: 8,
                background: count ? 'var(--accent,#f5bc00)' : 'var(--surf2)',
                color: count ? '#fff' : 'var(--text3)',
              },
            },
              div({ style: { fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' } }, day.dow),
              div({ style: { fontSize: 14, fontWeight: 800, marginTop: 1 } }, day.num),
              count > 0 && div({ style: { fontSize: 9.5, fontWeight: 700, marginTop: 1 } }, String(count)));
          })),
        !offThisWeek.length
          ? div({ style: { fontSize: 12.5, color: 'var(--text3)', padding: '10px 0' } },
              loc ? 'Nobody from your store is off this week.' : 'No single store on file for you -- "off this week" needs one store.')
          : offThisWeek.map((r, idx) => div({ key: r.id, style: { display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: idx ? '.5px solid var(--bdr)' : 'none' } },
              btn({
                onClick: () => onOpenPerson && onOpenPerson(r.personId), type: 'button',
                style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
              },
                h(Avatar, { name: r.name, color: roleColor(r.role), size: 30 }),
                div({ style: { minWidth: 0 } },
                  div({ style: { fontSize: 14, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.name),
                  div({ style: { fontSize: 12, color: 'var(--text2)' } }, r.bucket ? `${fmtDate(r.startDate)}–${fmtDate(r.endDate)} · ${BUCKET_LABEL[r.bucket] || r.bucket}` : fmtSpan(r)))),
            )),
        offThisWeek.length > 0 && div({ style: { fontSize: 12.5, color: 'var(--text2)', marginTop: 12, paddingTop: 12, borderTop: '.5px solid var(--bdr)' } },
          `${offThisWeek.length} teammate${offThisWeek.length === 1 ? '' : 's'} off this store this week`),
      )),
    ),

    requestOpen && h(ToModal, { title: 'Request Time Off', subtitle: loc ? sName(loc) : undefined, onClose: () => setRequestOpen(false) },
      div({ style: { padding: 16 } }, requestForm)),
  );
}

// ============================================================================
// Approvals -- blackout conflicts (owner, 2026-12-30: "Blackouts should block, full stop", then "configurable ... a precise
// selection of everyone allowed to override, per blackout period"). A blackout blocks everyone except the people picked on it
// (`overridePersonIds`, Settings > Blackout Dates; empty = nobody). Overlapping blackouts must all allow the viewer. The
// database enforces the same rule (time_off_block_blackout); this only decides what the screen offers. An override is its own
// audit entry, 'request.override_approve', next to the approval.
// ============================================================================
// Pure (no hooks, no Supabase) so it's unit-testable on its own -- see
// src/__tests__/dispatch-time-off-visual-polish-2026-12-06.test.js. Returns null when the
// request has no blackout conflict at all; otherwise { conflicts, canOverride, others }.
// `others` is read straight off the SAME `requests` + `profilesById` the approver's own queue
// already loaded (the approver already sees full names on every request row, by design -- see
// this file's own header), never a new query or a name the requester themselves could see.
export function blackoutOverrideInfo({ request: r, blackouts = [], requests = [], profilesById = {}, myId = null }) {
  if (blackoutExempt({ role: r.role || profilesById[r.personId]?.role, loc: r.loc })) return null;
  const conflicts = blackoutConflicts({ startDate: r.startDate, endDate: r.endDate, loc: r.loc, blackoutRows: blackouts });
  if (!conflicts.length) return null;
  const others = requests
    .filter(x => x.id !== r.id && x.loc && r.loc && unpadLoc(x.loc) === unpadLoc(r.loc)
      && (x.status === 'approved' || x.status === 'pending') && x.startDate <= r.endDate && x.endDate >= r.startDate)
    .map(x => profilesById[x.personId]?.name || profilesById[x.personId]?.email).filter(Boolean);
  const listOf = c => c.overridePersonIds || [];
  // Who may approve: named on every overlapping blackout. Names only where this viewer can see them.
  const allowed = listOf(conflicts[0]).filter(id => conflicts.every(c => listOf(c).includes(id)));
  const overriders = allowed.map(id => profilesById[id]?.name).filter(Boolean);
  return { conflicts, canOverride: !!myId && allowed.includes(myId), allowed, overriders, others };
}
// Never a raw account id where a name belongs.
const NO_NAME = 'Name not available';
const blackoutReasons = list => [...new Set(list.map(c => c.reason || 'restricted period'))].join('; ');
const blackoutWho = bl => !bl.allowed.length ? 'No overrides are allowed.'
  : bl.overriders.length === bl.allowed.length ? `Only ${bl.overriders.join(' or ')} can override it.` : 'Only the people picked for this blackout can override it.';
const confirmBlackoutOverride = c => typeof window === 'undefined' || !window.confirm || window.confirm(`These dates are blacked out (${blackoutReasons(c)}). Override the blackout and approve?`);
const logBlackoutOverride = (r, me) => writeTimeOffAuditLog({
  action: 'request.override_approve', targetType: 'time_off_requests', targetId: r.id,
  after: { loc: r.loc, startDate: r.startDate, endDate: r.endDate, overriddenBy: me?.id },
});

// Admin landing signals ("what's important and on deck" -- 2026-12-06 addition) -- pure
// aggregation over state this panel already loads; NO new Supabase read. Deliberately leaves out
// any signal this build doesn't actually have real data for -- per-step escalation-breach timing
// needs `current_step`/`escalated_at`, which nothing in this panel's state loads today (see
// memory/project-time-off-system.md's own "Known interaction" note on the Approvals queue not yet
// routing by `current_step`) -- rather than faking a countdown with no real clock behind it.
export function adminLandingSignals({
  pending = [], requests = [], me, roster = [], balances = [], policies, accountStatus = [], dismissals = [], statusChanges, year = YEAR(), now = new Date(),
} = {}) {
  const oldestPending = pending.slice()
    .sort((a, b) => String(a.createdAt || a.startDate || '').localeCompare(String(b.createdAt || b.startDate || '')))
    .slice(0, 3);
  const exceptions = detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals });
  const exceptionCount = exceptions.newOrEligible.length + exceptions.flaggedInactive.length;
  const nowKey = dKey(now);
  const horizonKey = dKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14));
  const upcoming = requests
    .filter(r => (r.status === 'approved' || r.status === 'pending') && r.personId !== me?.id && r.startDate >= nowKey && r.startDate <= horizonKey)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const allUpcomingCount = upcomingTimeOff(requests, nowKey).length;
  const report = timeOffUtilizationReport({ balances, policies, year, scopeLocs: null, scopePersonId: null });
  return {
    oldestPending, exceptionCount, upcoming, upcomingCount: upcoming.length, allUpcomingCount,
    atRiskCount: report.atRiskCount, carryoverRule: report.carryoverRule,
  };
}

// What a change in the request list looks like: one added, decided, moved or removed.
export const requestsSignature = rows => (rows || []).map(r => [r.id, r.status, r.bucket, r.startDate, r.endDate].join('|')).sort().join(',');

// Where the person works, on its own line under their name (owner, 2027-01-01: "Add location to this screen").
const requestStore = r => span({ 'data-request-store': r.id, style: { display: 'block', fontSize: 12, color: 'var(--text2)', marginTop: 2 } }, storeOrAbove(r.loc));

export function ApprovalsTab({
  me, requests, profilesById, blackouts = [], onDecided, onOpenPerson,
  isAdmin = false, roster = [], balances = [], policies, accountStatus = [], dismissals = [], statusChanges, onGoToSync, onGoToReports,
  balanceChangeRequests = [], highlightRequestId = null, demoMode = false, routedOnly = false,
  emailAction = null, onEmailAction = null,
}) {
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [balanceBusyId, setBalanceBusyId] = useState(null);
  // Deep-link scroll target (Task 3, 2026-12-07 push dispatch) -- scrolls the request a push
  // notification's click pointed at into view, once it's actually in the DOM. Never auto-decides
  // anything; purely a "look here" nudge.
  const highlightRef = useRef(null);
  useEffect(() => {
    if (highlightRequestId && highlightRef.current) highlightRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightRequestId]);
  const allPending = requests.filter(r => r.status === 'pending' && r.personId !== me?.id);
  // Routed-to-me only (owner, 2026-12-20: "only requests routed to them would be good"). A GM or
  // supervisor can READ every request at their stores, but may only decide the ones routing sends
  // to them; the list now asks the database which those are. Time Off admins (and demo mode) still
  // see everything. Until the check answers, a non-admin sees an empty list, never someone else's.
  // `routedOnly` is set by TimeOffPanel for a real, non-admin, non-simulated viewer only: a
  // "View as GM" simulation is the admin's own account, whose routing would hide everything.
  const filterRouted = routedOnly && !isAdmin && !demoMode;
  const pairKey = allPending.map(r => `${r.loc}|${r.personId}`).sort().join(',');
  const [decidable, setDecidable] = useState(null);
  // Requests routed to someone else that this viewer may still decide as a leader over the store (owner, 2026-12-22).
  // Kept apart from "routed to me" so the main list stays short, which is what the owner asked for on 2026-12-20.
  const [overseen, setOverseen] = useState(null);
  const [showOverseen, setShowOverseen] = useState(false);
  useEffect(() => {
    if (!filterRouted) return undefined;
    let live = true;
    const pairs = allPending.map(r => ({ loc: r.loc, personId: r.personId }));
    loadDecidableTimeOffKeys(pairs)
      .then(keys => { if (live) setDecidable(keys); })
      .catch(() => { if (live) setDecidable(new Set()); });
    loadOverseenTimeOffKeys(pairs)
      .then(keys => { if (live) setOverseen(keys); })
      .catch(() => { if (live) setOverseen(new Set()); });
    return () => { live = false; };
  }, [pairKey, filterRouted]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = !filterRouted ? allPending
    : allPending.filter(r => decidable && decidable.has(`${r.loc}|${r.personId}`));
  const others = !filterRouted || !decidable ? []
    : allPending.filter(r => overseen && overseen.has(`${r.loc}|${r.personId}`) && !decidable.has(`${r.loc}|${r.personId}`));
  const othersOpen = showOverseen || others.some(r => r.id === highlightRequestId);
  const myLevel = roleLevel(me?.role);
  // Who may DECIDE a direct-report-proposed balance change (owner ask, 2026-12-06: "OM/DO or
  // higher") -- om=4, do=3, vp=2, admin/owner=1, so myLevel<=4 covers exactly that set; `isAdmin`
  // (a Time Off Admin, independent of role -- see src/lib/supabase.js's is_time_off_admin) can
  // also decide, same authority convention this whole panel already uses. Reused here rather than
  // duplicated: the DB's own guard trigger (schema-time-off-balance-change-requests-
  // 2026-12-06.sql) is the real enforcement; this is only what decides whether the UI offers the
  // buttons at all, same "the trigger enforces, the UI just doesn't dangle an action nobody can
  // actually take" posture the blackout-override section below already has.
  const canDecideBalanceChanges = isAdmin || (BALANCE_PROPOSALS_ENABLED && myLevel != null && myLevel <= 4);
  const pendingBalanceChanges = canDecideBalanceChanges ? balanceChangeRequests.filter(r => r.status === 'pending') : [];

  async function decideBalance(id, status) {
    setBalanceBusyId(id);
    const res = await decideBalanceChangeRequest({ id, status });
    setBalanceBusyId(null);
    if (res?.error) { alert(res.error); return; }
    onDecided();
  }
  // Admin-only "what's important and on deck" -- the one new section this pass adds. Gated on
  // the CALLER's effective-admin flag (TimeOffPanel passes `effectiveAdmin`, which the Employee/
  // Admin preview toggle already forces false while "viewing as Employee") so this section
  // disappears under that preview exactly like every other admin-only surface does.
  const landing = isAdmin ? adminLandingSignals({ pending, requests, me, roster, balances, policies, accountStatus, dismissals, statusChanges }) : null;
  const landingSection = landing && div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 16 } },
    card(div({ style: { padding: 18, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { fontSize: 15, fontWeight: 800 } }, 'Needs action now'),
      (!landing.oldestPending.length && !landing.exceptionCount)
        ? div({ style: { fontSize: 12.5, color: 'var(--text3)' } }, 'Nothing needs your attention right now.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            landing.oldestPending.map((r, idx) => {
              const who = profilesById[r.personId];
              return div({ key: r.id, style: {
                display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px',
                background: idx === 0 ? 'var(--surf2)' : 'transparent', borderRadius: 8,
              } },
                h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role), size: 26 }),
                div({ style: { flex: 1, minWidth: 0, fontSize: 12.5 } },
                  span({ style: { fontWeight: 700 } }, who?.name || who?.email || NO_NAME),
                  span({ style: { color: 'var(--text2)' } }, ` · ${BUCKET_LABEL[r.bucket] || r.bucket} · waiting since ${fmtDate(String(r.createdAt || r.startDate).slice(0, 10))}`),
                  requestStore(r)),
                idx === 0 && h(StatusPill, { label: 'Oldest', tone: 'warn' }));
            }),
            landing.exceptionCount > 0 && btn({ onClick: onGoToSync, type: 'button',
              style: { textAlign: 'left', background: 'none', border: 'none', padding: '6px 8px', fontSize: 12.5, fontWeight: 700, color: 'var(--warn)', cursor: onGoToSync ? 'pointer' : 'default' } },
              phLabel('arrow-right', `${landing.exceptionCount} LifeLenz sync exception${landing.exceptionCount === 1 ? '' : 's'} open`, { trailing: true })),
          ))),
    card(div({ style: { padding: 18, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { fontSize: 15, fontWeight: 800 } }, 'Coming up'),
      div({ style: { fontSize: 12.5, color: 'var(--text2)' } }, `${landing.upcomingCount} request${landing.upcomingCount === 1 ? '' : 's'} start within the next 14 days`),
      landing.upcoming.length > 0 && div({ 'data-coming-up': '', style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 264, overflowY: 'auto' } }, landing.upcoming.map(r => {
        const who = profilesById[r.personId];
        return btn({ key: r.id, type: 'button', onClick: () => onOpenPerson && onOpenPerson(r.personId),
          style: { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 4px', background: 'none', border: 'none', font: 'inherit', fontSize: 12.5, color: 'var(--text)', textAlign: 'left', cursor: onOpenPerson ? 'pointer' : 'default' } },
          span({ style: { width: 9, height: 9, borderRadius: '50%', background: bucketColorOf(r.bucket), flexShrink: 0 } }),
          span({ style: { flex: 1, minWidth: 0 } }, span({ style: { fontWeight: 700 } }, who?.name || who?.email || NO_NAME),
            span({ style: { color: 'var(--text2)' } }, ` · ${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtSpan(r)}${r.status === 'pending' ? ' · waiting' : ''}`),
            requestStore(r)));
      })),
      landing.allUpcomingCount > 0 && btn({ onClick: () => setShowUpcoming(true), type: 'button', 'data-see-upcoming': '',
        style: { textAlign: 'left', background: 'none', border: 'none', padding: '4px 4px 0', fontSize: 12.5, fontWeight: 700, color: 'var(--accent)', cursor: 'pointer' } },
        phLabel('arrow-right', `See all ${landing.allUpcomingCount} coming up, any date`, { trailing: true })),
      landing.atRiskCount > 0 && btn({ onClick: onGoToReports, type: 'button',
        style: { textAlign: 'left', background: 'none', border: 'none', padding: '4px 8px 0', fontSize: 12.5, fontWeight: 700, color: 'var(--warn)', cursor: onGoToReports ? 'pointer' : 'default' } },
        phLabel('arrow-right', `${landing.atRiskCount} ${landing.atRiskCount === 1 ? 'person' : 'people'} at risk of forfeiture`, { trailing: true })),
      landing.atRiskCount > 0 && landing.carryoverRule !== 'unlimited_carryover' && div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        'Balances reset Jan 1 -- worth a nudge before year end.'),
    )),
  );

  // KPI row -- both numbers read straight off data already loaded for this tab (no new query).
  const week = thisWeek();
  const weekStartKey = dKey(week.s), weekEndKey = dKey(week.e);
  const offThisWeekCount = requests.filter(r => r.status === 'approved' && r.startDate <= weekEndKey && r.endDate >= weekStartKey).length;

  const blackoutInfo = r => blackoutOverrideInfo({ request: r, blackouts, requests, profilesById, myId: me?.id });

  // Owner's own balance-floor rule ("No, they can not [go negative]. The balance is the
  // balance.") is enforced by a DB trigger (enforce_time_off_balance(), schema-time-off.sql) that
  // RAISEs when a decision would overdraw -- e.g. two overlapping requests for the same person
  // approved back-to-back, the second now failing a floor check that passed when it was first
  // reviewed. Until this fix, that error (decideTimeOffRequest's {error}) was silently discarded
  // here -- the approver saw the busy spinner clear and the request reappear in their pending
  // list (onDecided -> loadAll re-fetches real state) with ZERO indication why, and no sign the
  // click did nothing. Same `alert(res.error)` house style decideBalance() (above) already uses
  // for its own decide path.
  async function decide(id, status, comment, overrideBucket) {
    setBusyId(id);
    let res = { error: null };
    if (!demoMode) {
      res = await decideTimeOffRequest({ id, status, comment, overrideBucket });
      const r = status === 'approved' && !res?.error && requests.find(x => x.id === id);
      if (r && blackoutInfo(r)) await logBlackoutOverride(r, me);
    }
    setBusyId(null);
    if (res?.error) alert(res.error);
    onDecided(id, status);
    return res;
  }

  // Vacation-in-lieu-of-PTO (owner ask, 2026-12-08: "be able to use vacation time in lieu of pto
  // when pto balance is zero at admin level") -- per-request override (user's explicit answer
  // over a blanket auto-substitute policy): only offered when the requester's PTO balance for
  // the request's own year genuinely can't cover it, and only when vacation can. Mirrors the
  // blackout-override section's own shape (a warning banner + an explicit secondary button) so
  // this reads as the same "approve needs a deliberate second step" pattern already on this tab.
  function vacationInLieuInfo(r) {
    if (r.bucket !== 'pto') return null;
    const yr = Number(String(r.startDate).slice(0, 4));
    const pto = balances.find(b => b.personId === r.personId && b.bucket === 'pto' && b.year === yr);
    const ptoAvail = pto ? availableDays(pto) : 0;
    if (ptoAvail >= r.daysRequested) return null;
    const vac = balances.find(b => b.personId === r.personId && b.bucket === 'vacation' && b.year === yr);
    const vacAvail = vac ? availableDays(vac) : 0;
    return { ptoAvail, vacAvail, canCover: vacAvail >= r.daysRequested };
  }

  // Deny-reason prompt state -- holds the request waiting on a reason, not just a boolean, so
  // the modal can show which request is about to be denied (see DenyReasonModal above).
  const [denyTarget, setDenyTarget] = useState(null);

  const kpiRow = div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
    card(div({ style: { padding: 14 } },
      // How approving works (approver guide, 2026-12-20) -- on the one label this tab always shows, empty or not.
      div({ style: { display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } },
        'Pending approvals', h(InfoIcon, { articleKey: 'timeoff_approving_guide' })),
      div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, pending.length),
      // A labelled link too (owner, 2026-12-20): the approver guide lives only on this tab, which only
      // approvers and Time Off admins can open, so nobody else sees it. A 14px "?" alone is hard to find on a phone.
      div({ 'data-approver-guide-link': '', style: { fontSize: 12, marginTop: 6 } },
        h(InfoIcon, { articleKey: 'timeoff_approving_guide', label: 'Open the approver guide' })))),
    card(div({ style: { padding: 14 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Off this week'),
      div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, offThisWeekCount))),
  );

  // Pending direct-report-proposed BALANCE changes (owner ask, 2026-12-06) -- only rendered at all
  // for an OM/DO-or-higher / Time Off Admin viewer, same reasoning as `landing` above. A separate
  // card, not folded into the time-off-REQUEST cards below: this is a different kind of decision
  // (granted/carried/adjusted days on a balance, not approve/deny a date range), reusing this tab's
  // own Avatar/card/IconButton patterns per this dispatch's explicit "don't invent a parallel UI
  // language" instruction.
  const balanceChangesSection = pendingBalanceChanges.length > 0 && card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
      div({ style: { fontSize: 13.5, fontWeight: 800 } }, 'Pending balance-change requests'),
      h(StatusPill, { label: String(pendingBalanceChanges.length), tone: 'warn' })),
    div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Proposed by a direct manager (GM+) for someone reporting to them -- these take effect only once you decide them.'),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, pendingBalanceChanges.map(r => {
      const who = profilesById[r.targetPersonId];
      const proposer = profilesById[r.proposerId];
      const changes = [];
      if (r.proposedGrantedDays != null) changes.push(`Granted → ${r.proposedGrantedDays}`);
      if (r.proposedCarriedInDays != null) changes.push(`Carried in → ${r.proposedCarriedInDays}`);
      if (r.proposedAdjustedDays != null) changes.push(`Adjustment → ${r.proposedAdjustedDays}`);
      return div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, border: '.5px solid var(--bdr)' } },
        div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
          h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role), size: 28 }),
          div({ style: { minWidth: 0 } },
            div({ style: { fontWeight: 700, fontSize: 12.5 } }, (who?.name || who?.email || r.targetPersonId) + ' · ' + (BUCKET_LABEL[r.bucket] || r.bucket) + ' ' + r.year),
            div({ style: { fontSize: 11.5, color: 'var(--text2)' } }, changes.join(' · ') || 'No numeric change given'),
            div({ style: { fontSize: 11, color: 'var(--text3)' } }, `Proposed by ${proposer?.name || proposer?.email || r.proposerId}` + (r.reason ? ` · ${r.reason}` : '')))),
        div({ style: { display: 'flex', gap: 8, flex: 'none' } },
          h(ToIconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: balanceBusyId === r.id, onClick: () => decideBalance(r.id, 'denied') }),
          h(ToIconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: balanceBusyId === r.id, onClick: () => decideBalance(r.id, 'approved') })));
    }))));

  const requestCard = r => {
      const who = profilesById[r.personId];
      const bl = blackoutInfo(r);
      const vil = vacationInLieuInfo(r);
      // Balance preview (owner, 2026-12-20): what approving takes off. Shown only when this viewer can see the
      // person's balance row for the request's year; nothing comes off until it is approved, hence "if approved".
      const prevBal = r.bucket !== 'unpaid' ? balances.find(b => b.personId === r.personId && b.bucket === r.bucket && Number(b.year) === Number(String(r.startDate).slice(0, 4))) : null;
      const prevBefore = prevBal ? availableDays(prevBal) : null;
      const isHighlighted = !!highlightRequestId && r.id === highlightRequestId;
      return card(div({
        ref: isHighlighted ? highlightRef : undefined,
        style: {
          padding: 14, display: 'flex', flexDirection: 'column', gap: 10,
          background: bl ? 'var(--surf2)' : undefined,
          border: isHighlighted ? '2px solid var(--accent)' : (bl ? '.5px solid var(--warn)' : undefined),
        },
      },
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
          btn({
            onClick: () => onOpenPerson && onOpenPerson(r.personId),
            style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
          },
            h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role) }),
            div(null,
              div({ style: { fontWeight: 700, fontSize: 13.5 } }, (who?.name || who?.email || NO_NAME) + ' · ' + (BUCKET_LABEL[r.bucket] || r.bucket)),
              requestStore(r),
              div({ style: { fontSize: 12, color: 'var(--text2)', marginTop: 2 } }, `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)} · ${fmtDaysCount(r.daysRequested, policies, r.bucket)}`),
              prevBefore != null && div({ style: { marginTop: 3 } }, h(BalancePreview, { before: prevBefore, after: prevBefore - (Number(r.daysRequested) || 0), days: r.daysRequested, bucket: r.bucket, policies, label: 'If approved', compact: true })),
              r.note && div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 4 } }, r.note),
            ),
          ),
          div({ style: { display: 'flex', gap: 10, flex: 'none', alignItems: 'center' } },
            h(ToIconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => setDenyTarget(r) }),
            !bl && h(ToIconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
          ),
        ),
        bl && Banner({ tone: 'warn' },
          `These dates are blacked out (${blackoutReasons(bl.conflicts)}). ` + (bl.canOverride ? 'You are allowed to override it.' : `You can deny this request, not approve it. ${blackoutWho(bl)}`) +
          (bl.others.length ? ` Also off those dates: ${bl.others.join(', ')}.` : '')),
        bl?.canOverride && !(vil && vil.canCover) && div({ style: { display: 'flex', justifyContent: 'flex-end' } },
          btn({ onClick: () => decide(r.id, 'approved'), disabled: busyId === r.id, 'data-blackout-override': r.id,
            style: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--warn)', color: '#000', fontWeight: 700, cursor: 'pointer', fontSize: 12 } }, 'Override & Approve')),
        // ptoAvail/vacAvail are each a specific bucket's figure regardless of r.bucket (this is
        // the vacation-in-lieu cross-bucket check), so each passes its OWN literal bucket id,
        // not r.bucket -- using r.bucket for both would format the vacation figure as if it were
        // PTO whenever the two buckets have different display units.
        vil && Banner({ tone: 'warn' },
          `PTO balance is insufficient: ${fmtDaysAmount(vil.ptoAvail, policies, 'pto')} available, ${fmtDaysCount(r.daysRequested, policies, r.bucket)} requested.` +
          (vil.canCover ? ` Vacation balance can cover it (${fmtDaysAmount(vil.vacAvail, policies, 'vacation')} available).` : ` Vacation balance can’t cover it either (${fmtDaysAmount(vil.vacAvail, policies, 'vacation')} available) -- approving will fail until a balance is adjusted.`)),
        vil && vil.canCover && (!bl || bl.canOverride) && div({ style: { display: 'flex', justifyContent: 'flex-end' } },
          btn({ onClick: () => decide(r.id, 'approved', null, 'vacation'), disabled: busyId === r.id,
              style: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--warn)', color: '#000', fontWeight: 700, cursor: 'pointer', fontSize: 12 } }, 'Approve w/ Vacation in lieu')),
      ), { key: r.id });
    };
  const othersSection = others.length > 0 && div({ 'data-overseen-requests': '', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
    btn({ type: 'button', onClick: () => setShowOverseen(v => !v), 'aria-expanded': othersOpen,
      style: { textAlign: 'left', background: 'none', border: 'none', padding: '4px 2px', fontSize: 13, fontWeight: 800, color: 'var(--text)', cursor: 'pointer' } },
      phLabel(othersOpen ? 'caret-down' : 'caret-right', `Waiting on another approver (${others.length})`)),
    othersOpen && div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'These went to someone else first. You oversee these people, so you can approve or deny them too.'),
    othersOpen && others.map(requestCard));

  // The button tapped in the approver's email: { act: 'approve'|'deny' } until decided, then { notice }. Held by
  // TimeOffPanel, because reloading the requests after a decision remounts this tab.
  const emailModal = (() => {
    if (!emailAction || !onEmailAction || !highlightRequestId) return null;
    const close = () => onEmailAction(null);
    if (emailAction.notice) return h(EmailDecisionModal, { notice: emailAction.notice, onClose: close });
    if (filterRouted && (!decidable || !overseen)) return null; // still asking the database what this viewer may decide
    const r = [...pending, ...others].find(x => x.id === highlightRequestId);
    if (!r) {
      const seen = requests.find(x => x.id === highlightRequestId);
      return h(EmailDecisionModal, { onClose: close, notice: seen && seen.status !== 'pending'
        ? `This request was already ${seen.status}. There is nothing left to do.`
        : 'This request is not waiting on you. It may already be decided or cancelled.' });
    }
    const who = profilesById[r.personId], name = who?.name || who?.email || 'The employee';
    const finish = async (status, reason) => {
      const res = await decide(r.id, status, reason);
      onEmailAction(res?.error ? null : { notice: `${status === 'approved' ? 'Approved' : 'Denied'}. ${name} has been told.` });
    };
    if (emailAction.act === 'deny') return h(DenyReasonModal, { request: r, who, busy: busyId === r.id, onCancel: close, onConfirm: reason => finish('denied', reason) });
    const bl = blackoutInfo(r);
    const needsReview = bl ? `These dates are blacked out (${blackoutReasons(bl.conflicts)}). ${bl.canOverride ? 'You are allowed to override it.' : blackoutWho(bl)}` : vacationInLieuInfo(r) ? 'Their PTO balance does not cover this request.' : null;
    return h(EmailDecisionModal, { request: r, who, policies, needsReview, busy: busyId === r.id, onClose: close, onApprove: () => finish('approved') });
  })();

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    emailModal,
    landing && showUpcoming && h(ToModal, { title: 'Coming up', subtitle: 'Approved and waiting, soonest first', onClose: () => setShowUpcoming(false) },
      h(React.Suspense, { fallback: div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…') },
        h(LazyUpcomingList, { requests, today: dKey(new Date()), nameOf: id => profilesById[id]?.name || profilesById[id]?.email || NO_NAME, storeOf: storeOrAbove,
          typeOf: b => BUCKET_LABEL[b] || b, colorOf: bucketColorOf, rangeOf: fmtSpan, onOpenPerson: id => { setShowUpcoming(false); onOpenPerson && onOpenPerson(id); } }))),
    landingSection,
    balanceChangesSection,
    kpiRow,
    !pending.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: 16 } }, 'Nothing waiting on your decision.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, pending.map(requestCard)),
    othersSection,
    denyTarget && h(DenyReasonModal, {
      request: denyTarget, who: profilesById[denyTarget.personId], busy: busyId === denyTarget.id,
      onCancel: () => setDenyTarget(null),
      onConfirm: async (reason) => { await decide(denyTarget.id, 'denied', reason); setDenyTarget(null); },
    }),
  );
}

// ============================================================================
// "My Team" -- a GM+ who is NOT a Time Off Admin PROPOSES a balance change for their own direct
// reports only (owner ask, 2026-12-06). A deliberately NARROWER surface than Users & Balances
// (which this viewer cannot see at all -- that screen is isAdmin-gated): `directReports` is
// already filtered to exactly this viewer's own reports (buildDirectReports, resolved one level
// up in TimeOffPanel), so there is nothing here to pick a wider audience from even by mistake.
// Submitting writes a PENDING time_off_balance_change_requests row only -- never touches the real
// balance (see src/lib/supabase.js's proposeBalanceChange / decideBalanceChangeRequest and
// schema-time-off-balance-change-requests-2026-12-06.sql).
// ============================================================================
// Balance changes are for Time Off admins only (owner, 2026-12-28: "no balance changes except admin right now"). Managers no longer propose
// them and OMs and above no longer decide them; the database enforces the same rule (schema-timeoff-balances-admin-only-2026-12-28.sql).
// Turning proposals back on takes this flag AND that rule.
export const BALANCE_PROPOSALS_ENABLED = false;
function ProposeBalanceChangeModal({ person, year, balances, onClose, onSaved }) {
  const vac = balances.find(b => b.personId === person.personId && b.bucket === 'vacation' && b.year === year);
  const pto = balances.find(b => b.personId === person.personId && b.bucket === 'pto' && b.year === year);
  const [vacGranted, setVacGranted] = useState(vac ? String(vac.grantedDays) : '');
  const [ptoGranted, setPtoGranted] = useState(pto ? String(pto.grantedDays) : '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  async function send() {
    if (!person.personId) { setMsg('This person has no account yet -- invite them from Sync Exceptions first.'); return; }
    const vacNum = vacGranted === '' ? null : Number(vacGranted);
    const ptoNum = ptoGranted === '' ? null : Number(ptoGranted);
    if (vacNum == null && ptoNum == null) { setMsg('Enter at least one proposed value.'); return; }
    setSaving(true); setMsg('');
    const calls = [];
    if (vacNum != null && vacNum !== (vac ? vac.grantedDays : null)) {
      calls.push(proposeBalanceChange({ targetPersonId: person.personId, loc: person.loc, bucket: 'vacation', year, proposedGrantedDays: vacNum, reason }));
    }
    if (ptoNum != null && ptoNum !== (pto ? pto.grantedDays : null)) {
      calls.push(proposeBalanceChange({ targetPersonId: person.personId, loc: person.loc, bucket: 'pto', year, proposedGrantedDays: ptoNum, reason }));
    }
    if (!calls.length) { setSaving(false); setMsg('Nothing changed from the current value.'); return; }
    const results = await Promise.all(calls);
    setSaving(false);
    const err = results.find(r => r?.error);
    if (err) { setMsg('Could not submit: ' + err.error); return; }
    onSaved();
    onClose();
  }

  return h(ToModal, { title: `Propose a balance change for ${person.name}`, subtitle: 'Goes to an OM/DO (or higher) for approval -- nothing changes until they decide it', onClose },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, `Vacation days granted, ${year} (today: ${vac ? vac.grantedDays : '—'})`),
        h('input', { type: 'number', value: vacGranted, onChange: e => setVacGranted(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, `PTO days granted, ${year} (today: ${pto ? pto.grantedDays : '—'})`),
        h('input', { type: 'number', value: ptoGranted, onChange: e => setPtoGranted(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Reason'),
        h('textarea', { value: reason, onChange: e => setReason(e.target.value), rows: 2,
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' } })),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--text2)' } }, msg),
      div({ style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
        btn({ onClick: onClose, style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontWeight: 700 } }, 'Cancel'),
        btn({ onClick: send, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Submitting…' : 'Submit for approval')),
    ),
  );
}

export function TeamBalancesTab({ me, directReports = [], balances = [], myProposals = [], policies, onChanged }) {
  const [proposing, setProposing] = useState(null);
  const year = YEAR();

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div(null, h(Eyebrow, null, 'Your direct reports'), h(PageTitle, null, 'My Team')),
    div({ style: { fontSize: 12, color: 'var(--text3)' } },
      BALANCE_PROPOSALS_ENABLED ? 'Propose a vacation/PTO balance adjustment for someone who reports to you. It needs OM/DO (or higher) approval before it takes effect.'
        : 'Vacation and PTO left for the people who report to you. Only a Time Off admin can change a balance.'),
    !directReports.length
      ? card(div({ style: { padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Nobody resolves as reporting to you yet.'))
      : card(div(null, directReports.map((p, idx) => {
          const vac = balances.find(b => b.personId === p.personId && b.bucket === 'vacation' && b.year === year);
          const pto = balances.find(b => b.personId === p.personId && b.bucket === 'pto' && b.year === year);
          const mine = myProposals.filter(r => r.targetPersonId === p.personId && r.status === 'pending');
          return div({ key: p.key, style: {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
            borderBottom: idx < directReports.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
              h(Avatar, { name: p.name, color: roleColor(p.role) }),
              div({ style: { minWidth: 0 } },
                div({ style: { fontWeight: 700, fontSize: 12.5 } }, p.name),
                div({ style: { fontSize: 11, color: 'var(--text3)' } },
                  `Vacation: ${vac ? fmtDaysAmount(availableDays(vac), policies, 'vacation') : '—'} · PTO: ${pto ? fmtDaysAmount(availableDays(pto), policies, 'pto') : '—'}`),
                mine.length > 0 && div({ style: { fontSize: 11, color: 'var(--warn)', marginTop: 2 } }, `${mine.length} proposal${mine.length === 1 ? '' : 's'} awaiting approval`))),
            BALANCE_PROPOSALS_ENABLED && p.personId && btn({ onClick: () => setProposing(p),
              style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontSize: 11.5, whiteSpace: 'nowrap' } },
              'Propose adjustment'));
        }))),
    proposing && h(ProposeBalanceChangeModal, { person: proposing, year, balances, onClose: () => setProposing(null), onSaved: onChanged }),
  );
}

// ============================================================================
// My People (owner ask, live, 2026-12-09 -- follow-up to the force-relogin hierarchy widening).
// Owner's exact words: "Approvers will need to be able to manage and see their team. So either
// create a different door or way for them to do that or let's open it up to them as is but
// restrict other functions of it from the users tab as is. I just want them to see their people
// and be able to reset login if needed. No add or remove abilities for them."
//
// Chose "a different door": a small, dedicated, read-mostly component, NOT a restricted mode
// bolted onto AdminUsersTab. Reasoning: AdminUsersTab is already one of the largest components in
// this file and wires a dozen admin-only mutations (Invite, Make admin, Role & Stores, Adjust
// balances, Bulk Import, Link LifeLenz identity...) through props/handlers this viewer must never
// reach. Threading a `restricted` prop through all of those conditionals would mean every FUTURE
// edit to that component has to remember to keep respecting it -- one missed conditional and a
// hierarchy-only approver gets an admin action back. A component that simply never imports or
// wires those handlers at all is a STRUCTURAL guarantee instead of a conditional this file has to
// keep re-verifying: there is no "other function" here to accidentally leave reachable, because
// none is ever wired in the first place.
//
// `roster` is expected to already be filtered to exactly this viewer's own hierarchy
// (rosterUnderHierarchy(), engine/time-off.js -- the SAME predicate, callerOverseesForTarget(),
// that gates the one action this component offers) -- this component does no filtering of its
// own, so "who shows up here" is defined in exactly one place, never two that could drift.
//
// Deliberately NO `lastLogins` prop/column: that map comes from an admin-only Edge Function
// (supabase/functions/time-off-last-logins/index.ts) that 403s a non-admin caller server-side
// regardless of anything this component does, so there would be nothing real to show even if
// wired up. Deliberately no onOpenPerson/PersonDrilldownModal wiring either -- that modal surfaces
// balance figures and a decide-request action; "view + reset-login only" stays literal.
export function MyPeopleTab({ roster = [] }) {
  const [busyKey, setBusyKey] = useState(null);
  const [msg, setMsg] = useState({});

  // Same confirm → RPC → inline message shape as AdminUsersTab's own forceRelogin() (the two
  // deliberately read the same, since this is the identical action, only reached by a different
  // population of caller) -- see that function's own comment for why adminForceRelogin() itself
  // is the real security boundary (admin_force_relogin()'s server-side check), not this gate.
  async function forceRelogin(row) {
    if (!row.personId) return;
    if (typeof window !== 'undefined' && window.confirm &&
        !window.confirm(`Require ${row.name} to sign in fresh the next time the app loads? Their current session will be rejected on next load -- this is a one-time nudge, not an ongoing restriction.`)) return;
    setBusyKey(row.key); setMsg(m => ({ ...m, [row.key]: '' }));
    const { error } = await adminForceRelogin(row.personId);
    setBusyKey(null);
    setMsg(m => ({ ...m, [row.key]: error ? `Could not force: ${error}` : 'Will require fresh sign-in on next load.' }));
  }

  // Pulled out of the return expression as its own small function -- the row itself is the only
  // thing that varies per person, and keeping it named/flat here is far less error-prone than one
  // giant deeply-nested call expression for a row this shaped (info block + actions block).
  function renderRow(row, idx) {
    const info = div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
      h(Avatar, { name: row.name, color: roleColor(row.role) }),
      div({ style: { minWidth: 0 } },
        div({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name),
        div({ style: { fontSize: 11, color: 'var(--text3)' } }, (row.loc ? sName(row.loc) : 'District/patch') + ' · ' + rosterTierOf(row)),
        msg[row.key] && div({ style: { fontSize: 11, color: msg[row.key].startsWith('Could not') ? 'var(--crit)' : 'var(--good)', marginTop: 2 } }, msg[row.key]),
      ),
    );
    // Deliberately the ONLY action in this whole tab -- no Invite, no Make admin, no Role &
    // Stores, no Adjust, no remove/delete. Nothing else is ever wired into this component at all
    // (see this component's own header comment).
    const actions = div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h(StatusPill, row.personId ? { label: 'Active', tone: 'good' } : { label: 'No login yet', tone: 'muted' }),
      row.personId && btn({
        onClick: () => forceRelogin(row), disabled: busyKey === row.key,
        title: 'Reject their current session and require a fresh sign-in next time the app loads -- a one-time nudge, not an ongoing restriction',
        style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 11.5, whiteSpace: 'nowrap', opacity: busyKey === row.key ? .6 : 1 },
      }, busyKey === row.key ? 'Forcing…' : 'Force fresh login'),
    );
    return div({ key: row.key, style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
      borderBottom: idx < roster.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
    } }, info, actions);
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div(null, h(Eyebrow, null, 'Your reporting hierarchy'), h(PageTitle, null, 'My People')),
    div({ style: { fontSize: 12, color: 'var(--text3)' } },
      'Everyone under your hierarchy -- view only. The one action available here is requiring a fresh sign-in.'),
    !roster.length
      ? card(div({ style: { padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Nobody resolves as under your hierarchy yet.'))
      : card(div(null, roster.map(renderRow))),
  );
}

// ============================================================================
// Team Calendar (2026-12-06) -- month grid over the SAME `requests`/`blackouts` state every other
// tab already loads (teamCalendarMonth, src/engine/time-off.js -- see its header for why this
// never widens who sees what). Mirrors the mockup's Calendar.dc.html: a month grid color-coded by
// bucket, a banner for any blackout window active right now, click a day to see who's covered by
// it -- and from there, click a name to open that person's own drill-down (onOpenPerson, shared
// with Admin Users & Balances and Approvals -- see PersonDrilldownModal below), or decide a
// pending request without leaving the calendar (reuses the SAME decideTimeOffRequest the
// Approvals tab calls -- onDecided is wired to it one level up, in TimeOffPanel).
// ============================================================================
// "Jan 4" or "Jan 4 – Jan 8": the dates alone, for a coworker's approved days in the team view.
const fmtSpan = r => r.startDate === r.endDate ? fmtDate(r.startDate) : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`;
// Short display form for a calendar-pill name: "You" for the signed-in viewer's own time off,
// else first name + last initial (owner-specified exactly, 2026-12-06 calendar rebuild) -- never
// a full name, which would crowd a day cell with more than one or two people off.
function calendarPillName(me, personId, who) {
  if (personId === me?.id) return 'You';
  const full = (who?.name || who?.email || '?').trim();
  const parts = full.split(/\s+/);
  if (parts.length < 2) return parts[0] || '?';
  const last = parts[parts.length - 1];
  return `${parts[0]} ${last[0] ? last[0].toUpperCase() + '.' : ''}`;
}
// Diagonal-hatch swatch for a blackout/store-closed day or legend entry -- a repeating gradient
// over this panel's own forced-light `var(--bdr)` token (never a literal gray), matching the
// mockup's light-gray-stripe treatment.
const HATCH_BG = 'repeating-linear-gradient(45deg, var(--bdr) 0, var(--bdr) 6px, transparent 6px, transparent 12px)';
// Heuristic for "the store itself is closed" vs. "a blackout period that still shows real
// approved time off on top" (mockup distinction, 2026-12-06): reads the blackout row's OWN
// `reason` text for "closed"/"holiday" rather than standing up a second, parallel holiday
// calendar this app doesn't otherwise have -- honest about being a text heuristic on real admin-
// entered data, not a fabricated signal.
const STORE_CLOSED_RE = /closed|holiday/i;
const blackoutRange = b => b.startDate === b.endDate ? fmtDate(b.startDate) : `${fmtDate(b.startDate)} – ${fmtDate(b.endDate)}`;

export function TeamCalendarTab({ me, requests, blackouts, profilesById, onOpenPerson, onDecided, mayDecide = () => true }) {
  const today = new Date();
  const [viewY, setViewY] = useState(today.getFullYear());
  const [viewM, setViewM] = useState(today.getMonth() + 1); // 1-12
  const [selectedDk, setSelectedDk] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [conflictInfoOpen, setConflictInfoOpen] = useState(false);

  const month = useMemo(() => teamCalendarMonth({ year: viewY, month: viewM, requests, blackouts }), [viewY, viewM, requests, blackouts]);
  const todayDk = dKey(today);
  const monthLabel = new Date(viewY, viewM - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const scopeLabel = singleRealLoc(me?.accessible_locs) ? sName(unpadLoc(singleRealLoc(me.accessible_locs))) : (isNoStoresScope(me?.accessible_locs) ? 'No stores assigned yet' : 'All locations you can see');

  // Leading/trailing overflow days from the adjacent months -- the engine (teamCalendarMonth)
  // only returns real cells for the viewed month; the mockup wants the grayed, non-interactive
  // day NUMBERS from the prior/next month filling out the grid to full weeks, computed here with
  // plain Date math rather than widening the (already-tested) engine function's own contract.
  const totalCells = Math.ceil((month.firstDOW + month.cells.length) / 7) * 7;
  const trailingCount = totalCells - month.firstDOW - month.cells.length;
  const leadingOverflow = Array.from({ length: month.firstDOW }, (_, i) =>
    new Date(viewY, viewM - 1, 1 - (month.firstDOW - i)).getDate());
  const trailingOverflow = Array.from({ length: trailingCount }, (_, i) =>
    new Date(viewY, viewM, i + 1).getDate());

  // Legend -- the real bucket ids actually in use (not a hardcoded Vacation/PTO pair); falls
  // back to the two standard buckets only when there is no real request anywhere yet to read a
  // type from.
  const presentBuckets = useMemo(() => {
    const present = new Set(requests.map(r => r.bucket).filter(Boolean));
    if (!present.size) { present.add('vacation'); present.add('pto'); }
    return Object.keys(BUCKET_LABEL).filter(id => present.has(id));
  }, [requests]);

  // Any blackout window that overlaps the VISIBLE month (not just "active today") -- drives the
  // bottom warning banner. The engine's own per-day `cell.blackouts` already tells us which
  // specific days are hatched; this is the whole-window view for the banner's date range.
  const monthStartDk = `${viewY}-${String(viewM).padStart(2, '0')}-01`;
  const monthEndDk = `${viewY}-${String(viewM).padStart(2, '0')}-${String(month.daysInMonth).padStart(2, '0')}`;
  const monthBlackouts = useMemo(() => blackouts
    .filter(b => b.startDate <= monthEndDk && b.endDate >= monthStartDk)
    .sort((a, b) => a.startDate.localeCompare(b.startDate)), [blackouts, monthStartDk, monthEndDk]);

  function navMonth(delta) {
    let m = viewM + delta, y = viewY;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setViewM(m); setViewY(y);
  }

  async function decide(id, status, comment) {
    setBusyId(id);
    await onDecided(id, status, comment);
    setBusyId(null);
  }
  const [denyTarget, setDenyTarget] = useState(null);

  const navBtnStyle = { width: 32, height: 32, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', cursor: 'pointer', fontSize: 14, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 };
  const selectedCell = selectedDk != null ? month.cells.find(c => c.dk === selectedDk) : null;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' } },
      div(null,
        div({ style: { fontSize: 28, fontWeight: 900, letterSpacing: '-0.02em' } }, monthLabel),
        div({ style: { fontSize: 13.5, color: 'var(--text2)', marginTop: 2 } }, scopeLabel)),
      div({ style: { display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--text2)', fontWeight: 600, alignItems: 'center' } },
        presentBuckets.map(id => div({ key: id, style: { display: 'flex', alignItems: 'center', gap: 6 } },
          span({ style: { width: 10, height: 10, borderRadius: '50%', background: bucketColorOf(id), display: 'inline-block' } }), BUCKET_LABEL[id])),
        div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
          span({ style: { width: 14, height: 10, borderRadius: 2, backgroundImage: HATCH_BG, backgroundSize: '12px 12px', border: '.5px solid var(--bdr2)', display: 'inline-block' } }), 'Blackout'),
        // Pending/Approved legend (owner ask, 2026-12-06: "something clear to differentiate on
        // the calendar whether a request is pending or approved") -- a solid pill always meant
        // "approved" here, but a pending request rendered identically, with no way to tell them
        // apart without clicking into the day. Two swatches here teach the idiom; the grid itself
        // (below) carries it on every pill.
        div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
          span({ style: { ...calPillStyle('var(--text2)', false), padding: '1px 3px' } }, h(Ph, { name: 'check', size: 9 })), 'Approved'),
        div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
          span({ style: { width: 18, height: 13, borderRadius: 4, border: '1.5px dashed var(--text2)', background: 'var(--surf)', display: 'inline-block' } }), 'Pending'),
      ),
    ),
    card(div({ style: { padding: 18 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 } },
        btn({ onClick: () => navMonth(-1), style: navBtnStyle, 'aria-label': 'Previous month' }, h(Ph, { name: 'caret-left', size: 'md' })),
        div({ style: { fontWeight: 800, fontSize: 14, color: 'var(--text2)' } }, monthLabel),
        btn({ onClick: () => navMonth(1), style: navBtnStyle, 'aria-label': 'Next month' }, h(Ph, { name: 'caret-right', size: 'md' })),
      ),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 6, marginBottom: 6 } },
        DOW_LABELS_3.map((l, i) => div({ key: i, style: { textAlign: 'center', fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', padding: '2px 0', letterSpacing: '.04em' } }, l))),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 6 } },
        ...leadingOverflow.map((d, i) => div({ key: 'lead' + i, style: { minHeight: 72, borderRadius: 8, padding: 6, color: 'var(--text3)', fontSize: 11, fontWeight: 600, opacity: .45 } }, d)),
        ...month.cells.map(cell => {
          const isToday = cell.dk === todayDk;
          const hasBlackout = cell.blackouts.length > 0;
          const storeClosed = cell.blackouts.some(b => STORE_CLOSED_RE.test(b.reason || ''));
          const seen = new Set(), uniqPeople = [];
          for (const r of cell.people) { if (!seen.has(r.personId)) { seen.add(r.personId); uniqPeople.push(r); } }
          return btn({
            key: cell.dk, onClick: () => setSelectedDk(cell.dk), type: 'button',
            style: {
              minHeight: 72, borderRadius: 8, padding: 6, cursor: 'pointer', textAlign: 'left',
              border: isToday ? '1.5px solid var(--accent,#f5bc00)' : hasBlackout ? '.5px solid var(--crit)' : '.5px solid var(--bdr)',
              background: hasBlackout ? 'var(--surf)' : 'var(--surf)',
              backgroundImage: hasBlackout ? HATCH_BG : 'none', backgroundSize: '12px 12px',
              display: 'flex', flexDirection: 'column', gap: 3, overflow: 'hidden',
            },
          },
            div({ style: { fontSize: 12, fontWeight: 800, color: isToday ? 'var(--accent,#f5bc00)' : 'var(--text)' } }, cell.day),
            storeClosed && div({ style: { fontSize: 9.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Store closed'),
            !storeClosed && cell.blackouts.slice(0, 2).map(b => div({ key: b.id, 'data-day-blackout': '', style: { fontSize: 9.5, fontWeight: 700, color: 'var(--crit)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              b.loc && !singleRealLoc(me?.accessible_locs) ? sName(unpadLoc(b.loc)) : (b.reason || 'Blackout'))),
            div({ style: { display: 'flex', flexDirection: 'column', gap: 2 } },
              // Pending vs approved (owner ask, 2026-12-06) -- an approved request keeps the
              // original solid, filled pill; a pending one swaps to a dashed outline in the same
              // bucket color with the fill dropped, so status reads at a glance on the grid
              // itself, not just after clicking into the day (where StatusPill already said so).
              uniqPeople.slice(0, 3).map(r => h(CalPill, { key: r.id, request: r,
                label: `${calendarPillName(me, r.personId, profilesById[r.personId])}${r.loc ? ' · ' + sName(unpadLoc(r.loc)) : ''}` })),
              uniqPeople.length > 3 && span({ style: { fontSize: 9.5, color: 'var(--text3)', fontWeight: 700 } }, `+${uniqPeople.length - 3} more`)),
          );
        }),
        ...trailingOverflow.map((d, i) => div({ key: 'trail' + i, style: { minHeight: 72, borderRadius: 8, padding: 6, color: 'var(--text3)', fontSize: 11, fontWeight: 600, opacity: .45 } }, d)),
      ),
    )),
    monthBlackouts.length > 0 && div({ style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
      padding: '12px 16px', borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--warn)',
    } },
      span({ style: { fontSize: 12.5, color: 'var(--text)' } },
        h(Ph, { name: 'warning', size: 'md', style: { color: 'var(--warn)' } }), ' ', h('b', null, 'Blackout dates this month'),
        // Each window names its store (2026-12-30): store-specific dates are preloaded, so someone covering several stores has to see whose they are.
        monthBlackouts.map(b => div({ key: b.id, 'data-month-blackout': '', style: { marginTop: 3 } },
          `${blackoutRange(b)}: ${b.reason || 'Restricted period'} · ${b.loc ? sName(unpadLoc(b.loc)) : 'All stores'}`))),
      btn({ onClick: () => setConflictInfoOpen(true), type: 'button',
        style: { fontSize: 12.5, fontWeight: 700, color: 'var(--warn)', background: 'none', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap' } },
        phLabel('arrow-right', 'How conflicts get resolved', { trailing: true }))),
    conflictInfoOpen && h(ToModal, { title: 'How blackout conflicts get resolved', onClose: () => setConflictInfoOpen(false) },
      div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, color: 'var(--text2)', lineHeight: 1.6 } },
        div(null, 'Time off can\'t be requested, approved or recorded on a blackout date. Time Off admins set the dates in Settings > Blackout Dates.'),
        div(null, 'Each blackout can allow overrides, for the exact people picked on it. Then a request can still be sent, and only those people can approve it. Any approver can deny it.'),
        div(null, 'A request sent before a blackout was added stays on the approver\'s list with a note saying who can approve it.'),
      )),
    selectedCell && h(ToModal, {
      // Same UTC-vs-local-format bug as fmtDate() above, same fix -- timeZone:'UTC' pins the
      // rendered weekday/date to the clicked cell's real date key, not the viewer's local zone.
      title: new Date(selectedCell.dk + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
      subtitle: selectedCell.people.length ? `${selectedCell.people.length} request${selectedCell.people.length === 1 ? '' : 's'} cover this date` : 'No requests cover this date',
      onClose: () => setSelectedDk(null),
    },
      div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        selectedCell.blackouts.map(b => div({ key: b.id }, Banner({ tone: 'crit' },
          `Blackout: ${b.reason || 'restricted period'} · ${b.loc ? sName(unpadLoc(b.loc)) : 'org-wide'}`))),
        !selectedCell.people.length && div({ style: { fontSize: 12, color: 'var(--text3)', padding: '8px 0' } }, 'Nobody is off this date.'),
        selectedCell.people.map(r => {
          const who = profilesById[r.personId];
          const canDecide = r.status === 'pending' && r.personId !== me?.id && mayDecide(r);
          return div({ key: r.id }, card(div({ style: { padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 } },
            btn({
              onClick: () => onOpenPerson && onOpenPerson(r.personId),
              style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
            },
              h(Avatar, { name: who?.name || who?.email || '?', color: roleColor(who?.role) }),
              div(null,
                div({ style: { fontWeight: 700, fontSize: 12.5 } }, who?.name || who?.email || NO_NAME),
                div({ style: { fontSize: 11, color: 'var(--text3)' } }, r.bucket ? `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}` : fmtSpan(r))),
            ),
            div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
              h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
              canDecide && h(ToIconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => setDenyTarget(r) }),
              canDecide && (blackoutOverrideInfo({ request: r, blackouts, myId: me?.id })?.canOverride ?? true) && h(ToIconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
            ),
          )));
        }),
      ),
    ),
    denyTarget && h(DenyReasonModal, {
      request: denyTarget, who: profilesById[denyTarget.personId], busy: busyId === denyTarget.id,
      onCancel: () => setDenyTarget(null),
      onConfirm: async (reason) => { await decide(denyTarget.id, 'denied', reason); setDenyTarget(null); },
    }),
  );
}

// ============================================================================
// Person drill-down (2026-12-06) -- the ONE shared modal every "click a name" affordance in this
// panel opens (Admin > Users & Balances roster rows, Admin > Sync Exceptions rows, Approvals
// request rows, Team Calendar day cells) -- not three ad-hoc popups. Balance and request-history
// are read straight off `balances`/`requests`, the SAME state the rest of this panel already
// loaded under RLS (schema-time-off.sql: "self or overseer read" on both tables) -- if this
// viewer's RLS didn't return a row for this person, it simply isn't in those arrays and nothing
// renders for it here either. This modal adds NO new query and loosens NO existing check; it only
// reformats what the viewer's own RLS-scoped state already contains.
//
// Account status / sync history (owner ask: "for an admin viewer only") is gated explicitly by
// `isAdmin` here, on top of that -- `accountStatus`/`statusChanges` happen to already be loaded
// for every viewer (statusChanges is null unless the viewer IS an admin -- see TimeOffPanel's
// loadAll), but this modal deliberately never surfaces that section to a non-admin regardless,
// per CLAUDE.md's "Employee NAME visibility..." rule drawing the line at sensitive status/sync
// data rather than at names themselves.
// ============================================================================
// Edit controls on the person card (owner, 2026-12-19: "when i click on a name in the user list ... no editing
// abilities"). Admin-only. A staged invite edits its name, home store and staged allotments (applied at first
// sign-in); a person with an account edits this year's granted vacation/PTO/holiday, same as the row's Adjust.
export function PersonCardEditor({ person, balances = [], onSaved }) {
  const year = defaultEligibilityYear();
  const staged = !!person.staged;
  const sg = person.stagedGrant || {};
  const bal = bucket => balances.find(b => b.personId === person.personId && b.bucket === bucket && b.year === year);
  const str = v => v == null ? '' : String(v);
  const [f, setF] = useState(() => staged
    ? { name: person.name === person.email ? '' : (person.name || ''), email: person.email || '', home: person.loc || '', jobCode: person.jobTitleCode || '', vacation: str(sg.vacation), pto: str(sg.pto), holiday: str(sg.holiday) }
    : { vacation: str(bal('vacation')?.grantedDays), pto: str(bal('pto')?.grantedDays), holiday: str(bal('holiday')?.grantedDays) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const grantYear = staged ? (sg.year || year + 1) : year;
  async function save() {
    setBusy(true); setMsg(null);
    let err = null;
    if (staged) {
      // Email first: the invite is keyed by it, so the rest of the save targets the new address.
      let email = person.email;
      const newEmail = String(f.email || '').trim().toLowerCase();
      if (newEmail && newEmail !== String(person.email || '').toLowerCase()) {
        const problem = inviteEmailProblem(newEmail);
        if (problem) { setBusy(false); setMsg({ ok: false, text: `Could not save: ${problem}` }); return; }
        const moved = await changePendingInviteEmail(person.email, newEmail);
        if (moved?.error) { setBusy(false); setMsg({ ok: false, text: `Could not save: ${moved.error}` }); return; }
        email = newEmail;
      }
      const jobChanged = (f.jobCode || '') !== (person.jobTitleCode || '');
      const res = await updatePendingInviteStaging(email, { name: f.name, stagedLoc: f.home, grantYear, vacation: f.vacation, pto: f.pto, holiday: f.holiday,
        ...(jobChanged ? { jobCode: f.jobCode, role: roleForStagedJobCode(f.jobCode, person.role) } : {}) });
      err = res?.error || null;
    } else {
      const writes = ['vacation', 'pto', 'holiday']
        .filter(b => String(f[b] ?? '').trim() !== '' || bal(b))
        .map(b => saveTimeOffBalance({ personId: person.personId, loc: person.loc, bucket: b, year, grantedDays: Number(f[b]) || 0 }));
      const results = await Promise.all(writes);
      err = (results.find(r => r && r.error) || {}).error || null;
    }
    setBusy(false);
    if (err) { setMsg({ ok: false, text: `Could not save: ${err}` }); return; }
    setMsg({ ok: true, text: 'Saved.' });
    onSaved && onSaved();
  }
  const inputStyle = { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12 };
  const field = (label, el) => h('label', { style: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em', minWidth: 0 } }, label, el);
  const num = key => h('input', { type: 'number', min: 0, step: 0.5, value: f[key], 'aria-label': key, onChange: e => setF({ ...f, [key]: e.target.value }), style: inputStyle });
  return div({ 'data-person-editor': person.key || person.personId || person.email, style: { display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 10, border: '.5px solid var(--bdr)', background: 'var(--surf2)' } },
    div({ style: { fontSize: 13, fontWeight: 700 } }, staged ? `Edit staged setup · ${grantYear} allotment` : `Edit ${year} balances`),
    staged && div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 } },
      field('Name', h('input', { type: 'text', value: f.name, placeholder: person.email, 'aria-label': 'Name', onChange: e => setF({ ...f, name: e.target.value }), style: inputStyle })),
      field('Invite email', h('input', { type: 'email', value: f.email, 'aria-label': 'Invite email', onChange: e => setF({ ...f, email: e.target.value }), style: inputStyle })),
      field('Home store', h('select', { value: f.home, 'aria-label': 'Home store', onChange: e => setF({ ...f, home: e.target.value }), style: inputStyle },
        h('option', { value: '' }, 'Choose…'),
        h('option', { value: OFFICE_LOC }, 'Office'),
        timeOffLocs().map(l => h('option', { key: l, value: l }, sName(l))))),
      field('Job title', h('select', { value: f.jobCode, 'aria-label': 'Job title', onChange: e => setF({ ...f, jobCode: e.target.value }), style: inputStyle },
        h('option', { value: '' }, 'No job title'),
        Object.keys(GRANT_TABLE_BY_JOB_CODE).sort().map(c => h('option', { key: c, value: c }, `${resolveJobTitleByCode(c) || GRANT_TABLE_BY_JOB_CODE[c].label} (${c})`))))),
    staged && f.jobCode && GRANT_TABLE_BY_JOB_CODE[f.jobCode] && (() => {
      const g = GRANT_TABLE_BY_JOB_CODE[f.jobCode];
      const vac = (g.vacationSchedule || []).map(v => `${v.weeks} wk${v.weeks === 1 ? '' : 's'} after ${v.afterYears} yr${v.afterYears === 1 ? '' : 's'}`).join(', then ');
      return div({ 'data-job-guide': '', style: { fontSize: 11, color: 'var(--text3)' } },
        `Benefit guide for this title: vacation ${vac} · ${g.ptoDaysPerYear} PTO · ${g.holidaysPerYear || 0} holidays. Changing the title does not change the numbers below; set them to match.`);
    })(),
    !staged && div({ style: { fontSize: 11, color: 'var(--text3)' } },
      `Job title: ${resolveJobTitleByCode(person.jobTitleCode) || 'not on file'}. For people with an account it comes from LifeLenz and updates nightly.`),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 } },
      field('Vacation days', num('vacation')), field('PTO days', num('pto')), field('Holiday days', num('holiday'))),
    staged && div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'These become their real balances the first time they sign in.'),
    div({ style: { display: 'flex', alignItems: 'center', gap: 10 } },
      btn({ onClick: save, disabled: busy, style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: busy ? .6 : 1 } }, busy ? 'Saving…' : 'Save'),
      msg && span({ style: { fontSize: 11.5, color: msg.ok ? 'var(--good)' : 'var(--crit)' } }, msg.text)));
}

// "3.0 taken · 9.0 scheduled (Jul 6 – Jul 16)" under a balance (owner, 2026-12-21). Nothing when both are zero.
export function TakenScheduledLine({ balance, requests = [], policies, maxDates = 3 }) {
  const ts = takenScheduledSplit({ balance, requests });
  if (!(ts.taken > 0 || ts.scheduled > 0)) return null;
  const dates = ts.entries.slice(0, maxDates).map(e => e.startDate === e.endDate ? fmtDate(e.startDate) : `${fmtDate(e.startDate)} – ${fmtDate(e.endDate)}`);
  return div({ 'data-taken-scheduled': balance.bucket, style: { fontSize: 11.5, color: 'var(--text2)', marginTop: 3 } },
    `${toDisplayAmount(ts.taken, policies, balance.bucket).toFixed(1)} taken · ${toDisplayAmount(ts.scheduled, policies, balance.bucket).toFixed(1)} scheduled`
    + (dates.length ? ` (${dates.join(', ')}${ts.entries.length > maxDates ? ', …' : ''})` : ''));
}

// What crew see when they tap a coworker (owner, 2026-12-23): the name and approved days off.
export function TeammateCard({ person, requests = [], onClose }) {
  const today = dKey(new Date());
  const days = requests.filter(r => r.personId === person.personId && r.status === 'approved' && r.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  return h(ToModal, { title: person.name, icon: h(Avatar, { name: person.name, color: roleColor(null) }), onClose },
    div({ 'data-teammate-card': true, style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { fontSize: 13, fontWeight: 700 } }, 'Approved time off'),
      !days.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No approved time off coming up.')
        : days.map(r => div({ key: r.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
          h(DateChip, { iso: r.startDate }), span({ style: { fontWeight: 700, fontSize: 12 } }, fmtSpan(r))))));
}

export function PersonDrilldownModal({ person, me, isAdmin, balances, requests, accountStatus, statusChanges, staffAssignments = [], roster = [], policies, onClose, onDecide, onPersonSaved, mayDecide = () => true, teamView = false, pendingInvites = [], blackouts = [] }) {
  const [busyId, setBusyId] = useState(null);
  if (!person) return null;
  if (teamView) return h(TeammateCard, { person, requests, onClose });
  const year = YEAR();
  const vacBal = person.personId ? balances.find(b => b.personId === person.personId && b.bucket === 'vacation' && b.year === year) : null;
  const ptoBal = person.personId ? balances.find(b => b.personId === person.personId && b.bucket === 'pto' && b.year === year) : null;
  const history = person.personId ? requests.filter(r => r.personId === person.personId).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')) : [];
  const myStatus = person.personId ? accountStatus.find(s => s.personId === person.personId) : null;

  // Job title / location / reporting hierarchy (owner ask, 2026-12-06: "this needs to be more
  // clear as well. add job title and location and hierarchy for reporting") -- the header used to
  // show only `roleLabelOf(person.role)`, which renders as a bare "—" for anyone with no Time Off
  // account yet (role is null there), even though their real LifeLenz job title is on hand the
  // whole time (jobTitleCode, already resolved elsewhere in this file -- see line ~1963's same
  // resolveJobTitleByCode call). Falls back to the job title instead of a dash; "No title on
  // file" only when neither is known.
  const jobTitle = resolveJobTitleByCode(person.jobTitleCode);
  const titleText = person.role ? (isExemptOwner(person) && person.positionTag) || roleLabelOf(person.role) : (jobTitle || 'No title on file');
  // Reporting chain -- walks UP from this person's store through staff_assignments (the live org
  // graph every Approvals/oversight check already reads), same mechanism whoOversees() always
  // was, just never surfaced in this modal before. A cyclic or malformed graph throws
  // AssignmentCycleError (assignment-graph.js) -- caught here so a bad row elsewhere in the org
  // chart degrades this one section quietly rather than crashing the whole modal.
  // Store people: GM -> supervisor -> OM -> DO from the org maps (reportingChainForStore). Falls
  // back to the staff_assignments walk when the maps know nothing about the store.
  let reportChain = person.loc ? reportingChainForStore(person.loc, roster, { excludeName: person.name }) : [];
  if (person.loc && !reportChain.length) {
    try { reportChain = whoOversees(person.loc, new Date(), staffAssignments); } catch { reportChain = []; }
  }

  async function decide(id, status, comment) {
    setBusyId(id);
    await onDecide(id, status, comment);
    setBusyId(null);
  }
  const [denyTarget, setDenyTarget] = useState(null);

  return h(React.Fragment, null, h(ToModal, {
    title: person.name, subtitle: `${titleText}${person.loc ? ' · ' + sName(person.loc) : ''}`,
    icon: h(Avatar, { name: person.name, color: roleColor(person.role) }), onClose,
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      !person.personId && div({ style: { fontSize: 12, color: 'var(--text3)' } },
        person.staged ? (person.invitedAt ? 'Staged -- invite sent, not signed in yet.' : 'Staged -- not invited yet.')
          : 'No Time Off account yet' + (person.lifelenzStatus ? ` -- LifeLenz shows them ${person.lifelenzStatus}.` : '.')),
      isAdmin && (person.personId || person.staged) && h(PersonCardEditor, { key: person.key || person.personId, person, balances, onSaved: onPersonSaved }),
      (jobTitle || person.loc || reportChain.length > 0 || person.preferredEmail || person.email) && div({ style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--text2)' } },
        jobTitle && div(null, h('b', null, 'Job title: '), jobTitle),
        person.loc && div(null, h('b', null, 'Location: '), sName(person.loc)),
        // Both emails (owner ask, 2026-12-06: "list both in user profile") -- LifeLenz email on
        // file is the preferred one when present and real (owner ask, 2026-12-09: told at the
        // 2027 planning meeting that LifeLenz would be the invite source); the work-domain email
        // (mcdok.com/emeraldarches.com) wins only when LifeLenz has none, or only a placeholder
        // (see buildEligibleRoster's own isSyntheticLifelenzEmail). The badge reflects whichever
        // ACTUALLY won (`person.preferredEmail === person.domainEmail`), not just whether a
        // domain email happens to also exist -- those can both be true at once now.
        person.preferredEmail && div(null, h('b', null, 'Email: '), person.preferredEmail,
          person.domainEmail && person.preferredEmail === person.domainEmail && span({ style: { color: 'var(--text3)', marginLeft: 6, fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em' } }, 'work · preferred'),
          person.accountEmail && person.preferredEmail === person.accountEmail && person.preferredEmail !== person.domainEmail && span({ style: { color: 'var(--text3)', marginLeft: 6, fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em' } }, 'signs in with this'),
          !person.accountEmail && !(person.domainEmail && person.preferredEmail === person.domainEmail) && span({ style: { color: 'var(--text3)', marginLeft: 6, fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em' } }, 'lifelenz · preferred')),
        person.email && person.email !== person.preferredEmail && div(null, h('b', null, 'Other email on file: '), person.email),
        !person.preferredEmail && !person.email && div({ style: { color: 'var(--text3)' } }, 'No email on file.'),
        isAdmin && (inv => inv && div({ 'data-original-invite': true }, h('b', null, 'Original invite sent to: '), `${inv.email} on ${fmtDate(String(inv.invitedAt).slice(0, 10))}`))(originalInviteFor(person, pendingInvites)),
        reportChain.length > 0 && div(null, h('b', null, 'Reports to: '),
          reportChain.map(c => `${c.person} (${roleLabelOf(c.role) || c.role})`).join(' → '))),
      person.personId && div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
        card(div({ style: { padding: 12 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'Vacation available'),
          div({ style: { fontSize: 22, fontWeight: 800, marginTop: 4 } }, vacBal ? fmtDaysAmount(availableDays(vacBal), policies, 'vacation') : '—'),
          vacBal && h(TakenScheduledLine, { balance: vacBal, requests: history, policies }))),
        card(div({ style: { padding: 12 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, 'PTO available'),
          div({ style: { fontSize: 22, fontWeight: 800, marginTop: 4 } }, ptoBal ? fmtDaysAmount(availableDays(ptoBal), policies, 'pto') : '—'),
          ptoBal && h(TakenScheduledLine, { balance: ptoBal, requests: history, policies })))),
      person.personId && myStatus && myStatus.status === 'deactivated' && Banner({ tone: 'crit' }, `Account deactivated${myStatus.reason ? ': ' + myStatus.reason : ''}.`),
      person.personId && div(null,
        div({ style: { fontSize: 13, fontWeight: 700, marginBottom: 8 } }, `Request history · ${history.length}`),
        !history.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No requests on file.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, history.map(r => {
            const canDecide = r.status === 'pending' && r.personId !== me?.id && mayDecide(r);
            return div({ key: r.id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
              div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                h(DateChip, { iso: r.startDate }),
                div(null,
                  span({ style: { fontWeight: 700, fontSize: 12 } }, `${BUCKET_LABEL[r.bucket] || r.bucket} · ${fmtDate(r.startDate)}–${fmtDate(r.endDate)}`),
                  span({ style: { marginLeft: 8, fontSize: 10.5, color: 'var(--text3)' } }, fmtDaysCount(r.daysRequested, policies, r.bucket)))),
              div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                h(StatusPill, { label: r.status, tone: STATUS_TONE[r.status] || 'muted' }),
                canDecide && h(ToIconButton, { kind: 'x', tone: 'crit', title: 'Deny', disabled: busyId === r.id, onClick: () => setDenyTarget(r) }),
                canDecide && (blackoutOverrideInfo({ request: r, blackouts, myId: me?.id })?.canOverride ?? true) && h(ToIconButton, { kind: 'check', tone: 'good', title: 'Approve', disabled: busyId === r.id, onClick: () => decide(r.id, 'approved') }),
              ));
          }))),
      // The "LifeLenz Roster Sync" section was removed from this card (owner, 2026-12-19: "hide the lifelenz roster sync
      // from the user card"). Roster status changes stay on the Sync Exceptions tab.
    ),
  ),
    denyTarget && h(DenyReasonModal, {
      request: denyTarget, who: person, busy: busyId === denyTarget.id,
      onCancel: () => setDenyTarget(null),
      onConfirm: async (reason) => { await decide(denyTarget.id, 'denied', reason); setDenyTarget(null); },
    }),
  );
}

// ============================================================================
// Admin > Users & Balances
// ============================================================================
// ⚠️ 2026-12-20: "Invite from Employee Roster" now STAGES only (stageRosterInvite, below) and sends no email; the
// invite goes out from Users > Staged. The send description in the rest of this paragraph is history; sendRosterInvite
// still sends, for the per-row Invite on Users and for Sync Exceptions.
// "Invite from Employee Roster" (renamed 2026-12-06, owner ask -- was "Invite from LifeLenz
// Roster") -- picks an eligibleRoster row that doesn't have a Time Off account yet
// (!row.personId) and sends it a REAL magic-link sign-in (supabase.auth.signInWithOtp,
// byte-identical to src/admin.js's own sendInvite() mechanism -- see _inviteRedirectTo() above),
// then marks the Sync Exception "invited" via the SAME dismissTimeOffException({reason:'invited'})
// AdminSyncTab's own invite() button already calls (grepped for it per the task's own instruction
// rather than inventing a second invite/dismiss path). AdminSyncTab's existing call only ever did
// the dismiss half -- it labeled a candidate "invited" without actually sending anything, which is
// a real pre-existing gap this modal closes for both entry points at once (any caller reusing
// `inviteFromRoster` below, including this one, now gets a real send).
//
// The RENAME is more than cosmetic: buildEligibleRoster() unions THREE sources (LifeLenz roster +
// staff_assignments + the org-structure-file email directory), not just LifeLenz -- "LifeLenz
// Roster" was never an accurate name for what this picker actually draws from. See RosterInviteModal's
// own info-icon text for the sourcing explanation surfaced to the admin using it.
//
// Manager-and-above only (owner ask, 2026-12-06): hourly crew are deliberately excluded from this
// candidate pool for now -- `isManagerCandidate()` (engine/time-off.js, see its own header for the
// exact confirmed job codes this filters on and why an unconfirmed code is excluded rather than
// guessed in). This is scoped to WHICH CANDIDATES SHOW UP HERE only -- it never touches an
// already-invited person's actual role or panel access.
// The ONE real invite send for an eligibleRoster row with no Time Off account yet -- extracted
// (2026-12-06) so the Users & Balances table's per-row "Invite" button and this modal call the
// SAME function, not two copies. Real magic-link send, then the same 'invited' dismissal so Sync
// Exceptions stops listing them. Returns { ok, msg } -- msg is the exact per-row status line.
//
// `manualEmail` (owner ask, 2026-12-06: "prompt new users for them when in the invite process and
// tie their login to them once supplied") -- when a candidate has NO email on file at all
// (row.preferredEmail is null), RosterInviteModal collects one from the admin inline and passes
// it here. The magic-link goes to exactly that address (Supabase's own auth.users keys a login to
// the email the sign-in link was sent to -- that IS "tying the login" to it, no extra plumbing
// needed beyond sending to the right address), and it's persisted to org_email_directory
// (saveOrgEmailDirectoryEntry, role_hint 'manual_invite') so it's remembered and shown as this
// person's preferred email from then on, without asking again.
// `timeOffOnly`/`grantAdmin`/`superAdmin` (owner ask, 2026-12-07: "send Molly, Ashley and Hugh an
// invite gated only to this portion (Time Off) now... figure out how to make sure that is the
// case") -- this function previously sent ONLY the magic link, with no role/store/access-type
// step at all: a roster-matched invite landed as a completely vanilla profile (DB default
// role:'manager', accessible_locs:null i.e. every store), with zero lockdown, ever, through this
// path -- a real, standing gap, since RosterInviteModal (the only caller a normal admin uses for
// an actual employee) had no toggle for any of this at all. AddUserManuallyModal already had the
// real lockdown mechanism (buildTimeOffOnlyOverrideRows/savePanelAccessOverridesBatch) for its own
// manual-entry path; this ports the identical mechanism here rather than inventing a second one.
// Same 1.5s-then-look-up-the-new-profile timing as that modal's own send(), for the same reason
// (schema.sql's handle_new_user() trigger creates the profiles row asynchronously off the OTP
// request, not synchronously).
// `accessibleLocs`/`role`/`positionTag` (owner ask, 2026-12-08: see this file's `stagePendingInvite`
// header comment for the full why) -- staged in pending_invites BEFORE signInWithOtp, so they're
// applied atomically by handle_new_user()'s trigger, never a best-effort post-send patch. When a
// caller doesn't pass `accessibleLocs` explicitly (the one-click per-row "Invite" quick action,
// which has no form to collect a scope in), this defaults to the CANDIDATE'S OWN STORE
// (row.loc ? [row.loc] : null) rather than leaving accessible_locs null/unrestricted -- closing
// the real gap a one-click invite used to leave open (every roster-matched invite landed with
// full, every-store data access until an admin separately fixed it). The richer RosterInviteModal
// still lets an admin widen this (a DO/OM-tier invite isn't store-scoped) before sending.
// `timeOffOnly`/`grantAdmin`/`superAdmin`/`role`/`accessibleLocs`/`positionTag` no longer default
// to a concrete value here (owner ask, 2026-12-12, after a real near-miss found while verifying a
// roster of above-store invites before sending them) -- the plain per-row "Invite" button in Users
// & Balances (inviteRow) calls this with NO third argument at all, so every one of these used to
// get coerced to a hardcoded default (role:null, accessType:'full', grantAdmin/superAdmin:false)
// and handed to stagePendingInvite as a CONCRETE value -- indistinguishable from an admin who
// genuinely meant "set this to nothing/off." stagePendingInvite's own preserve-if-unspecified logic
// (its own header comment) can only work if `undefined` actually reaches it, so this function must
// not collapse an omitted field to a default before that point. RosterInviteModal/the Sync
// Exceptions modal are unaffected -- both always pass every one of these explicitly, from real UI
// state, never omitted.
// Surfaces what grantTimeOffAdmin/revokeTimeOffAdmin report: a failed write, or a grant that landed but left the person with no tenant
// (so they still cannot read their own admin rows). Both used to be dropped silently by the toggle buttons.
function _alertGrantResult(res) {
  const msg = res?.error ? 'Time Off admin change failed: ' + res.error : (res?.tenantError ? tenantNote(res).trim() : '');
  if (msg && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(msg);
}
export async function sendRosterInvite(row, manualEmail, { role, accessibleLocs, positionTag, timeOffOnly, grantAdmin, superAdmin, createdBy, stagedGrant } = {}) {
  const email = manualEmail || row?.preferredEmail || row?.email;
  if (!row || !email) return { ok: false, msg: 'No email on file -- cannot send a sign-in link. Use "+ Add User Manually" instead.' };
  if (manualEmail) {
    const saveRes = await saveOrgEmailDirectoryEntry({ name: row.name, email: manualEmail });
    if (saveRes?.error) console.warn('[org_email_directory] could not persist manually-supplied email:', saveRes.error);
  }
  // Existing account: apply directly (a staged invite is only ever read when an account is first created).
  const existing = await applyInviteToExistingProfile(supabase, email, { role, accessibleLocs, positionTag });
  if (existing.existing && existing.error) return { ok: false, msg: `Could not apply role/stores to their existing account (${existing.error.message}) -- nothing was changed and no sign-in link was sent.` };
  const stageRes = existing.existing ? { error: null } : await stagePendingInvite({
    email, role, accessibleLocs, positionTag,
    accessType: timeOffOnly === undefined ? undefined : (timeOffOnly ? 'timeoff_only' : 'full'),
    grantAdmin, superAdmin, createdBy, stagedGrant,
    // Safe default for a genuinely BRAND NEW invite with nothing staged yet (same behavior this
    // function always had) -- stagePendingInvite only reaches for this when accessibleLocs is
    // omitted AND no row is already staged; an already-staged scope always wins.
    fallbackAccessibleLocs: row.loc ? [row.loc] : null,
  });
  if (stageRes?.error) return { ok: false, msg: `Could not stage role/store (${stageRes.error}) -- invite NOT sent, to avoid them landing unrestricted.` };

  const { error } = await sendInviteLink(supabase, email, { redirectTo: _inviteRedirectTo(), name: row.name, accessType: timeOffOnly ? 'timeoff_only' : undefined });
  if (error) return { ok: false, msg: 'Could not send: ' + error.message };
  await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'invited' });
  if (!timeOffOnly && !grantAdmin) return { ok: true, msg: existing.existing ? `Sign-in link sent to ${email}. ${existing.note}${tenantNote(existing)}` : `Sign-in link sent to ${email}. ${existing.limitedViewNote || 'Role/store locked in.'}` };

  if (!existing.existing) await new Promise(r => setTimeout(r, 1500));
  const { data: prof, error: findErr } = await supabase.from('profiles').select('id').eq('email', email).maybeSingle();
  if (findErr || !prof?.id) {
    return { ok: true, msg: `Sign-in link sent to ${email}. Their account hasn't shown up here yet -- apply ` +
      (timeOffOnly ? '"Time Off only" ' : '') + (timeOffOnly && grantAdmin ? 'and Time Off Admin ' : grantAdmin ? 'Time Off Admin ' : '') +
      'from their Users row once it appears.' };
  }
  let note = `Sign-in link sent to ${email}.` + (existing.existing ? ' ' + existing.note + tenantNote(existing) : (existing.limitedViewNote ? ' ' + existing.limitedViewNote : ''));
  if (timeOffOnly) {
    const rows = buildTimeOffOnlyOverrideRows(prof.id, { note: 'Invited from Employee Roster, Time Off only' });
    const ovRes = await savePanelAccessOverridesBatch(supabase, rows);
    const overrideErr = ovRes.error;
    note += tenantNote(ovRes);
    note += overrideErr
      // "🧩 Panel Access" is now is_developer-gated (2026-12-10) and may not be visible to
      // whoever is reading this message -- naming a specific button they might not have access
      // to would be more misleading than naming no button at all.
      ? ` Time Off only lockdown could not be saved (${overrideErr}) -- it is NOT applied; this person sees everything their role allows until it is.`
      : ' Time Off only lockdown applied.';
  }
  if (grantAdmin) {
    const grRes = await grantTimeOffAdmin({ personId: prof.id, superAdmin });
    const grantErr = grRes.error;
    note += tenantNote(grRes);
    note += grantErr
      ? ` Time Off Admin could not be granted automatically (${grantErr}) -- grant it from their Users row.`
      : superAdmin ? ' Time Off Super Admin granted.' : ' Time Off Admin granted.';
  }
  return { ok: true, msg: note };
}

// Stage only, no email (owner, 2026-12-20: "this should allow selecting from here and then that selection moves it to
// staged under users. this will keep the flow consistent"). Used by "Invite from Employee Roster" and "+ Add User
// Manually". Go-live is Jan 1 and nobody may get an email by accident, so these two only ever write pending_invites;
// the invite itself goes out later from Users > Staged (sendStagedInvite), one person or a whole wave.
// Everything the old immediate send applied is staged on the row instead: role, stores, position tag, Time Off only
// (access_type), Time Off Admin / Super Admin (grant_admin / super_admin), the computed allotments (stagedGrant), and the
// name and home store the Staged list shows. handle_new_user applies role, stores, position tag and allotments when the
// account is created; sendStagedInvite applies Time Off only and Time Off Admin.
// An email that already has an account is never staged (a staged row is only read when an account is first created):
// role and stores are applied to it directly, plus Time Off only and Time Off Admin when chosen, and nothing is sent.
// The plain per-row Invite on Users and the Sync Exceptions Invite still use sendRosterInvite above, unchanged.
async function _applyTimeOffAccess(personId, { timeOffOnly, grantAdmin, superAdmin, note }) {
  let msg = '';
  if (timeOffOnly) {
    const ovRes = await savePanelAccessOverridesBatch(supabase, buildTimeOffOnlyOverrideRows(personId, { note }));
    msg += tenantNote(ovRes);
    msg += ovRes.error
      ? ` Time Off only lockdown could not be saved (${ovRes.error}). It is not applied yet.`
      : ' Time Off only lockdown applied.';
  }
  if (grantAdmin) {
    const grRes = await grantTimeOffAdmin({ personId, superAdmin });
    msg += tenantNote(grRes);
    msg += grRes.error
      ? ` Time Off Admin could not be granted (${grRes.error}). Grant it from their Users row.`
      : superAdmin ? ' Time Off Super Admin granted.' : ' Time Off Admin granted.';
  }
  return msg;
}

export async function stageRosterInvite(row, manualEmail, { role, accessibleLocs, positionTag, timeOffOnly, grantAdmin, superAdmin, createdBy, stagedGrant } = {}) {
  const email = manualEmail || row?.preferredEmail || row?.email;
  const who = row?.name || email || 'This person';
  if (!row || !email) return { ok: false, msg: 'No email on file, so they cannot be staged. Add an email, or use "+ Add User Manually".' };
  if (manualEmail) {
    const saveRes = await saveOrgEmailDirectoryEntry({ name: row.name, email: manualEmail });
    if (saveRes?.error) console.warn('[org_email_directory] could not persist manually-supplied email:', saveRes.error);
  }
  const existing = await applyInviteToExistingProfile(supabase, email, { role, accessibleLocs, positionTag });
  if (existing.existing && existing.error) return { ok: false, msg: `Could not apply role/stores to their existing account (${existing.error.message}). Nothing was changed.` };
  if (existing.existing) {
    let msg = `${who} already has an account; role and stores updated.` + tenantNote(existing);
    if (existing.id && (timeOffOnly || grantAdmin)) msg += await _applyTimeOffAccess(existing.id, { timeOffOnly, grantAdmin, superAdmin, note: 'Invited from Employee Roster, Time Off only' });
    await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'invited' });
    return { ok: true, existing: true, msg };
  }
  const stageRes = await stagePendingInvite({
    email, role, accessibleLocs, positionTag,
    accessType: timeOffOnly === undefined ? undefined : (timeOffOnly ? 'timeoff_only' : 'full'),
    grantAdmin, superAdmin, createdBy, stagedGrant,
    fallbackAccessibleLocs: row.loc ? [row.loc] : null,
    stagedName: row.name || undefined, stagedJobCode: row.jobTitleCode || undefined, stagedLoc: row.loc || undefined,
  });
  if (stageRes?.error) return { ok: false, msg: `Could not stage ${who} (${stageRes.error}). Try again.` };
  await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'invited' });
  return { ok: true, staged: true, msg: `${who} is staged. Send the invite from Users when you're ready.` + (existing.limitedViewNote ? ' ' + existing.limitedViewNote : '') };
}

// Owner-reported 2026-12-06: GMs were missing from this picker entirely. Root cause was the
// `!r.personId` filter -- it was written as "show who still needs an invite", but most GMs
// already have a Time Off account by now, so they were silently dropped from the list rather
// than shown as already-set-up. The filter is gone; EVERY manager-candidate now shows regardless
// of account status, with the control itself telling the two cases apart (an already-invited
// person gets a disabled, differently-worded pill instead of an active "Invite" button) -- a
// person is never simply missing from this list once they qualify as manager-level+.
// Invites sent from inside Time Off are Time Off only (owner, 2026-12-19: "remove Full Meridian Access from the
// options here"). Full app access is granted from the main Admin app's own invite, not from Time Off.
const TIME_OFF_INVITE_ACCESS_OPTIONS = [{ id: 'timeoff_only', label: 'Time Off only' }];

// Stages only (2026-12-20): picking someone here puts them under Users > Staged; the invite is sent from there.
// `stagedEmails` (lower-cased) marks people who are already staged, so they are not staged twice by accident.
export function RosterInviteModal({ roster, onChanged, onClose, hireDateByKey, profileDatesByPersonId, jobCodeTable, stagedEmails = [] }) {
  const customGroups = useCustomLocationGroups();
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState(null);
  const [msgByKey, setMsgByKey] = useState({});
  // Staged in this sitting, so the row shows "Staged" right away, before the parent reloads its staged list.
  const [justStaged, setJustStaged] = useState(() => new Set());
  const stagedSet = useMemo(() => new Set((stagedEmails || []).map(e => String(e || '').trim().toLowerCase()).filter(Boolean)), [stagedEmails]);
  // Inline "no email on file" prompt (owner ask, 2026-12-06) -- keyed by row.key so only ONE
  // candidate's input shows at a time, and typing for one person never leaks into another's.
  const [emailPromptKey, setEmailPromptKey] = useState(null);
  const [emailDraft, setEmailDraft] = useState('');
  // Access/admin options (owner ask, 2026-12-07: "figure out how to make sure that is the case" --
  // this modal previously had NO lockdown or admin-grant option at all; every invite sent from
  // here landed as a completely vanilla full-access profile. Modal-level (not per-row) since this
  // is a picklist of many candidates, not a single-person form like AddUserManuallyModal -- these
  // settings apply to whichever candidate gets invited next in this sitting. Defaults to "Full
  // Meridian access" -- same default AddUserManuallyModal already uses -- NOT "Time Off only":
  // this modal is reused by every existing invite workflow (a normal manager/GM/supervisor
  // invite), and defaulting the lockdown ON here would silently narrow every one of those unless
  // an admin noticed and switched it back, the opposite failure from the one this fix closes. An
  // admin who specifically wants "Time Off only" now has the toggle to reach for -- it just isn't
  // sprung on everyone by default.
  const [access, setAccess] = useState('timeoff_only');
  const [grantAdmin, setGrantAdmin] = useState(false);
  const [superAdmin, setSuperAdmin] = useState(false);
  useEffect(() => { if (!grantAdmin) setSuperAdmin(false); }, [grantAdmin]);
  // Role + Store scope (owner ask, 2026-12-08: close the real gap where a roster-matched invite
  // landed with role='manager'/accessible_locs=null -- unrestricted, every store -- until an
  // admin separately fixed it). Shared, "applies to whoever you invite next" controls, same
  // pattern as Account Access Type above -- this is a picklist of many different candidates in
  // one sitting, not a single-person form, so a single LocationSelector value can't represent
  // "each person's own store" directly. storeScope: 'own' (default/recommended -- each invited
  // candidate is scoped to their own row.loc, via sendRosterInvite's own default when
  // accessibleLocs is left undefined), 'all' (explicit, for a DO/OM/VP-tier invite that
  // legitimately needs district-wide access), 'custom' (an explicit LocationSelector value applied
  // to whoever's invited next -- a patch, or an arbitrary multi-store combination).
  const [role, setRole] = useState('manager');
  const [storeScope, setStoreScope] = useState('own');
  const [customLocValue, setCustomLocValue] = useState({ level: 'all', id: null });
  const [positionTag, setPositionTag] = useState('');
  const candidates = useMemo(() => roster
    .filter(isManagerCandidate)
    .filter(r => nameMatches(r.name, search))
    .sort((a, b) => a.name.localeCompare(b.name)), [roster, search]);

  async function invite(row, manualEmail) {
    setBusyKey(row.key);
    const accessibleLocs = storeScope === 'own' ? undefined
      : storeScope === 'all' ? null
      : locationSelectorLocs(customLocValue, locTree());
    // Front-loaded grant (owner ask, 2026-12-08: "why can't we front load grants prior to them
    // logging in") -- compute the SAME auto-grant entitlement "Apply Auto Grants" already
    // computes post-login, but stage it now so it lands atomically the instant this person's
    // first-login trigger creates their profiles row (see stagePendingInvite/handle_new_user).
    // Only staged when hireDateByKey/jobCodeTable were actually passed in (both optional props,
    // so an older/partial caller of this modal still gets plain invites, not a crash) and the row
    // is eligible under the benefit guide -- an ineligible row stages nothing, same as
    // applyAutoGrantsTo's own no-op for `!auto.eligible`.
    let stagedGrant;
    if (hireDateByKey && jobCodeTable) {
      const auto = autoGrantForRosterRow(row, { hireDateByKey, profileDatesByPersonId, asOfYear: YEAR(), jobCodeTable });
      if (auto.eligible) {
        stagedGrant = { loc: row.loc, year: YEAR(), vacationDays: auto.vacationDays, ptoDays: auto.ptoDaysPerYear, holidayDays: auto.holidaysPerYear };
      }
    }
    const res = await stageRosterInvite(row, manualEmail, {
      role, accessibleLocs, positionTag: positionTag.trim() || null,
      timeOffOnly: access === 'timeoff_only', grantAdmin, superAdmin, stagedGrant,
    });
    setMsgByKey(m => ({ ...m, [row.key]: res.msg }));
    setBusyKey(null);
    if (res.ok) {
      if (res.staged) setJustStaged(prev => new Set(prev).add(row.key));
      setEmailPromptKey(null); setEmailDraft(''); onChanged();
    }
  }

  return h(ToModal, {
    title: 'Invite from Employee Roster', subtitle: `${candidates.length} manager-level+ · picks are staged under Users, no email is sent`, onClose,
    headerExtra: h(InfoDot, { title: 'Sourced from LifeLenz’s roster + Meridian’s own org assignments + the Organization Structure workbook’s Operator/Supervisor/GM email columns. LifeLenz refreshes daily via the automated pull; the org structure file and assignments update whenever the owner re-uploads/edits them.' }),
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { background: 'var(--surf2)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Role -- applies to whoever you stage below'),
          h('select', { value: role, onChange: e => setRole(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            DEFAULT_ROLES.map(r => h('option', { key: r.id, value: r.id }, r.label)))),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Store scope -- applies to whoever you stage below'),
          h(SegmentedPills, { value: storeScope, onChange: setStoreScope, options: [
            { id: 'own', label: 'Their own store' }, { id: 'all', label: 'All stores' }, { id: 'custom', label: 'Specific stores…' },
          ] }),
          storeScope === 'own' && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } }, 'Recommended -- each person is scoped to the store on their roster record, not the whole district.'),
          storeScope === 'all' && div({ style: { fontSize: 10.5, color: 'var(--warn)', marginTop: 4 } }, 'Unrestricted -- every store\'s data. Only for a DO/OM/VP-tier invite that genuinely needs it.'),
          storeScope === 'custom' && div({ style: { marginTop: 6 } },
            h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: customLocValue, onChange: setCustomLocValue }))),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Position tag (optional) -- applies to whoever you stage below'),
          h('input', { type: 'text', list: 'roster-invite-position-tag-options', value: positionTag, onChange: e => setPositionTag(e.target.value), placeholder: 'e.g. GM, AM, Office Staff',
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
          h('datalist', { id: 'roster-invite-position-tag-options' }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t })))),
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Account Access Type -- applies to whoever you stage below'),
          h(SegmentedPills, { value: access, onChange: setAccess, options: TIME_OFF_INVITE_ACCESS_OPTIONS }),
          access === 'timeoff_only' && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } },
            'Writes an explicit Deny for every other panel, plus a guaranteed Allow for Time Off -- holds for any role below admin/owner. Does nothing for an admin/owner role, who always see everything.')),
        div(null,
          div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('input', { type: 'checkbox', id: 'roster-grant-admin', checked: grantAdmin, onChange: e => setGrantAdmin(e.target.checked), style: { width: 16, height: 16, cursor: 'pointer' } }),
            lbl({ htmlFor: 'roster-grant-admin', style: { fontSize: 11.5, color: 'var(--text2)', cursor: 'pointer' } }, 'Grant Time Off Admin')),
          grantAdmin && div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, marginLeft: 24 } },
            h('input', { type: 'checkbox', id: 'roster-super-admin', checked: superAdmin, onChange: e => setSuperAdmin(e.target.checked), style: { width: 16, height: 16, cursor: 'pointer' } }),
            lbl({ htmlFor: 'roster-super-admin', style: { fontSize: 11.5, color: 'var(--text2)', cursor: 'pointer' } }, 'Super Admin -- no restrictions within Time Off'))),
      ),
      h(SearchInput, { type: 'text', value: search, onChange: e => setSearch(e.target.value), placeholder: 'Search by name…',
        style: { padding: '8px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } }),
      !candidates.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '12px 0' } }, 'Nobody matches -- this list is manager-level and above only (hourly crew excluded for now).')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, candidates.map(row => {
          const hasAccount = !!row.personId;
          const isStaged = justStaged.has(row.key) || [row.preferredEmail, row.email].some(e => e && stagedSet.has(String(e).trim().toLowerCase()));
          // Preferred email shown first/bold when present; the other email on file (LifeLenz
          // contact / personal) shown as a second, muted line -- "list both in user profile"
          // (owner ask, 2026-12-06). Collapsed to one line when only one exists. LifeLenz email
          // wins by default now (owner ask, 2026-12-09 -- see buildEligibleRoster's own header
          // comment); the "(work)"/"(lifelenz)" tag below reflects whichever ACTUALLY won, not
          // just whether a domain email happens to also exist. Falls back to `row.email` when
          // `preferredEmail` isn't set (a roster row built outside buildEligibleRoster, e.g. a
          // plain fixture/profile-shaped object, never has domain-email resolution run over it)
          // -- never a dead "no email on file" message for a row that genuinely has one.
          const pref = row.preferredEmail || row.email || null;
          const other = row.email && row.email !== pref ? row.email : null;
          const prefIsWork = !!(row.domainEmail && pref === row.domainEmail);
          return div({ key: row.key, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
              div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
                div(null,
                  div({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name),
                  div({ style: { fontSize: 11, color: 'var(--text3)' } }, (row.loc ? sName(row.loc) : 'District/patch')
                    + (pref ? ' · ' + pref + (prefIsWork ? ' (work)' : ' (lifelenz)') : ' · no email on file')),
                  other && div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, `Other on file: ${other}`)),
              ),
              hasAccount
                ? h(StatusPill, { label: 'Already has an account', tone: 'good' })
                : isStaged
                  ? h(StatusPill, { label: 'Staged', tone: 'warn' })
                : pref
                  ? btn({ onClick: () => invite(row), disabled: busyKey === row.key,
                      style: { fontSize: 11, padding: '6px 12px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: busyKey === row.key ? .6 : 1 } },
                      busyKey === row.key ? 'Staging…' : 'Stage')
                  : emailPromptKey === row.key
                    ? null // input row renders below instead of a button, to keep this row's layout stable
                    : btn({ onClick: () => { setEmailPromptKey(row.key); setEmailDraft(''); }, type: 'button',
                        style: { fontSize: 11, padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700 } },
                        'Add email…'),
            ),
            // No email on file (owner ask, 2026-12-06: "prompt new users for them... and tie
            // their login to them once supplied") -- collecting an email here persists it
            // (sendRosterInvite's own manualEmail handling) so this prompt never shows for this
            // person again once answered.
            !hasAccount && !isStaged && !pref && emailPromptKey === row.key && div({ style: { display: 'flex', gap: 6, padding: '0 10px' } },
              h('input', { type: 'email', value: emailDraft, onChange: e => setEmailDraft(e.target.value), placeholder: 'their.name@company.com', autoFocus: true,
                style: { flex: 1, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 11.5 } }),
              btn({ onClick: () => invite(row, emailDraft.trim()), disabled: busyKey === row.key || !emailDraft.trim(), type: 'button',
                style: { fontSize: 11, padding: '6px 12px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: (busyKey === row.key || !emailDraft.trim()) ? .6 : 1 } },
                busyKey === row.key ? 'Staging…' : 'Save & Stage'),
              btn({ onClick: () => { setEmailPromptKey(null); setEmailDraft(''); }, type: 'button',
                style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'transparent', color: 'var(--text3)', cursor: 'pointer' } }, 'Cancel')),
            msgByKey[row.key] && div({ style: { fontSize: 11, color: msgByKey[row.key].startsWith('Could not') || msgByKey[row.key].startsWith('No email') ? 'var(--crit)' : 'var(--good)', padding: '0 10px' } }, msgByKey[row.key]),
          );
        })),
    ),
  );
}

// ============================================================================
// "Match to existing user" / "Link LifeLenz identity" (Task 2, 2026-12-07) -- ONE shared action,
// TWO entry points, per the task's own framing ("may turn out to be the SAME action from the
// other direction... decide whether that's a second entry point... rather than a second
// implementation"). Checked against this file's existing person-picker pattern before writing a
// new one (RosterInviteModal, just above) -- same ModalShell + search-input + Avatar-row list,
// not a fresh design.
//
// `fixedSide` says which half of the pair is already known and which the admin is picking:
//   { kind: 'candidate', row }  -- entry point A, from Sync Exceptions' "New or possibly
//     eligible" list: `row` is the LifeLenz-only candidate (no personId yet); the admin picks the
//     EXISTING person it actually is. Picker lists roster rows that already have an account.
//   { kind: 'person', row }    -- entry point B, from a Users & Balances row that already has an
//     account: the admin spots a mismatch from the OTHER direction and picks which LifeLenz-only
//     candidate is actually this person. Picker lists roster rows with no account yet.
// Both call the SAME linkTimeOffIdentity() write -- see that function's own header in
// src/lib/supabase.js. Reversible: the "Recently actioned" list on Sync Exceptions gets a third
// kind ('linked') with a one-click Undo, same convention dismiss/deactivate already have.
export function LinkIdentityModal({ roster, fixedSide, onChanged, onClose }) {
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const pickingPerson = fixedSide.kind === 'candidate'; // true: admin is choosing an EXISTING person
  const candidates = useMemo(() => roster
    .filter(r => pickingPerson ? !!r.personId : (!r.personId && r.provenance === 'lifelenz'))
    .filter(r => r.key !== fixedSide.row.key)
    .filter(r => nameMatches(r.name, search))
    .sort((a, b) => a.name.localeCompare(b.name)), [roster, search, pickingPerson, fixedSide.row.key]);

  async function confirm(other) {
    const personRow = pickingPerson ? other : fixedSide.row;
    const candidateRow = pickingPerson ? fixedSide.row : other;
    if (!personRow.personId || !candidateRow.loc || !candidateRow.personKey) {
      setMsg('Missing loc/personKey on the LifeLenz side -- cannot link.');
      return;
    }
    setBusy(true); setMsg('');
    const { error } = await linkTimeOffIdentity({ loc: candidateRow.loc, lifelenzPersonKey: candidateRow.personKey, linkedPersonId: personRow.personId });
    setBusy(false);
    if (error) { setMsg('Could not link: ' + error); return; }
    onChanged();
    onClose();
  }

  const title = pickingPerson ? 'Match to existing user' : 'Link LifeLenz identity';
  const subtitle = pickingPerson
    ? `“${fixedSide.row.name}” is LifeLenz-only, with no Time Off account -- who is this really?`
    : `Pick the LifeLenz-only candidate that is actually “${fixedSide.row.name}”.`;
  return h(ToModal, {
    title, subtitle, onClose,
    headerExtra: h(InfoDot, { title: 'For a name mismatch between LifeLenz and Meridian (most often a married/maiden-name change) -- links this LifeLenz identity to the existing person instead of treating them as new. Reversible from "Recently actioned" on Sync Exceptions. Logged to the Time Off audit log either way.' }),
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      h(SearchInput, { type: 'text', value: search, onChange: e => setSearch(e.target.value), placeholder: 'Search by name…',
        style: { padding: '8px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } }),
      !candidates.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '12px 0' } },
          pickingPerson ? 'Nobody with an account matches.' : 'No unmatched LifeLenz-only candidates match.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, candidates.map(row =>
          div({ key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
              h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
              div(null,
                div({ style: { fontWeight: 700, fontSize: 12.5 } }, row.name),
                div({ style: { fontSize: 11, color: 'var(--text3)' } }, (row.loc ? sNameC(row.loc) : 'District/patch')
                  + (row.jobTitleCode ? ' · ' + (resolveJobTitleByCode(row.jobTitleCode) || `job ${row.jobTitleCode}`) : '')),
              ),
            ),
            btn({ onClick: () => confirm(row), disabled: busy,
              style: { fontSize: 11, padding: '6px 12px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: busy ? .6 : 1 } },
              busy ? 'Linking…' : 'This is them'),
          ))),
      msg && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, msg),
    ),
  );
}

// ── Browse people (owner ask, 2026-12-21) ──────────────────────────────────────────────────────────
// "should we offer a way to search a list of active people through a dropdown or something? Like an advanced
// search option out to the side ... selecting scope and narrowing down lists and allowing to select when the
// individual is found." Opened from a "Browse" button beside a single-person search box. `rows` is exactly the
// list that search box already searches (the caller's own filtering decides who is listable, so Browse can never
// show someone the screen itself would not). Scope uses the same LocationSelector + allScopeLocs/locTree every
// other Time Off scope filter uses; membership is browsePeople's rowInLocationScope rule. Picking a row calls
// onPick(row), the same handler a search result's click calls.
export function PersonBrowsePanel({ rows = [], onPick, onClose, title = 'Browse people', describe = null, rowKey = r => r.personId || r.id }) {
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const [tier, setTier] = useState('all');
  const [q, setQ] = useState('');
  const scopeLocs = useMemo(() => locValue.level === 'all' ? allScopeLocs() : locationSelectorLocs(locValue, locTree()), [locValue, _enabledStates.join(',')]);
  const tiers = useMemo(() => browseTierOptions(rows), [rows]);
  const { rows: list, approximate } = useMemo(() => browsePeople(rows, { scopeLocs, okLocs: _OK_LOCS, tier, query: q }), [rows, scopeLocs, tier, q]);
  const sub = r => describe ? describe(r) : `${r.loc ? sName(r.loc) : 'District/patch'} · ${rosterTierOf(r)}`;
  const tierLabel = t => t === JOB_TIER.UNCLASSIFIED ? 'Other' : t;
  return div({ 'data-person-browse': true, style: { border: '.5px solid var(--bdr)', borderRadius: 10, background: 'var(--surf)', padding: 12, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 } },
      div(null, h(Eyebrow, null, 'Browse'), div({ style: { fontWeight: 800, fontSize: 14 } }, title)),
      btn({ type: 'button', onClick: onClose, 'data-browse-close': true, 'aria-label': 'Close browse', style: { background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', display: 'inline-flex', padding: 4 } }, h(Ph, { name: 'x', size: 'md' }))),
    div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      lbl({ style: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, fontWeight: 700, color: 'var(--text3)' } }, 'Where',
        h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, mode: 'full', variant: 'dropdown', value: locValue, onChange: setLocValue })),
      lbl({ style: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, fontWeight: 700, color: 'var(--text3)' } }, 'Role',
        h('select', { 'data-browse-tier': true, value: tier, onChange: e => setTier(e.target.value), style: simpleSelectStyle },
          h('option', { value: 'all' }, 'All roles'),
          tiers.map(t => h('option', { key: t, value: t }, tierLabel(t))))),
      lbl({ style: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', flex: '1 1 160px', minWidth: 0 } }, 'Name',
        h('input', { 'data-browse-search': true, type: 'text', value: q, onChange: e => setQ(e.target.value), placeholder: 'Any part of the name…', autoComplete: 'off',
          style: { padding: '5px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12, width: '100%', boxSizing: 'border-box' } }))),
    div({ 'data-browse-count': list.length, style: { fontSize: 11, color: 'var(--text3)' } },
      `${list.length} ${list.length === 1 ? 'person' : 'people'}` + (approximate && list.length ? ' with a close spelling' : '') + ', A to Z'),
    !list.length
      ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '6px 0' } }, 'No one here. Try All Locations, All roles, or fewer letters.')
      : div({ style: { display: 'flex', flexDirection: 'column', border: '.5px solid var(--bdr)', borderRadius: 8, overflowY: 'auto', maxHeight: 300 } },
          list.map((r, i) => btn({ key: rowKey(r), type: 'button', 'data-browse-row': rowKey(r), onClick: () => onPick(r),
            style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', border: 'none', borderTop: i ? '.5px solid var(--bdr)' : 'none', background: i % 2 ? 'var(--surf2)' : 'var(--surf)', color: 'var(--text)', textAlign: 'left', cursor: 'pointer', width: '100%', flexShrink: 0 } },
            h(Avatar, { name: r.name, color: roleColor(r.role), size: 26 }),
            div({ style: { minWidth: 0 } },
              div({ style: { fontWeight: 700, fontSize: 12.5 } }, r.name),
              div({ style: { fontSize: 11, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sub(r)))))),
  );
}
// The small "Browse" button that sits beside a person search box.
function _browseBtn(onClick, open, extra = {}) {
  return btn({ type: 'button', onClick, 'aria-expanded': open, ...extra,
    style: { padding: '7px 12px', borderRadius: 8, border: `.5px solid ${open ? 'var(--accent)' : 'var(--bdr)'}`, background: open ? 'var(--surf2)' : 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 } },
    'Browse');
}

// ── Merge Duplicate Profiles (owner ask, 2026-12-12) ────────────────────────────────────────────
// Two REAL accounts (two profiles rows, each with its own Supabase auth login) for the same
// human -- a manually-invited account and one picked up through LifeLenz roster/bulk-onboarding
// (or either order). DIFFERENT problem from LinkIdentityModal just above, which links a
// LifeLenz-only candidate that has NO login yet onto an existing profile. Here both sides already
// have real accumulated history, so the fix is a real merge (merge_profiles(), schema-profile-
// merge-2026-12-12.sql) that reassigns every FK reference onto whichever profile the admin keeps,
// then disables the other's login. Gated admin/owner only -- the caller (AdminUsersTab) only
// renders this for `canMergeProfiles`, and the RPC itself re-checks role server-side regardless.
//
// Two ways in, one modal: `pairs` (from findDuplicateProfiles -- exact/fuzzy name match, possibly
// corroborated by same store or a shared unlinked LifeLenz identity) are listed first as one-click
// suggestions; "Or merge two people you pick" below is the admin-only manual override for a case
// the detector misses entirely or mismatches -- it needs no detected pair at all, just two
// distinct profiles.
export function MergeDuplicateProfilesModal({ profiles, pairs, onChanged, onClose, roster = [] }) {
  const [busyKey, setBusyKey]   = useState(null); // pairKey + '::a' or '::b' (which side is being KEPT)
  const [msg, setMsg]           = useState('');
  const [result, setResult]     = useState(null); // last successful merge's reassigned_counts, for a plain confirmation
  // Manual picker state -- two independent search boxes, each resolving to a chosen profile.
  const [searchA, setSearchA] = useState(''); const [pickA, setPickA] = useState(null);
  const [searchB, setSearchB] = useState(''); const [pickB, setPickB] = useState(null);
  // Who either picker can list: active, un-merged profiles, each carrying its roster row's home store and job code
  // (when it has one) so Browse can narrow by store and role. Search and Browse both read this one list.
  const pickable = useMemo(() => {
    const byPerson = new Map((roster || []).filter(r => r && r.personId).map(r => [r.personId, r]));
    return (profiles || []).filter(p => !p.merged_into && !p.disabled_at).map(p => {
      const rr = byPerson.get(p.id);
      return { ...p, loc: rr?.loc ?? null, jobTitleCode: rr?.jobTitleCode ?? null, accessibleLocs: p.accessible_locs || rr?.accessibleLocs || null };
    });
  }, [profiles, roster]);
  const sideSearch = (search, otherPick) => !search.trim() ? { rows: [], approximate: false }
    : searchPeopleByName(pickable.filter(p => p.id !== otherPick?.id), search);
  const resA = useMemo(() => sideSearch(searchA, pickB), [pickable, searchA, pickB]);
  const resB = useMemo(() => sideSearch(searchB, pickA), [pickable, searchB, pickA]);
  const candidatesA = resA.rows.slice(0, 8), candidatesB = resB.rows.slice(0, 8);
  const [browseSide, setBrowseSide] = useState(null); // 'A' | 'B' | null -- which picker's Browse list is open
  const manualCheck = validateMergePair({ duplicate: pickB, canonical: pickA });

  async function doMerge(duplicate, canonical, busyTag) {
    const check = validateMergePair({ duplicate, canonical });
    if (!check.ok) { setMsg(check.error); return; }
    if (typeof window !== 'undefined' && window.confirm &&
        !window.confirm(`Merge "${duplicate.name}" into "${canonical.name}"?\n\nEverything "${duplicate.name}" has on file (Time Off balances/requests, and every other record tied to their account) moves onto "${canonical.name}". "${duplicate.name}"'s own login is disabled right away. This cannot be fully undone -- it can only be reversed to the point of re-enabling the login.`)) return;
    setBusyKey(busyTag); setMsg(''); setResult(null);
    const { error, result: res } = await mergeProfiles({ duplicateId: duplicate.id, canonicalId: canonical.id });
    setBusyKey(null);
    if (error) { setMsg('Could not merge: ' + error); return; }
    setResult({ duplicate, canonical, reassignedCounts: res?.reassigned_counts || {} });
    setPickA(null); setPickB(null); setSearchA(''); setSearchB('');
    onChanged();
  }

  const movedRowCount = counts => Object.values(counts || {}).reduce((s, n) => s + (Number(n) || 0), 0);

  return h(ToModal, {
    title: 'Merge Duplicate Profiles', subtitle: 'Combine two accounts for the same person into one -- the other login is disabled',
    onClose, maxWidth: 640,
    headerExtra: h(InfoDot, { title: 'For when someone has a real login from two different paths -- e.g. manually invited AND later picked up by the LifeLenz roster sync. Merging moves every record (Time Off balances/requests, and everything else tied to a profile) onto the account you keep, then disables the other login. The merge itself is logged and reversible only as far as re-enabling the disabled login -- it does not walk every moved record back.' }),
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 18 } },
      result && div({ style: { padding: '10px 12px', borderRadius: 8, background: 'var(--surf2)', border: '.5px solid var(--good)', fontSize: 12, color: 'var(--text)' } },
        h('strong', null, phLabel('check', `Merged "${result.duplicate.name}" into "${result.canonical.name}".`)), ' ',
        `${movedRowCount(result.reassignedCounts)} record${movedRowCount(result.reassignedCounts) === 1 ? '' : 's'} moved or combined. `,
        `"${result.duplicate.name}"'s login is now disabled.`),
      msg && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, msg),

      div(null,
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 8 } },
          `Possible duplicates (${pairs.length})`),
        !pairs.length
          ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'None detected right now -- exact or close name matches will show up here automatically.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, pairs.map(pair =>
            div({ key: pair.key, style: { padding: '10px 12px', borderRadius: 8, background: 'var(--surf2)', display: 'flex', flexDirection: 'column', gap: 8 } },
              div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, describeDuplicateReason(pair)),
              div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                [{ keep: pair.a, drop: pair.b, tag: pair.key + '::a' }, { keep: pair.b, drop: pair.a, tag: pair.key + '::b' }].map(opt =>
                  div({ key: opt.tag, style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    h(Avatar, { name: opt.keep.name, color: roleColor(opt.keep.role), size: 22 }),
                    div(null,
                      div({ style: { fontSize: 12, fontWeight: 700 } }, opt.keep.name),
                      div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, opt.keep.email || opt.keep.role || '')),
                    btn({ onClick: () => doMerge(opt.drop, opt.keep, opt.tag), disabled: !!busyKey,
                      title: `Keep "${opt.keep.name}", merge "${opt.drop.name}" into it`,
                      style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: busyKey ? .6 : 1 } },
                      busyKey === opt.tag ? 'Merging…' : `Keep this one`))))))),
      ),

      div(null,
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 8 } },
          'Or merge two people you pick'),
        div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8 } }, 'For a case the detector missed, or mismatched -- pick any two profiles directly.'),
        div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 } },
          [{ side: 'A', label: 'Duplicate (will be disabled)', search: searchA, setSearch: setSearchA, pick: pickA, setPick: setPickA, cands: candidatesA, res: resA },
           { side: 'B', label: 'Keep (canonical)', search: searchB, setSearch: setSearchB, pick: pickB, setPick: setPickB, cands: candidatesB, res: resB }].map(col =>
            div({ key: col.label, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              div({ style: { fontSize: 10.5, color: 'var(--text3)', fontWeight: 700 } }, col.label),
              col.pick
                ? div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '6px 10px', borderRadius: 6, background: 'var(--surf2)' } },
                    div({ style: { fontSize: 12, fontWeight: 700 } }, col.pick.name),
                    btn({ onClick: () => col.setPick(null), style: { background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', fontSize: 14, display: 'inline-flex' }, 'aria-label': 'Clear selection' }, h(Ph, { name: 'x', size: 'md' })))
                : h(React.Fragment, null,
                    div({ style: { display: 'flex', gap: 6 } },
                      h(SearchInput, { type: 'text', value: col.search, onChange: e => col.setSearch(e.target.value), placeholder: 'Search by name…', 'data-merge-search': col.side,
                        style: { flex: 1, minWidth: 0, padding: '7px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12 } }),
                      _browseBtn(() => setBrowseSide(browseSide === col.side ? null : col.side), browseSide === col.side, { 'data-merge-browse': col.side })),
                    col.res.approximate && !!col.cands.length && div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, 'No exact match. Close spellings:'),
                    !!col.cands.length && div({ style: { display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 140, overflowY: 'auto' } },
                      col.cands.map(p => btn({ key: p.id, onClick: () => { col.setPick(p); col.setSearch(''); },
                        style: { textAlign: 'left', padding: '5px 8px', borderRadius: 4, border: 'none', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontSize: 11.5 } },
                        p.name + (p.email ? ` (${p.email})` : '')))),
                    col.res.rows.length > col.cands.length && div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, `${col.res.rows.length - col.cands.length} more. Use Browse to see everyone.`))))),
        browseSide && !(browseSide === 'A' ? pickA : pickB) && div({ style: { marginTop: 10 } },
          h(PersonBrowsePanel, {
            title: browseSide === 'A' ? 'Pick the duplicate (will be disabled)' : 'Pick the one to keep',
            rows: pickable.filter(p => p.id !== (browseSide === 'A' ? pickB : pickA)?.id),
            rowKey: p => p.id,
            describe: p => [p.loc ? sName(p.loc) : null, p.email || roleLabelOf(p.role)].filter(Boolean).join(' · '),
            onPick: p => { if (browseSide === 'A') { setPickA(p); setSearchA(''); } else { setPickB(p); setSearchB(''); } setBrowseSide(null); },
            onClose: () => setBrowseSide(null),
          })),
        div({ style: { marginTop: 10, display: 'flex', alignItems: 'center', gap: 10 } },
          btn({ onClick: () => doMerge(pickA, pickB, 'manual'), disabled: !manualCheck.ok || !!busyKey,
            style: { fontSize: 12, padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontWeight: 700, opacity: (!manualCheck.ok || busyKey) ? .6 : 1 } },
            busyKey === 'manual' ? 'Merging…' : 'Merge these two'),
          !manualCheck.ok && pickA && pickB && div({ style: { fontSize: 11, color: 'var(--text3)' } }, manualCheck.error))),
    ),
  );
}

// "+ Add User Manually" -- Full name / Email / Role / Store scope / App-access toggle, per the
// mockup's second screenshot. Sends the SAME real magic-link invite admin.js's own Users tab
// sends (supabase.auth.signInWithOtp) -- not a second, parallel user-creation path -- then makes
// a best-effort attempt to apply the chosen role + store scope immediately, via the SAME
// profiles.update({role})/({accessible_locs}) calls admin.js's own updateRole()/saveLocs() make.
// This can genuinely fail: supabase/schema.sql's "profiles: admin all" RLS policy only grants a
// profiles UPDATE to `get_my_role() = 'admin'` literally -- NOT 'owner', and NOT a Time Off Admin
// grant (time_off_admins is its own authority tier, scoped to the time_off_* tables only, per this
// file's own header and memory/project-time-off-system.md). A Time Off Admin who isn't role
// 'admin' will see the invite send successfully and the role/store apply attempt fail with a real
// RLS error, surfaced honestly below -- never silently swallowed or reported as success. (A brand
// new `auth.users` row -- and so its `profiles` row, via schema.sql's handle_new_user() trigger --
// is created as soon as the OTP is requested, not only after the person clicks the link; that's why
// this looks the profile up right after sending rather than waiting for a real login, matching
// admin.js's own sendInvite()'s ~2.5s reload-the-list timing.)
//
// The App-access toggle is REAL, interactive UI, and as of THIS pass (2026-12-06, "build this
// out to completion" follow-on) its "Time Off only" position is a GENUINE, independently-enforced
// lockdown, not the role-template approximation this comment used to describe.
//
// **What changed, and why the old version wasn't enough.** The original wiring (same night,
// earlier dispatch) did two things: (1) pin the new user to `manager` (the lowest-privilege role
// template) and (2) write one belt-and-suspenders ALLOW override for the `time-off` panel itself.
// That is an honest approximation, not a hard lock: "every other panel is hidden" was an emergent
// property of `manager`'s own permission template (which still says yes to every perm:null panel
// -- about/workflow/troubleshoot/sage/kb/forms-library/forms-print/role-explainer/quick-capture/
// email-digests/report/task-queue -- and to whatever `manager`'s real perm keys grant), never an
// independent fact about this person. If their role were ever changed later, or if `manager`'s
// template were ever widened for an unrelated reason, they could end up seeing panels they were
// never meant to -- nothing was denying those panels on its own.
//
// **The real mechanism now:** `buildTimeOffOnlyOverrideRows` (src/engine/permissions.js) derives,
// from the live PANELS registry itself, an explicit DENY override for EVERY OTHER registered
// panel (not just the ones a nav section renders -- hub-tab/internal/optional/test-kitchen too,
// since panel-registry.js's isRestrictedToTimeOffOnly checks literally all of them) plus one ALLOW
// for `time-off`, and `savePanelAccessOverridesBatch` writes the whole set in one round trip.
// canSeePanel's own precedence (permissions.js) makes a DENY override win even over a level-1
// role's unconditional admin/owner bypass -- so this lockdown holds even if the person's role is
// later changed to admin, not just today while they're `manager`. The role pin to `manager` below
// is kept as a sane, lowest-privilege DEFAULT (defense in depth, matches every other "App access"
// invite's own sensible starting point) -- it is no longer what does the actual restricting.
// **The one honest residual gap, left exactly as flagged, not hidden:** this denies every panel
// that EXISTS as of the moment it runs. A panel added to the registry after that moment has no
// DENY row yet and falls through to the role template until the lockdown is re-applied -- closing
// that for good would need a schema-level default-deny flag on the profile (a real product
// decision, Tier C, not something to add unattended) rather than more rows. See
// buildTimeOffOnlyOverrideRows' own header comment for the full writeup. Re-running this (the
// "🔒 Apply Time Off only lockdown" button in Admin > Users' Panel Access editor, src/views/
// admin.js) re-covers any panel added since the last run.
// Was: DEFAULT_ROLES.filter(r => r.id !== 'admin' && r.id !== 'owner') -- Owner/Operator accounts
// could not be created from this flow at all, only by editing profiles.role by hand afterward
// (owner ask, 2026-12-06: fix this, plus add 'office_staff'). No filter now -- every real role is
// selectable here, including admin/owner/office_staff; DEFAULT_ROLES' own array order already
// puts office_staff last, right after manager, which is exactly where a brand-new, non-operational
// utility role belongs in this list (see permissions.js's own placement comment on office_staff).
// This used to re-label 'owner' as "Owner / Operator" in THIS dropdown ONLY, because the global
// DEFAULT_ROLES label still read "Owner / Developer" everywhere else at the time (2026-12-06).
// Folded away 2026-12-09 (owner go-ahead, same RBAC dispatch that added profiles.is_developer):
// the GLOBAL label is now "Owner / Operator" (permissions.js's DEFAULT_ROLES itself), so this
// one-dropdown override is redundant -- just use the real list.
const MANUAL_ROLE_OPTIONS = DEFAULT_ROLES;

// Position tag suggestions (owner ask, 2026-12-08) -- a free-text field (datalist, not a hard
// enum) so it never needs a schema migration for a new title; these are just the common ones
// surfaced for convenience. Deliberately separate from DEFAULT_ROLES' own labels -- role drives
// permission templates, this is purely descriptive, for later batch panel-access decisions.
// Moved to constants.js (2026-12-08) and re-exported here so every existing import site in this
// file keeps working unchanged -- see that file's own comment on why it lives there now (lets
// src/views/bulk-import.js, which is opened FROM this file's AdminUsersTab, reuse the same list
// without a circular view-to-view import).
export { POSITION_TAG_SUGGESTIONS };

export function AddUserManuallyModal({ onChanged, onClose, roster = [], createdBy = null }) {
  const customGroups = useCustomLocationGroups();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('manager');
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const [positionTag, setPositionTag] = useState('');
  const [access, setAccess] = useState('timeoff_only');
  // Roster-match hint (owner ask, 2026-12-07: "add eligible employees by searching and importing
  // rather than manual entry, or use manual entry and auto match somehow to full roster") -- most
  // of this ask was already built (RosterInviteModal's search; LinkIdentityModal's name matching
  // for an existing account). The one real gap this modal had: typing a name here with no idea
  // whether that person is ALREADY on the roster waiting for a real invite, which would create a
  // second, disconnected identity instead of reusing the real one. A substring match (3+ chars,
  // case/whitespace-insensitive) against unlinked roster candidates (!personId -- someone who
  // already has an account isn't a duplicate risk here) surfaces that before the admin submits,
  // never blocking the manual path -- some people genuinely aren't on any roster at all.
  const nameMatches = useMemo(() => {
    const q = foldName(name).trim().replace(/\s+/g, ' ');
    if (q.length < 3) return [];
    return roster.filter(r => !r.personId && r.name && foldName(r.name).replace(/\s+/g, ' ').includes(q)).slice(0, 5);
  }, [name, roster]);
  // Time Off Admin grant (owner's own question, 2026-12-06: "if i sent an invite through there
  // and wanted someone to have access to only admin functions in the time off section would that
  // be judged based on role selection?" -- no, it never was: time_off_admins is its own authority
  // tier, completely independent of profiles.role AND of the "Account Access Type" toggle below
  // (which confines overall app-wide PANEL access, a different axis entirely -- see that toggle's
  // own comment). Until now the only way to grant it was a separate step on the person's Users &
  // Balances row after their account already existed. This checkbox drives that SAME real grant
  // at invite time instead -- real, immediate, not deferred.
  const [grantAdmin, setGrantAdmin] = useState(false);
  // Super Admin (owner ask, 2026-12-07: "whatever allows her to do everything and see everything")
  // -- time_off_admins.super_admin already existed as a column and a display pill
  // (AdminAdminsListTab's "Super admin" StatusPill) but had NO way to actually grant it from the
  // UI anywhere in the app; grantTimeOffAdmin() always ran with its superAdmin default (false).
  // Only meaningful when grantAdmin is also on -- reset alongside it so toggling "Regular user"
  // can never leave a stale superAdmin:true waiting to be sent.
  const [superAdmin, setSuperAdmin] = useState(false);
  useEffect(() => { if (!grantAdmin) setSuperAdmin(false); }, [grantAdmin]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  // Role and Account Access Type are independent axes (owner correction, 2026-12-07: "Molly >
  // Admin (locked to Time Off for now)" -- a role of 'admin' PLUS "Time Off only" is a real,
  // supported combination, not a contradiction). This used to force-reset role to 'manager'
  // whenever "Time Off only" was picked, on the theory that the lockdown needed a low-privilege
  // role as a defense-in-depth floor -- removed because, AT THE TIME, buildTimeOffOnlyOverrideRows'
  // DENY rows won even over a level-1 role's unconditional admin/owner bypass, so the lockdown
  // held regardless of role.
  //
  // ⚠️ CORRECTED 2026-12-10 (decision dec-panel-override-admin-bypass-2026-12-05, resolved on The
  // Pass) — canSeePanel's precedence was flipped: admin/owner's level-1 bypass now runs BEFORE
  // the override lookup, so a DENY no longer reaches an admin/owner account AT ALL. The specific
  // "Molly > Admin, locked to Time Off" combination this comment was written to support no
  // longer actually locks her to Time Off — she would see everything, same as any other admin.
  // Still NOT reverting the 2026-12-07 decision to leave role/access independently pickable (that
  // remains correct for every role below admin/owner, and un-reverting it would be a product call
  // this dispatch doesn't have standing to make) — instead the UI below now warns explicitly when
  // admin/owner + "Time Off only" are picked together, so nobody re-learns this the hard way by
  // onboarding someone and finding the lockdown silently didn't hold. If the real goal is "sees
  // only Time Off," the role must be below admin/owner; if the role genuinely needs to be
  // admin/owner, "Time Off only" cannot do anything for them.

  // Stage-then-send (owner ask, 2026-12-08: "is it possible to build the profile, then send the
  // invite... I don't want them waiting on me to be at console"). profiles.id is a foreign key to
  // auth.users.id, so the profile literally cannot exist before signInWithOtp creates the auth
  // user -- but role/accessible_locs/position_tag can be staged in pending_invites FIRST, and
  // handle_new_user()'s trigger (schema.sql) consumes a matching row ATOMICALLY in the same
  // transaction that creates the profile. That closes the window completely: no poll-then-UPDATE
  // race, no best-effort failure mode for the RLS-governed fields. Only the panel_access_overrides
  // lockdown and the time_off_admins grant still need the real profile id (they're app-level
  // writes whose panel-id/table knowledge lives in JS, not SQL -- replicating panel-registry.js's
  // panel list in a trigger would be exactly the kind of drift this codebase's standing rules
  // warn against), so those two stay a short post-send poll, same as before -- but that's a
  // UI-visibility concern, not a cross-store DATA-scope one, so the stakes are lower.
  // Stage only, no email (owner, 2026-12-20: keep the flow consistent with "Invite from Employee Roster"). The person
  // lands under Users > Staged and the invite is sent from there; see stageRosterInvite's header for what is staged
  // and what applies it later. An email that already has an account is updated directly and nothing is sent.
  async function stage() {
    if (!name.trim() || !email.trim()) { setMsg('Full name and email are both required.'); return; }
    setSaving(true); setMsg('');
    const emailTrim = email.trim();
    const accessLocs = locValue.level === 'all' ? null : locationSelectorLocs(locValue, locTree());
    const timeOffOnly = access === 'timeoff_only';

    const existing = await applyInviteToExistingProfile(supabase, emailTrim, {
      role, accessibleLocs: accessLocs, positionTag: positionTag.trim() || null });
    if (existing.existing && existing.error) {
      setMsg(`Could not apply role/stores to their existing account (${existing.error.message}). Nothing was changed.`);
      setSaving(false);
      return;
    }
    if (existing.existing) {
      let note = 'They already have an account; role and stores updated.' + tenantNote(existing);
      if (existing.id && (timeOffOnly || grantAdmin)) note += await _applyTimeOffAccess(existing.id, { timeOffOnly, grantAdmin, superAdmin, note: 'Added via Time Off > Users, Time Off only' });
      setSaving(false);
      setMsg(note);
      onChanged();
      return;
    }
    const stageRes = await stagePendingInvite({
      email: emailTrim, role, accessibleLocs: accessLocs, positionTag: positionTag.trim() || null,
      accessType: access, grantAdmin, superAdmin, createdBy,
      stagedName: name.trim(), stagedLoc: accessLocs && accessLocs.length === 1 ? accessLocs[0] : undefined,
    });
    if (stageRes?.error) {
      setMsg(`Could not stage ${name.trim()} (${stageRes.error}). Try again.`);
      setSaving(false);
      return;
    }
    setSaving(false);
    setMsg(`${name.trim()} is staged. Send the invite from Users when you're ready.` + (existing.limitedViewNote ? ' ' + existing.limitedViewNote : ''));
    onChanged();
  }

  return h(ToModal, { title: 'Add a user manually', subtitle: 'Stages them under Users. No email is sent; send the invite from Users when you are ready.', onClose },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Full name'),
        h('input', { type: 'text', value: name, onChange: e => setName(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      nameMatches.length > 0 && div({ style: { fontSize: 11.5, color: 'var(--warn)', background: 'var(--surf2)', borderRadius: 8, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 3 } },
        div({ style: { fontWeight: 700 } }, nameMatches.length === 1 ? 'Possible match already on the roster:' : `${nameMatches.length} possible matches already on the roster:`),
        nameMatches.map(r => div({ key: r.key, style: { color: 'var(--text2)' } }, `${r.name} · ${r.loc ? sName(r.loc) : 'District/patch'}`)),
        div({ style: { color: 'var(--text3)' } }, 'If this is the same person, close this and use "Invite from Employee Roster" instead -- a manual add here creates a separate account rather than connecting to their real roster record.')),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Email'),
        h('input', { type: 'email', value: email, onChange: e => setEmail(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Role'),
        h('select', { value: role, onChange: e => setRole(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          MANUAL_ROLE_OPTIONS.map(r => h('option', { key: r.id, value: r.id }, r.label))),
        access === 'timeoff_only' && (role === 'admin' || role === 'owner')
          ? div({ style: { fontSize: 10.5, color: '#ef4444', marginTop: 3, fontWeight: 600 } },
              phLabel('warning', 'Admin/owner are unconditionally un-restrictable (dec-panel-override-admin-bypass-2026-12-05) -- the "Time Off only" lockdown below will NOT actually confine this person. The invite will not be sent like this. For a business owner who should see only Time Off, pick VP and set the Position Tag to Owner or Operator (they still get no allotments). Use admin/owner only when the person genuinely needs full access.', { top: true }))
          : access === 'timeoff_only' && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, 'Independent of "Time Off only" below -- any role below admin/owner can be combined with the lockdown.')),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store / scope'),
        // multi: true -- a business owner/operator or patch-spanning hire often needs an arbitrary
        // combination of stores that doesn't line up with any existing State/Patch grouping (owner
        // request, 2026-12-06). The same picker visit-readiness.js already ships for exactly this:
        // pick individual stores freely, or use "+ Add group…" to bulk-add/remove a whole
        // State/Patch at once as a shortcut, never a constraint -- any store can still be added or
        // dropped on its own regardless of which groups it belongs to.
        h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: locValue, onChange: setLocValue })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Position tag (optional)'),
        h('input', { type: 'text', list: 'position-tag-options', value: positionTag, onChange: e => setPositionTag(e.target.value), placeholder: 'e.g. GM, AM, Office Staff',
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
        h('datalist', { id: 'position-tag-options' }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t })))),
      div(null,
        // Renamed from "App access" (owner ask, 2026-12-06) -- unchanged underneath, still the
        // same real panel-access-lockdown toggle described in this component's own header comment.
        div({ style: { fontSize: 11, color: 'var(--text2)', marginBottom: 4 } }, 'Account Access Type'),
        h(SegmentedPills, { value: access, onChange: setAccess, options: TIME_OFF_INVITE_ACCESS_OPTIONS }),
        access === 'timeoff_only' && div({ style: { fontSize: 11, color: 'var(--text2)', marginTop: 6, lineHeight: 1.4 } },
          '"Time Off only" writes an explicit Deny for every other panel in the app (not just a role-based narrowing) plus a guaranteed Allow for Time Off -- holds through any later role change, EXCEPT a promotion to admin/owner specifically, which is always unconditionally un-restrictable (dec-panel-override-admin-bypass-2026-12-05) and overrides the lockdown. One other known limit: a panel added to the app after this is applied isn\'t covered until the lockdown is re-applied (Admin > Users > 🧩 Panel Access).')),
      div(null,
        // Separate from Account Access Type above -- that toggle confines WHICH PANELS this
        // person can see app-wide; this one grants Time Off Admin, a flat authority tier scoped
        // only to the Time Off panel's own admin surfaces (Users & Balances, Reports, Settings,
        // every request). The two are independent and can be combined any way (e.g. "Time Off
        // only" + "Time Off Admin" for a business owner/operator who only needs to administer
        // time off and nothing else in the app).
        div({ style: { fontSize: 11, color: 'var(--text2)', marginBottom: 4 } }, 'Time Off Admin'),
        h(SegmentedPills, { value: grantAdmin ? 'admin' : 'user', onChange: v => setGrantAdmin(v === 'admin'), options: [{ id: 'user', label: 'Regular user' }, { id: 'admin', label: 'Time Off Admin' }] }),
        div({ style: { fontSize: 11, color: 'var(--text2)', marginTop: 6 } },
          grantAdmin
            ? 'Grants Time Off Admin when their invite is sent -- full access to Users, Reports, Settings, and every request.'
            : 'No Time Off Admin access -- sees and requests their own time off (plus whoever they oversee via Role, if anyone).'),
        grantAdmin && div({ style: { marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 } },
          h('input', { type: 'checkbox', id: 'super-admin-toggle', checked: superAdmin, onChange: e => setSuperAdmin(e.target.checked),
            style: { width: 16, height: 16, cursor: 'pointer' } }),
          lbl({ htmlFor: 'super-admin-toggle', style: { fontSize: 11.5, color: 'var(--text2)', cursor: 'pointer' } }, 'Super Admin -- no restrictions within Time Off')),
      ),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--text2)' } }, msg),
      div({ style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
        btn({ onClick: onClose, style: { padding: '10px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontWeight: 700 } }, 'Cancel'),
        btn({ onClick: stage, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Staging…' : 'Stage')),
    ),
  );
}

// ============================================================================
// Profile / Settings screen (2026-12-06, coordinator-requested addition) -- mirrors Profile.dc.html
// exactly: a "← Back" link, identity row, "Who approves your requests" card, a Notifications card
// with toggles, an Account card, and a Sign Out button.
//
// ⚠️ CORRECTED 2026-12-09: this comment used to claim this screen "is reached from the global
// top-nav avatar menu" -- measured false (grepped every file outside this one; zero render call
// sites) until this same dispatch actually wired shell.js's ProfileMenu to call it... except it
// doesn't call THIS screen at all, it calls ChangeEmailBtn (src/components/AuthGate.js), the one
// real piece of this screen's own logic worth sharing app-wide. This screen itself still mounts
// only from inside Time Off (wherever a caller does pass `h(TimeOffProfileScreen, { me, onBack })`
// -- deliberately SELF-CONTAINED, not depending on TimeOffPanel's own loaded state tree. It loads
// just the slice of data its own "Who approves your requests" card needs (routing + the eligible
// roster) the same way TimeOffPanel.loadAll does, and degrades to an honest "couldn't load"
// message if that read fails -- never a blank crash. `me` needs at least
// {id, name, email, role, accessible_locs, person} (the same shape TimeOffPanel's own `me` state
// already is).
//
// Forced light (same [data-timeoff-root] rule as the rest of this file, meridian.css) -- this
// screen renders white/light regardless of the app's current theme, same as every other Time Off
// surface.
//
// Built out to completion (2026-12-06 follow-up dispatch) -- both controls below were stubs as of
// the comment this replaces; current state:
//   - Change sign-in email -- REAL, via ChangeEmailBtn (src/components/AuthGate.js, extracted
//     2026-12-09 so shell.js's app-wide ProfileMenu could reuse the identical logic instead of a
//     second copy): calls supabase.auth.updateUser({ email }), the same real Supabase auth call
//     AuthGate.js's own password screens already use. Supabase sends its own confirmation email on
//     a successful call and the sign-in email does NOT change until that link is clicked -- no
//     second confirmation mechanism is built here, this screen just renders the shared button.
//   - Notification preferences -- REAL persistence now: a `user_settings` row (key
//     'timeoff_notif_prefs'), via the same pushBlob/hydrateBlob cloud-mirror pattern SAGE's
//     thread/session state and Model Assignment already use (src/lib/blob-sync.js) -- cross-
//     device, not localStorage-only, per CLAUDE.md's "every new persistent data type goes into
//     Supabase" rule. localStorage stays the instant-read path; cloud wins when newer.
//   - Delivery, as of the 2026-12-07 push dispatch:
//       · In-app (the 🔔 bell): REAL and wired, for request submit (notifies the first approver)
//         and approve/deny (notifies the requester) -- src/lib/supabase.js's notifyTimeOffEvent(),
//         a personal, ONE-recipient app_notifications row (target_user_ids), not a tenant-wide
//         broadcast. This required fixing a real gap: the bell used to show every row to every
//         signed-in user regardless of targeting (fine for a broadcast alert, wrong for a
//         personal one) -- see src/engine/app-notifications.js's isNotificationForUser().
//       · Device push ("Push notifications on this device" above): REAL now. The three gaps the
//         previous version of this comment listed are all closed: (a) a client-callable entry
//         point -- supabase/functions/send-push, called fire-and-forget from notifyTimeOffEvent()
//         itself; (b) per-user push targeting -- scripts/lib/notification-targets.mjs's
//         resolveTargetUserIds(), shared by both the Node delivery path and this new function, so
//         target_user_ids (not just target_roles) now resolves to one specific person's own
//         subscription(s); (c) THIS toggle's own saved value is checked -- but server-side, inside
//         send-push, because user_settings is strictly own-row RLS and the approver's/requester's
//         browser (whoever triggers the OTHER person's notification) can never read it. See
//         notifyTimeOffEvent()'s own header comment for exactly why the check sits there instead
//         of here. ⚠️ Deploy itself (`supabase functions deploy send-push`) + the VAPID secrets
//         were NOT run from this session -- see memory/finding-timeoff-push-delivery-2026-12-07.md.
//       · Email ("Email reminders" above): REAL now too (2026-12-07 follow-on dispatch, same day).
//         The domain blocker this comment used to cite is resolved -- the owner registered
//         meridianbi.app, verified a dedicated `notify.meridianbi.app` sending subdomain in
//         Resend, and resend-notify.mjs's RESEND_FROM now uses it. send-push/index.ts sends the
//         SAME way push does: this toggle's own saved value ('email', not 'push') is checked
//         server-side via the identical user_settings read, for the identical own-row-RLS reason.
//         ⚠️ BUT the owner added a safety gate mid-dispatch, and it is still live: no one but the
//         owner is actually using this app yet, so every Time Off email currently lands in the
//         OWNER's own inbox regardless of whose event it is -- never a real employee's address.
//         send-push/index.ts's TIMEOFF_EMAIL_TO_OWNER_ONLY constant is the one line that changes
//         once other users are actually onboarded; the preference-checking logic around it does
//         not need to change. Deploy itself + RESEND_API_KEY as an Edge Function secret (a
//         SEPARATE store from the GitHub Actions secret of the same name) were NOT run from this
//         session either, same as push's VAPID secrets -- see
//         memory/finding-timeoff-email-delivery-2026-12-07.md.
//       · "Weekly coverage email" (2026-12-22): REAL. scripts/timeoff-coverage-digest.mjs reads this
//         toggle (key COVERAGE_EMAIL_PREF, 'coverageEmail') server-side every Monday; only an explicit
//         false opts out, so it is ON for anyone who never touched it. Shown only to roles that get a
//         digest (receivesCoverageDigest). It replaces the old "Weekly who's off digest" toggle, whose
//         'digest' key defaulted to false and was saved as false by anyone who flipped another toggle,
//         so reusing that key would have opted people out who never chose to.
//   - Sign Out calls the SAME `supabase.auth.signOut()` AuthGate.js's own real sign-out button
//     already calls -- a real action, not a stub, unchanged by this pass.
const _NOTIF_PREFS_KEY = 'mf_timeoff_notif_prefs_v1';
const _NOTIF_PREFS_SETTING = 'timeoff_notif_prefs';

function ToggleSwitch({ on, onChange, label, disabled = false }) {
  return h('button', {
    type: 'button', role: 'switch', 'aria-checked': !!on, disabled, onClick: () => onChange(!on), 'aria-label': label,
    style: { width: 42, height: 24, borderRadius: 999, border: 'none', position: 'relative', flexShrink: 0, cursor: 'pointer', background: on ? 'var(--text)' : 'var(--bdr2)' },
  },
    span({ style: { position: 'absolute', top: 3, left: on ? 21 : 3, width: 18, height: 18, borderRadius: '50%', background: 'var(--surf)', transition: 'left .15s' } }));
}

const _acctBtn = { padding: '9px 14px', fontSize: 13, fontWeight: 700, borderRadius: 8, color: 'var(--text)', border: '.5px solid var(--bdr)' };

export function TimeOffProfileScreen({ me, onBack }) {
  const [routing, setRouting] = useState([]);
  const [tempCoverage, setTempCoverage] = useState([]);
  const [roster, setRoster] = useState([]);
  const [staffAssignments, setStaffAssignments] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [prefs, setPrefs] = useState({ push: true, email: true, digest: false, [COVERAGE_EMAIL_PREF]: true });

  useEffect(() => {
    (async () => {
      try {
        const [routeRows, tempRows, profRows, lzRoster, lzContact, assignRows] = await Promise.all([
          loadTimeOffApprovalRouting(), loadTimeOffTempCoverage(), loadTimeOffEligibleProfiles(), loadLifelenzEmployeeRoster(), loadLifelenzEmployeeContact(), loadStaffAssignments(),
        ]);
        setRouting(activeRoutingRows(routeRows || [], profRows || []));
        setTempCoverage(tempRows || []);
        setStaffAssignments(assignRows || []);
        setRoster(buildEligibleRoster({ profiles: profRows || [], staffAssignments: assignRows || [], lifelenzRoster: lzRoster || [], lifelenzContact: lzContact || [] }));
      } catch (e) { setLoadError(true); }
    })();
    // Cross-device now (was localStorage-only) -- local first (instant), cloud applied after if
    // newer. See src/lib/blob-sync.js's own header for the savedAt merge rule.
    hydrateBlob(_NOTIF_PREFS_KEY, _NOTIF_PREFS_SETTING, (blob) => setPrefs(p => ({ ...p, push: blob.push, email: blob.email, digest: blob.digest, [COVERAGE_EMAIL_PREF]: blob[COVERAGE_EMAIL_PREF] !== false })));
  }, []);

  function setPref(key, val) {
    setPrefs(p => {
      const next = { ...p, [key]: val };
      pushBlob(_NOTIF_PREFS_KEY, _NOTIF_PREFS_SETTING, next);
      return next;
    });
  }

  const loc = singleRealLoc(me?.accessible_locs) ? unpadLoc(singleRealLoc(me.accessible_locs)) : null;
  const storeLabel = loc ? sName(loc) : (isNoStoresScope(me?.accessible_locs) ? 'No stores assigned yet' : (me?.accessible_locs?.length > 1 ? 'Multiple stores' : 'District / patch'));

  const chain = useMemo(() => {
    if (loadError) return null;
    const raw = resolveApprovalChain({ personId: me?.id, loc, routingRows: routing, personKey: me?.person, staffAssignments, patchByLoc: _patchByLoc, tempCoverageRows: tempCoverage });
    return previewApprovalChain(raw, roster, approverNamesFromRouting(routing)).map((p, i) => ({ ...p, escalateAfterHours: raw[i].escalateAfterHours }));
  }, [loadError, me?.id, me?.person, loc, routing, staffAssignments, roster, tempCoverage]);

  async function doSignOut() { await supabase.auth.signOut(); }

  return div({ 'data-timeoff-root': '', style: { background: 'var(--bg)', minHeight: '100%', padding: '40px 24px 60px' } },
    div({ style: { maxWidth: 640, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 } },
      onBack && btn({ onClick: onBack, type: 'button', style: {
        display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: 'var(--text2)',
        background: 'none', border: 'none', padding: 0, cursor: 'pointer', alignSelf: 'flex-start',
      } }, phLabel('arrow-left', 'Back', { size: 'md' })),

      div({ style: { display: 'flex', alignItems: 'center', gap: 16 } },
        h(Avatar, { name: me?.name || me?.email || '?', color: roleColor(me?.role), size: 58 }),
        div(null,
          div({ style: { fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em' } }, me?.name || me?.email || 'You'),
          div({ style: { fontSize: 13.5, color: 'var(--text2)', marginTop: 2 } },
            `${isExemptOwner({ positionTag: me?.position_tag }) ? me.position_tag : roleLabelOf(me?.role)} · ${storeLabel}${me?.person ? ' · ID ' + me.person : ''}`)),
      ),

      card(div({ style: { padding: 20, display: 'flex', flexDirection: 'column', gap: 12 } },
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Who approves your requests'),
        loadError ? div({ style: { fontSize: 12.5, color: 'var(--text3)' } }, 'Could not load your approval chain right now.')
          : !chain || !chain.length ? div({ style: { fontSize: 12.5, color: 'var(--text3)' } }, 'Your request goes to your Time Off admins for approval.')
          : div(null,
              div({ style: { display: 'flex', alignItems: 'center', gap: 12 } },
                h(Avatar, { name: chain[0].name, color: roleColor(chain[0].role), size: 34 }),
                div({ style: { flex: 1 } },
                  div({ style: { fontSize: 14, fontWeight: 700 } }, chain[0].name, chain[0].role && span({ style: { fontWeight: 600, color: 'var(--text3)' } }, ' · ' + roleLabelOf(chain[0].role))),
                  div({ style: { fontSize: 12, color: 'var(--text2)' } },
                    chain[0].escalateAfterHours ? `Moves to a backup after ${chain[0].escalateAfterHours} hours with no action` : 'No automatic escalation configured'))),
              chain.length > 1 && div({ style: { fontSize: 12.5, color: 'var(--text3)', paddingLeft: 46, marginTop: 4 } },
                'Backup: ' + chain.slice(1).map(s => s.role ? `${s.name} (${roleLabelOf(s.role)})` : s.name).join(' → ')),
            )),
      ),

      card(div({ style: { padding: 20, display: 'flex', flexDirection: 'column', gap: 16 } },
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Notifications'),
        div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: -8, lineHeight: 1.5 } },
          'Choose how you hear about your time off. You always see alerts under the bell in the app.'),
        [
          { key: 'push', label: 'Push notifications on this device', sub: 'Request approved/denied, reminders to act, balance changes' },
          { key: 'email', label: 'Email reminders', sub: 'A backup channel if push is off or unreachable' },
          receivesCoverageDigest(me?.role, me?.position_tag) && { key: COVERAGE_EMAIL_PREF, label: 'Weekly coverage email', sub: 'Monday 8am: requests waiting on you, who is off this week and next, overlaps and low balances for your stores' },
        ].filter(Boolean).map(row => div({ key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 } },
          div(null,
            div({ style: { fontSize: 14, fontWeight: 700 } }, row.label),
            div({ style: { fontSize: 12, color: 'var(--text2)', marginTop: 2 } }, row.sub)),
          h(ToggleSwitch, { on: prefs[row.key], label: row.label, onChange: v => setPref(row.key, v) }))),
      )),

      card(div({ style: { padding: 20, display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { fontSize: 13, fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Account'),
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          span({ style: { fontSize: 14, color: 'var(--text2)' } }, 'Email'),
          span({ style: { fontSize: 14, fontWeight: 700 } }, me?.email || '—')),
        // Shared with shell.js's app-wide ProfileMenu (owner ask, 2026-12-09) -- one real
        // implementation (src/components/AuthGate.js's ChangeEmailBtn), not two copies of the
        // same supabase.auth.updateUser({email}) + confirmation-link flow.
        // Same for the password (owner, 2026-12-29: "a way for users to change password in app").
        div({ style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h(ChangeEmailBtn, { currentEmail: me?.email, style: _acctBtn }),
          h(ChangePasswordBtn, { style: _acctBtn })),
      )),

      btn({ onClick: doSignOut, type: 'button', style: {
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, background: 'var(--surf)', color: 'var(--crit)',
        fontWeight: 700, fontSize: 14, padding: 13, border: '1.5px solid var(--crit)', borderRadius: 11, cursor: 'pointer',
      } }, 'Sign Out'),
    ),
  );
}

// ── Log Partial Day (owner ask, 2026-12-08) ──────────────────────────────────────────────────────
// Admin-only. Creates a REAL, already-approved time_off_requests row for a fractional amount of
// days -- not a raw balance edit (that's what the "Adjust" button next to it already does; see
// its own comment above AdminUsersTab for why that one stays a balance-only tool). Reuses
// submitTimeOffRequest/decideTimeOffRequest verbatim, the SAME two functions the self-service
// RequestTab and Approvals already call -- so this entry is indistinguishable downstream (Team
// Calendar, reports, the balance-deduction trigger) from a normal employee-submitted, admin-
// approved request. Self-service itself is untouched and stays whole-day-only.
// Holiday bucket is deliberately NOT offered here (owner-confirmed, 2026-12-08) -- it's already
// hard-locked to exactly 1 whole day by its own CHECK constraint
// (schema-time-off-holiday-2026-12-08.sql), a separate schema decision from this feature.
// Balance preview (owner, 2026-12-20: "show the removal from allotment prior to hitting record ... on all the screens
// like it"). One line: current balance -> balance after, with the change. `label` says when it happens ("After you log
// it", "If approved"): on a request nothing comes off until it is approved. `before` null = no allotment on file.
export function BalancePreview({ before, after, days, bucket, policies, label = 'After', missing = null, compact = false }) {
  if (before == null) return missing ? div({ 'data-balance-preview': 'missing', style: { fontSize: 11.5, color: 'var(--text3)' } }, missing) : null;
  const neg = after != null && after < 0;
  const small = { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' };
  if (compact) {
    return div({ 'data-balance-preview': bucket, style: { fontSize: 11.5, color: 'var(--text2)' } },
      `${BUCKET_LABEL[bucket] || bucket}: ${fmtDaysAmount(before, policies, bucket)} \u2192 `,
      span({ style: { fontWeight: 800, color: neg ? 'var(--crit)' : 'var(--text)' } }, after != null ? fmtDaysAmount(after, policies, bucket) : '\u2014'),
      ` ${label.toLowerCase()}`);
  }
  return div({ 'data-balance-preview': bucket, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)' } },
    div(null, div({ style: small }, 'Current balance'), div({ style: { fontSize: 16, fontWeight: 800 } }, fmtDaysAmount(before, policies, bucket))),
    span({ style: { color: 'var(--text3)', display: 'inline-flex' }, 'aria-hidden': 'true' }, h(Ph, { name: 'arrow-right', size: 'lg' })),
    div(null, div({ style: small }, label), div({ 'data-balance-after': true, style: { fontSize: 16, fontWeight: 800, color: neg ? 'var(--crit)' : 'var(--text)' } }, after != null ? fmtDaysAmount(after, policies, bucket) : '\u2014')),
    div({ style: { fontSize: 11, color: 'var(--text3)', textAlign: 'right' } }, `\u2212${fmtDaysCount(days, policies, bucket)}`));
}

function LogPartialDayModal({ row, onClose, onSaved, me, balances = [], policies }) {
  const [bucket, setBucket] = useState('vacation');
  const [date, setDate] = useState(dKey(new Date()));
  const [daysStr, setDaysStr] = useState('0.5');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const days = Number(daysStr);
  const valid = isValidPartialDays(days);
  // Balance preview (owner, 2026-12-20): what this entry takes off, before Log entry. The balance row is the one
  // for the date's year, which is the year enforce_time_off_balance deducts from.
  const bal = balances.find(b => b.personId === row.personId && b.bucket === bucket && Number(b.year) === Number(String(date || '').slice(0, 4))) || null;
  const before = bal ? availableDays(bal) : null;
  const after = before != null && valid ? before - days : null;

  async function submit() {
    if (!valid) { setMsg('Enter a positive number of days in 0.25-day increments (e.g. 0.5, 0.75, 1.25).'); return; }
    setSaving(true); setMsg('');
    const { error, id } = await submitTimeOffRequest({
      personId: row.personId, loc: row.loc, bucket, startDate: date, endDate: date, daysRequested: days,
      note: note || `Logged by admin (${me?.name || me?.email || 'admin'})`,
    });
    if (error) { setSaving(false); setMsg('Could not log: ' + error); return; }
    const dec = await decideTimeOffRequest({ id, status: 'approved' });
    setSaving(false);
    if (dec.error) { setMsg('Entry created, but could not auto-approve: ' + dec.error); return; }
    onSaved();
    onClose();
  }

  return h(ToModal, { title: `Log Partial Day — ${row.name}`, subtitle: 'Creates a real, already-approved time off entry for a fractional amount of days', onClose },
    div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, display: 'block', marginBottom: 4 } }, 'Bucket'),
        h('select', { value: bucket, onChange: e => setBucket(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: 'vacation' }, 'Vacation'), h('option', { value: 'pto' }, 'PTO'))),
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, display: 'block', marginBottom: 4 } }, 'Date'),
        h('input', { type: 'date', value: date, onChange: e => setDate(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, display: 'block', marginBottom: 4 } }, 'Days (0.25 increments)'),
        h('input', { type: 'number', step: '0.25', min: '0.25', value: daysStr, onChange: e => setDaysStr(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      h('textarea', { value: note, onChange: e => setNote(e.target.value), placeholder: 'Note (optional)', rows: 2,
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' } }),
      valid && h(BalancePreview, { before, after, days, bucket, policies, label: 'After you log it', missing: `No ${BUCKET_LABEL[bucket] || bucket} allotment is on file for ${String(date || '').slice(0, 4)}.` }),
      msg && div({ style: { fontSize: 12, color: 'var(--crit)' } }, msg),
      btn({ onClick: submit, disabled: saving || !valid,
        style: { padding: '10px 20px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: (saving || !valid) ? .6 : 1, alignSelf: 'flex-start' } },
        saving ? 'Logging…' : 'Log entry'),
    ));
}

// ── Record Time Off (owner ask, 2026-12-20; widened 2026-12-21) ─────────────────────────────────
// Was "Record Vacation". Office staff asked (via the owner, 2026-12-21) for the same screen to cover
// Vacation, PTO and Holiday, to catch time off someone never entered in the app or entered wrong.
// Pick the type, look the person up, see what they have left of that type for the year, enter First
// day / Last day, save. Wording says "Remaining" rather than "Available" (owner, 2026-12-20).
// Save path is exactly LogPartialDayModal's: submitTimeOffRequest then decideTimeOffRequest
// 'approved'. The approval is what deducts the balance (enforce_time_off_balance), and the same
// two calls write the audit log, put it on the Team Calendar/Reports/history and notify the
// employee. Remove = cancelTimeOffRequest; the same trigger hands an approved entry's days back
// (its "Transition OUT of approved" branch).
// The balance trigger (enforce_time_off_balance) refuses an approval larger than what is left, so
// an entry over the remaining amount can never save: the button is disabled and the screen says to
// add days with Adjust on the Users tab first.
// Amounts are typed in the type's display unit (hours when Settings shows that type in hours, which
// PTO usually is) and stored as days (fromDisplayAmount). Holiday is always one day inside its own
// month, the same rules RequestTab applies (holidayMonthInfo / holidayMonthAlreadyUsed /
// holidayAdjacencyConflict), which the database also enforces for admins.
// Backdating (a First day before today): any Time Off admin may (owner, 2026-12-21), decided by
// canBackdateTimeOff() in engine/time-off.js, client-side only (see its own comment).
const _rvInput = { width: '100%', padding: '10px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 14, boxSizing: 'border-box' };
const _rvLabel = { fontSize: 11, color: 'var(--text2)', fontWeight: 700, display: 'block', marginBottom: 4 };
const _RV_TYPES = ['vacation', 'pto', 'holiday'];
// The type as a word inside a sentence ("2 days of PTO", "no vacation left").
const _rvWord = bucket => bucket === 'pto' ? 'PTO' : bucket === 'holiday' ? 'holiday' : 'vacation';
function _rvRange(start, end) {
  if (!start || !end) return '';
  const md = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const y2 = end.slice(0, 4);
  if (start === end) return `${md(start)}, ${y2}`;
  if (start.slice(0, 4) === y2) return `${md(start)} – ${md(end)}, ${y2}`;
  return `${fmtDate(start)} – ${fmtDate(end)}`;
}
// "3 vacation days" / "1 holiday day" in days mode; "16.0 hrs of PTO" in hours mode.
function _rvAmountOf(days, policies, bucket) {
  if (displayUnitLabel(policies, bucket) === 'hrs') return `${fmtDaysCount(days, policies, bucket)} of ${_rvWord(bucket)}`;
  const n = Number(days) || 0;
  return `${n} ${_rvWord(bucket)} day${n === 1 ? '' : 's'}`;
}
// The database's own wording, in office-staff words, for the type being recorded.
function _rvPlainError(err, bucket = 'vacation', policies = null) {
  const s = String(err || '');
  const word = _rvWord(bucket);
  let m = /Insufficient \w+ balance: ([\d.]+) available/i.exec(s);
  if (m) return `They don't have enough ${word} left (${fmtDaysCount(Number(m[1]), policies, bucket)} remaining).`;
  if (/No \w+ balance on file/i.test(s)) return `No ${word} allotment is on file for that year.`;
  if (/holiday_one_per_month/i.test(s)) return 'They already have a holiday day on record in that month. Only one per named holiday per year.';
  if (/Holiday requests cannot be adjacent/i.test(s)) return 'A holiday can\u2019t be next to a vacation or PTO day.';
  return s;
}
export function AdminRecordTimeOffTab({ roster = [], pendingInvites = [], profiles = [], accountStatus = [], balances = [], requests = [], policies, me, admins = [], isTimeOffAdmin = false, blackouts = [], onChanged, demoMode = false }) {
  const yearOptions = [YEAR(), YEAR() + 1];
  const [year, setYear] = useState(YEAR());
  const [bucket, setBucket] = useState('vacation');
  const [query, setQuery] = useState('');
  const [personId, setPersonId] = useState(null);
  // An admin's own time off is decided by someone else (owner, 2026-12-23); the database refuses it. Asked up front so the
  // form says so before anything is entered. null = not known, then the database decides on save.
  const [ownOk, setOwnOk] = useState(null);
  useEffect(() => {
    if (demoMode) return undefined;
    let live = true;
    loadMayApproveOwnTimeOff().then(v => { if (live) setOwnOk(v); }).catch(() => {});
    return () => { live = false; };
  }, [me?.id, demoMode]);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [daysStr, setDaysStr] = useState(''); // the amount as typed, in the type's display unit (days or hours)
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null); // { tone: 'good'|'crit', text }
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [removingId, setRemovingId] = useState(null);

  // Same people list as the Users tab (usersPanelRows over the roster + staged invites), minus
  // deactivated people and staged-only rows that have no account yet (nothing to record against).
  const people = useMemo(() => {
    const staged = buildStagedInviteRows(pendingInvites, { profiles });
    const deactivated = new Set((accountStatus || []).filter(s => s.status === 'deactivated').map(s => s.personId));
    const seen = new Set();
    return usersPanelRows(roster, staged).filter(r => {
      if (!r.personId || deactivated.has(r.personId) || seen.has(r.personId)) return false;
      seen.add(r.personId); return true;
    }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [roster, pendingInvites, profiles, accountStatus]);
  const person = personId ? people.find(p => p.personId === personId) || null : null;
  const q = query.trim().toLowerCase();
  // Every word in any order, then close spellings if nobody matches (searchPeopleByName, 2026-12-21). Still shows 8;
  // Browse lists everyone.
  const search = useMemo(() => !person && q ? searchPeopleByName(people, q) : { rows: [], approximate: false }, [people, person, q]);
  const matches = search.rows.slice(0, 8);
  const [browseOpen, setBrowseOpen] = useState(false);
  const storeOf = p => (p.loc ? sName(p.loc) : 'District/patch');

  const word = _rvWord(bucket);
  const label = BUCKET_LABEL[bucket] || bucket;
  const isHoliday = bucket === 'holiday';
  const inHours = displayUnitLabel(policies, bucket) === 'hrs';
  const unitTitle = inHours ? 'Hours' : 'Days';
  const quarter = toDisplayAmount(0.25, policies, bucket); // the smallest step, in the display unit
  const balOf = b => person ? balances.find(x => x.personId === person.personId && x.bucket === b && Number(x.year) === Number(year)) || null : null;
  const bal = balOf(bucket);
  const remaining = bal ? availableDays(bal) : null;
  const granted = bal ? (Number(bal.grantedDays) || 0) + (Number(bal.carriedInDays) || 0) + (Number(bal.adjustedDays) || 0) : null;
  const personReqs = person ? requests.filter(r => r.personId === person.personId) : [];
  const entries = personReqs.filter(r => r.bucket === bucket && String(r.startDate || '').slice(0, 4) === String(year))
    .slice().sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // Backdating (office-staff ask, 2026-12-21; owner: "Let all admins backdate"): canBackdateTimeOff() is the one
  // place the rule lives. Anyone it refuses gets a First day picker that starts at today.
  const today = dKey(new Date());
  const backdateOK = canBackdateTimeOff({ me, admins, isTimeOffAdmin });
  const yMin = `${year}-01-01`, yMax = `${year}-12-31`;
  const minStart = backdateOK || today < yMin ? yMin : today;

  // Holiday is always one day (time_off_requests_holiday_one_day_check), so its amount is fixed at 1.
  const days = isHoliday ? 1 : fromDisplayAmount(daysStr, policies, bucket);
  const spanDays = daysRequested(start, end);
  const holidayMonth = isHoliday && start ? holidayMonthInfo(start) : null;
  const holidayUsed = isHoliday && start && person ? holidayMonthAlreadyUsed({ personId: person.personId, startDate: start, otherRequests: requests }) : null;
  const holidayNextTo = isHoliday && start && person ? holidayAdjacencyConflict({ personId: person.personId, startDate: start, otherRequests: requests }) : null;
  const blacked = person && start && end ? blackoutOverrideInfo({ request: { startDate: start, endDate: end, loc: person.loc, role: person.role }, blackouts, myId: me?.id, profilesById: Object.fromEntries(profiles.map(p => [p.id, p])) }) : null;
  let problem = null;
  const ownBlocked = !!person && person.personId === me?.id && ownOk === false;
  if (ownBlocked) problem = 'You can\'t record your own time off. Send it from My Time Off and another approver will decide.';
  else if (!start || !end) problem = isHoliday ? 'Pick the day.' : 'Pick a First day and a Last day.';
  else if (start > end) problem = 'First day must be on or before Last day.';
  else if (start < yMin || end > yMax) problem = isHoliday ? `The day must be in ${year}.` : `Both days must be in ${year}.`;
  else if (!backdateOK && start < today) problem = 'Only a Time Off admin can record days before today. Pick today or a later day, or ask a Time Off admin to record it.';
  else if (blacked && !blacked.canOverride) problem = `These dates are blacked out (${blackoutReasons(blacked.conflicts)}). ${blackoutWho(blacked)}`;
  else if (isHoliday && !holidayMonth.valid) problem = 'That day is not in a holiday month. Holidays can only be used in May (Memorial Day), November (Thanksgiving) or December (Christmas).';
  else if (holidayUsed) problem = `${person.name} already has their ${holidayMonth?.label || 'holiday'} day on record (${fmtDate(holidayUsed.startDate)}, ${holidayUsed.status}). Only one per named holiday per year.`;
  else if (holidayNextTo) problem = `A holiday can't be next to a vacation or PTO day, and ${person.name} has one on ${fmtDate(holidayNextTo.startDate)}.`;
  else if (!isValidPartialDays(days)) problem = inHours
    ? `Hours must be more than 0, in quarter days of ${quarter} hrs (for example ${quarter}, ${quarter * 4} or ${quarter * 10}).`
    : 'Days must be more than 0, in steps of 0.25 (for example 1, 2.5 or 4.75).';
  else if (days > spanDays) problem = inHours
    ? `Hours can't be more than ${toDisplayAmount(spanDays, policies, bucket)}, the ${spanDays} calendar day${spanDays === 1 ? '' : 's'} from First day to Last day.`
    : `Days can't be more than the ${spanDays} calendar days from First day to Last day.`;
  else if (!bal) problem = `No ${word} allotment is on file for ${person?.name || 'this person'} in ${year}. Set it on the Users tab (Adjust) first.`;
  const over = !problem && remaining != null && days > remaining + 1e-9;
  // Any type: recording PTO on days that already carry vacation is the same double entry.
  const overlaps = !problem ? personReqs.filter(r => (r.status === 'approved' || r.status === 'pending') && r.startDate <= end && r.endDate >= start) : [];
  const canSave = !!person && !problem && !over && !saving && !demoMode;

  function pickPerson(p) { setPersonId(p.personId); setQuery(p.name || ''); setBrowseOpen(false); clearForm(); setMsg(null); setConfirmRemoveId(null); }
  function changePerson() { setPersonId(null); setQuery(''); clearForm(); setMsg(null); setConfirmRemoveId(null); }
  function pickType(b) { if (b === bucket) return; setBucket(b); clearForm(); setMsg(null); setConfirmRemoveId(null); }
  function clearForm() { setStart(''); setEnd(''); setDaysStr(''); setNote(''); }
  // The amount follows the dates (recordDefaultDays: vacation 5 per full week, PTO every calendar day, holiday 1),
  // shown in the type's display unit; an admin can still type over it afterwards.
  function setDates(s, e) {
    setStart(s); setEnd(e);
    const n = recordDefaultDays(bucket, s, e);
    setDaysStr(n > 0 ? String(+toDisplayAmount(n, policies, bucket).toFixed(4)) : '');
  }

  async function record() {
    if (!canSave) return;
    const who = person.name;
    const range = _rvRange(start, end);
    const after = remaining - days;
    setSaving(true); setMsg(null);
    const { error, id } = await submitTimeOffRequest({
      personId: person.personId, loc: person.loc, bucket, startDate: start, endDate: end, daysRequested: days,
      note: note.trim() || `Recorded by ${me?.name || me?.email || 'admin'}`,
    });
    if (error) { setSaving(false); setMsg({ tone: 'crit', text: `Not saved. Nothing was recorded. ${_rvPlainError(error, bucket, policies)}` }); return; }
    const dec = await decideTimeOffRequest({ id, status: 'approved' });
    if (dec?.error) {
      if (onChanged) await onChanged();
      setSaving(false);
      setMsg({ tone: 'crit', text: `The entry was created but NOT approved, so nothing was taken off ${who}'s balance. ${_rvPlainError(dec.error, bucket, policies)} It is listed below as Pending: remove it, or fix their balance on the Users tab and approve it in Approvals.` });
      return;
    }
    if (blacked) await logBlackoutOverride({ id, loc: person.loc, startDate: start, endDate: end }, me);
    if (onChanged) await onChanged();
    setSaving(false);
    clearForm();
    setMsg({ tone: 'good', text: `Saved. ${fmtDaysCount(days, policies, bucket)} of ${word} recorded for ${who}, ${range}. Remaining now: ${fmtDaysCount(after, policies, bucket)}.` });
  }

  async function remove(r) {
    setRemovingId(r.id); setMsg(null);
    const res = await cancelTimeOffRequest(r.id);
    if (res?.error) { setRemovingId(null); setMsg({ tone: 'crit', text: `Not removed. ${res.error}` }); return; }
    if (onChanged) await onChanged();
    setRemovingId(null); setConfirmRemoveId(null);
    setMsg({ tone: 'good', text: `Removed ${_rvRange(r.startDate, r.endDate)}.` + (r.status === 'approved' ? ` ${fmtDaysCount(r.daysRequested, policies, r.bucket)} of ${_rvWord(r.bucket)} went back to their balance.` : '') });
  }

  // Preview (owner, 2026-12-20): once the dates and amount are valid, Remaining and Taken/Scheduled show what they
  // will be after Record, before anything is saved. Cleared with the form, so the cards always fall back to the real
  // numbers. `after` is the post-save value; `delta` the signed change shown beside it.
  const preview = !!person && !!bal && !problem && days > 0;
  const split = takenScheduledSplit({ balance: bal, requests, personId: person?.personId, bucket, year });
  const previewFuture = preview && start > today;
  const amt = n => fmtDaysAmount(n, policies, bucket);
  const statBox = (statLabel, value, big, after = null, delta = null) => div({ 'data-rv-stat': statLabel, style: { flex: '1 1 110px', minWidth: 0, padding: '12px 14px', borderRadius: 10, background: big ? 'var(--surf2)' : 'transparent', border: '.5px solid ' + (after != null ? 'var(--accent)' : 'var(--bdr)') } },
    div({ style: { fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text3)' } }, statLabel),
    div({ 'data-rv-value': true, style: { fontSize: big ? 30 : 18, fontWeight: 900, marginTop: 2, color: big && remaining != null && remaining < 0 ? 'var(--crit)' : 'var(--text)' } }, value),
    after != null && div({ 'data-rv-after': statLabel, style: { marginTop: 4, fontSize: big ? 14 : 12.5, fontWeight: 800, color: big && over ? 'var(--crit)' : 'var(--text)' } },
      `\u2192 ${after}`, span({ style: { fontWeight: 600, color: 'var(--text3)' } }, ` (${delta}) after you record`)));
  const hint = bucket === 'pto'
    ? `Counts every calendar day${inHours ? `, ${toDisplayAmount(1, policies, bucket)} hrs each` : ''}, the same as a PTO request in the app. Change it if needed.`
    : isHoliday ? 'A holiday is always one day, in its own month: Memorial Day in May, Thanksgiving in November, Christmas in December.'
    : `Counts 5 days per full week${inHours ? `, ${toDisplayAmount(1, policies, bucket)} hrs each` : ''}. Change it if needed.`;

  return div({ 'data-record-vacation': true, 'data-record-time-off': bucket, style: { display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 } },
    div({ style: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Time off records'), h(PageTitle, null, 'Record Time Off'),
        div({ style: { fontSize: 12, color: 'var(--text3)', marginTop: 2 } }, 'For time off someone did not enter in the app, or entered wrong. Pick the type, find the person, check what they have left, enter the days.')),
      lbl({ style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--text2)' } }, 'Year',
        h('select', { 'data-rv-year': true, value: year, onChange: e => { setYear(Number(e.target.value)); clearForm(); setMsg(null); },
          style: { padding: '7px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontWeight: 700 } },
          yearOptions.map(y => h('option', { key: y, value: y }, String(y)))))),
    demoMode && Banner({ tone: 'warn' }, 'Demo data is showing. Recording and removing are turned off until demo data is off.'),

    // Type of time off (same pills as the employee's own request form)
    div({ 'data-rv-type': true },
      div({ style: _rvLabel }, 'Type of time off'),
      h(SegmentedPills, { fill: true, value: bucket, onChange: pickType,
        options: _RV_TYPES.map(b => {
          const tb = balOf(b);
          return { id: b, label: BUCKET_LABEL[b], sub: person ? (tb ? `${fmtDaysAmount(availableDays(tb), policies, b)} left` : 'None on file') : null };
        }) })),

    // 1. Find the person
    card([
      lbl({ style: _rvLabel, htmlFor: 'rv-search' }, '1. Who is taking time off?'),
      person
        ? div({ 'data-rv-person': person.personId, style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h(Avatar, { name: person.name, color: roleColor(person.role) }),
            div({ style: { flex: 1, minWidth: 0 } },
              div({ style: { fontWeight: 800, fontSize: 15 } }, person.name),
              div({ style: { fontSize: 12, color: 'var(--text3)' } }, `${storeOf(person)} · ${rosterTierOf(person)}`)),
            btn({ type: 'button', onClick: changePerson, style: { padding: '8px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Change person'))
        : div(null,
            div({ style: { display: 'flex', gap: 8, alignItems: 'stretch' } },
              h('input', { id: 'rv-search', 'data-rv-search': true, type: 'text', value: query, autoComplete: 'off', placeholder: 'Start typing a name…',
                onChange: e => setQuery(e.target.value), style: { ..._rvInput, flex: 1, minWidth: 0, width: 'auto' } }),
              _browseBtn(() => setBrowseOpen(o => !o), browseOpen, { 'data-rv-browse': true, title: 'See everyone, narrowed by store and role' })),
            browseOpen && div({ style: { marginTop: 8 } },
              h(PersonBrowsePanel, { title: 'Who is taking time off?', rows: people, onPick: pickPerson, onClose: () => setBrowseOpen(false),
                describe: p => `${storeOf(p)} · ${rosterTierOf(p)}` })),
            !browseOpen && q && search.approximate && matches.length > 0 && div({ 'data-rv-approx': true, style: { marginTop: 6, fontSize: 11.5, color: 'var(--text3)' } }, 'No exact match. Close spellings:'),
            !browseOpen && q && div({ style: { marginTop: 6, display: 'flex', flexDirection: 'column', border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'hidden' } },
              matches.length ? matches.map((p, i) => btn({ key: p.personId, type: 'button', 'data-rv-result': p.personId, onClick: () => pickPerson(p),
                style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: 'none', borderTop: i ? '.5px solid var(--bdr)' : 'none', background: i % 2 ? 'var(--surf2)' : 'var(--surf)', color: 'var(--text)', textAlign: 'left', cursor: 'pointer', width: '100%' } },
                h(Avatar, { name: p.name, color: roleColor(p.role), size: 28 }),
                div({ style: { minWidth: 0 } },
                  div({ style: { fontWeight: 700, fontSize: 13 } }, p.name),
                  div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, `${storeOf(p)} · ${rosterTierOf(p)}`))))
                : div({ style: { padding: '10px 12px', fontSize: 12, color: 'var(--text3)' } }, 'No one by that name. Try Browse to pick from a list. Deactivated people and invites not yet accepted are not listed.')),
            !browseOpen && q && search.rows.length > matches.length && div({ 'data-rv-more': true, style: { marginTop: 4, fontSize: 11.5, color: 'var(--text3)' } },
              `${search.rows.length - matches.length} more match. Keep typing, or use Browse to see everyone.`)),
    ], { padding: 14 }),

    // 2. Balance + entries, for the chosen type
    person && card([
      div({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, marginBottom: 8 } }, `2. ${person.name}'s ${isHoliday ? 'holidays' : word} for ${year}`),
      bal
        ? div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            statBox('Remaining', amt(remaining), true,
              preview ? amt(remaining - days) : null, preview ? '\u2212' + amt(days) : null),
            statBox('Granted', amt(granted)),
            // Taken / Scheduled (owner, 2026-12-21): recorded dates still ahead read as Scheduled until they arrive.
            statBox('Taken', amt(split.taken), false,
              preview && !previewFuture ? amt(split.taken + days) : null, preview && !previewFuture ? '+' + amt(days) : null),
            statBox('Scheduled', amt(split.scheduled), false,
              preview && previewFuture ? amt(split.scheduled + days) : null, preview && previewFuture ? '+' + amt(days) : null))
        : Banner({ tone: 'warn' }, `No ${word} allotment is on file for ${year} yet. Set it on the Users tab (Adjust), then come back here.`),
      bal && div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 6 } }, 'Granted includes days carried in from last year and any adjustments. Scheduled days are already set aside, so they are not in Remaining; they move to Taken when the dates arrive.'),
      bal && split.entries.length > 0 && div({ 'data-rv-scheduled-dates': true, style: { fontSize: 11.5, color: 'var(--text2)', marginTop: 4 } },
        'Scheduled: ' + split.entries.map(e => `${_rvRange(e.startDate, e.endDate)} (${fmtDaysCount(e.days, policies, bucket)})`).join(' · ')),
      div({ style: { marginTop: 12 } },
        div({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, marginBottom: 6 } }, `${label} on record`),
        !entries.length
          ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, `No ${word} recorded for ${year} yet.`)
          : div({ style: { display: 'flex', flexDirection: 'column', border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'hidden' } },
              entries.map((r, i) => {
                const removable = r.status === 'approved' || r.status === 'pending';
                const confirming = confirmRemoveId === r.id;
                return div({ key: r.id, 'data-rv-entry': r.id, style: { padding: '10px 12px', borderTop: i ? '.5px solid var(--bdr)' : 'none', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
                  div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
                    div({ style: { flex: 1, minWidth: 150 } },
                      div({ style: { fontWeight: 700, fontSize: 13 } }, _rvRange(r.startDate, r.endDate)),
                      div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, fmtDaysCount(r.daysRequested, policies, bucket) + (r.note ? ' · ' + r.note : ''))),
                    h(StatusPill, { tone: STATUS_TONE[r.status] || 'muted', label: r.status ? r.status[0].toUpperCase() + r.status.slice(1) : '' }),
                    removable && !confirming && btn({ type: 'button', 'data-rv-remove': r.id, disabled: demoMode || !!removingId, onClick: () => setConfirmRemoveId(r.id),
                      style: { padding: '6px 10px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Remove')),
                  confirming && div({ 'data-rv-remove-confirm': r.id, style: { marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--text2)' } },
                    span(null, r.status === 'approved'
                      ? `Remove this entry? The ${fmtDaysCount(r.daysRequested, policies, bucket)} go back to their balance.`
                      : 'Remove this entry? It was never approved, so their balance does not change.'),
                    btn({ type: 'button', 'data-rv-remove-yes': r.id, disabled: removingId === r.id, onClick: () => remove(r),
                      style: { padding: '6px 12px', borderRadius: 8, border: 'none', background: 'var(--crit)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' } },
                      removingId === r.id ? 'Removing…' : 'Yes, remove'),
                    btn({ type: 'button', onClick: () => setConfirmRemoveId(null),
                      style: { padding: '6px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Keep it')));
              }))),
    ], { padding: 14 }),

    // 3. Enter the dates
    person && card([
      div({ style: { fontSize: 11, color: 'var(--text2)', fontWeight: 700, marginBottom: 8 } }, isHoliday ? '3. Enter the holiday' : `3. Enter the ${word} dates`),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 } },
        isHoliday
          ? div(null, lbl({ style: _rvLabel, htmlFor: 'rv-start' }, 'Day'),
              h('input', { id: 'rv-start', 'data-rv-start': true, type: 'date', min: minStart, max: yMax, value: start, onChange: e => setDates(e.target.value, e.target.value), style: _rvInput }))
          : [
              div({ key: 's' }, lbl({ style: _rvLabel, htmlFor: 'rv-start' }, 'First day'),
                h('input', { id: 'rv-start', 'data-rv-start': true, type: 'date', min: minStart, max: yMax, value: start, onChange: e => setDates(e.target.value, end && end >= e.target.value ? end : e.target.value), style: _rvInput })),
              div({ key: 'e' }, lbl({ style: _rvLabel, htmlFor: 'rv-end' }, 'Last day'),
                h('input', { id: 'rv-end', 'data-rv-end': true, type: 'date', min: start || minStart, max: yMax, value: end, onChange: e => setDates(start, e.target.value), style: _rvInput })),
            ],
        div(null, lbl({ style: _rvLabel, htmlFor: 'rv-days' }, unitTitle),
          h('input', { id: 'rv-days', 'data-rv-days': true, 'data-rv-unit': inHours ? 'hours' : 'days', type: 'number', step: String(quarter), min: String(quarter),
            value: isHoliday ? String(toDisplayAmount(1, policies, bucket)) : daysStr, readOnly: isHoliday, disabled: isHoliday,
            onChange: e => setDaysStr(e.target.value), style: _rvInput }))),
      div({ 'data-rv-hint': true, style: { fontSize: 11, color: 'var(--text3)', marginTop: 4 } }, hint),
      !backdateOK && div({ 'data-rv-no-backdate': true, style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, 'You can record today or later. Days before today are recorded by a Time Off admin.'),
      div({ style: { marginTop: 10 } }, lbl({ style: _rvLabel, htmlFor: 'rv-note' }, 'Note (optional)'),
        h('input', { id: 'rv-note', 'data-rv-note': true, type: 'text', value: note, maxLength: 500, placeholder: `Recorded by ${me?.name || me?.email || 'admin'}`, onChange: e => setNote(e.target.value), style: _rvInput })),
      (start || end || ownBlocked) && problem && div({ 'data-rv-problem': true, style: { marginTop: 10, fontSize: 12.5, color: 'var(--crit)', fontWeight: 600 } }, problem),
      blacked?.canOverride && div({ 'data-rv-blackout': true, style: { marginTop: 10 } }, Banner({ tone: 'warn' }, `These dates are blacked out (${blackoutReasons(blacked.conflicts)}). Recording this overrides it for ${person.name}.`)),
      overlaps.length > 0 && div({ 'data-rv-overlap': true, style: { marginTop: 10 } }, Banner({ tone: 'warn' },
        `Heads up: ${person.name} already has time off on record for ${overlaps.map(r => `${_rvRange(r.startDate, r.endDate)} (${BUCKET_LABEL[r.bucket] || r.bucket}, ${r.status})`).join(', ')}, which overlaps these dates. Check you are not recording the same days twice.`)),
      over && div({ 'data-rv-over': true, style: { marginTop: 10, padding: '10px 14px', borderRadius: 10, border: '1px solid var(--crit)', background: 'var(--surf2)', color: 'var(--crit)', fontSize: 12.5, fontWeight: 700, lineHeight: 1.5 } },
        `${person.name} has only ${_rvAmountOf(remaining, policies, bucket)} remaining. To record more, add days with Adjust on the Users tab first.`),
      !problem && !over && div({ 'data-rv-confirm': true, style: { marginTop: 12, fontSize: 14, lineHeight: 1.5, color: 'var(--text)' } },
        `This will record ${fmtDaysCount(days, policies, bucket)} of ${word} for ${person.name}, ${_rvRange(start, end)}. Remaining after: ${fmtDaysCount(remaining - days, policies, bucket)}.`),
      btn({ type: 'button', 'data-rv-record': true, onClick: record, disabled: !canSave,
        style: { marginTop: 12, width: '100%', padding: '14px 20px', borderRadius: 10, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 800, fontSize: 15, cursor: canSave ? 'pointer' : 'not-allowed', opacity: canSave ? 1 : .5 } },
        saving ? 'Saving…' : `Record ${word}`),
    ], { padding: 14 }),

    msg && div({ 'data-rv-msg': msg.tone, role: 'status', style: { padding: '12px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600, lineHeight: 1.5, background: 'var(--surf2)', border: `1px solid ${msg.tone === 'good' ? 'var(--good)' : 'var(--crit)'}`, color: msg.tone === 'good' ? 'var(--good)' : 'var(--crit)' } }, msg.text),
  );
}
// The screen's old name; kept so existing imports and tests still resolve.
export const AdminRecordVacationTab = AdminRecordTimeOffTab;

const _TIER_COLOR = {
  'General Manager': 'var(--accent,#f5bc00)', 'Shift Manager': 'var(--good)', 'Department Manager': 'var(--text2)',
  Supervisor: 'var(--warn)', OM: 'var(--warn)', DO: 'var(--crit)', VP: 'var(--crit)', Unclassified: 'var(--text3)',
};
const _SUGGEST_BASIS = { same_store_gm: 'their store’s General Manager', reports_to_graph: 'the org reports-to structure' };
const _CURRENT_SOURCE = { store_override: 'store override', org_default: 'org-wide default', reports_to_graph: 'reports-to structure', none: 'no approver configured' };

// An Ops Manager row: role 'om', or a name the org map lists as an OM (omGroups). Case and spacing don't matter.
// isOmRow moved to src/engine/time-off.js (shared with the announcement Group picker); re-exported here.
export { isOmRow };

export function AdminUsersTab({ roster, balances, admins, onChanged, onGoToSync, statusChanges, accountStatus, dismissals, identityLinks = [], onOpenPerson,
  staffAssignments = [], routing = [], onSuggestRouting, hireDates = [], profileRosterDates = [], policies, lastLogins = {}, benefitTiers = [], me, profiles = [], pendingInvites = [], requests = [] }) {
  // People listed here: accounts plus staged invites (owner, 2026-12-19). `roster` stays the full list for
  // Sync Exceptions, duplicates, identity linking and approver suggestions.
  const stagedRows = useMemo(() => buildStagedInviteRows(pendingInvites, { profiles }), [pendingInvites, profiles]);
  // Deactivated people (owner, 2026-12-19: "deactivate and hide or move to a new section") leave
  // the main list and show in the collapsed Deactivated section at the bottom instead.
  const deactivatedIds = useMemo(() => new Set((accountStatus || []).filter(s => s.status === 'deactivated').map(s => s.personId)), [accountStatus]);
  const allUserRows = useMemo(() => usersPanelRows(roster, stagedRows), [roster, stagedRows]);
  const listRows = useMemo(() => allUserRows.filter(r => !(r.personId && deactivatedIds.has(r.personId))), [allUserRows, deactivatedIds]);
  const deactivatedRows = useMemo(() => (accountStatus || []).filter(s => s.status === 'deactivated').map(s => {
    const row = allUserRows.find(r => r.personId === s.personId);
    const prof = profiles.find(p => p.id === s.personId);
    return { personId: s.personId, name: row?.name || prof?.name || prof?.email || 'Unknown account', loc: row?.loc || null, reason: s.reason, changedAt: s.changedAt };
  }).sort((a, b) => String(b.changedAt || '').localeCompare(String(a.changedAt || ''))), [accountStatus, allUserRows, profiles]);
  const [savedFlash, setSavedFlash] = useState(null); // { key, text } shown on a row right after a save
  function flashSaved(key, text) {
    setSavedFlash({ key, text });
    setTimeout(() => setSavedFlash(f => (f && f.key === key ? null : f)), 5000);
  }
  const [removeTarget, setRemoveTarget] = useState(null); // row key being confirmed for Deactivate / Remove invite
  const [removeReason, setRemoveReason] = useState('');
  const [removeBusy, setRemoveBusy] = useState(false);
  const [showDeactivated, setShowDeactivated] = useState(false);
  async function confirmRemove(row) {
    setRemoveBusy(true);
    const res = row.staged
      ? await deletePendingInvites([row.email])
      : await setTimeOffPersonActive({ personId: row.personId, active: false, reason: removeReason.trim() || 'Left the company' });
    setRemoveBusy(false);
    if (res?.error) { if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not ${row.staged ? 'remove the invite for' : 'deactivate'} ${row.name}: ${res.error}`); return; }
    setRemoveTarget(null); setRemoveReason('');
    onChanged();
  }
  async function reactivatePerson(d) {
    const res = await setTimeOffPersonActive({ personId: d.personId, active: true, reason: 'Reactivated' });
    if (res?.error && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not reactivate ${d.name}: ${res.error}`);
    onChanged();
  }
  const [editing, setEditing] = useState(null); // key of row being edited
  // Role & Accessible Stores, from inside Time Off (owner ask, 2026-12-07): a Time Off Super
  // Admin who is locked to "Time Off only" (Molly's case) has no way to reach the main Admin
  // app's own Users tab -- panel_access_overrides denies every other panel for her, by design.
  // The underlying write (profiles.update({role})/({accessible_locs})) is the SAME one admin.js's
  // updateRole()/saveLocs() already make, and the SAME RLS policy gates it either way
  // ("profiles: admin all" / "admin_write_profiles", both `get_my_role() = 'admin'` literally --
  // NOT a Time Off Admin grant, and not merely being signed in as this app's real owner either,
  // per that policy's own literal text). So this is a UI-only addition: it lets a Time Off Super
  // Admin whose profiles.role genuinely IS 'admin' (Molly, per the owner's own plan) do Step B of
  // onboarding without ever navigating to -- or seeing -- the main Admin app. A Time Off Super
  // Admin whose role is NOT literally 'admin' will see the same write attempted and the same
  // honest RLS failure surfaced below, never silently swallowed -- exactly like
  // AddUserManuallyModal's own best-effort role/store apply already does.
  const [roleStoresTarget, setRoleStoresTarget] = useState(null);
  // Must also accept the app-level role bypass -- same formula TimeOffPanel's own loadAll() uses
  // for `amIAdmin` (`role==='admin'||role==='owner'||<time_off_admins row>`). Measured live,
  // 2026-12-07: the real owner's own primary login (role='admin') has NO time_off_admins row at
  // all -- `admins.some(...)` alone would hide this button from the one account that already has
  // unconditional access to every Time Off admin surface, including this exact write, through the
  // role bypass. Checking only the grant table was the bug, not a feature -- this was caught by
  // the owner asking "does my own login have Time Off super admin" rather than by a test, since
  // every existing test fixture happened to set admins to a grant row and never exercised "admin
  // by role, no grant row at all."
  const mySuperAdmin = me?.role === 'admin' || me?.role === 'owner' || admins.some(a => a.personId === me?.id && a.superAdmin);
  // Merge Duplicate Profiles (owner ask, 2026-12-12) -- deliberately STRICT admin/owner by role,
  // not mySuperAdmin above (which also admits a Time Off Admin grant -- this app's own
  // `role in ('admin','owner')` convention for a TOP-TIER, app-wide gate, same as merge_profiles()'
  // own server-side check, which does not accept a time_off_admins grant either).
  const canMergeProfiles = me?.role === 'admin' || me?.role === 'owner';
  // Force-relogin hierarchy widening (owner ask, live, 2026-12-08/09): "any approver... whether
  // they are primary approver or not. If the team is under their hierarchy, then they should be
  // able to reset." Deliberately NOT the routing table's primary/secondary escalation-step
  // distinction (AdminRoutingTab's step_order -- a different concept, who gets notified first) --
  // the owner's own phrasing rules that out as the restriction to avoid re-imposing. This is the
  // SAME staff_assignments reports-to graph PersonDrilldownModal's own "Reports to:" line already
  // walks (whoOversees(), above this function's imports). The actual check (both directions a
  // target row can take -- store-scoped, via personOversees(), OR district/patch-scoped with no
  // single store of their own, via the new personOverseesPerson() sibling) lives in
  // engine/time-off.js's callerOverseesForTarget(), pure and independently tested there, so it is
  // testable without rendering this component. `me.person` is the caller's own identity in that
  // SAME graph (the field RequestTab/resolveApprovalChain already thread through as `personKey`
  // for this exact reports-to resolution) -- never `me.id`, which is a profiles UUID with no
  // meaning inside staff_assignments. Mirrored server-side in admin_force_relogin()
  // (schema-force-relogin-hierarchy-2026-12-09.sql) -- this client check only decides whether the
  // button renders at all; the RPC's own check is the real security boundary, same "the trigger
  // enforces, the UI just doesn't dangle an action nobody can actually take" posture this file
  // already uses elsewhere (see ApprovalsTab's canDecideBalanceChanges comment).
  function iOverseeRow(row) {
    return callerOverseesForTarget({ callerPerson: me?.person, targetRow: row, staffAssignments });
  }
  const [autoBusyKey, setAutoBusyKey] = useState(null); // 'bulk' or a single row key, while applying
  const [autoMsg, setAutoMsg] = useState('');
  // Bulk Apply "practice mode" (owner ask, 2026-12-11): a dry-run preview ahead of every real
  // bulk apply, first exercised live for the 2026->2027 year-end rollover. `autoPreview` holds
  // the computed-but-not-written result per visible row; null means the preview modal is closed.
  const [autoPreview, setAutoPreview] = useState(null); // { rows: [{row, result}], busy }
  // Sort/group control (owner ask, 2026-12-06): flat A-Z (the long-standing default) or grouped by
  // management tier (engine/time-off.js's rosterTierOf/groupRosterByTier -- the classification
  // and its order live there, not here).
  const [viewMode, setViewMode] = useState('name');
  const [expanded, setExpanded] = useState(() => new Set());
  const [inviteMsg, setInviteMsg] = useState({});
  const [inviteBusy, setInviteBusy] = useState(null);
  // Sending staged invites from this page (owner, 2026-12-19: "as simple as humanly possible", waves by
  // group/patch/store). A wave = the staged, not-yet-emailed rows the current filters show.
  const [waveConfirm, setWaveConfirm] = useState(false);
  const [waveProgress, setWaveProgress] = useState(null); // { done, total, sent, failed } while sending / after
  // Message for this batch (owner, 2026-12-24), saved on its invites right before the first one goes out.
  const waveMessage = useInviteMessage(waveConfirm);
  const [waveError, setWaveError] = useState(null);
  const [copyEmails, setCopyEmails] = useState(null); // null | { initial }
  async function sendStagedRow(row) {
    setInviteBusy(row.key);
    const res = await sendStagedInvite(supabase, { email: row.email, role: row.role, accessType: row.accessType, stagedName: row.name !== row.email ? row.name : null, grantAdmin: row.grantAdmin, superAdmin: row.superAdmin });
    setInviteMsg(m => ({ ...m, [row.key]: res.ok ? res.msg : res.msg }));
    setInviteBusy(null);
    if (res.ok) onChanged();
  }
  async function sendWave(rows) {
    setWaveError(null);
    setWaveProgress({ done: 0, total: rows.length, sent: 0, failed: 0 });
    const saved = await saveInviteMessage(rows.map(r => r.email), waveMessage.toSave);
    if (saved.error) { setWaveProgress(null); setWaveError(`Nothing was sent. The message could not be saved (${saved.error}).`); return; }
    setWaveConfirm(false); waveMessage.reset();
    const { results } = await sendStagedInvites(supabase, rows.map(r => ({ email: r.email, role: r.role, accessType: r.accessType, stagedName: r.name !== r.email ? r.name : null, grantAdmin: r.grantAdmin, superAdmin: r.superAdmin })),
      { onProgress: p => setWaveProgress(p) });
    setInviteMsg(m => { const n = { ...m }; for (const r of rows) { const x = results[r.email]; if (x && !x.ok) n[r.key] = x.msg; } return n; });
    onChanged();
  }
  const [form, setForm] = useState({ vacation: '', pto: '', holiday: '', year: defaultEligibilityYear() });
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [locValue, setLocValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [rosterInviteOpen, setRosterInviteOpen] = useState(false);
  const [addUserOpen, setAddUserOpen] = useState(false);
  // Bulk Import (owner ask, live, 2026-12-08): a standalone tool for onboarding many people at
  // once -- see src/views/bulk-import.js's own header comment for the full design. `profiles`
  // (this component's own prop, loadTimeOffEligibleProfiles()'s raw rows) is reused directly for
  // duplicate detection -- no second profiles query.
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [dupMergeOpen, setDupMergeOpen] = useState(false);
  // Task 2 (2026-12-07) -- the "move to user" entry point: an admin looking at an existing
  // person's OWN row spots a LifeLenz-only candidate that's actually them (same underlying
  // action as Sync Exceptions' "Match to existing user", just started from the other side).
  const [linkFromPerson, setLinkFromPerson] = useState(null);
  // "Force fresh login" (owner ask, live, 2026-12-08, same session-security PR as the Time Off
  // PIN gate + the Time-Off-only forced-fresh-login work in AuthGate.js) -- the real-intent
  // mapping of "force password reset on primary login" onto an app with no passwords at all:
  // sets profiles.force_relogin_at via the admin_force_relogin() RPC, which AuthGate.js checks
  // at boot and clears automatically the instant that person completes a real fresh sign-in. One
  // key per row, so a busy/message state on one person's row never bleeds into another's.
  const [forceReloginBusy, setForceReloginBusy] = useState(null);
  const [forceReloginMsg, setForceReloginMsg] = useState({});
  // "Log Partial Day" (owner ask, 2026-12-08) -- row currently open in the fractional-day modal.
  const [partialDayTarget, setPartialDayTarget] = useState(null);
  async function forceRelogin(row) {
    if (!row.personId) return;
    if (typeof window !== 'undefined' && window.confirm &&
        !window.confirm(`Require ${row.name} to sign in fresh the next time the app loads? Their current session will be rejected on next load -- this is a one-time nudge, not an ongoing restriction.`)) return;
    setForceReloginBusy(row.key); setForceReloginMsg(m => ({ ...m, [row.key]: '' }));
    const { error } = await adminForceRelogin(row.personId);
    setForceReloginBusy(null);
    setForceReloginMsg(m => ({ ...m, [row.key]: error ? `Could not force: ${error}` : 'Will require fresh sign-in on next load.' }));
  }
  // "we can force it too" (owner, 2026-12-30): they choose a password the next time they open the app. Shares the row message above.
  async function requireNewPassword(row) {
    if (!window.confirm(`Ask ${row.name} to choose a new password? They will be asked the next time they open the app, after signing in with their current password or an emailed code.`)) return;
    setForceReloginBusy(row.key); setForceReloginMsg(m => ({ ...m, [row.key]: '' }));
    const { error } = await adminRequireNewPassword(row.personId);
    setForceReloginBusy(null);
    setForceReloginMsg(m => ({ ...m, [row.key]: error ? `Could not ask for a new password: ${error}` : 'They will be asked to choose a new password the next time they open the app.' }));
  }
  // Same grant year as the Eligibility Worksheet: next year during December, when the coming
  // year's allotments are being set up (owner, 2026-12-19: adjustments "not saving on her screen" --
  // they saved to 2027 while this list still showed 2026, which had no rows at all).
  const year = defaultEligibilityYear();

  // Role filter pills only show roles actually present in the roster -- never a dead filter for
  // a role this district has nobody in.
  // OM (owner ask 2026-12-19: "add filter button for om too") is included -- see isOmRow. Order and
  // labels come from the engine's shared role-pill helpers, also used by the announcement Group picker.
  const presentRoles = useMemo(() => presentRolePillIds(listRows), [listRows]);
  // Tier pills (owner ask, 2026-12-08: "need to add sort pill for department manager/assistant
  // manager and one for shift manager (cert. swing manager)") -- these are NOT the Meridian
  // `role` pills above. The real DM/SM population is almost entirely LifeLenz-only roster rows
  // (active employees who've never logged into Meridian, buildEligibleRoster's branch 3) that
  // carry `role: null` -- a 'manager'/'sm_am_dm' role pill can never surface them, no matter how
  // many real Department Managers or Shift Managers are in the roster, because that field is
  // simply unset for this population. The real signal is the LifeLenz job-title code
  // (rosterTierOf()/JOB_TIER, lifelenz-shift-jobs.js -- already the exact GM/SM/DM tiering the
  // Group-by-tier view and each row's tier label already use), so these pills filter on tier,
  // not role. GM already has a role pill (gm) covering the profile/staff-assignment population;
  // a GM tier pill here would be redundant, so only DM and SM are added. Same "never a dead
  // filter" rule as the role pills: only shown when the roster actually has someone in that tier.
  const presentTierPills = useMemo(() => presentTierPillIds(listRows).map(id => ROLE_TIER_PILLS.find(t => t.id === id)), [listRows]);
  const roleLabel = rolePillLabel;

  // "All Stores" location-scope filter -- the SAME shared LocationSelector every other admin
  // panel in this app already uses for exactly this job (composite-indices.js,
  // above-store-onepager.js), not a second hand-rolled dropdown. A district/patch-tier roster row
  // (loc===null -- AS/OM/DO) has no single store to test, so it's excluded once a specific
  // State/Patch/Store scope is picked (same documented tradeoff timeOffUtilizationReport's own
  // header makes for the Reports tab) -- visible again under "All Stores".
  const scopeLocs = useMemo(() => locValue.level === 'all' ? allScopeLocs() : locationSelectorLocs(locValue, locTree()), [locValue, _enabledStates.join(',')]);

  const filtered = useMemo(() => listRows.filter(r => {
    if (roleFilter !== 'all' && !rowMatchesRolePill(r, roleFilter)) return false;
    if (search && !nameMatches(r.name, search) && !(r.staged && (r.email || '').includes(search.toLowerCase()))) return false;
    if (scopeLocs && !rowInLocationScope(r, scopeLocs, _OK_LOCS)) return false;
    return true;
  }), [listRows, roleFilter, search, scopeLocs]);

  // Column-header sort (owner ask, 2026-12-07: "add sort to the column headers... get them all
  // together that way") -- a row with no value for the clicked column (no login yet for Status,
  // no balance on file for Vacation/PTO) always sorts LAST regardless of direction, so one click
  // clusters every row that actually HAS something together at the top -- the direction toggle
  // only controls the order *within* that populated group, never whether empty rows show first.
  const [sortCol, setSortCol] = useState(null); // null -- untouched, keeps the existing name/tier order below
  const [sortDir, setSortDir] = useState('asc');
  function toggleSort(col) {
    if (sortCol === col) { setSortDir(d => d === 'asc' ? 'desc' : 'asc'); return; }
    setSortCol(col);
    // Name reads naturally A-Z first; a balance/status column reads naturally
    // most/active-first, so each column's FIRST click lands on its more useful direction.
    setSortDir(col === 'name' ? 'asc' : 'desc');
  }
  function balanceVal(personId, bucket) {
    if (!personId) return null;
    const b = balances.find(x => x.personId === personId && x.bucket === bucket && x.year === year);
    return b ? availableDays(b) : null;
  }
  const sortedFiltered = useMemo(() => {
    if (!sortCol) return filtered;
    const dir = sortDir === 'asc' ? 1 : -1;
    const valueOf = row => {
      if (sortCol === 'name') return row.name || '';
      if (sortCol === 'status') return row.personId ? 1 : row.staged ? 0 : null; // Active, then Staged; "No login yet" sorts last
      // A staged invite sorts by the allotment it will get at first sign-in (2026-12-19).
      if (row.staged && (sortCol === 'vacation' || sortCol === 'pto' || sortCol === 'holiday')) return row.stagedGrant?.[sortCol] ?? null;
      if (sortCol === 'vacation') return balanceVal(row.personId, 'vacation');
      if (sortCol === 'pto') return balanceVal(row.personId, 'pto');
      if (sortCol === 'holiday') return balanceVal(row.personId, 'holiday');
      return null;
    };
    return filtered.slice().sort((a, b) => {
      const av = valueOf(a), bv = valueOf(b);
      const aEmpty = av == null || av === '', bEmpty = bv == null || bv === '';
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      return av < bv ? -dir : av > bv ? dir : 0;
    });
  }, [filtered, balances, year, sortCol, sortDir]);

  // Same exception count Sync Exceptions itself computes (detectSyncExceptions, real LifeLenz
  // change-log detection when available) -- read-only here, just a summary banner pointing at
  // that tab; no detection logic duplicated or reimplemented.
  const exceptionCount = useMemo(() => {
    const { newOrEligible, flaggedInactive } = detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals });
    return newOrEligible.length + flaggedInactive.length;
  }, [roster, statusChanges, accountStatus, dismissals]);

  // Possible duplicate accounts (owner ask, 2026-12-12) -- exact/fuzzy name match across every
  // real profile, corroborated where possible by same store or by a still-unlinked LifeLenz
  // roster identity matching both names (findDuplicateProfiles, src/engine/profile-dedup.js).
  // `roster` here is this tab's own eligibleRoster rows -- rows with no personId yet ARE the
  // "unlinked LifeLenz candidate" pool the corroborating signal reads; no second fetch needed.
  const duplicatePairs = useMemo(() => canMergeProfiles
    ? findDuplicateProfiles({ profiles, candidates: roster.filter(r => !r.personId),
      lifelenzKeyById: new Map(roster.filter(r => r.personId && r.lifelenzPersonKey).map(r => [r.personId, r.lifelenzPersonKey])) })
    : [], [canMergeProfiles, profiles, roster]);

  // Direct reports + routing suggestions are derived over the WHOLE roster (a GM's reports are
  // still their reports when a filter hides them), then only rendered for visible rows.
  const directReports = useMemo(() => buildDirectReports(roster, { staffAssignments }), [roster, staffAssignments]);
  // Column sort (sortedFiltered) only applies to the flat view -- groupRosterByTier() does its
  // own within-tier alphabetical sort (engine/time-off.js), which a column sort would otherwise
  // silently undo; tier grouping is a different, already-useful way to cluster rows and keeps its
  // existing A-Z behavior rather than taking on a second, conflicting sort order.
  const groups = useMemo(() => viewMode === 'tier'
    ? groupRosterByTier(filtered)
    : [{ tier: null, rows: sortedFiltered }], [filtered, sortedFiltered, viewMode]);

  function toggleExpanded(key) {
    setExpanded(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  }

  async function inviteRow(row) {
    setInviteBusy(row.key);
    // Time Off only, like every invite sent from Time Off (owner, 2026-12-19).
    const res = await sendRosterInvite(row, undefined, { timeOffOnly: true });
    setInviteMsg(m => ({ ...m, [row.key]: res.msg }));
    setInviteBusy(null);
    if (res.ok) onChanged();
  }

  // Retroactive grants (owner ask, 2026-12-08: "retroactive pto grant... need to be built in as
  // admin level") -- `form.year` is now editable, not hardcoded to the current calendar year, so
  // an admin correcting a prior year's balance (a missed grant, a mid-year hire's first partial
  // year) can target that year directly. Re-opening Adjust re-reads whichever year is currently
  // selected in `form.year` so switching years mid-edit re-populates the right numbers instead of
  // showing stale ones from the year previously open.
  function balancesForYear(row, y) {
    if (row.staged) {
      const g = row.stagedGrant || {};
      const v = x => x == null ? '' : String(x);
      return { vacation: v(g.vacation), pto: v(g.pto), holiday: v(g.holiday), home: row.loc || '' };
    }
    const vac = balances.find(b => b.personId === row.personId && b.bucket === 'vacation' && b.year === y);
    const pto = balances.find(b => b.personId === row.personId && b.bucket === 'pto' && b.year === y);
    // Holiday (owner ask 2026-12-19, "under Users, i need a column to assign holidays"): blank when
    // no holiday balance exists, so saving Vacation/PTO never creates a 0-day holiday row by accident.
    const hol = balances.find(b => b.personId === row.personId && b.bucket === 'holiday' && b.year === y);
    return { vacation: vac ? String(vac.grantedDays) : '10', pto: pto ? String(pto.grantedDays) : '5', holiday: hol ? String(hol.grantedDays) : '' };
  }

  function openEdit(row) {
    setForm({ ...balancesForYear(row, year), year: row.staged ? (row.stagedGrant?.year || year + 1) : year });
    setEditing(row.key);
  }

  // Adjust preview (owner, 2026-12-20): while editing, each allotment shows what Remaining becomes once saved.
  // Remaining moves by exactly the change in granted days (used, carried-in and adjustments are untouched by Save).
  // Accounts only: a staged person has no balance yet, so their cell keeps the plain input.
  function adjustPreview(row, bucket) {
    if (row.staged || !row.personId) return null;
    const raw = String(form[bucket] ?? '').trim();
    if (raw === '' || !isFinite(Number(raw))) return null;
    const y = form.year || year;
    const b = balances.find(x => x.personId === row.personId && x.bucket === bucket && Number(x.year) === Number(y));
    const before = b ? availableDays(b) : 0;
    const after = before - (b ? Number(b.grantedDays) || 0 : 0) + Number(raw);
    if (Math.abs(after - before) < 1e-9) return null;
    return div({ 'data-adjust-preview': bucket, style: { fontSize: 10, color: after < 0 ? 'var(--crit)' : 'var(--text3)', marginTop: 2, whiteSpace: 'nowrap' } },
      `Remaining ${toDisplayAmount(before, policies, bucket).toFixed(1)} \u2192 `, span({ style: { fontWeight: 800, color: after < 0 ? 'var(--crit)' : 'var(--text)' } }, toDisplayAmount(after, policies, bucket).toFixed(1)));
  }

  function retargetEditYear(row, newYear) {
    setForm({ ...balancesForYear(row, newYear), year: newYear });
  }

  async function save(row) {
    if (row.staged) {
      const res = await updatePendingInviteStaging(row.email, { stagedLoc: form.home, grantYear: form.year, vacation: form.vacation, pto: form.pto, holiday: form.holiday });
      if (res?.error && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not save ${row.name}: ${res.error}`);
      setEditing(null);
      if (!res?.error) flashSaved(row.key, 'Saved');
      onChanged();
      return;
    }
    if (!row.personId) { setEditing(null); return; }
    const y = form.year || year;
    const results = await Promise.all([
      saveTimeOffBalance({ personId: row.personId, loc: row.loc, bucket: 'vacation', year: y, grantedDays: Number(form.vacation) || 0 }),
      saveTimeOffBalance({ personId: row.personId, loc: row.loc, bucket: 'pto', year: y, grantedDays: Number(form.pto) || 0 }),
      ...(String(form.holiday ?? '').trim() !== '' || balances.some(b => b.personId === row.personId && b.bucket === 'holiday' && b.year === y)
        ? [saveTimeOffBalance({ personId: row.personId, loc: row.loc, bucket: 'holiday', year: y, grantedDays: Number(form.holiday) || 0 })]
        : []),
    ]);
    const failed = results.find(r => r && r.error);
    if (failed && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not save ${row.name}: ${failed.error}`);
    setEditing(null);
    // Visible confirmation on the row (owner, 2026-12-19: "just need it to display on her screen that it saved").
    if (!failed) flashSaved(row.key, `Saved ${y}`);
    onChanged();
  }

  async function toggleAdmin(row) {
    const isAdmin = admins.some(a => a.personId === row.personId);
    if (isAdmin && !(await confirmAction({ timeOff: true, title: `Remove ${row.name} as a Time Off admin?`, confirmLabel: 'Remove admin',
      body: 'They lose the admin screens right away. Their own time off and account are not affected. You can make them an admin again from this same row.' }))) return;
    const res = isAdmin ? await revokeTimeOffAdmin(row.personId) : await grantTimeOffAdmin({ personId: row.personId });
    _alertGrantResult(res);
    onChanged();
  }

  // ── Auto grant-calculation (owner ask, 2026-12-06) ──────────────────────────────────────────
  // `hireDates` ({personKey, hireDate}[]) comes straight off a plain lifelenz_employee_roster
  // read (RLS-gated to Owner/Admin/DO -- see src/lib/supabase.js's loadLifelenzHireDates); empty
  // for any other viewer, which just means every row below computes matched:false/
  // reason:'no_hire_date' -- a visible "—", never a guessed number or a crash.
  const hireDateByKey = useMemo(() => {
    const m = new Map();
    for (const r of hireDates) if (r.personKey) m.set(r.personKey, r.hireDate);
    return m;
  }, [hireDates]);
  // profiles.hire_date/job_title_code/job_title_started_at (owner ask, 2026-12-07) -- tried FIRST
  // by autoGrantForRosterRow, ahead of hireDateByKey above; see that function's own header.
  const profileDatesByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of profileRosterDates) if (r.personId) m.set(r.personId, r);
    return m;
  }, [profileRosterDates]);
  // Admin-managed benefit-guide tiers (owner ask, 2026-12-07) win over the hardcoded constant the
  // moment any exist -- see jobCodeTableFromTiers' own header in time-off-grants.js.
  const jobCodeTable = useMemo(() => benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE, [benefitTiers]);
  // Role-based match (owner ask, live, 2026-12-11) for above-store positions with no job code --
  // see roleTableFromTiers' own header. Empty for the hardcoded fallback (GRANT_TABLE_BY_JOB_CODE
  // has no role concept), same as jobCodeTable's own fallback semantics above.
  const roleTable = useMemo(() => roleTableFromTiers(benefitTiers), [benefitTiers]);

  // Computes AND applies the suggested grant for one row -- a no-op (but never an error) for a
  // row with no personId (no login yet -- nothing to write a balance against) or an ineligible
  // job code (autoGrantForRosterRow's own `eligible` flag -- true either for a real per-title
  // benefit-guide match, or for an unmapped title that falls back to the org-wide default below).
  // `fallback` (owner report, 2026-12-07) is the Grant & Carryover screen's own vacation/PTO
  // numbers -- previously read nowhere at all; now the one place they actually do something, for
  // the one case the benefit guide's job-title table doesn't cover.
  // `dryRun` (owner ask, 2026-12-11 -- the Bulk Apply "practice mode" rehearsal) threads straight
  // through to applyAutoGrant's own dry-run branch: same eligibility computation, same existing-
  // row/manual-skip read, just no write. `buckets` is the per-bucket detail (name, days, and
  // whether it would actually apply or got correctly skipped) a preview needs to show; the
  // aggregate `applied`/`errors` shape stays exactly as it was for the real-apply call sites.
  async function applyAutoGrantsTo(row, { dryRun = false } = {}) {
    if (!row.personId) return { applied: 0, buckets: [] };
    const auto = autoGrantForRosterRow(row, {
      hireDateByKey, profileDatesByPersonId, asOfYear: year, jobCodeTable, roleTable,
      fallback: { vacationDaysPerYear: policies?.vacationDaysPerYear, ptoDaysPerYear: policies?.ptoDaysPerYear },
    });
    if (!auto.eligible) return { applied: 0, buckets: [], auto };
    const bucketPlan = [
      { bucket: 'vacation', grantedDays: auto.vacationDays },
      { bucket: 'pto', grantedDays: auto.ptoDaysPerYear },
      // Holiday (owner ask, 2026-12-08) -- only for a tier the benefit guide actually names
      // (auto.holidaysPerYear > 0, GM/Area Supervisor today); never written as a 0-day grant for
      // every other tier, which would just be noise next to a real "ineligible" absence of a row.
      ...(auto.holidaysPerYear > 0 ? [{ bucket: 'holiday', grantedDays: auto.holidaysPerYear }] : []),
    ];
    const results = await Promise.all(bucketPlan.map(({ bucket, grantedDays }) =>
      applyAutoGrant({ personId: row.personId, loc: row.loc, bucket, year, grantedDays, dryRun })
        .then(r => ({ bucket, grantedDays, ...r }))));
    return {
      applied: results.filter(r => r.applied).length,
      errors: results.filter(r => r.error).map(r => r.error),
      buckets: results, auto,
    };
  }

  async function applyAutoGrantsOne(row) {
    setAutoBusyKey(row.key); setAutoMsg('');
    const res = await applyAutoGrantsTo(row);
    setAutoBusyKey(null);
    setAutoMsg(res.errors?.length ? `Could not apply: ${res.errors[0]}` : res.applied ? `Applied ${res.applied} auto grant${res.applied === 1 ? '' : 's'} for ${row.name}.` : `No auto suggestion available for ${row.name} (unmapped job code, no hire date, or not yet eligible).`);
    onChanged();
  }

  // Bulk run over whatever the current filters show -- "Apply Auto Grants" never touches anyone
  // outside the visible, filtered list, same "the filter is the scope" convention the rest of
  // this screen's bulk-ish actions (role/location filters) already follow.
  async function applyAutoGrantsBulk() {
    setAutoBusyKey('bulk'); setAutoMsg('');
    let applied = 0, skipped = 0, errors = [];
    for (const row of filtered) {
      const res = await applyAutoGrantsTo(row);
      applied += res.applied || 0;
      if (!res.applied) skipped++;
      if (res.errors?.length) errors.push(...res.errors);
    }
    setAutoBusyKey(null);
    setAutoMsg(`Applied ${applied} auto grant${applied === 1 ? '' : 's'} across ${filtered.length} visible people (${skipped} had no matched/eligible suggestion, or already had a manual value -- never overwritten).` + (errors.length ? ` ${errors.length} error(s), e.g. ${errors[0]}` : ''));
    onChanged();
  }

  // "Preview Auto Grants" -- the practice-mode rehearsal (owner ask, 2026-12-11). Runs the exact
  // same per-row computation + existing-row read as a real bulk apply (dryRun:true, so nothing is
  // written), over the same `filtered` scope, and opens a review modal before anyone commits.
  // Clicking "Apply Auto Grants" always lands here first now -- the modal's own "Apply N Grants"
  // button is the only thing that calls the real, writing applyAutoGrantsBulk.
  async function previewAutoGrants() {
    setAutoPreview({ rows: [], busy: true });
    const rows = [];
    for (const row of filtered) {
      const result = await applyAutoGrantsTo(row, { dryRun: true });
      rows.push({ row, result });
    }
    setAutoPreview({ rows, busy: false });
  }

  async function confirmAutoGrantsFromPreview() {
    setAutoPreview(null);
    await applyAutoGrantsBulk();
  }

  // IA pass (owner ask, 2026-12-07): this tab is for MANAGING USERS -- accounts, roles, admin
  // grants -- not a balances ledger with actions bolted on. Vacation/PTO are useful at a glance
  // but shouldn't carry the row's visual weight, so Actions now sits right after Status (the
  // account-management cluster: Invite/Adjust/Make admin/Role & Stores/Link LifeLenz identity),
  // ahead of the two balance columns, which render smaller/muted below (see the Vacation/PTO
  // cells). Nothing was removed or renamed -- same four sortable columns, same row actions, same
  // "Adjust" inline editor -- only the reading order and type weight changed.
  //
  // The Actions slot is still a FIXED width, never 'auto', for the same reason as before it moved:
  // header and data rows are each their own separate CSS grid (one div per row), so an 'auto'
  // track resolves independently per grid -- the header's near-empty cell in that slot and a data
  // row's up-to-4-button actions cell are very different widths, which steals a different amount
  // of space from the fr columns around it in each row (exactly why STATUS/VACATION/PTO drifted
  // out of alignment before this was fixed-width, owner report, screenshot, 2026-12-07). A literal
  // px width is deterministic across every row AND the header, so every column always lines up;
  // the actions div below wraps instead of overflowing when a row shows all 4 buttons.
  const COLS = '2.3fr .7fr 300px .5fr .5fr .5fr';
  // 'to-users-grid' -- owner-reported 2026-12-09 (phone screenshot): names truncated to 3-4
  // characters ("Aar...", "Abbi...") even with the row's overflowX:'auto' horizontal scroll
  // available, because the Name column's fr-share of this row is computed against a mostly-
  // fixed-cost layout (a 300px Actions column alone, before gaps) -- at any width near the
  // row's own minWidth:600 floor, Name's 2.3fr nets well under 100px of actual text room once
  // the avatar/icon/padding inside it are subtracted. Mobile gets its own narrower Actions
  // column + a much larger Name share via the usual class+media-query override (meridian.css's
  // existing .org-grid/.chart-row pattern) rather than a JS width check -- Actions already
  // wraps its buttons (flexWrap:'wrap'), so narrowing it costs nothing but an extra wrapped
  // line on a row that has more than the single "Invite" button these screenshots showed.

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'All locations · OK & FL'), h(PageTitle, null, 'Users')),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        // Auto grant-calculation (owner ask, 2026-12-06) -- computes from
        // src/engine/time-off-grants.js's GRANT_TABLE_BY_JOB_CODE (the real 2027 Manager Benefit
        // Guide table) and writes ONLY where nobody has manually set a value yet (applyAutoGrant's
        // own grant_source guard) -- never a bulk overwrite. Title says so explicitly so this
        // isn't mistaken for a reset-everything action.
        div({ style: { display: 'flex', alignItems: 'center', gap: 2 } },
          btn({ onClick: () => setRosterInviteOpen(true),
            style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
            'Invite from Employee Roster'),
          h(InfoDot, { title: 'Sourced from LifeLenz’s roster + Meridian’s own org assignments + the Organization Structure workbook’s Operator/Supervisor/GM email columns. LifeLenz refreshes daily via the automated pull; the org structure file and assignments update whenever the owner re-uploads/edits them.' })),
        btn({ onClick: () => setAddUserOpen(true),
          style: { padding: '9px 14px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          '+ Add User Manually'),
        btn({ onClick: () => setBulkImportOpen(true),
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('upload-simple', 'Bulk Import')),
        btn({ onClick: () => setCopyEmails({}), title: 'Copy the email addresses of everyone in this view, to paste into Gmail or Outlook',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          'Copy emails'),
        // Owner ask 2026-12-19: Apply Auto Grants and Merge Duplicate Profiles are rarely needed once
        // everyone is staged (staged allotments are written at first sign-in), so they sit under
        // "More" to keep the Users page simple. Still in the page, still the same handlers.
        h('details', { 'data-users-more': '', style: { position: 'relative' } },
          h('summary', { style: { listStyle: 'none', padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } }, phLabel('caret-down', 'More', { trailing: true })),
          div({ onClick: e => { const d = e.currentTarget.closest('details'); if (d && e.target.closest('button')) d.open = false; },
            style: { position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 20, minWidth: 230, padding: 4, borderRadius: 10, background: 'var(--surf)', border: '.5px solid var(--bdr)', boxShadow: '0 8px 24px rgba(0,0,0,.18)' } },
            div({ style: { display: 'flex', alignItems: 'center', gap: 2 } },
              btn({ onClick: previewAutoGrants, disabled: !!autoPreview,
                title: 'Computes a suggested vacation/PTO grant from job title + hire date for everyone shown below -- never overwrites a value an admin already set by hand. Shows a preview to review before anything is written. Staged people get their allotments automatically at first sign-in.',
                style: { ...{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', borderRadius: 6, border: 'none', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap' }, opacity: autoPreview ? .6 : 1 } },
                'Apply Auto Grants'),
              h(InfoIcon, { articleKey: 'timeoff_onboarding_guide' })),
            canMergeProfiles && btn({ onClick: () => setDupMergeOpen(true), style: { display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', borderRadius: 6, border: 'none', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 600, fontSize: 12.5, whiteSpace: 'nowrap' } },
              phLabel('link-simple', 'Merge Duplicate Profiles'))))),
    ),
    autoMsg && div({ style: { fontSize: 11.5, color: 'var(--text2)', padding: '6px 2px' } }, autoMsg),
    exceptionCount > 0 && div({ style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
      borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--warn)',
    } },
      span({ style: { fontSize: 12, color: 'var(--text)' } },
        span({ style: { fontWeight: 700 } }, 'LifeLenz roster sync'), ` — ${exceptionCount} exception${exceptionCount === 1 ? '' : 's'} found`),
      onGoToSync && btn({ onClick: onGoToSync, style: { fontSize: 12, fontWeight: 700, color: 'var(--warn)', background: 'none', border: 'none', cursor: 'pointer' } }, phLabel('arrow-right', 'Review exceptions', { trailing: true }))),
    canMergeProfiles && duplicatePairs.length > 0 && div({ style: {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
      borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--warn)',
    } },
      span({ style: { fontSize: 12, color: 'var(--text)' } },
        span({ style: { fontWeight: 700 } }, 'Possible duplicate accounts'), ` — ${duplicatePairs.length} pair${duplicatePairs.length === 1 ? '' : 's'} found`),
      btn({ onClick: () => setDupMergeOpen(true), style: { fontSize: 12, fontWeight: 700, color: 'var(--warn)', background: 'none', border: 'none', cursor: 'pointer' } }, phLabel('arrow-right', 'Review', { trailing: true }))),
    div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
      h(SearchInput, { type: 'text', value: search, onChange: e => setSearch(e.target.value), placeholder: 'Search by name…',
        style: { flex: '1 1 220px', padding: '8px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } }),
      h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, collapsed: true, value: locValue, onChange: setLocValue }),
      div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        ['all', ...(listRows.some(isAboveStoreRow) ? ['office'] : []), ...presentRoles, ...presentTierPills.map(tp => tp.id)].map(id => btn({
          key: id, onClick: () => setRoleFilter(id),
          style: { padding: '6px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', cursor: 'pointer', fontSize: 11.5, fontWeight: 700,
            background: roleFilter === id ? 'var(--surf2)' : 'transparent', color: roleFilter === id ? 'var(--text)' : 'var(--text2)' },
        }, id === 'all' ? 'All Roles' : id === 'office' ? 'Office / Above Store' : roleLabel(id)))),
      h(SegmentedPills, {
        value: viewMode, onChange: setViewMode,
        options: [{ id: 'name', label: 'Name A–Z' }, { id: 'tier', label: 'Group by tier' }],
      }),
    ),
    (() => {
      const wave = stagedInviteWave(filtered);
      if (!wave.length && !waveProgress) return null;
      const sending = waveProgress && waveProgress.done < waveProgress.total;
      const pill = { padding: '7px 14px', borderRadius: 6, fontWeight: 700, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' };
      return div({ 'data-invite-wave': '', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '10px 14px', borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)' } },
        span({ style: { fontSize: 12.5, color: 'var(--text)' } },
          sending ? `Sending invites… ${waveProgress.done} of ${waveProgress.total}`
            : waveProgress ? `Sent ${waveProgress.sent} invite${waveProgress.sent === 1 ? '' : 's'}${waveProgress.failed ? `, ${waveProgress.failed} could not be sent (see their rows)` : ''}.`
            : waveConfirm ? `Email a sign-in link to ${wave.length} ${wave.length === 1 ? 'person' : 'people'}? Each keeps their staged role, stores and allotments.`
            : `${wave.length} staged ${wave.length === 1 ? 'person' : 'people'} in this view ${wave.length === 1 ? "hasn't" : "haven't"} been invited yet. Narrow the view by store, patch, group or role to send a smaller wave.`),
        !waveProgress && waveConfirm && h(InviteMessageField, { id: 'wave-message', label: 'Message for this batch (optional)', value: waveMessage.value, onChange: waveMessage.setValue, disabled: waveMessage.loading,
          firstName: wave[0].name && wave[0].name !== wave[0].email ? String(wave[0].name).split(/\s+/)[0] : '', timeOffOnly: wave[0].accessType === 'timeoff_only',
          hint: 'Starts with the message from Communications, Settings. Changes here are for this batch only.' }),
        waveError && !waveProgress && div({ role: 'alert', style: { width: '100%', fontSize: 12, fontWeight: 700, color: 'var(--crit)' } }, waveError),
        div({ style: { display: 'flex', gap: 8 } },
          !waveProgress && !waveConfirm && btn({ onClick: () => setCopyEmails({ initial: ['not_invited'] }), style: { ...pill, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)' } }, 'Copy emails'),
          !sending && waveProgress && btn({ onClick: () => setWaveProgress(null), style: { ...pill, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)' } }, 'Done'),
          !waveProgress && !waveConfirm && btn({ onClick: () => setWaveConfirm(true), style: { ...pill, border: 'none', background: 'var(--good)', color: '#fff' } },
            `Send invites (${wave.length})`),
          !waveProgress && waveConfirm && btn({ onClick: () => sendWave(wave), disabled: waveMessage.loading, style: { ...pill, border: 'none', background: 'var(--good)', color: '#fff' } }, `Yes, send ${wave.length}`),
          !waveProgress && waveConfirm && btn({ onClick: () => { setWaveConfirm(false); setWaveError(null); waveMessage.reset(); }, style: { ...pill, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)' } }, 'Cancel')));
    })(),
    card(div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
      div({ className: 'to-users-grid', style: { display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 600,
        fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
        ...['name', 'status'].map(col =>
          btn({ key: col, onClick: () => toggleSort(col), type: 'button',
            style: { display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: 0,
              cursor: 'pointer', font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit',
              color: sortCol === col ? 'var(--text)' : 'var(--text3)' } },
            { name: 'Name', status: 'Status' }[col],
            sortCol === col && span({ 'aria-hidden': true }, h(Ph, { name: sortDir === 'asc' ? 'caret-up' : 'caret-down' })))),
        span(null, ''), // Actions -- not sortable, now sits ahead of the balance columns below
        ...['vacation', 'pto', 'holiday'].map(col =>
          btn({ key: col, onClick: () => toggleSort(col), type: 'button',
            style: { display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: 0,
              cursor: 'pointer', font: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit',
              color: sortCol === col ? 'var(--text)' : 'var(--text3)' } },
            `${{ vacation: 'Vacation', pto: 'PTO', holiday: 'Holiday' }[col]} ${year}`,
            sortCol === col && span({ 'aria-hidden': true }, h(Ph, { name: sortDir === 'asc' ? 'caret-up' : 'caret-down' }))))),
      !filtered.length
        ? div({ style: { padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No one matches.')
        : groups.map(g => h(React.Fragment, { key: g.tier || 'all' },
          g.tier && div({ 'data-tier-group': g.tier, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 6px', borderBottom: '.5px solid var(--bdr)', minWidth: 600 } },
            span({ style: { width: 8, height: 8, borderRadius: 999, background: _TIER_COLOR[g.tier] || 'var(--text3)' } }),
            span({ style: { fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text2)' } }, g.tier),
            h(StatusPill, { label: String(g.rows.length), tone: 'muted' })),
          g.rows.map((row, idx) => {
          const vac = balances.find(b => b.personId === row.personId && b.bucket === 'vacation' && b.year === year);
          const pto = balances.find(b => b.personId === row.personId && b.bucket === 'pto' && b.year === year);
          const hol = balances.find(b => b.personId === row.personId && b.bucket === 'holiday' && b.year === year);
          // A staged invite shows the allotments it will get at first sign-in.
          const sg = row.staged ? (row.stagedGrant || {}) : null;
          const stagedCell = x => x == null ? '—' : `${x} d`;
          const isAdmin = row.personId && admins.some(a => a.personId === row.personId);
          const isEditing = editing === row.key;
          const tier = rosterTierOf(row);
          const reports = directReports.get(row.key);
          const isOpen = expanded.has(row.key);
          const suggestion = isOpen && onSuggestRouting ? suggestApprovalRouting(row, { roster, routingRows: routing, staffAssignments }) : null;
          const contact = [row.preferredEmail || row.email, row.phone].filter(Boolean).join(' · ');
          return h(React.Fragment, { key: row.key }, div({ 'data-roster-row': row.key, className: 'to-users-grid', style: {
            display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 600,
            borderBottom: (idx < g.rows.length - 1 || isOpen) ? '.5px solid var(--bdr)' : 'none',
            background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            div({ style: { minWidth: 0 } },
            btn({
              onClick: () => onOpenPerson && onOpenPerson(row),
              style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, maxWidth: '100%', background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
            },
              h(Avatar, { name: row.name, color: roleColor(row.role) }),
              div({ style: { minWidth: 0 } },
                div({ style: { fontWeight: 700, fontSize: 12.5, display: 'flex', alignItems: 'center' } },
                  span({ style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name),
                  h(InfoDot, { title: PROVENANCE_TITLE[row.provenance] })),
                div({ style: { fontSize: 11, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  (row.loc ? sName(row.loc) : (row.staged ? 'No home store yet' : 'District/patch')) + ' · ' + tier),
                div({ 'data-contact': '', style: { fontSize: 11, color: contact ? 'var(--text2)' : 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  contact || 'No email or phone on file'),
              )),
              reports && btn({ onClick: () => toggleExpanded(row.key), 'aria-expanded': isOpen,
                style: { marginTop: 4, marginLeft: 42, fontSize: 11, fontWeight: 700, color: 'var(--text2)', background: 'none', border: 'none', padding: 0, cursor: 'pointer' } },
                phLabel(isOpen ? 'caret-down' : 'caret-right', `Direct reports (${reports.length})`)),
              inviteMsg[row.key] && div({ style: { marginTop: 4, marginLeft: 42, fontSize: 11, color: inviteMsg[row.key].startsWith('Sign-in') ? 'var(--good)' : 'var(--crit)' } }, inviteMsg[row.key]),
              forceReloginMsg[row.key] && div({ style: { marginTop: 4, marginLeft: 42, fontSize: 11, color: forceReloginMsg[row.key].startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, forceReloginMsg[row.key]),
            ),
            // 'to-status-cell' (owner-reported 2026-12-09, SECOND phone screenshot after the
            // Name-share mobile fix above) -- that fix gave Name's grid track a correct 1fr share,
            // but a bare `fr` track still can't shrink below the MIN-CONTENT width of what's
            // inside it, and this cell's StatusPill ("NO LOGIN YET", whiteSpace:'nowrap', no
            // overflow allowance) and the "Last login: …" line below it (also nowrap) both demand
            // their full text width unconditionally. So the Status column was never actually
            // shrinking to its nominal .6fr share on a phone -- it was claiming whatever its
            // widest possible label needed, starving Name's column right back down to its
            // avatar-only floor regardless of Name's own fr value. min-width:0 + overflow:hidden
            // here (plus the matching .to-status-cell CSS in meridian.css's mobile block, which
            // also lets the pill/last-login text WRAP instead of demanding one unbroken line) is
            // what actually lets this column shrink on mobile -- the grid-template-columns share
            // alone was never sufficient without this.
            div({ className: 'to-status-cell', style: { minWidth: 0 } },
              h(StatusPill, row.personId ? { label: 'Active', tone: 'good' } : row.staged ? { label: 'Staged', tone: 'warn', title: row.invitedAt ? 'Invite emailed; not signed in yet' : 'Ready to invite; no email sent yet' } : { label: 'No login yet', tone: 'muted' }),
              row.staged && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, row.invitedAt ? 'Invite sent' : 'Not invited yet'),
              row.staged && inviteEmailProblem(row.email) && div({ 'data-needs-email': row.key, style: { marginTop: 4 } },
                h(StatusPill, { label: 'Needs a real email', tone: 'warn' }),
                span({ style: { fontSize: 10.5, color: 'var(--text3)', marginLeft: 6 } }, inviteEmailProblem(row.email) + '. A personal email is needed before this invite can go out.')),
              // bl-20 (2026-12-07): last-login date next to the Active/No-login-yet pill. Only a
              // row with a real personId can have ever logged in at all; lastLogins is keyed by
              // profile id (same id as row.personId), fed from the service-role-backed
              // time-off-last-logins Edge Function (loadTimeOffLastLogins, lib/supabase.js).
              row.personId && div({
                style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 },
                title: lastLogins[row.personId] ? new Date(lastLogins[row.personId]).toLocaleString() : undefined,
              }, `Last login: ${fmtLastLogin(lastLogins[row.personId])}`)),
            // Actions -- the row's PRIMARY visual weight now (IA pass, owner ask, 2026-12-07:
            // this tab is for managing users, not a balances ledger). Sits right after Status,
            // ahead of Vacation/PTO below, bolder/larger than the de-emphasized balance figures
            // that follow. Same actions, same handlers, same button text as before -- only the
            // position and type weight changed.
            isEditing
              ? div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6, justifySelf: 'start' } },
                  btn({ onClick: () => save(row), style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Save'),
                  btn({ onClick: () => setEditing(null), style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Cancel'))
              : removeTarget === row.key
              ? div({ 'data-remove-confirm': row.key, style: { display: 'flex', flexDirection: 'column', gap: 6, justifySelf: 'start', minWidth: 0 } },
                  div({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text)' } },
                    row.staged ? `Remove ${row.name}'s invite? Nothing has been sent if it was never invited.` : `Deactivate ${row.name}? They can no longer sign in. Balances and history are kept.`),
                  !row.staged && h('input', { type: 'text', value: removeReason, placeholder: 'Reason (optional), e.g. Quit 12/19', 'aria-label': 'Reason',
                    onChange: e => setRemoveReason(e.target.value),
                    style: { padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12 } }),
                  div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                    btn({ onClick: () => confirmRemove(row), disabled: removeBusy, 'data-remove-go': row.key,
                      style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--crit)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: removeBusy ? .6 : 1 } },
                      removeBusy ? 'Working…' : row.staged ? 'Remove invite' : 'Deactivate'),
                    btn({ onClick: () => { setRemoveTarget(null); setRemoveReason(''); },
                      style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, fontSize: 12, cursor: 'pointer' } }, 'Cancel')))
              : div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6, justifySelf: 'start' } },
                  row.staged && !inviteEmailProblem(row.email) && btn({ onClick: () => sendStagedRow(row), disabled: inviteBusy === row.key,
                    title: `Email a sign-in link to ${row.email}. Their staged role, stores and allotments stay as set.`,
                    style: { padding: '7px 14px', borderRadius: 6, border: row.invitedAt ? '.5px solid var(--bdr)' : 'none', background: row.invitedAt ? 'transparent' : 'var(--good)', color: row.invitedAt ? 'var(--text2)' : '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', opacity: inviteBusy === row.key ? .6 : 1 } },
                    inviteBusy === row.key ? 'Sending…' : row.invitedAt ? 'Resend invite' : 'Send invite'),
                  !row.personId && !row.staged && btn({ onClick: () => inviteRow(row), disabled: inviteBusy === row.key,
                    title: (row.preferredEmail || row.email) ? `Send a sign-in link to ${row.preferredEmail || row.email}` : 'No email on file -- use "Invite from Employee Roster" to add one, or "+ Add User Manually"',
                    style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', opacity: inviteBusy === row.key ? .6 : 1 } },
                    inviteBusy === row.key ? 'Sending…' : 'Invite'),
                  row.personId && btn({ onClick: () => toggleAdmin(row),
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: isAdmin ? 'var(--surf2)' : 'transparent', color: isAdmin ? 'var(--good)' : 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' } },
                    isAdmin ? phLabel('check', 'Admin') : 'Make admin'),
                  mySuperAdmin && row.personId && btn({ onClick: () => setRoleStoresTarget(row), title: 'Set app Role and Accessible Stores -- the same fields the main Admin app\'s Users tab edits',
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' } },
                    'Role & Stores'),
                  row.personId && (mySuperAdmin || iOverseeRow(row)) && btn({ onClick: () => forceRelogin(row), disabled: forceReloginBusy === row.key,
                    title: 'Reject their current session and require a fresh sign-in next time the app loads -- a one-time nudge, not an ongoing restriction',
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap', opacity: forceReloginBusy === row.key ? .6 : 1 } },
                    forceReloginBusy === row.key ? 'Working…' : 'Force fresh login'),
                  row.personId && mySuperAdmin && btn({ onClick: () => requireNewPassword(row), disabled: forceReloginBusy === row.key, 'data-require-password': row.key,
                    title: 'Have them choose a new password the next time they open the app',
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap', opacity: forceReloginBusy === row.key ? .6 : 1 } },
                    'Require new password'),
                  // Task 2 (2026-12-07): "move to user" -- spotting the mismatch from THIS
                  // person's own row rather than from the Sync Exceptions candidate list.
                  row.personId && btn({ onClick: () => setLinkFromPerson(row), title: 'Pick a LifeLenz-only candidate that is actually this person',
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' } },
                    'Link LifeLenz identity…'),
                  ((row.personId && row.personId !== me?.id && (mySuperAdmin || iOverseeRow(row))) || row.staged) && btn({
                    onClick: () => { setRemoveTarget(row.key); setRemoveReason(''); }, 'data-remove': row.key,
                    title: row.staged ? 'Remove this staged invite' : 'For someone who has left: switches off their sign-in and moves them to Deactivated. Nothing is deleted.',
                    style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', fontWeight: 700, cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' } },
                    row.staged ? 'Remove invite' : 'Deactivate')),
            // Vacation/PTO -- secondary, glance-style now: smaller/lighter than the account
            // actions above, never removed or hidden (same Adjust editor, same GrantSourceBadge).
            // "Adjust" moved here (owner ask, live, 2026-12-08: "move Adjust button over to the
            // Vacation and PTO columns") -- it edits both fields together in one isEditing pass
            // (see the PTO cell's own input just below), so one trigger sitting with the balance
            // it opens reads more naturally than a same-named button off in the Actions cluster.
            isEditing
              ? div({ style: { display: 'flex', flexDirection: 'column', gap: 3 } },
                  // Retroactive-grant year picker (owner ask, 2026-12-08) -- defaults to the
                  // current year on open; switching it re-reads that year's existing balance via
                  // retargetEditYear so an admin correcting last year's missed grant sees last
                  // year's real number, not a blank/default.
                  row.staged && h('select', { value: form.home || '', 'aria-label': 'Home store', title: 'Home store',
                      onChange: e => setForm({ ...form, home: e.target.value }),
                      style: { fontSize: 10, padding: '2px 4px', borderRadius: 4, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)' } },
                    h('option', { value: '' }, 'Home store…'),
                    h('option', { value: OFFICE_LOC }, 'Office'),
                    timeOffLocs().map(l => h('option', { key: l, value: l }, sName(l)))),
                  row.staged ? div({ style: { fontSize: 10, color: 'var(--text3)' } }, `${form.year} allotment`) :
                  h('select', { value: form.year, onChange: e => retargetEditYear(row, Number(e.target.value)), title: 'Grant year',
                      style: { fontSize: 10, padding: '2px 4px', borderRadius: 4, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text3)' } },
                    [year - 2, year - 1, year, year + 1].map(y => h('option', { key: y, value: y }, String(y)))),
                  h('input', { type: 'number', value: form.vacation, onChange: e => setForm({ ...form, vacation: e.target.value }),
                      style: { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
                  adjustPreview(row, 'vacation'))
              : div(null,
                  div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    div({ style: { fontSize: 11.5, fontWeight: 600, color: 'var(--text2)' } }, sg ? stagedCell(sg.vacation) : vac ? fmtDaysAmount(availableDays(vac), policies, 'vacation') : '—',
                      // Scheduled (owner, 2026-12-21): approved days still ahead, already out of the number shown.
                      !sg && vac && (() => { const ts = takenScheduledSplit({ balance: vac, requests }); return ts.scheduled > 0
                        ? span({ 'data-users-scheduled': 'vacation', title: 'Approved days still ahead: ' + ts.entries.map(e => fmtDate(e.startDate)).join(', '), style: { display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--text3)' } }, `${toDisplayAmount(ts.scheduled, policies, 'vacation').toFixed(1)} scheduled`) : null; })()),
                    (row.personId || row.staged) && btn({ onClick: () => openEdit(row), title: row.staged ? 'Edit home store and staged Vacation/PTO/Holiday' : 'Adjust Vacation/PTO/Holiday',
                      style: { padding: '2px 8px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text3)', fontWeight: 700, cursor: 'pointer', fontSize: 10 } }, 'Adjust'),
                    // "Log Partial Day" (owner ask, 2026-12-08) -- distinct from "Adjust" just to
                    // its left: Adjust edits the raw balance total with no date or audit trail;
                    // this creates a real, dated, already-approved request for a fractional
                    // amount, visible on the Team Calendar like any other entry.
                    row.personId && btn({ onClick: () => setPartialDayTarget(row), title: 'Log a dated, fractional-day time off entry (e.g. half a day)',
                      style: { padding: '2px 8px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text3)', fontWeight: 700, cursor: 'pointer', fontSize: 10 } }, '½ Day')),
                  sg ? div({ style: { fontSize: 10, color: 'var(--text3)' } }, sg.year ? `${sg.year} staged` : 'staged') : h(GrantSourceBadge, { grantSource: vac?.grantSource }),
                  savedFlash && savedFlash.key === row.key && div({ 'data-saved-flash': row.key, role: 'status',
                    style: { marginTop: 4, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, background: 'var(--good)', color: '#fff', fontSize: 10.5, fontWeight: 700 } },
                    phLabel('check', savedFlash.text))),
            isEditing
              ? div(null, h('input', { type: 'number', value: form.pto, onChange: e => setForm({ ...form, pto: e.target.value }),
                  style: { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
                  adjustPreview(row, 'pto'))
              : div(null,
                  // Adjust on PTO and Holiday too (owner ask, 2026-12-19); it opens the same editor as Vacation's.
                  div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    div({ style: { fontSize: 11.5, fontWeight: 600, color: 'var(--text2)' } }, sg ? stagedCell(sg.pto) : pto ? fmtDaysAmount(availableDays(pto), policies, 'pto') : '—',
                      // Scheduled (owner, 2026-12-21): approved days still ahead, already out of the number shown.
                      !sg && pto && (() => { const ts = takenScheduledSplit({ balance: pto, requests }); return ts.scheduled > 0
                        ? span({ 'data-users-scheduled': 'pto', title: 'Approved days still ahead: ' + ts.entries.map(e => fmtDate(e.startDate)).join(', '), style: { display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--text3)' } }, `${toDisplayAmount(ts.scheduled, policies, 'pto').toFixed(1)} scheduled`) : null; })()),
                    (row.personId || row.staged) && btn({ onClick: () => openEdit(row), 'data-adjust': 'pto', title: 'Adjust Vacation/PTO/Holiday',
                      style: { padding: '2px 8px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text3)', fontWeight: 700, cursor: 'pointer', fontSize: 10 } }, 'Adjust')),
                  h(GrantSourceBadge, { grantSource: pto?.grantSource })),
            isEditing
              ? div(null, h('input', { type: 'number', min: 0, value: form.holiday, placeholder: '0', 'aria-label': 'Holiday days', onChange: e => setForm({ ...form, holiday: e.target.value }),
                  style: { width: '100%', padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
                  adjustPreview(row, 'holiday'))
              : div({ 'data-holiday-cell': row.key },
                  div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    div({ style: { fontSize: 11.5, fontWeight: 600, color: 'var(--text2)' } }, sg ? stagedCell(sg.holiday) : hol ? fmtDaysAmount(availableDays(hol), policies, 'holiday') : '—'),
                    (row.personId || row.staged) && btn({ onClick: () => openEdit(row), 'data-adjust': 'holiday', title: 'Adjust Vacation/PTO/Holiday',
                      style: { padding: '2px 8px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text3)', fontWeight: 700, cursor: 'pointer', fontSize: 10 } }, 'Adjust')),
                  h(GrantSourceBadge, { grantSource: hol?.grantSource })),
          ),
          isOpen && reports && div({ 'data-direct-reports': row.key, style: {
            padding: '8px 14px 12px 56px', minWidth: 600, background: idx % 2 ? 'var(--surf2)' : 'transparent',
            borderBottom: idx < g.rows.length - 1 ? '.5px solid var(--bdr)' : 'none', display: 'flex', flexDirection: 'column', gap: 6,
          } },
            !reports.length
              ? div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
                  row.loc ? 'Nobody else at this store is on the roster yet.' : 'Nobody resolves as reporting to them in the org assignments yet.')
              : reports.map(rp => div({ key: rp.key, style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  h(Avatar, { name: rp.name, color: roleColor(rp.role), size: 22 }),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, rp.name),
                  span({ style: { fontSize: 11, color: 'var(--text3)' } }, rosterTierOf(rp) + (rp.loc && !row.loc ? ' · ' + sName(rp.loc) : '')))),
            suggestion && div({ 'data-routing-suggestion': row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
              marginTop: 4, padding: '8px 10px', borderRadius: 8, border: '.5px dashed var(--bdr2)' } },
              span({ style: { fontSize: 11.5, color: 'var(--text2)' } },
                span({ style: { fontWeight: 700 } }, 'Suggested approver: '), suggestion.approverName,
                ` (from ${_SUGGEST_BASIS[suggestion.basis]}; today: ${_CURRENT_SOURCE[suggestion.currentSource]})`),
              onSuggestRouting && btn({ onClick: () => onSuggestRouting(suggestion),
                style: { fontSize: 11, fontWeight: 700, padding: '5px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } },
                phLabel('arrow-right', 'Review in Routing', { trailing: true }))),
          ));
        }))),
    )),
    autoPreview && h(AutoGrantPreviewModal, {
      preview: autoPreview, year,
      onConfirm: confirmAutoGrantsFromPreview, onClose: () => setAutoPreview(null),
    }),
    deactivatedRows.length > 0 && div({ 'data-deactivated-section': true, style: { borderRadius: 10, border: '.5px solid var(--bdr)', background: 'var(--surf)', overflow: 'hidden' } },
      btn({ type: 'button', onClick: () => setShowDeactivated(v => !v), 'data-deactivated-toggle': true,
        style: { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 14px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text2)', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' } },
        span(null, `Deactivated · ${deactivatedRows.length}`),
        span({ style: { textTransform: 'none', letterSpacing: 0, color: 'var(--text3)' } }, showDeactivated ? 'Hide' : 'Show')),
      showDeactivated && div({ style: { display: 'flex', flexDirection: 'column' } },
        deactivatedRows.map((d, i) => div({ key: d.personId, 'data-deactivated-row': d.personId,
          style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderTop: '.5px solid var(--bdr)', background: i % 2 ? 'var(--surf2)' : 'transparent', flexWrap: 'wrap' } },
          h(Avatar, { name: d.name, color: 'var(--text3)', size: 26 }),
          div({ style: { flex: 1, minWidth: 160 } },
            div({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)' } }, d.name),
            div({ style: { fontSize: 11, color: 'var(--text3)' } },
              [d.loc ? sName(d.loc) : null, d.changedAt ? `Deactivated ${fmtDate(String(d.changedAt).slice(0, 10))}` : 'Deactivated', d.reason || null].filter(Boolean).join(' · '))),
          btn({ onClick: () => reactivatePerson(d), 'data-reactivate': d.personId,
            style: { padding: '6px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer', fontSize: 12 } },
            'Reactivate'))))),
    rosterInviteOpen && h(RosterInviteModal, { roster, onChanged, onClose: () => setRosterInviteOpen(false), hireDateByKey, profileDatesByPersonId, jobCodeTable,
      stagedEmails: stagedRows.map(r => r.email) }),
    addUserOpen && h(AddUserManuallyModal, { onChanged, onClose: () => setAddUserOpen(false), roster, createdBy: me?.id }),
    copyEmails && h(CopyEmailsModal, { rows: filtered, profiles, lastLogins, initial: copyEmails.initial, onClose: () => setCopyEmails(null),
      scopeNote: filtered.length < listRows.length ? 'Only the people your filters show right now' : 'Everyone on the Users list. Filter the list first to copy one store, patch or role.' }),
    bulkImportOpen && h(BulkImportTool, { profiles, onChanged, onClose: () => setBulkImportOpen(false), createdBy: me?.id }),
    dupMergeOpen && canMergeProfiles && h(MergeDuplicateProfilesModal, { profiles, roster, pairs: duplicatePairs, onChanged, onClose: () => setDupMergeOpen(false) }),
    linkFromPerson && h(LinkIdentityModal, { roster, fixedSide: { kind: 'person', row: linkFromPerson }, onChanged, onClose: () => setLinkFromPerson(null) }),
    roleStoresTarget && h(RoleStoresEditModal, {
      row: roleStoresTarget, profiles, onChanged, onClose: () => setRoleStoresTarget(null),
    }),
    partialDayTarget && h(LogPartialDayModal, {
      row: partialDayTarget, me, balances, policies, onSaved: onChanged, onClose: () => setPartialDayTarget(null),
    }),
  );
}

// "Practice mode" preview for Bulk Apply Auto Grants (owner ask, 2026-12-11) -- shows exactly
// what applyAutoGrantsBulk WOULD do, computed via the same dryRun:true path (same eligibility
// math, same existing-row/manual-skip read), before anything is written. First exercised live
// for the real 2026->2027 year-end rollover; the same modal, unchanged, is the rehearsal for
// 2027->2028 a year later.
function AutoGrantPreviewModal({ preview, year, onConfirm, onClose }) {
  const { rows, busy } = preview;
  const grantCount = rows.reduce((n, { result }) => n + (result.buckets?.filter(b => b.wouldApply).length || 0), 0);
  const peopleWithGrants = rows.filter(({ result }) => result.buckets?.some(b => b.wouldApply)).length;
  const peopleSkipped = rows.length - peopleWithGrants;
  const bucketLabel = { vacation: 'Vacation', pto: 'PTO', holiday: 'Holiday' };

  return h(ToModal, {
    title: `Review Auto Grants — ${year}`,
    subtitle: busy ? 'Computing…' : `${rows.length} people reviewed, nothing written yet`,
    onClose, maxWidth: 720,
    footer: div({ style: { display: 'flex', gap: 10, justifyContent: 'flex-end' } },
      btn({ onClick: onClose, style: { padding: '8px 16px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontSize: 12, cursor: 'pointer' } }, 'Cancel'),
      btn({ onClick: onConfirm, disabled: busy || grantCount === 0,
        style: { padding: '8px 16px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontSize: 12, fontWeight: 700, cursor: (busy || grantCount === 0) ? 'default' : 'pointer', opacity: (busy || grantCount === 0) ? .6 : 1 } },
        `Apply ${grantCount} Grant${grantCount === 1 ? '' : 's'}`)),
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      busy
        ? div({ style: { textAlign: 'center', padding: '32px 0', color: 'var(--text3)', fontSize: 12 } }, 'Computing what each person would be granted…')
        : div(null,
          div({ style: { fontSize: 11.5, color: 'var(--text2)', marginBottom: 10, padding: '8px 12px', background: 'var(--surf2)', borderRadius: 8 } },
            `${grantCount} grant${grantCount === 1 ? '' : 's'} across ${peopleWithGrants} people would be written. ${peopleSkipped} ${peopleSkipped === 1 ? 'person has' : 'people have'} no change (already set manually, unmapped job code, no hire date, or not yet eligible).`),
          grantCount === 0 && div({ style: { fontSize: 11.5, color: 'var(--text3)', textAlign: 'center', padding: '12px 0' } }, 'Nothing to apply — every visible person is already covered or ineligible.'),
          div({ style: { display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 420, overflowY: 'auto' } },
            rows.filter(({ result }) => result.buckets?.some(b => b.wouldApply)).map(({ row, result }) =>
              div({ key: row.key, style: { padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
                div({ style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 } },
                  h(Avatar, { name: row.name, color: roleColor(row.role), size: 24 }),
                  div({ style: { fontWeight: 700, fontSize: 12 } }, row.name),
                  div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, row.loc ? sName(row.loc) : 'District/patch')),
                div({ style: { fontSize: 11, color: 'var(--text2)', marginLeft: 34, display: 'flex', gap: 14, flexWrap: 'wrap' } },
                  result.buckets.filter(b => b.wouldApply).map(b =>
                    span({ key: b.bucket }, `${bucketLabel[b.bucket] || b.bucket}: `, h('b', null, `${b.grantedDays} day${b.grantedDays === 1 ? '' : 's'}`)))))
            )
          ),
        ),
    ),
  );
}

// Role & Accessible Stores editor (owner ask, 2026-12-07) -- lets a Time Off Super Admin set the
// SAME two profiles fields (role, accessible_locs) admin.js's own Users tab edits, without ever
// leaving Time Off. See AdminUsersTab's own header comment above for the full "why" (the RLS
// policy this write goes through, and why it works for Molly specifically). Deliberately a
// SEPARATE modal rather than reusing the vacation/pto inline-edit row state above -- different
// fields, different save path, and keeping them apart means neither can leak into the other's
// save() call.
export function RoleStoresEditModal({ row, profiles = [], onChanged, onClose }) {
  const current = profiles.find(p => p.id === row.personId);
  const [role, setRole] = useState(current?.role || row.role || 'manager');
  const currentLocs = current?.accessible_locs;
  // A zero-store profile (['__none__']) seeds an EMPTY multi selection -- never the sentinel as a "store", and never 'all'.
  const [locValue, setLocValue] = useState(
    isNoStoresScope(currentLocs) ? { level: 'multi', ids: [] }
      : currentLocs && currentLocs.length ? { level: 'multi', ids: currentLocs.map(unpadLoc) } : { level: 'all', id: null }
  );
  const customGroups = useCustomLocationGroups();
  // Position tag (owner ask, 2026-12-08) -- independent of `role` (which drives permission
  // templates) and of profiles.job_title_code (LifeLenz-roster-driven, hourly-employee scoped,
  // auto-synced -- see that column's own comment). Purely an admin-set label for later batch
  // panel-access decisions ("turn on Labor Tools for everyone tagged GM") without touching role.
  const [positionTag, setPositionTag] = useState(current?.position_tag || row.positionTag || '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  async function save() {
    setSaving(true); setMsg('');
    // A person who is zero-store today and still has nothing selected stays zero-store (writing null would widen them to ALL
    // stores). Giving them a real role while leaving them with no stores is allowed but must be an explicit, confirmed choice.
    const staysZeroStore = isNoStoresScope(currentLocs) && locValue.level === 'multi' && realLocs(locValue.ids).length === 0;
    if (staysZeroStore && role !== 'manager'
        && !(typeof window !== 'undefined' && window.confirm('This person will have NO stores -- they will be able to sign in as ' + role + ' but see no store data. Save anyway?'))) {
      setSaving(false); setMsg('Not saved -- pick at least one store, or confirm to save with no stores.'); return;
    }
    const accessLocs = staysZeroStore ? [NO_STORES_LOC]
      : locValue.level === 'all' ? null
      : locValue.level === 'multi' ? (realLocs(locValue.ids).length ? realLocs(locValue.ids) : null)
      : locationSelectorLocs(locValue, locTree());
    const { error, tenantError } = await updateProfileAsAdmin(supabase, row.personId,
      { role, accessible_locs: accessLocs, position_tag: positionTag.trim() || null });
    setSaving(false);
    if (error) { setMsg('Could not save -- ' + error.message); return; }
    if (tenantError) { setMsg(TENANT_ADOPT_FAIL_NOTE + tenantError); onChanged?.(); return; }
    setMsg('Saved.');
    onChanged?.();
  }

  return h(ToModal, { title: `Role & Stores -- ${row.name}`, subtitle: 'Sets profiles.role, profiles.accessible_locs and profiles.position_tag -- the same fields the main Admin app\'s Users tab edits', onClose },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Role'),
        h('select', { value: role, onChange: e => setRole(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          DEFAULT_ROLES.map(r => h('option', { key: r.id, value: r.id }, r.label)))),
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Accessible Stores (blank = all)'),
        // Owner ask, live, 2026-12-08: "change the location picker to the one i like please" --
        // this is the exact picker (Users & Balances' "Role & Stores" modal) the owner flagged
        // by screenshot, a plain native <select multiple> listbox under variant:'dropdown'.
        // 'checklist' (new in PanelControls.js) replaces it with a per-store row + selection
        // circle, keeping the same quick-add-group/All/Clear toolbar.
        h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: locValue, onChange: setLocValue })),
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Position tag (optional)'),
        h('input', { type: 'text', list: 'position-tag-options', value: positionTag, onChange: e => setPositionTag(e.target.value), placeholder: 'e.g. GM, AM, Office Staff',
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
        h('datalist', { id: 'position-tag-options' }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t }))),
        div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, 'Not the same as Role -- a free-form label for batch panel-access decisions later, independent of what this person can currently see or do.')),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      div({ style: { display: 'flex', gap: 8 } },
        btn({ onClick: save, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Saving…' : 'Save'),
        btn({ onClick: onClose, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer' } }, 'Cancel')),
    ),
  );
}

// ============================================================================
// Admin > Sync Exceptions -- reversible + always logged (owner decision, 2026-12-05)
// ============================================================================
// Detection lives in src/engine/time-off.js's detectSyncExceptions() (2026-12-06): driven by the
// real LifeLenz roster change log (lifelenz_roster_status_changes) when it exists, snapshot-only
// fallback when it doesn't. This used to filter inline on the status equalling lowercase
// "inactive" -- a value real LifeLenz data never carries ('Active'/'Terminated'/'LOA', measured live), so
// "Flagged inactive" could never fire and "New" listed terminated people.
function _syncReasonText(row) {
  const title = resolveJobTitleByCode(row.jobTitleCode) || (row.jobTitleCode ? `job ${row.jobTitleCode}` : '');
  const when = row.changedAt ? ` ${row.changedAt}` : '';
  const why = row.reason === 'first_seen' ? `New in LifeLenz${when}`
    : row.reason === 'returned' ? `Back to ${row.newStatus || 'Active'} in LifeLenz${when} (was ${row.priorStatus || 'inactive'})`
    : row.reason === 'assignment' ? 'Assigned in org roster, no Time Off account yet'
    : row.reason === 'inactive' ? (row.signal === 'change_log'
      ? `LifeLenz: ${row.priorStatus || '?'} → ${row.newStatus || 'inactive'}${when}`
      : `LifeLenz shows ${row.newStatus || 'inactive'} (since before change tracking began)`)
    : 'Active in LifeLenz, no Time Off account yet';
  const base = title ? `${why} · ${title}` : why;
  // Task 1 (2026-12-07) -- a job-code-assisted match is never shown as a settled identity. Most
  // commonly a married/maiden-name change: LifeLenz's name didn't exact-match, but exactly one
  // person at this store shares the job title (+ hire date, when both sides have one).
  return row.lifelenzMatchedBy === 'job_code' ? `${base} · unconfirmed match (job title + store, not name) — please confirm` : base;
}

// "Suggested match" column (owner ask, queued 2026-12-19): suggestSyncMatch() in engine/time-off.js names
// the most likely counterpart (existing login, staged invite, or for a flagged-inactive person an active
// LifeLenz record elsewhere) and why, or "No likely match". Read-only -- no action is attached to it.
const SYNC_COLS = '2fr .9fr 2.2fr 2fr auto';
const SYNC_MIN_W = 760;
const SYNC_EXPLAINER = [
  ['New or possibly eligible', 'a manager in LifeLenz with no Time Off login. Invite emails them a sign-in link right away. Match to existing user says they already have a login under another name. Dismiss takes them off the list.'],
  ['Flagged inactive', 'someone with a login who no longer shows as active in LifeLenz. Deactivate turns their login off and keeps their history. Mark as transfer only writes a note in the audit log.'],
  ['Moved into or between benefit-eligible roles', 'information only. It shows whose job title changed, so you can check their days off. There is nothing to click.'],
];
const ELIG_CATCH_UP_NOTE = 'Dates of Dec 16, 2026 mean "by Dec 16": the sync caught up that day after nine days without one, so some people marked New to LifeLenz then had already worked here a while.';
const ELIG_COLS = '1.6fr .9fr 3fr .8fr';
const ELIG_MIN_W = 680;

function _syncTableHeader() {
  return div({ style: { display: 'grid', gridTemplateColumns: SYNC_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
    fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: SYNC_MIN_W } },
    span(null, 'Name'), span(null, 'Store'), span(null, 'Why they’re listed'), span(null, 'Suggested match'), span(null, ''));
}

function _syncSuggestedMatchCell(s) {
  if (!s || !s.match) return div({ 'data-suggested-match': 'none', style: { fontSize: 11.5, color: 'var(--text3)' } }, s?.reason || 'No likely match');
  const weak = s.signal === 'name_other_store' || s.alsoMatches > 0;
  return div({ 'data-suggested-match': s.signal, style: { minWidth: 0 } },
    div({ style: { fontSize: 12, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
      s.match.name, s.match.loc ? span({ style: { fontWeight: 400, color: 'var(--text3)' } }, ` · ${sName(s.match.loc)}`) : null),
    div({ style: { fontSize: 11, color: weak ? 'var(--warn)' : 'var(--text3)' } }, s.reason));
}

export function AdminSyncTab({ roster, accountStatus, dismissals, identityLinks = [], statusChanges, onChanged, onOpenPerson, profiles = [], pendingInvites = [], lifelenzRoster = [], benefitTiers = [] }) {
  const { mode, newOrEligible, flaggedInactive, baselineCount, hasLoginCount } = useMemo(
    () => detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals }),
    [roster, statusChanges, accountStatus, dismissals]);
  // Benefit-eligibility pills (owner ask, 2026-12-21). "Eligible" = the Eligibility Worksheet's own
  // job-code table, picked by the same rule AdminEligibilityTab uses (live tiers win, else the
  // hardcoded benefit guide). Read-only: no button here grants or writes anything.
  const eligJobCodeTable = useMemo(() => benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE, [benefitTiers]);
  const eligIndex = useMemo(() => indexEligibilityEvents(benefitEligibilityEvents(statusChanges, { jobCodeTable: eligJobCodeTable })), [statusChanges, eligJobCodeTable]);
  // Someone in the two review sections above already shows their role change there, so they aren't repeated here.
  const eligChangeRows = useMemo(() => {
    const listed = new Set([...newOrEligible, ...flaggedInactive].map(r => r.key));
    return benefitEligibilityChangeRows({ roster, statusChanges, jobCodeTable: eligJobCodeTable }).filter(({ row }) => !listed.has(row.key));
  }, [roster, statusChanges, eligJobCodeTable, newOrEligible, flaggedInactive]);
  const [eligFilter, setEligFilter] = useState('all');
  const eligCounts = useMemo(() => ({
    became: eligChangeRows.filter(r => r.events.some(e => e.kind === 'became_eligible')).length,
    moved: eligChangeRows.filter(r => r.events.some(e => e.kind === 'eligible_to_eligible')).length,
  }), [eligChangeRows]);
  const eligVisible = eligFilter === 'became' ? eligChangeRows.filter(r => r.events.some(e => e.kind === 'became_eligible'))
    : eligFilter === 'moved' ? eligChangeRows.filter(r => r.events.some(e => e.kind === 'eligible_to_eligible'))
    : eligChangeRows;
  const eligPills = (events) => events.length > 0 && div({ 'data-elig-pills': '1', style: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 } },
    events.map((ev, i) => {
      const d = describeEligibilityEvent(ev, { jobCodeTable: eligJobCodeTable });
      return div({ key: i, 'data-elig-kind': ev.kind, style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        h(StatusPill, { label: d.pill, tone: d.tone, title: ev.date ? 'The day the daily LifeLenz pull first saw this change' : 'No date on file for this change' }),
        d.fromTo && span({ style: { fontSize: 11, color: 'var(--text2)' } }, d.fromTo));
    }));
  const suggestionByKey = useMemo(() => {
    const m = new Map();
    for (const row of [...newOrEligible, ...flaggedInactive]) {
      m.set(row.key, suggestSyncMatch(row, { roster, profiles, pendingInvites, lifelenzRoster, storeLabelOf: l => sName(l) }));
    }
    return m;
  }, [newOrEligible, flaggedInactive, roster, profiles, pendingInvites, lifelenzRoster]);
  // Task 2 (2026-12-07): the "match to existing user" picker. `linkTarget` is the LifeLenz-only
  // candidate row the admin clicked -- opening LinkIdentityModal in its 'candidate' direction.
  const [linkTarget, setLinkTarget] = useState(null);
  // Access/admin options (owner ask, 2026-12-07: onboarding Molly/Ashley/Hugh, found while
  // answering "how to best tie them in without creating a manual user and having duplicates" --
  // this screen's own "Invite" button was a REAL, SEPARATE gap from the one just fixed in
  // RosterInviteModal/sendRosterInvite: this component defined its OWN local invite() that only
  // ever called dismissTimeOffException -- it never sent an actual sign-in link at all, silently.
  // It now calls the same real sendRosterInvite() every other entry point uses, with the same
  // modal-level Account Access Type / Time Off Admin / Super Admin options RosterInviteModal has
  // (a picklist of many rows, not a single-person form) -- defaults to Full Meridian access, same
  // convention as every other invite surface.
  const [inviteAccess, setInviteAccess] = useState('timeoff_only');
  const [inviteGrantAdmin, setInviteGrantAdmin] = useState(false);
  const [inviteSuperAdmin, setInviteSuperAdmin] = useState(false);
  useEffect(() => { if (!inviteGrantAdmin) setInviteSuperAdmin(false); }, [inviteGrantAdmin]);
  // Role + Store scope + Position tag (owner ask, 2026-12-08) -- same shared "applies to whoever
  // you invite next" pattern as Account Access Type above, same reasoning as RosterInviteModal's
  // own identical controls (see that component's header comment): this screen's invite() was the
  // exact one found missing a Role/store step while onboarding Molly/Ashley/Hugh.
  const [inviteRole, setInviteRole] = useState('manager');
  const [inviteStoreScope, setInviteStoreScope] = useState('own');
  const [inviteCustomLocValue, setInviteCustomLocValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [invitePositionTag, setInvitePositionTag] = useState('');
  const [inviteBusyKey, setInviteBusyKey] = useState(null);
  const [inviteMsgByKey, setInviteMsgByKey] = useState({});
  const nameOfPerson = pid => roster.find(r => r.personId === pid)?.name || pid;
  // "Clear list" (owner ask 2026-12-19) hides dismissals from this list without undoing them;
  // "Show cleared" brings them back so any of them can still be undone.
  const [showCleared, setShowCleared] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearErr, setClearErr] = useState('');
  const activeDismissals = dismissals.filter(d => !d.undoneAt);
  const clearedCount = activeDismissals.filter(d => d.hiddenFromRecentAt).length;
  const recentlyActioned = [
    ...accountStatus.filter(s => s.status === 'deactivated').map(s => ({ kind: 'deactivated', ...s })),
    ...activeDismissals.filter(d => showCleared || !d.hiddenFromRecentAt).map(d => ({ kind: 'dismissed', ...d })),
    ...identityLinks.filter(l => !l.undoneAt).map(l => ({ kind: 'linked', ...l })),
  ];
  const visibleDismissalIds = recentlyActioned.filter(a => a.kind === 'dismissed' && !a.hiddenFromRecentAt).map(a => a.id);
  const dismissedNameOf = a => {
    const hit = roster.find(r => String(r.personKey || '') === String(a.candidateKey || '') && exceptionDismissLoc(r.loc) === exceptionDismissLoc(a.loc))
      || roster.find(r => String(r.personKey || '') === String(a.candidateKey || ''));
    if (hit?.name) return hit.name;
    return /^\d+$/.test(String(a.candidateKey || '')) ? '' : String(a.candidateKey || '');
  };
  async function clearRecent() {
    setClearBusy(true); setClearErr('');
    const res = await setTimeOffDismissalsHiddenFromRecent(visibleDismissalIds, true);
    setClearBusy(false);
    if (res?.error) { setClearErr(`Could not clear the list: ${res.error}`); return; }
    if ((res?.count ?? visibleDismissalIds.length) < visibleDismissalIds.length) {
      setClearErr(`Cleared ${res.count} of ${visibleDismissalIds.length}. The rest are outside your stores.`);
    }
    setShowCleared(false); onChanged();
  }
  // "Last compared" -- the real most-recent detectedAt out of the change log we actually have,
  // never a fabricated precise time. Snapshot mode has no log at all, so it can only say "today"
  // (this comparison IS running right now, against whatever the roster loaders just returned).
  const lastComparedRaw = mode === 'change_log' && statusChanges.length
    ? statusChanges.reduce((max, e) => (e.detectedAt && e.detectedAt > max) ? e.detectedAt : max, statusChanges[0].detectedAt || '')
    : null;
  const lastComparedDate = lastComparedRaw ? new Date(lastComparedRaw) : null;
  const lastCompared = lastComparedDate && !isNaN(+lastComparedDate)
    ? lastComparedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;

  // Real send (was: dismissTimeOffException only -- a silent no-op invite, see this component's
  // own state comment above). sendRosterInvite() already calls dismissTimeOffException internally
  // once the send succeeds, so this never double-dismisses.
  async function invite(row) {
    setInviteBusyKey(row.key);
    const accessibleLocs = inviteStoreScope === 'own' ? undefined
      : inviteStoreScope === 'all' ? null
      : locationSelectorLocs(inviteCustomLocValue, locTree());
    const res = await sendRosterInvite(row, undefined, {
      role: inviteRole, accessibleLocs, positionTag: invitePositionTag.trim() || null,
      timeOffOnly: inviteAccess === 'timeoff_only', grantAdmin: inviteGrantAdmin, superAdmin: inviteSuperAdmin,
    });
    setInviteMsgByKey(m => ({ ...m, [row.key]: res.msg }));
    setInviteBusyKey(null);
    if (res.ok) onChanged();
  }
  async function dismiss(row) {
    const res = await dismissTimeOffException({ loc: row.loc, candidateKey: row.personKey, reason: 'not eligible' });
    // A refused save used to look like a button that did nothing (2026-12-19, Brad/Hugh report).
    if (res?.error && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not dismiss ${row.name || 'this person'}: ${res.error}`);
    onChanged();
  }
  // Same one-step deactivate as Users (2026-12-19): records the status AND switches off the login.
  async function deactivate(row) {
    if (!(await confirmAction({ timeOff: true, title: `Deactivate ${row.name || 'this person'}?`, confirmLabel: 'Deactivate',
      body: 'They can no longer sign in. Balances and history are kept, and you can reactivate them under Recently actioned.' }))) return;
    const res = await setTimeOffPersonActive({ personId: row.personId, active: false, reason: `LifeLenz shows ${row.newStatus || 'inactive'}${row.changedAt ? ` as of ${row.changedAt}` : ''}, no transfer confirmed` });
    if (res?.error && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not deactivate ${row.name || 'this person'}: ${res.error}`);
    onChanged();
  }
  // No account_status/exception_dismissals row makes sense for "transfer" (the person isn't
  // deactivated and isn't a dismissed candidate) -- the DB triggers that auto-log those two
  // tables don't cover this action, so it needs an explicit audit write of its own, same as the
  // owner's "all other actions logged appropriately" ask. The flag itself simply won't re-surface
  // once LifeLenz shows them active at a store again -- nothing to clear or undo.
  async function markTransfer(row) {
    await writeTimeOffAuditLog({ action: 'account.mark_transfer', targetType: 'time_off_account_status', targetId: row.personId, after: { loc: row.loc, name: row.name } });
    onChanged();
  }
  async function reactivate(personId) {
    const res = await setTimeOffPersonActive({ personId, active: true, reason: 'Reactivated' });
    if (res?.error && typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(`Could not reactivate: ${res.error}`);
    onChanged();
  }
  async function undoDismiss(id) { await undoTimeOffExceptionDismissal(id); onChanged(); }
  async function undoLink(id) { await undoTimeOffIdentityLink(id); onChanged(); }

  // Print / CSV / PDF (owner ask, 2026-12-31): what the screen shows, role changes following the filter pill.
  const [pdfStatus, setPdfStatus] = useState('idle');
  const exportBase = `time-off-sync-exceptions_${new Date().toLocaleDateString('en-CA')}`;
  const exportTable = () => syncExceptionsReportRows({ newOrEligible, flaggedInactive, eligChangeRows: eligVisible }, {
    storeLabelOf: l => sName(l), reasonOf: _syncReasonText,
    matchOf: r => { const s = suggestionByKey.get(r.key); return s?.match ? `${s.match.name}${s.match.loc ? ` (${sName(s.match.loc)})` : ''}: ${s.reason}` : 'No likely match'; },
    changeOf: ev => { const d = describeEligibilityEvent(ev, { jobCodeTable: eligJobCodeTable }); return `${d.pill}${d.fromTo ? ` (${d.fromTo})` : ''}`; },
    note: eligVisible.length ? ELIG_CATCH_UP_NOTE : '',
  });
  const exportSubtitle = () => `${newOrEligible.length + flaggedInactive.length} to review, ${eligVisible.length} role changes for information. Generated ${new Date().toLocaleString()}`;
  const exportEmpty = !newOrEligible.length && !flaggedInactive.length && !eligVisible.length;
  function doExportCsv() { exportReportCSV({ filename: exportBase, ...exportTable() }); }
  function doPrint() { printReportHTML({ title: 'Sync Exceptions', subtitle: exportSubtitle(), ...exportTable() }); }
  async function doExportPdf() {
    setPdfStatus('busy');
    try { await exportReportPDF({ filename: exportBase, title: 'Sync Exceptions', subtitle: exportSubtitle(), ...exportTable() }); }
    finally { setPdfStatus('idle'); }
  }
  const exportBtn = (id, onClick, label, busy = false) => btn({ key: id, 'data-sync-export': id, onClick, disabled: exportEmpty || busy,
    style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)',
      cursor: exportEmpty || busy ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: exportEmpty || busy ? .6 : 1 } }, label);

  function syncRow(row, idx, total, actions) {
    return div({ key: row.key, style: {
      display: 'grid', gridTemplateColumns: SYNC_COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: SYNC_MIN_W,
      borderBottom: idx < total - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
    } },
      btn({
        onClick: () => onOpenPerson && onOpenPerson(row),
        style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
      },
        h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
        span({ style: { fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name)),
      span({ style: { fontSize: 12, color: 'var(--text2)' } }, row.loc ? sName(row.loc) : 'District/patch'),
      div({ style: { minWidth: 0 } },
        span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, _syncReasonText(row)),
        // A flagged-inactive row (has a login) shows real events only; a new row also says when it
        // is in an eligible role with no date on file.
        eligPills(row.personId ? eligibilityEventsForRow(row, eligIndex) : eligibilityNotesForRow(row, eligIndex, { jobCodeTable: eligJobCodeTable }))),
      _syncSuggestedMatchCell(suggestionByKey.get(row.key)),
      div({ style: { display: 'flex', gap: 8, justifySelf: 'end' } }, actions(row)),
    );
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null,
        h(Eyebrow, null, 'Compared against the live LifeLenz roster pull'),
        h(PageTitle, null, 'Sync Exceptions'),
        div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 2 } }, `Last compared: ${lastCompared || 'today'}`)),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        exportBtn('print', doPrint, phLabel('printer', 'Print')),
        exportBtn('csv', doExportCsv, phLabel('download-simple', 'Export CSV')),
        exportBtn('pdf', doExportPdf, pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF'), pdfStatus === 'busy'))),
    card(div({ 'data-sync-explainer': '1', style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, lineHeight: 1.5, color: 'var(--text2)' } },
      div({ style: { fontWeight: 700, fontSize: 13, color: 'var(--text)' } }, 'What this list means'),
      div(null, 'Every day LifeLenz is compared with the people who have a Time Off login, and any manager who doesn’t line up is listed here. Nothing changes until you click a button, and Dismiss, Match and Deactivate can all be undone under Recently actioned.'),
      ...SYNC_EXPLAINER.map(([term, text]) => div({ key: term }, span({ style: { fontWeight: 700, color: 'var(--text)' } }, `${term}: `), text)))),
    mode === 'snapshot'
      ? Banner({ tone: 'warn' }, 'LifeLenz change history isn’t available yet, so this is a point-in-time comparison only: it can’t tell who is new since the last sync from who has been on the roster all along.')
      : baselineCount > 0 && div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        `Comparing against LifeLenz’s day-over-day change history. ${baselineCount} other LifeLenz ${baselineCount === 1 ? 'person was' : 'people were'} on the roster before change tracking began, with no login matched to ${baselineCount === 1 ? 'that record, and is' : 'those records, and are'} not listed as new. Invite them from Users if needed.${hasLoginCount > 0 ? ` ${hasLoginCount} more already ${hasLoginCount === 1 ? 'has' : 'have'} a login, so ${hasLoginCount === 1 ? 'isn’t' : 'aren’t'} listed.` : ''}`),
    newOrEligible.length > 0 && card(div({ style: { padding: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Role -- set BEFORE inviting, applies to whoever you invite below'),
        h('select', { value: inviteRole, onChange: e => setInviteRole(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          DEFAULT_ROLES.map(r => h('option', { key: r.id, value: r.id }, r.label)))),
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Store scope -- set BEFORE inviting, applies to whoever you invite below'),
        h(SegmentedPills, { value: inviteStoreScope, onChange: setInviteStoreScope, options: [
          { id: 'own', label: 'Their own store' }, { id: 'all', label: 'All stores' }, { id: 'custom', label: 'Specific stores…' },
        ] }),
        inviteStoreScope === 'own' && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } }, 'Recommended -- each person is scoped to the store on their roster record, not the whole district.'),
        inviteStoreScope === 'all' && div({ style: { fontSize: 10.5, color: 'var(--warn)', marginTop: 4 } }, 'Unrestricted -- every store\'s data. Only for a DO/OM/VP-tier invite that genuinely needs it.'),
        inviteStoreScope === 'custom' && div({ style: { marginTop: 6 } },
          h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, value: inviteCustomLocValue, onChange: setInviteCustomLocValue }))),
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Position tag (optional) -- applies to whoever you invite below'),
        h('input', { type: 'text', list: 'sync-invite-position-tag-options', value: invitePositionTag, onChange: e => setInvitePositionTag(e.target.value), placeholder: 'e.g. GM, AM, Office Staff',
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
        h('datalist', { id: 'sync-invite-position-tag-options' }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t })))),
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Account Access Type -- set BEFORE inviting, applies to whoever you invite below'),
        h(SegmentedPills, { value: inviteAccess, onChange: setInviteAccess, options: TIME_OFF_INVITE_ACCESS_OPTIONS }),
        inviteAccess === 'timeoff_only' && (inviteRole === 'admin' || inviteRole === 'owner')
          ? div({ style: { fontSize: 10.5, color: '#ef4444', marginTop: 4, fontWeight: 600 } },
              phLabel('warning', 'Role above is admin/owner -- unconditionally un-restrictable, so "Time Off only" will NOT actually confine this person. For a business owner, pick VP and set the Position Tag to Owner or Operator.', { top: true }))
          : inviteAccess === 'timeoff_only' && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } },
              'Writes an explicit Deny for every other panel, plus a guaranteed Allow for Time Off -- holds for any role below admin/owner.')),
      div(null,
        div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('input', { type: 'checkbox', id: 'sync-grant-admin', checked: inviteGrantAdmin, onChange: e => setInviteGrantAdmin(e.target.checked), style: { width: 16, height: 16, cursor: 'pointer' } }),
          lbl({ htmlFor: 'sync-grant-admin', style: { fontSize: 11.5, color: 'var(--text2)', cursor: 'pointer' } }, 'Grant Time Off Admin')),
        inviteGrantAdmin && div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, marginLeft: 24 } },
          h('input', { type: 'checkbox', id: 'sync-super-admin', checked: inviteSuperAdmin, onChange: e => setInviteSuperAdmin(e.target.checked), style: { width: 16, height: 16, cursor: 'pointer' } }),
          lbl({ htmlFor: 'sync-super-admin', style: { fontSize: 11.5, color: 'var(--text2)', cursor: 'pointer' } }, 'Super Admin -- no restrictions within Time Off'))),
    )),
    card(div(null,
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderBottom: newOrEligible.length ? 'none' : undefined } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'New or possibly eligible'),
        h(StatusPill, { label: String(newOrEligible.length), tone: newOrEligible.length ? 'warn' : 'muted' })),
      !newOrEligible.length ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { overflowX: 'auto', overflowY: 'hidden' } }, _syncTableHeader(), newOrEligible.map((row, idx) => syncRow(row, idx, newOrEligible.length, row => [
            // Task 2 (2026-12-07): most useful on exactly the rows Task 1 couldn't auto-resolve
            // (a name mismatch, e.g. married/maiden name) -- but offered on every row here, since
            // an admin can spot the SAME person under any "possibly eligible" reason, not only a
            // job-code-flagged one.
            btn({ key: 'm', onClick: () => setLinkTarget(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Match to existing user'),
            btn({ key: 'd', onClick: () => dismiss(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Dismiss'),
            btn({ key: 'i', onClick: () => invite(row), disabled: inviteBusyKey === row.key,
              style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', cursor: 'pointer', opacity: inviteBusyKey === row.key ? .6 : 1 } },
              inviteBusyKey === row.key ? 'Sending…' : 'Invite'),
            inviteMsgByKey[row.key] && span({ key: 'msg', style: { fontSize: 10.5, color: inviteMsgByKey[row.key].startsWith('Could not') || inviteMsgByKey[row.key].startsWith('No email') ? 'var(--crit)' : 'var(--text3)', maxWidth: 220 } }, inviteMsgByKey[row.key]),
          ]))),
    )),
    card(div(null,
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px' } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Flagged inactive'),
        h(StatusPill, { label: String(flaggedInactive.length), tone: flaggedInactive.length ? 'crit' : 'muted' })),
      !flaggedInactive.length ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'Nothing to review.')
        : div({ style: { overflowX: 'auto', overflowY: 'hidden' } }, _syncTableHeader(), flaggedInactive.map((row, idx) => syncRow(row, idx, flaggedInactive.length, row => [
            btn({ key: 't', onClick: () => markTransfer(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Mark as transfer'),
            btn({ key: 'x', onClick: () => deactivate(row), style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: 'none', background: 'var(--crit)', color: '#fff', cursor: 'pointer' } }, 'Deactivate'),
          ]))),
    )),
    card(div({ 'data-elig-changes': '1' },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px' } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Moved into or between benefit-eligible roles'),
        h(StatusPill, { label: String(eligChangeRows.length), tone: eligChangeRows.length ? 'good' : 'muted' })),
      div({ style: { padding: '0 14px 10px', fontSize: 11.5, color: 'var(--text3)' } },
        `From the LifeLenz change history, newest first, one row per person. Includes people who already have a login. Dates are the day the daily LifeLenz pull first saw the change; job-title tracking began Dec 7, 2026. ${ELIG_CATCH_UP_NOTE} Eligible means the job title is in the benefit guide, the same list the Eligibility worksheet uses. Nothing here grants time off.`),
      mode === 'snapshot'
        ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'LifeLenz change history isn’t available, so role changes can’t be dated.')
        : !eligChangeRows.length ? div({ style: { padding: '0 14px 14px', fontSize: 12, color: 'var(--text3)' } }, 'Nobody has moved into or between benefit-eligible roles since tracking began.')
        : div(null,
          div({ style: { padding: '0 14px 10px' } },
            h(SegmentedPills, { value: eligFilter, onChange: setEligFilter, options: [
              { id: 'all', label: `All (${eligChangeRows.length})` },
              { id: 'became', label: `Became eligible (${eligCounts.became})` },
              { id: 'moved', label: `Eligible to eligible (${eligCounts.moved})` },
            ] })),
          div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            div({ style: { display: 'grid', gridTemplateColumns: ELIG_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
              fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', minWidth: ELIG_MIN_W } },
              span(null, 'Name'), span(null, 'Store'), span(null, 'Change: old title, new title'), span(null, 'Login')),
            eligVisible.map(({ row, events }, idx) => div({ key: row.key || idx, 'data-elig-row': row.key, style: {
              display: 'grid', gridTemplateColumns: ELIG_COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: ELIG_MIN_W,
              borderBottom: idx < eligVisible.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
            } },
              btn({ onClick: () => onOpenPerson && onOpenPerson(row),
                style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' } },
                h(Avatar, { name: row.name, color: roleColor(row.role), size: 28 }),
                span({ style: { fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name)),
              span({ style: { fontSize: 12, color: 'var(--text2)' } }, row.loc ? sName(row.loc) : 'District/patch'),
              eligPills(eligFilter === 'became' ? events.filter(e => e.kind === 'became_eligible') : eligFilter === 'moved' ? events.filter(e => e.kind === 'eligible_to_eligible') : events),
              span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, row.personId ? 'Has a login' : 'No login yet'))))),
    )),
    card(div({ style: { padding: 14 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Recently actioned'),
        div({ style: { display: 'flex', gap: 6 } },
          clearedCount > 0 && btn({ 'data-show-cleared': '1', onClick: () => setShowCleared(v => !v),
            style: { fontSize: 11, padding: '5px 9px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } },
            showCleared ? 'Hide cleared' : `Show cleared (${clearedCount})`),
          visibleDismissalIds.length > 0 && btn({ 'data-clear-recent': '1', disabled: clearBusy, onClick: clearRecent,
            title: 'Hides these dismissals from this list. They stay dismissed, and Show cleared brings them back.',
            style: { fontSize: 11, padding: '5px 9px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: clearBusy ? 'wait' : 'pointer' } },
            clearBusy ? 'Clearing…' : 'Clear list'))),
      div({ style: { fontSize: 11.5, color: 'var(--text3)', marginBottom: 8 } }, 'Everything here can be reversed -- mistakes aren’t permanent. Clear list hides dismissals from here; they stay dismissed.'),
      clearErr && div({ 'data-clear-error': '1', role: 'alert', style: { fontSize: 12, color: 'var(--crit)', marginBottom: 8 } }, clearErr),
      !recentlyActioned.length ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'Nothing actioned yet.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } }, recentlyActioned.map((a, i) =>
          div({ key: i, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
            div(null,
              h(StatusPill, {
                label: a.kind === 'deactivated' ? 'Deactivated' : a.kind === 'linked' ? 'Matched' : 'Dismissed',
                tone: a.kind === 'deactivated' ? 'crit' : a.kind === 'linked' ? 'good' : 'muted',
              }),
              span({ style: { marginLeft: 8, fontSize: 11, color: 'var(--text3)' } },
                a.kind === 'linked' ? `${sNameC(a.loc)} → ${nameOfPerson(a.linkedPersonId)}`
                  : a.kind === 'dismissed' ? [dismissedNameOf(a), a.reason].filter(Boolean).join(' · ') : (a.reason || ''))),
            btn({ onClick: () => a.kind === 'deactivated' ? reactivate(a.personId) : a.kind === 'linked' ? undoLink(a.id) : undoDismiss(a.id),
              style: { fontSize: 11, padding: '6px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } },
              phLabel('arrow-counter-clockwise', a.kind === 'deactivated' ? 'Reactivate' : 'Undo')),
          ))),
    )),
    linkTarget && h(LinkIdentityModal, { roster, fixedSide: { kind: 'candidate', row: linkTarget }, onChanged, onClose: () => setLinkTarget(null) }),
  );
}

// ============================================================================
// Admin > Routing -- who approves what. Resolution order (engine/time-off.js's
// resolveApprovalChain, unchanged by this UI): an individual override > a store override >
// the org-wide default. Without at least an org-wide default row, a submitted request's
// approval chain snapshots to [] -- not a crash, just no formally resolvable approver, so the
// banner below says that plainly rather than letting an admin discover it by submitting a test
// request.
// ============================================================================
const STORE_OPTIONS = lazyRoster(() => activeStoreLocs().sort((a, b) => sNameC(a).localeCompare(sNameC(b))));
const storeOptions = () => { const on = new Set(timeOffLocs()); return STORE_OPTIONS.filter(l => on.has(l)); };

// ── Teams (2026-12-07 build, extends the original Routing tab) ───────────────────────────────
// `prefill` / the "Suggested from org structure" card (2026-12-06): suggestApprovalRouting()
// (engine/time-off.js) proposes an individual override for people with NO person-level routing
// row yet. Choosing one only FILLS this tab's own add-step form -- nothing is written until the
// admin clicks the same "Add step" button as always (applyPreset's propose-then-confirm pattern).
// People who already have an explicit override never get a suggestion, and the manual editor is
// otherwise unchanged.
//
// Scope now has THREE tiers (org/store/person, as before, plus `patch` -- a named group of
// stores, resolved through the SAME buildLocationHierarchy() tree/_patchByLoc every other
// LocationSelector consumer reads, never a second patch definition). `rank` (Primary/Secondary)
// is a LABEL over the pre-existing step_order, via rankLabelForStep() -- step 1 is Primary, step
// 2 Secondary, 3+ keeps reading as an escalation step, exactly as it always did.
//
// `profiles` (raw rows, snake_case accessible_locs) feeds the non-blocking "may not have access
// yet" badge -- approverAccessGap() (engine/time-off.js) compares an approver's
// profiles.accessible_locs against the stores a scope actually covers. Purely informational, per
// the owner's own explicit sign-off (also restated in this dispatch's prompt): it never blocks a
// save, and it does NOT gate who can actually decide a request -- that stays `canDecide` (below)
// and the RLS policies on time_off_requests/time_off_approval_steps, untouched by this feature.
export function AdminRoutingTab({ routing, tempCoverage = [], roster, profiles = [], onChanged, staffAssignments = [], prefill = null, pendingInvites = [], policies = null }) {
  // `routing` here includes prewired rules still waiting for a first sign-in (shown in the lists);
  // suggestions and coverage gaps read only the live ones, the same rows requests resolve against.
  const liveRouting = useMemo(() => activeRoutingRows(routing, profiles), [routing, profiles]);
  const [scope, setScope] = useState('org');
  const [loc, setLoc] = useState(storeOptions()[0] || '');
  const [patch, setPatch] = useState(locTree().patches[0]?.id || '');
  const [personId, setPersonId] = useState('');
  const [stepOrder, setStepOrder] = useState('1');
  const [approverPersonId, setApproverPersonId] = useState('');
  const [escalateAfterHours, setEscalateAfterHours] = useState(String(DEFAULT_ESCALATE_HOURS));
  const [editing, setEditing] = useState(null); // the step open for Change: { id, approver, hours, saving, error }
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  // Saves as soon as it is flipped. Shows the new state right away and goes back if the save is refused.
  const [leadersOn, setLeadersOn] = useState(!!policies?.leadersCanDecide);
  const [leadersSaving, setLeadersSaving] = useState(false);
  const [leadersError, setLeadersError] = useState(null);
  useEffect(() => { setLeadersOn(!!policies?.leadersCanDecide); }, [policies?.leadersCanDecide]);
  async function saveLeaders(on) {
    setLeadersOn(on); setLeadersSaving(true); setLeadersError(null);
    const { error } = await setTimeOffLeadersCanDecide(on);
    setLeadersSaving(false);
    if (error) { setLeadersOn(!on); setLeadersError(error); return; }
    onChanged();
  }

  const suggestions = useMemo(() => roster
    .filter(r => r.personId)
    .map(r => ({ row: r, s: suggestApprovalRouting(r, { roster, routingRows: liveRouting, staffAssignments }) }))
    .filter(x => x.s)
    .sort((a, b) => (a.row.name || '').localeCompare(b.row.name || '')), [roster, liveRouting, staffAssignments]);

  function applySuggestion(s) {
    setScope('person'); setPersonId(s.personId); setApproverPersonId(s.approverPersonId);
    setStepOrder('1'); setEscalateAfterHours(String(DEFAULT_ESCALATE_HOURS));
    setMsg('Pre-filled from org structure -- nothing is saved until you click "Add step".');
  }
  useEffect(() => { if (prefill) applySuggestion(prefill); }, [prefill]);

  const approverOptions = roster.filter(r => r.personId); // only a real login can be an approver
  const requesterOptions = roster.filter(r => r.personId);
  const profileOf = pid => (profiles || []).find(p => p.id === pid) || null;
  const nameOf = pid => roster.find(r => r.personId === pid)?.name || profileOf(pid)?.name || profileOf(pid)?.email || 'Unknown account';
  const roleOf = pid => roster.find(r => r.personId === pid)?.role || profileOf(pid)?.role || null;
  // A prewired rule names someone by email until their first sign-in; show their staged name.
  const inviteOf = email => (pendingInvites || []).find(i => String(i.email || '').toLowerCase() === String(email || '').toLowerCase()) || null;
  const stepName = r => r.approverPersonId ? nameOf(r.approverPersonId) : (inviteOf(r.approverEmail)?.stagedName || r.approverEmail || 'Unknown');
  const stepRole = r => r.approverPersonId ? roleOf(r.approverPersonId) : (inviteOf(r.approverEmail)?.role || null);
  const personKeyOf = r => r.personId || (r.personEmail ? 'email:' + String(r.personEmail).toLowerCase() : null);
  const personLabel = key => String(key).startsWith('email:')
    ? (inviteOf(key.slice(6))?.stagedName || key.slice(6))
    : nameOf(key);
  const accessibleLocsById = useMemo(() => {
    const m = {};
    for (const p of profiles) m[p.id] = p.accessible_locs ?? null;
    return m;
  }, [profiles]);

  // ── Coverage Gaps (owner ask, 2026-12-07 -- both tables are essentially empty right now, and
  // he wants a quick way to see which stores/patches still have no active Primary approver so he
  // can fill them in systematically rather than guessing which ones he's already covered). Pure
  // derivation over the SAME `routing`/`tempCoverage` props this tab already renders -- recomputes
  // on every change, no separate fetch. `computeCoverageGaps` (engine/time-off.js) is the one
  // place "does this store resolve to an active Primary" is defined; this component only decides
  // how to group/display it and how the "Add assignment" affordance maps onto the add-step form.
  //
  // "Covered" has two tiers, shown as a named, visible toggle rather than one silently-picked
  // definition (the dispatch's own instruction): a store/patch-specific row ("specific"), or
  // nothing specific but the org-wide default still resolves ("default-only", `gaps.defaultOnly`)
  // -- real coverage, so NOT in the primary "no coverage at all" gap list (`gaps.noCoverage`), but
  // worth its own visible bucket since a brand-new system with zero specific assignments would
  // otherwise read as either "100% gapped" or "100% fine" depending on which the UI silently chose.
  const gaps = useMemo(() => computeCoverageGaps(timeOffLocs(), { routingRows: liveRouting, tempCoverageRows: tempCoverage, patchByLoc: _patchByLoc }),
    [liveRouting, tempCoverage]);
  const [gapView, setGapView] = useState('none'); // 'none' | 'default'
  const gapLocs = gapView === 'default' ? gaps.defaultOnly : gaps.noCoverage;
  const groupedGaps = useMemo(() => {
    const m = new Map();
    for (const loc of gapLocs) {
      const patchId = _patchByLoc[unpadLoc(loc)] || null;
      const key = patchId || '__none__';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(loc);
    }
    return [...m.entries()]
      .map(([key, locs]) => ({
        patchId: key === '__none__' ? null : key,
        label: key === '__none__' ? 'No patch assigned' : ((locTree().patches.find(p => p.id === key) || {}).label || key),
        locs: locs.slice().sort((a, b) => sName(unpadLoc(a)).localeCompare(sName(unpadLoc(b)))),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [gapLocs]);

  // Pre-fills the "Add a team assignment" form above with a store or patch already selected --
  // reuses the exact same state setters `addRow`'s own form already has, so clicking "Add
  // assignment →" is indistinguishable from an admin manually picking that scope themselves.
  // Deliberately leaves the approver blank (there's no suggested approver for a pure gap, unlike
  // the "Suggested from org structure" card above, which has a reports-to-graph candidate).
  function prefillStoreGap(loc) {
    setScope('store'); setLoc(loc); setPersonId(''); setApproverPersonId('');
    setStepOrder('1'); setEscalateAfterHours(String(DEFAULT_ESCALATE_HOURS));
    setMsg(`Pre-filled for ${sName(unpadLoc(loc))} -- pick an approver below, then click "Add step".`);
  }
  function prefillPatchGap(patchId) {
    setScope('patch'); setPatch(patchId); setPersonId(''); setApproverPersonId('');
    setStepOrder('1'); setEscalateAfterHours(String(DEFAULT_ESCALATE_HOURS));
    const label = (locTree().patches.find(p => p.id === patchId) || {}).label || patchId;
    setMsg(`Pre-filled for the ${label} patch -- pick an approver below, then click "Add step".`);
  }

  async function addRow() {
    if (!approverPersonId) { setMsg('Pick an approver first.'); return; }
    if (scope === 'store' && !loc) { setMsg('Pick a store first.'); return; }
    if (scope === 'patch' && !patch) { setMsg('Pick a patch first.'); return; }
    if (scope === 'person' && !personId) { setMsg('Pick a person first.'); return; }
    setSaving(true); setMsg('');
    const { error } = await saveTimeOffApprovalRoutingRow({
      loc: scope === 'store' ? loc : null,
      patch: scope === 'patch' ? patch : null,
      // Resolved store list for a patch-scoped row, same locTree() every patch picker in this
      // panel already reads -- public.is_active_time_off_approver() has no server-side copy of
      // patch membership to resolve this on its own (schema-time-off-teams-enforcement-
      // 2026-12-07.sql's own header explains why), so it travels with the row.
      patchLocs: scope === 'patch' ? (locTree().patches.find(p => p.id === patch)?.locs || null) : null,
      personId: scope === 'person' ? personId : null,
      stepOrder: Number(stepOrder) || 1,
      approverPersonId,
      escalateAfterHours: escalateAfterHours ? Number(escalateAfterHours) : null,
    });
    setSaving(false);
    if (error) { setMsg('Could not save: ' + error); return; }
    setApproverPersonId(''); setEscalateAfterHours(String(DEFAULT_ESCALATE_HOURS)); setStepOrder('1'); setMsg('Added.');
    onChanged();
  }

  async function removeRow(r) {
    if (!(await confirmAction({ timeOff: true, title: `Remove ${stepName(r)} from this approval chain?`, confirmLabel: 'Remove approver',
      body: 'Requests from the people this chain covers stop going to them. If they are the only step, those requests fall back to the next rule that applies.' }))) return;
    const id = r.id;
    await deleteTimeOffApprovalRoutingRow(id);
    onChanged();
  }

  // Change a step in place. Choices: anyone with an account, plus invited people who have not signed in yet (most
  // approvers before go-live), minus whoever is already on this chain.
  const approverKey = r => r.approverPersonId ? 'p:' + r.approverPersonId : r.approverEmail ? 'e:' + String(r.approverEmail).toLowerCase() : '';
  function changeOptions(chain, step) {
    const taken = new Set(chain.steps.filter(s => s.id !== step.id).map(approverKey));
    const accountEmails = new Set((profiles || []).map(p => String(p.email || '').toLowerCase()).filter(Boolean));
    const opts = [
      ...approverOptions.map(r => ({ key: 'p:' + r.personId, label: r.name })),
      ...(pendingInvites || []).filter(i => i.email && !i.consumedAt && !accountEmails.has(String(i.email).toLowerCase()))
        .map(i => ({ key: 'e:' + String(i.email).toLowerCase(), label: `${i.stagedName || i.email} (starts at first sign-in)` })),
    ].filter(o => !taken.has(o.key)).sort((a, b) => String(a.label).localeCompare(String(b.label)));
    const cur = approverKey(step);
    if (cur && !opts.some(o => o.key === cur)) opts.unshift({ key: cur, label: stepName(step) });
    return opts;
  }
  async function saveChange(step) {
    const hours = String(editing.hours).trim() === '' ? null : Number(editing.hours);
    if (hours != null && !(hours > 0)) { setEditing(e => ({ ...e, error: 'Enter the hours to wait, or leave it blank for never.' })); return; }
    const changed = editing.approver !== approverKey(step), [kind, val] = [editing.approver.slice(0, 1), editing.approver.slice(2)];
    setEditing(e => ({ ...e, saving: true, error: null }));
    const { error } = await updateTimeOffApprovalRoutingStep({
      id: step.id, escalateAfterHours: hours,
      ...(changed ? (kind === 'p' ? { approverPersonId: val } : { approverEmail: val }) : {}),
      before: { approver_person_id: step.approverPersonId || null, approver_email: step.approverEmail || null, escalate_after_hours: step.escalateAfterHours ?? null },
    });
    if (error) { setEditing(e => e && ({ ...e, saving: false, error })); return; }
    setEditing(null);
    onChanged();
  }

  const orgRows = routing.filter(r => !r.loc && !personKeyOf(r) && !r.patch);
  const storeRows = routing.filter(r => r.loc);
  const patchRows = routing.filter(r => r.patch);
  const personRows = routing.filter(r => personKeyOf(r));
  const waitingCount = routing.filter(r => isWaitingRoutingRow(r)).length;

  // Group each scope's rows into its own ordered chain -- a store/patch/person override can
  // itself be multiple steps (step 1 approves first, step 2 escalates to, etc.), and each
  // distinct store/patch/person is its OWN chain, not one flat list. Purely a grouping of the
  // same rows the list already read; resolveApprovalChain's own resolution order is untouched.
  function groupChains(rows, keyFn) {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return [...m.entries()].map(([key, rs]) => ({ key, steps: rs.slice().sort((a, b) => a.stepOrder - b.stepOrder) }));
  }
  const orgChains = groupChains(orgRows, () => 'org');
  const storeChains = groupChains(storeRows, r => r.loc);
  const patchChains = groupChains(patchRows, r => r.patch);
  const personChains = groupChains(personRows, personKeyOf);

  // The stores a chain's own scope actually covers, for the accessible_locs consistency check
  // below -- org = every store the app knows about, store = itself, patch = that patch's real
  // store list (same locTree() every LocationSelector reads), person = that person's own loc, if
  // they have a single one (a district/patch-tier person has no single store to check against,
  // so the warning simply doesn't fire for them -- nothing wrong to flag).
  function storesInScopeFor(chainType, key) {
    if (chainType === 'org') return timeOffLocs();
    if (chainType === 'store') return [key];
    if (chainType === 'patch') return (locTree().patches.find(p => p.id === key)?.locs) || [];
    const row = roster.find(r => r.personId === key);
    return row?.loc ? [row.loc] : [];
  }

  function renderChain(chain, heading, chainType) {
    const storesInScope = storesInScopeFor(chainType, chain.key);
    return card(div({ style: { padding: 16 }, key: heading + ':' + chain.key },
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 10 } }, heading),
      div({ style: { display: 'flex', alignItems: 'flex-start', overflowX: 'auto', overflowY: 'hidden', paddingBottom: 4 } },
        chain.steps.map((r, i) => {
          const gap = r.approverPersonId ? approverAccessGap({ approverPersonId: r.approverPersonId, storesInScope, accessibleLocsById }) : null;
          return ([
            i > 0 && div({ key: 'line' + r.id, style: { height: 2, background: 'var(--bdr2)', flex: '1 0 20px', marginTop: 14, minWidth: 20 } }),
            div({ key: 'step' + r.id, style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, width: 120, flexShrink: 0 } },
              h(StepCircle, { n: i + 1, state: i === 0 ? 'active' : 'pending' }),
              h(StatusPill, { label: rankLabelForStep(r.stepOrder), tone: r.stepOrder === 1 ? 'good' : r.stepOrder === 2 ? 'muted' : 'warn' }),
              h(Avatar, { name: stepName(r), color: roleColor(stepRole(r)), size: 26 }),
              div({ style: { fontSize: 11, fontWeight: 700, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 } }, stepName(r)),
              div({ style: { fontSize: 9.5, color: 'var(--text3)', textAlign: 'center' } }, roleLabelOf(stepRole(r))),
              isWaitingRoutingRow(r) && div({ 'data-routing-waiting': '', style: { fontSize: 9.5, fontWeight: 700, color: 'var(--warn)', textAlign: 'center', lineHeight: 1.3 } },
                'Starts at first sign-in'),
              div({ style: { fontSize: 9.5, color: i < chain.steps.length - 1 && !r.escalateAfterHours ? 'var(--warn)' : 'var(--text3)', textAlign: 'center' } },
                i === chain.steps.length - 1 ? 'last step' : r.escalateAfterHours ? `escalates after ${r.escalateAfterHours}h` : 'never escalates'),
              gap && div({ title: `Accessible Stores doesn't cover: ${gap.missing.map(l => sName(l)).join(', ')}`,
                style: { fontSize: 9, fontWeight: 700, color: 'var(--warn)', textAlign: 'center', lineHeight: 1.3 } },
                phLabel('warning', 'may not have access yet -- check Accessible Stores in Admin > Users', { top: true })),
              div({ style: { display: 'flex', gap: 4 } },
                btn({ onClick: () => setEditing({ id: r.id, approver: approverKey(r), hours: r.escalateAfterHours ?? '', saving: false, error: null }), 'data-routing-change': r.id, 'aria-label': `Change ${stepName(r)}`,
                  style: { fontSize: 10.5, padding: '3px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } }, 'Change'),
                btn({ onClick: () => removeRow(r), style: { fontSize: 10.5, padding: '3px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove')),
            ),
          ]);
        }),
      ),
      editing && chain.steps.filter(s => s.id === editing.id).map(s => div({ key: 'edit' + s.id, 'data-routing-edit': s.id,
        style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--surf2)', display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { fontSize: 12, fontWeight: 700 } }, `Change ${rankLabelForStep(s.stepOrder)}: ${stepName(s)}`),
        div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
          div({ style: { flex: '2 1 200px', minWidth: 0 } }, lbl({ htmlFor: 'routing-edit-approver', style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Approver'),
            h('select', { id: 'routing-edit-approver', value: editing.approver, disabled: editing.saving, onChange: e => { const v = e.target.value; setEditing(x => ({ ...x, approver: v })); },
              style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
              changeOptions(chain, s).map(o => h('option', { key: o.key, value: o.key }, o.label)))),
          div({ style: { flex: '1 1 120px', minWidth: 0 } }, lbl({ htmlFor: 'routing-edit-hours', style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Escalate after (hrs)'),
            h('input', { id: 'routing-edit-hours', type: 'number', min: 1, value: editing.hours, placeholder: 'never', disabled: editing.saving, onChange: e => { const v = e.target.value; setEditing(x => ({ ...x, hours: v })); },
              style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }))),
        div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'The new approver can act right away, including on requests already waiting. The new wait time applies to requests sent from now on.'),
        editing.error && div({ style: { fontSize: 12, color: 'var(--crit)' } }, `Could not save: ${editing.error}`),
        div({ style: { display: 'flex', gap: 8 } },
          btn({ onClick: () => saveChange(s), disabled: editing.saving, style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: editing.saving ? .6 : 1 } }, editing.saving ? 'Saving…' : 'Save change'),
          btn({ onClick: () => setEditing(null), disabled: editing.saving, style: { padding: '7px 14px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontSize: 12, cursor: 'pointer' } }, 'Cancel')))),
    ));
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Who approves what'), h(PageTitle, null, 'Teams')),
    card(div({ 'data-leaders-switch': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
        div({ style: { minWidth: 0 } },
          div({ style: { fontWeight: 700, fontSize: 13 } }, 'Leaders outside the chain can approve'),
          div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2, maxWidth: 520 } },
            leadersOn
              ? 'On: a GM, supervisor, OM, DO or VP can approve or deny for anyone below them at their own stores, even when they are not on that person\'s approval chain.'
              : 'Off: only Time Off admins and the people on the approval chain can approve or deny. Turn on to let a GM, supervisor, OM, DO or VP do it for anyone below them at their own stores.')),
        h(ToggleSwitch, { on: leadersOn, disabled: leadersSaving, label: 'Leaders outside the chain can approve', onChange: saveLeaders })),
      leadersError && div({ role: 'alert', style: { fontSize: 12, color: 'var(--crit)' } }, `Could not save: ${leadersError}`))),
    card(h(React.Suspense, { fallback: null }, h(LazyGmMessagesSwitch, { on: !!policies?.gmMessages, onChanged, Toggle: ToggleSwitch }))),
    waitingCount > 0 && Banner({ tone: 'info' },
      `${waitingCount} approval step${waitingCount === 1 ? ' is' : 's are'} set up for people who haven't signed in yet. Each one starts working the moment that person first signs in; until then the next live rule, or the org-wide default, covers the request.`),
    Banner({ tone: orgRows.length ? 'info' : 'warn' },
      orgRows.length
        ? 'Resolution order for a new request: active temporary coverage, then an individual override, then a store override, then a patch override, then this org-wide default.'
        : 'No org-wide default is configured yet -- any store, patch, or person without their own override will submit with no resolvable approver. Add at least one org-wide row below.'),
    card(div({ 'data-coverage-gaps': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Coverage Gaps'),
        h(StatusPill, { label: `${gaps.noCoverage.length} with no coverage`, tone: gaps.noCoverage.length ? 'crit' : 'good' })),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        `${gaps.noCoverage.length} store${gaps.noCoverage.length === 1 ? '' : 's'} have no active Primary approver at all -- no store, patch, or org-wide default resolves. ` +
        `${gaps.defaultOnly.length} store${gaps.defaultOnly.length === 1 ? '' : 's'} have only the org-wide default -- real coverage, but not a store- or patch-specific assignment yet.`),
      h(SegmentedPills, {
        value: gapView, onChange: setGapView,
        options: [
          { id: 'none', label: `No coverage at all (${gaps.noCoverage.length})` },
          { id: 'default', label: `Org-wide default only (${gaps.defaultOnly.length})` },
        ],
      }),
      !gapLocs.length
        ? div({ style: { fontSize: 12, color: 'var(--good)', padding: '4px 2px' } },
            gapView === 'default' ? 'No stores are relying solely on the org-wide default.' : 'Every store has a store, patch, or org-wide default approver.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
            groupedGaps.map(g => div({ key: 'gapgroup:' + (g.patchId || 'none') },
              div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 } },
                div({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text2)' } }, `${g.label} · ${g.locs.length}`),
                g.patchId && btn({ onClick: () => prefillPatchGap(g.patchId), 'data-gap-add-patch': g.patchId,
                  style: { fontSize: 10.5, fontWeight: 700, padding: '4px 9px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } },
                  phLabel('arrow-right', 'Add assignment for patch', { trailing: true }))),
              div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                g.locs.map(loc => div({ key: 'gaprow:' + loc, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 6, background: 'var(--surf2)' } },
                  span({ style: { fontSize: 12, color: 'var(--text)' } }, sName(unpadLoc(loc))),
                  btn({ onClick: () => prefillStoreGap(loc), 'data-gap-add-store': loc,
                    style: { fontSize: 10.5, fontWeight: 700, padding: '4px 9px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } },
                    phLabel('arrow-right', 'Add assignment', { trailing: true })),
                )),
              ),
            )),
          ),
    )),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Add a team assignment'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        'Step 1 is Primary, step 2 Secondary, step 3 and up are further backups. Everyone on the chain can approve or deny at any time; the wait time only decides when the next person is notified.'),
      h(SegmentedPills, {
        value: scope, onChange: setScope,
        options: [
          { id: 'org', label: 'Org-wide default' },
          { id: 'store', label: 'Store' },
          { id: 'patch', label: 'Patch' },
          { id: 'person', label: 'Individual' },
        ],
      }),
      scope === 'store' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store'),
        h('select', { value: loc, onChange: e => setLoc(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          storeOptions().map(l => h('option', { key: l, value: l }, sName(l))))),
      scope === 'patch' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Patch'),
        h('select', { value: patch, onChange: e => setPatch(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          locTree().patches.length
            ? locTree().patches.map(p => h('option', { key: p.id, value: p.id }, `${p.label} (${p.locs.length} stores)`))
            : h('option', { value: '' }, 'No patches defined yet'))),
      scope === 'person' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'For this specific person'),
        h('select', { value: personId, onChange: e => setPersonId(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: '' }, '— choose —'),
          requesterOptions.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
      div({ style: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Approver'),
          h('select', { value: approverPersonId, onChange: e => setApproverPersonId(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            h('option', { value: '' }, '— choose —'),
            approverOptions.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Step (1=Primary, 2=Secondary)'),
          h('input', { type: 'number', min: 1, value: stepOrder, onChange: e => setStepOrder(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Escalate after (hrs)'),
          h('input', { type: 'number', min: 1, value: escalateAfterHours, placeholder: 'never', onChange: e => setEscalateAfterHours(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      btn({ onClick: addRow, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Saving…' : 'Add step'),
    )),
    suggestions.length > 0 && card(div({ 'data-routing-suggestions': '', style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Suggested from org structure'),
        h(StatusPill, { label: String(suggestions.length), tone: 'muted' })),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        'People with no individual override whose store GM or reports-to manager differs from who they route to today. "Pre-fill" only fills the form above -- review it, then click Add step.'),
      suggestions.map(({ row, s }) => div({ key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 8, background: 'var(--surf2)' } },
        span({ style: { fontSize: 12, color: 'var(--text)' } },
          span({ style: { fontWeight: 700 } }, row.name), ' → ', s.approverName,
          span({ style: { color: 'var(--text3)' } }, ` · today: ${s.currentApproverPersonId ? nameOf(s.currentApproverPersonId) + ' (' + _CURRENT_SOURCE[s.currentSource] + ')' : _CURRENT_SOURCE[s.currentSource]}`)),
        btn({ onClick: () => applySuggestion(s), style: { fontSize: 11, fontWeight: 700, padding: '5px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' } }, 'Pre-fill'),
      )),
    )),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Org-wide default · ${orgChains.length}`),
      !orgChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, orgChains.map(c => renderChain(c, 'Org-wide default', 'org')))),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Store teams · ${storeChains.length}`),
      !storeChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, storeChains.map(c => renderChain(c, sName(unpadLoc(c.key)), 'store')))),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Patch teams · ${patchChains.length}`),
      !patchChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, patchChains.map(c => renderChain(c, (locTree().patches.find(p => p.id === c.key)?.label) || c.key, 'patch')))),
    div(null,
      div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, `Individual teams · ${personChains.length}`),
      !personChains.length ? div({ style: { fontSize: 12, color: 'var(--text3)', padding: '0 2px' } }, 'None configured.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } }, personChains.map(c => renderChain(c, personLabel(c.key), 'person')))),
    h(AdminTempCoverageSection, { tempCoverage, roster, onChanged, accessibleLocsById }),
  );
}

// ── Temporary coverage (2026-12-07) -- a time-boxed override, independent of the permanent
// chains above (e.g. covering someone's vacation). Assignable to ANY roster person, scoped the
// same way (person/store/patch), always with a start/end date. See engine/time-off.js's
// isTempCoverageActive/activeTempCoverage for the window + precedence logic this feeds.
function AdminTempCoverageSection({ tempCoverage, roster, onChanged, accessibleLocsById }) {
  const [scopeType, setScopeType] = useState('store');
  const [loc, setLoc] = useState(storeOptions()[0] || '');
  const [patch, setPatch] = useState(locTree().patches[0]?.id || '');
  const [personId, setPersonId] = useState('');
  const [coveringPersonId, setCoveringPersonId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [editingId, setEditingId] = useState(null);

  const people = roster.filter(r => r.personId);
  const nameOf = pid => roster.find(r => r.personId === pid)?.name || pid;
  const roleOf = pid => roster.find(r => r.personId === pid)?.role || null;
  const today = dKey(new Date());

  function resetForm() {
    setEditingId(null); setScopeType('store'); setLoc(storeOptions()[0] || ''); setPatch(locTree().patches[0]?.id || '');
    setPersonId(''); setCoveringPersonId(''); setStartDate(''); setEndDate(''); setReason(''); setMsg('');
  }

  function startEdit(row) {
    setEditingId(row.id); setScopeType(row.scopeType);
    setLoc(row.loc ? unpadLoc(row.loc) : (storeOptions()[0] || ''));
    setPatch(row.patch || locTree().patches[0]?.id || '');
    setPersonId(row.personId || ''); setCoveringPersonId(row.coveringPersonId || '');
    setStartDate(row.startDate || ''); setEndDate(row.endDate || ''); setReason(row.reason || ''); setMsg('');
  }

  async function save() {
    if (!coveringPersonId) { setMsg('Pick who is covering first.'); return; }
    if (scopeType === 'store' && !loc) { setMsg('Pick a store first.'); return; }
    if (scopeType === 'patch' && !patch) { setMsg('Pick a patch first.'); return; }
    if (scopeType === 'person' && !personId) { setMsg('Pick whose requests are being covered first.'); return; }
    if (!startDate || !endDate) { setMsg('Pick a start and end date first.'); return; }
    if (endDate < startDate) { setMsg('End date must be on or after the start date.'); return; }
    setSaving(true); setMsg('');
    const { error } = await saveTimeOffTempCoverageRow({
      id: editingId || undefined, scopeType, loc, patch,
      patchLocs: scopeType === 'patch' ? (locTree().patches.find(p => p.id === patch)?.locs || null) : null,
      personId, coveringPersonId, startDate, endDate, reason,
    });
    setSaving(false);
    if (error) { setMsg('Could not save: ' + error); return; }
    const wasEditing = !!editingId;
    resetForm();
    setMsg(wasEditing ? 'Changes saved.' : 'Added.');
    onChanged();
  }

  async function removeRow(row) {
    const id = row.id;
    if (!(await confirmAction({ timeOff: true, title: `Remove ${nameOf(row.coveringPersonId)}'s temporary coverage?`, confirmLabel: 'Remove coverage',
      body: `${scopeLabel(row)}, ${fmtDate(row.startDate)} to ${fmtDate(row.endDate)}. Requests go back to the regular approvers.` }))) return;
    if (editingId === id) resetForm();
    await deleteTimeOffTempCoverageRow(id);
    onChanged();
  }

  function scopeLabel(row) {
    if (row.scopeType === 'store') return row.loc ? sName(unpadLoc(row.loc)) : '—';
    if (row.scopeType === 'patch') return (locTree().patches.find(p => p.id === row.patch)?.label) || row.patch || '—';
    return nameOf(row.personId);
  }

  function windowStatus(row) {
    if (row.startDate > today) return { label: 'Upcoming', tone: 'muted' };
    if (row.endDate < today) return { label: 'Ended', tone: 'muted' };
    return { label: 'Active now', tone: 'good' };
  }

  const sorted = tempCoverage.slice().sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  const COLS = '1.3fr 1.6fr 1.3fr 1fr auto';

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14, borderTop: '.5px solid var(--bdr)', paddingTop: 16, marginTop: 4 } },
    div(null, h(Eyebrow, null, 'Time-boxed'), h(PageTitle, null, 'Temporary Coverage')),
    Banner({ tone: 'info' }, 'A temp-coverage assignment wins over every permanent team above, for its own scope, only while today falls inside its date window.'),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, editingId ? 'Edit temporary coverage' : '+ Add temporary coverage'),
        editingId && btn({ onClick: resetForm, style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer' } }, 'Cancel edit')),
      h(SegmentedPills, {
        value: scopeType, onChange: setScopeType,
        options: [{ id: 'store', label: 'Store' }, { id: 'patch', label: 'Patch' }, { id: 'person', label: 'Individual' }],
      }),
      scopeType === 'store' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store'),
        h('select', { value: loc, onChange: e => setLoc(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          storeOptions().map(l => h('option', { key: l, value: l }, sName(l))))),
      scopeType === 'patch' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Patch'),
        h('select', { value: patch, onChange: e => setPatch(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          locTree().patches.length
            ? locTree().patches.map(p => h('option', { key: p.id, value: p.id }, `${p.label} (${p.locs.length} stores)`))
            : h('option', { value: '' }, 'No patches defined yet'))),
      scopeType === 'person' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Whose requests are covered'),
        h('select', { value: personId, onChange: e => setPersonId(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: '' }, '— choose —'),
          people.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Who is covering (any roster person)'),
        h('select', { value: coveringPersonId, onChange: e => setCoveringPersonId(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
          h('option', { value: '' }, '— choose —'),
          people.map(r => h('option', { key: r.personId, value: r.personId }, r.name)))),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
          h('input', { type: 'date', value: startDate, onChange: e => setStartDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
          h('input', { type: 'date', value: endDate, onChange: e => setEndDate(e.target.value),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Reason (optional)'),
        h('input', { type: 'text', value: reason, onChange: e => setReason(e.target.value), placeholder: 'e.g. covering vacation',
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
      div({ style: { display: 'flex', gap: 8 } },
        btn({ onClick: save, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
          saving ? 'Saving…' : editingId ? 'Save Changes' : '+ Add Temporary Coverage'),
        editingId && btn({ onClick: resetForm, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer' } }, 'Cancel')),
    )),
    card(div(null,
      div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, `Temporary coverage · ${sorted.length}`),
      !sorted.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No temporary coverage on file.')
        : div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
          div({ style: { display: 'grid', gridTemplateColumns: COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
            fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: 640 } },
            span(null, 'Scope'), span(null, 'Covering'), span(null, 'Dates'), span(null, 'Status'), span(null, '')),
          sorted.map((row, idx) => {
            const status = windowStatus(row);
            const storesInScope = row.scopeType === 'store' ? [row.loc]
              : row.scopeType === 'patch' ? ((locTree().patches.find(p => p.id === row.patch)?.locs) || [])
              : (roster.find(r => r.personId === row.personId)?.loc ? [roster.find(r => r.personId === row.personId).loc] : []);
            const gap = approverAccessGap({ approverPersonId: row.coveringPersonId, storesInScope, accessibleLocsById });
            return div({ key: row.id, style: {
              display: 'grid', gridTemplateColumns: COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 640,
              borderBottom: idx < sorted.length - 1 ? '.5px solid var(--bdr)' : 'none',
              background: editingId === row.id ? 'rgba(245,188,0,.08)' : idx % 2 ? 'var(--surf2)' : 'transparent',
            } },
              div(null,
                span({ style: { fontSize: 12.5, fontWeight: 700 } }, scopeLabel(row)),
                div({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'capitalize' } }, row.scopeType)),
              div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
                h(Avatar, { name: nameOf(row.coveringPersonId), color: roleColor(roleOf(row.coveringPersonId)), size: 22 }),
                div(null,
                  span({ style: { fontSize: 12.5 } }, nameOf(row.coveringPersonId)),
                  gap && div({ title: `Accessible Stores doesn't cover: ${gap.missing.map(l => sName(l)).join(', ')}`,
                    style: { fontSize: 9, fontWeight: 700, color: 'var(--warn)' } }, phLabel('warning', 'may not have access yet')))),
              span({ style: { fontSize: 12, color: 'var(--text2)' } }, `${fmtDate(row.startDate)} – ${fmtDate(row.endDate)}`),
              h(StatusPill, { label: status.label, tone: status.tone }),
              div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
                btn({ onClick: () => startEdit(row), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Edit'),
                btn({ onClick: () => removeRow(row), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove')),
            );
          }),
        ),
    )),
  );
}

// ============================================================================
// Settings > Blackout Dates: add, edit and remove the dates. Every blackout blocks (see blackoutOverrideInfo).
// ============================================================================
// `readOnly` (added 2026-12-08, approver settings-visibility dispatch -- see
// memory/finding-approver-settings-visibility-2026-12-08.md) -- a non-admin approver
// (iOversee && !isAdmin) needs to SEE blackout windows before deciding a request, but must not
// gain an edit surface they have no authority over. Rather than threading `readOnly` through
// every input/button below (a much larger diff touching code that's exercised today), every hook
// this component owns is still called unconditionally first (rules-of-hooks), then a single early
// return renders a plain list-only view and skips the add/edit form and row actions entirely --
// byte-identical admin behavior when `readOnly` is omitted/false, since nothing below this point
// changes for that path.
// "Allow overrides" (owner, 2026-12-30): off by default. On, it needs the exact people, picked from everyone who can approve
// time off and has an account (one exists as soon as their invite is sent), plus every supervisor still waiting for theirs: those are
// held by `stagedId`, which the database swaps for their real id (schema-timeoff-blackout-staged-overriders-2026-12-30.sql).
const SUPERVISOR_ROLES = ['area_supervisor', 'om', 'do'];
export function AdminBlackoutsTab({ blackouts, onChanged, readOnly = false, profiles = [], admins = [], routing = [], pendingInvites = [] }) {
  const [allowOverride, setAllowOverride] = useState(false);
  const [picked, setPicked] = useState([]);
  const [pickSearch, setPickSearch] = useState('');
  const waiting = useMemo(() => {
    const have = new Set(profiles.map(p => String(p.email || '').toLowerCase()).filter(Boolean));
    return pendingInvites.filter(i => i.stagedId && !i.consumedAt && !have.has(String(i.email || '').toLowerCase()))
      .map(i => ({ id: i.stagedId, name: i.stagedName, email: i.email, role: i.role, waiting: true }));
  }, [pendingInvites, profiles]);
  const canPick = useMemo(() => {
    const extra = new Set([...admins.map(a => a.personId), ...routing.map(x => x.approverPersonId)].filter(Boolean));
    return profiles.filter(p => !p.disabled_at && !p.merged_into && (extra.has(p.id) || picked.includes(p.id) || (roleLevel(p.role) != null && roleLevel(p.role) <= 6 && p.role !== 'manager')))
      .concat(waiting.filter(p => SUPERVISOR_ROLES.includes(p.role) || picked.includes(p.id)))
      .sort((a, b) => (a.name || a.email || '').localeCompare(b.name || b.email || ''));
  }, [profiles, admins, routing, picked, waiting]);
  const nameOfId = id => { const p = profiles.find(x => x.id === id) || waiting.find(x => x.id === id); return p?.name || p?.email || 'Someone outside your stores'; };
  const overrideCell = b => (b.overridePersonIds || []).length
    ? span({ style: { fontSize: 12, color: 'var(--text2)' }, 'data-blackout-overriders': b.id }, readOnly ? `${b.overridePersonIds.length} ${b.overridePersonIds.length === 1 ? 'person' : 'people'}` : b.overridePersonIds.map(nameOfId).join(', '))
    : span({ style: { justifySelf: 'start' } }, h(StatusPill, { label: 'No overrides', tone: 'crit' }));
  const [scope, setScope] = useState('org');
  const [loc, setLoc] = useState(storeOptions()[0] || '');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  // Editing (owner ask, 2026-12-06) -- saveTimeOffBlackoutDate already upserts by `id` (it was
  // always edit-capable at the data layer, src/lib/supabase.js), this form just never offered a
  // way to load an existing row back into it; the only prior path to fix a typo or wrong date was
  // delete-and-re-add, which also throws away the row's `id` and its audit-log history under a
  // fresh one. `editingId` is that existing row's id while editing, null while adding a new one.
  const [editingId, setEditingId] = useState(null);

  if (readOnly) {
    const ROC = '1.8fr 1.1fr 1.6fr 1.6fr';
    return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
      card(div(null,
        div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, `Blackout dates · ${blackouts.length}`),
        !blackouts.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No blackout windows on file.')
          : div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            div({ style: { display: 'grid', gridTemplateColumns: ROC, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
              fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: 520 } },
              span(null, 'Dates'), span(null, 'Scope'), span(null, 'Reason'), span(null, 'Can override')),
            blackouts.map((b, idx) => div({ key: b.id, style: {
              display: 'grid', gridTemplateColumns: ROC, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 520,
              borderBottom: idx < blackouts.length - 1 ? '.5px solid var(--bdr)' : 'none',
              background: idx % 2 ? 'var(--surf2)' : 'transparent',
            } },
              span({ style: { fontSize: 12.5, fontWeight: 700 } }, blackoutRange(b)),
              span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.loc ? sName(unpadLoc(b.loc)) : 'Org-wide'),
              span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.reason || '—'),
              overrideCell(b),
            )),
          ),
      )),
    );
  }

  function resetForm() {
    setEditingId(null); setScope('org'); setLoc(storeOptions()[0] || '');
    setStartDate(''); setEndDate(''); setReason('');
    setAllowOverride(false); setPicked([]); setPickSearch('');
  }

  function startEdit(b) {
    setEditingId(b.id);
    setScope(b.loc ? 'store' : 'org');
    setLoc(b.loc ? unpadLoc(b.loc) : (storeOptions()[0] || ''));
    setStartDate(b.startDate); setEndDate(b.endDate);
    setReason(b.reason || '');
    setPicked(b.overridePersonIds || []); setAllowOverride((b.overridePersonIds || []).length > 0); setPickSearch('');
    setMsg('');
  }

  async function saveRow() {
    if (!startDate || !endDate) { setMsg('Pick a start and end date first.'); return; }
    if (allowOverride && !picked.length) { setMsg('Could not save: pick at least one person who can override, or choose No.'); return; }
    setSaving(true); setMsg('');
    const { error } = await saveTimeOffBlackoutDate({
      id: editingId || undefined,
      loc: scope === 'store' ? loc : null,
      startDate, endDate, reason: reason || null,
      overridePersonIds: allowOverride ? picked : [],
    });
    setSaving(false);
    if (error) { setMsg('Could not save: ' + error); return; }
    const wasEditing = !!editingId;
    resetForm();
    setMsg(wasEditing ? 'Changes saved.' : 'Added.');
    onChanged();
  }

  async function removeRow(b) {
    const id = b.id;
    if (!(await confirmAction({ timeOff: true, title: 'Remove this blackout?', confirmLabel: 'Remove blackout',
      body: `${b.reason ? b.reason + ', ' : ''}${b.loc ? sName(unpadLoc(b.loc)) : 'all stores'}, ${fmtDate(b.startDate)}${b.startDate !== b.endDate ? ' to ' + fmtDate(b.endDate) : ''}. People will be able to request those dates.` }))) return;
    if (editingId === id) resetForm();
    await deleteTimeOffBlackoutDate(id);
    onChanged();
  }

  const BLACKOUT_COLS = '1.8fr 1.1fr 1.6fr 1.6fr 126px'; // a fixed last column keeps the headings over their columns

  function BlackoutRowActions({ b }) {
    return div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
      btn({ onClick: () => startEdit(b), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Edit'),
      btn({ onClick: () => removeRow(b), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer' } }, 'Remove'),
    );
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
  card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, editingId ? 'Edit blackout window' : 'Add a blackout window'),
      editingId && btn({ onClick: resetForm, style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer' } }, 'Cancel edit')),
    h(SegmentedPills, { value: scope, onChange: setScope, options: [{ id: 'org', label: 'Org-wide' }, { id: 'store', label: 'Specific store' }] }),
    scope === 'store' && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Store'),
      h('select', { value: loc, onChange: e => setLoc(e.target.value),
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
        storeOptions().map(l => h('option', { key: l, value: l }, sName(l))))),
    div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
        h('input', { type: 'date', value: startDate, onChange: e => setStartDate(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
        h('input', { type: 'date', value: endDate, onChange: e => setEndDate(e.target.value),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
    ),
    div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Reason (optional)'),
      h('input', { type: 'text', value: reason, onChange: e => setReason(e.target.value), placeholder: 'e.g. Christmas blackout',
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
    div({ 'data-blackout-allow': allowOverride ? 'yes' : 'no' }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Allow overrides'),
      h(SegmentedPills, { value: allowOverride ? 'yes' : 'no', onChange: v => setAllowOverride(v === 'yes'), options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }] }),
      div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 6 } }, allowOverride
        ? 'People can still ask for these dates, and only the people you pick can approve it.'
        : 'Nobody can request, approve or record time off on these dates.')),
    allowOverride && div({ 'data-blackout-people': '' },
      lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, `Who can override (${picked.length} picked)`),
      h(SearchInput, { type: 'text', value: pickSearch, onChange: e => setPickSearch(e.target.value), placeholder: 'Search by name…',
        style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
      div({ style: { marginTop: 6, maxHeight: 220, overflowY: 'auto', border: '.5px solid var(--bdr)', borderRadius: 8 } },
        canPick.filter(p => `${p.name || ''} ${p.email || ''}`.toLowerCase().includes(pickSearch.trim().toLowerCase())).map((p, i) =>
          lbl({ key: p.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', cursor: 'pointer', background: i % 2 ? 'var(--surf2)' : 'transparent' } },
            h('input', { type: 'checkbox', checked: picked.includes(p.id), 'data-pick-overrider': p.id, style: { width: 16, height: 16 },
              onChange: e => setPicked(list => e.target.checked ? [...list, p.id] : list.filter(x => x !== p.id)) }),
            span({ style: { fontSize: 13, fontWeight: 700 } }, p.name || p.email),
            span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, roleLabelOf(p.role) + (p.waiting ? ' · invite not sent yet' : ''))))),
      div({ style: { fontSize: 11, color: 'var(--text3)', marginTop: 6 } }, 'Shows admins, supervisors and people who approve time off. Supervisors are here before their invite goes out; anyone else appears once theirs is sent. They still have to be an approver for the person asking.')),
    msg && div({ style: { fontSize: 12, color: msg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, msg),
    div({ style: { display: 'flex', gap: 8 } },
      btn({ onClick: saveRow, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Saving…' : editingId ? 'Save Changes' : '+ Add Blackout Date'),
      editingId && btn({ onClick: resetForm, disabled: saving, style: { padding: '10px 18px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer' } }, 'Cancel')),
  )),
  card(div(null,
    div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, `Blackout dates · ${blackouts.length}`),
    !blackouts.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No blackout windows on file.')
      : div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
        div({ style: { display: 'grid', gridTemplateColumns: BLACKOUT_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
          fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', minWidth: 620 } },
          span(null, 'Dates'), span(null, 'Scope'), span(null, 'Reason'), span(null, 'Can override'), span(null, '')),
        blackouts.map((b, idx) => div({ key: b.id, style: {
          display: 'grid', gridTemplateColumns: BLACKOUT_COLS, gap: 12, alignItems: 'center', padding: '10px 14px', minWidth: 620,
          borderBottom: idx < blackouts.length - 1 ? '.5px solid var(--bdr)' : 'none',
          background: editingId === b.id ? 'rgba(245,188,0,.08)' : idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          span({ style: { fontSize: 12.5, fontWeight: 700 } }, blackoutRange(b)),
          span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.loc ? sName(unpadLoc(b.loc)) : 'Org-wide'),
          span({ style: { fontSize: 12, color: 'var(--text2)' } }, b.reason || '—'),
          overrideCell(b),
          h(BlackoutRowActions, { b }),
        )),
      ),
  )),
  );
}

// AdminGrantCarryoverTab -- just the annual-grant/carryover/proration form, extracted out of the
// former AdminPoliciesTab so it can be its own clearly-bounded Settings sub-section rather than
// the top card in one continuous scroll (owner, 2026-12-06 follow-up: "come up with a way to
// better separate the various settings so they dont appear to run on with one another").
// A blank benefit-tier edit form -- one vacation-schedule step by default (most tiers have one;
// "+ Add vacation step" grows it for a stepped tier like Salaried Assistant Manager's 1wk/1yr,
// then 2wk/5yr).
function _emptyTierForm() { return { label: '', jtcText: '', rolesText: '', vacationSchedule: [{ afterYears: '1', weeks: '1' }], ptoDaysPerYear: '0', holidayDaysPerYear: '0' }; }

// `readOnly` (added 2026-12-08, approver settings-visibility dispatch -- see
// memory/finding-approver-settings-visibility-2026-12-08.md) -- same posture as
// AdminBlackoutsTab's own `readOnly` above: every hook this component owns is still called
// unconditionally (rules-of-hooks), then a single early return (placed right after the LAST hook
// call, before any handler is even defined) renders a plain summary and skips every editable
// field and Save button. Admin behavior is byte-identical when `readOnly` is omitted/false.
export function AdminGrantCarryoverTab({ policies, onChanged, benefitTiers = [], readOnly = false }) {
  const [form, setForm] = useState(policies || {});
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(policies || {}); }, [policies]);

  async function save() {
    setSaving(true);
    await saveTimeOffPolicies(form);
    setSaving(false);
    onChanged();
  }

  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // benefitTiers (owner ask, 2026-12-07: "ability to manage and create or edit and remove
  // categories") is the DB-backed, admin-editable source; grantTableSummary() (the hardcoded
  // GRANT_TABLE_BY_JOB_CODE constant) is the fallback for an environment where that table hasn't
  // been migrated/seeded yet -- see benefitTierSummaryRows' own header in time-off-grants.js.
  const benefitRows = useMemo(() => benefitTiers.length ? benefitTierSummaryRows(benefitTiers) : grantTableSummary(), [benefitTiers]);

  // ── Benefit-tier (category) CRUD -- owner ask, 2026-12-07 ──────────────────────────────────────
  const [tierForm, setTierForm] = useState(_emptyTierForm());
  const [editingTierId, setEditingTierId] = useState(null);
  const [tierSaving, setTierSaving] = useState(false);
  const [tierMsg, setTierMsg] = useState('');

  if (readOnly) {
    const p = policies || {};
    const lockMsg = p.vacationLockedMessage || VACATION_LOCKED_DEFAULT_MESSAGE;
    const carryoverText = p.carryoverRule === 'unlimited_carryover' ? 'Unlimited carryover'
      : p.carryoverRule === 'capped_carryover' ? `Capped carryover -- up to ${p.carryoverCapDays ?? '—'} day${p.carryoverCapDays === 1 ? '' : 's'}`
      : 'Use it or lose it';
    const prorationText = p.prorationMethod === 'prorated_by_month' ? 'Prorated by month'
      : p.prorationMethod === 'prorated_by_day' ? 'Prorated by day'
      : 'Full grant on day one';
    const RBC = '1.6fr 1fr .8fr .8fr';
    return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
      div(null, h(Eyebrow, null, 'Org-wide'), h(PageTitle, null, 'Grant & Carryover')),
      card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
          div({ style: { fontWeight: 700, fontSize: 13 } }, 'Vacation requests'),
          h(StatusPill, { label: p.vacationSelfServiceLocked ? 'Admin-managed (locked)' : 'Self-service (open)', tone: p.vacationSelfServiceLocked ? 'warn' : 'good' })),
        p.vacationSelfServiceLocked && div({ style: { fontSize: 12, color: 'var(--text2)', background: 'var(--surf2)', borderRadius: 8, padding: 10, lineHeight: 1.5 } }, lockMsg),
        !p.vacationSelfServiceLocked && div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Employees can submit vacation requests normally.'),
      )),
      card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Per-title benefit guide'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'The real accrual policy, by job title.'),
        div({ style: { display: 'flex', flexDirection: 'column', gap: 0, marginTop: 4, overflowX: 'auto', overflowY: 'hidden' } },
          div({ style: { display: 'grid', gridTemplateColumns: RBC, gap: 10, padding: '6px 4px', fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', borderBottom: '.5px solid var(--bdr)', minWidth: 480 } },
            span(null, 'Job title'), span(null, 'Vacation'), span(null, 'PTO / yr'), span(null, 'Holiday / yr')),
          benefitRows.map((g, idx) => div({ key: g.id || g.label, style: {
            display: 'grid', gridTemplateColumns: RBC, gap: 10, alignItems: 'center', padding: '8px 4px', fontSize: 12.5, minWidth: 480,
            borderBottom: idx < benefitRows.length - 1 ? '.5px solid var(--bdr)' : 'none',
            background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            div(null, div({ style: { fontWeight: 700 } }, g.label),
              div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, g.jobTitleCodes.length ? `JTC ${g.jobTitleCodes.join(', ')}` : null),
              g.roles?.length ? div({ style: { fontSize: 10.5, color: 'var(--steel)' } }, `Roles: ${g.roles.join(', ')}`) : null),
            span({ style: { color: 'var(--text2)' } }, g.scheduleText),
            span({ style: { fontWeight: 700 } }, g.ptoDaysPerYear),
            span({ style: { fontWeight: 700, color: g.holidaysPerYear > 0 ? 'var(--text)' : 'var(--text3)' } }, g.holidaysPerYear || '—'),
          )),
        ),
      )),
      card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Org-wide default (unmapped job titles only)'),
        div({ style: { fontSize: 12.5, color: 'var(--text2)' } }, `Vacation: ${p.vacationDaysPerYear ?? '—'} day(s)/yr · PTO: ${p.ptoDaysPerYear ?? '—'} day(s)/yr`),
        div({ style: { fontSize: 12, color: 'var(--text3)' } }, `Annual grant date: ${MONTH_NAMES[(p.grantMonth || 1) - 1] || 'January'} ${p.grantDay || 1}`),
      )),
      card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Carryover & proration'),
        div({ style: { fontSize: 12.5, color: 'var(--text2)' } }, carryoverText),
        div({ style: { fontSize: 12.5, color: 'var(--text2)' } }, prorationText),
        // Payroll start date anchor (owner ask, 2026-12-14/15) -- read-only mirror of the
        // editable field below, same "every other field in this tab already shows both views"
        // convention.
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
          `Payroll start date (anchor): ${p.payrollStartDate ? fmtDate(p.payrollStartDate) : '—'}`),
        // Per-bucket, 2026-12-09 (was one flat "Display units: ..." line) -- same UNIT_BUCKETS
        // list and displayUnitLabel()/the bucket's own hoursPerDay the editable Settings block
        // below now uses, so a read-only viewer sees the SAME per-bucket truth an admin can edit.
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, `Display units: ${UNIT_BUCKETS.map(({ id, label }) => {
          const unit = displayUnitLabel(p, id);
          const hpd = p.unitsByBucket?.[id]?.hoursPerDay ?? p.hoursPerDay ?? 8;
          return `${label} ${unit === 'hrs' ? `Hours (${hpd}/day)` : 'Days'}`;
        }).join(' · ')}`),
      )),
    );
  }

  function resetTierForm() { setEditingTierId(null); setTierForm(_emptyTierForm()); setTierMsg(''); }

  // A row off the HARDCODED fallback (grantTableSummary()) has no `id` -- editing one and saving
  // creates its first real time_off_benefit_tiers row rather than updating anything (there is
  // nothing in the DB yet to update). This is deliberate: it's how a fallback category becomes a
  // real, admin-managed one the first time anyone touches it.
  function startEditTier(g) {
    setEditingTierId(g.id || null);
    setTierForm({
      label: g.label,
      jtcText: (g.jobTitleCodes || []).join(', '),
      rolesText: (g.roles || []).join(', '),
      vacationSchedule: (g.vacationSchedule && g.vacationSchedule.length ? g.vacationSchedule : [{ afterYears: 1, weeks: 1 }])
        .map(t => ({ afterYears: String(t.afterYears), weeks: String(t.weeks) })),
      ptoDaysPerYear: String(g.ptoDaysPerYear ?? 0),
      holidayDaysPerYear: String(g.holidaysPerYear ?? 0),
    });
    setTierMsg('');
  }

  function updateScheduleStep(i, field, value) {
    setTierForm(f => ({ ...f, vacationSchedule: f.vacationSchedule.map((s, si) => si === i ? { ...s, [field]: value } : s) }));
  }
  function addScheduleStep() { setTierForm(f => ({ ...f, vacationSchedule: [...f.vacationSchedule, { afterYears: '', weeks: '' }] })); }
  function removeScheduleStep(i) { setTierForm(f => ({ ...f, vacationSchedule: f.vacationSchedule.filter((_, si) => si !== i) })); }

  async function saveTier() {
    const label = tierForm.label.trim();
    if (!label) { setTierMsg('Give this category a name.'); return; }
    const jobTitleCodes = tierForm.jtcText.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    // `roles` (owner ask, live, 2026-12-11) -- an alternative to job title codes, for above-store
    // positions (area_supervisor/om/do/vp/owner/admin) that never carry a job code. A tier needs
    // EITHER at least one job code OR at least one role, not necessarily both.
    const roles = tierForm.rolesText.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    if (!jobTitleCodes.length && !roles.length) { setTierMsg('Enter at least one job title code (JTC) or role.'); return; }
    const vacationSchedule = tierForm.vacationSchedule
      .filter(s => s.afterYears !== '' && s.weeks !== '')
      .map(s => ({ afterYears: Number(s.afterYears), weeks: Number(s.weeks) }))
      .sort((a, b) => a.afterYears - b.afterYears);
    setTierSaving(true); setTierMsg('');
    const { error } = await saveTimeOffBenefitTier({
      id: editingTierId || undefined, label, jobTitleCodes, roles, vacationSchedule,
      ptoDaysPerYear: Number(tierForm.ptoDaysPerYear) || 0,
      holidayDaysPerYear: Number(tierForm.holidayDaysPerYear) || 0,
    });
    setTierSaving(false);
    if (error) { setTierMsg('Could not save: ' + error); return; }
    const wasEditing = !!editingTierId;
    resetTierForm();
    setTierMsg(wasEditing ? 'Changes saved.' : 'Added.');
    onChanged();
  }

  async function removeTier(g) {
    const id = g.id;
    if (!id) return;
    if (!(await confirmAction({ timeOff: true, title: `Remove the ${g.label} benefit row?`, confirmLabel: 'Remove row',
      body: 'New grants for these job titles will no longer use it. Balances already granted do not change.' }))) return;
    if (editingTierId === id) resetTierForm();
    await deleteTimeOffBenefitTier(id);
    onChanged();
  }

  const BENEFIT_COLS = '1.6fr 1fr .8fr .8fr 150px';
  const inputStyle = { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' };

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Org-wide'), h(PageTitle, null, 'Grant & Carryover')),
    // Vacation self-service lockdown (owner ask, 2026-12-07) -- "the eligible employees are
    // required to commit to their vacations prior to the year beginning... lock down the
    // ability to a user to actually use this app to request a vacation day, rather notify them
    // of their balance of vacation days only." Added as a real setting "for future use" per the
    // owner's own wording, defaulting off (today's unchanged behavior). When on, RequestTab
    // (this file, the My Time Off -> + Request Time Off flow) shows a contact-your-supervisor
    // message in place of the vacation submit UI while still showing the balance; `pto` stays
    // fully self-service either way -- this toggle has zero effect on it. Part of the SAME
    // `form`/`save()` round trip as every other field on this tab (carryover rule, proration,
    // display units) rather than its own immediate-save control, since it belongs with the rest
    // of the org-wide policy defaults this screen already edits as one unit.
    // States Time Off runs in (owner, 2026-12-19: Oklahoma only for now; Florida back on later with
    // one switch, no code change). Saved with the rest of this form as time_off_policies.enabled_states.
    card(div({ 'data-florida-switch': true, style: { padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
      div(null,
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Florida stores in Time Off'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2, maxWidth: 480 } },
          'Off: Time Off is Oklahoma only. Florida stores are left out of every location picker, store list and "All". ' +
          'Turn it on when Florida joins the program. Nothing is deleted either way.')),
      h(ToggleSwitch, { on: (form.enabledStates || ['OK']).includes('FL'), label: 'Florida stores in Time Off',
        onChange: v => setForm({ ...form, enabledStates: v ? ['OK', 'FL'] : ['OK'] }) }))),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
        div(null,
          div({ style: { fontWeight: 700, fontSize: 13 } }, 'Vacation requests are admin-managed'),
          div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2, maxWidth: 480 } },
            'When on, employees can no longer submit a vacation request in the app -- they see their ' +
            'current balance and a message to contact their supervisor. Balances are still added/' +
            'adjusted here by an admin. PTO requests are never affected by this setting.')),
        h(ToggleSwitch, { on: !!form.vacationSelfServiceLocked, label: 'Vacation self-service lockdown',
          onChange: v => setForm({ ...form, vacationSelfServiceLocked: v }) }),
      ),
      // Custom message (owner ask, live, 2026-12-08: "love this by the way!, let's make the
      // message custom editable in that same settings panel please" -- referring to the
      // contact-your-supervisor banner RequestTab shows below, which was hardcoded until now).
      // Only shown while the lockdown itself is on -- editing it when the setting is off has no
      // visible effect anywhere, so hiding the field avoids an admin wondering why their edit
      // "didn't do anything."
      form.vacationSelfServiceLocked && div({ style: { marginTop: 4 } },
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Message shown to employees'),
        h('textarea', {
          value: form.vacationLockedMessage ?? '', rows: 3, placeholder: VACATION_LOCKED_DEFAULT_MESSAGE,
          onChange: e => setForm({ ...form, vacationLockedMessage: e.target.value }),
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5, fontFamily: 'inherit', resize: 'vertical' },
        }),
        div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, 'Leave blank to use the default message.')),
    )),
    // Per-title benefit guide (owner report, live, 2026-12-07: "need the grant and carryover
    // screen to be more intuitive... front load time off awards based on job title and
    // referenced against benefit guide allotment. it is not a one size fits all") -- this table
    // is the REAL grant policy and was already live (engine/time-off-grants.js's
    // GRANT_TABLE_BY_JOB_CODE, wired into Users & Balances' "Apply Auto Grants") before this
    // screen ever showed it; previously the only thing an admin saw here was the single flat
    // "Annual grant" number below, which reads as THE policy but isn't -- it's a fallback (see
    // next card). Now admin-manageable (owner ask, 2026-12-07: "add ability to manage and create
    // or edit and remove categories") -- see the "Add / edit category" card right below, and
    // schema-time-off-benefit-tiers-2026-12-07.sql for the table this now persists to.
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Per-title benefit guide'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        'The real policy, by job title -- not an org-wide flat number. Applied automatically via ' +
        '"Apply Auto Grants" in Users (never overwrites a value an admin already set by hand).'),
      div({ style: { display: 'flex', flexDirection: 'column', gap: 0, marginTop: 4, overflowX: 'auto', overflowY: 'hidden' } },
        div({ style: { display: 'grid', gridTemplateColumns: BENEFIT_COLS, gap: 10, padding: '6px 4px', fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', borderBottom: '.5px solid var(--bdr)', minWidth: 620 } },
          span(null, 'Job title'), span(null, 'Vacation'), span(null, 'PTO / yr'), span(null, 'Holiday / yr'), span(null, '')),
        benefitRows.map((g, idx) => div({ key: g.id || g.label, style: {
          display: 'grid', gridTemplateColumns: BENEFIT_COLS, gap: 10, alignItems: 'center', padding: '8px 4px', fontSize: 12.5, minWidth: 620,
          borderBottom: idx < benefitRows.length - 1 ? '.5px solid var(--bdr)' : 'none',
          background: editingTierId && editingTierId === g.id ? 'rgba(245,188,0,.08)' : idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          div(null,
            div({ style: { fontWeight: 700 } }, g.label),
            g.jobTitleCodes.length ? div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, `JTC ${g.jobTitleCodes.join(', ')}`) : null,
            g.roles?.length ? div({ style: { fontSize: 10.5, color: 'var(--steel)' } }, `Roles: ${g.roles.join(', ')}`) : null),
          span({ style: { color: 'var(--text2)' } }, g.scheduleText),
          span({ style: { fontWeight: 700 } }, g.ptoDaysPerYear),
          span({ style: { fontWeight: 700, color: g.holidaysPerYear > 0 ? 'var(--text)' : 'var(--text3)' } }, g.holidaysPerYear || '—'),
          div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
            btn({ onClick: () => startEditTier(g), style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } }, 'Edit'),
            btn({ onClick: () => removeTier(g), disabled: !g.id, title: g.id ? '' : 'Not saved yet -- edit and save first',
              style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: g.id ? 'var(--crit)' : 'var(--text3)', cursor: g.id ? 'pointer' : 'not-allowed', opacity: g.id ? 1 : .5 } }, 'Remove')),
        )),
      ),
      div({ style: { fontSize: 11, color: 'var(--text3)', fontStyle: 'italic' } },
        'All titles are use-it-or-lose-it (no carryover) per the benefit guide, independent of the org-wide carryover rule below.'),
    )),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, editingTierId ? 'Edit category' : 'Add a category'),
        editingTierId && btn({ onClick: resetTierForm, style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer' } }, 'Cancel edit')),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Job title (category name)'),
        h('input', { type: 'text', value: tierForm.label, placeholder: 'e.g. Certified Shift Manager',
          onChange: e => setTierForm({ ...tierForm, label: e.target.value }), style: inputStyle })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Job title codes (JTC) -- comma or space separated'),
        h('input', { type: 'text', value: tierForm.jtcText, placeholder: 'e.g. 00845, 00846, 00847',
          onChange: e => setTierForm({ ...tierForm, jtcText: e.target.value }), style: inputStyle })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Roles -- for above-store positions with no job code (comma separated)'),
        h('input', { type: 'text', value: tierForm.rolesText, placeholder: 'e.g. area_supervisor, om, do, vp, owner, admin',
          onChange: e => setTierForm({ ...tierForm, rolesText: e.target.value }), style: inputStyle }),
        div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, 'Matches by profiles.role directly -- no job code or start date needed, full entitlement applies immediately.')),
      div(null,
        lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Vacation schedule'),
        div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          tierForm.vacationSchedule.map((step, i) => div({ key: i, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 } },
            span({ style: { color: 'var(--text3)' } }, 'After'),
            h('input', { type: 'number', min: 0, value: step.afterYears, onChange: e => updateScheduleStep(i, 'afterYears', e.target.value),
              style: { width: 56, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
            span({ style: { color: 'var(--text3)' } }, 'yr(s), grant'),
            h('input', { type: 'number', min: 0, value: step.weeks, onChange: e => updateScheduleStep(i, 'weeks', e.target.value),
              style: { width: 56, padding: 6, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }),
            span({ style: { color: 'var(--text3)' } }, 'week(s)'),
            tierForm.vacationSchedule.length > 1 && btn({ onClick: () => removeScheduleStep(i), style: { fontSize: 11, color: 'var(--crit)', background: 'none', border: 'none', cursor: 'pointer' } }, 'Remove step'),
          )),
          btn({ onClick: addScheduleStep, style: { alignSelf: 'flex-start', fontSize: 11.5, fontWeight: 700, color: 'var(--text2)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0' } }, '+ Add vacation step (e.g. a raise at year 5)'),
        )),
      div({ style: { display: 'flex', gap: 12 } },
        div({ style: { maxWidth: 220 } }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'PTO days / year'),
          h('input', { type: 'number', min: 0, value: tierForm.ptoDaysPerYear, onChange: e => setTierForm({ ...tierForm, ptoDaysPerYear: e.target.value }), style: inputStyle })),
        div({ style: { maxWidth: 220 } }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Holiday days / year'),
          h('input', { type: 'number', min: 0, value: tierForm.holidayDaysPerYear, onChange: e => setTierForm({ ...tierForm, holidayDaysPerYear: e.target.value }), style: inputStyle }),
          div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 3 } }, 'Per the benefit guide, only GM/Area Supervisor gets this today (3) -- most titles should stay 0.')),
      ),
      tierMsg && div({ style: { fontSize: 12, color: tierMsg.startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, tierMsg),
      div({ style: { display: 'flex', gap: 8 } },
        btn({ onClick: saveTier, disabled: tierSaving, style: { padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: tierSaving ? .6 : 1 } },
          tierSaving ? 'Saving…' : editingTierId ? 'Save Changes' : '+ Add Category'),
        editingTierId && btn({ onClick: resetTierForm, disabled: tierSaving, style: { padding: '10px 18px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, cursor: 'pointer' } }, 'Cancel')),
    )),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Org-wide default (unmapped job titles only)'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        'Only applies when someone\'s job title isn\'t in the benefit guide table above -- it is the ' +
        'fallback for that gap, never an override of a real per-title entitlement.'),
      div({ style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Vacation days / year'),
          h('input', { type: 'number', value: form.vacationDaysPerYear ?? '', onChange: e => setForm({ ...form, vacationDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'PTO days / year'),
          h('input', { type: 'number', value: form.ptoDaysPerYear ?? '', onChange: e => setForm({ ...form, ptoDaysPerYear: Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Grant date -- when the annual grant runs each year'),
        div({ style: { display: 'flex', gap: 8 } },
          h('select', { value: form.grantMonth ?? 1, onChange: e => setForm({ ...form, grantMonth: Number(e.target.value) }),
            style: { flex: 2, padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            MONTH_NAMES.map((m, i) => h('option', { key: i, value: i + 1 }, m))),
          h('select', { value: form.grantDay ?? 1, onChange: e => setForm({ ...form, grantDay: Number(e.target.value) }),
            style: { flex: 1, padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
            Array.from({ length: 28 }, (_, i) => i + 1).map(d => h('option', { key: d, value: d }, d))))),
    )),
    card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14 } },
      div(null,
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, 'Carryover rule'),
        h(SegmentedPills, {
          value: form.carryoverRule || 'use_it_or_lose_it', onChange: v => setForm({ ...form, carryoverRule: v }),
          options: [
            { id: 'use_it_or_lose_it', label: 'Use it or lose it' },
            { id: 'capped_carryover', label: 'Capped carryover' },
            { id: 'unlimited_carryover', label: 'Unlimited carryover' },
          ],
        }),
        form.carryoverRule === 'capped_carryover' && div({ style: { marginTop: 10, maxWidth: 220 } },
          lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Carryover cap (days)'),
          h('input', { type: 'number', min: 0, value: form.carryoverCapDays ?? '', onChange: e => setForm({ ...form, carryoverCapDays: e.target.value === '' ? null : Number(e.target.value) }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }))),

      div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 8 } }, 'New-hire proration'),
        h(SegmentedPills, {
          value: form.prorationMethod || 'full_grant_day_one', onChange: v => setForm({ ...form, prorationMethod: v }),
          options: [
            { id: 'full_grant_day_one', label: 'Full grant on day one' },
            { id: 'prorated_by_month', label: 'Prorated by month' },
            { id: 'prorated_by_day', label: 'Prorated by day' },
          ],
        })),

      // Payroll start date anchor (owner ask, 2026-12-14/15: "Need to add to Time Off Settings a
      // payroll start date. Use one payroll start date range (ask input for one complete 2 week
      // cycle) and populate the dropdown for recent pay periods based on that. continue to allow
      // the custom start and end entry as well.") -- a single reference date, admin-entered once,
      // that recentPayPeriodsFromAnchor() (engine/time-off.js) walks forward/backward from in
      // exact 14-day steps to generate a "Jump to a recent pay period" dropdown wherever the real
      // QSRSoft-sourced one (loadQsrPayPeriods/currentOpenPayPeriod) isn't visible to this
      // account -- see AdminPayrollEntryTab, below, for the actual wiring. This is deliberately
      // additive: the real period list still wins whenever it has rows, and the plain manual
      // Start/End date inputs are never removed either way.
      div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: 4 } }, 'Payroll'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginBottom: 8, maxWidth: 480 } },
          'Enter the start date of any one complete, known pay period -- the app uses it to work out recent period boundaries automatically, wherever the real QSRSoft-confirmed periods aren\'t available.'),
        div({ style: { maxWidth: 220 } },
          lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Payroll start date (anchor)'),
          h('input', { type: 'date', value: form.payrollStartDate || '', onChange: e => setForm({ ...form, payrollStartDate: e.target.value || null }),
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } }))),

      // Display units (owner ask, 2026-12-07: "allow for it to be set by admin in settings" --
      // deliberately admin-settable rather than derived from a benefits/policy document, since
      // none exists in this system to derive a conversion rate from). Storage, every admin grant/
      // carryover input above, and the Reports tab's aggregate utilization figures all stay in
      // DAYS regardless of this setting -- it only changes how a PERSON's own balance/request
      // length is FORMATTED when they read it (My Time Off, Approvals, a person's drill-down,
      // Users & Balances' availability summary). See engine/time-off.js's fmtDaysAmount/
      // fmtDaysCount, the two formatters every such display call site now routes through.
      //
      // Widened to PER-BUCKET, 2026-12-09 (owner ask: "make it for each time off type (vacation,
      // PTO and holiday)... I will probably change PTO to hourly. But want flexibility to do so
      // on any"). Three independent blocks, one per real accrual bucket (`unpaid` is excluded --
      // it is never balance-backed, schema-time-off.sql's own documented design, so a units
      // setting for it has nothing to apply to). Each block's own toggle writes
      // `form.unitsByBucket[bucket]`; a bucket with no override yet shows (and inherits) the
      // flat `displayUnit`/`hoursPerDay` above, so an org that has never touched this looks
      // exactly as it did before -- see engine/time-off.js's `_unitsFor` for the single place
      // that fallback is decided.
      div({ style: { borderTop: '.5px solid var(--bdr)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 14 } },
        div({ style: { fontWeight: 700, fontSize: 13, marginBottom: -2 } }, 'Display units'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
          'How a balance or request length is shown to people, set independently for each time off type. Grants, carryover caps, and the Reports tab always stay in days -- this only changes what everyone else reads.'),
        ...UNIT_BUCKETS.map(({ id, label }) => {
          const ov = form.unitsByBucket?.[id];
          const unit = ov?.displayUnit || form.displayUnit || 'days';
          const hpd = ov?.hoursPerDay ?? form.hoursPerDay ?? 8;
          function setBucketUnit(patch) {
            setForm({ ...form, unitsByBucket: { ...form.unitsByBucket, [id]: { displayUnit: unit, hoursPerDay: hpd, ...patch } } });
          }
          return div({ key: id, style: { padding: '10px 12px', borderRadius: 8, background: 'var(--surf2)' } },
            div({ style: { fontWeight: 700, fontSize: 12, marginBottom: 6 } }, `${label} display units`),
            h(SegmentedPills, {
              value: unit, onChange: v => setBucketUnit({ displayUnit: v }),
              options: [
                { id: 'days', label: 'Days' },
                { id: 'hours', label: 'Hours' },
              ],
            }),
            unit === 'hours' && div({ style: { marginTop: 10, maxWidth: 220 } },
              lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Hours per day'),
              h('input', { type: 'number', min: 0.5, step: 0.5, value: hpd, onChange: e => setBucketUnit({ hoursPerDay: Number(e.target.value) || 8 }),
                style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })));
        })),

      btn({ onClick: save, disabled: saving, style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
        saving ? 'Saving…' : 'Save defaults'),
    )),
  );
}

// AdminAdminsListTab -- "who has Time Off admin rights", also extracted out of the former
// AdminPoliciesTab for the same reason as AdminGrantCarryoverTab above: its own bounded section
// instead of a trailing card nobody expects on a "Policies" screen.
export function AdminAdminsListTab({ admins, roster, profiles = [], onChanged }) {
  // Owner report 2026-12-19: rows showed raw account ids. Accounts that aren't on the Users roster
  // (no LifeLenz match yet) still have a profile, so fall back to its name, then its email.
  const profOf = personId => (profiles || []).find(p => p.id === personId) || null;
  const nameOf = personId => roster.find(r => r.personId === personId)?.name
    || profOf(personId)?.name || profOf(personId)?.email || 'Unknown account';
  const roleOf = personId => roster.find(r => r.personId === personId)?.role || profOf(personId)?.role || null;
  // Super Admin promote/demote (owner ask, 2026-12-07) -- grantTimeOffAdmin() already upserts by
  // person_id, so re-calling it on an already-admin row with the opposite superAdmin value is a
  // clean toggle, not a separate write path. Previously time_off_admins.super_admin had no UI
  // control at all anywhere in the app -- only a display pill and the invite-time checkbox this
  // same pass added to AddUserManuallyModal.
  async function toggleSuper(a) {
    if (a.superAdmin && !(await confirmAction({ timeOff: true, title: `Remove ${nameOf(a.personId)} as a super admin?`, confirmLabel: 'Remove super admin',
      body: 'They stay a regular Time Off admin. You can make them a super admin again here.' }))) return;
    const res = await grantTimeOffAdmin({ personId: a.personId, superAdmin: !a.superAdmin });
    _alertGrantResult(res);
    onChanged?.();
  }
  function adminRow(a) {
    const rowChildren = [
      h(Avatar, { key: 'av', name: nameOf(a.personId), color: roleColor(roleOf(a.personId)), size: 28 }),
      span({ key: 'nm', style: { fontSize: 12.5, fontWeight: 700, flex: 1 } }, nameOf(a.personId)),
    ];
    if (a.superAdmin) rowChildren.push(h(StatusPill, { key: 'sa', label: 'Super admin', tone: 'warn' }));
    rowChildren.push(btn({ key: 'toggle', onClick: () => toggleSuper(a),
      style: { fontSize: 11, padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: a.superAdmin ? 'var(--text2)' : 'var(--text2)', cursor: 'pointer' } },
      a.superAdmin ? 'Remove super admin' : 'Make super admin'));
    return div({ key: a.personId, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 4px' } }, rowChildren);
  }
  const body = !admins.length
    ? div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'No explicit grants yet -- admin/owner roles already bypass this.')
    : div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } }, admins.map(adminRow));
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Access'), h(PageTitle, null, 'Time Off Admins')),
    card(div({ style: { padding: 16 } }, body)),
  );
}

// ============================================================================
// Admin > Settings -- Grant & Carryover / Blackout Dates / Time Off Admins / Routing, merged
// from the former separate Routing + Policies peer tabs (owner follow-up, 2026-12-06, same
// night: "reports and settings still not consolidated? also, in settings come up with a way to
// better separate the various settings so they dont appear to run on with one another"). Each
// domain is its own UnderlineTabs sub-section (PersonBadge.js -- the same flat-peer-tab idiom
// this file already uses one level up) instead of one continuous stack of same-looking cards, so
// switching domains reads as a deliberate context change rather than a scroll position. This is
// the "sub-nav" choice over an accordion or a labeled-section scroll: Routing and Blackout Dates
// in particular each already carry their own non-trivial form + list, and showing all four open
// at once would just recreate the original "everything runs together" problem one level down.
// `prefill` (a suggestApprovalRouting() result handed from Users & Balances) jumps straight to
// the Routing sub-section -- same prefill object AdminRoutingTab itself already knows how to
// consume; this component only decides WHICH sub-section to land on.
// ============================================================================
// Teams (approval routing) is hidden until the owner decides how approvals should be routed
// (owner ask 2026-12-19: "Hide teams from settings until we can figure out it works or will be
// needed"). With no routing rules, Time Off admins decide every request. Flip this to bring the
// tab, and the Users "Suggested approver" shortcut into it, back.
export const TEAMS_SETTINGS_ENABLED = true;
const SETTINGS_SECTIONS = [
  { id: 'grant', label: 'Grant & Carryover' },
  { id: 'blackouts', label: 'Blackout Dates' },
  { id: 'admins', label: 'Time Off Admins' },
  ...(TEAMS_SETTINGS_ENABLED ? [{ id: 'routing', label: 'Teams' }] : []),
];

// A non-admin approver only gets the two policy-reference sections -- never Time Off Admins
// (who holds the admin grant is purely administrative, no bearing on judging a request) or Teams
// (approval routing/temp-coverage config; letting an approver edit their OWN routing chain would
// be a real conflict-of-interest risk, not just noise). See
// memory/finding-approver-settings-visibility-2026-12-08.md for the full reasoning.
const APPROVER_SETTINGS_SECTIONS = SETTINGS_SECTIONS.filter(s => s.id === 'grant' || s.id === 'blackouts');

// `readOnly` (added 2026-12-08, approver settings-visibility dispatch) -- true for a non-admin
// approver (iOversee && !isAdmin). Restricts the sub-nav to the two policy-reference sections and
// renders both of them through their own `readOnly` prop (above); `admins`/`routing` are not just
// hidden from the tab bar here but never rendered at all for this viewer, even if `section` state
// somehow held one of those ids (defensive -- the sub-nav itself never offers them). Admin
// behavior (readOnly omitted/false) is unchanged: same sections, same editable tabs as before.
// The top of the page stays put while the rest scrolls (owner, 2026-12-30). Two levels: the panel's own header and tabs, then the
// Settings and Reports title and tabs under it. On a phone `lead` (the first row) scrolls away and only the tabs stay, so there is
// room left for the page. --to-pinned is how much of the first level is showing. Pinned to the page's own scroller, whichever
// layout it is in, so nothing between here and that scroller may set a scrolling overflow.
export function PinnedHead({ lead, children, sub = false, style }) {
  const box = useRef(null), top = useRef(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el || typeof window === 'undefined') return undefined;
    const place = () => {
      // The scroller's own top padding counts: sticky stops at the inside of it, which would leave a gap the page shows through.
      const scroller = el.closest('.mf-main-content');
      const pad = sub || !scroller ? 0 : parseFloat(getComputedStyle(scroller).paddingTop) || 0;
      const off = pad + (window.innerWidth < 700 && top.current ? top.current.offsetHeight + (sub ? parseFloat(getComputedStyle(el).paddingTop) || 0 : 0) : 0);
      el.style.top = sub ? `calc(var(--to-pinned, 0px) - ${off}px)` : `${-off}px`;
      if (!sub && el.parentElement) el.parentElement.style.setProperty('--to-pinned', `${el.offsetHeight - off}px`);
    };
    place();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    if (ro) { ro.observe(el); if (top.current) ro.observe(top.current); }
    window.addEventListener('resize', place);
    return () => { ro?.disconnect(); window.removeEventListener('resize', place); };
  }, [sub]);
  return div({ ref: box, 'data-to-pinned': sub ? 'sub' : 'main', style: { position: 'sticky', zIndex: sub ? 10 : 20, background: 'var(--bg)', ...style } },
    div({ ref: top }, lead), children);
}
const SUB_HEAD = { margin: '-16px -16px 0', padding: '16px 16px 0' };

function AdminSettingsTab({ policies, routing, tempCoverage = [], blackouts, admins, roster, profiles = [], onChanged, staffAssignments, prefill, benefitTiers = [], readOnly = false, pendingInvites = [] }) {
  const [section, setSection] = useState('grant');
  useEffect(() => { if (prefill && !readOnly && TEAMS_SETTINGS_ENABLED) setSection('routing'); }, [prefill, readOnly]);
  const sections = readOnly ? APPROVER_SETTINGS_SECTIONS : SETTINGS_SECTIONS;
  const activeSection = readOnly && section !== 'grant' && section !== 'blackouts' ? 'grant' : section;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    h(PinnedHead, { sub: true, style: SUB_HEAD, lead: div({ style: { paddingBottom: 10 } }, h(Eyebrow, null, readOnly ? 'Approver · View only' : 'Admin'), h(PageTitle, null, 'Settings')) },
      h(UnderlineTabs, { tabs: sections, value: activeSection, onChange: setSection })),
    readOnly && Banner({ tone: 'info' },
      'Read-only -- shown so you can check policy before deciding a request. Only a Time Off Admin can make changes here.'),
    activeSection === 'grant' && h(AdminGrantCarryoverTab, { policies, onChanged, benefitTiers, readOnly }),
    activeSection === 'blackouts' && h(AdminBlackoutsTab, { blackouts, onChanged, readOnly, profiles, admins, routing, pendingInvites }),
    !readOnly && section === 'admins' && h(AdminAdminsListTab, { admins, roster, profiles, onChanged }),
    !readOnly && TEAMS_SETTINGS_ENABLED && section === 'routing' && h(AdminRoutingTab, { routing, tempCoverage, roster, profiles, onChanged, staffAssignments, prefill, pendingInvites, policies }),
  );
}

// ============================================================================
// Admin > Reports (2026-12-06) -- utilization & balance reporting, per AdminReports.dc.html's own
// structure (eyebrow+title, scope selector, "Viewing: …" line, KPI row, utilization-by-store
// breakdown, at-risk-of-forfeiture banner, Export CSV). Everything here is a derivation over
// `balances`/`policies` this panel already loaded for other tabs -- see timeOffUtilizationReport's
// own header comment (engine/time-off.js) for why no new Supabase read was needed.
//
// Sub-nav (added 2026-12-06, same-night follow-up: "reports and settings still not
// consolidated?"): Sync Exceptions moved from its own top-level peer tab to a sub-section HERE,
// reached via an UnderlineTabs row below the Reports header -- same component, same visual
// idiom, one level down, rather than a second top-level tab for something that's really a
// roster-hygiene detail view, not a peer of Reports itself. AdminSyncTab's own detection/
// dismiss/invite logic is completely unchanged, just re-parented; `jumpTo` lets a caller land
// directly on the Sync Exceptions sub-section (Approvals' and Users & Balances' "→ Review
// exceptions" links both set `{ section: 'sync' }` and switch the shell to this tab in one move).
//
// Scope selector -- the mockup's own hierarchy was Organization / Operator / Patch / Location /
// Individual, rendered (2026-12-06, follow-on dispatch) as one CapsuleToggle tier row rather
// than a LocationSelector dropdown + a bolted-on Individual <select>.
//
// ⚠️ CORRECTED 2026-12-06 (owner follow-up, same night): "Operator" originally mapped to the
// State tier (OK/FL) on the reasoning that OK/FL were MCDOK/Emerald Arches 1:1 -- but the app
// already has a REAL, separate "Operator" concept (constants.js's `operatorGroups()`/
// `operatorOf()`, dispatch #224): actual franchise owner/operators (Ryan Thorley, Gary
// Mornhinweg, Rick/Kathy Thorley, Jacob Thorley), who are NOT nested one-per-state (Ryan Thorley
// operates stores in BOTH Oklahoma and Florida -- see operatorGroups()'s own header comment).
// Reworked so each real concept gets its own tier instead of two concepts sharing one:
//   - "Organization" is now the McDOK/Emerald Arches choice (what "Operator" used to mean here),
//     PLUS an explicit "All (combined)" option -- "Still need to see both combined" was the
//     owner's own phrasing; this names that choice rather than leaving it an implicit default.
//   - "Operator" now means the real thing: operatorGroups().
//   - New "DO"/"OM" tiers (doGroups()/omGroups(), constants.js -- live-synced the same way
//     operatorGroups() is, added this same pass; see constants.js's own header comment on why
//     Time Off needed its own live singleton for these) surface Hugh Bonner/Brad Denley (DO) and
//     whoever is seeded as OM, while "Patch" (supervisorGroups, unchanged) still separately shows
//     Brad Denley's own AS-level patch -- he (and anyone else dual-hatted) appears under BOTH
//     tiers because these are independent flat maps, not a nested tree; nothing special-cased.
// `omGroups()` is empty until the owner populates it via Settings > Org Chart > "Operations
// Manager (OM) Groups" (management.js's GroupsEditor, already live) -- the OM tier then simply
// has no instances to pick yet, same as any other empty group list, not a bug in this tier.
//
// Interaction model (owner-specified, 2026-12-06): clicking a tier defaults to the VIEWER'S OWN
// scope at that tier -- zero extra clicks for the common case (a GM clicking Location sees their
// own store immediately; an AS/OM/DO clicking Patch sees their own patch; this now extends the
// same "best overlap of my own accessible_locs" rule to Operator/DO/OM too). A role with no
// single natural default (org-level owner/admin, or a multi-group holder with no clean match)
// falls back to the first entry in that tier's own list, same as anyone else. A small "change →"
// link next to the "Viewing: …" line reveals a plain <select> (less code than wiring
// LocationSelector's progressive mode for what is, per tier, a single flat list) for picking a
// DIFFERENT instance at that tier -- with its own text filter once a tier's list grows past a
// handful of entries (owner ask: "as the users grow, consider a search option… to narrow down
// lists faster"). See viewerOwnLocationScope/reportsTierScope below for the pure,
// independently-tested logic.
// ============================================================================
const _ORG_LABEL = { OK: 'Oklahoma (MCDOK)', FL: 'Florida (Emerald Arches)' };
const REPORT_TIERS = [
  { id: 'organization', label: 'Organization' },
  { id: 'operator', label: 'Operator' },
  { id: 'do', label: 'DO' },
  { id: 'om', label: 'OM' },
  { id: 'patch', label: 'Patch' },
  { id: 'location', label: 'Location' },
  { id: 'individual', label: 'Individual' },
  // Arbitrary multi-location scope (owner ask, 2026-12-07: "all reports should be scoped or
  // scopable to user defined locations... need to be able to select multiple locations as well
  // that may not be in same patch"). Every other tier picks ONE named instance (one patch, one
  // operator...); this is the one that doesn't fit a single named group, so it reuses the SAME
  // `{level:'multi', ids:[...]}` value shape and LocationSelector `multi:true` picker Users &
  // Balances already has (line ~1696) rather than inventing a second multi-select affordance --
  // `_reportsScopeLocs()`'s existing fallthrough to `locationSelectorLocs()` already resolves it
  // for free, no engine change needed.
  { id: 'custom', label: 'Custom' },
];

function _reportsScopeLabel(scopeValue, individualPersonId, nameOf) {
  if (individualPersonId) return `Individual: ${nameOf(individualPersonId)}`;
  if (!scopeValue || scopeValue.level === 'all') return 'Organization (all stores)';
  if (scopeValue.level === 'state') return `Organization: ${_ORG_LABEL[scopeValue.id] || scopeValue.id}`;
  if (scopeValue.level === 'operator') return `Operator: ${scopeValue.id || '(none assigned yet)'}`;
  if (scopeValue.level === 'do') return `DO: ${scopeValue.id || '(none assigned yet)'}`;
  if (scopeValue.level === 'om') return `OM: ${scopeValue.id || '(none assigned yet)'}`;
  if (scopeValue.level === 'patch') return `Patch: ${(locTree().patches.find(p => p.id === scopeValue.id) || {}).label || scopeValue.id}`;
  if (scopeValue.level === 'store') return `Location: ${sName(scopeValue.id)}`;
  if (scopeValue.level === 'multi') {
    const ids = scopeValue.ids || [];
    if (!ids.length) return 'Custom: no locations selected';
    return `Custom: ${ids.length} location${ids.length === 1 ? '' : 's'} (${ids.slice(0, 3).map(sName).join(', ')}${ids.length > 3 ? ', …' : ''})`;
  }
  return 'Organization (all stores)';
}

// Which named group (from a flat { name: [locs] } map, e.g. operatorGroups()/doGroups()/
// omGroups()) the viewer's own `locs` overlap most -- the same "best overlap, no single clean
// match falls through" rule viewerOwnLocationScope already used for Patch, generalized so
// Operator/DO/OM tiers get the identical "zero extra clicks for the common case" default. A
// single-store viewer naturally has overlap=1 against whichever group lists that store.
function _bestOverlapGroup(locs, groupsMap) {
  let best = null, bestScore = 0;
  for (const [name, glocs] of Object.entries(groupsMap || {})) {
    const overlap = (glocs || []).filter(l => locs.includes(l)).length;
    if (overlap > bestScore) { bestScore = overlap; best = name; }
  }
  return best;
}

// The viewer's own location scope at every tier, derived from `me.accessible_locs` -- the SAME
// profile field RLS itself scopes by, already loaded by TimeOffPanel.loadAll, never a new
// Supabase read or a guess. Pure, no React -- independently testable. `tree` is the same
// buildLocationHierarchy() shape every LocationSelector consumer already builds.
//   - A single-loc profile (GM/SM/AM/DM/Manager tied to one store) resolves store+patch+state
//     directly from that one loc.
//   - A multi-loc profile (AS/OM/DO, a patch's worth of stores) resolves state from the first loc
//     and patch/operator/do/om by best-overlap (no `accessible_locs`-encodes-a-single-group-id
//     field exists -- this is the real data on hand, not a second org map).
//   - A null/empty-loc profile (VP/owner/admin -- org-wide) resolves nothing; callers fall back to
//     the tier's own first entry, same as the "no single natural default" case this was built for.
export function viewerOwnLocationScope(me, tree) {
  const locs = (realLocs(me?.accessible_locs) || []).map(unpadLoc).filter(Boolean);
  if (!locs.length || !tree) return { state: null, patch: null, store: null, operator: null, do: null, om: null };
  const store = locs.length === 1 ? locs[0] : null;
  const state = INV_ORG_COORDS[locs[0]]?.state || null;
  let patch = null;
  if (store) {
    const p = (tree.patches || []).find(p => p.locs.includes(store));
    patch = p ? p.id : null;
  } else {
    let best = null, bestScore = 0;
    for (const p of (tree.patches || [])) {
      const overlap = p.locs.filter(l => locs.includes(l)).length;
      if (overlap > bestScore) { bestScore = overlap; best = p; }
    }
    patch = best ? best.id : null;
  }
  return {
    state, patch, store,
    operator: _bestOverlapGroup(locs, operatorGroups()),
    do: _bestOverlapGroup(locs, doGroups()),
    om: _bestOverlapGroup(locs, omGroups()),
  };
}

// ============================================================================
// Scoped Reports access for AS/OM/DO (owner ask, 2026-12-14): "supervisors will need scope access
// to reporting as it pertains to what they need to do their job with managing time off and
// request nothing more." Reuses every piece of plumbing AdminReportsTab's free-pick scope
// selector already has -- `viewerOwnLocationScope` above for "which group is this viewer's own,"
// and the SAME {level,id} scopeValue shape the full-admin picker already produces -- rather than
// building a second scope-resolution path. The only new thing is LOCKING the result: a scoped
// viewer gets exactly their own group, pre-selected, with no tier/instance picker at all (see
// AdminReportsTab's own `scopeLock` prop below).
//
// Role -> which REPORT_TIERS id (and which `viewerOwnLocationScope` key, same string) applies:
// area_supervisor's "own group" is their Patch; om/do's is their own OM/DO district. Deliberately
// NOT extended to gm/sm_am_dm/manager -- those roles are store-scoped already (their own balance/
// request rows are all they'd see anyway) and have no "my group" reporting need this answers; nor
// to vp/admin/owner, who already get the real, unrestricted Reports tab.
const SCOPED_REPORT_ROLE_TIER = { area_supervisor: 'patch', om: 'om', do: 'do' };

// Which report sections a scoped (non-full-admin) viewer gets -- the owner's own "nothing more":
// Balances Report (who has how much left), Detail (request history/status), Overlapping Absences
// (coverage risk) -- the three a supervisor actually needs to manage time off day to day. Every
// other section stays full-admin-only: Payroll Entry List is a payroll-manager workflow unrelated
// to a supervisor's job and borders on wage-adjacent; Audit Log/Admin Actions are explicitly
// security-sensitive; Users & Balances edits, Settings edits, and Announcements are write
// surfaces, not reporting, and stay gated by `effectiveAdmin` exactly as before; Eligibility/PTO
// Summary/At-Risk/Manager Response Time/Denied Requests/Snapshot/Sync Exceptions/Invite Status
// are admin/HR-process tooling the owner's "nothing more" wording was aimed at excluding, not
// named reports a supervisor asked for.
export const SCOPED_REPORT_SECTION_IDS = new Set(['utilization', 'detail', 'coverage']);

// A view-only owner (isViewOnlyOwner) gets every report that only reads. Left out: the ones that carry a change button (Eligibility, Denied
// Requests, Sync Exceptions, Invite Status) and the ones built on the admin-only audit log.
export const VIEW_ONLY_REPORT_SECTION_IDS = new Set(['snapshot', 'utilization', 'comprehensive', 'atrisk', 'detail', 'coverage', 'payroll']);

// Resolves a scoped viewer's own locked tier+scope, or null if their role isn't one of the three
// (full admin and every store-level role get null -- no scoped tab for them). Pure, independently
// testable, no React. `id` can resolve to null when the viewer's own group hasn't been assigned
// yet (e.g. an AS whose patch membership isn't set) -- the caller (TimeOffPanel) treats that as
// "nothing to show yet" and withholds the tab rather than rendering an always-empty report; see
// its own `scopedReportsAccess` computation.
export function scopedReportsLock(me) {
  const tier = me?.role && SCOPED_REPORT_ROLE_TIER[me.role];
  if (!tier) return null;
  const own = viewerOwnLocationScope(me, locTree());
  return { tier, scopeValue: { level: tier, id: own[tier] ?? null } };
}

// tier -> {scopeValue, individualPersonId} for the Reports capsule toggle's "click a tier, see
// your own scope" default. `roster` is the already-loaded eligibleRoster (for the Individual
// tier's "which person" default); no new query. Falls back to the tier's first real entry when
// the viewer has no own-scope match at that tier -- never an empty/undefined id passed silently.
export function reportsTierScope(tier, { me, tree, roster } = {}) {
  const own = viewerOwnLocationScope(me, tree);
  const t = tree || { states: [], patches: [], locs: [] };
  if (tier === 'operator') return { scopeValue: { level: 'operator', id: own.operator || Object.keys(operatorGroups())[0] || null }, individualPersonId: '' };
  if (tier === 'do') return { scopeValue: { level: 'do', id: own.do || Object.keys(doGroups())[0] || null }, individualPersonId: '' };
  if (tier === 'om') return { scopeValue: { level: 'om', id: own.om || Object.keys(omGroups())[0] || null }, individualPersonId: '' };
  if (tier === 'patch') return { scopeValue: { level: 'patch', id: own.patch || t.patches[0]?.id || null }, individualPersonId: '' };
  if (tier === 'location') return { scopeValue: { level: 'store', id: own.store || t.locs[0] || null }, individualPersonId: '' };
  // 'custom' (owner ask, 2026-12-07) has no single natural default -- picking an arbitrary set
  // is a deliberate act, not something to pre-guess -- so it starts empty and the admin builds
  // the list via the LocationSelector `multi:true` picker rendered for this tier.
  if (tier === 'custom') return { scopeValue: { level: 'multi', ids: [] }, individualPersonId: '' };
  if (tier === 'individual') {
    const withLogin = (roster || []).filter(r => r.personId);
    const ownPerson = me?.id && withLogin.some(r => r.personId === me.id) ? me.id : (withLogin[0]?.personId || '');
    return { scopeValue: { level: 'all', id: null }, individualPersonId: ownPerson };
  }
  return { scopeValue: { level: 'all', id: null }, individualPersonId: '' }; // 'organization' (and any unknown tier)
}

// scopeValue -> loc[] for levels locationSelectorLocs() (PanelControls.js) doesn't know about --
// operator/do/om aren't part of the State→Patch→Store LocationSelector hierarchy at all, they're
// independent flat maps (operatorGroups()/doGroups()/omGroups()). Falls through to
// locationSelectorLocs() for every level it DOES understand (all/state/patch/store/multi), so
// this is the one place AdminReportsTab needs to call, not two.
function _reportsScopeLocs(scopeValue) {
  if (!scopeValue || scopeValue.level === 'all') return allScopeLocs();
  if (scopeValue.level === 'operator') return (operatorGroups()[scopeValue.id] || []).map(unpadLoc);
  if (scopeValue.level === 'do') return (doGroups()[scopeValue.id] || []).map(unpadLoc);
  if (scopeValue.level === 'om') return (omGroups()[scopeValue.id] || []).map(unpadLoc);
  return locationSelectorLocs(scopeValue, locTree());
}

// Approval authority genuinely cascades past the first level shown below for these three tiers
// -- a DO/OM/patch(-supervisor)'s decide-authority over a store's pending requests comes from
// RLS's accessible_locs match (schema-time-off.sql), not from walking the reports-to graph one
// hop at a time, so it already reaches everyone at that store, GM included, not just whoever's
// listed as a "direct" report. Operator is informational only (owners/operators aren't in the
// Time Off approval chain at all -- see RosterInviteModal's own header on why "Owner/Operator"
// is a separate concept from the operational role ladder), so it's excluded from the note.
const _CASCADE_TIERS = new Set(['do', 'om', 'patch']);

// Reports > scope structure (owner ask, 2026-12-06: "can we list out the structure once one is
// selected... if operator is chosen, show their locations and reports, if supervisor is
// selected, show their locations and direct reports and note they have approval authority on
// those below their reports as well"). Deliberately NOT a reports-to graph walk (whoOversees/
// buildDirectReports) -- those are keyed to one specific roster person, but an Operator/DO/OM/
// Patch "instance" here is a flat name->locs grouping (operatorGroups()/doGroups()/omGroups()/
// supervisorGroups()), not itself always a roster row. Simplest answer that's correct for every
// tier alike: who's actually assigned (roster-wise) to the stores in scope, tier-grouped the
// SAME way Users & Balances' own "Group by tier" view already does (groupRosterByTier) -- one
// list, reused, not a second org-chart implementation.
// Collapsed to one line by default (owner ask, 2026-12-19: "it takes away from the prime view of the page") --
// the full store list and tier-grouped names open on demand.
function ScopeStructureCard({ scopeLocs, roster, tier }) {
  const [open, setOpen] = useState(false);
  if (!scopeLocs || !scopeLocs.length) return null;
  const inScope = roster.filter(r => r.loc && scopeLocs.includes(unpadLoc(r.loc)));
  const groups = groupRosterByTier(inScope);
  const headline = `Structure · ${scopeLocs.length} location${scopeLocs.length === 1 ? '' : 's'} · ${inScope.length} ${inScope.length === 1 ? 'person' : 'people'}`;
  const toggle = btn({ 'data-structure-toggle': '1', onClick: () => setOpen(v => !v), type: 'button',
    style: { fontSize: 11, padding: '4px 10px', borderRadius: 999, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer' } },
    open ? 'Hide' : 'Show');
  if (!open) {
    return card(div({ 'data-structure-collapsed': '1', style: { padding: '8px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, headline),
      toggle));
  }
  return card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 } },
      div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.03em' } }, headline),
      toggle),
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 64, overflowY: 'auto' } },
      scopeLocs.slice().sort((a, b) => sNameC(a).localeCompare(sNameC(b))).map(loc =>
        span({ key: loc, style: { fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'var(--surf2)', color: 'var(--text2)' } }, sName(loc)))),
    !groups.length ? div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Nobody on the roster is assigned to these locations yet.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 160, overflowY: 'auto' } },
        groups.map(g => div({ key: g.tier, style: { fontSize: 11.5, color: 'var(--text2)' } },
          span({ style: { fontWeight: 700, color: 'var(--text)' } }, `${g.tier} (${g.rows.length}): `),
          g.rows.map(r => r.name).join(', ')))),
    _CASCADE_TIERS.has(tier) && div({ style: { fontSize: 11, color: 'var(--text3)', fontStyle: 'italic' } },
      'Approval authority here reaches everyone at these locations, not just whoever’s listed above as their direct report.'),
  ));
}

// `scopeLock` (owner ask, 2026-12-14 -- see scopedReportsLock() above for the full rationale):
// { tier, scopeValue } from a non-admin AS/OM/DO viewer's own group, or null for the real,
// unrestricted admin Reports tab. When set, this component starts ON that scope, hides the tier
// picker/"change →" affordance entirely (nothing here ever widens past it), and shows only
// SCOPED_REPORT_SECTION_IDS' three sections -- "nothing more," not just "defaults to less."
export function AdminReportsTab({ balances, nextYearBalances = [], policies, roster, me, requests = [], accountStatus = [], dismissals = [], identityLinks = [], statusChanges, onChanged, onOpenPerson, jumpTo, profilesById = {}, profiles = [], lastLogins = {}, pendingInvites = [], hireDates = [], profileRosterDates = [], benefitTiers = [], scopeLock = null, viewOnly = false, lifelenzRoster = [], routing = [], staffAssignments = [], tempCoverage = [], admins = [] }) {
  const superAdminIds = useMemo(() => admins.filter(a => a.superAdmin).map(a => a.personId), [admins]);
  const approverNames = useMemo(() => approverNamesFromRouting(routing), [routing]);
  const allowedSections = scopeLock ? SCOPED_REPORT_SECTION_IDS : viewOnly ? VIEW_ONLY_REPORT_SECTION_IDS : null;
  const [section, setSection] = useState('utilization');
  // `jumpTo` is a fresh object each time the shell wants this tab to land on a specific
  // sub-section (see TimeOffPanel's `goToSyncExceptions`) -- effect fires on every new object,
  // even one naming the same section twice in a row, so clicking "→ Review exceptions" always
  // lands there regardless of what sub-section was showing before. Guarded against a scoped
  // viewer's own section allow-list -- every jumpTo call site today (Sync Exceptions' "→ Review
  // exceptions" links) is itself admin-only UI a scoped viewer never reaches, but this is cheap
  // insurance against a future admin-only jumpTo call site silently reaching a scoped section it
  // was never meant to.
  useEffect(() => {
    if (jumpTo && jumpTo.section && (!allowedSections || allowedSections.has(jumpTo.section))) setSection(jumpTo.section);
  }, [jumpTo, scopeLock]);
  const [tier, setTier] = useState(scopeLock ? scopeLock.tier : 'organization');
  const customGroups = useCustomLocationGroups();
  const [scopeValue, setScopeValue] = useState(scopeLock ? scopeLock.scopeValue : { level: 'all', id: null });
  const [individualPersonId, setIndividualPersonId] = useState('');
  const [changing, setChanging] = useState(false);
  // Search filter for the "change →" instance picker (owner ask, 2026-12-06: "as the users grow,
  // consider a search option in those areas to narrow down lists faster"). Reset whenever the
  // tier changes so a search typed for one tier's list never silently filters a different one.
  const [changeSearch, setChangeSearch] = useState('');
  useEffect(() => { setChangeSearch(''); }, [tier]);
  // "View people" toggle for the at-risk-of-forfeiture banner (owner ask, 2026-12-07) -- the
  // banner and "Utilization by store" rows only ever showed counts; report.atRisk (engine/
  // time-off.js's timeOffUtilizationReport()) already has the real per-person list -- it was
  // being computed and exported to CSV all along, just never rendered on screen. Collapsed by
  // default so the common case (nobody's checking this) stays a one-line banner.
  const [showAtRisk, setShowAtRisk] = useState(false);
  useEffect(() => { setShowAtRisk(false); }, [scopeValue, individualPersonId]);
  // "View all employees" toggle (owner ask, 2026-12-07: "need to see list of all associated
  // employees and grants and balances") -- same collapsed-by-default convention as showAtRisk
  // above; report.byPerson (engine/time-off.js) already has the full list, this just surfaces it.
  const [showAllEmployees, setShowAllEmployees] = useState(false);
  useEffect(() => { setShowAllEmployees(false); }, [scopeValue, individualPersonId]);
  // Year selector (owner ask, 2026-12-19: "for the reports lets add a year selector so it shows
  // data for the year selected"). Defaults to Time Off's current year (never before 2027). This
  // year and next are already loaded by the panel; any other year is fetched on demand.
  const [year, setYear] = useState(() => YEAR());
  const yearOptions = useMemo(() => {
    const out = [];
    for (let y = TIME_OFF_FIRST_YEAR; y <= YEAR() + 1; y++) out.push(y);
    return out;
  }, []);
  const [otherYearBalances, setOtherYearBalances] = useState({}); // { [year]: rows }
  useEffect(() => {
    if (year === YEAR() || year === YEAR() + 1 || otherYearBalances[year]) return undefined;
    let alive = true;
    Promise.resolve(loadTimeOffBalances({ year })).then(rows => { if (alive) setOtherYearBalances(m => ({ ...m, [year]: rows || [] })); });
    return () => { alive = false; };
  }, [year]);
  const allBalances = useMemo(() => [...balances, ...nextYearBalances, ...(otherYearBalances[year] || [])], [balances, nextYearBalances, otherYearBalances, year]);
  // JTC + Job Title (owner ask, 2026-12-14/15: "add the Job Title Code of the employee (JTC) and
  // Job Title if we know it, else, list job title for supervisors and above... to Payroll Entry
  // report and other reports as well") -- computed once here and threaded into every report tab
  // below that lists individuals by name, so they all resolve a person's job title the exact same
  // way (resolveJobTitleDisplay(), time-off-grants.js) rather than drifting into N copies of the
  // same fallback rule. `jobCodeTable` reuses the same admin-managed-tiers-over-hardcoded-fallback
  // convention every other benefit-tier consumer in this file already uses.
  const jtJobCodeTable = useMemo(() => benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE, [benefitTiers]);
  const jtJobTitleCodeByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of profileRosterDates) if (r.personId) m.set(r.personId, r.jobTitleCode);
    return m;
  }, [profileRosterDates]);
  const jtRoleByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of roster) if (r.personId) m.set(r.personId, r.role);
    return m;
  }, [roster]);
  // Falls back to profilesById (owner report, live, 2026-12-07: the at-risk CSV/screen list
  // showed a raw uuid for the owner's own account) -- admin/owner roles are deliberately excluded
  // from `roster` (buildEligibleRoster's own ELIGIBLE_ROLES), so a balance row that belongs to
  // one of them can never resolve a name off roster alone, same reasoning openPerson()'s own
  // roster -> profilesById -> raw-id fallback chain already follows.
  const nameOf = pid => roster.find(r => r.personId === pid)?.name || profilesById[pid]?.name || profilesById[pid]?.email || pid;
  const storeLabelOf = storeOrAbove;
  // Same detectSyncExceptions() detection AdminSyncTab itself runs -- read here only to show a
  // live count on the sub-nav's "Sync Exceptions" label, never to duplicate its logic.
  const exceptionCount = useMemo(() => {
    const { newOrEligible, flaggedInactive } = detectSyncExceptions({ roster, statusChanges, accountStatus, dismissals });
    return newOrEligible.length + flaggedInactive.length;
  }, [roster, statusChanges, accountStatus, dismissals]);
  // Live count for the sub-nav label, same convention as Sync Exceptions' own count above --
  // owner ask, 2026-12-06: "need to be able to see where i denied it in a report so it can be
  // managed, undone or just reviewed."
  const deniedCount = requests.filter(r => r.status === 'denied').length;
  // Live stale-invite count for the Invite Status sub-nav label -- same join inviteAcceptanceReport
  // itself does, computed once here off the already-loaded pendingInvites/profiles/lastLogins
  // rather than a second ad-hoc pass, so the label can never disagree with what the tab shows.
  const inviteReport = useMemo(() => inviteAcceptanceReport({ pendingInvites, profiles, lastLogins }),
    [pendingInvites, profiles, lastLogins]);
  const staleInviteCount = inviteReport.counts.stale;
  const REPORTS_SECTIONS_FULL = [
    { id: 'snapshot', label: 'Snapshot' },
    { id: 'eligibility', label: 'Eligibility' },
    // Relabeled from "Utilization" (owner ask, 2026-12-07: a "super professional looking" balances
    // report, pullable for any scope) -- the section id/state key stays 'utilization' (nothing
    // else in this file keyed off the label text), only the tab label and on-screen title changed.
    { id: 'utilization', label: 'Balances Report' },
    // PTO Summary (backlog item, re-measured + built 2026-12-08 -- see
    // memory/finding-pto-comprehensive-report-2026-12-08.md). The one screen that rolls balances
    // + YTD usage + upcoming + denials + at-risk-of-forfeiture together for the current scope;
    // every other number here is still computed by Balances Report/Detail's own engine functions.
    { id: 'comprehensive', label: 'PTO Summary' },
    // At-Risk of Forfeiture (Rowan's reports-scoping pass, owner-approved 2026-12-13) -- promoted
    // out of Balances Report's own collapsed banner into its own scope-tiered report (see
    // AdminAtRiskTab below). No live count in the tab label, same convention its scope-tiered
    // siblings (Snapshot/Eligibility/Balances Report/PTO Summary/Detail) already follow -- those
    // only ever show a count once a scope is actually chosen, never in the sub-nav itself.
    { id: 'atrisk', label: 'At Risk of Forfeiture' },
    { id: 'detail', label: 'Detail' },
    // Approvals (owner, 2027-01-01) -- every approval with who approved it. Built on the admin-only log, so admins only.
    { id: 'approvals', label: 'Approvals' },
    // Manager Response-Time (same 2026-12-13 pass) -- time-to-decision per approver.
    { id: 'responsetime', label: 'Manager Response Time' },
    // Overlapping Absences (owner-approved 2026-12-13, after reviewing the plan -- the cheap
    // "flag 2+ people out at one store/day" version; see overlappingAbsencesReport()'s own header
    // comment in engine/time-off.js for why it's named this and not "Coverage Gaps").
    { id: 'coverage', label: 'Overlapping Absences' },
    // Approval Flow (owner ask, 2026-12-30) -- who approves each person's requests, by group. Admins only.
    { id: 'approvalflow', label: 'Approval Flow' },
    { id: 'denials', label: deniedCount ? `Denied Requests · ${deniedCount}` : 'Denied Requests' },
    { id: 'sync', label: exceptionCount ? `Sync Exceptions · ${exceptionCount}` : 'Sync Exceptions' },
    // Invite Status (owner ask, 2026-12-07, built 2026-12-12) -- who's been invited, who's
    // accepted, who's overdue. Label flags a live stale-invite count the same way Denied
    // Requests/Sync Exceptions already flag theirs, so there's a reason to open the tab without
    // having to check it "just in case."
    { id: 'invites', label: staleInviteCount ? `Invite Status · ${staleInviteCount}` : 'Invite Status' },
    // Payroll Entry List (owner ask, 2026-12-07, built 2026-12-12) -- the per-pay-period
    // approved-request list Molly keys into LifeLenz by hand.
    { id: 'payroll', label: 'Payroll Entry List' },
    { id: 'audit', label: 'Audit Log' },
    // Admin Actions (same 2026-12-13 pass) -- admin-initiated-only filter over the same audit log,
    // scoped by location tier + date range (unlike Audit Log above, which is deliberately
    // unscoped -- see that tab's own header comment on why).
    { id: 'adminactions', label: 'Admin Actions' },
  ];
  // Scoped (non-full-admin) viewer: only the three "nothing more" sections -- see
  // SCOPED_REPORT_SECTION_IDS' own header comment above for exactly why each excluded section
  // stays admin-only.
  const REPORTS_SECTIONS = allowedSections ? REPORTS_SECTIONS_FULL.filter(s => allowedSections.has(s.id)) : REPORTS_SECTIONS_FULL;
  // A scoped viewer could only land on a non-allowed section via a stale jumpTo (guarded above)
  // or this component re-rendering with a scopeLock it didn't have a moment ago (never happens in
  // practice -- scopeLock is derived from the signed-in viewer's own role, which doesn't change
  // mid-session) -- but falling back to the first allowed section rather than rendering nothing is
  // the safer failure mode either way.
  useEffect(() => { if (allowedSections && !allowedSections.has(section)) setSection('utilization'); }, [allowedSections, section]);

  function pickTier(nextTier) {
    if (scopeLock) return; // locked -- a scoped viewer never widens past their own group
    setTier(nextTier);
    setChanging(false);
    const next = reportsTierScope(nextTier, { me, tree: locTree(), roster });
    setScopeValue(next.scopeValue);
    setIndividualPersonId(next.individualPersonId);
  }

  // The secondary "change →" picker's own option list for the CURRENT tier -- a plain <select>,
  // per this component's own header comment on why that beats wiring LocationSelector's
  // progressive mode for a single flat list.
  const changeOptions = tier === 'organization' ? [{ id: '__all__', label: 'All (combined)' }, ...locTree().states.map(s => ({ id: s.id, label: _ORG_LABEL[s.id] || s.id }))]
    : tier === 'operator' ? Object.keys(operatorGroups()).sort().map(name => ({ id: name, label: name }))
    : tier === 'do' ? Object.keys(doGroups()).sort().map(name => ({ id: name, label: name }))
    : tier === 'om' ? Object.keys(omGroups()).sort().map(name => ({ id: name, label: name }))
    : tier === 'patch' ? locTree().patches.map(p => ({ id: p.id, label: p.label }))
    : tier === 'location' ? locTree().locs.map(l => ({ id: l, label: storeLabelOf(l) }))
    : tier === 'individual' ? roster.filter(r => r.personId).slice().sort((a, b) => a.name.localeCompare(b.name)).map(r => ({ id: r.personId, label: r.name }))
    : [];
  // Only filter once a list is actually long enough to need it -- a 2-3 entry Organization/DO
  // picker doesn't need a search box cluttering it, same "don't build the affordance before the
  // list is long enough to need it" judgment this file already applies elsewhere.
  const filteredChangeOptions = changeSearch.trim()
    ? changeOptions.filter(o => o.label.toLowerCase().includes(changeSearch.trim().toLowerCase()))
    : changeOptions;

  function applyChange(id) {
    if (scopeLock) return; // locked -- see pickTier's own guard just above
    setChanging(false);
    if (!id) return;
    if (tier === 'organization') setScopeValue(id === '__all__' ? { level: 'all', id: null } : { level: 'state', id });
    else if (tier === 'operator') setScopeValue({ level: 'operator', id });
    else if (tier === 'do') setScopeValue({ level: 'do', id });
    else if (tier === 'om') setScopeValue({ level: 'om', id });
    else if (tier === 'patch') setScopeValue({ level: 'patch', id });
    else if (tier === 'location') setScopeValue({ level: 'store', id });
    else if (tier === 'individual') setIndividualPersonId(id);
  }

  const scopeLocs = useMemo(() => _reportsScopeLocs(scopeValue), [scopeValue]);
  // Balances of office and above-store people (supervisors, office staff, admins) are filed under
  // the office location, which isn't a store, so a store-list scope dropped them (owner, 2026-12-19:
  // "if the 3 of us have time off grants, why are they not showing in reports"). The whole
  // organization, and Oklahoma where the office sits, include it.
  const balanceScopeLocs = useMemo(() => {
    const officeIn = !scopeValue || scopeValue.level === 'all' || (scopeValue.level === 'state' && scopeValue.id === 'OK');
    return officeIn && scopeLocs ? [...scopeLocs, OFFICE_LOC] : scopeLocs;
  }, [scopeLocs, scopeValue]);
  const report = useMemo(() => timeOffUtilizationReport({
    balances: allBalances, policies, year, scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null,
  }), [allBalances, policies, year, balanceScopeLocs, individualPersonId]);

  // PTO Summary report (backlog item, built 2026-12-08 -- see
  // memory/finding-pto-comprehensive-report-2026-12-08.md). Needs no audit log (upcoming/denied
  // are a plain status+date filter over `requests`, same as Detail's own join does when no log
  // has loaded yet), so unlike detailReport below it's cheap to compute unconditionally rather
  // than gating on `section === 'comprehensive'`.
  const comprehensiveReport = useMemo(() => timeOffComprehensiveReport({
    balances: allBalances, policies, requests, year, scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null,
  }), [allBalances, policies, requests, year, balanceScopeLocs, individualPersonId]);

  // Detail report (owner ask, 2026-12-07: per-individual, per-request detail with requested/
  // decided dates and who decided/cancelled) -- audit log loaded only once the Detail tab is
  // actually opened (same lazy-load-on-first-view convention AdminDenialsTab's own effect uses),
  // not eagerly for every Reports session. Unfiltered by status here -- that's each report's own
  // onscreen choice (AdminDetailReportTab); this feeds the shared scope card's "N requests" count,
  // which describes the SCOPE, not whichever status filter happens to be selected right now.
  // Manager Response Time (2026-12-13 pass) reads the SAME copy -- it needs the identical
  // decidedByActorId join Detail's own timeOffDetailReport() produces, so it shares this load
  // rather than fetching a second copy of the same rows.
  const [detailAuditLog, setDetailAuditLog] = useState([]);
  const [loadingDetailLog, setLoadingDetailLog] = useState(true);
  useEffect(() => {
    if (section !== 'detail' && section !== 'responsetime') return;
    let alive = true;
    setLoadingDetailLog(true);
    loadTimeOffDecisionLog().then(rows => { if (alive) { setDetailAuditLog(rows || []); setLoadingDetailLog(false); } });
    return () => { alive = false; };
  }, [section]);
  const detailReport = useMemo(() => timeOffDetailReport({
    requests, auditLog: detailAuditLog, scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null,
  }), [requests, detailAuditLog, balanceScopeLocs, individualPersonId]);

  const scopeLabel = _reportsScopeLabel(scopeValue, individualPersonId, nameOf);
  // A plain noun phrase for the at-risk banner's sentence ("N people in <noun> are at risk…") --
  // kept separate from scopeLabel (the "Viewing: <label>" line's own tier-prefixed form) rather
  // than regex-stripping that prefix back off, which would be fragile the moment the label text
  // changes.
  const scopeNoun = individualPersonId ? 'this person'
    : scopeValue.level === 'all' ? 'the organization'
    : scopeValue.level === 'state' ? (_ORG_LABEL[scopeValue.id] || scopeValue.id)
    : scopeValue.level === 'operator' ? (scopeValue.id ? `the ${scopeValue.id} operator group` : 'this scope')
    : scopeValue.level === 'do' ? (scopeValue.id ? `${scopeValue.id}'s DO district` : 'this scope')
    : scopeValue.level === 'om' ? (scopeValue.id ? `${scopeValue.id}'s OM district` : 'this scope')
    : scopeValue.level === 'patch' ? `the ${(locTree().patches.find(p => p.id === scopeValue.id) || {}).label || scopeValue.id} patch`
    : scopeValue.level === 'store' ? sName(scopeValue.id)
    : 'this scope';

  function doExportCsv() {
    const { headers, rows } = timeOffReportCsvRows(report, { nameOf, storeLabelOf, includeAllEmployees: true, generatedAt: new Date().toLocaleString() });
    exportReportCSV({ filename: `time-off-utilization_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`, headers, rows });
  }

  // "⬇ PDF" (owner ask, 2026-12-07, "follow up on pdf reports") -- this report only ever had a
  // CSV export; reuses the same shared exportReportPDF() (report-export.js, jsPDF+autoTable) and
  // the SAME {headers, rows} this report already builds for CSV, so the two exports can never
  // disagree. Same busy-state convention as ReportShell.js's own PDF button (pdfStatus/"Generating
  // PDF…"/disabled) -- jsPDF loads lazily and a real "All Stores" export can take a beat.
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = timeOffReportCsvRows(report, { nameOf, storeLabelOf, includeAllEmployees: true, generatedAt });
      await exportReportPDF({
        filename: `time-off-utilization_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`,
        title: 'Time Off Utilization', subtitle: `${scopeLabel} · FY${year} · Generated ${generatedAt}`, headers, rows,
      });
    } finally {
      setPdfStatus('idle');
    }
  }

  // Balances Report detail export (owner ask, 2026-12-07: "super professional looking" balances
  // report, pullable for any scope -- granted/carried-in/used/adjusted/available, both buckets).
  // A SECOND, separate export from the Summary pair above -- timeOffBalanceDetailRows() has its
  // own real 8-column shape (vs. the Summary's 5-column, text-dense "Vacation: 10"/"2 used / 8
  // avail" convention), so the two are kept as distinct files rather than forced into one table
  // with a column count that changes mid-export. Same shared exportReportCSV/exportReportPDF
  // utilities, same busy-state convention, its own pdfStatus so the two PDF buttons never fight
  // over one spinner.
  function doExportBalanceDetailCsv() {
    const { headers, rows } = timeOffBalanceDetailRows(report, {
      nameOf, storeLabelOf, generatedAt: new Date().toLocaleString(),
      jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
      requests, year,
    });
    exportReportCSV({ filename: `time-off-balances-detail_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`, headers, rows });
  }
  const [detailPdfStatus, setDetailPdfStatus] = useState('idle');
  async function doExportBalanceDetailPdf() {
    setDetailPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = timeOffBalanceDetailRows(report, {
        nameOf, storeLabelOf, generatedAt,
        jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
        requests, year,
      });
      await exportReportPDF({
        filename: `time-off-balances-detail_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`,
        title: 'Time Off Balances Report', subtitle: `${scopeLabel} · FY${year} · Generated ${generatedAt}`, headers, rows,
      });
    } finally {
      setDetailPdfStatus('idle');
    }
  }

  const carryoverNote = report.carryoverRule === 'unlimited_carryover' ? null
    : report.carryoverRule === 'capped_carryover'
      ? `Carryover is capped at ${report.carryoverCapDays ?? '—'} day${report.carryoverCapDays === 1 ? '' : 's'} -- anything over that is forfeited when the year resets Jan 1.`
      : 'Carryover is use-it-or-lose-it -- any unused balance is forfeited when the year resets Jan 1.';

  // Shared scope card (owner ask, 2026-12-07: "all reports should be scoped or scopable to user
  // defined locations... need to be able to select multiple locations as well") -- rendered once
  // for every report tab that honors scope (Utilization and Detail so far), rather than once per
  // tab, so scope/tier state is a single source of truth and a future report only has to read
  // scopeLocs/scopePersonId, not rebuild a picker. `scopeCountLabel` is each section's own
  // "N of what" phrase, since Utilization counts people and Detail counts requests.
  const scopeCountLabel = section === 'detail'
    ? `${detailReport.count} request${detailReport.count === 1 ? '' : 's'}`
    : section === 'comprehensive'
    ? `${comprehensiveReport.peopleCount} ${comprehensiveReport.peopleCount === 1 ? 'person' : 'people'} · FY${year}`
    : section === 'eligibility'
    ? `${roster.filter(r => individualPersonId ? r.personId === individualPersonId : (scopeLocs == null || (r.loc && scopeLocs.includes(unpadLoc(r.loc))))).length} on roster`
    : `${report.peopleCount} ${report.peopleCount === 1 ? 'person' : 'people'} · FY${year}`;
  // Locked scope card (scopeLock set) -- no CapsuleToggle, no "change →": a scoped AS/OM/DO sees
  // exactly their own group, stated plainly, with no affordance to widen it. The empty-group case
  // (own.patch/om/do resolved to null -- scopedReportsLock() can't tell "not assigned yet" from
  // "assigned, zero stores" without a live lookup, so TimeOffPanel's own scopedReportsAccess gate
  // already keeps this component from ever mounting with a null id -- see that gate's own
  // comment) is handled defensively here anyway, never silently rendering a blank report.
  const scopeCard = scopeLock
    ? card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, 'Scope'),
        div({ style: { fontSize: 12.5, color: 'var(--text2)' } }, `Viewing: ${scopeLabel} · ${scopeCountLabel}`),
        scopeLock.scopeValue.id == null
          ? div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
              'You haven’t been assigned to a group yet -- ask a Time Off Admin to assign one in Settings > Org Chart.')
          : div({ style: { fontSize: 11, color: 'var(--text3)' } },
              'Reports are scoped to your own group. Contact a Time Off Admin for a wider view.'),
      ))
    : card(div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Scope'),
      h(CapsuleToggle, { options: REPORT_TIERS, value: tier, onChange: pickTier }),
      viewOnly && div({ 'data-reports-view-only': '', style: { fontSize: 11.5, color: 'var(--text3)' } }, 'View only. Reports cover the stores you oversee, and people appear once they have joined Time Off.'),
      div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--text3)' } },
        span(null, `Viewing: ${scopeLabel} · ${scopeCountLabel}`),
        tier !== 'custom' && !changing && btn({
          onClick: () => setChanging(true), type: 'button',
          style: { background: 'none', border: 'none', color: 'var(--accent,#f5bc00)', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 },
        }, phLabel('arrow-right', 'change', { trailing: true })),
      ),
      // Custom tier (owner ask, 2026-12-07) is "build an arbitrary list", not "pick one named
      // instance" -- so it gets the SAME always-visible multi:true LocationSelector picker
      // Users & Balances already uses, not the single-choice "change →" dropdown every other
      // tier uses. scopeValue is already {level:'multi', ids:[...]} (reportsTierScope's default
      // for this tier), so setScopeValue is a drop-in onChange.
      tier === 'custom' && h(LocationSelector, {
        stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
        mode: 'full', variant: 'checklist', multi: true, value: scopeValue, onChange: setScopeValue,
      }),
      tier !== 'custom' && changing && div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        // Search box (owner ask, 2026-12-06) -- only once a tier's own instance list is long
        // enough to actually need narrowing down; a tiny Organization/DO list doesn't.
        changeOptions.length > 6 && h(SearchInput, {
          type: 'text', placeholder: `Search ${tier}…`, value: changeSearch, onChange: e => setChangeSearch(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5, width: 160 },
        }),
        h('select', {
          value: '', onChange: e => applyChange(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' },
        },
          h('option', { value: '' }, `— choose a different ${tier}…`),
          filteredChangeOptions.map(o => h('option', { key: o.id, value: o.id }, o.label))),
        changeSearch.trim() && !filteredChangeOptions.length && span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'No matches.'),
        btn({ onClick: () => { setChanging(false); setChangeSearch(''); }, type: 'button', style: { background: 'none', border: 'none', color: 'var(--text3)', fontSize: 12, cursor: 'pointer' } }, 'Cancel')),
    ));
  const scopeStructureCard = !individualPersonId && scopeLocs != null && h(ScopeStructureCard, { scopeLocs, roster, tier });

  // Balances Report on-screen detail (owner ask, 2026-12-07) -- same grouping/sort/subtotal logic
  // timeOffBalanceDetailRows() uses for the export, so the screen and the downloaded file always
  // agree. Grouped by store, each group's people A-Z, store groups A-Z (district/patch last); a
  // per-store SUBTOTAL only when the scope actually spans more than one store.
  const balanceDetailGroups = useMemo(() => {
    const groups = new Map();
    for (const p of report.byPerson) {
      const key = p.loc || '__district';
      if (!groups.has(key)) groups.set(key, { loc: p.loc, people: [] });
      groups.get(key).people.push(p);
    }
    const ordered = [...groups.values()].sort((a, b) =>
      (a.loc ? storeLabelOf(a.loc) : '￿').localeCompare(b.loc ? storeLabelOf(b.loc) : '￿'));
    for (const g of ordered) g.people.sort((a, b) => nameOf(a.personId).localeCompare(nameOf(b.personId)));
    return ordered;
  }, [report.byPerson]);
  const showStoreSubtotals = report.byStore.length > 1;
  const storeAggByLoc = useMemo(() => new Map(report.byStore.map(g => [g.loc || '__district', g])), [report.byStore]);
  const generatedOn = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const BAL_DETAIL_COLS = '1.5fr 1.1fr .65fr .65fr .75fr .65fr .75fr .8fr';

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    h(PinnedHead, { sub: true, style: SUB_HEAD, lead: div({ style: { paddingBottom: 10 } }, h(Eyebrow, null, 'Admin'), h(PageTitle, null, 'Reports')) },
      h(UnderlineTabs, { tabs: REPORTS_SECTIONS, value: section, onChange: setSection })),
    (section === 'utilization' || section === 'comprehensive' || section === 'atrisk') && div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h('label', { htmlFor: 'timeoff-report-year', style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Year'),
      h('select', { id: 'timeoff-report-year', 'data-report-year': true, value: year, onChange: e => setYear(Number(e.target.value)),
        style: { fontSize: 12, padding: '5px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } },
        yearOptions.map(y => h('option', { key: y, value: y }, String(y))))),
    (section === 'utilization' || section === 'detail' || section === 'snapshot' || section === 'eligibility' || section === 'comprehensive' || section === 'atrisk' || section === 'responsetime' || section === 'adminactions' || section === 'coverage' || section === 'approvalflow' || section === 'approvals') && scopeCard,
    (section === 'utilization' || section === 'detail' || section === 'snapshot' || section === 'eligibility' || section === 'comprehensive' || section === 'atrisk' || section === 'responsetime' || section === 'adminactions' || section === 'coverage' || section === 'approvalflow' || section === 'approvals') && scopeStructureCard,
    section === 'snapshot' && h(AdminSnapshotTab, {
      requests, balances: allBalances, policies, roster,
      scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null,
      scopeLabel, onOpenPerson,
    }),
    section === 'eligibility' && h(AdminEligibilityTab, {
      roster, balances: allBalances, policies, hireDates, profileRosterDates, onChanged, benefitTiers,
      scopeLocs: individualPersonId ? null : scopeLocs, scopePersonId: individualPersonId || null,
      scopeLabel, onOpenPerson,
    }),
    section === 'comprehensive' && h(AdminComprehensiveReportTab, {
      report: comprehensiveReport, nameOf, storeLabelOf, scopeLabel, year, carryoverNote, onOpenPerson,
      jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
    }),
    section === 'atrisk' && h(AdminAtRiskTab, {
      report, nameOf, storeLabelOf, scopeLabel, scopeNoun, carryoverNote, year, onOpenPerson,
      jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
    }),
    section === 'responsetime' && h(AdminResponseTimeTab, {
      requests, auditLog: detailAuditLog, loadingLog: loadingDetailLog, nameOf,
      jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
      scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null, scopeLabel,
    }),
    section === 'approvals' && h(React.Suspense, { fallback: div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…') },
      h(LazyApprovals, {
        requests, nameOf, storeOf: storeOrAbove, typeOf: b => BUCKET_LABEL[b] || b, colorOf: bucketColorOf, rangeOf: fmtSpan, dateOf: fmtDate, onOpenPerson,
        scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null, scopeLabel,
      })),
    section === 'approvalflow' && h(React.Suspense, { fallback: div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…') },
      h(LazyApprovalFlow, {
        profiles, routing, staffAssignments, tempCoverage, patchByLoc: _patchByLoc, approverNames, superAdminIds,
        scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null, scopeLabel, onOpenPerson,
      })),
    section === 'coverage' && h(AdminCoverageRiskTab, {
      requests, nameOf, storeLabelOf,
      scopeLocs: individualPersonId ? null : scopeLocs, scopePersonId: individualPersonId || null, scopeLabel,
      isIndividualTier: !!individualPersonId,
    }),
    section === 'utilization' && div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      // Clean header naming the scope and date/year (owner ask, 2026-12-07) -- the same scopeLabel
      // the scope card above already computes, so this can never disagree with "Viewing: …".
      div(null, h(Eyebrow, null, 'Balance reporting · any scope'), h(PageTitle, null, 'Balances Report'),
        div({ style: { fontSize: 12, color: 'var(--text3)', marginTop: 2 } }, `${scopeLabel} · FY${year} · As of ${generatedOn}`)),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')),
        // Balance Detail export (owner ask, 2026-12-07) -- the full granted/carried-in/used/
        // adjusted/available breakdown, both buckets, per person -- a separate, wider file from
        // the Summary export above (see timeOffBalanceDetailRows' own header comment for why).
        btn({ onClick: doExportBalanceDetailCsv, title: 'Full per-person breakdown: granted, carried-in, used, adjusted, available -- Vacation, PTO and Holiday',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--accent,#f5bc00)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Balance Detail (CSV)')),
        btn({ onClick: doExportBalanceDetailPdf, disabled: detailPdfStatus === 'busy', title: 'Full per-person breakdown: granted, carried-in, used, adjusted, available -- Vacation, PTO and Holiday',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--accent,#f5bc00)', background: 'transparent', color: 'var(--text)', cursor: detailPdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: detailPdfStatus === 'busy' ? .6 : 1 } },
          detailPdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'Balance Detail (PDF)')))),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days granted'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalGrantedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days used'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalUsedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Utilization %'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.utilizationPct == null ? '—' : (report.utilizationPct * 100).toFixed(1) + '%'))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'At risk of forfeiture'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, report.atRiskCount))),
    ),
    // Vacation/PTO breakdown (owner ask, 2026-12-07: "make sure it distinguishes vacation from
    // pto... use a table if it helps") -- the 4 KPI tiles above stay exactly as they were (every
    // existing render test asserts their text is present); this is purely additive, splitting the
    // same totals those tiles already show into their two real buckets, in the same house
    // card-table-with-header-row style every other list in this file uses (Users & Balances,
    // Eligibility Worksheet), not a literal HTML <table> -- consistent with the rest of the app.
    card(div(null,
      div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, 'Vacation, PTO and Holiday'),
      div({ style: {
        display: 'grid', gridTemplateColumns: '1.1fr 1fr 1fr 1fr', gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)',
        fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em',
      } }, span(null, 'Bucket'), span(null, 'Granted'), span(null, 'Used'), span(null, 'Utilization %')),
      [
        { label: 'Vacation', granted: report.vacationGrantedDays, used: report.vacationUsedDays, pct: report.vacationUtilizationPct },
        { label: 'PTO', granted: report.ptoGrantedDays, used: report.ptoUsedDays, pct: report.ptoUtilizationPct },
        { label: 'Holiday', granted: report.holidayGrantedDays || 0, used: report.holidayUsedDays || 0, pct: report.holidayUtilizationPct ?? null },
      ].map((b, idx) => div({ key: b.label, 'data-bucket-summary': b.label, style: {
        display: 'grid', gridTemplateColumns: '1.1fr 1fr 1fr 1fr', gap: 12, alignItems: 'center', padding: '10px 14px',
        borderBottom: idx < 2 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
      } },
        span({ style: { fontSize: 12.5, fontWeight: 700 } }, b.label),
        span({ style: { fontSize: 12.5, fontWeight: 700 } }, b.granted.toFixed(1)),
        span({ style: { fontSize: 12.5, fontWeight: 700 } }, b.used.toFixed(1)),
        span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)' } }, b.pct == null ? '—' : (b.pct * 100).toFixed(1) + '%'),
      )),
    )),
    report.atRiskCount > 0 && Banner({ tone: 'warn' }, div(null,
      `${report.atRiskCount} ${report.atRiskCount === 1 ? 'person' : 'people'} in ${scopeNoun} ` +
      `${report.atRiskCount === 1 ? 'is' : 'are'} at risk of losing unused vacation/PTO days.` + (carryoverNote ? ' ' + carryoverNote : '') + ' ',
      btn({ onClick: () => setShowAtRisk(s => !s), type: 'button',
        style: { background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', color: 'inherit' } },
        showAtRisk ? 'Hide people' : phLabel('arrow-right', 'View people', { trailing: true })))),
    report.atRiskCount > 0 && showAtRisk && card(div(null,
      div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 12.5, borderBottom: '.5px solid var(--bdr)' } }, 'At risk of forfeiture -- who'),
      div({ style: { display: 'flex', flexDirection: 'column' } }, report.atRisk.map((p, idx) =>
        btn({
          key: p.personId, onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button',
          style: {
            display: 'grid', gridTemplateColumns: '1.6fr 1.4fr auto', gap: 12, alignItems: 'center', width: '100%',
            padding: '9px 14px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
            borderBottom: idx < report.atRisk.length - 1 ? '.5px solid var(--bdr)' : 'none',
            cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
          },
        },
          span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(p.personId)),
          span({ style: { fontSize: 12, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.loc ? storeLabelOf(p.loc) : 'District/patch'),
          span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--warn)', whiteSpace: 'nowrap' } }, `${p.atRiskDays.toFixed(1)} day${p.atRiskDays === 1 ? '' : 's'}`),
        )))),
    ),
    card(div(null,
      div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: showAllEmployees ? '.5px solid var(--bdr)' : 'none' } },
        div({ style: { fontWeight: 700, fontSize: 13 } }, `Per-person balance detail · ${report.peopleCount}`),
        btn({ onClick: () => setShowAllEmployees(s => !s), type: 'button',
          style: { background: 'none', border: 'none', padding: 0, fontWeight: 700, fontSize: 12, textDecoration: 'underline', cursor: 'pointer', color: 'var(--accent,#f5bc00)' } },
          showAllEmployees ? 'Hide people' : phLabel('arrow-right', 'View people', { trailing: true }))),
      showAllEmployees && (!report.byPerson.length
        ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No balances on file for this scope.')
        // Full granted/carried-in/used/adjusted/available breakdown, both buckets (owner ask,
        // 2026-12-07: "a tabular per-person breakdown... distinguishes vacation from pto") -- one
        // row per person per bucket, SAME grouping/sort/subtotal logic timeOffBalanceDetailRows()
        // uses for the Balance Detail export, so the screen and the downloaded file always agree.
        // A per-store SUBTOTAL row pair follows each store's people, but only when the scope
        // actually spans more than one store (showStoreSubtotals) -- nothing to subtotal otherwise.
        : div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
          div({ style: {
            display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, padding: '8px 14px',
            borderBottom: '.5px solid var(--bdr)', minWidth: 760, fontSize: 10, fontWeight: 700, color: 'var(--text3)',
            textTransform: 'uppercase', letterSpacing: '.04em',
          } },
            span(null, 'Name'), span(null, 'Store'), span(null, 'Bucket'), span(null, 'Granted'),
            span(null, 'Carried-in'), span(null, 'Used'), span(null, 'Adjusted'), span(null, 'Available')),
          balanceDetailGroups.map(g => {
            const storeLabel = g.loc ? storeLabelOf(g.loc) : 'District/patch';
            const agg = showStoreSubtotals ? storeAggByLoc.get(g.loc || '__district') : null;
            return h(React.Fragment, { key: g.loc || '__district' },
              g.people.map((p, idx) => h(React.Fragment, { key: p.personId },
                btn({
                  onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button',
                  style: {
                    display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                    padding: '7px 14px 2px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
                    cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
                  },
                },
                  span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(p.personId)),
                  span({ style: { fontSize: 12, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, storeLabel),
                  span({ style: { fontSize: 11.5, color: 'var(--text2)' } }, 'Vacation'),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.vacationGrantedRaw.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.vacationCarriedIn.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.vacationUsed.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.vacationAdjusted.toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 700, color: p.vacationAvailable > 0 ? 'var(--text)' : 'var(--text3)' } }, p.vacationAvailable.toFixed(1))),
                btn({
                  onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button',
                  style: {
                    display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                    padding: '2px 14px 2px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
                    cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
                  },
                },
                  span(null), span(null),
                  span({ style: { fontSize: 11.5, color: 'var(--text2)' } }, 'PTO'),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.ptoGrantedRaw.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.ptoCarriedIn.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.ptoUsed.toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, p.ptoAdjusted.toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 700, color: p.ptoAvailable > 0 ? 'var(--text)' : 'var(--text3)' } }, p.ptoAvailable.toFixed(1))),
                btn({
                  onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button', 'data-holiday-row': p.personId,
                  style: {
                    display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                    padding: '2px 14px 7px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
                    borderBottom: (idx < g.people.length - 1 || agg) ? '.5px solid var(--bdr)' : 'none',
                    cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
                  },
                },
                  span(null), span(null),
                  span({ style: { fontSize: 11.5, color: 'var(--text2)' } }, 'Holiday'),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, (p.holidayGrantedRaw || 0).toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, (p.holidayCarriedIn || 0).toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, (p.holidayUsed || 0).toFixed(1)),
                  span({ style: { fontSize: 12, color: 'var(--text2)' } }, (p.holidayAdjusted || 0).toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 700, color: (p.holidayAvailable || 0) > 0 ? 'var(--text)' : 'var(--text3)' } }, (p.holidayAvailable || 0).toFixed(1))))),
              agg && h(React.Fragment, { key: `${g.loc || '__district'}-subtotal` },
                div({ 'data-subtotal': storeLabel, style: {
                  display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                  padding: '7px 14px 2px', background: 'var(--surf2)',
                } },
                  span({ style: { fontSize: 12, fontWeight: 800 } }, 'Subtotal'),
                  span({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text2)' } }, storeLabel),
                  span({ style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text2)' } }, 'Vacation'),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.vacationGrantedRaw.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.vacationCarriedIn.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.vacationUsed.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.vacationAdjusted.toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 800 } }, (agg.vacationGranted - agg.vacationUsed).toFixed(1))),
                div({ style: {
                  display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                  padding: '2px 14px 2px', background: 'var(--surf2)',
                } },
                  span(null), span(null),
                  span({ style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text2)' } }, 'PTO'),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.ptoGrantedRaw.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.ptoCarriedIn.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.ptoUsed.toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, agg.ptoAdjusted.toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 800 } }, (agg.ptoGranted - agg.ptoUsed).toFixed(1))),
                div({ style: {
                  display: 'grid', gridTemplateColumns: BAL_DETAIL_COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 760,
                  padding: '2px 14px 7px', background: 'var(--surf2)', borderBottom: '.5px solid var(--bdr)',
                } },
                  span(null), span(null),
                  span({ style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text2)' } }, 'Holiday'),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, (agg.holidayGrantedRaw || 0).toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, (agg.holidayCarriedIn || 0).toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, (agg.holidayUsed || 0).toFixed(1)),
                  span({ style: { fontSize: 12, fontWeight: 700 } }, (agg.holidayAdjusted || 0).toFixed(1)),
                  span({ style: { fontSize: 12.5, fontWeight: 800 } }, ((agg.holidayGranted || 0) - (agg.holidayUsed || 0)).toFixed(1)))));
          }))),
    )),
    card(div(null,
      div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, 'Utilization by store'),
      !report.byStore.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No balances on file for this scope.')
        : div({ style: { display: 'flex', flexDirection: 'column', gap: 0 } }, report.byStore.map((g, idx) =>
          div({ key: g.loc || 'district', style: {
            display: 'grid', gridTemplateColumns: '1.4fr 2fr auto', gap: 12, alignItems: 'center', padding: '10px 14px',
            borderBottom: idx < report.byStore.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
          } },
            span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              g.loc ? sName(g.loc) : 'District/patch'),
            div({ style: { height: 8, borderRadius: 4, background: 'var(--surf3)', overflow: 'hidden', width: '100%' } },
              div({ style: { height: '100%', width: `${Math.min(100, Math.max(0, (g.utilizationPct || 0) * 100))}%`, background: 'var(--accent,#f5bc00)', borderRadius: 4 } })),
            span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)', textAlign: 'right', whiteSpace: 'nowrap' } },
              g.utilizationPct == null ? '—' : `${(g.utilizationPct * 100).toFixed(0)}% · ${g.peopleCount} ${g.peopleCount === 1 ? 'person' : 'people'}`),
          ))),
    )),
    ),
    section === 'detail' && h(AdminDetailReportTab, {
      requests, auditLog: detailAuditLog, loadingLog: loadingDetailLog, nameOf, storeLabelOf,
      jobTitleCodeByPersonId: jtJobTitleCodeByPersonId, jobCodeTable: jtJobCodeTable, roleByPersonId: jtRoleByPersonId,
      scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null,
      scopeLabel, onOpenPerson,
    }),
    section === 'denials' && h(AdminDenialsTab, { requests, roster, nameOf, policies, onChanged, onOpenPerson }),
    section === 'sync' && h(AdminSyncTab, { roster, accountStatus, dismissals, identityLinks, statusChanges, onChanged, onOpenPerson, profiles, pendingInvites, lifelenzRoster, benefitTiers }),
    section === 'invites' && h(AdminInviteStatusTab, { report: inviteReport, onOpenPerson, canRemove: ['admin', 'owner'].includes(me?.role), onChanged, canReinvite: !scopeLock && !viewOnly, pendingInvites }),
    section === 'payroll' && h(AdminPayrollEntryTab, { requests, nameOf, storeLabelOf, policies, profileRosterDates, benefitTiers, roster }),
    section === 'audit' && h(AdminAuditLogTab, { roster, nameOf, storeLabelOf, onOpenPerson }),
    section === 'adminactions' && h(AdminActionAuditTab, {
      requests, roster, nameOf, storeLabelOf, onOpenPerson,
      scopeLocs: individualPersonId ? null : balanceScopeLocs, scopePersonId: individualPersonId || null, scopeLabel,
    }),
  );
}

// At-Risk-of-Forfeiture report (item 2, Rowan's reports-scoping pass, owner-approved
// 2026-12-13) -- standalone promotion of the collapsed banner + "View people" toggle that has
// lived inside Balances Report since 2026-12-07 (report.atRisk/atRiskCount/carryoverRule/
// carryoverCapDays, all computed by timeOffUtilizationReport() -- see that function's own header
// comment, engine/time-off.js, for the real forfeiture math). Near-zero new logic here, per the
// dispatch's own framing: this component is presentation + export only, reusing the exact same
// `report` AdminReportsTab already computes for Balances Report, scoped the same way (shared
// scope card) -- the two tabs can never disagree on who is at risk.
function AdminAtRiskTab({ report, nameOf, storeLabelOf, scopeLabel, scopeNoun, carryoverNote, year, onOpenPerson, jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null }) {
  const generatedOn = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const fileBase = `time-off-at-risk_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;
  function jobTitleFor(personId) {
    return resolveJobTitleDisplay({ jobTitleCode: jobTitleCodeByPersonId?.get(personId), jobCodeTable, role: roleByPersonId?.get(personId) });
  }
  function doExportCsv() {
    const { headers, rows } = timeOffAtRiskReportCsvRows(report, { nameOf, storeLabelOf, generatedAt: new Date().toLocaleString(), jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = timeOffAtRiskReportCsvRows(report, { nameOf, storeLabelOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      await exportReportPDF({
        filename: fileBase, title: 'At Risk of Forfeiture', subtitle: `${scopeLabel} · FY${year} · Generated ${generatedAt}`, headers, rows,
      });
    } finally {
      setPdfStatus('idle');
    }
  }
  const totalAtRiskDays = report.atRisk.reduce((s, p) => s + p.atRiskDays, 0);

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Forfeiture risk · any scope'), h(PageTitle, null, 'At Risk of Forfeiture'),
        div({ style: { fontSize: 12, color: 'var(--text3)', marginTop: 2 } }, `${scopeLabel} · FY${year} · As of ${generatedOn}`)),
      !!report.atRiskCount && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'People at risk'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, report.atRiskCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Total days at risk'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, totalAtRiskDays.toFixed(1)))),
    ),
    carryoverNote && Banner({ tone: report.atRiskCount ? 'warn' : 'info' }, carryoverNote),
    !report.atRiskCount
      ? card(div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
          `Nobody in ${scopeNoun} is at risk of losing time off right now.`))
      : card(div(null,
          div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 12.5, borderBottom: '.5px solid var(--bdr)' } },
            `Who -- ${report.atRiskCount} ${report.atRiskCount === 1 ? 'person' : 'people'}`),
          div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            div({ style: { display: 'flex', flexDirection: 'column', minWidth: 720 } }, report.atRisk.map((p, idx) => {
              const { jtc, jobTitle } = jobTitleFor(p.personId);
              return btn({
                key: p.personId, onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button',
                style: {
                  display: 'grid', gridTemplateColumns: '1.4fr 1.1fr auto .6fr 1fr', gap: 12, alignItems: 'center', width: '100%',
                  padding: '9px 14px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
                  borderBottom: idx < report.atRisk.length - 1 ? '.5px solid var(--bdr)' : 'none',
                  cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
                },
              },
                span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(p.personId)),
                span({ style: { fontSize: 12, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.loc ? storeLabelOf(p.loc) : 'District/patch'),
                span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--warn)', whiteSpace: 'nowrap' } }, `${p.atRiskDays.toFixed(1)} day${p.atRiskDays === 1 ? '' : 's'}`),
                span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, jtc || '—'),
                span({ style: { fontSize: 12, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitle || '—'),
              );
            }))))),
  );
}

const _DETAIL_STATUS_OPTIONS = [
  { id: 'pending', label: 'Pending', tone: 'warn' },
  { id: 'approved', label: 'Approved', tone: 'good' },
  { id: 'denied', label: 'Denied', tone: 'crit' },
  { id: 'cancelled', label: 'Cancelled', tone: 'muted' },
];

// Time Off Detail report (owner ask, 2026-12-07: "create a report that goes into detail by scope
// of days off by individual with date as well... could include columns for requested date,
// approved date as well... select pending, denied (with reason), approved and canceled (noting
// who canceled it, user or someone else)... Add current date and time to report pull as well for
// records"). Scope (scopeLocs/scopePersonId/scopeLabel) comes from AdminReportsTab's shared scope
// card, same source Utilization reads -- this tab adds its own status-filter chips on top. The
// audit log is loaded ONCE by the parent the first time this tab opens (`auditLog`/`loadingLog`
// props) rather than re-fetched here, since AdminDenialsTab's identical load would otherwise run
// a second time for the exact same rows.
const _DETAIL_VIEW_MODES = [
  { id: 'table', label: 'Table' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'combo', label: 'Combo' },
];

// Bespoke print HTML for the calendar-grid view (owner ask, 2026-12-07: "a calendar report with
// options to print tabular or calendar grid, or maybe a combo"). Hardcoded inline styling, same
// convention report-export.js's own printReportHTML/buildPrintHTML already use -- the print
// iframe is a fresh document with none of the live app's CSS custom properties available (see
// src/utils/print-html.js's own header). `month` is a teamCalendarMonth() result; escaping
// matches report-export.js's own `_esc` pattern since this builds raw HTML from live data.
function _escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// The print page has no theme colors, so the type colors are spelled out (Vacation darkened to read on white paper).
const _PRINT_BUCKET = { vacation: '#C2410C', pto: '#15803D', holiday: '#7C3AED', unpaid: '#555555' };
function _calendarGridHTML(month, monthLabel, nameOf, storeLabelOf) {
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const cellsHtml = [];
  for (let i = 0; i < month.firstDOW; i++) cellsHtml.push('<td style="border:1px solid #ddd;padding:6px"></td>');
  for (const cell of month.cells) {
    // Store listed alongside each name (owner ask, 2026-12-08) -- same reasoning as the on-screen
    // calendar cell just above: a multi-store scope needs to say WHICH store, in print too.
    const names = cell.people.map(p => `<div style="color:${_PRINT_BUCKET[p.bucket] || '#555'};font-weight:700">${p.status === 'pending' ? '(waiting) ' : '&#10003; '}` +
      `${_escHtml(`${nameOf(p.personId)}${p.loc && storeLabelOf ? ' (' + storeLabelOf(p.loc) + ')' : ''}`)}</div>`).join('');
    cellsHtml.push(`<td style="border:1px solid #ddd;padding:6px;vertical-align:top">` +
      `<div style="font-weight:700">${cell.day}</div>` +
      (cell.people.length ? `<div style="font-size:9.5px;margin-top:2px">${names}</div>` : '') +
      `</td>`);
  }
  while (cellsHtml.length % 7 !== 0) cellsHtml.push('<td style="border:1px solid #ddd;padding:6px"></td>');
  let bodyRows = '';
  for (let i = 0; i < cellsHtml.length; i += 7) bodyRows += `<tr>${cellsHtml.slice(i, i + 7).join('')}</tr>`;
  const key = ['vacation', 'pto', 'holiday'].map(b => `<span style="color:${_PRINT_BUCKET[b]};font-weight:700">${BUCKET_LABEL[b]}</span>`).join(' &nbsp; ');
  return `<h2 style="font-size:14px;margin:18px 0 6px">${_escHtml(monthLabel)}</h2><p style="font-size:10px;margin:0 0 6px">${key} &nbsp; &#10003; = approved</p>` +
    `<table style="border-collapse:collapse;width:100%;font-size:11px"><thead><tr>${DOW.map(d => `<th style="background:#f5bc00;color:#111;padding:4px;text-align:center">${d}</th>`).join('')}</tr></thead>` +
    `<tbody>${bodyRows}</tbody></table>`;
}

function AdminDetailReportTab({ requests, auditLog, loadingLog, nameOf, storeLabelOf, scopeLocs, scopePersonId, scopeLabel, onOpenPerson, jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null }) {
  function jobTitleFor(personId) {
    return resolveJobTitleDisplay({ jobTitleCode: jobTitleCodeByPersonId?.get(personId), jobCodeTable, role: roleByPersonId?.get(personId) });
  }
  const [statusFilter, setStatusFilter] = useState(_DETAIL_STATUS_OPTIONS.map(o => o.id));
  const toggleStatus = id => setStatusFilter(cur => cur.includes(id) ? cur.filter(s => s !== id) : [...cur, id]);
  // View mode (owner ask, 2026-12-07: "a calendar report with options to print tabular or
  // calendar grid, or maybe a combo as a third option") -- 'table' is the original flat list;
  // 'calendar' is a month grid of who's off (reusing teamCalendarMonth, same engine function
  // TeamCalendarTab and the Snapshot tab already use, not a fourth parallel implementation);
  // 'combo' shows both. Applies to on-screen AND print/PDF alike.
  const [viewMode, setViewMode] = useState('table');
  const today = new Date();
  const [calY, setCalY] = useState(today.getFullYear());
  const [calM, setCalM] = useState(today.getMonth() + 1);

  const report = useMemo(() => timeOffDetailReport({
    requests, auditLog, scopeLocs, scopePersonId,
    statusFilter: statusFilter.length < _DETAIL_STATUS_OPTIONS.length ? statusFilter : null,
  }), [requests, auditLog, scopeLocs, scopePersonId, statusFilter]);

  // teamCalendarMonth() internally keeps only approved/pending occurrences per day (its own
  // long-standing contract) -- exactly right here too: a calendar of "who's off", not a log of
  // every decision, so a denied/cancelled row never shows as if someone were actually away.
  const calMonth = useMemo(() => teamCalendarMonth({ year: calY, month: calM, requests: report.rows, blackouts: [] }), [report.rows, calY, calM]);
  const calMonthLabel = new Date(calY, calM - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  function navCalMonth(delta) {
    let m = calM + delta, y = calY;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    setCalM(m); setCalY(y);
  }

  const bucketLabelOf = b => BUCKET_LABEL[b] || b;
  const [pdfStatus, setPdfStatus] = useState('idle');
  const fileBase = `time-off-detail_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;

  function doExportCsv() {
    const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf, storeLabelOf, bucketLabelOf, generatedAt: new Date().toLocaleString(), jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf, storeLabelOf, bucketLabelOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      await exportReportPDF({ filename: fileBase, title: 'Time Off Detail', subtitle: `${scopeLabel} · Generated ${generatedAt}`, headers, rows });
    } finally {
      setPdfStatus('idle');
    }
  }
  // Print follows whichever view mode is on screen right now -- table prints the flat list
  // (same printReportHTML() every other flat report in this app already uses), calendar prints
  // just the visible month's grid, combo prints both stacked on one document.
  function doPrint() {
    const generatedAt = new Date().toLocaleString();
    const subtitle = `${scopeLabel} · Generated ${generatedAt}`;
    if (viewMode === 'table') {
      const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf, storeLabelOf, bucketLabelOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      printReportHTML({ title: 'Time Off Detail', subtitle, headers, rows });
      return;
    }
    const calHtml = _calendarGridHTML(calMonth, calMonthLabel, nameOf, storeLabelOf);
    let bodyHtml = `<h1 style="font-size:18px;margin:0 0 4px">Time Off Detail</h1><p style="color:#666;font-size:10px;margin:0 0 10px">${_escHtml(subtitle)}</p>${calHtml}`;
    if (viewMode === 'combo') {
      const { headers, rows } = timeOffDetailReportCsvRows(report, { nameOf, storeLabelOf, bucketLabelOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      bodyHtml += `<table style="border-collapse:collapse;width:100%;font-size:10px;margin-top:18px">` +
        `<thead><tr>${headers.map(hd => `<th style="background:#f5bc00;color:#111;padding:5px 8px;text-align:left">${_escHtml(hd)}</th>`).join('')}</tr></thead>` +
        `<tbody>${rows.map(r => `<tr>${r.map(c => `<td style="border:1px solid #ddd;padding:4px 8px">${_escHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    printHtml(`<!DOCTYPE html><html><head><title>Time Off Detail</title><style>body{font-family:Arial,sans-serif;margin:24px;color:#111}@media print{body{margin:10px}}</style></head><body>${bodyHtml}</body></html>`);
  }

  const tableSection = loadingLog ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Loading decision history…')
    : !report.rows.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No requests match this scope and status filter.')
    : card(div({ style: { overflowX: 'auto', overflowY: 'hidden' } }, div({ style: { display: 'flex', flexDirection: 'column', minWidth: 880 } },
      div({ style: { display: 'grid', gridTemplateColumns: '1.1fr .7fr .7fr .7fr 1.1fr .8fr .9fr .6fr .8fr', gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
        ['Name', 'Store', 'Type', 'Status', 'Dates', 'Requested', 'Decided by', 'JTC', 'Job title'].map(t => span({ key: t }, t))),
      report.rows.map((r, idx) => {
        const statusOpt = _DETAIL_STATUS_OPTIONS.find(o => o.id === r.status);
        const decidedByText = r.status === 'cancelled'
          ? (r.cancelledBySelf == null ? '—' : r.cancelledBySelf ? 'Self (employee)' : (r.decidedByActorId ? nameOf(r.decidedByActorId) : 'Someone else'))
          : (r.decidedByActorId ? nameOf(r.decidedByActorId) : '—');
        const { jtc, jobTitle } = jobTitleFor(r.personId);
        return btn({
          key: r.id, onClick: () => onOpenPerson && onOpenPerson(r.personId), type: 'button',
          style: {
            display: 'grid', gridTemplateColumns: '1.1fr .7fr .7fr .7fr 1.1fr .8fr .9fr .6fr .8fr', gap: 10, alignItems: 'center', width: '100%',
            padding: '9px 14px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
            borderBottom: idx < report.rows.length - 1 ? '.5px solid var(--bdr)' : 'none',
            cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
          },
        },
          span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(r.personId)),
          span({ style: { fontSize: 11.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, storeLabelOf(r.loc)),
          span({ style: { fontSize: 11.5, color: 'var(--text2)', whiteSpace: 'nowrap' } }, bucketLabelOf(r.bucket)),
          h(StatusPill, { label: statusOpt?.label || r.status, tone: statusOpt?.tone || 'muted' }),
          span({ style: { fontSize: 11.5, color: 'var(--text2)', whiteSpace: 'nowrap' } }, `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`),
          span({ style: { fontSize: 11, color: 'var(--text3)', whiteSpace: 'nowrap' } }, r.requestedAt ? fmtDate(String(r.requestedAt).slice(0, 10)) : '—'),
          div({ style: { fontSize: 11, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            decidedByText + (r.denyReason ? ` · "${r.denyReason}"` : '')),
          span({ style: { fontSize: 11, color: 'var(--text3)' } }, jtc || '—'),
          span({ style: { fontSize: 11.5, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitle || '—'),
        );
      }))));

  const navBtnStyle = { width: 28, height: 28, borderRadius: 7, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', cursor: 'pointer', fontSize: 13, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 };
  const DOW_1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const calendarSection = card(div({ style: { padding: 18 } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 } },
      btn({ onClick: () => navCalMonth(-1), style: navBtnStyle, 'aria-label': 'Previous month' }, h(Ph, { name: 'caret-left', size: 'md' })),
      div({ style: { fontWeight: 800, fontSize: 14, color: 'var(--text2)' } }, calMonthLabel),
      btn({ onClick: () => navCalMonth(1), style: navBtnStyle, 'aria-label': 'Next month' }, h(Ph, { name: 'caret-right', size: 'md' }))),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4, marginBottom: 4 } },
      DOW_1.map((l, i) => div({ key: i, style: { textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--text3)' } }, l))),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4 } },
      ...Array.from({ length: calMonth.firstDOW }, (_, i) => div({ key: 'lead' + i })),
      ...calMonth.cells.map(cell => {
        // Store listed alongside each name (owner ask, 2026-12-08) -- a scope spanning more than
        // one store (patch/district) otherwise has no way to tell WHICH store a day-off entry
        // belongs to from the calendar alone.
        const label = p => `${nameOf(p.personId)}${p.loc ? ' (' + storeLabelOf(p.loc) + ')' : ''}`;
        const names = cell.people.map(label);
        return div({
          key: cell.dk, title: names.length ? names.join(', ') : 'Nobody off',
          style: {
            minHeight: 56, minWidth: 0, borderRadius: 6, padding: '4px 4px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2,
            background: names.length ? 'var(--surf)' : 'var(--surf2)', border: `.5px solid ${names.length ? 'var(--bdr2)' : 'transparent'}`,
            color: names.length ? 'var(--text)' : 'var(--text3)',
          },
        },
          div({ style: { fontSize: 11, fontWeight: 700 } }, cell.day),
          cell.people.slice(0, 2).map(p => h(CalPill, { key: p.id, request: p, label: label(p) })),
          names.length > 2 && span({ style: { fontSize: 9.5, color: 'var(--text3)', fontWeight: 700 } }, `+${names.length - 2} more`));
      })),
  ));

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Per-request detail'), h(PageTitle, null, 'Detail')),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h(CapsuleToggle, { options: _DETAIL_VIEW_MODES, value: viewMode, onChange: setViewMode }),
        btn({ onClick: doPrint,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('printer', 'Print')),
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { fontWeight: 700, fontSize: 13 } }, 'Status'),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, _DETAIL_STATUS_OPTIONS.map(o => {
        const on = statusFilter.includes(o.id);
        return btn({
          key: o.id, type: 'button', onClick: () => toggleStatus(o.id),
          style: {
            padding: '6px 12px', borderRadius: 999, border: `1px solid ${on ? 'var(--accent,#f5bc00)' : 'var(--bdr)'}`,
            background: on ? 'var(--accent,#f5bc00)' : 'transparent', color: on ? '#1a1300' : 'var(--text2)',
            fontWeight: 700, fontSize: 12, cursor: 'pointer',
          },
        }, o.label);
      })),
      !statusFilter.length && div({ style: { fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic' } }, 'No status selected -- showing nothing.'),
    )),
    (viewMode === 'calendar' || viewMode === 'combo') && calendarSection,
    (viewMode === 'table' || viewMode === 'combo') && tableSection,
  );
}

// Hours -> "Xh" under a day, "Yd Zh" at or past 24h -- same "say it in restaurant words, keep the
// exact figure visible" convention this file's own fmtDate/fmtLastLogin already follow, just for
// a duration instead of a timestamp.
function fmtTurnaround(hours) {
  if (hours == null || !Number.isFinite(hours)) return '—';
  if (hours < 24) return `${hours.toFixed(1)}h`;
  const d = Math.floor(hours / 24), h = hours - d * 24;
  return `${d}d ${h.toFixed(0)}h`;
}

// Manager Response-Time report (item 4, Rowan's reports-scoping pass, owner-approved
// 2026-12-13) -- time-to-decision per approver, a genuinely new metric (not a reformat of an
// existing report), built on managerResponseTimeReport() (engine/time-off.js), which itself
// reuses timeOffDetailReport()'s own request<->audit-log join rather than a parallel one. Shares
// the same `auditLog`/`loadingLog` the Detail tab loads (see AdminReportsTab's own effect) --
// never a second fetch of the identical rows. Scoped the same way as every other tab here (shared
// scope card above); "slow" is a fixed 72h (3-day) threshold, same style threshold the engineered
// forecast models elsewhere in this app use (named, not a magic number buried in a comparison).
function AdminResponseTimeTab({ requests, auditLog, loadingLog, nameOf, scopeLocs, scopePersonId, scopeLabel, jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null }) {
  const report = useMemo(() => managerResponseTimeReport({ requests, auditLog, scopeLocs, scopePersonId }),
    [requests, auditLog, scopeLocs, scopePersonId]);
  function jobTitleFor(personId) {
    return resolveJobTitleDisplay({ jobTitleCode: jobTitleCodeByPersonId?.get(personId), jobCodeTable, role: roleByPersonId?.get(personId) });
  }

  const fileBase = `time-off-manager-response-time_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;
  function doExportCsv() {
    const { headers, rows } = managerResponseTimeReportCsvRows(report, { nameOf, generatedAt: new Date().toLocaleString(), jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = managerResponseTimeReportCsvRows(report, { nameOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      await exportReportPDF({ filename: fileBase, title: 'Manager Response Time', subtitle: `${scopeLabel} · Generated ${generatedAt}`, headers, rows });
    } finally {
      setPdfStatus('idle');
    }
  }

  const COLS = '1.3fr .7fr .8fr .8fr .8fr .7fr .5fr .8fr';
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Approver accountability · any scope'), h(PageTitle, null, 'Manager Response Time'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          `Time from request submitted to decided (approved or denied), by who decided it. Flags anything slower than ${report.slowHoursThreshold}h.`)),
      !loadingLog && !!report.byApprover.length && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Requests decided'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.count))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Avg turnaround'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, fmtTurnaround(report.overallAvgHours)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Median turnaround'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, fmtTurnaround(report.overallMedianHours)))),
    ),
    loadingLog ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Loading decision history…')
      : !report.byApprover.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
          'No decided requests (approved or denied) in this scope yet.')
      : card(div(null,
          div({ style: { display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 820,
            fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
            span(null, 'Approver'), span(null, 'Decided'), span(null, 'Avg'), span(null, 'Median'), span(null, 'Slowest'), span(null, `>${report.slowHoursThreshold}h`), span(null, 'JTC'), span(null, 'Job Title')),
          div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            report.byApprover.map((g, idx) => {
              const { jtc, jobTitle } = jobTitleFor(g.approverId);
              return div({ key: g.approverId, style: {
                display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '9px 14px', minWidth: 820,
                borderBottom: idx < report.byApprover.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
              } },
                span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(g.approverId)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, g.count),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, fmtTurnaround(g.avgHours)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, fmtTurnaround(g.medianHours)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, fmtTurnaround(g.maxHours)),
                span({ style: { fontSize: 12.5, fontWeight: 700, color: g.slowCount ? 'var(--warn)' : 'var(--text3)' } }, g.slowCount || '—'),
                span({ style: { fontSize: 11, color: 'var(--text3)' } }, jtc || '—'),
                span({ style: { fontSize: 11.5, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitle || '—'),
              );
            }),
          ))),
  );
}

// Overlapping Absences (coverage-risk report, cheap version -- owner-approved 2026-12-13 after
// reviewing the plan; see overlappingAbsencesReport()'s own header comment in engine/time-off.js
// for the full "why this, why not the bigger version" writeup). Default window is forward-looking
// (today..+90 days), with the same From/To override + "Clear dates" convention
// AdminActionAuditTab's date range already uses -- clearing resets to the engine's own default
// window, not an unfiltered all-time view, since an unscoped overlap report would mostly surface
// ancient resolved overlaps nobody can act on anymore.
function AdminCoverageRiskTab({ requests, nameOf, storeLabelOf, scopeLocs, scopePersonId, scopeLabel, isIndividualTier }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const report = useMemo(() => overlappingAbsencesReport({
    requests, scopeLocs, scopePersonId, dateFrom: dateFrom || null, dateTo: dateTo || null,
  }), [requests, scopeLocs, scopePersonId, dateFrom, dateTo]);

  const fileBase = `time-off-overlapping-absences_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;
  function doExportCsv() {
    const { headers, rows } = overlappingAbsencesReportCsvRows(report, { nameOf, storeLabelOf, generatedAt: new Date().toLocaleString() });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = overlappingAbsencesReportCsvRows(report, { nameOf, storeLabelOf, generatedAt });
      await exportReportPDF({ filename: fileBase, title: 'Overlapping Absences', subtitle: `${scopeLabel} · ${report.dateFrom} to ${report.dateTo} · Generated ${generatedAt}`, headers, rows });
    } finally {
      setPdfStatus('idle');
    }
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Coverage risk · forward-looking'), h(PageTitle, null, 'Overlapping Absences'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          `Flags any store/day with ${report.minOverlap}+ people approved off at once -- a planning signal, not a staffing-level check (it doesn't know who's scheduled, only who's out).`)),
      !!report.flaggedDays.length && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    card(div({ style: { padding: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'From'),
        h('input', { type: 'date', value: dateFrom, onChange: e => setDateFrom(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'To'),
        h('input', { type: 'date', value: dateTo, onChange: e => setDateTo(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      (dateFrom || dateTo) && btn({ onClick: () => { setDateFrom(''); setDateTo(''); }, type: 'button',
        style: { padding: '8px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' } },
        'Clear dates'),
      !dateFrom && !dateTo && span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, `Default window: ${report.dateFrom} to ${report.dateTo}`),
    )),
    isIndividualTier ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
      'Overlapping Absences needs a store, patch, or district scope -- a single person can\'t overlap with only themselves. Change the scope tier above.')
      : !report.flaggedDays.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
          'No store/day in this scope and window has 2 or more people approved off at once.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
          report.byStore.length > 1 && card(div(null,
            div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, 'By store'),
            div({ style: { display: 'flex', flexDirection: 'column', gap: 0 } }, report.byStore.map((g, idx) =>
              div({ key: g.loc, style: {
                display: 'grid', gridTemplateColumns: '1.6fr .9fr .9fr', gap: 12, alignItems: 'center', padding: '10px 14px',
                borderBottom: idx < report.byStore.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
              } },
                span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, storeLabelOf(g.loc)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, `${g.flaggedDayCount} day${g.flaggedDayCount === 1 ? '' : 's'}`),
                span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--warn)' } }, `up to ${g.maxOverlap} off`),
              ))))),
          card(div(null,
            div({ style: { display: 'grid', gridTemplateColumns: '1.4fr 1fr .8fr 2fr', gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 640,
              fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
              span(null, 'Store'), span(null, 'Date'), span(null, 'People off'), span(null, 'Names')),
            div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
              report.flaggedDays.map((g, idx) => div({ key: `${g.loc}|${g.date}`, style: {
                display: 'grid', gridTemplateColumns: '1.4fr 1fr .8fr 2fr', gap: 10, alignItems: 'center', padding: '9px 14px', minWidth: 640,
                borderBottom: idx < report.flaggedDays.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
              } },
                span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, storeLabelOf(g.loc)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, g.date),
                span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--warn)' } }, g.personIds.length),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, g.personIds.map(nameOf).join(', ')),
              )))))),
  );
}

// Snapshot report (owner ask, live, 2026-12-07: "an easy way report to pull up a store or patch
// to see current status of requests and balances and other good metrics. Incorporate more data
// represented in boxes and charts and calendars to help"). Pulls together numbers already
// computed elsewhere in Reports (timeOffUtilizationReport for balances/at-risk, a plain status
// filter over `requests` for pending/this-week) rather than a third parallel aggregation -- this
// tab's job is presentation (stat tiles + a calendar + a by-store bar list), not new math. Same
// scope (scopeLocs/scopePersonId/scopeLabel) as Utilization and Detail, from the shared scope
// card above.
function AdminSnapshotTab({ requests, balances, policies, roster, scopeLocs, scopePersonId, scopeLabel, onOpenPerson }) {
  const year = YEAR();
  const scoped = useMemo(() => requests.filter(r => {
    if (scopePersonId) return r.personId === scopePersonId;
    return inReportScope(r.loc, scopeLocs);
  }), [requests, scopeLocs, scopePersonId]);

  const util = useMemo(() => timeOffUtilizationReport({ balances, policies, year, scopeLocs, scopePersonId }), [balances, policies, year, scopeLocs, scopePersonId]);

  const week = thisWeek();
  const weekStartKey = dKey(week.s), weekEndKey = dKey(week.e);
  const pendingCount = scoped.filter(r => r.status === 'pending').length;
  const offThisWeekCount = scoped.filter(r => r.status === 'approved' && r.startDate <= weekEndKey && r.endDate >= weekStartKey).length;

  const today = new Date();
  const month = useMemo(() => teamCalendarMonth({ year: today.getFullYear(), month: today.getMonth() + 1, requests: scoped, blackouts: [] }), [scoped]);
  const monthLabel = today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const todayDk = dKey(today);
  const DOW_1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Current status'), h(PageTitle, null, 'Snapshot')),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Pending approvals'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: pendingCount ? 'var(--warn)' : 'var(--text)' } }, pendingCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Off this week'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, offThisWeekCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'At risk of forfeiture'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: util.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, util.atRiskCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Utilization %'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, util.utilizationPct == null ? '—' : (util.utilizationPct * 100).toFixed(0) + '%'))),
    ),
    card(div({ style: { padding: 18 } },
      div({ style: { fontWeight: 800, fontSize: 14, color: 'var(--text2)', textAlign: 'center', marginBottom: 12 } }, monthLabel),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4, marginBottom: 4 } },
        DOW_1.map((l, i) => div({ key: i, style: { textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--text3)' } }, l))),
      div({ style: { display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 4 } },
        ...Array.from({ length: month.firstDOW }, (_, i) => div({ key: 'lead' + i })),
        ...month.cells.map(cell => {
          const count = cell.people.length;
          const isToday = cell.dk === todayDk;
          return div({
            key: cell.dk, title: count ? `${count} off` : 'Nobody off',
            style: {
              minHeight: 44, borderRadius: 6, padding: '4px 2px', textAlign: 'center',
              background: count ? 'var(--accent,#f5bc00)' : 'var(--surf2)',
              color: count ? '#fff' : 'var(--text3)',
              border: isToday ? '1.5px solid var(--text)' : 'none',
            },
          },
            div({ style: { fontSize: 11, fontWeight: 700 } }, cell.day),
            count > 0 && div({ style: { fontSize: 9.5, fontWeight: 800, marginTop: 1 } }, String(count)));
        })),
    )),
    util.byStore.length > 1 && card(div(null,
      div({ style: { padding: '12px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, 'By store'),
      div({ style: { display: 'flex', flexDirection: 'column', gap: 0 } }, util.byStore.map((g, idx) =>
        div({ key: g.loc || 'district', style: {
          display: 'grid', gridTemplateColumns: '1.4fr 2fr auto', gap: 12, alignItems: 'center', padding: '10px 14px',
          borderBottom: idx < util.byStore.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
        } },
          span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            g.loc ? sName(g.loc) : 'District/patch'),
          div({ style: { height: 8, borderRadius: 4, background: 'var(--surf3)', overflow: 'hidden', width: '100%' } },
            div({ style: { height: '100%', width: `${Math.min(100, Math.max(0, (g.utilizationPct || 0) * 100))}%`, background: 'var(--accent,#f5bc00)', borderRadius: 4 } })),
          span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text2)', textAlign: 'right', whiteSpace: 'nowrap' } },
            g.utilizationPct == null ? '—' : `${(g.utilizationPct * 100).toFixed(0)}% · ${g.peopleCount} ${g.peopleCount === 1 ? 'person' : 'people'}`),
        ))),
    )),
  );
}

// ============================================================================
// PTO Summary report (backlog item -- "Build comprehensive scoped PTO report," no surviving
// written spec beyond that one line -- built 2026-12-08 after re-measuring everything the
// 2026-12-06/07 Reports push already shipped; see memory/finding-pto-comprehensive-report-
// 2026-12-08.md for the full inventory). The one screen that answers "where do we stand on PTO
// across my patch/store/district" without opening Balances Report + Detail (twice, filtered two
// different ways) + the at-risk banner separately: current balances, YTD usage, upcoming/
// scheduled time off, denial history, and carryover/forfeiture risk, together, scoped the SAME
// way every other Reports tab is (the shared scope card above), exportable as one CSV/PDF.
// `report` is timeOffComprehensiveReport()'s own result, computed once in AdminReportsTab
// (same convention `report`/`detailReport` already use) -- this component is presentation only,
// no new math.
function AdminComprehensiveReportTab({ report, nameOf, storeLabelOf, scopeLabel, year, carryoverNote, onOpenPerson, jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null }) {
  const [pdfStatus, setPdfStatus] = useState('idle');
  const generatedOn = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const fileBase = `time-off-pto-summary_FY${year}_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;
  function jobTitleFor(personId) {
    return resolveJobTitleDisplay({ jobTitleCode: jobTitleCodeByPersonId?.get(personId), jobCodeTable, role: roleByPersonId?.get(personId) });
  }

  function doExportCsv() {
    const { headers, rows } = timeOffComprehensiveReportRows(report, { nameOf, storeLabelOf, generatedAt: new Date().toLocaleString(), jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = timeOffComprehensiveReportRows(report, { nameOf, storeLabelOf, generatedAt, jobTitleCodeByPersonId, jobCodeTable, roleByPersonId });
      await exportReportPDF({
        filename: fileBase, title: 'PTO Summary',
        subtitle: `${scopeLabel} · FY${year} · Generated ${generatedAt}`, headers, rows,
      });
    } finally {
      setPdfStatus('idle');
    }
  }

  // Voice-by-role one-liner (CLAUDE.md standing rule: say the number AND the decision) -- the
  // supporting KPI tiles below stay exact and visible, this is additive framing on top, not a
  // replacement for them.
  const actionLine = !report.atRiskCount && !report.deniedCount
    ? `No one in ${scopeLabel} is at risk of losing days or has a denial on file this year.`
    : [
        report.atRiskCount ? `${report.atRiskCount} ${report.atRiskCount === 1 ? 'person is' : 'people are'} at risk of losing unused days` : null,
        report.deniedCount ? `${report.deniedCount} denial${report.deniedCount === 1 ? '' : 's'} on file this year` : null,
      ].filter(Boolean).join(' · ') + ' -- review before days are forfeited or a pattern needs addressing.';

  const COLS = '1.3fr .9fr .6fr .6fr .7fr .8fr 1fr .6fr .5fr .8fr';
  const sortedPeople = report.byPerson || [];
  const rowStyle = idx => ({
    display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', width: '100%', minWidth: 960,
    padding: '9px 14px', border: 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
    borderBottom: idx < sortedPeople.length - 1 ? '.5px solid var(--bdr)' : 'none',
    cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit',
  });
  const peopleRows = sortedPeople.map((p, idx) => {
    const { jtc, jobTitle } = jobTitleFor(p.personId);
    const cells = [
      span({ key: 'name', style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(p.personId)),
      span({ key: 'store', style: { fontSize: 11.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.loc ? storeLabelOf(p.loc) : 'District/patch'),
      span({ key: 'vac', style: { fontSize: 12, color: 'var(--text2)' } }, `${p.vacationAvailable.toFixed(1)} avail`),
      span({ key: 'pto', style: { fontSize: 12, color: 'var(--text2)' } }, `${p.ptoAvailable.toFixed(1)} avail`),
      span({ key: 'risk', style: { fontSize: 12, fontWeight: p.atRiskDays > 0 ? 700 : 400, color: p.atRiskDays > 0 ? 'var(--warn)' : 'var(--text3)' } },
        p.atRiskDays > 0 ? `${p.atRiskDays.toFixed(1)}d` : '—'),
      span({ key: 'up', style: { fontSize: 12, color: 'var(--text2)' } }, p.upcoming.length || '—'),
      span({ key: 'next', style: { fontSize: 11.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
        p.nextUpcoming ? `${fmtDate(p.nextUpcoming.startDate)} – ${fmtDate(p.nextUpcoming.endDate)}` : '—'),
      span({ key: 'den', style: { fontSize: 12, fontWeight: p.deniedCount > 0 ? 700 : 400, color: p.deniedCount > 0 ? 'var(--crit)' : 'var(--text3)' } },
        p.deniedCount || '—'),
      span({ key: 'jtc', style: { fontSize: 11, color: 'var(--text3)' } }, jtc || '—'),
      span({ key: 'jt', style: { fontSize: 11.5, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitle || '—'),
    ];
    return h(
      'button',
      { key: p.personId, onClick: () => onOpenPerson && onOpenPerson(p.personId), type: 'button', style: rowStyle(idx) },
      ...cells,
    );
  });
  const peopleHeaderRow = div({
    style: {
      display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px',
      borderBottom: '.5px solid var(--bdr)', minWidth: 960, fontSize: 10, fontWeight: 700, color: 'var(--text3)',
      textTransform: 'uppercase', letterSpacing: '.04em',
    },
  },
    span(null, 'Name'), span(null, 'Store'), span(null, 'Vacation'), span(null, 'PTO'),
    span(null, 'At risk'), span(null, 'Upcoming'), span(null, 'Next scheduled'), span(null, 'Denied'),
    span(null, 'JTC'), span(null, 'Job Title'));
  const peopleTableBody = !sortedPeople.length
    ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Nobody matches this scope.')
    : div({ style: { overflowX: 'auto', overflowY: 'hidden' } }, peopleHeaderRow, ...peopleRows);

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Balances · usage · upcoming · denials · risk -- one screen'), h(PageTitle, null, 'PTO Summary'),
        div({ style: { fontSize: 12, color: 'var(--text3)', marginTop: 2 } }, `${scopeLabel} · FY${year} · As of ${generatedOn}`)),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    Banner({ tone: (report.atRiskCount || report.deniedCount) ? 'warn' : 'info' }, actionLine),
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', gap: 12 } },
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'People'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.peopleCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days granted'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalGrantedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Days used (YTD)'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.totalUsedDays.toFixed(1)))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Utilization %'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4 } }, report.utilizationPct == null ? '—' : (report.utilizationPct * 100).toFixed(1) + '%'))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Upcoming (scheduled)'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.upcomingCount ? 'var(--accent,#f5bc00)' : 'var(--text)' } }, report.upcomingCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Denied (YTD)'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.deniedCount ? 'var(--crit)' : 'var(--text)' } }, report.deniedCount))),
      card(div({ style: { padding: 14 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'At risk of forfeiture'),
        div({ style: { fontSize: 24, fontWeight: 800, marginTop: 4, color: report.atRiskCount ? 'var(--warn)' : 'var(--text)' } }, report.atRiskCount))),
    ),
    carryoverNote && div({ style: { fontSize: 11.5, color: 'var(--text3)', padding: '0 2px' } }, carryoverNote),
    card(div(null,
      div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } }, `Per person · ${sortedPeople.length}`),
      peopleTableBody,
    )),
  );
}

// ============================================================================
// Admin > Reports > Eligibility -- "who, by data we have, is eligible for time off benefits and
// what they are, by location and patch... a useable worksheet to manage with overrides... bulk
// update" (owner ask, 2026-12-07). Built from the SAME real per-title benefit table + hire/
// promotion-date signal "Apply Auto Grants" already uses (autoGrantForRosterRow,
// GRANT_TABLE_BY_JOB_CODE in time-off-grants.js) -- this is that computation surfaced as its own
// worksheet, scoped to EVERY roster row (not just people who already have a login), with the
// bulk-apply action visible here too, not only buried in Users & Balances ("where did that go").
//
// Deliberately does NOT invent a vacation/PTO number for a job code the benefit guide doesn't
// cover (e.g. Maintenance -- 00670/00671, measured NOT in GRANT_TABLE_BY_JOB_CODE, same bucket as
// Crew/Crew Trainer): an unmapped code with no org-wide fallback set renders a plain "Not in
// benefit guide" status, not a guess. That is a real, open policy question for the owner, not an
// engineering call to make unilaterally -- see src/engine/time-off-grants.js's own header.
// Job titles hidden on the Eligibility Worksheet (owner ask, 2026-12-19: "allow to filter out
// certain job titles, such as maintenance and primary maintenance"). A per-viewer view preference,
// not data, so it lives in this browser only; every read/write is guarded.
const ELIG_HIDDEN_TITLES_KEY = 'mf_to_elig_hidden_titles_v1';
function readHiddenTitles() {
  try { const v = JSON.parse(localStorage.getItem(ELIG_HIDDEN_TITLES_KEY) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; }
  catch { return []; }
}
// Grant year the worksheet opens on: next year during December (the grants being staged then are
// next year's), otherwise this year. Exported for tests.
export function defaultEligibilityYear(now = new Date()) {
  return now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
}

function AdminEligibilityTab({ roster, balances, policies, hireDates = [], profileRosterDates = [], onChanged, scopeLocs, scopePersonId, scopeLabel, onOpenPerson, benefitTiers = [] }) {
  const thisYear = YEAR();
  const [year, setYear] = useState(() => defaultEligibilityYear());
  const [hiddenTitles, setHiddenTitlesState] = useState(readHiddenTitles);
  const setHiddenTitles = (next) => {
    setHiddenTitlesState(next);
    try { localStorage.setItem(ELIG_HIDDEN_TITLES_KEY, JSON.stringify(next)); } catch { /* view preference only */ }
  };
  const [groupByLoc, setGroupByLoc] = useState(true);
  // Newest job-title start first (owner ask, 2026-12-19: "see new promotions as they land").
  const [sortByTitleStart, setSortByTitleStart] = useState(false);
  // Invite-status filter (owner ask, 2026-12-19: "active/inactive based on their invite status"):
  // signed in = has an account; invited = invite sent, not signed in yet; not invited = everyone else.
  const [statusFilter, setStatusFilter] = useState('all');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ vacation: '0', pto: '0', holiday: '0' });
  const [bulkMsg, setBulkMsg] = useState('');
  const [busyKey, setBusyKey] = useState(null);

  const hireDateByKey = useMemo(() => {
    const m = new Map();
    for (const r of hireDates) if (r.personKey) m.set(r.personKey, r.hireDate);
    return m;
  }, [hireDates]);
  const profileDatesByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of profileRosterDates) if (r.personId) m.set(r.personId, r);
    return m;
  }, [profileRosterDates]);
  // Admin-managed benefit-guide tiers (owner ask, 2026-12-07) win over the hardcoded constant the
  // moment any exist -- see jobCodeTableFromTiers' own header in time-off-grants.js.
  const jobCodeTable = useMemo(() => benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE, [benefitTiers]);
  // Role-based match (owner ask, live, 2026-12-11), same as AdminUsersTab's own applyAutoGrantsTo.
  const roleTable = useMemo(() => roleTableFromTiers(benefitTiers), [benefitTiers]);

  const scoped = useMemo(() => roster.filter(r => {
    if (scopePersonId) return r.personId === scopePersonId;
    // Same scope rule as Users: supervisors count toward the stores they cover, Office toward Oklahoma.
    if (scopeLocs) return rowInLocationScope(r, scopeLocs, _OK_LOCS);
    return true;
  }), [roster, scopeLocs, scopePersonId]);

  const rows = useMemo(() => scoped.map(row => {
    const auto = autoGrantForRosterRow(row, {
      hireDateByKey, profileDatesByPersonId, asOfYear: year, jobCodeTable, roleTable,
      fallback: { vacationDaysPerYear: policies?.vacationDaysPerYear, ptoDaysPerYear: policies?.ptoDaysPerYear },
    });
    const vacBal = row.personId ? balances.find(b => b.personId === row.personId && b.bucket === 'vacation' && b.year === year) : null;
    const ptoBal = row.personId ? balances.find(b => b.personId === row.personId && b.bucket === 'pto' && b.year === year) : null;
    const holBal = row.personId ? balances.find(b => b.personId === row.personId && b.bucket === 'holiday' && b.year === year) : null;
    // matchedByRole (2026-12-11) -- an above-store role (area_supervisor/om/do/vp/owner/admin)
    // has no jobTitleCode at all; show the tier label it matched by role instead of a blank '—'.
    const jobTitleLabel = auto.matchedByRole ? auto.label : (resolveJobTitleByCode(auto.jobTitleCode) || (auto.jobTitleCode ? `Job ${auto.jobTitleCode}` : '—'));
    const hasOverride = !!(vacBal || ptoBal || holBal);
    // 'not_yet_eligible' is the benefit guide's calendar-year rule (time off starts the calendar
    // year AFTER the hire or promotion date), not a 365-day wait -- so say when it starts.
    const statusLabel = hasOverride ? 'Granted'
      : !auto.matched ? (auto.usedFallback ? 'Org-wide default' : 'Not in benefit guide')
      : auto.reason === 'exempt' ? 'Exempt'
      : auto.reason === 'no_hire_date' ? 'No start date on file'
      : auto.reason === 'not_yet_eligible' ? `Starts ${year + 1}`
      : auto.eligible ? 'Eligible' : '—';
    const statusTone = hasOverride ? 'good'
      : !auto.matched && !auto.usedFallback ? 'muted'
      : auto.reason === 'not_yet_eligible' ? 'warn'
      : auto.eligible ? 'good' : 'muted';
    return { row, auto, vacBal, ptoBal, holBal, jobTitleLabel, statusLabel, statusTone };
  }), [scoped, hireDateByKey, profileDatesByPersonId, year, policies, balances, jobCodeTable, roleTable]);

  // Job-title filter: every title in scope with its head count; hidden titles drop out of the
  // table, the print and Apply Auto Grants alike (the filter is the scope).
  const titleCounts = useMemo(() => {
    const m = new Map();
    for (const r of rows) m.set(r.jobTitleLabel, (m.get(r.jobTitleLabel) || 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);
  const hiddenSet = useMemo(() => new Set(hiddenTitles), [hiddenTitles]);
  const statusOf = r => r.row.personId ? 'signedin' : (r.row.staged && r.row.invitedAt) ? 'invited' : 'notinvited';
  const visibleRows = useMemo(() => rows.filter(r => !hiddenSet.has(r.jobTitleLabel)
    && (statusFilter === 'all' || statusOf(r) === statusFilter)), [rows, hiddenSet, statusFilter]);
  const hiddenPeople = rows.length - visibleRows.length;
  const [titlesOpen, setTitlesOpen] = useState(false);
  const toggleTitle = (label) => setHiddenTitles(hiddenSet.has(label) ? hiddenTitles.filter(t => t !== label) : [...hiddenTitles, label]);

  const sorted = useMemo(() => visibleRows.slice().sort((a, b) => sortByTitleStart
    ? (String(b.auto.jobTitleStartDate || '').localeCompare(String(a.auto.jobTitleStartDate || '')) || a.row.name.localeCompare(b.row.name))
    : ((a.row.loc || '').localeCompare(b.row.loc || '') || a.row.name.localeCompare(b.row.name))), [visibleRows, sortByTitleStart]);
  const groups = useMemo(() => {
    if (!groupByLoc) return [{ loc: undefined, items: sorted }];
    const byLoc = new Map();
    for (const item of sorted) {
      const key = item.row.loc || '__district__';
      if (!byLoc.has(key)) byLoc.set(key, []);
      byLoc.get(key).push(item);
    }
    return [...byLoc.entries()].map(([loc, items]) => ({ loc: loc === '__district__' ? null : loc, items }))
      .sort((a, b) => (a.loc || '').localeCompare(b.loc || ''));
  }, [sorted, groupByLoc]);

  function openEdit(item) {
    setForm({
      vacation: item.vacBal ? String(item.vacBal.grantedDays) : (item.auto.vacationDays || 0).toFixed(1),
      pto: item.ptoBal ? String(item.ptoBal.grantedDays) : (item.auto.ptoDaysPerYear || 0).toFixed(1),
      holiday: item.holBal ? String(item.holBal.grantedDays) : String(item.auto.holidaysPerYear || 0),
    });
    setEditing(item.row.key);
  }

  async function save(item) {
    if (!item.row.personId) { setEditing(null); return; }
    await Promise.all([
      saveTimeOffBalance({ personId: item.row.personId, loc: item.row.loc, bucket: 'vacation', year, grantedDays: Number(form.vacation) || 0 }),
      saveTimeOffBalance({ personId: item.row.personId, loc: item.row.loc, bucket: 'pto', year, grantedDays: Number(form.pto) || 0 }),
      // Holiday only when one is on file already or a real number is entered -- never a 0 row
      // for a title the benefit guide gives no holidays.
      ...((item.holBal || Number(form.holiday) > 0)
        ? [saveTimeOffBalance({ personId: item.row.personId, loc: item.row.loc, bucket: 'holiday', year, grantedDays: Number(form.holiday) || 0 })]
        : []),
    ]);
    setEditing(null);
    onChanged();
  }

  // Same "the filter/scope is the scope, never touches anyone outside it" convention as Users &
  // Balances' own applyAutoGrantsBulk; a row with no login yet or no real eligible suggestion is
  // silently skipped (counted, never erroring), same as applyAutoGrant's own never-clobber-manual
  // guard (a row that already has a balance on file, auto or manual, is left untouched).
  async function applyBulk() {
    setBusyKey('bulk'); setBulkMsg('');
    let applied = 0, skipped = 0;
    for (const item of sorted) {
      if (!item.row.personId || item.vacBal || item.ptoBal || item.holBal || !item.auto.eligible) { skipped++; continue; }
      const results = await Promise.all([
        applyAutoGrant({ personId: item.row.personId, loc: item.row.loc, bucket: 'vacation', year, grantedDays: item.auto.vacationDays }),
        applyAutoGrant({ personId: item.row.personId, loc: item.row.loc, bucket: 'pto', year, grantedDays: item.auto.ptoDaysPerYear }),
        // Holiday (owner ask, 2026-12-08) -- same guard as AdminUsersTab's own applyAutoGrantsTo:
        // only for a tier the benefit guide actually names (holidaysPerYear > 0).
        ...(item.auto.holidaysPerYear > 0 ? [applyAutoGrant({ personId: item.row.personId, loc: item.row.loc, bucket: 'holiday', year, grantedDays: item.auto.holidaysPerYear })] : []),
      ]);
      if (results.some(r => r.applied)) applied++; else skipped++;
    }
    setBusyKey(null);
    setBulkMsg(`Applied ${applied} auto grant${applied === 1 ? '' : 's'} across ${sorted.length} people in this scope (${skipped} skipped -- no login yet, already set, or not eligible).`);
    onChanged();
  }

  function doPrint() {
    printReportHTML({
      title: 'Time Off Eligibility Worksheet', subtitle: `${scopeLabel} · FY${year} · Generated: ${new Date().toLocaleString()}`,
      headers: ['Name', 'Location', 'Job Title', 'Org Start Date', 'Job Title Start Date', 'Status', 'Vacation', 'PTO', 'Holiday'],
      rows: sorted.map(({ row, auto, vacBal, ptoBal, holBal, jobTitleLabel, statusLabel }) => [
        row.name, row.loc ? sName(row.loc) : 'District/patch', jobTitleLabel,
        auto.orgStartDate ? fmtDate(String(auto.orgStartDate).slice(0, 10)) : '—',
        auto.jobTitleStartDate ? fmtDate(String(auto.jobTitleStartDate).slice(0, 10)) : '—', statusLabel,
        vacBal ? fmtDaysCount(vacBal.grantedDays, policies, 'vacation') : (auto.eligible ? fmtDaysCount(auto.vacationDays, policies, 'vacation') : '—'),
        ptoBal ? fmtDaysCount(ptoBal.grantedDays, policies, 'pto') : (auto.eligible ? fmtDaysCount(auto.ptoDaysPerYear, policies, 'pto') : '—'),
        holBal ? fmtDaysCount(holBal.grantedDays, policies, 'holiday') : (auto.eligible && auto.holidaysPerYear > 0 ? fmtDaysCount(auto.holidaysPerYear, policies, 'holiday') : '—'),
      ]),
    });
  }

  const unmappedCount = visibleRows.filter(r => !r.auto.matched && !r.auto.usedFallback).length;
  const yearPillStyle = (active) => ({
    padding: '6px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', cursor: 'pointer', fontSize: 12, fontWeight: 700,
    background: active ? 'var(--text)' : 'transparent', color: active ? 'var(--bg)' : 'var(--text2)',
  });

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Front-loaded, by job title + start date'), h(PageTitle, null, 'Eligibility Worksheet'),
        div({ 'data-elig-rule': true, style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 4, maxWidth: 620 } },
          'Job titles and start dates come from LifeLenz (or from a job title set in Time Off). Time off starts the calendar year after the hire or promotion date, not after a full 365 days.')),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        div({ 'data-elig-year': true, role: 'group', 'aria-label': 'Grant year', style: { display: 'flex', gap: 6, alignItems: 'center' } },
          span({ style: { fontSize: 11, color: 'var(--text3)', fontWeight: 700 } }, 'Grant year'),
          [thisYear, thisYear + 1].map(y => btn({ key: y, type: 'button', 'aria-pressed': y === year, onClick: () => { setYear(y); setEditing(null); setBulkMsg(''); }, style: yearPillStyle(y === year) }, String(y)))),
        btn({ onClick: applyBulk, disabled: busyKey === 'bulk',
          title: 'Computes a suggested vacation/PTO grant from job title + start date for everyone shown below -- never overwrites a value already on file',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: busyKey === 'bulk' ? .6 : 1 } },
          busyKey === 'bulk' ? 'Applying…' : 'Apply Auto Grants'),
        btn({ onClick: doPrint, style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } }, phLabel('printer', 'Print')),
        h(SegmentedPills, {
          value: sortByTitleStart ? 'titleStart' : (groupByLoc ? 'loc' : 'flat'),
          onChange: v => { setSortByTitleStart(v === 'titleStart'); setGroupByLoc(v === 'loc'); },
          options: [{ id: 'loc', label: 'By location' }, { id: 'flat', label: 'Flat list' }, { id: 'titleStart', label: 'Newest title start' }],
        }),
        h(SegmentedPills, {
          value: statusFilter, onChange: setStatusFilter,
          options: [{ id: 'all', label: 'All' }, { id: 'signedin', label: 'Signed in' }, { id: 'invited', label: 'Invited' }, { id: 'notinvited', label: 'Not invited' }],
        }),
      )),
    bulkMsg && div({ style: { fontSize: 11.5, color: 'var(--text2)', padding: '6px 2px' } }, bulkMsg),
    titleCounts.length > 0 && div({ 'data-elig-titles': true, style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      div({ style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 } },
        btn({ type: 'button', onClick: () => setTitlesOpen(!titlesOpen), 'aria-expanded': titlesOpen,
          style: { padding: '6px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12 } },
          phLabel(titlesOpen ? 'caret-up' : 'caret-down', hiddenTitles.length ? `Job titles (${hiddenTitles.length} hidden)` : 'Job titles', { trailing: true })),
        hiddenPeople > 0 && span({ style: { color: 'var(--text3)' } }, `Hiding ${hiddenPeople} ${hiddenPeople === 1 ? 'person' : 'people'}: ${hiddenTitles.join(', ')}`),
        hiddenTitles.length > 0 && btn({ type: 'button', onClick: () => setHiddenTitles([]),
          style: { padding: 0, border: 'none', background: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: 12, fontWeight: 700 } }, 'Show all')),
      titlesOpen && div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        titleCounts.map(([label, n]) => {
          const shown = !hiddenSet.has(label);
          return btn({ key: label, type: 'button', 'data-elig-title': label, 'aria-pressed': shown, onClick: () => toggleTitle(label),
            title: shown ? 'Click to hide this job title' : 'Click to show this job title',
            style: { padding: '5px 10px', borderRadius: 999, fontSize: 11.5, cursor: 'pointer', border: '.5px solid var(--bdr)',
              background: shown ? 'var(--surf2)' : 'transparent', color: shown ? 'var(--text)' : 'var(--text3)', textDecoration: shown ? 'none' : 'line-through' } },
            `${label} (${n})`);
        }))),
    unmappedCount > 0 && Banner({ tone: 'info' },
      `${unmappedCount} ${unmappedCount === 1 ? 'person has a' : 'people have'} job title${unmappedCount === 1 ? '' : 's'} not in the per-title benefit guide ` +
      `(e.g. Maintenance, Crew, Crew Trainer) and no org-wide default set -- flagged here, never guessed. ` +
      `Set an org-wide default in Settings > Grant & Carryover, or confirm the real schedule for these titles.`),
    !sorted.length ? card(div({ style: { padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Nobody matches this scope.'))
      : groups.map(g => cardKeyed(g.loc === undefined ? 'all' : (g.loc || '__district__'), div(null,
          groupByLoc && div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 12.5, borderBottom: '.5px solid var(--bdr)', background: 'var(--surf2)' } },
            (g.loc ? sName(g.loc) : 'District/patch') + ` (${g.items.length})`),
          div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            div({
              style: {
                display: 'grid', gridTemplateColumns: '2fr 1.3fr .9fr .9fr .9fr .8fr .8fr .7fr auto', gap: 10, padding: '8px 14px',
                borderBottom: '.5px solid var(--bdr)', minWidth: 940, fontSize: 10, fontWeight: 700, color: 'var(--text3)',
                textTransform: 'uppercase', letterSpacing: '.04em',
              },
            },
              span(null, 'Name'), span(null, 'Job Title'), span(null, 'Org Start Date'), span(null, 'Job Title Start Date'), span(null, 'Status'), span(null, 'Vacation'), span(null, 'PTO'), span(null, 'Holiday'), span(null, '')),
            g.items.map((item, idx) => {
              const { row, auto, vacBal, ptoBal, holBal, jobTitleLabel, statusLabel, statusTone } = item;
              const isEditing = editing === row.key;
              return div({ key: row.key, style: {
                display: 'grid', gridTemplateColumns: '2fr 1.3fr .9fr .9fr .9fr .8fr .8fr .7fr auto', gap: 10, alignItems: 'center', padding: '10px 14px', minWidth: 940,
                borderBottom: idx < g.items.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
              } },
                btn({
                  onClick: () => onOpenPerson && onOpenPerson(row), type: 'button',
                  style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
                },
                  h(Avatar, { name: row.name, color: roleColor(row.role), size: 26 }),
                  div({ style: { minWidth: 0 } },
                    div({ style: { fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name),
                    !groupByLoc && div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, row.loc ? sName(row.loc) : 'District/patch'))),
                span({ style: { fontSize: 12, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitleLabel),
                span({ 'data-org-start': true, style: { fontSize: 12, color: 'var(--text2)' } }, auto.orgStartDate ? fmtDate(String(auto.orgStartDate).slice(0, 10)) : '—'),
                span({ 'data-title-start': true, style: { fontSize: 12, color: 'var(--text2)' } }, auto.jobTitleStartDate ? fmtDate(String(auto.jobTitleStartDate).slice(0, 10)) : '—'),
                h(StatusPill, { label: statusLabel, tone: statusTone }),
                isEditing
                  ? h('input', { type: 'number', value: form.vacation, onChange: e => setForm({ ...form, vacation: e.target.value }),
                      style: { width: '100%', padding: 5, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })
                  : div({ style: { fontSize: 12.5, fontWeight: 700 } }, vacBal ? fmtDaysCount(vacBal.grantedDays, policies, 'vacation') : (auto.eligible ? fmtDaysCount(auto.vacationDays, policies, 'vacation') + ' (auto)' : '—')),
                isEditing
                  ? h('input', { type: 'number', value: form.pto, onChange: e => setForm({ ...form, pto: e.target.value }),
                      style: { width: '100%', padding: 5, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })
                  : div({ style: { fontSize: 12.5, fontWeight: 700 } }, ptoBal ? fmtDaysCount(ptoBal.grantedDays, policies, 'pto') : (auto.eligible ? fmtDaysCount(auto.ptoDaysPerYear, policies, 'pto') + ' (auto)' : '—')),
                isEditing
                  ? h('input', { type: 'number', value: form.holiday, 'aria-label': 'Holidays', onChange: e => setForm({ ...form, holiday: e.target.value }),
                      style: { width: '100%', padding: 5, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })
                  : div({ 'data-elig-holiday': true, style: { fontSize: 12.5, fontWeight: 700 } }, holBal ? fmtDaysCount(holBal.grantedDays, policies, 'holiday') : (auto.eligible && auto.holidaysPerYear > 0 ? fmtDaysCount(auto.holidaysPerYear, policies, 'holiday') + ' (auto)' : '—')),
                isEditing
                  ? div({ style: { display: 'flex', gap: 6, justifySelf: 'end' } },
                      btn({ onClick: () => save(item), style: { padding: '5px 10px', borderRadius: 6, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 11, cursor: 'pointer' } }, 'Save'),
                      btn({ onClick: () => setEditing(null), style: { padding: '5px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontSize: 11, cursor: 'pointer' } }, 'Cancel'))
                  : row.personId
                    ? btn({ onClick: () => openEdit(item), type: 'button', style: { padding: '5px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap' } }, 'Override')
                    : span({ style: { fontSize: 10.5, color: 'var(--text3)', whiteSpace: 'nowrap' } }, 'No login yet'),
              );
            }),
          )))),
  );
}

// Denied Requests report (owner ask, 2026-12-06: "need to be able to see where i denied it in a
// report so it can be managed, undone or just reviewed") -- every denied time_off_requests row,
// with WHO denied it and WHY, and an Undo action to reopen it for a second look. The request row
// itself never stores a reason (see schema-time-off.sql -- no reason/comment column), only
// `decided_at`; the actual reason is wherever DenyReasonModal's comment lands, which is
// decideTimeOffRequest's own writeTimeOffAuditLog call, as after_data.comment on a
// 'request.deny' row in time_off_audit_log. So this loads the audit log once and joins it to
// `requests` client-side rather than duplicating the reason onto the request row -- one source
// of truth for "why", same as every other decision this panel logs.
function AdminDenialsTab({ requests, roster, nameOf, policies, onChanged, onOpenPerson }) {
  const [auditLog, setAuditLog] = useState([]);
  const [loadingLog, setLoadingLog] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [undoTarget, setUndoTarget] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoadingLog(true);
    loadTimeOffDecisionLog().then(rows => { if (alive) { setAuditLog(rows || []); setLoadingLog(false); } });
    return () => { alive = false; };
  }, []);

  const denied = requests.filter(r => r.status === 'denied').sort((a, b) => (b.decidedAt || '').localeCompare(a.decidedAt || ''));

  // Most recent 'request.deny' audit entry per request id -- auditLog is already newest-first
  // (loadTimeOffAuditLog's own order), so the first match per targetId is the one that produced
  // the CURRENT denial, even for a request that was denied, reopened, and denied again.
  const denyLogById = useMemo(() => {
    const m = new Map();
    for (const e of auditLog) {
      if (e.action === 'request.deny' && !m.has(e.targetId)) m.set(e.targetId, e);
    }
    return m;
  }, [auditLog]);

  async function doUndo(id, note) {
    setBusyId(id);
    const res = await undoTimeOffDenial({ id, note });
    setBusyId(null);
    setUndoTarget(null);
    if (res?.error) alert(res.error);
    onChanged();
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Reviewed decisions'), h(PageTitle, null, 'Denied Requests')),
    !denied.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No denied requests on file.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } }, denied.map(r => {
        const logEntry = denyLogById.get(r.id);
        const reason = logEntry?.after?.comment || null;
        const deniedByName = logEntry?.actorId ? nameOf(logEntry.actorId) : null;
        return card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 8 } },
          div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
            btn({
              onClick: () => onOpenPerson && onOpenPerson(r.personId),
              style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left' },
            },
              h(Avatar, { name: nameOf(r.personId), color: roleColor(roster.find(x => x.personId === r.personId)?.role) }),
              div(null,
                div({ style: { fontWeight: 700, fontSize: 13 } }, `${nameOf(r.personId)} · ${BUCKET_LABEL[r.bucket] || r.bucket}`),
                div({ style: { fontSize: 11.5, color: 'var(--text2)', marginTop: 2 } },
                  `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)} · ${fmtDaysCount(r.daysRequested, policies, r.bucket)}`)),
            ),
            btn({ onClick: () => setUndoTarget(r), type: 'button', disabled: busyId === r.id,
              style: { padding: '7px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 11.5, whiteSpace: 'nowrap' } },
              busyId === r.id ? 'Reopening…' : 'Undo (reopen)'),
          ),
          div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
            `Denied ${r.decidedAt ? fmtDate(String(r.decidedAt).slice(0, 10)) : '(date unknown)'}` + (deniedByName ? ` by ${deniedByName}` : loadingLog ? ' · loading who denied this…' : '')),
          reason ? div({ style: { fontSize: 12, color: 'var(--text2)', background: 'var(--surf2)', borderRadius: 8, padding: '8px 10px' } },
              h('b', null, 'Reason: '), reason)
            : !loadingLog && div({ style: { fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic' } }, 'No reason was given.'),
        ), { key: r.id });
      })),
    undoTarget && h(ToModal, {
      title: 'Reopen this request?',
      subtitle: `${nameOf(undoTarget.personId)} · ${BUCKET_LABEL[undoTarget.bucket] || undoTarget.bucket} · ${fmtDate(undoTarget.startDate)}`,
      onClose: () => setUndoTarget(null),
    },
      div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { fontSize: 12.5, color: 'var(--text2)' } },
          'This sends the request back to Pending -- it goes through the normal approve/deny flow again. The employee is told it was reopened for review.'),
        div({ style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
          btn({ onClick: () => setUndoTarget(null), type: 'button', disabled: busyId === undoTarget.id,
            style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5 } }, 'Cancel'),
          btn({ onClick: () => doUndo(undoTarget.id), type: 'button', disabled: busyId === undoTarget.id,
            style: { padding: '9px 14px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', cursor: 'pointer', fontWeight: 700, fontSize: 12.5 } },
            busyId === undoTarget.id ? 'Reopening…' : 'Reopen request'))),
    ),
  );
}

// Audit Log report (owner ask, 2026-12-07: "right now there is no dedicated place to just browse
// the audit log itself" -- time_off_audit_log was only ever consumed as a side input to
// AdminDenialsTab's deny-reason join and the Detail report's decided-by join above, never
// browsable on its own, even though the owner, Molly, and eventually Hugh/Ashley are all real
// admins now and "who changed what, when" is real accountability infrastructure, not a
// nice-to-have). Loads its own copy of the log (same self-contained convention AdminDenialsTab
// above already uses) rather than sharing AdminReportsTab's `detailAuditLog` -- that one is
// scoped/loaded for the Detail report's own needs and unmounts with it; this tab needs a much
// larger window (every action type, not just decisions) and should keep working independently of
// whether Detail has ever been opened this session.
// No location-based scope-tier picker here, unlike Utilization/Detail/Snapshot/Eligibility above
// -- measured against the real `time_off_audit_log` schema first (see this file's own header
// comment on timeOffAuditEntrySummary, and memory/finding-time-off-audit-log-viewer-2026-12-07.md
// for the full measurement): the table itself has no location column, and most of the actions
// that make up the bulk of real rows (policy.edit, admin.grant/revoke, balance.adjust,
// routing.edit, temp_coverage.edit, benefit_tier.edit) are org- or person-level, not store-level,
// so a store/patch/district picker would silently hide the common case rather than meaningfully
// narrow it. The "by person" filter below is the honest substitute for the actions that DO have
// one.
// Invite Status (owner ask, 2026-12-07, fell through a context boundary -- built 2026-12-12).
// `report` is inviteAcceptanceReport()'s own result, computed once in AdminReportsTab (so the
// sub-nav's live count and this tab's rows can never disagree) -- this component is purely
// presentational: search + status-filter chips over rows the engine already joined/sorted.
// 'accepted' = has actually signed in (see inviteAcceptanceReport); 'stale' = invited more than 7 days ago
// with no sign-in, which is exactly when the sign-in link expires.
const _INVITE_STATUS_LABEL = {
  accepted: 'Signed in', stale: 'Link expired', pending: 'Invited', not_sent: 'Not sent yet', no_record: 'No invite record',
};
const _INVITE_STATUS_TONE = { accepted: 'good', stale: 'crit', pending: 'warn', not_sent: 'muted', no_record: 'muted' };
const _INVITE_COLS = '2fr 1.1fr 1.1fr 1.1fr .9fr 1fr';
// One row, factored out of the main component below purely to keep the JSX-as-function-calls
// nesting shallow enough to read (and to get its parens right) -- same reasoning AdminAuditLogTab's
// own per-row rendering keeps a named local var for `expanded`/`fieldDiff` rather than inlining.
// A staged invite = an un-accepted pending_invites record (never emailed, emailed-not-yet-accepted, or overdue). Accepted rows and
// "no invite record" rows have nothing staged to remove.
const _isStaged = (r) => !!r.hasInviteRecord && !r.accountCreatedAt && !r.acceptedAt; // not sent yet: no account created (consumed_at) and no sign-in
function _inviteRow(r, idx, isLast, onOpenPerson, removal = null, reinvite = null) {
  const who = r.profileId
    ? btn({
        onClick: () => onOpenPerson && onOpenPerson(r.profileId), type: 'button',
        style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit' },
      },
        h(Avatar, { name: r.name || r.email, color: roleColor(r.role), size: 22 }),
        div({ style: { minWidth: 0, overflow: 'hidden' } },
          div({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.name || r.email),
          (r.name || r.loc) ? div({ style: { fontSize: 10.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, [r.name ? r.email : null, r.invitedAt && r.invitedTo && r.invitedTo.toLowerCase() !== String(r.email).toLowerCase() ? `invited at ${r.invitedTo}` : null, r.loc ? sName(r.loc) : null].filter(Boolean).join(' · ')) : null))
    : div({ style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
        h(Avatar, { name: r.name || r.email, color: roleColor(r.role), size: 22 }),
        div({ style: { minWidth: 0, overflow: 'hidden' } },
          div({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.name || r.email),
          (r.name || r.loc) ? div({ style: { fontSize: 10.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, [r.name ? r.email : null, r.invitedAt && r.invitedTo && r.invitedTo.toLowerCase() !== String(r.email).toLowerCase() ? `invited at ${r.invitedTo}` : null, r.loc ? sName(r.loc) : null].filter(Boolean).join(' · ')) : null));
  const statusCell = div(null,
    h(StatusPill, { label: _INVITE_STATUS_LABEL[r.status] || r.status, tone: _INVITE_STATUS_TONE[r.status] || 'muted' }),
    r.daysSinceInvite != null
      ? div({ style: { fontSize: 10.5, color: r.status === 'stale' ? 'var(--crit)' : 'var(--text3)', marginTop: 2 } },
          `${r.daysSinceInvite} day${r.daysSinceInvite === 1 ? '' : 's'} since invite`)
      : null);
  return div({
    key: r.email, style: {
      display: 'grid', gridTemplateColumns: _INVITE_COLS, gap: 12, alignItems: 'center', padding: '9px 14px', minWidth: 720,
      borderBottom: isLast ? 'none' : '.5px solid var(--bdr)', background: idx % 2 ? 'var(--surf2)' : 'transparent',
    },
  },
    who,
    span({ style: { fontSize: 11.5, color: 'var(--text2)' } }, r.invitedAt ? fmtDate(String(r.invitedAt).slice(0, 10)) : (r.hasInviteRecord ? 'Not yet' : '—')),
    span({ style: { fontSize: 11.5, color: 'var(--text2)' } }, r.acceptedAt ? fmtDate(String(r.acceptedAt).slice(0, 10)) : '—'),
    span({ style: { fontSize: 11.5, color: 'var(--text2)' }, title: r.lastLogin ? new Date(r.lastLogin).toLocaleString() : undefined }, fmtLastLogin(r.lastLogin)),
    statusCell,
    div({ style: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' } },
    reinvite && (r.status === 'pending' || r.status === 'stale')
      ? btn({ type: 'button', disabled: reinvite.busy, onClick: () => reinvite.onOne(r.email), 'aria-label': `Re-invite ${r.email}`,
          title: 'Send a fresh sign-in link (good for 7 days)',
          style: { padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 11, cursor: reinvite.busy ? 'default' : 'pointer' } },
          reinvite.sentEmails.has(r.email) ? 'Sent' : 'Re-invite')
      : null,
    removal && _isStaged(r)
      ? btn({ type: 'button', disabled: removal.busy, onClick: () => removal.onRemoveOne(r), 'aria-label': `Remove staged invite for ${r.email}`,
          style: { padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--crit)', fontWeight: 700, fontSize: 11, cursor: removal.busy ? 'default' : 'pointer' } }, 'Remove')
      : null),
  );
}
function AdminInviteStatusTab({ report, onOpenPerson, canRemove = false, onChanged, canReinvite = false, pendingInvites = [] }) {
  const [statusFilter, setStatusFilter] = useState(null); // null = all
  // "Who still hasn't signed in" (owner ask 2026-12-21/22): People list, or counts By store / By patch
  // with one-click re-invite. A re-invite sends a fresh 7-day sign-in link through the same
  // sendStagedInvite path the Users panel uses (and resets invited_at, so the 7-day clock restarts).
  const [view, setView] = useState('people');
  const [reBusy, setReBusy] = useState(false);
  const [reMsg, setReMsg] = useState(null); // { ok, text }
  const [reConfirmKey, setReConfirmKey] = useState(null);
  const [sentEmails, setSentEmails] = useState(() => new Set());
  const inviteByEmail = useMemo(() => new Map((pendingInvites || []).map(i => [String(i.email || '').toLowerCase(), i])), [pendingInvites]);
  async function runReinvite(emails, label) {
    const list = emails.map(e => inviteByEmail.get(String(e).toLowerCase())).filter(Boolean);
    if (!list.length) { setReMsg({ ok: false, text: 'Nothing to re-invite there.' }); return; }
    setReBusy(true); setReMsg(null);
    try {
      const { sendStagedInvites } = await import('../lib/staged-invite-send.js');
      // grantAdmin/superAdmin deliberately off: a re-invite only sends a fresh link. The staged admin grant was applied on
      // the first send; re-applying it could undo a later promotion (e.g. drop a super admin back to admin).
      const { results, sent, failed } = await sendStagedInvites(supabase, list.map(i => ({ email: i.email, role: i.role, accessType: i.accessType, stagedName: i.stagedName, grantAdmin: false, superAdmin: false })),
        { note: 'Re-invited from Invite Status', onProgress: ({ done, total }) => setReMsg({ ok: true, text: `Sending ${done} of ${total}…` }) });
      setSentEmails(prev => { const n = new Set(prev); for (const [e, r] of Object.entries(results)) if (r.ok) n.add(e); return n; });
      const firstErr = Object.values(results).find(r => !r.ok)?.msg;
      setReMsg({ ok: !failed, text: failed ? `Re-invited ${sent} of ${sent + failed} (${label}). ${firstErr || ''}` : `Re-invited ${sent} (${label}). Each got a fresh link good for 7 days.` });
      setReConfirmKey(null);
      if (onChanged) await onChanged();
    } finally { setReBusy(false); }
  }
  const reinvite = canReinvite ? { busy: reBusy, sentEmails, onOne: (email) => runReinvite([email], email) } : null;
  const groups = useMemo(() => view === 'people' ? [] : inviteStatusByGroup(report, { groupBy: view, storeLabel: sName }), [report, view]);
  // Removing staged invites (owner ask, 2026-12-16): one at a time or every staged-not-sent invite at once. Both ask in the
  // shared popup first (2026-12-31: the old bar and inline Remove / Keep were easy to miss or double-tap on a phone). Only un-accepted pending_invites rows are ever touched.
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeMsg, setRemoveMsg] = useState(null); // { ok, text }
  async function runRemove(emails, label) {
    setRemoveBusy(true); setRemoveMsg(null);
    try {
      const res = await deletePendingInvites(emails);
      if (res.error) setRemoveMsg({ ok: false, text: `Could not remove ${label}: ${res.error}${res.removed ? ` (${res.removed} removed before the error)` : ''}` });
      else setRemoveMsg({ ok: true, text: res.removed ? `Removed ${res.removed} staged invite${res.removed === 1 ? '' : 's'}.` : 'Nothing was removed: those invites are no longer staged.' });
      if (onChanged) await onChanged();
    } finally { setRemoveBusy(false); }
  }
  const notSentRows = report.rows.filter(r => r.status === 'not_sent');
  const notSentEmails = notSentRows.map(r => r.email);
  async function removeOneStaged(r) {
    if (await confirmAction({ timeOff: true, title: `Remove the invite for ${r.name || r.email}?`, confirmLabel: 'Remove invite',
      body: `${r.invitedAt ? 'Their emailed link was already sent.' : 'They have not been emailed.'} This throws away the role, stores and days staged for ${r.email}. It cannot be undone; you would have to add them again.` })) await runRemove([r.email], r.email);
  }
  async function removeAllStaged() {
    const n = notSentRows.length;
    if (await confirmAction({ timeOff: true, title: `Remove ${n} staged invite${n === 1 ? '' : 's'}?`, confirmLabel: `Yes, remove ${n}`, cancelLabel: 'Keep them',
      body: div(null,
        div(null, `Nobody has been emailed. This throws away the role, stores and days staged for ${n === 1 ? 'this person' : 'these people'}. It cannot be undone; you would have to add them again.`),
        h('ul', { style: { margin: '10px 0 0', paddingLeft: 18, maxHeight: 180, overflowY: 'auto' } }, notSentRows.map(r => h('li', { key: r.email }, `${r.name || r.email}${r.loc ? ', ' + sName(r.loc) : ''}`)))) })) await runRemove(notSentEmails, 'the staged invites');
  }
  const removal = canRemove ? { busy: removeBusy, onRemoveOne: removeOneStaged } : null;
  const [search, setSearch] = useState('');
  // CSV/PDF export (item 1, Rowan's reports-scoping pass, owner-approved 2026-12-13: "Yes to the
  // csv and pdf. On all.") -- exports the FULL report (every status), same "export isn't bound to
  // whatever filter happens to be on screen" convention every other export in this file already
  // follows (e.g. Balances Report's CSV always includes every bucket regardless of the on-screen
  // toggle state). Same shared exportReportCSV/exportReportPDF + busy-state convention as every
  // other export button here.
  const fileBase = `time-off-invite-status_${new Date().toISOString().slice(0, 10)}`;
  function doExportCsv() {
    const { headers, rows } = inviteAcceptanceReportCsvRows(report, {
      statusLabelOf: s => _INVITE_STATUS_LABEL[s] || s, locLabelOf: sName, generatedAt: new Date().toLocaleString(),
    });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = inviteAcceptanceReportCsvRows(report, { statusLabelOf: s => _INVITE_STATUS_LABEL[s] || s, locLabelOf: sName, generatedAt });
      await exportReportPDF({ filename: fileBase, title: 'Invite Status', subtitle: `Generated ${generatedAt}`, headers, rows });
    } finally {
      setPdfStatus('idle');
    }
  }
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return report.rows
      .filter(r => !statusFilter || r.status === statusFilter)
      .filter(r => !term || nameMatches(r.name, term) || r.email.toLowerCase().includes(term) || (r.loc ? sName(r.loc).toLowerCase().includes(term) : false));
  }, [report.rows, statusFilter, search]);
  const chips = [
    { id: null, label: `All · ${report.counts.total}` },
    { id: 'stale', label: `Link expired · ${report.counts.stale}` },
    { id: 'pending', label: `Invited, not signed in yet · ${report.counts.pending}` },
    { id: 'not_sent', label: `Staged, not sent · ${report.counts.notSent}` },
    { id: 'accepted', label: `Signed in · ${report.counts.accepted}` },
    { id: 'no_record', label: `No invite record · ${report.counts.noRecord}` },
  ];
  const filterBar = card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, chips.map(c =>
      btn({
        key: String(c.id), type: 'button', onClick: () => setStatusFilter(c.id),
        style: {
          padding: '6px 12px', borderRadius: 999, border: `1px solid ${statusFilter === c.id ? 'var(--accent,#f5bc00)' : 'var(--bdr)'}`,
          background: statusFilter === c.id ? 'var(--accent,#f5bc00)' : 'transparent', color: statusFilter === c.id ? '#1a1300' : 'var(--text2)',
          fontWeight: 700, fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap',
        },
      }, c.label)
    )),
    h(SearchInput, {
      type: 'text', placeholder: 'Search by name or email…', value: search, onChange: e => setSearch(e.target.value),
      style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5, width: '100%', maxWidth: 320 },
    }),
  ));
  const headerRow = div({
    style: {
      display: 'grid', gridTemplateColumns: _INVITE_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 720,
      fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em',
    },
  }, span(null, 'Name / email / location'), span(null, 'Invited'), span(null, 'Accepted'), span(null, 'Last login'), span(null, 'Status'), span(null, ''));
  const listBody = !rows.length
    ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
        report.rows.length ? 'No invites match these filters.' : 'No invites staged yet.')
    : card(div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
        headerRow,
        rows.map((r, idx) => _inviteRow(r, idx, idx === rows.length - 1, onOpenPerson, removal, reinvite)),
      ));
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Onboarding'), h(PageTitle, null, 'Invite Status'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          `Who's been invited and who has actually signed in. A sign-in link lasts ${report.staleDays} days; after that it shows as Link expired and needs a re-invite.`)),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        canRemove && notSentEmails.length ? btn({ type: 'button', onClick: removeAllStaged, disabled: removeBusy,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--crit)', background: 'transparent', color: 'var(--crit)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5 } },
          `Remove all staged, not sent (${notSentEmails.length})`) : null,
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    removeMsg ? div({ role: 'status', style: { fontSize: 12.5, fontWeight: 600, color: removeMsg.ok ? 'var(--good, #2e7d32)' : 'var(--crit)' } }, removeMsg.text) : null,
    reMsg ? div({ role: 'status', 'data-reinvite-msg': true, style: { fontSize: 12.5, fontWeight: 600, color: reMsg.ok ? 'var(--good, #2e7d32)' : 'var(--crit)' } }, reMsg.text) : null,
    h(SegmentedPills, { value: view, onChange: (v) => { setView(v); setReConfirmKey(null); }, options: [
      { id: 'people', label: 'People' }, { id: 'store', label: 'By store' }, { id: 'patch', label: 'By patch' },
    ] }),
    view === 'people' ? filterBar : null,
    view === 'people' ? listBody : h(_InviteGroupTable, { groups, canReinvite, reBusy, reConfirmKey, setReConfirmKey, onReinvite: runReinvite, byLabel: view === 'patch' ? 'Patch' : 'Store' }),
  );
}

// By store / By patch table for Invite Status. Groups with the most people still waiting on a
// sign-in come first. The Re-invite button confirms in the row before sending.
const _GROUP_COLS = '1.8fr .8fr .8fr .9fr .9fr .9fr 1.4fr';
function _InviteGroupTable({ groups, canReinvite, reBusy, reConfirmKey, setReConfirmKey, onReinvite, byLabel }) {
  if (!groups.length) return div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No invites staged yet.');
  const num = (n, tone) => span({ style: { fontSize: 12.5, fontWeight: 700, color: n ? (tone || 'var(--text)') : 'var(--text3)', fontVariantNumeric: 'tabular-nums' } }, String(n));
  return card(div({ 'data-invite-groups': true, style: { overflowX: 'auto', overflowY: 'hidden' } },
    div({ style: { display: 'grid', gridTemplateColumns: _GROUP_COLS, gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 760,
      fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
      span(null, byLabel), span(null, 'Staged'), span(null, 'Signed in'), span(null, 'Not yet'), span(null, 'Link expired'), span(null, 'Not sent'), span(null, '')),
    groups.map((g, idx) => {
      const n = g.reinviteEmails.length;
      const confirming = reConfirmKey === g.key;
      return div({ key: g.key, style: { display: 'grid', gridTemplateColumns: _GROUP_COLS, gap: 12, alignItems: 'center', padding: '9px 14px', minWidth: 760,
        borderBottom: idx === groups.length - 1 ? 'none' : '.5px solid var(--bdr)', background: idx % 2 ? 'var(--surf2)' : 'transparent' } },
        span({ style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text)' } }, g.label),
        num(g.total), num(g.signedIn, 'var(--good)'), num(g.notSignedIn, 'var(--warn)'), num(g.linkExpired, 'var(--crit)'), num(g.notSent),
        !canReinvite || !n ? span(null, '')
          : confirming
            ? div({ style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
                btn({ type: 'button', disabled: reBusy, onClick: () => onReinvite(g.reinviteEmails, g.label),
                  style: { padding: '4px 8px', borderRadius: 6, border: '1px solid var(--accent,#f5bc00)', background: 'var(--accent,#f5bc00)', color: '#1a1300', fontWeight: 700, fontSize: 11, cursor: reBusy ? 'default' : 'pointer' } },
                  reBusy ? 'Sending…' : `Send ${n}`),
                btn({ type: 'button', onClick: () => setReConfirmKey(null),
                  style: { padding: '4px 8px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontWeight: 700, fontSize: 11, cursor: 'pointer' } }, 'Cancel'))
            : btn({ type: 'button', onClick: () => setReConfirmKey(g.key), title: 'Send everyone here who has not signed in a fresh link good for 7 days',
                style: { padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 11, cursor: 'pointer' } },
                `Re-invite ${n}`));
    })));
}

// Payroll Entry List (owner ask, 2026-12-07, fell through a context boundary -- built 2026-12-12).
// For a chosen pay period, every approved Time Off request that overlaps it -- the exact list
// Molly keys into LifeLenz by hand. Loads qsr_employee_pay_period_history's real period
// boundaries itself (loadQsrPayPeriods) to default the picker to "whichever period is currently
// open" (currentOpenPayPeriod, engine/time-off.js) -- Deputy's own payroll reports default the
// same way. That table is wage-gated RLS (admin/owner/do only); a caller outside that role gets
// [] back and this tab falls back to a plain manual Start/End date picker instead (never a
// guessed/computed biweekly anchor -- see this dispatch's own explicit instruction not to build
// one), so the report still works, just without the auto-default.
// One "Amount" cell for a Payroll Entry List row -- factored out so the on-screen list can show a
// visible "(avg)" badge whenever a real 4-pay-period trailing average was substituted, per this
// repo's own standing rule that a newly-automated figure must name its basis rather than look
// indistinguishable from the flat default. `eff` is classifyAndAverage()'s own result (see
// src/engine/payroll-hours.js) -- this function does no classification itself, only rendering.
function _payrollAmountCell(r, eff) {
  const showsRealAvg = eff.source === 'trailing_avg' && displayUnitLabel(eff.policies, r.bucket) === 'hrs';
  return span({ style: { fontSize: 12, color: showsRealAvg ? 'var(--accent,#f5bc00)' : 'var(--text2)', fontWeight: showsRealAvg ? 700 : 400 } },
    r.daysRequested != null ? fmtDaysCount(r.daysRequested, eff.policies, r.bucket) : '—',
    showsRealAvg && h('span', { key: 'avg-badge', title: `Real 4-pay-period trailing average: ${eff.avgHoursPerDay.toFixed(2)} hrs/day`, style: { marginLeft: 4, fontSize: 10, fontWeight: 700, opacity: .8 } }, '(avg)'));
}

// Real trailing-average hours (owner ask, 2026-12-14) -- see
// memory/plan-payroll-hours-trailing-average-2026-12-14.md for the full ask + the three
// AskUserQuestion-locked decisions this implements, and src/engine/payroll-hours.js /
// src/engine/time-off-grants.js for the pure math + classification this component only WIRES.
// `jobCodeTable` reuses the SAME admin-managed-tiers-over-hardcoded-fallback convention every
// other benefit-tier consumer in this file already uses (AdminGrantCarryoverTab/
// AdminEligibilityTab's own identical `benefitTiers.length ? jobCodeTableFromTiers(benefitTiers)
// : GRANT_TABLE_BY_JOB_CODE` line) -- never a third, drifted copy of that fallback rule.
function AdminPayrollEntryTab({ requests, nameOf, storeLabelOf, policies, profileRosterDates = [], benefitTiers = [], roster = [] }) {
  const [periods, setPeriods] = useState([]);
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    let alive = true;
    loadQsrPayPeriods().then(rows => {
      if (!alive) return;
      setPeriods(rows);
      setLoadingPeriods(false);
      if (!touched) {
        const open = currentOpenPayPeriod(rows);
        if (open) { setPeriodStart(open.start); setPeriodEnd(open.end || ''); }
      }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Payroll start-date anchor fallback (owner ask, 2026-12-14/15) -- only kicks in once the real
  // QSRSoft-sourced load has actually resolved (loadingPeriods false) AND come back with nothing
  // (periods.length === 0), so a real load that's still in flight is never pre-empted by the
  // anchor's own computed guess. The real periods always win when they exist -- this never
  // overrides or gets confused with them.
  const anchorPeriods = useMemo(() => {
    if (loadingPeriods || periods.length) return [];
    if (!policies?.payrollStartDate) return [];
    return recentPayPeriodsFromAnchor(policies.payrollStartDate);
  }, [loadingPeriods, periods.length, policies?.payrollStartDate]);
  // Defaults the picker to the anchor-computed "current" period the same way the real-period
  // load above defaults to currentOpenPayPeriod() -- but only once (guarded by `touched`/
  // `periodStart`), and only once anchorPeriods has something to offer (which itself only
  // happens after the real load has come back empty, per the guard above).
  useEffect(() => {
    if (touched || periodStart) return;
    if (!anchorPeriods.length) return;
    setPeriodStart(anchorPeriods[0].start);
    setPeriodEnd(anchorPeriods[0].end || '');
  }, [anchorPeriods, touched, periodStart]);

  const dropdownPeriods = periods.length ? periods : anchorPeriods;
  const periodSource = periods.length ? 'real' : (anchorPeriods.length ? 'anchor' : 'none');

  function pickPeriod(key) {
    setTouched(true);
    if (!key) return;
    const p = dropdownPeriods.find(x => `${x.start}|${x.end || ''}` === key);
    if (p) { setPeriodStart(p.start); setPeriodEnd(p.end || ''); }
  }

  const list = useMemo(() => payrollManualEntryList({ requests, periodStart, periodEnd: periodEnd || null }),
    [requests, periodStart, periodEnd]);

  const jobCodeTable = useMemo(() => benefitTiers.length ? jobCodeTableFromTiers(benefitTiers) : GRANT_TABLE_BY_JOB_CODE, [benefitTiers]);
  const jobTitleCodeByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of profileRosterDates) if (r.personId) m.set(r.personId, r.jobTitleCode);
    return m;
  }, [profileRosterDates]);
  // JTC + Job Title columns (owner ask, 2026-12-14/15) -- roleByPersonId feeds
  // resolveJobTitleDisplay()'s supervisor-and-above fallback (time-off-grants.js); `roster` is
  // the same eligible-roster array every other admin tab in this file already reads role off of.
  const roleByPersonId = useMemo(() => {
    const m = new Map();
    for (const r of roster) if (r.personId) m.set(r.personId, r.role);
    return m;
  }, [roster]);
  function jobTitleFor(personId) {
    return resolveJobTitleDisplay({ jobTitleCode: jobTitleCodeByPersonId.get(personId), jobCodeTable, role: roleByPersonId.get(personId) });
  }

  // geid link + pay-period history (owner ask, 2026-12-14) -- qsr_geid_link is read once per
  // mount (small, admin/owner/do-only, see loadQsrGeidLinks' own header); a caller outside that
  // role gets [] back and every row below simply falls through to the flat admin-set number,
  // same degrade-to-flat posture the pay-period picker above already has for the SAME RLS gate.
  const [geidLinks, setGeidLinks] = useState([]);
  useEffect(() => {
    let alive = true;
    loadQsrGeidLinks().then(rows => { if (alive) setGeidLinks(rows); });
    return () => { alive = false; };
  }, []);
  const geidByPersonId = useMemo(() => new Map(geidLinks.map(l => [l.profileId, l.geid])), [geidLinks]);

  // Only pulls pay-period history for people who (a) are actually in THIS pay period's list and
  // (b) classify as hourly -- never the whole roster, per loadQsrPayPeriodHistoryForGeids' own
  // "scope the read to what this batch actually needs" discipline.
  const geidsNeeded = useMemo(() => {
    const s = new Set();
    for (const r of list.rows) {
      const basis = classifyAndAverage({
        personId: r.personId, bucket: r.bucket, jobTitleCode: jobTitleCodeByPersonId.get(r.personId),
        payBasisOverrides: policies?.payBasisOverrides, jobCodeTable, policies,
      }).basis;
      if (basis !== 'hourly') continue;
      const geid = geidByPersonId.get(r.personId);
      if (geid) s.add(geid);
    }
    return [...s];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.rows, jobTitleCodeByPersonId, geidByPersonId, policies, jobCodeTable]);

  const [payHistoryByGeid, setPayHistoryByGeid] = useState(new Map());
  useEffect(() => {
    let alive = true;
    if (!geidsNeeded.length) { setPayHistoryByGeid(new Map()); return; }
    loadQsrPayPeriodHistoryForGeids(geidsNeeded).then(rows => {
      if (alive) setPayHistoryByGeid(avgHoursPerDayByGeid(rows));
    });
    return () => { alive = false; };
  }, [geidsNeeded]);

  const avgHoursPerDayByPersonId = useMemo(() => {
    const m = new Map();
    for (const [personId, geid] of geidByPersonId) {
      const avg = payHistoryByGeid.get(geid);
      if (avg) m.set(personId, avg.avgHoursPerDay);
    }
    return m;
  }, [geidByPersonId, payHistoryByGeid]);

  // The one place both the on-screen list and the CSV/PDF export below resolve a row's
  // effective display policies -- so the two can never disagree on whether a given row got the
  // real trailing average or the flat default.
  function effectiveFor(r) {
    return classifyAndAverage({
      personId: r.personId, bucket: r.bucket, jobTitleCode: jobTitleCodeByPersonId.get(r.personId),
      payBasisOverrides: policies?.payBasisOverrides, jobCodeTable, avgHoursPerDayByPersonId, policies,
    });
  }

  // Grouped by store, people A-Z within each -- same grouping/sort convention Balances Report's
  // own per-store detail (balanceDetailGroups, above) already uses, so this never invents a
  // second "how to order a store-scoped list" rule. District/patch (no loc) sorts last.
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of list.rows) {
      const key = r.loc || '__district';
      if (!m.has(key)) m.set(key, { loc: r.loc, rows: [] });
      m.get(key).rows.push(r);
    }
    const ordered = [...m.values()].sort((a, b) => (a.loc ? storeLabelOf(a.loc) : '￿').localeCompare(b.loc ? storeLabelOf(b.loc) : '￿'));
    for (const g of ordered) g.rows.sort((a, b) => nameOf(a.personId).localeCompare(nameOf(b.personId)) || a.startDate.localeCompare(b.startDate));
    return ordered;
  }, [list.rows, nameOf, storeLabelOf]);

  // CSV/PDF export (item 1, Rowan's reports-scoping pass, owner-approved 2026-12-13) -- the exact
  // same rows the on-screen grouped list shows for the currently-chosen period, flattened to one
  // list (same "export is a flat table even when the screen groups for readability" convention
  // timeOffDetailReportCsvRows already follows). Disabled with nothing chosen/nothing to export,
  // same as every button-disabled-on-empty-state convention elsewhere in this file.
  const fileBase = `time-off-payroll-entry_${periodStart || 'no-period'}_${periodEnd || 'open'}`;
  function doExportCsv() {
    const { headers, rows } = payrollManualEntryListCsvRows(list, {
      nameOf, storeLabelOf, bucketLabelOf: b => BUCKET_LABEL[b] || b, policies, generatedAt: new Date().toLocaleString(),
      jobTitleCodeByPersonId, payBasisOverrides: policies?.payBasisOverrides, jobCodeTable, avgHoursPerDayByPersonId, roleByPersonId,
    });
    exportReportCSV({ filename: fileBase, headers, rows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows } = payrollManualEntryListCsvRows(list, {
        nameOf, storeLabelOf, bucketLabelOf: b => BUCKET_LABEL[b] || b, policies, generatedAt,
        jobTitleCodeByPersonId, payBasisOverrides: policies?.payBasisOverrides, jobCodeTable, avgHoursPerDayByPersonId, roleByPersonId,
      });
      await exportReportPDF({
        filename: fileBase, title: 'Payroll Entry List',
        subtitle: `${periodStart ? fmtDate(periodStart) : '—'} – ${periodEnd ? fmtDate(periodEnd) : '(open)'} · Generated ${generatedAt}`,
        headers, rows,
      });
    } finally {
      setPdfStatus('idle');
    }
  }

  // JTC + Job Title (owner ask, 2026-12-14/15) added as two trailing columns.
  const COLS = '1.3fr .9fr .8fr 1.1fr .8fr .6fr .9fr';
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Payroll'), h(PageTitle, null, 'Payroll Entry List'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          'Every approved Time Off request for the chosen pay period -- the list to key into LifeLenz manually, since Time Off isn’t auto-synced there yet.')),
      !!list.rows.length && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
      // Three-way state (owner ask, 2026-12-14/15): real QSRSoft-sourced periods / anchor-
      // computed periods (payrollStartDate set, no real data) / neither (plain manual only).
      // Never conflated -- `periodSource` names exactly which one is live right now.
      !loadingPeriods && periodSource === 'none' && div({ style: { fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic' } },
        'No real pay-period data visible to this account (pay-period history is wage-gated to Owner/Admin/DO), and no payroll start date anchor is set yet -- enter the period\'s start and end dates directly below, or add a payroll start date in Settings > Grant & Carryover to get an automatic dropdown.'),
      !loadingPeriods && periodSource === 'anchor' && div({ style: { fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic' } },
        'Showing recent pay periods computed from your payroll start date anchor (Settings > Grant & Carryover) -- not the real QSRSoft-confirmed periods, which aren\'t visible to this account. These are estimated from the 14-day cadence, not pulled data.'),
      div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
        !!dropdownPeriods.length && div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Jump to a recent pay period'),
          h('select', {
            value: `${periodStart}|${periodEnd || ''}`, onChange: e => pickPeriod(e.target.value),
            style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' },
          },
            h('option', { value: '' }, '— choose a period —'),
            dropdownPeriods.map(p => h('option', { key: `${p.start}|${p.end || ''}`, value: `${p.start}|${p.end || ''}` },
              `${fmtDate(p.start)} – ${p.end ? fmtDate(p.end) : '(open)'}`)))),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Start'),
          h('input', { type: 'date', value: periodStart, onChange: e => { setTouched(true); setPeriodStart(e.target.value); },
            style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'End'),
          h('input', { type: 'date', value: periodEnd, onChange: e => { setTouched(true); setPeriodEnd(e.target.value); },
            style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      ),
    )),
    !periodStart ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Choose a start date to see the list.')
    : !list.rows.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
        'No approved Time Off requests overlap this pay period.')
    : div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, `${list.count} approved request${list.count === 1 ? '' : 's'} to key in.`),
        groups.map(g => card(div(null,
          div({ style: { padding: '10px 14px', fontWeight: 700, fontSize: 13, borderBottom: '.5px solid var(--bdr)' } },
            g.loc ? storeLabelOf(g.loc) : 'District/patch'),
          div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
            div({ style: { display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 760,
              fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
              span(null, 'Name'), span(null, 'Type'), span(null, 'Amount'), span(null, 'Dates'), span(null, 'Requested'), span(null, 'JTC'), span(null, 'Job Title')),
            g.rows.map((r, idx) => {
              const { jtc, jobTitle } = jobTitleFor(r.personId);
              return div({ key: r.id, style: {
                display: 'grid', gridTemplateColumns: COLS, gap: 10, alignItems: 'center', padding: '9px 14px', minWidth: 760,
                borderBottom: idx < g.rows.length - 1 ? '.5px solid var(--bdr)' : 'none', background: idx % 2 ? 'var(--surf2)' : 'transparent',
              } },
                span({ style: { fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, nameOf(r.personId)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, BUCKET_LABEL[r.bucket] || r.bucket),
                _payrollAmountCell(r, effectiveFor(r)),
                span({ style: { fontSize: 12, color: 'var(--text2)' } }, r.startDate === r.endDate ? fmtDate(r.startDate) : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`),
                span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, r.requestedAt ? fmtDate(String(r.requestedAt).slice(0, 10)) : '—'),
                span({ style: { fontSize: 11.5, color: 'var(--text3)' } }, jtc || '—'),
                span({ style: { fontSize: 12, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, jobTitle || '—'),
              );
            }),
          ),
        ))),
      ),
  );
}

// One row of the Audit Log viewer, factored out (Admin Actions export, item 3, 2026-12-13 pass)
// so the general Audit Log tab and the admin-action-only tab below render an audit row
// IDENTICALLY -- same name-shown==name-opened invariant on the actor, same plain-English
// summary + "Details" field-diff expand -- rather than drifting into two slightly different
// implementations of "what one audit row looks like."
function _auditLogRow(r, idx, isLast, { roster, nameOf, storeLabelOf, onOpenPerson, expandedId, setExpandedId }) {
  const expanded = expandedId === r.id;
  const details = timeOffAuditDetails(r, { nameOf, storeLabelOf, fmtDate });
  return div({ key: r.id, style: { borderBottom: isLast ? 'none' : '.5px solid var(--bdr)', background: idx % 2 ? 'var(--surf2)' : 'transparent' } },
    div({ style: { display: 'grid', gridTemplateColumns: '1.1fr 1.1fr 1.3fr 3fr', gap: 12, padding: '9px 14px', alignItems: 'center', justifyItems: 'start', minWidth: 760 } },
      span({ style: { fontSize: 11, color: 'var(--text3)', whiteSpace: 'nowrap' } },
        r.createdAt ? new Date(r.createdAt).toLocaleString() : '—'),
      // Clicking opens the ACTOR's own profile -- that's who's named/avatared in this column, so
      // what you click must match what you clicked on (AdminDenialsTab's own row button has the
      // same name-shown == name-opened invariant). The subject -- who the action was ABOUT, when
      // it differs from the actor -- is named in the summary text instead, same as every other
      // report in this file folds a second person's name into prose rather than a second avatar.
      r.actorId
        ? btn({ onClick: () => onOpenPerson && onOpenPerson(r.actorId), type: 'button',
            style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, background: 'none', border: 'none', padding: 0, cursor: onOpenPerson ? 'pointer' : 'default', textAlign: 'left', font: 'inherit', color: 'inherit' } },
            h(Avatar, { name: r.actorName, color: roleColor(roster.find(x => x.personId === r.actorId)?.role), size: 22 }),
            span({ style: { fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.actorName))
        : div({ style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
            h(Avatar, { name: r.actorName, color: roleColor(roster.find(x => x.personId === r.actorId)?.role), size: 22 }),
            span({ style: { fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.actorName)),
      h(StatusPill, { label: auditActionLabel(r.action), tone: 'muted' }),
      div({ style: { fontSize: 12, color: 'var(--text)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        span(null, r.summary || auditActionLabel(r.action)),
        details.length > 0 && btn({ onClick: () => setExpandedId(expanded ? null : r.id), type: 'button',
          style: { background: 'none', border: 'none', color: 'var(--accent,#f5bc00)', fontWeight: 700, fontSize: 11, cursor: 'pointer', padding: 0, whiteSpace: 'nowrap' } },
          expanded ? 'Hide details' : 'Details')),
    ),
    // Words only (owner, 2027-01-01: "not very useful or clear. need to clean up"). The full record stays in the database.
    expanded && div({ 'data-audit-details': '', style: { margin: '0 14px 12px', padding: '8px 10px', borderRadius: 8, background: 'var(--surf)', border: '.5px solid var(--bdr)', display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: 'var(--text2)' } },
      details.map((d, i) => div({ key: i }, h('b', { style: { color: 'var(--text)' } }, `${d.label}: `), d.text))),
  );
}

// Generous -- the live table is 65 rows total as of this build; this just gives real headroom
// before anyone has to think about pagination.
const _AUDIT_LOAD_LIMIT = 5000;

function AdminAuditLogTab({ roster, nameOf, storeLabelOf, onOpenPerson }) {
  const [auditLog, setAuditLog] = useState([]);
  const [loadingLog, setLoadingLog] = useState(true);
  const [loadErr, setLoadErr] = useState(null);
  useEffect(() => {
    let alive = true;
    setLoadingLog(true);
    loadTimeOffAuditLog({ limit: _AUDIT_LOAD_LIMIT }).then(rows => {
      if (!alive) return;
      setAuditLog(rows);
      setLoadingLog(false);
    }).catch(e => { if (alive) { setLoadErr(e?.message || 'Could not load the audit log.'); setLoadingLog(false); } });
    return () => { alive = false; };
  }, []);

  const [actionFilter, setActionFilter] = useState(null); // null = all; else a Set of action ids
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [personSearch, setPersonSearch] = useState('');
  const [expandedId, setExpandedId] = useState(null);

  // Real distinct actions, derived from the batch actually loaded -- never a hardcoded list (see
  // header comment), so a future action type this file hasn't been taught a nice label for still
  // shows up as its own filter chip (auditActionLabel() prettifies it generically).
  const lines = useMemo(() => tidyAuditLog(auditLog), [auditLog]);
  const presentActions = useMemo(() => distinctAuditActions(lines), [lines]);
  function toggleAction(id) {
    setActionFilter(cur => {
      const base = cur ? new Set(cur) : new Set(presentActions);
      if (base.has(id)) base.delete(id); else base.add(id);
      // Selecting "every present action" is the same as no filter -- collapse back to null so a
      // freshly-loaded batch with a brand-new action type isn't silently excluded just because it
      // didn't exist yet when "all" was last toggled on.
      return base.size === presentActions.length ? null : base;
    });
  }

  const rows = useMemo(() => {
    const search = personSearch.trim().toLowerCase();
    return lines
      .filter(e => !actionFilter || actionFilter.has(e.action))
      .filter(e => !dateFrom || String(e.createdAt || '').slice(0, 10) >= dateFrom)
      .filter(e => !dateTo || String(e.createdAt || '').slice(0, 10) <= dateTo)
      .map(e => {
        const subjectId = auditEntrySubjectPersonId(e);
        const actorName = e.actorId ? nameOf(e.actorId) : 'System (automated)';
        const subjectName = subjectId ? nameOf(subjectId) : null;
        const summary = timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate });
        return { ...e, subjectId, actorName, subjectName, summary };
      })
      .filter(e => !search || nameMatches(e.actorName, search) || nameMatches(e.subjectName, search))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [lines, actionFilter, dateFrom, dateTo, personSearch, nameOf, storeLabelOf]);

  const anyFilterActive = !!actionFilter || !!dateFrom || !!dateTo || !!personSearch.trim();
  function clearFilters() { setActionFilter(null); setDateFrom(''); setDateTo(''); setPersonSearch(''); }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div(null, h(Eyebrow, null, 'Accountability'), h(PageTitle, null, 'Audit Log'),
      div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
        `Everything that was done in Time Off, newest first${loadingLog ? '' : `. Showing ${rows.length} of ${lines.length}`}.`)),
    card(div({ style: { padding: 14, display: 'flex', flexDirection: 'column', gap: 10 } },
      div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'From'),
          h('input', { type: 'date', value: dateFrom, onChange: e => setDateFrom(e.target.value),
            style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'To'),
          h('input', { type: 'date', value: dateTo, onChange: e => setDateTo(e.target.value),
            style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
        div({ style: { flex: '1 1 200px' } }, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'Person (who did it, or who it was about)'),
          h(SearchInput, { type: 'text', value: personSearch, onChange: e => setPersonSearch(e.target.value), placeholder: 'Search by name…',
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12.5 } })),
        anyFilterActive && btn({ onClick: clearFilters, type: 'button',
          style: { padding: '8px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' } },
          'Clear filters'),
      ),
      div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text2)' } }, 'Action type'),
        div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, presentActions.map(id => {
          const on = !actionFilter || actionFilter.has(id);
          return btn({
            key: id, type: 'button', onClick: () => toggleAction(id),
            style: {
              padding: '6px 12px', borderRadius: 999, border: `1px solid ${on ? 'var(--accent,#f5bc00)' : 'var(--bdr)'}`,
              background: on ? 'var(--accent,#f5bc00)' : 'transparent', color: on ? '#1a1300' : 'var(--text2)',
              fontWeight: 700, fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap',
            },
          }, auditActionLabel(id));
        })),
        !presentActions.length && !loadingLog && div({ style: { fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic' } }, 'No logged actions yet.'),
      ),
    )),
    loadErr && div({ style: { padding: '10px 14px', borderRadius: 10, background: 'var(--surf2)', border: '.5px solid var(--crit)', fontSize: 12, color: 'var(--crit)' } }, loadErr),
    loadingLog ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Loading audit log…')
      : !rows.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } },
          anyFilterActive ? 'No audit entries match these filters.' : 'No audit entries on file yet.')
      : card(div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
          div({ style: { display: 'grid', gridTemplateColumns: '1.1fr 1.1fr 1.3fr 3fr', gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 760,
            fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
            span(null, 'When'), span(null, 'Who'), span(null, 'Action'), span(null, 'What changed')),
          rows.map((r, idx) => _auditLogRow(r, idx, idx === rows.length - 1, { roster, nameOf, storeLabelOf, onOpenPerson, expandedId, setExpandedId })))),
  );
}

// Admin Actions report (item 3, Rowan's reports-scoping pass, owner-approved 2026-12-13) --
// "admin-initiated actions only... scoped by the existing location-tier picker and a date
// range." Reuses the exact same audit-log engine (timeOffAdminActionReport, engine/time-off.js --
// see its own header for how "admin-initiated" is measured off the action string) and the exact
// same plain-English summary/field-diff renderer (_auditLogRow, timeOffAuditEntrySummary,
// timeOffAuditFieldDiff) the general Audit Log tab above already uses -- this tab's own new work
// is only the admin-initiated filter, the location-tier scope wrapper (via AdminReportsTab's
// shared scope card), and export. Loads its OWN copy of the audit log (same
// self-contained-per-tab convention AdminAuditLogTab already uses, same _AUDIT_LOAD_LIMIT) rather
// than sharing detailAuditLog/Detail's own narrower load.
function AdminActionAuditTab({ requests, roster, nameOf, storeLabelOf, onOpenPerson, scopeLocs, scopePersonId, scopeLabel }) {
  const [auditLog, setAuditLog] = useState([]);
  const [loadingLog, setLoadingLog] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoadingLog(true);
    loadTimeOffAuditLog({ limit: _AUDIT_LOAD_LIMIT }).then(rows => { if (alive) { setAuditLog(rows); setLoadingLog(false); } });
    return () => { alive = false; };
  }, []);

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedId, setExpandedId] = useState(null);

  const report = useMemo(() => timeOffAdminActionReport({
    auditLog, requests, roster, scopeLocs, scopePersonId, dateFrom: dateFrom || null, dateTo: dateTo || null,
  }), [auditLog, requests, roster, scopeLocs, scopePersonId, dateFrom, dateTo]);

  // Same actorName/subjectName/summary enrichment AdminAuditLogTab's own `rows` useMemo already
  // does, so _auditLogRow renders identically either way.
  const rows = useMemo(() => report.rows.map(e => ({
    ...e,
    actorName: e.actorId ? nameOf(e.actorId) : 'System (automated)',
    subjectName: e.subjectId ? nameOf(e.subjectId) : null,
    summary: timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate }),
  })), [report.rows, nameOf, storeLabelOf]);

  const fileBase = `time-off-admin-actions_${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-')}`;
  function doExportCsv() {
    const { headers, rows: csvRows } = timeOffAdminActionReportCsvRows(report, { nameOf, storeLabelOf, generatedAt: new Date().toLocaleString() });
    exportReportCSV({ filename: fileBase, headers, rows: csvRows });
  }
  const [pdfStatus, setPdfStatus] = useState('idle');
  async function doExportPdf() {
    setPdfStatus('busy');
    try {
      const generatedAt = new Date().toLocaleString();
      const { headers, rows: csvRows } = timeOffAdminActionReportCsvRows(report, { nameOf, storeLabelOf, generatedAt });
      await exportReportPDF({ filename: fileBase, title: 'Admin Actions', subtitle: `${scopeLabel} · Generated ${generatedAt}`, headers, rows: csvRows });
    } finally {
      setPdfStatus('idle');
    }
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Accountability · admin-initiated only · any scope'), h(PageTitle, null, 'Admin Actions'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)', marginTop: 2 } },
          'Manual grants, overrides, auto-grant applications, holiday/retroactive staged awards, account and settings changes -- never a self-service request submission or draft.')),
      !loadingLog && !!rows.length && div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ onClick: doExportCsv,
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' } },
          phLabel('download-simple', 'Export CSV')),
        btn({ onClick: doExportPdf, disabled: pdfStatus === 'busy',
          style: { padding: '9px 14px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', cursor: pdfStatus === 'busy' ? 'default' : 'pointer', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', opacity: pdfStatus === 'busy' ? .6 : 1 } },
          pdfStatus === 'busy' ? 'Generating PDF…' : phLabel('download-simple', 'PDF')))),
    card(div({ style: { padding: 14, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'From'),
        h('input', { type: 'date', value: dateFrom, onChange: e => setDateFrom(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      div(null, lbl({ style: { fontSize: 11, color: 'var(--text2)', display: 'block', marginBottom: 4 } }, 'To'),
        h('input', { type: 'date', value: dateTo, onChange: e => setDateTo(e.target.value),
          style: { padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)' } })),
      (dateFrom || dateTo) && btn({ onClick: () => { setDateFrom(''); setDateTo(''); }, type: 'button',
        style: { padding: '8px 12px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' } },
        'Clear dates'),
    )),
    loadingLog ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'Loading audit log…')
      : !rows.length ? div({ style: { padding: '24px 14px', textAlign: 'center', fontSize: 12, color: 'var(--text3)' } }, 'No admin-initiated actions match this scope and date range.')
      : card(div({ style: { overflowX: 'auto', overflowY: 'hidden' } },
          div({ style: { display: 'grid', gridTemplateColumns: '1.1fr 1.1fr 1.3fr 3fr', gap: 12, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', minWidth: 760,
            fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } },
            span(null, 'When'), span(null, 'Who'), span(null, 'Action'), span(null, 'What changed')),
          rows.map((r, idx) => _auditLogRow(r, idx, idx === rows.length - 1, { roster, nameOf, storeLabelOf, onOpenPerson, expandedId, setExpandedId })))),
  );
}

// Pure (no hooks, no Supabase) so the flat/nested restructure's actual RULE is independently
// testable without mounting the whole shell -- same reasoning as blackoutOverrideInfo() above.
// See TimeOffPanel's own call site for the full "why flat, why these tabs, why the Approvals
// judgment call" writeup; this is just the resulting list, extracted so a test can assert the
// rule directly rather than through a full render.
// Consolidated 2026-12-06 (owner follow-up: "reports and settings still not consolidated?").
// 'sync' (Sync Exceptions) moved from its own peer tab to a sub-section INSIDE 'reports' (see
// AdminReportsTab's own sub-nav); 'routing' and 'policies' merged into one 'settings' tab (see
// AdminSettingsTab). Six flat peer tabs for an admin now, not eight -- the tab BAR is what the
// owner meant by "run on with one another" this round, same spirit as the earlier flat-vs-nested
// pass, just one level further: fewer top-level tabs, with the former tabs' real functionality
// still fully reachable as sub-sections, not removed or hidden.
//
// `iManageDirectReports` (added same night, additive/optional -- every existing call site that
// passes only {isAdmin, iOversee} is unaffected) is true for a GM+ who has at least one direct
// report per buildDirectReports() -- the "propose a balance change for my own direct reports"
// surface this dispatch adds. Shown REGARDLESS of isAdmin (a Time Off Admin who also manages
// people keeps seeing it too -- same "every employee-visible tab is still a valid admin tab"
// invariant this function's own header comment already promises, which a `!isAdmin` guard here
// would have quietly broken: flipping the Employee/Admin preview toggle while sitting on this tab
// would otherwise land on a tab no longer in either tab bar). It's additive to, not a replacement
// for, Users & Balances -- a Time Off Admin already has the full screen; this is just a lighter-
// weight "my people only" view they can also use. Not folded into the existing Approvals tab
// either: that tab is about TIME OFF REQUEST decisions; the propose step here is a different
// action with no decision for the proposer to make, by a different population of viewer.
// `(isAdmin || iOversee) && settings` (changed 2026-12-08, approver settings-visibility
// dispatch -- memory/finding-approver-settings-visibility-2026-12-08.md) -- a non-admin approver
// now gets a Settings tab too, but AdminSettingsTab itself renders it in `readOnly` mode and
// restricted to the Grant & Carryover / Blackout Dates sections for that viewer (see that
// component and the main panel's own call site below). `users`/`reports` THEMSELVES stay
// isAdmin-only, unchanged.
//
// ⚠️ CORRECTED 2026-12-09 -- the line this replaced used to end "...an approver has no business
// case for either," which this same follow-up dispatch made false: an approver now DOES have a
// business case, just not via the admin-only `users` id. `iManageHierarchy` (owner ask, live,
// 2026-12-09, follow-up to the force-relogin hierarchy widening -- "I just want them to see their
// people and be able to reset login if needed. No add or remove abilities for them.") adds a
// SEPARATE, narrower `my-people` tab instead of widening `users` itself: true whenever
// rosterUnderHierarchy() (engine/time-off.js) resolves at least one row for this caller, over the
// FULL hierarchy (not just one level, unlike `iManageDirectReports` below) -- the SAME predicate
// that already gates the force-relogin button itself, so the tab and the button can never
// disagree about who it applies to. Shown REGARDLESS of isAdmin, same "additive, every employee-
// visible tab is still a valid admin tab" posture `iManageDirectReports` below already has.
//
// `scopedReports` (owner ask, 2026-12-14 -- see scopedReportsLock()'s own header comment above for
// the full rationale) widens the admin-only `reports` id to a non-admin AS/OM/DO who manages a
// real group, same "additive" posture as `iManageHierarchy`/`iManageDirectReports` -- it never
// WIDENS what `isAdmin` unlocks (users/announcements/settings-write stay isAdmin-only, unchanged),
// it only lets a second, narrower population reach the SAME tab id, which AdminReportsTab itself
// then renders in locked, 3-section form for that population (its own `scopeLock` prop).
export function visibleTimeOffTabs({ isAdmin, iOversee, iManageDirectReports = false, iManageHierarchy = false, scopedReports = false, gmMessages = false }) {
  return [
    { id: 'request', label: 'My Time Off' },
    // Team Calendar is for people who approve, manage or administer (owner, 2026-12-28: "remove team calendar from view of
    // anyone who can only request time off"). It comes and goes with Approvals.
    (isAdmin || iOversee || iManageDirectReports || iManageHierarchy || scopedReports) && { id: 'calendar', label: 'Team Calendar' },
    (isAdmin || iOversee) && { id: 'approvals', label: 'Approvals' },
    iManageDirectReports && { id: 'team-balances', label: 'My Team' },
    iManageHierarchy && { id: 'my-people', label: 'My People' },
    // A GM messaging their own store's managers (owner, 2027-01-01). Only while Settings > Teams has it on.
    gmMessages && { id: 'messages', label: 'Messages' },
    isAdmin && { id: 'users', label: 'Users' },
    // Record Time Off (owner ask, 2026-12-20; renamed from Record Vacation 2026-12-21) -- same admin gate as
    // Users. The id stays 'record-vacation' so saved links and tests keep working.
    isAdmin && { id: 'record-vacation', label: 'Record Time Off' },
    (isAdmin || scopedReports) && { id: 'reports', label: 'Reports' },
    // Announcements (owner ask, live, 2026-12-12) -- admin-only, same tier as Users/Reports, not
    // the approver's lighter (isAdmin || iOversee) tier Settings gets: composing a forced-splash
    // broadcast is a strictly stronger action than reviewing a request, so it stays at the same
    // trust tier as Users & Balances/Reports rather than widening to every approver.
    isAdmin && { id: 'announcements', label: 'Announcements' },
    // Communications (owner ask 2026-12-21: "Need a communication console") -- the email log, bounces/failures to fix,
    // automated invite reminders and the 8am summary settings. Admins only, same tier as Announcements: managers do not
    // send invites or reminders (owner, 2026-12-21).
    isAdmin && { id: 'communications', label: 'Communications' },
    (isAdmin || iOversee) && { id: 'settings', label: 'Settings' },
  ].filter(Boolean);
}

// Which ?tab= deep links an email may open, for this viewer (2026-12-22). Pure so the rule is testable.
export function timeOffDeepLinkTab(tab, { isAdmin = false, iOversee = false } = {}) {
  if (tab === 'communications') return !!isAdmin;
  if (tab === 'approvals') return !!(isAdmin || iOversee);
  return tab === 'calendar' && !!(isAdmin || iOversee);
}

// ============================================================================
// Shell
// ============================================================================
// initialApprovalRequestId (Task 3, 2026-12-07 push dispatch) -- App.js's `timeOffReqId` raw
// query-param reader hands this down when the URL carried `?panel=time-off&req=<id>` (a click on
// the "New time off request to review" push notification's deep link -- see
// notifyTimeOffEvent()'s/push-targets.js's own comments for how `req` gets there). Switches
// straight to Approvals once loadAll() resolves and this viewer is confirmed to actually HAVE an
// approvals tab -- a stale/forwarded link opened by someone with no approval authority still
// lands on the normal My Time Off tab, never a tab they can't see.
//
// `viewAsRole`/`viewAsScope`/`assignmentRows` (owner ask, 2026-12-07: "fix the me mimicking as
// role to work in this time off section... it would help me to simulate approving time off and
// other factors") -- App.js's existing View As Role sandbox (task #97) was never threaded into
// this panel, so an admin "viewing as GM" everywhere else in the app still saw their own real,
// unrestricted admin view here: every request/balance across all 27 stores, every admin tab, and
// (the sharper bug) authority checks that read `me.role` straight off the REAL signed-in admin
// profile -- so even "viewing as GM" would still show the OM/DO-only balance-change decision
// section. See `simulating`/`meView`/`inSimScope` below for how this mirrors what every OTHER
// View As Role consumer already does (`viewAsAllowedLocs`, curated-home.js) -- a pure client-side
// display/gating simulation, never a real RLS re-scope: the real admin's own `me.id` never
// changes, so a decide/approve action taken while simulating is a REAL action by the real admin,
// exactly as if they'd done it from the real Approvals tab -- simulating a role here is a way to
// see and exercise the UI a holder of that role would get, not a second identity.
// ============================================================================
// Help & Support (owner ask, 2026-12-07) -- "add a place for her [Molly] to send product design
// requests or help for changes and functionality. All users need access to basic help and
// troubleshooting, even in locked down Time Off Only environment." Scoped explicitly by the
// owner when asked to scope this further: "Simple request form only, for now" -- NOT wired into
// SAGE or any restricted-chat experience. This modal is rendered once, at TimeOffPanel's own
// shell level (see the Help button in its header row below), not per-tab -- that's what makes
// it reachable from every tab AND from the real "Time Off only" lockdown
// (buildTimeOffOnlyOverrideRows, engine/permissions.js), which denies every other registered
// panel by design. A route-based Help page would be invisible to exactly the users who need it
// most; this is inside TimeOffPanel's own rendered output instead.
//
// Table choice (checked whether a helper/table already exists before building a new one, per
// CLAUDE.md's standing rule): reuses the existing `feature_requests` table rather than a new
// one. Measured live before deciding -- it already has exactly the columns this needs
// (title/description/category/submitted_by, all nullable-safe for this use), a public
// INSERT/SELECT policy (any signed-in user, including a plain Time-Off-only employee with zero
// admin grants), and a `set_tenant_id_trg` BEFORE INSERT trigger that fills `tenant_id`
// automatically -- so `saveFeatureRequest()` (already live, already called by the main Feature
// Requests panel and by SAGE's own "🐞 Log" action) works here with no schema change at all.
// `feature_requests`' own shape IS roadmap/voting-oriented (votes, status, completed_version,
// is_seed) -- a mismatch for a one-off help ticket in the abstract -- but none of those columns
// are required (all default or nullable) and none of them render anything misleading for a row
// nobody votes on or marks "completed" against a version number; a brand-new dedicated table
// would duplicate the exact same four columns this already has for no real gain, and would need
// its own RLS policy + a second admin-facing list UI that doesn't exist yet. Tagged as
// Time-Off-sourced via a `Time Off · <category>` prefix on `category` itself, so it reads as
// its own distinct filter chip in the Feature Requests/Task Queue panel's dynamic category-pill
// bar (task-queue.js's `presentCats`, derived from whatever category values are actually on
// file) rather than blending into a main-app submission -- no new column needed for that either.
// Full writeup: memory/plan-vacation-lockdown-help-2026-12-07.md.
const HELP_CATEGORIES = [
  { id: 'bug', label: 'Bug' },
  { id: 'question', label: 'Question' },
  { id: 'feature', label: 'Feature idea' },
  { id: 'access', label: 'Access issue' },
];

// ── Self-serve Help Topics (owner ask, 2026-12-09) — "Time off users should see relevant help
// topics for time off and any other general app only help that may exist." A Time-Off-only
// locked-down account's `panel_access_overrides` deny EVERY other registered panel by design
// (buildTimeOffOnlyOverrideRows, engine/permissions.js) — including the real Knowledge Base
// (kb) and Troubleshooting (troubleshoot) panels — so routing to either would be invisible to
// exactly the audience that needs it most (the same reason TimeOffHelpModal's contact form
// lives here instead of a route, see that section's own header comment above). Rather than
// punching a hole in the deny-everything mechanism (which would also break
// isRestrictedToTimeOffOnly's own "only time-off is visible" detection, since that predicate
// IS what selects MinimalTimeOffShell over the real app shell), this content is self-contained
// and written fresh for this specific, narrower audience — NOT a filtered re-use of
// forecast.js's KB_ARTICLES/'App Guide' category, which is written for power users and leans on
// panels (Data Manager, Metric Lineage, Admin → Users) a Time-Off-only account can never open.
// Same {heading,color,items:[{q,a}]} shape as troubleshooting.js's END_USER_SECTIONS, so it
// reads as the same house style, grounded in how THIS app's real Time Off system actually works
// (routing/escalation, carryover rules, the forced-fresh-login security design) rather than
// generic placeholder text.
// The step-by-step guides are NOT listed here (owner, 2026-12-20: "lets add the approval guide to the approval
// screen which wil force gate it to approvers only, and other users will not see it at all and teh admin guide
// should be the same way"). The approver guide opens from the Approvals tab (ApprovalsTab) and the admin guide
// from the Admin guide button Time Off admins see at the top of Time Off, so each reaches only its audience.
// 2026-12-29 (owner: "i do not see anything specifically for approvers in the help section"): approvers also get
// their own section here, first in the list, with the full guide one tap away. Nobody else is shown it.
const APPROVER_HELP_SECTION = { heading: 'For approvers', color: '#f97316', guide: 'timeoff_approving_guide', items: [
  { q: 'How do I know a request is waiting on me?', a: 'It shows in the bell and on the Approvals tab, with a count of what is waiting. An email about a request has Approve and Deny buttons too. Email and phone alerts may not be on yet, so check Approvals each time you open Time Off.' },
  { q: 'How do I approve or deny?', a: 'On the Approvals tab, tap the check to approve or the X to deny. A denial needs a short reason, which the employee sees. From an email, tap Approve or Deny, sign in if asked, then confirm.' },
  { q: 'What should I check before I approve?', a: 'Each card shows the type, the dates, and the balance before and after. Team Calendar shows who else is off. A yellow banner means the dates are blacked out, and says who, if anyone, can override it. If PTO is short but vacation can cover it, tap Approve w/ Vacation in lieu.' },
  { q: 'What if I am away or do not get to it?', a: 'If you have not acted in time, the next approver is notified as well. Any approver on the request can decide at any point, and the first decision counts. If you will be out, ask the Time Off admin to set up someone to cover for you.' },
  { q: 'Can I change my decision?', a: 'Not from your own screen. Ask the Time Off admin. If an approved request is cancelled, the time goes back on the balance.' },
  { q: 'Who approves my own time off?', a: 'Never you. Your own requests go to the next approver, and they do not show on your Approvals tab.' },
] };
const TIME_OFF_HELP_SECTIONS = [
  { heading: 'Requesting time off', color: '#3b82f6', items: [
    { q: 'How do I request time off?', a: 'On the My Time Off tab, tap + Request Time Off, pick PTO or Holiday and the dates, add a note if you want, and tap Submit request. Vacation is planned ahead for the year, so if the form says it is locked, ask your supervisor about any change. If your store has an approver set up, the form shows who will review it before you send it. It stays Pending until an approver acts.' },
    { q: 'Can I cancel a request?', a: 'Yes, while it is still Pending: tap Cancel next to it under Your requests. Once a request is approved, ask your manager or a Time Off admin to change it.' },
    { q: 'How does my balance work?', a: 'Your available balance by type (vacation, PTO, holiday) is shown on the My Time Off tab. Pending requests show as pending approval; approved time comes off the balance. How unused days carry into the new year (use-it-or-lose-it, a capped carryover, or unlimited) is set org-wide by an admin -- the same tab shows which rule applies to you.' },
    { q: 'Can I request a date that falls in a blackout period?', a: 'Blackout dates are periods the org has restricted (often a seasonal high-volume stretch). Most can\'t be requested at all. If the form lets you send one, only certain people can approve it. Pick other dates if you can, or talk to your manager.' },
  ]},
  { heading: 'Approvals & what happens next', color: '#f59e0b', items: [
    { q: 'Who approves my request, and how long does it take?', a: 'Usually your manager first, with a backup. When your store has an approver set up, the request form shows who will review it. If a wait time is set and the first approver has not acted, it moves to the backup. If no approver is set up for your store, a Time Off admin approves it.' },
    { q: 'Why was my request denied?', a: 'An approver can add a short reason when denying a request. It comes with the denied notice in the bell. If it isn\'t clear, ask your approver; you can send a new request for different dates.' },
    { q: 'Will I be notified when something changes?', a: 'Yes -- approvals and denials show in the bell in the app. Email and phone alerts may not be on yet, so check the bell or your requests on My Time Off.' },
  ]},
  { heading: 'Signing in & getting help', color: '#10b981', items: [
    { q: 'How do I sign in the first time?', a: 'Tap the sign-in button in your invite email. The app then asks you to create a password (at least 8 characters, with a letter and a number). From then on, sign in with your email and that password.' },
    { q: 'Why do I have to sign in again every time?', a: 'Time-Off-only accounts don\'t stay signed in on purpose -- it\'s a deliberate security choice for shared phones and computers, not a bug. Each time you open the app fresh, sign in with your email and password.' },
    { q: 'How do I change my password or email?', a: 'Tap your initial in the top corner. Under Account, tap Change password or Change email. Changing your password asks for the one you use now. Forgot it? Sign out and tap Forgot password? on the sign-in screen.' },
    { q: 'I forgot my password, or my link says it expired', a: 'Tap Sign in with an email code on the sign-in screen, enter your email, tap Email me a code, and type the 6-digit code we send. Your password stays the same. Still have the code from your invite email? Tap I already have a code instead. Want a new password? Tap Forgot password?, enter your email, and type the 6-digit code from the email we send. Then set a new password.' },
    { q: 'Something looks wrong, or I have an idea for a change', a: 'Use the Contact Us tab right here in this Help window -- it goes straight into the same queue the team already triages, whether it\'s a bug, a question, an access issue, or a feature idea.' },
  ]},
];

function TimeOffHelpTopics({ approver = false }) {
  const [q, setQ] = useState('');
  const sections = React.useMemo(() => approver ? [APPROVER_HELP_SECTION, ...TIME_OFF_HELP_SECTIONS] : TIME_OFF_HELP_SECTIONS, [approver]);
  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return sections;
    return sections
      .map(sec => ({ ...sec, items: sec.items.filter(it => (it.q + ' ' + it.a).toLowerCase().includes(needle)) }))
      .filter(sec => sec.items.length);
  }, [q, sections]);

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } },
    h(SearchInput, {
      value: q, onChange: e => setQ(e.target.value), placeholder: 'Search help topics…',
      style: { width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '7px 10px',
        background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 6,
        color: 'var(--text)', marginBottom: 10, fontFamily: 'inherit' },
    }),
    div({ 'data-help-employee-guide': '', style: { fontSize: 12, marginBottom: 12 } },
      h(InfoIcon, { articleKey: 'timeoff_employee_guide', label: 'Open the step-by-step guide, with pictures' })),
    filtered.length === 0
      ? div({ style: { color: 'var(--text3)', fontSize: 11, padding: '20px 0', textAlign: 'center' } }, 'No matches for "' + q + '".')
      : filtered.map((sec, si) => div({ key: si, style: { marginBottom: 16 } },
          div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8,
            padding: '6px 10px', background: withAlpha(sec.color, '1a'), borderRadius: 8,
            borderLeft: '3px solid ' + sec.color } },
            div({ style: { fontWeight: 800, fontSize: 12, color: sec.color } }, sec.heading)),
          div({ style: { paddingLeft: 10 } },
            ...sec.items.map((it, ii) => div({ key: ii, style: { marginBottom: 10 } },
              div({ style: { fontWeight: 700, fontSize: 11, color: 'var(--text)', marginBottom: 3 } }, it.q),
              div({ style: { color: 'var(--text2)', fontSize: 10, lineHeight: 1.6 } }, it.a),
            )),
            sec.guide && div({ 'data-help-guide-link': sec.guide, style: { fontSize: 12 } },
              h(InfoIcon, { articleKey: sec.guide, label: 'Open the full approver guide' })),
          ),
        )),
  );
}

// Help request stamp (owner, 2026-12-20: "record the app version from the user if a problem is reported or any
// time a request is made in help. It will guarantee proper recording."). Added to every Contact Us request
// automatically, never shown in the form, so nobody has to read the version off the header and type it in.
// Rides in `description` (no new feature_requests column). Each piece falls back to "unknown" on its own, so a
// missing window/navigator/version can never stop the request from sending.
export function helpRequestStamp(now = new Date()) {
  let version = 'unknown', device = 'unknown', sent = 'unknown';
  try {
    const v = typeof window !== 'undefined' ? window.__MERIDIAN_VERSION__ : null;
    if (v != null && String(v).trim()) version = 'v' + String(v).trim().replace(/^v/i, '');
  } catch { /* keep unknown */ }
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : null;
    if (ua && String(ua).trim()) device = String(ua).trim().slice(0, 200);
  } catch { /* keep unknown */ }
  try { sent = now.toISOString(); } catch { /* keep unknown */ }
  return ['--', `App version: ${version}`, `Device: ${device}`, `Sent: ${sent}`].join('\n');
}

export function TimeOffHelpModal({ me, approver = false, onClose }) {
  const [helpTab, setHelpTab] = useState('topics');
  const [cat, setCat] = useState('question');
  const [desc, setDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [sent, setSent] = useState(false);

  async function submit() {
    const text = desc.trim();
    if (!text) { setMsg('Describe what you need help with.'); return; }
    setSaving(true); setMsg('');
    const label = HELP_CATEGORIES.find(c => c.id === cat)?.label || 'Question';
    const saved = await saveFeatureRequest({
      title: `[Time Off] ${label}: ${text.slice(0, 60)}${text.length > 60 ? '…' : ''}`,
      description: text + '\n\n' + helpRequestStamp(),
      category: `Time Off · ${label}`,
      submitted_by: me?.name || me?.email || 'Time Off user',
    });
    setSaving(false);
    if (!saved) { setMsg('Could not send -- try again in a moment.'); return; }
    setDesc('');
    setSent(true);
  }

  return h(ToModal, { title: 'Help & Support', subtitle: 'Browse help topics, or send a question straight to the team', onClose, maxWidth: 640 },
    div({ style: { padding: 16 } },
    // Self-serve first (topics tab default) — a self-serve answer beats waiting on a reply,
    // and this is the ONE help surface a Time-Off-only locked-down account can ever reach.
    h(SegmentedPills, { fill: true, value: helpTab, onChange: setHelpTab, options: [
      { id: 'topics', label: phLabel('book-open', 'Help Topics') },
      { id: 'contact', label: phLabel('envelope-simple', 'Contact Us') },
    ] }),
    div({ style: { marginTop: 14 } },
      helpTab === 'topics' ? h(TimeOffHelpTopics, { approver })
      : sent
      ? div({ style: { display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' } },
          div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--good)' } }, 'Sent -- thanks.'),
          div({ style: { fontSize: 12, color: 'var(--text3)' } }, 'We\'ll follow up if there\'s anything to respond to.'),
          btn({ onClick: () => setSent(false), style: { fontSize: 12, fontWeight: 700, color: 'var(--text2)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 } }, 'Send another'),
        )
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h(SegmentedPills, { fill: true, value: cat, onChange: setCat, options: HELP_CATEGORIES }),
          h('textarea', {
            value: desc, onChange: e => setDesc(e.target.value), rows: 5, placeholder: 'What do you need help with?',
            style: { width: '100%', padding: 10, borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', resize: 'vertical' },
          }),
          msg && div({ style: { fontSize: 12, color: 'var(--crit)' } }, msg),
          btn({ onClick: submit, disabled: saving,
            style: { alignSelf: 'flex-start', padding: '10px 18px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? .6 : 1 } },
            saving ? 'Sending…' : 'Send'),
        ))));
}

// ── Time Off PIN step-up gate (owner ask, live, 2026-12-08) ─────────────────────────────────────
// Wraps TimeOffPanel for FULL-ACCESS users only -- src/app/App.js only reaches this render path
// (routePanel==='time-off', the RoutePanelShell branch) for a user who is NOT
// timeOffOnlyRestricted; that branch returns early into MinimalTimeOffShell instead, which
// renders TimeOffPanel directly, with no gate, per the owner's own split (Time-Off-only accounts
// get a forced-fresh-login requirement instead -- see src/components/AuthGate.js -- not a second,
// stacked PIN on top of that).
//
// Storage/compare is entirely server-side (has_timeoff_pin/set_timeoff_pin/verify_timeoff_pin
// RPCs, schema-time-off-pin-2026-12-08.sql) -- this component never sees a hash, only ok/locked/
// no_pin booleans back from verifyTimeOffPin().
//
// Unlock duration (judgment call, stated here + in the PR): "until the tab closes" --
// sessionStorage, same per-tab lifetime as the Time-Off-only forced-login proof in AuthGate.js,
// rather than a fixed N-hour window. Reasoning: this is explicitly a shared/handoff-device
// concern (owner's own framing), and a tab close is the one event that reliably correlates with
// "someone else might pick this device up next" in a way a timer doesn't -- an N-hour window
// either nags someone who's been in one tab all day, or leaves the gate "open" for hours after
// they've actually walked away but left the tab up. Simple to change to a timestamp+duration
// check later if the owner prefers a fixed window instead.
export function TimeOffPinGate({ children }) {
  const UNLOCK_KEY = 'mf_timeoff_pin_unlocked_v1';
  const [state, setState] = useState('checking'); // checking | setup | entry | unlocked
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      let already = false;
      try { already = sessionStorage.getItem(UNLOCK_KEY) === '1'; } catch {}
      if (already) { if (live) setState('unlocked'); return; }
      const has = await hasTimeOffPin();
      if (!live) return;
      setState(has ? 'entry' : 'setup');
    })();
    return () => { live = false; };
  }, []);

  function unlock() {
    try { sessionStorage.setItem(UNLOCK_KEY, '1'); } catch {}
    setPin(''); setConfirmPin(''); setErr('');
    setState('unlocked');
  }

  async function submitSetup(e) {
    e.preventDefault();
    if (!/^[0-9]{4}$/.test(pin)) { setErr('PIN must be exactly 4 digits.'); return; }
    if (pin !== confirmPin) { setErr('PINs do not match.'); return; }
    setBusy(true); setErr('');
    const { error } = await setTimeOffPin(pin);
    setBusy(false);
    if (error) { setErr('Could not set PIN -- ' + error); return; }
    unlock();
  }

  // Skippable ONCE (judgment call, stated here + in the PR): a hard first-open requirement felt
  // like unnecessary friction for a feature that's brand new to every existing full-access
  // user at once -- "set this up later" just re-prompts setup (not entry) next time, since
  // hasTimeOffPin() is still false, so skipping never leaves someone stuck mid-setup either.
  function skipSetup() { unlock(); }

  async function submitEntry(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await verifyTimeOffPin(pin);
    setBusy(false);
    if (res.noPin) { setState('setup'); setPin(''); return; } // PIN was reset/cleared elsewhere
    if (res.locked) { setErr('Too many attempts -- try again in a few minutes.'); setPin(''); return; }
    if (!res.ok) { setErr('Incorrect PIN.'); setPin(''); return; }
    unlock();
  }

  // Recovery (judgment call, stated here + in the PR): resetting the PIN needs no second
  // magic-link round trip. Reaching this screen at all REQUIRES an already-valid, already-
  // signed-in main-app session (TimeOffPinGate only ever mounts inside the signed-in app) --
  // that login already is this person's identity proof, the same one every other screen in the
  // app already trusts. Routing "Forgot PIN?" through setTimeOffPin() (just a normal self-scoped
  // RPC call) rather than demanding a fresh magic-link/OTP re-proof of a fact this session
  // already established adds a friction step without adding any real security -- the one thing
  // that WOULD help (someone else at the keyboard, Time Off session already unlocked from an
  // earlier tab) is exactly the risk the sessionStorage-scoped unlock + per-tab close already
  // bounds, not something a second identity check here would catch either.
  function startRecovery() { setState('setup'); setPin(''); setConfirmPin(''); setErr(''); }

  if (state === 'checking') return null;
  if (state === 'unlocked') return children;

  const isSetup = state === 'setup';
  return div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 360, padding: 24 } },
    div({ style: { width: '100%', maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 14 } },
      div({ style: { fontSize: 16, fontWeight: 700, color: 'var(--text)' } }, isSetup ? 'Set a Time Off PIN' : 'Enter your Time Off PIN'),
      div({ style: { fontSize: 12, color: 'var(--text2)', lineHeight: 1.5 } },
        isSetup
          ? 'Time Off holds personal data -- PTO requests and balances. Set a 4-digit PIN so re-entering this panel later this session needs it too.'
          : 'This panel needs your 4-digit PIN.'),
      h('form', { onSubmit: isSetup ? submitSetup : submitEntry, style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('input', {
          type: 'password', inputMode: 'numeric', maxLength: 4, value: pin, autoFocus: true,
          onChange: e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4)),
          placeholder: '••••',
          style: { padding: '10px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 18, textAlign: 'center', letterSpacing: 6 },
        }),
        isSetup && h('input', {
          type: 'password', inputMode: 'numeric', maxLength: 4, value: confirmPin,
          onChange: e => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4)),
          placeholder: 'Confirm PIN',
          style: { padding: '10px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 18, textAlign: 'center', letterSpacing: 6 },
        }),
        err && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, err),
        btn({
          type: 'submit', disabled: busy || pin.length !== 4,
          style: { padding: '10px 0', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 13, cursor: 'pointer', opacity: busy ? .7 : 1 },
        }, busy ? 'Working…' : isSetup ? 'Set PIN' : 'Unlock'),
      ),
      isSetup
        ? div({ style: { textAlign: 'center' } },
            btn({ type: 'button', onClick: skipSetup, style: { background: 'none', border: 'none', color: 'var(--text3)', fontSize: 11.5, cursor: 'pointer' } }, 'Set this up later'))
        : div({ style: { textAlign: 'center' } },
            btn({ type: 'button', onClick: startRecovery, style: { background: 'none', border: 'none', color: 'var(--accent,#f5bc00)', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline' } }, 'Forgot PIN?')),
    )
  );
}

// ============================================================================
// Announcements (owner ask, live, 2026-12-12) -- admin-only authoring surface inside Time Off,
// not a general Settings/Admin area feature (see this task's own brief + the general
// app_announcements banner's header comment in src/lib/announcements.js for the distinction).
// Placed as a flat peer tab next to Users/Reports (visibleTimeOffTabs above), the same IA the
// 2026-12-06 flat-tabs pass already established for every other admin-only surface in this panel
// -- there is no separate standalone panel/route for this, by design, same as every other Time
// Off admin tab.
// ============================================================================

// Compose form -- a ModalShell (closable; this is the AUTHORING side, not the forced-recipient
// splash in src/features/time-off-announcement-gate.js, which deliberately is NOT closable).
// `roster`: the live eligibleRoster this whole panel already loaded (TimeOffPanel's own
// buildEligibleRoster() call) -- never re-fetched here, so the live "N will receive this" preview
// and the real send can never resolve a different population than what the admin was looking at.
function ComposeAnnouncementModal({ roster = [], stagedInvites = [], onClose, onSent }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  // Send as (owner ask, 2026-12-21): Alert (login splash + bell) and/or Email. Both on by default;
  // at least one must stay on. Device notifications are not offered yet (no push keys configured).
  const [channels, setChannels] = useState(() => new Set(['alert', 'email']));
  const [showPreview, setShowPreview] = useState(false);
  const bodyRef = useRef(null);
  // One picture per announcement (owner ask, 2026-12-21). It lives in the message as an image
  // line, so picking a new one replaces the old line.
  const [imgBusy, setImgBusy] = useState(false);
  const fileRef = useRef(null);
  const hasPicture = useMemo(() => parseBlocks(body).some(b => b.type === 'img'), [body]);
  const stripPicture = (text) => text.split('\n').filter(l => !parseBlocks(l).some(b => b.type === 'img')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  async function onPickPicture(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(''); setImgBusy(true);
    const { uploadAnnouncementImage } = await import('../lib/announcement-image.js');
    const res = await uploadAnnouncementImage(file);
    setImgBusy(false);
    if (res.error) { setErr(res.error); return; }
    setBody(prev => { const rest = stripPicture(prev); return (rest ? rest + '\n\n' : '') + imageMarkup(res.url, title.trim() || 'Picture'); });
  }
  const [audienceType, setAudienceType] = useState('bulk');
  const [groupRoles, setGroupRoles] = useState(new Set());
  const [groupLocValue, setGroupLocValue] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [individualSearch, setIndividualSearch] = useState('');
  const [individualSelected, setIndividualSelected] = useState(new Set());
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');

  // Every role actually present in the live eligible roster -- not DEFAULT_ROLES wholesale, so
  // this picker can never offer a role (e.g. admin/owner) that buildEligibleRoster() already
  // excludes from the audience pool entirely; offering it would be a dead checkbox that silently
  // resolves to nobody.
  // Group pills (owner, 2026-12-21: "the same sort options as elsewhere for the group options"):
  // the Users tab's pills, same order and labels (rolePillIds/rolePillLabel), built from people who
  // have an account or a staged invite.
  const reachableRoster = useMemo(() => {
    const staged = stagedInviteMatcher(stagedInvites);
    return roster.filter(r => r.personId || staged(r));
  }, [roster, stagedInvites]);
  const availableRoles = useMemo(() => rolePillIds(reachableRoster), [reachableRoster]);
  const roleLabel = rolePillLabel;

  // Only people who have an account or a staged invite (owner, 2026-12-21: "scale back to staged
  // and actual users only") -- LifeLenz-only names nobody has staged are left out of the picker.
  const individualCandidates = useMemo(() => reachableRoster
    .filter(r => nameMatches(r.name, individualSearch))
    .sort((a, b) => a.name.localeCompare(b.name)), [roster, individualSearch]);

  const audienceValue = useMemo(() => {
    if (audienceType === 'bulk') return null;
    if (audienceType === 'individual') return { personIds: [...individualSelected] };
    const locs = groupLocValue.level === 'all' ? null : locationSelectorLocs(groupLocValue, locTree());
    return { roles: groupRoles.size ? [...groupRoles] : null, locs: locs?.length ? locs : null };
  }, [audienceType, individualSelected, groupRoles, groupLocValue]);

  // Live preview -- the SAME resolveAnnouncementAudience() the real send uses, so this count is
  // never a separate, potentially-drifting estimate.
  const preview = useMemo(() => resolveAnnouncementAudience({ audienceType, audienceValue }, { roster, stagedInvites }),
    [audienceType, audienceValue, roster, stagedInvites]);

  // Formatting buttons: wrap the selected text (or insert a placeholder) in the markup
  // src/engine/simple-format.js understands, then put the cursor back where it belongs.
  function applyFormat(kind) {
    const el = bodyRef.current;
    const start = el ? el.selectionStart : body.length;
    const end = el ? el.selectionEnd : body.length;
    const sel = body.slice(start, end);
    let insert;
    if (kind === 'bold') insert = `**${sel || 'bold text'}**`;
    else if (kind === 'italic') insert = `*${sel || 'italic text'}*`;
    else if (kind === 'link') insert = `[${sel || 'link text'}](https://)`;
    else if (kind === 'highlight') insert = `==${sel || 'highlighted text'}==`;
    else if (kind.startsWith('color:')) insert = `{${kind.slice(6)}:${sel || 'colored text'}}`;
    else {
      const lines = (sel || 'List item').split('\n').map(l => (/^\s*[-*]\s+/.test(l) ? l : `- ${l}`));
      const lead = start > 0 && body[start - 1] !== '\n' ? '\n' : '';
      insert = lead + lines.join('\n');
    }
    const next = body.slice(0, start) + insert + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => { try { el?.focus(); el?.setSelectionRange(start + insert.length, start + insert.length); } catch (_) {} });
  }
  function toggleChannel(c) {
    setChannels(prev => {
      const n = new Set(prev);
      if (n.has(c)) { if (n.size > 1) n.delete(c); } else n.add(c);
      return n;
    });
  }

  async function send() {
    setErr('');
    if (!title.trim() || !body.trim()) { setErr('Title and message are both required.'); return; }
    if (!preview.eligible.length) { setErr('No eligible recipients with an account resolved from this audience -- adjust it before sending.'); return; }
    setSending(true);
    const res = await createTimeOffAnnouncement({ title: title.trim(), body: body.trim(), audienceType, audienceValue, roster, channels: [...channels] });
    setSending(false);
    if (res.error) { setErr(res.error); return; }
    onSent?.();
  }

  return h(ToModal, {
    title: 'New Announcement', subtitle: 'Admin only -- send as an alert on their next login, an email, or both', onClose,
    maxWidth: 640,
    footer: div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
      div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
        preview.matchedCount
          ? `${preview.eligible.length} will receive this` + (preview.noAccount.length ? ` -- ${preview.noAccount.length} staged invite${preview.noAccount.length === 1 ? '' : 's'} can't receive it until they sign in` : '')
          : 'Nothing matches this audience yet'),
      btn({
        onClick: send, disabled: sending || !preview.eligible.length,
        style: { padding: '10px 20px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 13, cursor: 'pointer', opacity: (sending || !preview.eligible.length) ? .6 : 1 },
      }, sending ? 'Sending…' : `Send to ${preview.eligible.length}`),
    ),
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12 } },
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Title'),
        h('input', { type: 'text', value: title, onChange: e => setTitle(e.target.value), placeholder: 'e.g. Holiday schedule reminder',
          style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 13 } })),
      div(null,
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Message'),
        div({ 'data-announce-format': true, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 6 } },
          [['bold', 'B', { fontWeight: 800 }], ['italic', 'I', { fontStyle: 'italic' }], ['bullet', 'List', {}], ['link', 'Link', {}]].map(([k, label, st]) =>
            btn({ key: k, type: 'button', onClick: () => applyFormat(k), title: k === 'bullet' ? 'Bulleted list' : k[0].toUpperCase() + k.slice(1),
              style: { padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12, cursor: 'pointer', ...st } }, label)),
          btn({ type: 'button', onClick: () => setShowPreview(p => !p),
            style: { marginLeft: 'auto', padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: showPreview ? 'var(--accent,#f5bc00)' : 'var(--surf)', color: showPreview ? '#000' : 'var(--text2)', fontSize: 12, cursor: 'pointer', fontWeight: showPreview ? 700 : 500 } },
            showPreview ? 'Edit' : 'Preview')),
        div({ 'data-announce-picture': true, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 6 } },
          h('input', { ref: fileRef, type: 'file', accept: 'image/jpeg,image/png,image/webp', onChange: onPickPicture, style: { display: 'none' } }),
          btn({ type: 'button', disabled: imgBusy, onClick: () => fileRef.current?.click(),
            style: { padding: '4px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 12, cursor: imgBusy ? 'default' : 'pointer', opacity: imgBusy ? .6 : 1 } },
            imgBusy ? 'Uploading…' : hasPicture ? 'Replace picture' : 'Add picture'),
          hasPicture && !imgBusy && btn({ type: 'button', onClick: () => setBody(prev => stripPicture(prev)),
            style: { background: 'none', border: 'none', color: 'var(--text3)', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline', padding: 0 } }, 'Remove picture'),
          span({ style: { fontSize: 10.5, color: 'var(--text3)' } }, 'One picture. Anyone with the link can view it, so nothing private.')),
        // Colors and highlight (owner ask 2026-12-21). A fixed palette from simple-format.js.
        div({ 'data-announce-colors': true, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 6 } },
          span({ style: { fontSize: 10.5, color: 'var(--text3)' } }, 'Text color'),
          Object.entries(FORMAT_COLORS).map(([name, c]) => btn({ key: name, type: 'button', onClick: () => applyFormat(`color:${name}`),
            title: `${name[0].toUpperCase()}${name.slice(1)} text`, 'aria-label': `${name} text`,
            style: { width: 22, height: 22, borderRadius: 999, border: '.5px solid var(--bdr)', background: c.app, cursor: 'pointer', padding: 0 } })),
          btn({ type: 'button', onClick: () => applyFormat('highlight'), title: 'Highlight',
            style: { marginLeft: 6, padding: '3px 10px', borderRadius: 6, border: '.5px solid var(--bdr)', background: FORMAT_HIGHLIGHT.background, color: FORMAT_HIGHLIGHT.color, fontSize: 12, cursor: 'pointer', fontWeight: 600 } }, 'Highlight')),
        showPreview
          ? div({ 'data-announce-preview': true, style: { minHeight: 110, padding: 10, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13, lineHeight: 1.5 } },
              body.trim() ? h(FormattedText, { text: body }) : div({ style: { color: 'var(--text3)' } }, 'Nothing to preview yet.'))
          : h('textarea', { ref: bodyRef, value: body, onChange: e => setBody(e.target.value), rows: 5, placeholder: 'What every recipient needs to see…',
              style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf2)', color: 'var(--text)', fontSize: 13, resize: 'vertical', fontFamily: 'inherit' } }),
        div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } },
          'Formatting shows in the login alert and the email. The bell shows plain text.')),
      div({ 'data-announce-channels': true },
        div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Send as'),
        div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
          [['alert', 'Alert (in app)'], ['email', 'Email']].map(([c, label]) => {
            const on = channels.has(c);
            return btn({ key: c, type: 'button', 'aria-pressed': on, onClick: () => toggleChannel(c),
              style: { padding: '6px 12px', borderRadius: 999, border: '.5px solid var(--bdr)', fontSize: 12, cursor: 'pointer',
                background: on ? 'var(--accent,#f5bc00)' : 'var(--surf)', color: on ? '#000' : 'var(--text2)', fontWeight: on ? 700 : 500 } },
              label);
          })),
        div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } },
          [channels.has('alert') && 'Alert: shows full screen on their next login and in the bell.',
           channels.has('email') && 'Email: sent now to the address on their account.'].filter(Boolean).join(' '))),
      div({ style: { background: 'var(--surf2)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
        div(null,
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 4 } }, 'Audience'),
          h(SegmentedPills, { value: audienceType, onChange: setAudienceType, options: [
            { id: 'individual', label: 'Individual' }, { id: 'group', label: 'Group' }, { id: 'bulk', label: 'Everyone' },
          ] })),
        audienceType === 'bulk' && div({ style: { fontSize: 10.5, color: 'var(--text3)' } },
          'Every Time-Off-eligible employee with an account -- the same population Users & Balances shows.'),
        audienceType === 'group' && div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          div(null,
            div({ style: { fontSize: 10.5, color: 'var(--text3)', marginBottom: 4 } }, 'Role(s) -- leave none checked to match every role'),
            div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
              availableRoles.map(r => {
                const on = groupRoles.has(r);
                return btn({
                  key: r, type: 'button',
                  onClick: () => setGroupRoles(s => { const n = new Set(s); n.has(r) ? n.delete(r) : n.add(r); return n; }),
                  style: { padding: '5px 10px', borderRadius: 999, border: '.5px solid var(--bdr)', fontSize: 11.5, cursor: 'pointer',
                    background: on ? 'var(--accent,#f5bc00)' : 'var(--surf)', color: on ? '#000' : 'var(--text2)', fontWeight: on ? 700 : 500 },
                }, roleLabel(r));
              }))),
          div(null,
            div({ style: { fontSize: 10.5, color: 'var(--text3)', marginBottom: 4 } }, 'Store(s) -- leave on "All Stores" to match every store'),
            h(LocationSelector, { stores: timeOffLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, mode: 'full', variant: 'checklist', multi: true, collapsed: true, value: groupLocValue, onChange: setGroupLocValue })),
          !groupRoles.size && groupLocValue.level === 'all' && div({ style: { fontSize: 10.5, color: 'var(--warn)' } },
            'Neither axis is set -- this will match nobody. Pick at least a role or a store, or switch to "Everyone".')),
        audienceType === 'individual' && div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          h(SearchInput, { type: 'text', value: individualSearch, onChange: e => setIndividualSearch(e.target.value), placeholder: 'Search by name…',
            style: { width: '100%', padding: 8, borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 13 } }),
          div({ style: { maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 } },
            individualCandidates.map(r => {
              const receivable = canReceiveAnnouncement(r);
              const on = r.personId && individualSelected.has(r.personId);
              return div({
                key: r.key, onClick: () => { if (!receivable) return; setIndividualSelected(s => { const n = new Set(s); n.has(r.personId) ? n.delete(r.personId) : n.add(r.personId); return n; }); },
                style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6,
                  background: on ? 'var(--surf3,var(--surf2))' : 'transparent', cursor: receivable ? 'pointer' : 'default', opacity: receivable ? 1 : .5 },
              },
                h('input', { type: 'checkbox', checked: !!on, disabled: !receivable, readOnly: true, style: { width: 15, height: 15 } }),
                div({ style: { flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--text)' } }, r.name),
                div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, receivable ? roleLabel(r.role) : 'cannot receive -- no account yet'),
              );
            }),
            !individualCandidates.length && div({ style: { fontSize: 11.5, color: 'var(--text3)', padding: 8 } }, 'No match.')))),
      err && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, err),
    ),
  );
}

// `audienceSummary` -- one-line human description of an announcement's audience_type/
// audience_value, for the list view below. Pure/local (not worth promoting to the engine file --
// it's a display string, not a resolution decision).
function _audienceSummary(a) {
  if (a.audienceValue?.sentBy === 'gm') {
    const n = a.audienceValue.personIds?.length || 0;
    return `From ${a.audienceValue.fromName || 'a GM'}, ${sName(unpadLoc(a.audienceValue.loc))} · ${n} manager${n === 1 ? '' : 's'}`;
  }
  if (a.audienceType === 'bulk') return 'Everyone';
  if (a.audienceType === 'individual') return `${a.audienceValue?.personIds?.length || 0} individual${a.audienceValue?.personIds?.length === 1 ? '' : 's'}`;
  const roles = a.audienceValue?.roles;
  const locs = a.audienceValue?.locs;
  const parts = [];
  if (roles?.length) parts.push(roles.map(rolePillLabel).join(', '));
  if (locs?.length) parts.push(`${locs.length} store${locs.length === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : 'Group (unresolved)';
}

function _channelSummary(a) {
  const ch = Array.isArray(a.channels) && a.channels.length ? a.channels : ['alert', 'email'];
  if (ch.includes('alert') && ch.includes('email')) return 'Alert + Email';
  return ch.includes('alert') ? 'Alert only' : 'Email only';
}

export function AdminAnnouncementsTab({ roster = [], stagedInvites = [] }) {
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCompose, setShowCompose] = useState(false);
  const [statsById, setStatsById] = useState({});
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setAnnouncements(await loadTimeOffAnnouncements());
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function toggleStats(id) {
    if (statsById[id]) { setStatsById(s => { const n = { ...s }; delete n[id]; return n; }); return; }
    const stats = await loadTimeOffAnnouncementReadStats(id);
    setStatsById(s => ({ ...s, [id]: stats }));
  }
  async function toggleActive(a) {
    setBusyId(a.id);
    await setTimeOffAnnouncementActive(a.id, !a.active);
    await load();
    setBusyId(null);
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
      div(null,
        h(PageTitle, null, 'Announcements'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Forces a splash screen on next login for whoever it resolves to -- individual, group, or everyone eligible.')),
      btn({ onClick: () => setShowCompose(true),
        style: { padding: '9px 16px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' } },
        '+ New Announcement')),
    loading ? div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…')
      : !announcements.length ? div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'No announcements sent yet.')
      : div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          announcements.map(a => {
            const stats = statsById[a.id];
            return div({ key: a.id, style: { border: '.5px solid var(--bdr)', borderRadius: 8, padding: 12, background: 'var(--surf)' } },
              div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 } },
                div({ style: { flex: 1, minWidth: 0 } },
                  div({ style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 } },
                    div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text)' } }, a.title),
                    h(StatusPill, { tone: a.active ? 'good' : 'muted', label: a.active ? 'Live' : 'Inactive' })),
                  h(FormattedText, { text: a.body, style: { fontSize: 11.5, color: 'var(--text2)', marginBottom: 4, gap: 4 } }),
                  div({ style: { fontSize: 10.5, color: 'var(--text3)' } },
                    `${_audienceSummary(a)} · ${_channelSummary(a)} · ${new Date(a.createdAt).toLocaleDateString()}`)),
                div({ style: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' } },
                  btn({ onClick: () => toggleStats(a.id), style: { background: 'none', border: 'none', color: 'var(--accent,#f5bc00)', fontSize: 11, cursor: 'pointer', textDecoration: 'underline', padding: 0 } },
                    stats ? 'Hide delivery' : 'Show delivery'),
                  btn({ onClick: () => toggleActive(a), disabled: busyId === a.id,
                    style: { background: 'none', border: '.5px solid var(--bdr)', borderRadius: 6, color: 'var(--text2)', fontSize: 11, cursor: 'pointer', padding: '4px 8px' } },
                    busyId === a.id ? 'Working…' : a.active ? 'Deactivate' : 'Reactivate'))),
              stats && div({ style: { marginTop: 8, paddingTop: 8, borderTop: '.5px solid var(--bdr)', fontSize: 11, color: 'var(--text3)' } },
                a.audienceValue?.sentBy === 'gm' && a.channels && !a.channels.includes('alert') ? `Emailed to ${stats.delivered}` : `Delivered to ${stats.delivered} · Acknowledged by ${stats.acknowledged} · Pending ${stats.delivered - stats.acknowledged}`),
            );
          })),
    showCompose && h(ComposeAnnouncementModal, { roster, stagedInvites, onClose: () => setShowCompose(false), onSent: async () => { setShowCompose(false); await load(); } }),
  );
}

// `profileOpen` / `onCloseProfile` (owner, 2026-12-21: "Should we add change email as an option here. Anything else"):
// the Time Off only avatar opens TimeOffProfileScreen (who approves you, notification settings, change email, sign
// out) in place of the panel. The screen existed but was never mounted; the minimal shell's avatar now opens it.
// `compactHeader` (owner, 2026-12-21): inside the Time Off only shell, whose top bar already says TIME OFF and holds the
// bell and the profile initial, the panel drops its own TIME OFF title. Help, the admin controls and the version stay.
export function TimeOffPanel({ onClose, initialApprovalRequestId = null, initialApprovalAction = null, viewAsRole = null, viewAsScope = null, profileOpen = false, onCloseProfile = null, compactHeader = false }) {
  const [emailAction, setEmailAction] = useState(() => (initialApprovalRequestId && ['approve', 'deny'].includes(initialApprovalAction) ? { act: initialApprovalAction } : null));
  const [me, setMe] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  // Employee/Admin view toggle (2026-12-06, follow-on dispatch) -- an admin-only, CLIENT-SIDE
  // convenience so an admin can preview their own employee-facing experience without losing admin
  // access. Purely a view filter: it never touches RLS, roles, or panel_access_overrides, and the
  // real `isAdmin` state above stays true underneath the whole time, so flipping back to "Admin"
  // is instant and lossless (no re-fetch, no state loss) -- see `effectiveAdmin` just below.
  const [viewingAsEmployee, setViewingAsEmployee] = useState(false);
  // Demo Mode (owner ask, 2026-12-07: "give it a test/demo mode of dummy data to see what
  // reporting and admin and normal usage would look like") -- admin-only, CLIENT-SIDE, never
  // persisted (resets on reload, same posture as View As Role). Turning it on swaps every piece
  // of state loadAll() normally fetches for the invented cast in engine/time-off-demo.js, via the
  // SAME setters loadAll() itself uses -- so every tab (Reports, Users & Balances, Approvals, My
  // Time Off, Team Calendar) renders the demo data with zero other changes anywhere in this file.
  // Turning it off just re-runs loadAll() and the real data returns untouched. No Supabase write
  // ever happens here. A write action (Approve/Deny/etc.) left wired to the real decide/propose
  // functions still fires a real API call against a demo row's id -- every demo id is a validly-
  // formatted UUID specifically so that call fails SOFT (zero rows matched, no format error), not
  // with a crash in front of an audience; the banner below says so explicitly.
  const [demoMode, setDemoMode] = useState(false);
  async function toggleDemoMode(on) {
    setDemoMode(on);
    if (on) {
      const demo = buildDemoTimeOffData();
      setEligibleRoster(demo.roster);
      setLifelenzRoster([]);
      setBalances(demo.balances);
      setRequests(demo.requests);
      setStaffAssignments(demo.staffAssignments);
      setBalanceChangeRequests(demo.balanceChangeRequests);
      setProfiles(demo.profiles);
      setAdmins(demo.admins);
      setAccountStatus(demo.accountStatus);
      setDismissals(demo.dismissals);
      setIdentityLinks(demo.identityLinks);
      setHireDates(demo.hireDates);
      setStatusChanges(demo.statusChanges);
    } else {
      setLoading(true);
      await loadAll();
    }
  }
  // Applies a decide/approve/deny action LOCALLY while demo mode is active (owner report, live,
  // 2026-12-07: "I still can't approve my pseudo request by changing roles" -- a click on
  // Approve/Deny for a demo row still called the REAL decideTimeOffRequest, which silently
  // matches zero rows against a fake id, and the resulting onDecided()->loadAll() then refetched
  // REAL data and overwrote the whole demo view out from under the admin with no visible warning
  // -- "the demo just vanished"). Real decide/approve actions never reach this function; only the
  // three onDecided/onDecide wirings below call it, and only while demoMode is true.
  function applyDemoDecision(id, status) {
    setRequests(rs => rs.map(r => r.id === id ? { ...r, status, decidedAt: new Date().toISOString() } : r));
  }
  const [tab, setTab] = useState('request');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [policies, setPolicies] = useState(null);
  // Oklahoma-only until the Florida switch is on (time_off_policies.enabled_states). Set during
  // render, before any child reads timeOffLocs(); idempotent.
  setTimeOffEnabledStates(policies?.enabledStates);
  const [balances, setBalances] = useState([]);
  const [nextYearBalances, setNextYearBalances] = useState([]);
  // This year's and next year's balances together, for the admin screens that edit next year's
  // allotments during December (Users, the person card, the Eligibility Worksheet). `balances`
  // alone is this calendar year only, so a saved 2027 adjustment never showed (2026-12-19).
  const balancesBothYears = useMemo(() => [...balances, ...nextYearBalances], [balances, nextYearBalances]);
  const [requests, setRequests] = useState([]);
  const [routing, setRouting] = useState([]);
  // Every routing row, prewired (waiting) ones included -- only the Teams screen shows these;
  // everything that resolves an approver reads `routing` (live rows only).
  const [allRouting, setAllRouting] = useState([]);
  const [tempCoverage, setTempCoverage] = useState([]);
  const [blackouts, setBlackouts] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [eligibleRoster, setEligibleRoster] = useState([]);
  // Raw LifeLenz roster rows (already fetched for buildEligibleRoster below) -- kept only so Sync
  // Exceptions' "Suggested match" can look for a flagged-inactive person still active at another store.
  const [lifelenzRoster, setLifelenzRoster] = useState([]);
  const [accountStatus, setAccountStatus] = useState([]);
  const [dismissals, setDismissals] = useState([]);
  const [identityLinks, setIdentityLinks] = useState([]);
  const [staffAssignments, setStaffAssignments] = useState([]);
  const [statusChanges, setStatusChanges] = useState(null);
  // Direct-report balance-change requests (owner ask, 2026-12-06) -- loaded for everyone (cheap,
  // RLS already scopes what comes back to "mine as proposer/target, or I'm an approver/admin" --
  // see schema-time-off-balance-change-requests-2026-12-06.sql's read policy), used by both
  // ApprovalsTab's OM/DO+ decision section and TeamBalancesTab's "awaiting approval" note.
  const [balanceChangeRequests, setBalanceChangeRequests] = useState([]);
  // LifeLenz hire dates for the auto grant-calculation engine -- RLS-gated to Owner/Admin/DO (see
  // loadLifelenzHireDates' own header); only fetched for an admin session, same gate as the other
  // admin-only reads below (loadLifelenzRosterStatusChanges). A non-admin viewer never needs this
  // -- they can't see Users & Balances' "Apply Auto Grants" action at all.
  const [hireDates, setHireDates] = useState([]);
  // profiles.hire_date/job_title_code/job_title_started_at (owner ask, 2026-12-07) -- the
  // non-wage-gated twin of hireDates above; see loadProfileRosterDates' own header. Same
  // admin-only fetch gate as hireDates (profiles RLS would just return the caller's own row for
  // anyone else, same as every other profiles read in this file).
  const [profileRosterDates, setProfileRosterDates] = useState([]);
  // Admin-managed per-title benefit-guide tiers (owner ask, 2026-12-07: "ability to manage and
  // create or edit and remove categories") -- public read (everyone, not admin-gated, same as
  // `policies` above), loaded in the main Promise.all below. An empty array is the normal
  // fail-soft state before this migration has been seeded, or if the read fails for any reason --
  // see jobCodeTable's own comment for how that falls back to the hardcoded constant.
  const [benefitTiers, setBenefitTiers] = useState([]);
  // bl-20 (2026-12-07) -- {profileId: isoStringOrNull}, from the service-role-backed
  // time-off-last-logins Edge Function. Admin-only fetch (same gate as hireDates/statusChanges
  // just above/below -- a non-admin session never sees the Users & Balances tab that uses this,
  // and the function itself 403s a non-admin caller regardless).
  const [lastLogins, setLastLogins] = useState({});
  // Invite-acceptance report (owner ask, 2026-12-07, built 2026-12-12) -- every staged/sent
  // invite from pending_invites, admin-only fetch (RLS already scopes this table to admin/owner;
  // see schema-pending-invites-2026-12-08.sql's own policy -- a non-admin caller would just get
  // its own [] back, same fail-soft shape loadPendingInvites() already has).
  const [pendingInvites, setPendingInvites] = useState([]);
  // Shared "click a name" drill-down (2026-12-06) -- one piece of state at the shell level so
  // Admin Users & Balances, Sync Exceptions, Approvals, and the new Team Calendar tab can all open
  // the SAME modal instead of each rolling its own. See PersonDrilldownModal's own header for why
  // this never needs a new query or a new permission check.
  const [personModal, setPersonModal] = useState(null);
  // A suggestApprovalRouting() result handed from a Users & Balances card to the Routing
  // sub-section's add-step form (pre-fill only -- never saved without the admin's own "Add step"
  // click). AdminSettingsTab jumps straight to its Routing sub-section whenever this is non-null.
  const [routingPrefill, setRoutingPrefill] = useState(null);
  // A jump-to-sub-section signal for the Reports tab's own sub-nav (Utilization / Sync
  // Exceptions) -- Approvals' and Users & Balances' "→ Review exceptions" links both need to land
  // on the Sync Exceptions sub-section specifically, not just the Reports tab's default. A fresh
  // object each time (not a bare string) so clicking the same link twice in a row still re-fires
  // the effect that reads it, even though the target section hasn't changed.
  const [reportsJump, setReportsJump] = useState(null);
  // Help & Support (see TimeOffHelpModal's own header comment above) -- one piece of state at
  // the shell level, same as personModal, so the entry point renders once in the header row
  // below and reaches every tab, including the real "Time Off only" lockdown.
  const [helpOpen, setHelpOpen] = useState(false);
  // In the full app (no Time Off only shell, so no avatar to open the profile screen), a header "Notifications" button
  // opens the same TimeOffProfileScreen in place (2026-12-22): without it, a GM or supervisor with full-app access could
  // not reach the "Weekly coverage email" switch, or any other notification setting.
  const [ownProfileOpen, setOwnProfileOpen] = useState(false);
  const goToSyncExceptions = useCallback(() => { setReportsJump({ section: 'sync' }); setTab('reports'); }, []);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      let myProfile = null;
      if (supabase) {
        const { data: userRes } = await supabase.auth.getUser();
        const uid = userRes?.user?.id || null;
        if (uid) {
          const { data } = await supabase.from('profiles').select('id, name, email, role, accessible_locs, person, position_tag').eq('id', uid).maybeSingle();
          // The address on their sign-in is the live one; the saved copy catches up within the hour after a change.
          myProfile = data ? { ...data, email: userRes.user.email || data.email } : null;
        }
      }
      setMe(myProfile);
      const teamView = !!myProfile && usesTeamView({ role: myProfile.role });
      const [adminRows, pol, bal, reqRows, route, tempCov, black, ownProfRows, lzRoster, lzContact, assignRows, status, dism, balChanges, orgEmails, links, tiers, balNext, teamDays, teamNames] = await Promise.all([
        loadTimeOffAdmins(), loadTimeOffPolicies(), loadTimeOffBalances({ year: YEAR() }), loadTimeOffRequests({}),
        loadTimeOffApprovalRouting(), loadTimeOffTempCoverage(), loadTimeOffBlackoutDates(), loadTimeOffEligibleProfiles(),
        loadLifelenzEmployeeRoster(), loadLifelenzEmployeeContact(), loadStaffAssignments(),
        loadTimeOffAccountStatus(), loadTimeOffExceptionDismissals(), loadBalanceChangeRequests({}), loadOrgEmailDirectory(),
        loadTimeOffIdentityLinks(), loadTimeOffBenefitTiers(),
        // Next year's balances, for the request form only (a Dec request for Jan dates is checked against next year's row).
        loadTimeOffBalances({ year: YEAR() + 1 }),
        // Crew see coworkers as names and approved days (usesTeamView); everyone else reads the full rows above.
        teamView ? loadTimeOffTeamDays() : null, teamView ? loadTimeOffTeamNames() : null,
      ]);
      const amIAdmin = !!myProfile && (myProfile.role === 'admin' || myProfile.role === 'owner' || adminRows.some(a => a.personId === myProfile.id));
      const teamOnly = teamView && !amIAdmin;
      const reqs = !teamOnly ? reqRows : teamDays ? mergeTeamDays(reqRows, teamDays)
        : teamViewRequests(reqRows, { personId: myProfile.id, routingRows: route, tempCoverageRows: tempCov });
      const profRows = teamOnly && teamNames ? mergeTeamNames(ownProfRows, teamNames) : ownProfRows;
      setAdmins(adminRows);
      setPolicies(pol);
      setBenefitTiers(tiers);
      setBalances(bal);
      setNextYearBalances(balNext || []);
      setRequests(reqs);
      seenRequests.current = requestsSignature(reqRows);
      setRouting(activeRoutingRows(route || [], profRows || []));
      setAllRouting(route || []);
      setTempCoverage(tempCov);
      setBlackouts(black);
      setProfiles(profRows);
      setAccountStatus(status);
      setDismissals(dism);
      setIdentityLinks(links);
      setStaffAssignments(assignRows);
      setBalanceChangeRequests(balChanges);
      setLifelenzRoster(lzRoster || []);
      setEligibleRoster(buildEligibleRoster({ profiles: profRows, staffAssignments: assignRows, lifelenzRoster: lzRoster, lifelenzContact: lzContact, orgEmails, identityLinks: links }));
      setIsAdmin(amIAdmin);
      // Only Sync Exceptions reads the roster change log, and only admins see that tab -- skip the
      // request for everyone else. null = log unavailable (draft migration not run yet) -> the
      // tab falls back to snapshot-only detection; see detectSyncExceptions().
      setStatusChanges(amIAdmin ? await loadLifelenzRosterStatusChanges() : null);
      // Hire dates for the auto grant-calculation engine -- admin-only fetch (RLS-gated anyway;
      // see loadLifelenzHireDates' own header -- a non-admin session would just get []).
      setHireDates(amIAdmin ? await loadLifelenzHireDates() : []);
      setProfileRosterDates(amIAdmin ? await loadProfileRosterDates() : []);
      // bl-20: last-login map for Users & Balances -- admin-only fetch, same reasoning as
      // hireDates immediately above (loadTimeOffLastLogins already fails soft to {} on its own).
      setLastLogins(amIAdmin ? await loadTimeOffLastLogins() : {});
      // Invite-acceptance report's own data -- admin-only fetch, same gate (loadPendingInvites
      // already fails soft to [] on its own, and its RLS policy is admin/owner-only anyway).
      setPendingInvites(amIAdmin ? await loadPendingInvites() : []);
    } catch (e) {
      setError('Failed to load Time Off data: ' + (e?.message || String(e)));
    }
    setLoading(false);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  // New requests appear without reloading the page (owner, 2026-12-30: "i cannot see the request in my account"). Checked when
  // Approvals or Team Calendar opens, when the viewer comes back to the page, and each minute one of them is showing. One small read;
  // the full reload runs only when something changed, never while someone is typing.
  const seenRequests = useRef(null);
  useEffect(() => {
    if (loading || demoMode || !supabase || (tab !== 'approvals' && tab !== 'calendar')) return undefined;
    let live = true, busy = false;
    const typing = () => /^(input|textarea|select)$/i.test(document.activeElement?.tagName || '');
    const check = async () => {
      if (busy || document.hidden || typing()) return;
      busy = true;
      try {
        const rows = await loadTimeOffRequests({});
        const sig = requestsSignature(rows);
        // An empty answer can also be a failed read, so it never clears what is on screen.
        if (live && rows.length && sig !== seenRequests.current && !typing()) await loadAll();
      } finally { busy = false; }
    };
    check();
    const timer = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, [tab, loading, demoMode, loadAll]);

  const profilesById = useMemo(() => {
    const m = {};
    for (const p of profiles) m[p.id] = p;
    return m;
  }, [profiles]);

  // "My Team" (owner ask, 2026-12-06) -- Map<roster row key, direct-report rows>, over the FULL
  // eligibleRoster + staffAssignments every admin surface already has in state. Computed here
  // (with every other hook) rather than after the loading/!supabase early returns below, so hook
  // call order stays identical across renders regardless of load state (rules of hooks).
  const directReportsMap = useMemo(() => buildDirectReports(eligibleRoster, { staffAssignments }), [eligibleRoster, staffAssignments]);
  // "My People" (owner ask, live, 2026-12-09 follow-up to the force-relogin hierarchy widening) --
  // every roster row this viewer's OWN staff_assignments position oversees (the FULL hierarchy,
  // not just one level like directReportsMap above), self-excluded. SAME predicate
  // (rosterUnderHierarchy -> callerOverseesForTarget) the "Force fresh login" button's own gate
  // already uses, so "who I can see here" and "who I can act on" can never drift apart into two
  // different definitions. A useMemo (a real hook), computed here rather than after the
  // loading/!supabase early returns below, for the exact same rules-of-hooks reason
  // directReportsMap just above is.
  const myHierarchyRoster = useMemo(() => rosterUnderHierarchy({ callerPerson: me?.person, roster: eligibleRoster, staffAssignments }),
    [me?.person, eligibleRoster, staffAssignments]);

  // Normalizes whatever a call site has in hand -- a full eligibleRoster row (Admin tables, which
  // already have one), or a bare personId (Approvals/Team Calendar, which only have requests'
  // person_id) -- into the shape PersonDrilldownModal expects. Never fetches anything new: a
  // personId with no roster match and no profile falls back to a name-only stub rather than
  // failing, so a stale/edge-case id still opens SOMETHING instead of silently doing nothing.
  const openPerson = useCallback((rowOrId) => {
    if (!rowOrId) return;
    if (typeof rowOrId === 'object') { setPersonModal(rowOrId); return; }
    const row = eligibleRoster.find(r => r.personId === rowOrId);
    if (row) { setPersonModal(row); return; }
    const prof = profilesById[rowOrId];
    if (prof) {
      setPersonModal({
        key: prof.id, personId: prof.id, personKey: prof.person || null, name: prof.name || prof.email || rowOrId,
        role: prof.role || null, loc: singleRealLoc(prof.accessible_locs) ? unpadLoc(singleRealLoc(prof.accessible_locs)) : null,
        email: prof.email || null, lifelenzStatus: null,
      });
      return;
    }
    setPersonModal({ key: String(rowOrId), personId: null, name: String(rowOrId), role: null, loc: null });
  }, [eligibleRoster, profilesById]);

  // Someone below approver level and not named in routing can still be the approver of a waiting request (a reporting-line step), so ask the database
  // which waiting requests they may decide. Only asked for that group; everyone else is settled by role or by name.
  const [decidableKeys, setDecidableKeys] = useState(null);
  const askDecidable = !loading && !isAdmin && !demoMode && !!me?.id && !isApproverViewer({ role: me?.role, personId: me?.id, routingRows: routing, tempCoverageRows: tempCoverage });
  const waitingPairs = askDecidable ? requests.filter(r => r.personId !== me?.id && r.status === 'pending').map(r => ({ loc: r.loc, personId: r.personId })) : [];
  const waitingKey = waitingPairs.map(r => `${r.loc}|${r.personId}`).sort().join(',');
  useEffect(() => {
    if (!waitingKey) { setDecidableKeys(null); return undefined; }
    let live = true;
    loadDecidableTimeOffKeys(waitingPairs).then(keys => { if (live) setDecidableKeys(keys); }).catch(() => { if (live) setDecidableKeys(null); });
    return () => { live = false; };
  }, [waitingKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // If flipping to "Employee" view leaves the current tab pointing at something an employee
  // wouldn't see (an admin-only tab, or Approvals with nothing actually pending), jump back to
  // "My Time Off" rather than render a blank pane for a tab that's no longer in the tab bar.
  // Flipping back to "Admin" never needs the reverse -- every employee-visible tab is still a
  // valid admin tab, so the current tab stays exactly where it was (lossless, no re-fetch).
  useEffect(() => {
    if (!viewingAsEmployee) return;
    const iOverseeNow = showsApprovals({ role: me?.role, personId: me?.id, routingRows: routing, tempCoverageRows: tempCoverage, requests, decidableKeys });
    const employeeTabs = visibleTimeOffTabs({ isAdmin: false, iOversee: iOverseeNow, iManageDirectReports: myDirectReports.length > 0, iManageHierarchy: myHierarchyRoster.length > 0 });
    if (!employeeTabs.some(t => t.id === tab)) setTab('request');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewingAsEmployee]);

  // Deep link from a push notification's "New time off request to review" click (see
  // TimeOffPanel's own `initialApprovalRequestId` prop comment above) -- switches to Approvals
  // once loading resolves, but ONLY if this viewer actually has one (`iOversee`/`isAdmin`
  // computed inline here, same formula the "Employee view" effect just above already uses,
  // rather than the `const iOversee` further down -- this hook has to run before this
  // component's `if (loading) return ...` early return below, same rules-of-hooks reason that
  // effect's own inline `iOverseeNow` exists instead of reusing that later const).
  // Deep links from Time Off emails: the 8am admin summary (?panel=time-off&tab=communications, admins only) and the
  // weekly coverage digest (tab=approvals and tab=calendar for anyone who approves). A link to a tab the viewer
  // can't see just lands on My Time Off.
  useEffect(() => {
    if (loading || typeof location === 'undefined') return;
    const sp = new URLSearchParams(location.search);
    if (sp.get('panel') !== 'time-off') return;
    const want = sp.get('tab');
    const iOverseeNow = showsApprovals({ role: me?.role, personId: me?.id, routingRows: routing, tempCoverageRows: tempCoverage, requests, decidableKeys });
    if (timeOffDeepLinkTab(want, { isAdmin, iOversee: iOverseeNow })) setTab(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, isAdmin, !!decidableKeys?.size]);
  useEffect(() => {
    if (loading || !initialApprovalRequestId) return;
    const iOverseeNow = showsApprovals({ role: me?.role, personId: me?.id, routingRows: routing, tempCoverageRows: tempCoverage, requests, decidableKeys });
    if (isAdmin || iOverseeNow) setTab('approvals');
  }, [loading, initialApprovalRequestId, isAdmin, requests, me?.id, !!decidableKeys?.size]);

  // Forces this whole subtree to the standalone fixed light palette defined in meridian.css under
  // [data-timeoff-root] -- see that block's own header comment for why (owner decision,
  // 2026-12-06: always white/light here, independent of the app's current theme/colorMode).
  const _toRoot = { 'data-timeoff-root': '' };
  if (loading) return div({ ..._toRoot, style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12, background: 'var(--bg)' } }, 'Loading…');
  if (!supabase) return div({ ..._toRoot, style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 12, background: 'var(--bg)' } }, 'Time Off needs a live connection -- not available in local-only mode.');
  if ((profileOpen || ownProfileOpen) && me) return h(TimeOffProfileScreen, { me, onBack: () => { setOwnProfileOpen(false); if (onCloseProfile) onCloseProfile(); } });

  // View As Role simulation (see this function's own header comment) -- pure derivation lives in
  // engine/time-off.js's viewAsSimState()/inSimScope() (independently tested there); `simulating`
  // is true only for a REAL Time Off admin previewing a role below their own (level 1) -- "View as
  // Owner" from an Admin account, or no simulation at all, leaves everything below exactly as it
  // was. `staffAssignments` is this panel's own already-loaded staff_assignments rows
  // (loadStaffAssignments(), same table/shape App.js's ds.assignmentRows reads) -- reused rather
  // than threading a second copy down from App.js.
  // A non-admin previewer (area supervisor and up, App.js's resolved preview) simulates too: App only passes a viewAsRole that
  // engine/view-as.js validated as strictly below the real role, so `|| !!viewAsRole` can never simulate an equal or higher one.
  const simState = viewAsSimState({ isAdmin: isAdmin || !!viewAsRole, viewAsRole, viewAsScope, staffAssignments });
  const { simulating, simAltitude } = simState;
  const simBalances = simulating ? balances.filter(b => inSimScope(b.loc, simState)) : balances;
  const simRoster = simulating ? eligibleRoster.filter(r => inSimScope(r.loc, simState)) : eligibleRoster;
  // `meView` overrides ONLY `role` (and, for a store-tier simulation, `accessible_locs`, so
  // TeamCalendarTab's own "Viewing: <store>" label reads right) -- `id` is untouched, so every
  // self-exclusion check below (`r.personId !== me?.id`) still correctly excludes the REAL signed-
  // in admin, and every decide/approve action a simulated session takes is still a real action
  // taken by the real admin, not a second identity. This is what makes ApprovalsTab's existing
  // `myLevel = roleLevel(me?.role)` (and blackoutOverrideInfo's identical reuse of it) correctly
  // reflect the SIMULATED role's authority (e.g. "View as GM" can no longer see the OM/DO-only
  // balance-change decision section) with no changes needed inside ApprovalsTab itself.
  const meView = simulating ? { ...me, role: viewAsRole, accessible_locs: simAltitude === 'store' ? (Array.isArray(viewAsScope) ? viewAsScope : [viewAsScope]) : me?.accessible_locs } : me;
  // Previewing a crew role shows coworkers the way crew see them; a real crew sign-in already loaded them that way.
  const teamView = usesTeamView({ role: meView?.role, isAdmin: isAdmin && !simulating });
  const shownRequests = simulating && teamView ? teamViewRequests(requests, { personId: me?.id }) : requests;
  const simRequests = simulating ? shownRequests.filter(r => inSimScope(r.loc, simState)) : requests;
  const simScopeLabel = simulating ? (Array.isArray(viewAsScope) ? (viewAsScope.length === 1 ? sName(unpadLoc(viewAsScope[0])) : viewAsScope.length + ' stores') : simAltitude === 'store' ? sName(unpadLoc(viewAsScope)) : viewAsScope ? viewAsScope : null) : null;

  // Approvals shows while something is waiting, or for an approver-level viewer with nothing waiting (isApproverViewer).
  // View as uses the simulated role, so "View as GM" shows it and "View as SM/AM/DM" does not.
  // Who sees Approve / Deny on the calendar and on a person's page. Demo data is not checked, so everything is offered there.
  const mayDecide = r => demoMode || mayOfferDecision({ isAdmin: effectiveAdmin, leadersCanDecide: policies?.leadersCanDecide, viewer: meView, requesterRole: profilesById[r.personId]?.role, routingRows: routing, tempCoverageRows: tempCoverage });
  const iOversee = showsApprovals({ role: meView?.role, personId: meView?.id, routingRows: routing, tempCoverageRows: tempCoverage, requests: simRequests, decidableKeys });
  // Flat, peer-level tab structure (owner, 2026-12-06: "the tabs at top... really want the look
  // and feel of the mockup here"). The mockup's own real nav (read directly from
  // AdminReports.dc.html/AdminUsers.dc.html) is an Employee/Admin ROLE-VIEW toggle, and in Admin
  // view, Approvals / Users & Balances / Reports / Policies are flat peer tabs -- NOT nested under
  // one "Admin" wrapper tab with its own separate sub-tab row, which is how this file had it
  // before this pass. This app's admin surface is bigger than those four mockup screens (Sync
  // Exceptions, Approval Routing both pre-date this dispatch and have no mockup page of their
  // own) -- kept as real functionality, never removed, but NOT as two more flat peer tabs either:
  // same-night follow-up from the owner ("reports and settings still not consolidated?") moved
  // Sync Exceptions to a sub-section inside Reports, and merged Routing + Policies into one
  // Settings tab (see AdminReportsTab's and AdminSettingsTab's own sub-nav + header comments).
  // Order: the mockup's own four tab concepts first (request/calendar/approvals/users), then
  // Reports and Settings.
  //
  // Judgment call (task explicitly asked for one, documented here): for an admin, Approvals is
  // now ALWAYS one of the flat peer tabs, shown even with nothing pending (ApprovalsTab already
  // renders a clean "Nothing waiting on your decision" empty state) -- matching the mockup's own
  // always-present tab in Admin view. A NON-admin who merely oversees someone (iOversee, e.g. a
  // GM covering for their own AM) is not in "Admin view" at all; their Approvals visibility is
  // UNCHANGED from before this pass -- shown only when they actually have something to decide.
  // `effectiveAdmin` is what every TAB-VISIBILITY and ADMIN-CONTENT check below reads -- real
  // `isAdmin` stays untouched (used only to decide whether the Employee/Admin toggle itself
  // renders at all, and passed to loadAll's own admin-only Supabase reads, neither of which this
  // view toggle should affect). This is what makes "Employee" view a pure render-time filter: no
  // data is re-fetched or dropped, only what's DRAWN from state already in memory changes.
  // Simulating any role below admin's own forces the same employee-shaped view the real
  // Employee/Admin toggle produces -- "View as GM" must never leave the real Time Off admin
  // surface (Users & Balances, Reports, Settings) reachable.
  const effectiveAdmin = isAdmin && !viewingAsEmployee && !simulating;
  // Approve / Deny from Team Calendar and from a person's card.
  async function decideFromCard(id, status, comment) {
    if (demoMode) { applyDemoDecision(id, status); return; }
    const r = requests.find(x => x.id === id);
    const bl = status === 'approved' && r ? blackoutOverrideInfo({ request: r, blackouts, profilesById, myId: me?.id }) : null;
    if (bl?.canOverride && !confirmBlackoutOverride(bl.conflicts)) return;
    const res = await decideTimeOffRequest({ id, status, comment });
    if (bl && !res?.error) await logBlackoutOverride(r, me);
    await loadAll();
    // A refusal from the database (balance, blackout, already decided) must be shown, never pass as a quiet no-op.
    if (res?.error) alert(res.error);
  }
  // "My Team" eligibility (owner ask, 2026-12-06) -- this viewer's OWN roster row (by personId,
  // not by role) and whatever buildDirectReports() resolved for it (directReportsMap, computed
  // above with the other hooks -- see rules-of-hooks note there for why it can't live here,
  // after the loading/!supabase early returns). Deliberately NOT simulated -- the real admin has
  // no roster row of their own regardless of which role is being previewed, so "My Team" stays
  // empty under simulation exactly as it already was; out of scope for this pass.
  const myRosterRow = eligibleRoster.find(r => r.personId === me?.id) || null;
  const myDirectReports = myRosterRow ? (directReportsMap.get(myRosterRow.key) || []) : [];
  // Scoped Reports access (owner ask, 2026-12-14 -- see scopedReportsLock()'s own header comment
  // for the full rationale). Driven off the REAL `me`/`isAdmin`, never `meView`/`effectiveAdmin` --
  // same "not simulated" posture as myHierarchyRoster/myDirectReports just above, since there is
  // no real-world case of a genuine AS/OM/DO ALSO being a real Time Off Admin previewing a role
  // (the Employee/Admin toggle and View As Role are both themselves admin-only UI this viewer
  // never reaches). `!isAdmin` (the real binary, not effectiveAdmin) so a viewer who already has
  // the real, unrestricted Reports tab never also gets a redundant locked copy of it. The id-not-
  // null check withholds the tab entirely rather than handing someone an always-empty report --
  // "not assigned to a group yet" is a real, pre-existing gap (same one reportsTierScope's own
  // fallback-to-first-entry comment already names for the full-admin picker), not something this
  // tab should paper over by just showing nothing.
  const myReportsScopeLock = scopedReportsLock(me);
  const scopedReportsAccess = !isAdmin && !!myReportsScopeLock && myReportsScopeLock.scopeValue.id != null;
  // An owner on Time Off only looks and approves, and changes nothing: no My Team (proposes balances) or My People (signs people out).
  const viewOnlyOwner = isViewOnlyOwner({ role: me?.role, positionTag: me?.position_tag, isAdmin });
  const TABS = visibleTimeOffTabs({ isAdmin: effectiveAdmin, iOversee, iManageDirectReports: !viewOnlyOwner && myDirectReports.length > 0, iManageHierarchy: !viewOnlyOwner && myHierarchyRoster.length > 0, scopedReports: scopedReportsAccess || viewOnlyOwner,
    gmMessages: meView?.role === 'gm' && !effectiveAdmin && (simulating || !!policies?.gmMessages) });
  // The calendar tab can go away while it is open (View as, or the last waiting request was decided): show My Time Off.
  const shownTab = (tab === 'calendar' || tab === 'messages') && !TABS.some(t => t.id === tab) ? 'request' : tab;

  // View as GM shows an admin the Messages screen with that store's managers; it cannot send.
  const gmPreviewLoc = simulating && meView?.role === 'gm' ? singleRealLoc(meView.accessible_locs) : null;
  const gmPreview = simulating ? { on: !!policies?.gmMessages, people: gmPreviewLoc ? profiles.filter(p => ['sm_am_dm', 'manager'].includes(p.role) && !p.disabled_at && !p.merged_into && unpadLoc(singleRealLoc(p.accessible_locs)) === unpadLoc(gmPreviewLoc)).map(p => ({ id: p.id, name: p.name || 'Manager', title: p.position_tag })) : [] } : null;

  return div({ ..._toRoot, style: { display: 'flex', flexDirection: 'column', minHeight: '100%', background: 'var(--bg)' } },
    error && div({ style: { padding: '8px 14px', color: 'var(--crit)', fontSize: 12 } }, error),
    h(PinnedHead, { lead: div({ 'data-timeoff-header': true, style: { display: 'flex', alignItems: 'center', justifyContent: compactHeader ? 'flex-end' : 'space-between', gap: 10, flexWrap: 'wrap', padding: compactHeader ? '4px 14px 0' : '14px 14px 0' } },
      !compactHeader && h(TimeOffBrandMark),
      // Simulation label (owner ask, 2026-12-07) -- the shell-level "View As" banner already
      // shows above this whole panel, but this file forces its own fixed light palette
      // (_toRoot) and is often opened as a full RoutePanelShell, so a second, concrete reminder
      // of exactly what's being previewed -- and that Approvals/Calendar are now scoped to it --
      // stays worth the extra line here.
      simulating && h(StatusPill, {
        label: `Viewing as ${DEFAULT_ROLES.find(r => r.id === viewAsRole)?.label || viewAsRole}` + (simScopeLabel ? ` · ${simScopeLabel}` : ''),
        tone: 'warn',
      }),
      // Hidden while simulating -- "View as GM" already forces the employee-shaped view below
      // (effectiveAdmin), so a second, independent Employee/Admin toggle here would just be a
      // confusing, no-op control sitting next to it.
      isAdmin && !simulating && h(CapsuleToggle, {
        options: [{ id: 'employee', label: 'Employee' }, { id: 'admin', label: 'Admin' }],
        value: viewingAsEmployee ? 'employee' : 'admin',
        onChange: v => setViewingAsEmployee(v === 'employee'),
      }),
      // The Demo Data button was removed before go-live (owner, 2026-12-19). Demo mode itself
      // stays in the code (demoMode state, the synthetic data set) but nothing turns it on.
      // Help & Support entry point (see TimeOffHelpModal's own header comment) -- always
      // rendered, every role, every tab, with zero gate: this is the one control in this header
      // row that is NOT admin-only, since it's exactly as needed by a plain employee locked to
      // "Time Off only" as by an admin.
      btn({
        onClick: () => setHelpOpen(true), type: 'button', title: 'Help & Support',
        style: { padding: '7px 12px', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)' },
      }, phLabel('question', 'Help')),
      !compactHeader && me && btn({
        onClick: () => setOwnProfileOpen(true), type: 'button', title: 'Your Time Off notification settings', 'data-timeoff-notif-settings': true,
        style: { padding: '7px 12px', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)' },
      }, phLabel('bell', 'Notifications')),
      // Admin guide (owner, 2026-12-20: "add a button in admin section for direct link to this help article").
      // Opens the Time Off admin guide (timeoff_onboarding_guide) in place, the same article card the "?" icons
      // open. Time Off admins only, and hidden in Employee view or View As, like the admin tabs (effectiveAdmin).
      effectiveAdmin && span({ 'data-timeoff-admin-guide': true, style: { display: 'inline-flex' } },
        h(InfoIcon, { articleKey: 'timeoff_onboarding_guide', label: phLabel('book-open', 'Admin guide'),
          labelStyle: { padding: '7px 12px', borderRadius: 8, fontWeight: 700, fontSize: 12, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', textDecoration: 'none', whiteSpace: 'nowrap' } })),
      // Approver guide (owner, 2026-12-29: "a separate button based on approver or not"): the same button for
      // anyone who has the Approvals tab but is not in the admin view, which carries the Admin guide instead.
      !effectiveAdmin && TABS.some(t => t.id === 'approvals') && span({ 'data-timeoff-approver-guide': true, style: { display: 'inline-flex' } },
        h(InfoIcon, { articleKey: 'timeoff_approving_guide', label: phLabel('book-open', 'Approver guide'),
          labelStyle: { padding: '7px 12px', borderRadius: 8, fontWeight: 700, fontSize: 12, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', textDecoration: 'none', whiteSpace: 'nowrap' } })),
      // App version (owner, 2026-12-19: "add a small app version number to time off panel"), so
      // anyone reporting a problem can say which build they are on.
      // window.__MERIDIAN_VERSION__ is set by App.js from changelog-latest.js (the only module
      // allowed to import changelog data).
      typeof window !== 'undefined' && window.__MERIDIAN_VERSION__ && span({ 'data-timeoff-version': true, title: `Meridian version ${window.__MERIDIAN_VERSION__}`,
        style: { fontSize: 10.5, color: 'var(--text3)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
        `v${window.__MERIDIAN_VERSION__}`),
    ) },
      div({ style: { padding: '10px 14px 0' } }, h(UnderlineTabs, { tabs: TABS, value: shownTab, onChange: setTab }))),
    demoMode && Banner({ tone: 'warn' }, div(null,
      phLabel('flask', 'Showing invented demo data -- not real employees or balances. Browsing every tab is safe; an action button (Approve/Deny/etc.) still calls the real backend and will fail harmlessly against these fake ids, so prefer looking over clicking during a demo.', { top: true }))),
    div({ style: { flex: 1, minWidth: 0, padding: 16 } },
      shownTab === 'request' && h(RequestTab, { me, balances, nextYearBalances, policies, requests: shownRequests, blackouts, routing, tempCoverage, profilesById, staffAssignments, roster: eligibleRoster, onSubmitted: loadAll, onOpenPerson: openPerson }),
      shownTab === 'calendar' && h(TeamCalendarTab, { me: meView, mayDecide, requests: simRequests, blackouts, policies, profilesById, onOpenPerson: openPerson, onDecided: decideFromCard }),
      tab === 'approvals' && h(ApprovalsTab, { me: meView, requests: simRequests, profilesById, blackouts, demoMode,
        onDecided: (id, status) => { if (demoMode) { applyDemoDecision(id, status); return; } return loadAll(); }, onOpenPerson: openPerson,
        isAdmin: effectiveAdmin, roster: simRoster, balances: simBalances, policies, accountStatus, dismissals, statusChanges, onGoToSync: goToSyncExceptions, onGoToReports: () => setTab('reports'),
        balanceChangeRequests, highlightRequestId: initialApprovalRequestId, emailAction: simulating ? null : emailAction, onEmailAction: setEmailAction, routedOnly: !effectiveAdmin && !demoMode && !simulating }),
      tab === 'team-balances' && h(TeamBalancesTab, {
        me, directReports: myDirectReports, balances, policies,
        myProposals: balanceChangeRequests.filter(r => r.proposerId === me?.id), onChanged: loadAll,
      }),
      // "My People" (owner ask, live, 2026-12-09) -- view + force-relogin ONLY, for a non-admin
      // approver with real hierarchy reach. Deliberately its own minimal component, not a
      // restricted mode of AdminUsersTab -- see MyPeopleTab's own header comment for why. No
      // admin gate on this line, same "additive, every employee-visible tab is still valid under
      // Admin view" posture 'team-balances' just above already has.
      tab === 'my-people' && h(MyPeopleTab, { roster: myHierarchyRoster }),
      shownTab === 'messages' && h(React.Suspense, { fallback: div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…') },
        h(LazyGmMessages, { preview: gmPreview })),
      tab === 'users' && effectiveAdmin && h(AdminUsersTab, { roster: eligibleRoster, pendingInvites, balances: balancesBothYears, admins, onChanged: loadAll, onGoToSync: goToSyncExceptions, statusChanges, accountStatus, dismissals, identityLinks, onOpenPerson: openPerson,
        staffAssignments, routing, onSuggestRouting: TEAMS_SETTINGS_ENABLED ? (s => { setRoutingPrefill({ ...s }); setTab('settings'); }) : undefined, hireDates, profileRosterDates, policies, lastLogins, benefitTiers, me, profiles, requests }),
      // `scopeLock` is null for a real admin (full, unrestricted Reports, unchanged) and the
      // viewer's own locked {tier,scopeValue} for a scoped AS/OM/DO (scopedReportsAccess) -- see
      // AdminReportsTab's own `scopeLock` prop header comment for what that locks down.
      tab === 'record-vacation' && effectiveAdmin && h(AdminRecordTimeOffTab, { roster: eligibleRoster, pendingInvites, profiles, accountStatus, balances: balancesBothYears, requests, policies, me, admins, isTimeOffAdmin: effectiveAdmin, blackouts, onChanged: loadAll, demoMode }),
      tab === 'reports' && (effectiveAdmin || scopedReportsAccess || viewOnlyOwner) && h(AdminReportsTab, { viewOnly: viewOnlyOwner, balances, nextYearBalances, policies, roster: eligibleRoster, me, requests, accountStatus, dismissals, identityLinks, statusChanges, onChanged: loadAll, onOpenPerson: openPerson, jumpTo: reportsJump, profilesById, profiles, lastLogins, pendingInvites, hireDates, profileRosterDates, benefitTiers, scopeLock: effectiveAdmin ? null : myReportsScopeLock, lifelenzRoster, routing, staffAssignments, tempCoverage, admins }),
      tab === 'announcements' && effectiveAdmin && h(AdminAnnouncementsTab, { roster: eligibleRoster, stagedInvites: pendingInvites }),
      tab === 'communications' && effectiveAdmin && h(React.Suspense, { fallback: div({ style: { padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 12 } }, 'Loading…') },
        h(LazyCommunicationsTab, { me, admins, profiles, roster: eligibleRoster, pendingInvites, lastLogins, onChanged: loadAll })),
      // A non-admin approver (iOversee && !effectiveAdmin) reaches this same tab now too, but
      // read-only and restricted to Grant & Carryover / Blackout Dates -- see visibleTimeOffTabs'
      // own comment and AdminSettingsTab's `readOnly` prop above. `onChanged` is intentionally
      // still `loadAll` even for a read-only viewer: nothing in that render path ever calls it
      // (no Save button exists there), so it's a no-op prop, not a live write path.
      tab === 'settings' && (effectiveAdmin || iOversee) && h(AdminSettingsTab, { policies, routing: allRouting, tempCoverage, blackouts, admins, roster: eligibleRoster, profiles, onChanged: loadAll, staffAssignments, prefill: routingPrefill, benefitTiers, readOnly: !effectiveAdmin, pendingInvites }),
    ),
    personModal && h(PersonDrilldownModal, {
      person: personModal, me: meView, isAdmin: effectiveAdmin, balances: balancesBothYears, requests: shownRequests, accountStatus, statusChanges, staffAssignments, roster: eligibleRoster, policies,
      teamView: teamView && personModal.personId !== me?.id && !shownRequests.some(r => r.personId === personModal.personId && !r.limited),
      onClose: () => setPersonModal(null), onPersonSaved: loadAll, mayDecide, pendingInvites,
      onDecide: decideFromCard, blackouts,
    }),
    helpOpen && h(TimeOffHelpModal, { me, approver: TABS.some(t => t.id === 'approvals'), onClose: () => setHelpOpen(false) }),
  );
}
