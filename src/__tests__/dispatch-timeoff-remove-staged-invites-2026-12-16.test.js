// @vitest-environment happy-dom
// @ts-nocheck
// Owner 2026-12-16: "In Time Off, add a way for me to remove staged invites individually and all at once."
// Rendered through AdminReportsTab > Invite Status (the real call site), with deletePendingInvites mocked at the lib boundary,
// plus a direct test of deletePendingInvites's own query shape (only un-consumed rows, never a consumed one).
import { answerConfirm } from './helpers/confirm.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const deletePendingInvites = vi.fn();
vi.mock('../lib/supabase.js', async (orig) => ({ ...(await orig()), deletePendingInvites: (...a) => deletePendingInvites(...a) }));

const h = React.createElement;
const pendingInvites = [
  { email: 'a@example.com', role: 'gm', invitedAt: null, consumedAt: null },                       // staged, not sent
  { email: 'b@example.com', role: 'gm', invitedAt: null, consumedAt: null },                       // staged, not sent
  { email: 'c@example.com', role: 'gm', invitedAt: '2026-12-15T00:00:00Z', consumedAt: null },     // emailed, not accepted
  { email: 'd@example.com', role: 'gm', invitedAt: '2026-12-01T00:00:00Z', consumedAt: '2026-12-02T00:00:00Z' }, // accepted: nothing staged
];

async function mount(me, onChanged = vi.fn().mockResolvedValue(undefined)) {
  const { AdminReportsTab } = await import('../views/time-off.js');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(h(AdminReportsTab, { balances: [], policies: {}, roster: [], me, requests: [], profilesById: {}, profiles: [], pendingInvites, onChanged })); });
  const tab = [...container.querySelectorAll('button')].find(x => x.textContent.trim().startsWith('Invite Status'));
  await act(async () => { tab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return { container, onChanged };
}
const click = (container, pred) => {
  const b = [...container.querySelectorAll('button')].find(pred);
  expect(b, 'button not found').toBeTruthy();
  return act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};

describe('Time Off > Invite Status: remove staged invites', () => {
  beforeEach(() => { deletePendingInvites.mockReset(); deletePendingInvites.mockResolvedValue({ removed: 1, error: null }); });

  it('offers Remove only on rows with something staged (not on an accepted invite)', async () => {
    const { container } = await mount({ id: 'u', role: 'admin' });
    const removes = [...container.querySelectorAll('button')].filter(b => /^Remove staged invite for /.test(b.getAttribute('aria-label') || ''));
    expect(removes.map(b => b.getAttribute('aria-label')).sort()).toEqual([
      'Remove staged invite for a@example.com', 'Remove staged invite for b@example.com', 'Remove staged invite for c@example.com',
    ]);
  });

  it('removes one invite after the confirm popup, then refreshes the list', async () => {
    const { container, onChanged } = await mount({ id: 'u', role: 'owner' });
    await click(container, b => b.getAttribute('aria-label') === 'Remove staged invite for a@example.com');
    expect(deletePendingInvites).not.toHaveBeenCalled(); // first click only asks
    await answerConfirm(true);
    expect(deletePendingInvites).toHaveBeenCalledTimes(1);
    expect(deletePendingInvites).toHaveBeenCalledWith(['a@example.com']);
    expect(onChanged).toHaveBeenCalled();
    expect(container.textContent).toContain('Removed 1 staged invite.');
  });

  it('Keep backs out of a single removal without deleting anything', async () => {
    const { container } = await mount({ id: 'u', role: 'admin' });
    await click(container, b => b.getAttribute('aria-label') === 'Remove staged invite for b@example.com');
    await answerConfirm(false);
    expect(deletePendingInvites).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-label="Remove staged invite for b@example.com"]')).toBeTruthy();
  });

  it('"Remove all staged, not sent" targets exactly the never-emailed invites, after a confirm', async () => {
    deletePendingInvites.mockResolvedValue({ removed: 2, error: null });
    const { container } = await mount({ id: 'u', role: 'admin' });
    await click(container, b => b.textContent.includes('Remove all staged, not sent (2)'));
    expect(deletePendingInvites).not.toHaveBeenCalled();
    expect(document.querySelector('[data-confirm-dialog]').textContent).toContain('Nobody has been emailed');
    expect(document.querySelectorAll('[data-confirm-dialog] li')).toHaveLength(2); // names who goes
    expect(document.querySelector('[data-confirm-yes]').textContent).toBe('Yes, remove 2');
    await answerConfirm(true);
    expect(deletePendingInvites).toHaveBeenCalledWith(['a@example.com', 'b@example.com']); // c (already emailed) and d (accepted) are left alone
    expect(container.textContent).toContain('Removed 2 staged invites.');
  });

  it('surfaces a failure instead of claiming success', async () => {
    deletePendingInvites.mockResolvedValue({ removed: 0, error: 'permission denied' });
    const { container } = await mount({ id: 'u', role: 'admin' });
    await click(container, b => b.getAttribute('aria-label') === 'Remove staged invite for a@example.com');
    await answerConfirm(true);
    expect(container.textContent).toContain('Could not remove a@example.com: permission denied');
  });

  it('a non-admin/owner (RLS would refuse the delete anyway) sees no remove controls', async () => {
    const { container } = await mount({ id: 'u', role: 'manager' });
    expect(container.textContent).not.toContain('Remove all staged');
    expect([...container.querySelectorAll('button')].some(b => /Remove staged invite/.test(b.getAttribute('aria-label') || ''))).toBe(false);
  });
});

describe('deletePendingInvites (lib)', () => {
  it('only ever targets un-consumed rows, lowercases and de-duplicates emails, and counts what was deleted', async () => {
    vi.resetModules();
    const chain = { delete: vi.fn(), in: vi.fn(), is: vi.fn(), select: vi.fn() };
    chain.delete.mockReturnValue(chain); chain.in.mockReturnValue(chain); chain.is.mockReturnValue(chain);
    chain.select.mockResolvedValue({ data: [{ email: 'x@example.com' }], error: null });
    vi.doMock('@supabase/supabase-js', () => ({ createClient: () => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(), getSession: vi.fn(), onAuthStateChange: vi.fn() } }) }));
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'k');
    const real = await vi.importActual('../lib/supabase.js');
    const res = await real.deletePendingInvites([' X@Example.com ', 'x@example.com', '', null]);
    expect(chain.in).toHaveBeenCalledWith('email', ['x@example.com']);
    expect(chain.is).toHaveBeenCalledWith('consumed_at', null);
    expect(res).toEqual({ removed: 1, error: null });
    vi.unstubAllEnvs();
  });
});
