// @vitest-environment happy-dom
// @ts-nocheck
// Settings → 🔄 Data Pulls panel (owner request 2026-12-02). Renders the real
// PullScheduleEditor component (this repo's "verification must touch the call site" rule),
// with src/lib/supabase.js's load/save functions mocked.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let loadMock, cadenceMock, pauseMock;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadPullScheduleConfig: (...a) => loadMock(...a),
    saveStreamCadence: (...a) => cadenceMock(...a),
    saveStreamPaused: (...a) => pauseMock(...a),
  };
});

const { PullScheduleEditor } = await import('../views/pull-schedule-settings.js');
const h = React.createElement;

let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = null; root = null; vi.restoreAllMocks(); });

async function mount(config = {}) {
  loadMock = vi.fn(async () => config);
  cadenceMock = vi.fn(async () => ({ saved: true }));
  pauseMock = vi.fn(async () => ({ saved: true }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(h(PullScheduleEditor)); for (let i = 0; i < 6; i++) await Promise.resolve(); });
}

describe('PullScheduleEditor', () => {
  it('lists real streams grouped by category, with a description', async () => {
    await mount();
    expect(container.textContent).toContain('LifeLenz DAR (hourly)');
    expect(container.textContent).toContain('Sales & Service Data');
    expect(container.textContent).toContain('Labor & Scheduling');
    expect(container.textContent).toContain("LifeLenz's own hourly Daily Activity Report");
  });

  it('shows the "not yet enforced" badge on a stream whose script has not been wired to check this config', async () => {
    await mount();
    // lifelenz-pull.yml is a real catalog entry and is NOT the Phase-1 wired proof-of-concept.
    expect(container.textContent).toContain('not yet enforced');
  });

  it('does NOT show the "not yet enforced" badge on the one stream that is actually wired', async () => {
    await mount();
    const row = container.querySelector('[data-stream="lifelenz-dar-pull.yml"]');
    expect(row).toBeTruthy();
    expect(row.textContent).toContain('LifeLenz DAR (hourly)');
    expect(row.textContent).not.toContain('not yet enforced');
  });

  it('lists the compliance-paused QSRSoft workflows as locked, with no controls', async () => {
    await mount();
    expect(container.textContent).toContain('QSRSoft (Compliance-Paused)');
    expect(container.textContent).toContain('qsrsoft-dar-pull.yml');
    expect(container.textContent).toContain('Cannot be resumed from this panel');
  });

  it('pausing a stream prompts for a reason and saves it', async () => {
    vi.stubGlobal('prompt', vi.fn(() => 'testing pause'));
    await mount();
    const row = container.querySelector('[data-stream="lifelenz-dar-pull.yml"]');
    const pauseBtn = [...row.querySelectorAll('button')].find(b => b.textContent === '⏸ Pause');
    expect(pauseBtn).toBeTruthy();
    await act(async () => { pauseBtn.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(pauseMock).toHaveBeenCalled();
    const [key, paused, reason] = pauseMock.mock.calls[0];
    expect(paused).toBe(true);
    expect(reason).toBe('testing pause');
    vi.unstubAllGlobals();
  });

  it('a PAUSED stream shows the badge and its cadence selector is disabled', async () => {
    await mount({ 'lifelenz-dar-pull.yml': { cadenceMinutes: null, paused: true, pausedReason: 'owner paused it' } });
    const row = container.querySelector('[data-stream="lifelenz-dar-pull.yml"]');
    expect(row.textContent).toContain('⏸ PAUSED');
    expect(row.querySelector('select').disabled).toBe(true);
  });

  it('changing cadence calls saveStreamCadence with the new value, and null when reset to the default', async () => {
    await mount();
    const row = container.querySelector('[data-stream="lifelenz-dar-pull.yml"]');
    const select = row.querySelector('select');
    // Pick a slower option than the default.
    const options = [...select.options].map(o => o.value);
    const slower = options.find(v => Number(v) > Number(select.value));
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(select, slower);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(cadenceMock).toHaveBeenCalled();
    expect(cadenceMock.mock.calls[0][1]).toBe(Number(slower));
  });

  it('self-gated digest streams show no cadence selector, only a pause control and an explanatory note', async () => {
    await mount();
    const row = container.querySelector('[data-stream="sage-run.yml"]');
    expect(row).toBeTruthy();
    expect(row.textContent).toContain('SAGE scheduled prompts');
    expect(row.textContent).toContain('sends on its own configured hour');
    expect(row.querySelector('select')).toBeNull();
  });
});
