// @vitest-environment happy-dom
// @ts-nocheck
// Duet third check card 9, review B1 — ds.squadleChecklistRows is the LIGHT startup load (no `data`
// body: ~255 MB of JSON a month if it carried them). Only the Food Safety Checklists panel needs the
// bodies, so it fetches them itself, for the window it is showing, only while it is open.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const loadSpy = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  loadSquadleChecklistRecords: (...a) => loadSpy(...a),
}));
const { SquadleChecklistPanel } = await import('../views/squadle-checklist-panel.js');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const full = (loc) => ({ loc, date: new Date(Date.now() - 864e5), shard: 's',
  data: { shifts: { 0: { name: 'Start-Up', tasks: { 0: { kind: 'regular', name: 'T', actions: { 0: { type: 'toggle', label: 'A', using: 'manual', value: 'Yes' } } } } } } } });
const light = (loc) => ({ loc, date: new Date(Date.now() - 864e5), shard: 's', updatedAt: '2026-12-14T00:00:00Z' }); // no `data`

describe('SquadleChecklistPanel fetches row bodies itself when ds only carries the light rows', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); loadSpy.mockReset(); });
  async function render(ds) {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(React.createElement(SquadleChecklistPanel, { ds, onClose: () => {} })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }
  it('asks for { withData:true } over the panel\'s own window (default 7 days → daysBack 8), and renders what comes back', async () => {
    loadSpy.mockResolvedValue([{ ...full('3708'), squadleLocationId: 'x' }]);
    await render({ squadleChecklistRows: [light('3708')] });
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy.mock.calls[0][0]).toEqual({ daysBack: 8, withData: true });
    expect(container.textContent).not.toContain('No Squadle checklist data loaded yet');
  });
  it('a ds that already carries bodies is used as-is — no fetch', async () => {
    await render({ squadleChecklistRows: [full('3708')] });
    expect(loadSpy).not.toHaveBeenCalled();
  });
  it('a failed fetch says so in plain words instead of the misleading "no data loaded" text', async () => {
    loadSpy.mockRejectedValue(new Error('boom'));
    await render({ squadleChecklistRows: [light('3708')] });
    expect(container.textContent).toContain("Some checklist data didn't load");
  });
});
