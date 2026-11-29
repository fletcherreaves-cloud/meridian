// @vitest-environment happy-dom
// @ts-nocheck
// Owner req (2026-11-02): a "🔄 Refresh EOM Data" button that re-pulled FOB (Product Net Sales)
// and Operations Report (Cash +/-) on demand via triggerSync('fob'/'ops', {}).
//
// DISABLED 2026-11-29 (found during an unrelated EOM-routines pass): triggerSync('fob'/'ops', {})
// dispatches qsrsoft-pull.yml / qsrsoft-ops-pull.yml, both QSRSoft credential-login scrapers,
// schedule-paused since 2026-11-16 for compliance (CLAUDE.md's QSRSoft Operator Security Notice)
// but still live-dispatchable via workflow_dispatch — this button, unchanged, would have run the
// real prohibited scrape on a click. Rewritten to assert the NEW disabled behavior: this test
// would fail if the button were reverted back to calling triggerSync, which is the whole point
// (per "would this verification still pass if reverted").
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const triggerSync = vi.fn();
vi.mock('../lib/supabase.js', () => ({ triggerSync }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EOMDataRefreshButton } = await import('../components/EOMDataRefreshButton.js');

function mount(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(EOMDataRefreshButton, props)); });
  return { container, root };
}

describe('EOMDataRefreshButton — disabled, never dispatches the paused fob/ops pulls', () => {
  let container, root;
  afterEach(() => { act(() => { root?.unmount(); }); container?.remove(); triggerSync.mockClear(); });

  it('clicking it never calls triggerSync (not for fob, not for ops, not for anything)', async () => {
    ({ container, root } = mount({}));
    const btn = container.querySelector('button');
    await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(triggerSync).not.toHaveBeenCalled();
  });

  it('shows a clear compliance-paused message pointing to the manual-upload fallback', async () => {
    ({ container, root } = mount({}));
    const btn = container.querySelector('button');
    await act(async () => { btn.click(); });
    expect(container.textContent).toContain('Paused for QSRSoft compliance');
    expect(container.textContent).toContain('Data Manager');
  });

  it('the button is never disabled/busy — there is no real async dispatch happening', async () => {
    ({ container, root } = mount({}));
    const btn = container.querySelector('button');
    expect(btn.disabled).toBeFalsy();
    await act(async () => { btn.click(); });
    expect(container.querySelector('button').disabled).toBeFalsy();
  });
});
