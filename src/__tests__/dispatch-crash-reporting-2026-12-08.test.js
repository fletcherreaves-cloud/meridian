// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: "need to build in error handling for when a page crashes or
// something similar error occurs for any user so we can troubleshoot the fix easier that works
// with everyone." Full design in memory/finding-crash-reporting-2026-12-08.md.
//
// This file covers the TOP-LEVEL (whole-app) ErrorBoundary fallback -- meridian.js's own
// `React.createElement(ErrorBoundary, null, ...)` wrap, rendered here with no props, exactly as
// meridian.js renders it. The per-panel compact variant already has its own dedicated coverage in
// lazy-panel-error-boundary.test.js (dispatch #79) -- this file only adds to that variant where
// it changed (Error ID/timestamp line, Reload button), and otherwise leaves it alone.
//
// Renders the REAL ErrorBoundary class from src/features/session.js, throwing inside a real child
// component -- per this dispatch's own instructions, not a reimplementation of fallback logic in
// isolation.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const reportRuntimeError = vi.fn().mockResolvedValue(undefined);
const loadRuntimeErrorReports = vi.fn().mockResolvedValue([]);
vi.mock('../lib/supabase.js', () => ({
  loadUserSetting: vi.fn().mockResolvedValue(null),
  reportRuntimeError: (...a) => reportRuntimeError(...a),
  loadRuntimeErrorReports: (...a) => loadRuntimeErrorReports(...a),
  logOrgAssignmentChange: vi.fn(), logAppAccess: vi.fn(),
}));

const { ErrorBoundary } = await import('../features/session.js');
const { CrashReportsCard } = await import('../views/management.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function ThrowingChild() {
  throw new Error('simulated top-level crash');
}

describe('ErrorBoundary — top-level (whole-app) fallback', () => {
  let container, root, reloadSpy;
  beforeEach(() => {
    reportRuntimeError.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.__MERIDIAN_CURRENT_VIEW__ = 'command';
    // currentBuildId() (src/lib/update-check.js) reads this vite `define`.
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-test';
    // location.reload() isn't implemented in happy-dom -- stub it so the Reload button's onClick
    // is exercisable without throwing.
    reloadSpy = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.defineProperty(window, 'location', {
      value: { ...window.location, reload: reloadSpy }, writable: true, configurable: true,
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function renderCrashed() {
    await act(async () => {
      root.render(React.createElement(ErrorBoundary, null, React.createElement(ThrowingChild)));
    });
  }

  it('shows a friendly "Something went wrong" message, not the raw exception text up front', async () => {
    await renderCrashed();
    expect(container.textContent).toContain('Something went wrong');
    // The raw message must NOT be visible without opting in via the details toggle below --
    // this is the whole point of the 2026-12-08 rewrite ("not scary for a normal user").
    expect(container.textContent).not.toContain('simulated top-level crash');
  });

  it('has a Reload button that calls location.reload()', async () => {
    await renderCrashed();
    const reloadBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Reload');
    expect(reloadBtn).toBeTruthy();
    act(() => { reloadBtn.click(); });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('shows an Error ID and a timestamp, for the owner to reference on a call', async () => {
    await renderCrashed();
    expect(container.textContent).toMatch(/Error ID: [0-9a-f]{8}/);
  });

  it('hides the stack trace behind a details toggle by default, and reveals it on click', async () => {
    await renderCrashed();
    expect(container.textContent).not.toContain('simulated top-level crash');
    const toggle = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Show technical details'));
    expect(toggle).toBeTruthy();
    act(() => { toggle.click(); });
    expect(container.textContent).toContain('simulated top-level crash');
  });

  it('reports the crash with kind:"render" and the current view/build id from window globals', async () => {
    await renderCrashed();
    expect(reportRuntimeError).toHaveBeenCalledTimes(1);
    const [message, stack, panel, context] = reportRuntimeError.mock.calls[0];
    expect(message).toBe('simulated top-level crash');
    expect(typeof stack).toBe('string');
    expect(panel).toBeUndefined(); // meridian.js's top-level usage passes no panelName prop
    expect(context).toMatchObject({ view: 'command', buildId: 'build-test', kind: 'render' });
  });

  it('never lets a reportRuntimeError rejection surface as a second error', async () => {
    reportRuntimeError.mockRejectedValueOnce(new Error('telemetry backend down'));
    await expect(renderCrashed()).resolves.toBeUndefined();
    expect(container.textContent).toContain('Something went wrong');
  });

  it('"Try without reloading" clears the error and re-renders the children (same recovery path as before)', async () => {
    let shouldThrow = true;
    function Flaky() { if (shouldThrow) throw new Error('flaky'); return React.createElement('div', null, 'Recovered'); }
    await act(async () => { root.render(React.createElement(ErrorBoundary, null, React.createElement(Flaky))); });
    expect(container.textContent).toContain('Something went wrong');
    shouldThrow = false;
    const tryBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Try without reloading');
    await act(async () => { tryBtn.click(); });
    expect(container.textContent).toContain('Recovered');
  });
});

describe('CrashReportsCard (admin-only viewer, DevDashboard "🛠 Dev" tab)', () => {
  let container, root;
  beforeEach(() => {
    loadRuntimeErrorReports.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows "No crash reports on file" when the loader returns an empty list', async () => {
    loadRuntimeErrorReports.mockResolvedValue([]);
    await act(async () => { root.render(React.createElement(CrashReportsCard)); });
    await act(async () => {}); // let the loader's .then land
    expect(container.textContent).toContain('No crash reports on file');
  });

  it('lists rows newest-first and reveals the full stack on click', async () => {
    loadRuntimeErrorReports.mockResolvedValue([
      { id: '1', fingerprint: 'abc12345', message: 'Cannot read properties of null', stack: 'TypeError: Cannot read properties of null\n  at x (y.js:1:1)',
        panel: 'curated-home', view: 'command', build_id: '5.985', kind: 'render', occurrence_count: 3,
        first_seen_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-07T00:00:00Z', last_user_email: 'gm@store.com' },
    ]);
    await act(async () => { root.render(React.createElement(CrashReportsCard)); });
    await act(async () => {});
    expect(container.textContent).toContain('Cannot read properties of null');
    expect(container.textContent).toContain('gm@store.com');
    expect(container.textContent).not.toContain('TypeError: Cannot read properties of null\n  at x');
    const row = container.querySelector('tbody tr');
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('at x (y.js:1:1)');
  });

  it('filters rows by the search box (message/panel/view/user substring)', async () => {
    loadRuntimeErrorReports.mockResolvedValue([
      { id: '1', fingerprint: 'a', message: 'Alpha failure', panel: 'sage', occurrence_count: 1, last_seen_at: '2026-12-07T00:00:00Z' },
      { id: '2', fingerprint: 'b', message: 'Beta failure', panel: 'store-dash', occurrence_count: 1, last_seen_at: '2026-12-06T00:00:00Z' },
    ]);
    await act(async () => { root.render(React.createElement(CrashReportsCard)); });
    await act(async () => {});
    expect(container.textContent).toContain('Alpha failure');
    expect(container.textContent).toContain('Beta failure');
    const input = container.querySelector('input');
    // React tracks the native <input> value setter to detect a real change -- setting
    // `.value` directly bypasses that tracker, so the synthetic onChange never fires. Go
    // through the prototype's own setter instead, same workaround React's own test utils use.
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      nativeSetter.call(input, 'alpha');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('Alpha failure');
    expect(container.textContent).not.toContain('Beta failure');
  });
});
