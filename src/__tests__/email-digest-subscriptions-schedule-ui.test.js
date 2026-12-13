// @vitest-environment happy-dom
// @ts-nocheck
// Rowan pitch tier-A ("finish the timing-config rollout that already exists twice + surface all
// 3 hours in the Email Digests panel itself") — EmailDigestSubscriptionsPanel's own schedule row,
// per CLAUDE.md's "would this verification still pass if reverted?" standing rule: this renders
// the REAL panel, not an isolated helper, so deleting the ScheduleRow wiring would break these.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadMyEmailDigestSubscriptions = vi.fn(async () => new Set());
const setEmailDigestSubscription = vi.fn(async () => ({ saved: true }));
const loadEomDigestConfig = vi.fn(async () => ({ levels: ['district', 'patch'], sendHourUtc: 23 }));
const saveEomDigestConfig = vi.fn(async () => ({ saved: true }));
const loadWeeklyDigestConfig = vi.fn(async () => ({ sendHourUtc: 23 }));
const saveWeeklyDigestConfig = vi.fn(async () => ({ saved: true }));

vi.mock('../lib/supabase.js', () => ({
  loadMyEmailDigestSubscriptions, setEmailDigestSubscription,
  loadEomDigestConfig, saveEomDigestConfig,
  loadWeeklyDigestConfig, saveWeeklyDigestConfig,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { EmailDigestSubscriptionsPanel } = await import('../views/email-digest-subscriptions-panel.js');

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

async function renderPanel(root) {
  await act(async () => {
    root.render(React.createElement(EmailDigestSubscriptionsPanel, { onClose: () => {} }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

// Each catalog row is a sibling of its own label text — scope the row by finding the label's
// nearest ancestor that also holds a button/select, mirroring dispatch-217's own
// schedCheckboxes() scoping technique (find the heading, work from its container).
function rowFor(container, labelText) {
  const label = [...container.querySelectorAll('div')].find(d => d.textContent.trim().startsWith(labelText) && d.children.length === 0);
  expect(label, `${labelText} row label not found`).toBeTruthy();
  // walk up to the row (the flex container with the Subscribe button as a sibling)
  let el = label.parentElement;
  while (el && !el.querySelector('button')) el = el.parentElement;
  return el;
}

describe('Rowan tier-A — Email Digests panel surfaces all 3 digests\' timing', () => {
  let container, root;
  beforeEach(() => {
    loadMyEmailDigestSubscriptions.mockClear(); setEmailDigestSubscription.mockClear();
    loadEomDigestConfig.mockClear(); saveEomDigestConfig.mockClear();
    loadWeeklyDigestConfig.mockClear(); saveWeeklyDigestConfig.mockClear();
    ({ container, root } = mountRoot());
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  it('renders an hour picker for EOM Digest, reusing loadEomDigestConfig (the SAME stored row EOM Dashboard\'s own "⚙️ Scheduled send" row reads)', async () => {
    await renderPanel(root);
    expect(loadEomDigestConfig).toHaveBeenCalledTimes(1);
    const row = rowFor(container, '📬 EOM Digest');
    const select = row.querySelector('select');
    expect(select, 'hour <select> not found in EOM Digest row').toBeTruthy();
    expect(select.options.length).toBe(24);
    expect(Number(select.value)).toBe(23);
  });

  it('renders an hour picker for Weekly Cycle Digest, reading the real stored weekly_digest_config row (previously had no browser-side UI at all)', async () => {
    loadWeeklyDigestConfig.mockResolvedValueOnce({ sendHourUtc: 14 });
    await renderPanel(root);
    expect(loadWeeklyDigestConfig).toHaveBeenCalledTimes(1);
    const row = rowFor(container, '📆 Weekly Cycle Digest');
    const select = row.querySelector('select');
    expect(select, 'hour <select> not found in Weekly Cycle Digest row').toBeTruthy();
    expect(select.options.length).toBe(24);
    expect(Number(select.value)).toBe(14);
  });

  it('Weekly Platform Digest shows its fixed schedule as plain text, not an editable picker', async () => {
    await renderPanel(root);
    const row = rowFor(container, '🩺 Weekly Platform Digest');
    expect(row.querySelector('select')).toBeFalsy();
    expect(row.textContent).toMatch(/fixed schedule/i);
  });

  it('changing the EOM Digest hour calls saveEomDigestConfig with the new hour and the loaded levels unchanged', async () => {
    loadEomDigestConfig.mockResolvedValueOnce({ levels: ['district', 'org'], sendHourUtc: 23 });
    await renderPanel(root);
    const row = rowFor(container, '📬 EOM Digest');
    const select = row.querySelector('select');
    await act(async () => {
      select.value = '9';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(saveEomDigestConfig).toHaveBeenCalledTimes(1);
    expect(saveEomDigestConfig.mock.calls[0][0]).toEqual({ levels: ['district', 'org'], sendHourUtc: 9 });
  });

  it('changing the Weekly Cycle Digest hour calls saveWeeklyDigestConfig with just the new hour', async () => {
    await renderPanel(root);
    const row = rowFor(container, '📆 Weekly Cycle Digest');
    const select = row.querySelector('select');
    await act(async () => {
      select.value = '3';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(saveWeeklyDigestConfig).toHaveBeenCalledTimes(1);
    expect(saveWeeklyDigestConfig.mock.calls[0][0]).toEqual({ sendHourUtc: 3 });
  });

  it('the two schedule pickers are independent — changing one never calls the other digest\'s save', async () => {
    await renderPanel(root);
    const eomRow = rowFor(container, '📬 EOM Digest');
    await act(async () => {
      const select = eomRow.querySelector('select');
      select.value = '5';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(saveEomDigestConfig).toHaveBeenCalledTimes(1);
    expect(saveWeeklyDigestConfig).not.toHaveBeenCalled();
  });
});
