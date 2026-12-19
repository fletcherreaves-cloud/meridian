// @ts-nocheck
// @vitest-environment happy-dom
// Owner ask 2026-12-19: "clear them from the recently actioned ... to get us in a clean stage".
// Clear list hides dismissals from "Recently actioned" without undoing them; Show cleared brings
// them back so any one can still be undone. Dismissals also show the person's name now.
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../lib/invite-send.js', async () => await import('./helpers/invite-send-passthrough.js'));
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const setHidden = vi.fn().mockResolvedValue({ error: null, count: 2 });
const undo = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  supabase: { auth: {}, from: () => ({}) },
  setTimeOffDismissalsHiddenFromRecent: (...a) => setHidden(...a),
  undoTimeOffExceptionDismissal: (...a) => undo(...a),
  dismissTimeOffException: vi.fn().mockResolvedValue({ error: null }),
}));

const { AdminSyncTab } = await import('../views/time-off.js');

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}
const text = c => c.textContent;
const btnByText = (c, t) => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === t);

beforeEach(() => { vi.clearAllMocks(); });

const roster = [
  { key: 'a', name: 'Pat Sample', loc: '3708', personKey: '1001', provenance: 'lifelenz', lifelenzStatus: 'Active' },
  { key: 'b', name: 'Lee Example', loc: '6972', personKey: '1002', provenance: 'lifelenz', lifelenzStatus: 'Active' },
  { key: 'c', name: 'Old Hidden', loc: '5985', personKey: '1003', provenance: 'lifelenz', lifelenzStatus: 'Active' },
];
const dismissals = [
  { id: 'd1', loc: '3708', candidateKey: '1001', reason: 'Already staged in Users', undoneAt: null, hiddenFromRecentAt: null },
  { id: 'd2', loc: '6972', candidateKey: '1002', reason: 'Florida, not in Time Off yet', undoneAt: null, hiddenFromRecentAt: null },
  { id: 'd3', loc: '5985', candidateKey: '1003', reason: 'Already staged in Users', undoneAt: null, hiddenFromRecentAt: '2026-12-19T10:00:00Z' },
  { id: 'd4', loc: '24471', candidateKey: '9999', reason: 'Undone one', undoneAt: '2026-12-18T10:00:00Z', hiddenFromRecentAt: null },
];
const props = extra => ({ roster, accountStatus: [], dismissals, identityLinks: [], statusChanges: [], onChanged: vi.fn(), ...extra });

describe('Sync Exceptions: Recently actioned can be cleared without undoing', () => {
  it('cleared dismissals stay out of the list, and dismissals show the person by name', async () => {
    const { container } = await mount(React.createElement(AdminSyncTab, props()));
    expect(text(container)).toContain('Pat Sample · Already staged in Users');
    expect(text(container)).toContain('Lee Example · Florida, not in Time Off yet');
    expect(text(container)).not.toContain('Old Hidden');
    expect(text(container)).not.toContain('Undone one');
    expect(btnByText(container, 'Show cleared (1)')).toBeTruthy();
  });

  it('Clear list hides only what is showing, and never undoes anything', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminSyncTab, props({ onChanged })));
    await act(async () => { container.querySelector('[data-clear-recent]').click(); });
    expect(setHidden).toHaveBeenCalledTimes(1);
    expect(setHidden.mock.calls[0][0].sort()).toEqual(['d1', 'd2']);
    expect(setHidden.mock.calls[0][1]).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('Show cleared brings hidden ones back with their Undo button', async () => {
    const { container } = await mount(React.createElement(AdminSyncTab, props()));
    await act(async () => { container.querySelector('[data-show-cleared]').click(); });
    expect(text(container)).toContain('Old Hidden · Already staged in Users');
    expect(btnByText(container, 'Hide cleared')).toBeTruthy();
  });

  it('nothing showing means no Clear list button', async () => {
    const all = dismissals.map(d => ({ ...d, hiddenFromRecentAt: d.hiddenFromRecentAt || '2026-12-19T10:00:00Z' }));
    const { container } = await mount(React.createElement(AdminSyncTab, props({ dismissals: all })));
    expect(container.querySelector('[data-clear-recent]')).toBeNull();
    expect(text(container)).toContain('Nothing actioned yet.');
  });

  it('a refused clear says so on screen instead of failing silently', async () => {
    setHidden.mockResolvedValueOnce({ error: 'time off audit: the actor must be the signed-in user', count: 0 });
    const onChanged = vi.fn();
    const { container } = await mount(React.createElement(AdminSyncTab, props({ onChanged })));
    await act(async () => { container.querySelector('[data-clear-recent]').click(); });
    expect(container.querySelector('[data-clear-error]').textContent).toContain('Could not clear the list');
    expect(onChanged).not.toHaveBeenCalled();
  });
});
