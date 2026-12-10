// @vitest-environment happy-dom
// @ts-nocheck
// Mid-dispatch owner scope refinement, 2026-12-10 (relayed after the admin-bypass-precedence
// fix in dispatch-panel-access-overrides-2026-12-05.test.js/dispatch-timeoff-only-hard-lockdown-
// 2026-12-06.test.js had already shipped): "I think long term this is the answer [admin/owner
// unconditionally un-restrictable AS TARGETS]. For now, only me as developer have ability to
// restrict. I want to make sure once invited all they see are vetted and solid panels."
//
// This is a SEPARATE axis from who can be the TARGET of a DENY (unchanged, never admin/owner --
// see the sibling test files above). This file proves the OTHER axis: who can even open the
// write UI at all. Admin > Users' "🧩 Panel Access" button is now gated to the same
// `profiles.is_developer` boolean that already gates the Panel Manager kill switch / Settings
// "🛠 Dev" tab / Feature-Request dev_notes field (dispatch-is-developer-gate-2026-12-09.test.js),
// NOT to fullAccess/role generally -- exercised through the REAL exported `AdminPanel`, not a
// reimplementation of the gate, per this repo's "would this verification still pass if the
// change were reverted?" standing rule. The read-only "📋 Report" button is a deliberate
// contrast case -- it stays open to any fullAccess admin, since the owner's note was about
// WRITING overrides, not reading a resolved report.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AdminPanel } from '../views/admin.js';
import { DEFAULT_ROLES } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const logAppAccessMock = vi.fn().mockResolvedValue({ error: null });
const oneUser = {
  id: 'u1', email: 'someone@example.com', name: 'Some One', role: 'manager',
  created_at: new Date().toISOString(), accessible_locs: null, person: null,
};

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    logAppAccess: (...args) => logAppAccessMock(...args),
    supabase: {
      from: (table) => {
        if (table === 'profiles') {
          return { select: () => ({ order: () => Promise.resolve({ data: [oneUser], error: null }) }) };
        }
        return { select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) };
      },
    },
  };
});

async function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AdminPanel, {
      onClose: () => {}, orgRoles: DEFAULT_ROLES, setOrgRoles: () => {}, userRole: 'admin',
      ...props,
    }));
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}

describe('Admin > Users > "🧩 Panel Access" (write) — gated to isDeveloper, not fullAccess/role', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); logAppAccessMock.mockClear(); });

  it('an admin-role fullAccess viewer WITHOUT is_developer never sees the write button', async () => {
    ({ container, root } = await mount({ isDeveloper: false }));
    expect(container.textContent).not.toContain('🧩 Panel Access');
  });

  it('with no isDeveloper prop at all (the pre-dispatch call shape), the write button is also absent — fails closed, not open', async () => {
    ({ container, root } = await mount({}));
    expect(container.textContent).not.toContain('🧩 Panel Access');
  });

  it('an admin-role fullAccess viewer WITH is_developer sees the write button', async () => {
    ({ container, root } = await mount({ isDeveloper: true }));
    expect(container.textContent).toContain('🧩 Panel Access');
  });

  it('the read-only "📋 Report" button is a deliberate contrast — open regardless of isDeveloper', async () => {
    ({ container, root } = await mount({ isDeveloper: false }));
    expect(container.textContent).toContain('📋 Report');
    ({ container, root } = await mount({ isDeveloper: true }));
    expect(container.textContent).toContain('📋 Report');
  });
});
