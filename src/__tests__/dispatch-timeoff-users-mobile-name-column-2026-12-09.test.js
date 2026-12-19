// @vitest-environment happy-dom
// @ts-nocheck
// Time Off Users & Balances table, mobile layout -- owner-reported 2026-12-09, SECOND phone
// screenshot the SAME day: names still showed as 1 character ("A...") even after the earlier
// mobile fix gave the Name column a 1fr share (meridian.css's .to-users-grid). A `minmax(0, fr)`
// attempt was then built and MEASURED (not just reasoned about) by rendering the real row
// markup+CSS in a headless browser at a 390px viewport and screenshotting it -- that attempt
// still left Name at ~70-85px, nowhere near enough once the StatusPill/"Last login" line's own
// unshrinkable content was accounted for. The actual fix abandons proportional (fr) columns
// entirely in favor of FIXED pixel widths sized to what each column really needs (verified with
// a second screenshot: "Aaron Fields" shows in full). 'to-status-cell' (min-width:0/overflow:
// hidden + letting the StatusPill text wrap) is still part of the fix, so the Status column
// doesn't overflow its own fixed width.
// This test asserts the JS-side half (the class is applied to the right cell, for both the
// "no login yet" and "active" rows) and the CSS-side half (the mobile media rule uses fixed px
// tracks, no fr, and the matching .to-status-cell rule) -- same two-sided assertion style this
// repo already uses for other CSS-driven mobile fixes.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

vi.mock('../lib/supabase.js', () => {
  const ok = () => vi.fn().mockResolvedValue({ error: null });
  return {
    // Task: location-selector rollout (2026-12-14) -- PanelControls.js's shared
    // useCustomLocationGroups() hook now reaches through here from any mounted
    // panel that uses LocationSelector's checklist variant.
    loadCustomLocationGroups: async () => [],
    supabase: { auth: { signInWithOtp: vi.fn().mockResolvedValue({ error: null }) }, from: vi.fn() },
    dismissTimeOffException: ok(), saveTimeOffApprovalRoutingRow: ok(), deleteTimeOffApprovalRoutingRow: ok(),
    saveTimeOffBalance: ok(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
    loadTimeOffPolicies: vi.fn(), saveTimeOffPolicies: ok(), loadTimeOffAdmins: vi.fn(), loadTimeOffBalances: vi.fn(),
    loadTimeOffRequests: vi.fn(), submitTimeOffRequest: ok(), decideTimeOffRequest: ok(), cancelTimeOffRequest: ok(),
    awardTimeOff: ok(), getTimeOffOverlapCount: vi.fn(), loadTimeOffApprovalRouting: vi.fn(), loadTimeOffBlackoutDates: vi.fn(),
    loadTimeOffRequestDraft: vi.fn(), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(), loadTimeOffAccountStatus: vi.fn(),
    setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: vi.fn(), undoTimeOffExceptionDismissal: ok(),
    loadTimeOffEligibleProfiles: vi.fn(), loadLifelenzEmployeeRoster: vi.fn(), loadLifelenzEmployeeContact: vi.fn(),
    loadStaffAssignments: vi.fn(), loadLifelenzRosterStatusChanges: vi.fn(), saveTimeOffApprovalSteps: ok(),
    writeTimeOffAuditLog: ok(), saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(),
    savePanelAccessOverridesBatch: ok(), notifyTimeOffEvent: ok(), loadTimeOffLastLogins: vi.fn().mockResolvedValue({}),
  };
});

import { AdminUsersTab } from '../views/time-off.js';

const h = React.createElement;
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container };
}

const baseProps = { balances: [], admins: [], onChanged: () => {}, onGoToSync: () => {}, statusChanges: null, accountStatus: [], dismissals: [], onOpenPerson: () => {} };
const roster = [
  { key: 'active', personId: 'p-active', personKey: 'geid-b', name: 'Beth Baker', role: 'gm', loc: '3708' },
];

describe('AdminUsersTab -- mobile Status cell shrink fix (2026-12-09)', () => {
  // 2026-12-19: rows without an account are now staged invites ("Staged"), not LifeLenz-only "No login yet" rows.
  it('wraps the "Staged" StatusPill cell in the to-status-cell class', async () => {
    const pendingInvites = [{ email: 'aaron@x.com', role: 'gm', stagedName: 'Aaron Fields', stagedLoc: '3708', consumedAt: null }];
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, lastLogins: {}, pendingInvites }));
    const row = container.querySelector('[data-roster-row="invite:aaron@x.com"]');
    const cell = row.querySelector('.to-status-cell');
    expect(cell).toBeTruthy();
    expect(cell.textContent).toContain('Staged');
  });

  it('wraps the "Active" + last-login StatusPill cell in the to-status-cell class too', async () => {
    const lastLogins = { 'p-active': '2026-12-08T14:00:00.000Z' };
    const { container } = await mount(h(AdminUsersTab, { ...baseProps, roster, lastLogins }));
    const row = container.querySelector('[data-roster-row="active"]');
    const cell = row.querySelector('.to-status-cell');
    expect(cell).toBeTruthy();
    expect(cell.textContent).toContain('Last login:');
  });
});

describe('meridian.css -- .to-users-grid mobile fix (2026-12-09)', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'meridian.css'), 'utf8');
  // Isolate the mobile (max-width: 768px) block so a match can't come from some other rule.
  const mobileBlockMatch = css.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/);
  const mobileBlock = mobileBlockMatch ? mobileBlockMatch[1] : '';

  it('contains the mobile max-width:768px block at all (sanity check on the regex above)', () => {
    expect(mobileBlock.length).toBeGreaterThan(0);
  });

  it('uses FIXED pixel widths for every .to-users-grid column, not fr/minmax (measured, not just reasoned about: a first and second attempt using fr/minmax(0,fr) were both screenshot-verified to still starve Name of real width at 390px)', () => {
    const rule = mobileBlock.match(/\.to-users-grid\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    const decl = rule[1];
    expect(decl).not.toMatch(/fr\b/); // no fr unit anywhere -- deliberately abandoned
    const cols = decl.match(/grid-template-columns:\s*([^;]+);/)[1].trim();
    expect(cols.split(/\s+/).filter(t => t !== '!important')).toEqual(['140px', '90px', '90px', '50px', '50px', '50px']); // + Holiday column (2026-12-19)
  });

  it('defines .to-status-cell with a real min-width:0 + overflow:hidden shrink allowance', () => {
    const rule = mobileBlock.match(/\.to-status-cell\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    expect(rule[1]).toMatch(/min-width:\s*0/);
    expect(rule[1]).toMatch(/overflow:\s*hidden/);
  });

  it('lets the StatusPill span inside .to-status-cell wrap instead of forcing one nowrap line', () => {
    const rule = mobileBlock.match(/\.to-status-cell\s*>\s*span\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    expect(rule[1]).toMatch(/white-space:\s*normal\s*!important/);
  });
});
