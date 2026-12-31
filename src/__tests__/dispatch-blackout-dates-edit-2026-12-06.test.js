// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-06: "add edit abilities to blackout dates". Admin > Policies' blackout-dates
// section (AdminBlackoutsTab, src/views/time-off.js) only ever offered Add + Remove -- the data
// layer (saveTimeOffBlackoutDate, src/lib/supabase.js) already upserts by `id` and was always
// edit-capable; this was purely a UI gap, the exact same shape Routing had before an earlier
// dispatch. Fixing a typo or a wrong date before this fix meant delete-and-re-add, which also
// discarded the row's `id` and its audit-log history under a fresh one.
//
// Covers: an Edit button loads a row's real values back into the form (including a store-scoped
// row's loc, unpadded to match the <select>'s own STORE_OPTIONS values); Save Changes calls
// saveTimeOffBlackoutDate with that row's `id` (an upsert, not a second insert); Cancel/Cancel
// edit clears the form back to Add mode without saving; editing one row doesn't affect another.
import { answerConfirm } from './helpers/confirm.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const saveTimeOffBlackoutDate = vi.fn().mockResolvedValue({ error: null });
const deleteTimeOffBlackoutDate = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: { auth: { signInWithOtp: vi.fn() }, from: vi.fn() },
  saveTimeOffBlackoutDate: (...a) => saveTimeOffBlackoutDate(...a),
  deleteTimeOffBlackoutDate: (...a) => deleteTimeOffBlackoutDate(...a),
}));

import { AdminBlackoutsTab } from '../views/time-off.js';

const h = React.createElement;

function setNativeValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

const ORG_ROW = { id: 'bo1', loc: null, startDate: '2026-12-20', endDate: '2026-12-27', reason: 'Christmas blackout', overridePersonIds: [] };
const STORE_ROW = { id: 'bo2', loc: '0003708', startDate: '2026-11-01', endDate: '2026-11-05', reason: 'Remodel', overridePersonIds: [] };

beforeEach(() => { saveTimeOffBlackoutDate.mockClear(); deleteTimeOffBlackoutDate.mockClear(); });

describe('AdminBlackoutsTab -- edit', () => {
  it('clicking Edit on an org-wide row loads its real dates and reason into the form', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [ORG_ROW], onChanged: vi.fn() }));
    const editBtns = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Edit');
    expect(editBtns.length).toBe(1);
    await act(async () => { editBtns[0].click(); });
    expect(container.textContent).toContain('Edit blackout window');
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs[0].value).toBe('2026-12-20');
    expect(dateInputs[1].value).toBe('2026-12-27');
    expect(container.querySelector('input[type="text"]').value).toBe('Christmas blackout');
  });

  it('clicking Edit on a store-scoped row switches scope to "Specific store" and selects that store', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [STORE_ROW], onChanged: vi.fn() }));
    const editBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Edit');
    await act(async () => { editBtn.click(); });
    const storeSelect = [...container.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === '3708'));
    expect(storeSelect).toBeTruthy();
    expect(storeSelect.value).toBe('3708');
  });

  it('Save Changes calls saveTimeOffBlackoutDate with the row\'s real id (an upsert, not a fresh insert)', async () => {
    const onChanged = vi.fn();
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [ORG_ROW], onChanged }));
    const editBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Edit');
    await act(async () => { editBtn.click(); });
    const reasonInput = container.querySelector('input[type="text"]');
    await act(async () => { setNativeValue(reasonInput, 'Christmas blackout (extended)'); });
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save Changes');
    expect(saveBtn).toBeTruthy();
    await act(async () => { saveBtn.click(); });
    expect(saveTimeOffBlackoutDate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'bo1', reason: 'Christmas blackout (extended)', startDate: '2026-12-20', endDate: '2026-12-27',
    }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('adding a NEW row (no prior Edit click) never passes an id', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [], onChanged: vi.fn() }));
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    await act(async () => { setNativeValue(dateInputs[0], '2027-01-01'); setNativeValue(dateInputs[1], '2027-01-02'); });
    const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent === '+ Add Blackout Date');
    await act(async () => { addBtn.click(); });
    expect(saveTimeOffBlackoutDate).toHaveBeenCalledWith(expect.objectContaining({ id: undefined }));
  });

  it('"Cancel edit" / "Cancel" clears the form back to Add mode without saving anything', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [ORG_ROW], onChanged: vi.fn() }));
    const editBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Edit');
    await act(async () => { editBtn.click(); });
    expect(container.textContent).toContain('Edit blackout window');
    const cancelBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Cancel edit');
    await act(async () => { cancelBtn.click(); });
    expect(container.textContent).toContain('Add a blackout window');
    expect(container.querySelector('input[type="date"]').value).toBe('');
    expect(saveTimeOffBlackoutDate).not.toHaveBeenCalled();
  });

  it('editing one row does not pre-fill or affect a different row', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [ORG_ROW, STORE_ROW], onChanged: vi.fn() }));
    const editBtns = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Edit');
    expect(editBtns.length).toBe(2);
    await act(async () => { editBtns[1].click(); }); // STORE_ROW
    const dateInputs = [...container.querySelectorAll('input[type="date"]')];
    expect(dateInputs[0].value).toBe('2026-11-01');
    expect(dateInputs[1].value).toBe('2026-11-05');
  });

  it('Remove on the row currently being edited also resets the form back to Add mode', async () => {
    const { container } = await mount(h(AdminBlackoutsTab, { blackouts: [ORG_ROW], onChanged: vi.fn() }));
    const editBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Edit');
    await act(async () => { editBtn.click(); });
    expect(container.textContent).toContain('Edit blackout window');
    const removeBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Remove');
    await act(async () => { removeBtn.click(); });
    expect(deleteTimeOffBlackoutDate).not.toHaveBeenCalled(); // the first tap only asks
    await answerConfirm(true);
    expect(deleteTimeOffBlackoutDate).toHaveBeenCalledWith('bo1');
    expect(container.textContent).toContain('Add a blackout window');
  });
});
