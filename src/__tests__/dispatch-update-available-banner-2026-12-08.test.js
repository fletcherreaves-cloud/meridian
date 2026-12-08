// @vitest-environment happy-dom
// @ts-nocheck
// Update-available notification (owner ask, 2026-12-08: "not force updates constantly, but
// somehow users have to update from time to time"). Covers src/lib/update-check.js's polling
// logic: never auto-reloads, compares a baked-in build id against a fetched /version.json, and
// re-arms after a dismissed build if an even-newer one is later seen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { currentBuildId, useUpdateAvailable } from '../lib/update-check.js';

function TestHarness() {
  const { available, latestBuildId, refresh } = useUpdateAvailable();
  const [dismissedBuildId, setDismissedBuildId] = React.useState(null);
  const showing = available && latestBuildId !== dismissedBuildId;
  return React.createElement('div', null,
    React.createElement('span', { 'data-testid': 'showing' }, showing ? 'yes' : 'no'),
    showing && React.createElement('button', { 'data-testid': 'refresh', onClick: refresh }, 'Refresh'),
    showing && React.createElement('button', { 'data-testid': 'dismiss', onClick: () => setDismissedBuildId(latestBuildId) }, 'Dismiss'),
  );
}

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

function flush() {
  return act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe('currentBuildId', () => {
  const ORIGINAL = globalThis.__MERIDIAN_BUILD_ID__;
  afterEach(() => {
    if (ORIGINAL === undefined) delete globalThis.__MERIDIAN_BUILD_ID__;
    else globalThis.__MERIDIAN_BUILD_ID__ = ORIGINAL;
  });

  it('returns "dev" when the vite `define` is absent (no build id baked in)', () => {
    delete globalThis.__MERIDIAN_BUILD_ID__;
    expect(currentBuildId()).toBe('dev');
  });

  it('returns the baked-in id when present', () => {
    globalThis.__MERIDIAN_BUILD_ID__ = '12345';
    expect(currentBuildId()).toBe('12345');
  });
});

describe('useUpdateAvailable', () => {
  const ORIGINAL = globalThis.__MERIDIAN_BUILD_ID__;
  let reloadSpy;

  beforeEach(() => {
    vi.useFakeTimers();
    global.fetch = vi.fn();
    reloadSpy = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload: reloadSpy });
  });
  afterEach(() => {
    if (ORIGINAL === undefined) delete globalThis.__MERIDIAN_BUILD_ID__;
    else globalThis.__MERIDIAN_BUILD_ID__ = ORIGINAL;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('never polls or shows anything for a "dev" build -- there is no meaningful "stale build" concept in local dev', async () => {
    delete globalThis.__MERIDIAN_BUILD_ID__;
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('no');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('shows "available" once a poll sees a buildId different from this tab\'s own', async () => {
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-A';
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ buildId: 'build-B' }) });
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('yes');
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/version.json'), { cache: 'no-store' });
  });

  it('stays hidden when the fetched buildId matches this tab\'s own', async () => {
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-A';
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ buildId: 'build-A' }) });
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('no');
  });

  it('never reloads on its own -- refresh() is purely the user-invoked action', async () => {
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-A';
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ buildId: 'build-B' }) });
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(reloadSpy).not.toHaveBeenCalled();
    await act(async () => { container.querySelector('[data-testid="refresh"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('dismissing hides the banner for that build, but a later poll finding an even-newer build re-shows it', async () => {
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-A';
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ buildId: 'build-B' }) });
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('yes');

    await act(async () => { container.querySelector('[data-testid="dismiss"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('no');

    // A later poll (tab regains focus) finds build-C -- a genuinely newer build than the one
    // that was dismissed -- and the banner must come back, not stay silenced forever.
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ buildId: 'build-C' }) });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('yes');
  });

  it('treats a failed fetch as "no update" rather than surfacing an error state', async () => {
    globalThis.__MERIDIAN_BUILD_ID__ = 'build-A';
    global.fetch.mockRejectedValue(new Error('network down'));
    const { container } = await mount(React.createElement(TestHarness));
    await flush();
    expect(container.querySelector('[data-testid="showing"]').textContent).toBe('no');
  });
});
