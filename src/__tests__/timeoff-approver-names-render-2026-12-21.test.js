// @vitest-environment happy-dom
// @ts-nocheck
// Rendered half of the approver-name fix: Request Time Off's "Who will review this" shows the name carried on the
// routing rule when the approver is not in the requester's roster. Also pins the phone layout of the date row.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => new Proxy({ supabase: null }, {
  get: (t, k) => (k in t ? t[k] : (k === 'then' ? undefined : vi.fn().mockResolvedValue({ error: null }))),
  has: () => true,
}));

import { RequestTab } from '../views/time-off.js';
import { timeOffCurrentYear } from '../engine/time-off.js';
const h = React.createElement;

async function open(routing) {
  const y = timeOffCurrentYear();
  const balances = [{ personId: 'me', bucket: 'vacation', year: y, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 0 }];
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(h(RequestTab, { me: { id: 'me', name: 'Test User', accessible_locs: ['0003708'] },
    balances, requests: [], blackouts: [], routing, profilesById: {}, staffAssignments: [], roster: [], onSubmitted: () => {} })); });
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Request Time Off'));
  await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  return container;
}

describe('Who will review this', () => {
  it('shows the approver name carried on the routing rule', async () => {
    const c = await open([{ id: 'r1', loc: null, personId: 'me', stepOrder: 1, approverPersonId: 'boss', approverName: 'Pat Approver' }]);
    expect(c.textContent).toContain('Pat Approver');
    expect(c.textContent).not.toContain('Assigned approver');
  });
  it('falls back to Assigned approver when no name is known', async () => {
    const c = await open([{ id: 'r1', loc: null, personId: 'me', stepOrder: 1, approverPersonId: 'boss', approverName: null }]);
    expect(c.textContent).toContain('Assigned approver');
  });
});

describe('date row on a phone', () => {
  it('wraps to one column when narrow and drops the native date appearance so width applies', async () => {
    const c = await open([]);
    const start = c.querySelector('[data-req-start]');
    expect(start.parentElement.parentElement.style.gridTemplateColumns).toMatch(/auto-fit/);
    for (const el of [start, c.querySelector('[data-req-end]')]) {
      expect(el.style.width).toBe('100%');
      expect(el.style.appearance || el.style.webkitAppearance || el.getAttribute('style')).toMatch(/none/);
    }
  });
});
