// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-09, same RBAC dispatch as the Owner/Operator relabel + is_developer gate:
// "Somewhere in app we need to be able to generate a report that shows by user what their
// profile is... personal info on hand as well as app permissions granted." This mounts the REAL
// exported UserProfileReportModal (src/views/admin.js) directly -- same pattern
// dispatch-admin-locations-picker-2026-11-09.test.js already uses for LocationsEditorModal,
// since UsersTab itself short-circuits to "Connect Supabase" when the module-level `supabase`
// client is null in this test environment.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DEFAULT_ROLES } from '../engine/permissions.js';
import { STORE_NAMES } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const overridesRows = [
  { id: 'o1', scope_type: 'user', scope_id: 'u1', panel_id: 'pricing-engine', mode: 'deny' },
  { id: 'o2', scope_type: 'role', scope_id: 'gm', panel_id: 'signals', mode: 'allow' },
];

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    supabase: {}, // truthy stub -- only ever branched on for truthiness in this modal
    loadPanelAccessOverrides: vi.fn(() => Promise.resolve(overridesRows)),
    loadProfileRosterDates: vi.fn(() => Promise.resolve([
      { personId: 'u1', hireDate: '2024-03-01', jobTitleCode: '641', jobTitleStartedAt: '2024-03-01' },
    ])),
    loadLifelenzEmployeeContact: vi.fn(() => Promise.resolve([
      { loc: '0003708', personKey: 'p-1', email: 'lifelenz@example.com', cellPhone: '555-1234' },
    ])),
  };
});

const { UserProfileReportModal } = await import('../views/admin.js');

const h = React.createElement;

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(h(UserProfileReportModal, props)); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  return { container, root };
}

describe('UserProfileReportModal — personal info + resolved permissions report', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); });

  it('shows personal info: name, work (sign-in) email, LifeLenz email+phone (matched by person), hire date', async () => {
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: 'p-1', accessible_locs: ['3708'], position_tag: 'General Manager' };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).toContain('Jamie GM');
    expect(container.textContent).toContain('jamie@meridian.test');
    expect(container.textContent).toContain('lifelenz@example.com');
    expect(container.textContent).toContain('555-1234');
    expect(container.textContent).toContain('Mar 1, 2024');
    expect(container.textContent).toContain('General Manager'); // position tag
  });

  it('never renders ssn/dob/address/wage-field labels anywhere (PII standing rule)', async () => {
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: 'p-1', accessible_locs: ['3708'] };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    for (const forbidden of ['ssn', 'SSN', 'date of birth', 'Date of Birth', 'street address', 'hourly_pay_rate', 'Hourly Pay', 'emergency contact']) {
      expect(container.textContent).not.toContain(forbidden);
    }
  });

  it('resolves the real role label via DEFAULT_ROLES (post-rename "Owner / Operator"), not a raw id', async () => {
    const user = { id: 'u2', name: 'Fletcher', email: 'owner@meridian.test', role: 'owner', person: null, accessible_locs: null };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).toContain('Owner / Operator');
    expect(container.textContent).not.toContain('Owner / Developer');
  });

  it('resolves a user-scope DENY override into a readable row, never raw JSON', async () => {
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: 'p-1', accessible_locs: ['3708'] };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).toContain('Pricing Engine');
    expect(container.textContent).toContain('DENY');
    expect(container.textContent).not.toContain('scope_type');
    expect(container.textContent).not.toContain('"mode"');
  });

  it('resolves a role-scope ALLOW override (this user\'s own role, "gm") into a readable row tagged by role, not user', async () => {
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: 'p-1', accessible_locs: ['3708'] };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).toContain('Signals');
    expect(container.textContent).toContain('ALLOW');
    expect(container.textContent).toContain('role: GM (General Manager)');
  });

  it('a LifeLenz contact whose email is the @noop.lifelenz.net placeholder is NOT shown as a real email (isSyntheticLifelenzEmail)', async () => {
    const { loadLifelenzEmployeeContact } = await import('../lib/supabase.js');
    loadLifelenzEmployeeContact.mockResolvedValueOnce([
      { loc: '0003708', personKey: 'p-1', email: 'placeholder@noop.lifelenz.net', cellPhone: '555-9999' },
    ]);
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: 'p-1', accessible_locs: ['3708'] };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).not.toContain('noop.lifelenz.net');
    expect(container.textContent).toContain('No real LifeLenz email on file');
    // Phone is unaffected by the email-placeholder check -- still shown.
    expect(container.textContent).toContain('555-9999');
  });

  it('a profile with no person-key link shows "not linked", not a crash or a false match', async () => {
    const user = { id: 'u3', name: 'No Link', email: 'nolink@meridian.test', role: 'manager', person: null, accessible_locs: null };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).toContain('No LifeLenz identity link set');
  });

  it('store scope resolves accessible_locs to real store names, not raw loc codes', async () => {
    const user = { id: 'u1', name: 'Jamie GM', email: 'jamie@meridian.test', role: 'gm', person: null, accessible_locs: ['3708'] };
    ({ container, root } = await mount({ user, orgRoles: DEFAULT_ROLES, userRole: 'admin', onClose: () => {} }));
    expect(container.textContent).not.toContain('3708,');
    expect(container.textContent).toContain(STORE_NAMES['3708']);
  });
});
