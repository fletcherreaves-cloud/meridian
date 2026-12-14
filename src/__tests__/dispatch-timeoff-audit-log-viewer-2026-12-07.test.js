// @vitest-environment happy-dom
// @ts-nocheck
// Standalone Audit Log viewer (owner ask, 2026-12-07: "right now there is no dedicated place to
// just browse the audit log itself... a direct audit trail viewer is real accountability
// infrastructure, not a nice-to-have"). Schema/action-value measurements that informed this test
// data are recorded in memory/finding-time-off-audit-log-viewer-2026-12-07.md.
//
// Pure-logic tests for engine/time-off.js's timeOffAuditEntrySummary/auditActionLabel/
// distinctAuditActions/auditEntrySubjectPersonId/timeOffAuditCompactChange, plus a rendered
// integration test proving AdminReportsTab's new "Audit Log" section actually wires the engine
// functions in: real rows render, action-type/date/person filters narrow the list, and the
// plain-English summary (or its before/after fallback) shows for the real action types measured
// live in time_off_audit_log.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  timeOffAuditEntrySummary, auditActionLabel, distinctAuditActions,
  auditEntrySubjectPersonId, timeOffAuditCompactChange, timeOffAuditFieldDiff,
} from '../engine/time-off.js';

// Setting a controlled <input>'s `.value` directly then dispatching 'input' is a no-op in this
// test environment -- React patches the INSTANCE's own value setter to track changes, so a plain
// assignment never registers as a change. Going through the prototype's native setter (same
// `setNativeValue` convention src/__tests__/command-palette.test.js already uses) bypasses that
// tracker so the dispatched 'input' event is seen as a real change and onChange actually fires.
function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const nameOf = id => ({ p1: 'Alice', p2: 'Bob', admin1: 'Dana Admin' }[id] || id);
const storeLabelOf = loc => ({ 3708: 'Freeport', '0003708': 'Freeport' }[loc] || loc);
const fmtDate = iso => iso; // identity -- these tests only care about which pieces appear, not locale formatting

describe('timeOffAuditEntrySummary -- plain-English one-liners for the real action types', () => {
  it('request.submit', () => {
    const e = { action: 'request.submit', targetId: 'req1', after: { person_id: 'p1', bucket: 'vacation', start_date: '2026-12-10', end_date: '2026-12-12', days_requested: 3 } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe('Alice submitted a Vacation request for 2026-12-10 – 2026-12-12 (3 days)');
  });

  it('request.approve names the person from the before snapshot', () => {
    const e = { action: 'request.approve', targetId: 'req1', before: { person_id: 'p1', bucket: 'pto', start_date: '2026-12-10', end_date: '2026-12-10' }, after: { status: 'approved', comment: null } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe("Approved Alice's PTO request (2026-12-10)");
  });

  it('request.override_approve notes the override', () => {
    const e = { action: 'request.override_approve', targetId: 'req1', after: { loc: '3708', startDate: '2026-12-10', endDate: '2026-12-10', overriddenBy: 'admin1' } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toContain('admin override');
  });

  it('request.deny includes the reason when one was given', () => {
    const e = { action: 'request.deny', targetId: 'req1', before: { person_id: 'p1', bucket: 'vacation', start_date: '2026-12-10', end_date: '2026-12-10' }, after: { status: 'denied', comment: 'blackout period' } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe('Denied Alice\'s Vacation request (2026-12-10) -- "blackout period"');
  });

  it('request.cancel has no person to resolve, still produces a sentence', () => {
    const e = { action: 'request.cancel', targetId: 'req1' };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe('Cancelled a time off request');
  });

  it('balance.adjust resolves the composite targetId "personId:bucket:year"', () => {
    const e = { action: 'balance.adjust', targetId: 'p2:vacation:2026', after: { grantedDays: 15 } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe("Set Bob's Vacation balance for 2026 to 15 granted days");
  });

  it('balance.auto_grant uses the auto-grant verb', () => {
    const e = { action: 'balance.auto_grant', targetId: 'p1:pto:2026', after: { grantedDays: 5 } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe("Auto-granted Alice's PTO balance for 2026 to 5 granted days");
  });

  it('admin.grant / admin.revoke', () => {
    expect(timeOffAuditEntrySummary({ action: 'admin.grant', targetId: 'p1', after: { superAdmin: true } }, { nameOf, storeLabelOf, fmtDate }))
      .toBe('Granted Alice Time Off Admin access (Super Admin)');
    expect(timeOffAuditEntrySummary({ action: 'admin.revoke', targetId: 'p1' }, { nameOf, storeLabelOf, fmtDate }))
      .toBe("Revoked Alice's Time Off Admin access");
  });

  // Real coverage gap found 2026-12-08 (owner ask, re-reviewing the Audit Log viewer: "rework the
  // description facing the user to easy to understand plain english"). lib/supabase.js's
  // admin_force_relogin() writes this action with NO before/after payload at all -- it fell
  // through to timeOffAuditCompactChange's "(no change data recorded)" fallback, which is
  // technically accurate but names nobody. targetId IS the affected person, so no payload is
  // needed to produce a real sentence.
  it('admin.force_relogin names who was required to sign in fresh, with no before/after payload at all', () => {
    expect(timeOffAuditEntrySummary({ action: 'admin.force_relogin', targetType: 'profiles', targetId: 'p1' }, { nameOf, storeLabelOf, fmtDate }))
      .toBe('Required Alice to sign in fresh on next load');
  });

  it('account.mark_transfer prefers the name on the payload over nameOf', () => {
    const e = { action: 'account.mark_transfer', targetId: 'p1', after: { loc: '3708', name: 'Alice Smith' } };
    expect(timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate })).toBe('Marked Alice Smith as a store transfer');
  });

  it('routing.edit: a real step edit and a deletion read differently', () => {
    const edited = { action: 'routing.edit', targetId: 'org::1', after: { step_order: 1, approver_person_id: 'admin1' } };
    const deleted = { action: 'routing.edit', targetId: 'id1', after: { deleted: true } };
    expect(timeOffAuditEntrySummary(edited, { nameOf, storeLabelOf, fmtDate })).toBe('Set approval routing step 1 to Dana Admin');
    expect(timeOffAuditEntrySummary(deleted, { nameOf, storeLabelOf, fmtDate })).toBe('Deleted an approval routing step');
  });

  it('blackout.edit names the store when one is scoped, "org-wide" otherwise', () => {
    const scoped = { action: 'blackout.edit', after: { loc: '3708', start_date: '2026-12-24', end_date: '2026-12-26' } };
    const orgWide = { action: 'blackout.edit', after: { start_date: '2026-12-24', end_date: '2026-12-24' } };
    expect(timeOffAuditEntrySummary(scoped, { nameOf, storeLabelOf, fmtDate })).toBe('Set a blackout date for Freeport (2026-12-24 – 2026-12-26)');
    expect(timeOffAuditEntrySummary(orgWide, { nameOf, storeLabelOf, fmtDate })).toBe('Set a blackout date (org-wide) (2026-12-24)');
  });

  it('policy.edit gets a short generic one-liner (its payload is too multi-field for a single sentence)', () => {
    expect(timeOffAuditEntrySummary({ action: 'policy.edit', after: { vacationDaysPerYear: 10 } }, { nameOf, storeLabelOf, fmtDate }))
      .toBe('Updated the time off policy settings');
  });

  it('an unrecognized action returns null, not a crash or a blank string', () => {
    expect(timeOffAuditEntrySummary({ action: 'something.nobody_wrote_yet', after: {} }, { nameOf, storeLabelOf, fmtDate })).toBeNull();
  });

  it('a null/undefined entry returns null', () => {
    expect(timeOffAuditEntrySummary(null)).toBeNull();
    expect(timeOffAuditEntrySummary(undefined)).toBeNull();
  });
});

describe('auditActionLabel', () => {
  it('known actions get a house label', () => {
    expect(auditActionLabel('request.submit')).toBe('Request submitted');
    expect(auditActionLabel('admin.grant')).toBe('Admin access granted');
    expect(auditActionLabel('admin.force_relogin')).toBe('Forced fresh sign-in');
  });
  it('an unknown action is prettified generically, never left as a raw dotted string', () => {
    expect(auditActionLabel('widget.frobnicate')).toBe('Widget frobnicate');
  });
  it('empty/missing action does not throw', () => {
    expect(auditActionLabel(null)).toBe('(unknown action)');
    expect(auditActionLabel('')).toBe('(unknown action)');
  });
});

describe('distinctAuditActions', () => {
  it('dedupes and preserves first-seen order', () => {
    const log = [{ action: 'b' }, { action: 'a' }, { action: 'b' }, { action: 'c' }, { action: 'a' }];
    expect(distinctAuditActions(log)).toEqual(['b', 'a', 'c']);
  });
  it('empty input -> empty array', () => {
    expect(distinctAuditActions([])).toEqual([]);
    expect(distinctAuditActions()).toEqual([]);
  });
});

describe('auditEntrySubjectPersonId', () => {
  it('resolves the composite balance.adjust targetId to the personId segment', () => {
    expect(auditEntrySubjectPersonId({ action: 'balance.adjust', targetId: 'p1:vacation:2026' })).toBe('p1');
  });
  it('admin.grant/revoke and account.* use the targetId directly', () => {
    expect(auditEntrySubjectPersonId({ action: 'admin.grant', targetId: 'p1' })).toBe('p1');
    expect(auditEntrySubjectPersonId({ action: 'account.deactivate', targetId: 'p1' })).toBe('p1');
  });
  it('request actions resolve the subject off the before/after payload', () => {
    expect(auditEntrySubjectPersonId({ action: 'request.deny', before: { person_id: 'p2' } })).toBe('p2');
  });
  it('org-level actions (no person) return null', () => {
    expect(auditEntrySubjectPersonId({ action: 'policy.edit', after: { vacationDaysPerYear: 10 } })).toBeNull();
    expect(auditEntrySubjectPersonId({ action: 'routing.edit', after: { deleted: true } })).toBeNull();
  });
});

describe('timeOffAuditCompactChange -- the before/after fallback for actions with no one-liner', () => {
  it('shows a before -> after pair when both exist', () => {
    const s = timeOffAuditCompactChange({ before: { status: 'pending' }, after: { status: 'approved' } });
    expect(s).toContain('status: "pending"');
    expect(s).toContain('status: "approved"');
    expect(s).toContain('→');
  });
  it('shows just "Set: ..." when there is no before snapshot', () => {
    expect(timeOffAuditCompactChange({ after: { grantedDays: 5 } })).toBe('Set: grantedDays: 5');
  });
  it('shows just "Was: ..." when there is no after snapshot', () => {
    expect(timeOffAuditCompactChange({ before: { status: 'pending' } })).toBe('Was: status: "pending"');
  });
  it('a row with neither says so plainly', () => {
    expect(timeOffAuditCompactChange({ action: 'request.cancel' })).toBe('(no change data recorded)');
  });
  it('a null entry does not throw', () => {
    expect(timeOffAuditCompactChange(null)).toBe('');
  });
});

// ============================================================================
// Rendered integration: AdminReportsTab's new "Audit Log" section.
// ============================================================================
const AUDIT_ROWS = [
  { id: 'a1', actorId: 'p1', action: 'request.submit', targetType: 'time_off_requests', targetId: 'req1',
    before: null, after: { person_id: 'p1', bucket: 'vacation', start_date: '2026-12-10', end_date: '2026-12-12', days_requested: 3 },
    createdAt: '2026-12-05T10:00:00Z' },
  { id: 'a2', actorId: 'admin1', action: 'request.deny', targetType: 'time_off_requests', targetId: 'req1',
    before: { person_id: 'p1', bucket: 'vacation', start_date: '2026-12-10', end_date: '2026-12-12' }, after: { status: 'denied', comment: 'blackout period' },
    createdAt: '2026-12-06T10:00:00Z' },
  { id: 'a3', actorId: 'admin1', action: 'admin.grant', targetType: 'time_off_admins', targetId: 'p2',
    before: null, after: { superAdmin: false }, createdAt: '2026-12-01T10:00:00Z' },
  // An action this file's summarizer deliberately doesn't recognize, to prove the compact
  // before/after fallback renders instead of a crash or a blank cell.
  { id: 'a4', actorId: 'admin1', action: 'widget.frobnicate', targetType: 'time_off_widgets', targetId: 'w1',
    before: { color: 'red' }, after: { color: 'blue' }, createdAt: '2026-12-02T10:00:00Z' },
];

vi.mock('../lib/supabase.js', () => ({
  // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
  // useCustomLocationGroups() hook now reaches through here from any mounted panel
  // that uses LocationSelector's checklist variant.
  loadCustomLocationGroups: async () => [],
  loadTimeOffAuditLog: vi.fn().mockResolvedValue(AUDIT_ROWS),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  decideBalanceChangeRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  undoTimeOffDenial: vi.fn().mockResolvedValue({ error: null }),
}));

describe('AdminReportsTab > Audit Log section (rendered)', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }

  async function openAuditLog(container) {
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Audit Log');
    expect(tabBtn).toBeTruthy();
    await act(async () => { tabBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }

  function baseProps(extra = {}) {
    const profilesById = { p1: { id: 'p1', name: 'Alice' }, p2: { id: 'p2', name: 'Bob' }, admin1: { id: 'admin1', name: 'Dana Admin' } };
    const roster = [{ personId: 'p1', name: 'Alice', role: 'gm' }, { personId: 'p2', name: 'Bob', role: 'gm' }];
    const admin = { id: 'admin1', role: 'admin' };
    return { balances: [], policies: { carryoverRule: 'use_it_or_lose_it' }, roster, me: admin, requests: [], profilesById, ...extra };
  }

  it('loads real rows and renders a plain-English summary for recognized actions', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);

    // Who / what / plain-English summary all resolve through the real roster/profilesById.
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('Dana Admin');
    expect(container.textContent).toContain('Request submitted'); // action pill label
    expect(container.textContent).toContain('submitted a Vacation request');
    expect(container.textContent).toContain('blackout period'); // deny reason folded into the summary
    expect(container.textContent).toContain('Granted Bob Time Off Admin access');
  });

  it('an unrecognized action falls back to the compact before/after display, not a blank row', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);
    expect(container.textContent).toContain('Widget frobnicate'); // prettified action-type pill
    expect(container.textContent).toContain('color: "red"');
    expect(container.textContent).toContain('color: "blue"');
  });

  it('toggling an action-type filter chip off removes only that action\'s rows', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);

    const denyChip = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Request denied');
    expect(denyChip).toBeTruthy();
    await act(async () => { denyChip.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(container.textContent).not.toContain('blackout period');
    expect(container.textContent).toContain('submitted a Vacation request'); // other rows stay
  });

  it('the person search filters to rows about the matching actor or subject', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);

    const searchBox = [...container.querySelectorAll('input[type="text"]')].find(i => i.placeholder === 'Search by name…');
    expect(searchBox).toBeTruthy();
    await act(async () => { setNativeValue(searchBox, 'Bob'); });

    expect(container.textContent).toContain('Granted Bob Time Off Admin access');
    expect(container.textContent).not.toContain('submitted a Vacation request');
  });

  it('date range filters to created_at within [from, to]', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);

    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs.length).toBe(2);
    const [fromInput, toInput] = dateInputs;
    await act(async () => { setNativeValue(fromInput, '2026-12-05'); });
    await act(async () => { setNativeValue(toInput, '2026-12-06'); });

    // Only a2 (Dec 6, deny) and a1 (Dec 5, submit) fall in [Dec 5, Dec 6]; a3 (Dec 1) and a4 (Dec 2) drop out.
    expect(container.textContent).toContain('blackout period');
    expect(container.textContent).toContain('submitted a Vacation request');
    expect(container.textContent).not.toContain('Granted Bob Time Off Admin access');
    // 'Widget frobnicate' itself stays visible as an action-type FILTER CHIP (chips reflect every
    // action in the loaded batch, not just what the date range currently shows) -- what must be
    // gone is that row's own content, its before/after compact-fallback text.
    expect(container.textContent).not.toContain('color: "red" → color: "blue"');
  });

  it('has no location/scope-tier picker on this section, unlike Utilization/Detail/Snapshot/Eligibility', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    await openAuditLog(container);
    // The shared scope card's own "Viewing: ..." line is the tell -- it must not render here.
    expect(container.textContent).not.toContain('Viewing:');
  });

  it('is only reachable through the admin-gated Reports tab -- no separate gate needed, and the tab label has no count badge', async () => {
    const { AdminReportsTab } = await import('../views/time-off.js');
    const h = React.createElement;
    const { container } = await mount(h(AdminReportsTab, baseProps()));
    const tabBtn = [...container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Audit Log');
    expect(tabBtn).toBeTruthy();
  });
});

// One level deeper than the one-line summary (owner ask, 2026-12-12 follow-up): a field-by-field
// plain-English diff, for the expanded Details block -- ABOVE the raw before/after JSON, which
// stays exactly as it was (owner's own ask: "keep the context verbatim").
describe('timeOffAuditFieldDiff', () => {
  it('reports only the fields that actually changed, with friendly labels -- the policy.edit case from the owner\'s own screenshot', () => {
    const entry = {
      action: 'policy.edit',
      before: { grantDay: 1, grantMonth: 1, carryoverCapDays: null, vacationDaysPerYear: 10, unitsByBucket: { pto: { hoursPerDay: 8 } } },
      after:  { grantDay: 1, grantMonth: 1, carryoverCapDays: 15,   vacationDaysPerYear: 10, unitsByBucket: { pto: { hoursPerDay: 8 } } },
    };
    const diff = timeOffAuditFieldDiff(entry);
    expect(diff).toEqual([{ key: 'carryoverCapDays', label: 'Carryover cap (days)', before: '(none)', after: '15' }]);
  });

  it('flattens one level of nested object (unitsByBucket.pto.displayUnit) into a readable path', () => {
    const entry = {
      action: 'policy.edit',
      before: { unitsByBucket: { pto: { displayUnit: 'days' } } },
      after:  { unitsByBucket: { pto: { displayUnit: 'hours' } } },
    };
    const diff = timeOffAuditFieldDiff(entry);
    expect(diff).toEqual([{ key: 'unitsByBucket.pto.displayUnit', label: 'PTO display unit', before: 'days', after: 'hours' }]);
  });

  it('resolves a known id-shaped field (approver_person_id) to a real name via the injected nameOf', () => {
    const entry = { action: 'routing.edit', before: { approver_person_id: 'p1' }, after: { approver_person_id: 'p2' } };
    const diff = timeOffAuditFieldDiff(entry, { nameOf: id => ({ p1: 'Alex Rivera', p2: 'Jamie Lee' }[id] || id) });
    expect(diff).toEqual([{ key: 'approver_person_id', label: 'Approver', before: 'Alex Rivera', after: 'Jamie Lee' }]);
  });

  it('returns an empty array when nothing differs, and for an entry with no structured payload at all', () => {
    expect(timeOffAuditFieldDiff({ action: 'policy.edit', before: { a: 1 }, after: { a: 1 } })).toEqual([]);
    expect(timeOffAuditFieldDiff({ action: 'admin.force_relogin', before: null, after: null })).toEqual([]);
    expect(timeOffAuditFieldDiff(null)).toEqual([]);
  });

  it('formats booleans as Yes/No and arrays as a joined list, never raw JSON, for a plain field', () => {
    const entry = { action: 'benefit_tier.edit', before: { roles: ['gm'], vacationSelfServiceLocked: false }, after: { roles: ['gm', 'om'], vacationSelfServiceLocked: true } };
    const diff = timeOffAuditFieldDiff(entry);
    const byKey = Object.fromEntries(diff.map(d => [d.key, d]));
    expect(byKey.roles).toEqual({ key: 'roles', label: 'Eligible roles', before: 'gm', after: 'gm, om' });
    expect(byKey.vacationSelfServiceLocked).toEqual({ key: 'vacationSelfServiceLocked', label: 'Vacation self-service locked', before: 'No', after: 'Yes' });
  });
});
