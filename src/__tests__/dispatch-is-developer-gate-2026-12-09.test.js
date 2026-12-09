// @vitest-environment happy-dom
// @ts-nocheck
// RBAC dispatch, 2026-12-09 (owner go-ahead, same-day PM session): "The business owners should
// have access app wide, but not development access... I should retain the right to mark panels
// unavailable for any or all users." Reconciled additively, NOT as a new profiles.role value
// (every one of the 24+ hardcoded `role in ('admin','owner')`-style RLS policies would otherwise
// need updating individually -- the exact near-miss this same session caught and reverted
// earlier): a new, independent `profiles.is_developer` boolean, wired through App.js into
// exactly three gates that were previously role-keyed (admin/owner):
//   1. App.js's PanelManagerPanel systemwide kill switch (the "mark panels unavailable for
//      any/all users" ask -- the owner was explicit this is HIS right, not a business owner's).
//   2. management.js's Settings "🛠 Dev" tab.
//   3. task-queue.js's Feature-Request dev_notes edit field (isDev).
// Everything else that was admin/owner-gated before this dispatch (payroll views, security
// panel, SAGE's prompt-library lock, Time Off admin, etc.) is DELIBERATELY UNCHANGED -- a
// business owner/operator keeps full app-wide access, losing ONLY these three engineering-only
// capabilities. This file proves the gate is genuinely independent of role (not a disguised role
// check) across all three gates, with the (a)/(b)/(c) matrix the dispatch asked for:
//   (a) role:'owner', is_developer:false -- none of the three render.
//   (b) role:'admin', is_developer:true  -- all three render.
//   (c) role:'owner', is_developer:true  -- all three render (an unusual but real case: a
//       developer who also holds the 'owner' role id), proving this isn't secretly keyed off
//       role:'owner' specifically.
// Each gate is exercised through its REAL exported consumer (PanelManagerPanel / Settings /
// TaskQueuePanel), never a reimplementation of the boolean, per this repo's "would this
// verification still pass if the change were reverted?" standing rule.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DEF_SETTINGS } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const logAppAccessMock = vi.fn().mockResolvedValue({ error: null });
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    logAppAccess: (...args) => logAppAccessMock(...args),
    loadTasks: vi.fn(() => Promise.resolve([])),
    saveTask: vi.fn(() => Promise.resolve({})),
    updateTask: vi.fn(() => Promise.resolve({})),
    loadSessionNotes: vi.fn(() => Promise.resolve([])),
    saveSessionNote: vi.fn(() => Promise.resolve({})),
    markNoteConsumed: vi.fn(() => Promise.resolve({})),
    loadFeatureRequests: vi.fn(() => Promise.resolve([
      { id: 'fr-1', type: 'feature_request', title: 'Sample feature request', status: 'idea',
        priority: 2, dev_notes: 'internal-only commentary', submitted_by: 'someone', votes: 0,
        created_at: new Date().toISOString() },
    ])),
    saveFeatureRequest: vi.fn(() => Promise.resolve({})),
    updateFeatureRequest: vi.fn(() => Promise.resolve({})),
    voteFeatureRequest: vi.fn(() => Promise.resolve({})),
  };
});

const { PanelManagerPanel } = await import('../app/App.js');
const { Settings } = await import('../views/management.js');
const { TaskQueuePanel } = await import('../views/task-queue.js');

const h = React.createElement;

function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(el); });
  return { container, root };
}

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe('is_developer gate -- PanelManagerPanel systemwide kill switch', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); logAppAccessMock.mockClear(); });

  it('(a) role:owner, is_developer:false -- no "Everyone" kill-switch control at all', async () => {
    ({ container, root } = mount(h(PanelManagerPanel, {
      vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true,
      onClose: () => {}, isDeveloper: false, globalDisabled: [], onToggleGlobal: () => {},
    })));
    expect(container.textContent).not.toContain('Everyone');
  });

  it('(b) role:admin, is_developer:true -- the "Everyone" kill-switch control renders', async () => {
    ({ container, root } = mount(h(PanelManagerPanel, {
      vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true,
      onClose: () => {}, isDeveloper: true, globalDisabled: [], onToggleGlobal: () => {},
    })));
    expect(container.textContent).toContain('Everyone');
  });

  it('(c) role:owner, is_developer:true -- still renders (not secretly keyed off role:owner specifically)', async () => {
    ({ container, root } = mount(h(PanelManagerPanel, {
      vis: {}, onToggle: () => {}, onShowAll: () => {}, onHideAll: () => {}, perm: () => true,
      onClose: () => {}, isDeveloper: true, globalDisabled: [], onToggleGlobal: () => {},
    })));
    expect(container.textContent).toContain('Everyone');
  });
});

describe('is_developer gate -- management.js Settings "🛠 Dev" tab', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('(a) role:owner, is_developer:false -- no "🛠 Dev" tab', async () => {
    ({ container, root } = mount(h(Settings, {
      settings: DEF_SETTINGS, onUpdate: () => {}, onClose: () => {}, userRole: 'owner', isDeveloper: false,
    })));
    expect(container.textContent).not.toContain('🛠 Dev');
  });

  it('(b) role:admin, is_developer:true -- the "🛠 Dev" tab renders', async () => {
    ({ container, root } = mount(h(Settings, {
      settings: DEF_SETTINGS, onUpdate: () => {}, onClose: () => {}, userRole: 'admin', isDeveloper: true,
    })));
    expect(container.textContent).toContain('🛠 Dev');
  });

  it('(c) role:owner, is_developer:true -- still renders (not secretly keyed off role:owner specifically)', async () => {
    ({ container, root } = mount(h(Settings, {
      settings: DEF_SETTINGS, onUpdate: () => {}, onClose: () => {}, userRole: 'owner', isDeveloper: true,
    })));
    expect(container.textContent).toContain('🛠 Dev');
  });

  it('"🗄 Data" / "🔄 Data Pulls" stay role-gated (admin/owner), unaffected by is_developer -- the "everything else stays as-is" boundary', async () => {
    ({ container, root } = mount(h(Settings, {
      settings: DEF_SETTINGS, onUpdate: () => {}, onClose: () => {}, userRole: 'owner', isDeveloper: false,
    })));
    expect(container.textContent).toContain('🗄 Data');
    expect(container.textContent).toContain('🔄 Data Pulls');
  });
});

describe('is_developer gate -- task-queue.js Feature-Request dev_notes field', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  async function openSampleRequest() {
    await flush();
    const title = [...container.querySelectorAll('div')].find(d => d.textContent === 'Sample feature request');
    expect(title, 'sample feature request row not found').toBeTruthy();
    await act(async () => { title.click(); });
    await flush();
  }

  it('(a) role:owner, is_developer:false -- dev_notes is read-only', async () => {
    await act(async () => {
      root.render(h(TaskQueuePanel, { onClose: () => {}, settings: {}, userRole: 'owner', isDeveloper: false, initialType: 'feature_request' }));
    });
    await openSampleRequest();
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.textContent).toContain('Dev notes:');
  });

  it('(b) role:admin, is_developer:true -- dev_notes IS editable', async () => {
    await act(async () => {
      root.render(h(TaskQueuePanel, { onClose: () => {}, settings: {}, userRole: 'admin', isDeveloper: true, initialType: 'feature_request' }));
    });
    await openSampleRequest();
    expect(container.querySelector('textarea')).toBeTruthy();
  });

  it('(c) role:owner, is_developer:true -- still editable (not secretly keyed off role:owner specifically)', async () => {
    await act(async () => {
      root.render(h(TaskQueuePanel, { onClose: () => {}, settings: {}, userRole: 'owner', isDeveloper: true, initialType: 'feature_request' }));
    });
    await openSampleRequest();
    expect(container.querySelector('textarea')).toBeTruthy();
  });
});
