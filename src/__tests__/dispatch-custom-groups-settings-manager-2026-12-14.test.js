// @vitest-environment happy-dom
// @ts-nocheck
// Task: location-selector rollout (2026-12-14), owner message 1: "the set up for the custom
// [grouping] is in settings in QSR Soft so it doesn't necessarily have to be in the selector
// itself, but ability to set it up would be nice." New Organization Settings section, "🔧 Custom
// Groups" (src/views/management.js's CustomGroupsManager) -- a second, more discoverable entry
// point onto the SAME existing addLocationGroup/updateLocationGroup/removeLocationGroup/
// loadCustomLocationGroups/saveCustomLocationGroups functions and the SAME LocationGroupPicker
// modal Store Dashboard's/Store Analytics' own inline pencil/trash editor already use -- no new
// backend. Renders the REAL Settings component (not CustomGroupsManager in isolation), per this
// repo's "verification must touch the call site" standing rule.
//
// loadCustomLocationGroups/saveCustomLocationGroups are mocked (same precedent as
// dispatch-performance-summary-tile-2026-11-01.test.js) so this never makes a real Supabase round
// trip -- this sandbox has real VITE_SUPABASE_URL/ANON_KEY set, so the unmocked functions would
// try an actual network call that never resolves in here, hanging the "Loading…" state forever
// (confirmed the hard way, not assumed).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DEF_SETTINGS } from '../constants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let _groups = [];
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadCustomLocationGroups: async () => _groups,
    saveCustomLocationGroups: async (groups) => { _groups = groups; return { saved: true }; },
  };
});

const { Settings } = await import('../views/management.js');
const h = React.createElement;

function clickByText(container, tag, text) {
  const el = [...container.querySelectorAll(tag)].find(e => e.textContent.trim() === text.trim());
  expect(el, `${tag} "${text}" not found`).toBeTruthy();
  return el;
}
async function clickText(container, tag, text) {
  const el = clickByText(container, tag, text);
  await act(async () => { el.click(); });
  return el;
}
// Sets a CONTROLLED <input>'s value the way a real keystroke does, via the native setter --
// `el.value = x` alone leaves React's internal "last known value" tracker stale, so its very next
// controlled re-render (name:'' still in state) snaps the DOM value right back to '' and the
// dispatched 'input' event's onChange effectively never "took." LocationGroupPicker's name field
// is a controlled input (`value: name`), unlike dispatch-166's `defaultValue`+onBlur field, so it
// needs this, not a plain `.value =` assignment.
const _nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
function setControlledValue(el, value) {
  _nativeInputValueSetter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
// One real microtask hop for the (now-mocked, same-tick-resolving) loadCustomLocationGroups()
// promise to land back in a re-render.
async function flushLoad() {
  await act(async () => { await Promise.resolve(); });
}

describe('Settings -- "🔧 Custom Groups" manager', () => {
  let container, root;
  beforeEach(() => {
    _groups = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  it('shows the empty state before any group is created, and opens the picker on "+ New Group"', async () => {
    await act(async () => {
      root.render(h(Settings, { settings: { ...DEF_SETTINGS }, onUpdate: () => {}, onClose: () => {}, userRole: 'admin' }));
    });
    await clickText(container, 'div', '🔧 Custom Groups');
    await flushLoad();
    expect(container.textContent).toMatch(/No custom groups saved yet/);

    await clickText(container, 'button', '➕ New Group');
    expect(container.textContent).toMatch(/New Custom Group/); // LocationGroupPicker's own modal title
  });

  it('creating a group through the picker makes it appear in the list with Edit/Delete actions', async () => {
    await act(async () => {
      root.render(h(Settings, { settings: { ...DEF_SETTINGS }, onUpdate: () => {}, onClose: () => {}, userRole: 'admin' }));
    });
    await clickText(container, 'div', '🔧 Custom Groups');
    await flushLoad();
    await clickText(container, 'button', '➕ New Group');

    // Name the group and pick at least one store (LocationGroupPicker's own "Save Group" stays
    // disabled until both are set).
    const nameInput = [...container.querySelectorAll('input')].find(i => i.placeholder?.includes('Group name'));
    expect(nameInput).toBeTruthy();
    await act(async () => { setControlledValue(nameInput, 'My Test Group'); });
    const firstStoreRow = [...container.querySelectorAll('label')].find(l => l.textContent.trim().length > 0);
    const storeCheckbox = firstStoreRow?.querySelector('input[type="checkbox"]');
    expect(storeCheckbox, 'expected at least one selectable store checkbox').toBeTruthy();
    await act(async () => { storeCheckbox.click(); });

    await clickText(container, 'button', '✓ Save Group');
    await flushLoad(); // the optimistic setGroups() + saveCustomLocationGroups() await settle

    expect(container.textContent).toMatch(/My Test Group/);
    expect(container.textContent).not.toMatch(/No custom groups saved yet/);
    expect(clickByText(container, 'button', '✎ Edit')).toBeTruthy();
    expect(clickByText(container, 'button', '🗑 Delete')).toBeTruthy();
  });

  it('deleting a group (confirmed) removes it from the list', async () => {
    const origConfirm = window.confirm;
    window.confirm = vi.fn(() => true);
    try {
      await act(async () => {
        root.render(h(Settings, { settings: { ...DEF_SETTINGS }, onUpdate: () => {}, onClose: () => {}, userRole: 'admin' }));
      });
      await clickText(container, 'div', '🔧 Custom Groups');
      await flushLoad();
      await clickText(container, 'button', '➕ New Group');
      const nameInput = [...container.querySelectorAll('input')].find(i => i.placeholder?.includes('Group name'));
      await act(async () => { setControlledValue(nameInput, 'Doomed Group'); });
      const firstStoreRow = [...container.querySelectorAll('label')].find(l => l.textContent.trim().length > 0);
      await act(async () => { firstStoreRow.querySelector('input[type="checkbox"]').click(); });
      await clickText(container, 'button', '✓ Save Group');
      await flushLoad();
      expect(container.textContent).toMatch(/Doomed Group/);

      await clickText(container, 'button', '🗑 Delete');
      await flushLoad();
      expect(window.confirm).toHaveBeenCalled();
      expect(container.textContent).not.toMatch(/Doomed Group/);
      expect(container.textContent).toMatch(/No custom groups saved yet/);
    } finally {
      window.confirm = origConfirm;
    }
  });
});
