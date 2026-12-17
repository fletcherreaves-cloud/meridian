// @vitest-environment happy-dom
// @ts-nocheck
// Usage logging Phase 0 (2026-12-17): the Access Log excludes developer / test / View-as rows by
// default and shows them when the visible toggle is ticked. Renders the REAL AccessLogPanel.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let _logRows = []; let _profiles = [];
vi.mock('../lib/supabase.js', () => ({
  supabase: { from: () => ({ select: () => Promise.resolve({ data: _profiles, error: null }) }) },
  loadAppAccessLog: vi.fn(async () => _logRows),
  loadAppPanelSessions: vi.fn(async () => []),
}));
import { AccessLogPanel } from '../views/access-log.js';

async function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(AccessLogPanel, { onClose: () => {} })); });
  await act(async () => { await Promise.resolve(); });
  return { container, root };
}

describe('AccessLogPanel default exclusion of developer / test / View-as', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); _logRows = []; _profiles = []; });

  it('hides dev, test and View-as rows by default and shows them when the toggle is ticked', async () => {
    _profiles = [
      { id: 'real', name: 'Real Gm', email: 'r@example.com', role: 'gm' },
      { id: 'dev', name: 'Dev Person', email: 'd@example.com', role: 'admin' },
      { id: 'prev', name: 'Preview Person', email: 'p@example.com', role: 'admin' },
    ];
    _logRows = [
      { id: 'a', actor_id: 'real', event_type: 'login', created_at: '2026-12-17T14:00:00Z', is_dev_or_test: false, view_as_role: null },
      { id: 'b', actor_id: 'dev', event_type: 'login', created_at: '2026-12-17T14:01:00Z', is_dev_or_test: true, view_as_role: null },
      { id: 'c', actor_id: 'prev', event_type: 'login', created_at: '2026-12-17T14:02:00Z', is_dev_or_test: false, view_as_role: 'gm' },
    ];
    ({ container, root } = await mount());
    expect(container.textContent).toContain('Real Gm');
    expect(container.textContent).not.toContain('Dev Person');
    expect(container.textContent).not.toContain('Preview Person');
    const toggle = container.querySelector('[data-testid="include-test-toggle"]');
    expect(toggle).toBeTruthy();
    expect(container.textContent).toContain('2 developer/test/View as rows hidden');
    await act(async () => { toggle.click(); });
    expect(container.textContent).toContain('Dev Person');
    expect(container.textContent).toContain('Preview Person');
  });
});
