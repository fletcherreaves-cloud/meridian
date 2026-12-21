// @vitest-environment happy-dom
// @ts-nocheck
// Time Off > Sync Exceptions "Suggested match" (owner ask, queued 2026-12-19): each entry shows its
// most likely counterpart and why (same LifeLenz id, same email, same name at the same store, same
// name elsewhere), or "No likely match". Engine: suggestSyncMatch() in src/engine/time-off.js.
// All people, emails and ids below are invented fixtures.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  supabase: null,
}));

import { suggestSyncMatch, SYNC_MATCH_SIGNAL_STRENGTH } from '../engine/time-off.js';
import { AdminSyncTab } from '../views/time-off.js';

// A LifeLenz-only "New or possibly eligible" entry, shaped like buildEligibleRoster's output.
const entry = (over = {}) => ({
  key: 'person:E100', personId: null, personKey: 'E100', lifelenzPersonKey: 'E100',
  name: 'Testa Quillon', loc: '3708', email: 'testa.q@example-mail.test', preferredEmail: 'testa.q@example-mail.test',
  provenance: 'lifelenz', lifelenzStatus: 'Active', ...over,
});

describe('suggestSyncMatch -- each signal', () => {
  it('same LifeLenz id as an existing login', () => {
    const r = suggestSyncMatch(entry(), { profiles: [{ id: 'p1', name: 'T. Quillon', email: 'other@example-mail.test', person: 'E100', accessible_locs: ['0003708'] }] });
    expect(r.signal).toBe('lifelenz_id');
    expect(r.match).toMatchObject({ source: 'profile', personId: 'p1', name: 'T. Quillon', loc: '3708' });
    expect(r.reason).toBe('Same LifeLenz id as an existing login for store 3708');
  });

  it('a login matched to LifeLenz by name still carries its LifeLenz id through its roster row', () => {
    const roster = [{ key: 'profile:p2', personId: 'p2', personKey: null, lifelenzPersonKey: 'E100', name: 'Testa Quillon-Rae', loc: '3708' }];
    const r = suggestSyncMatch(entry(), { roster, profiles: [{ id: 'p2', name: 'Testa Quillon-Rae', email: 'x@example-mail.test', person: null, accessible_locs: ['3708'] }] });
    expect(r.signal).toBe('lifelenz_id');
    expect(r.match.personId).toBe('p2');
  });

  it('a synthetic name: key is never treated as a LifeLenz id', () => {
    const r = suggestSyncMatch(entry({ personKey: 'name:testa quillon', lifelenzPersonKey: 'name:testa quillon', email: null, preferredEmail: null }),
      { profiles: [{ id: 'p3', name: 'Someone Else', email: 'se@example-mail.test', person: 'name:testa quillon' }] });
    expect(r).toEqual({ match: null, reason: 'No likely match', signal: null, alsoMatches: 0 });
  });

  it('same email (case-insensitive) as a staged invite', () => {
    const r = suggestSyncMatch(entry(), { pendingInvites: [{ email: 'Testa.Q@Example-Mail.TEST', stagedName: 'Testa Q', stagedLoc: '3708' }] });
    expect(r.signal).toBe('email');
    expect(r.match).toMatchObject({ source: 'invite', email: 'testa.q@example-mail.test', name: 'Testa Q', loc: '3708' });
    expect(r.reason).toBe('Same email as a staged invite for store 3708');
  });

  it('a consumed invite is skipped (that person already has a login)', () => {
    const r = suggestSyncMatch(entry(), { pendingInvites: [{ email: 'testa.q@example-mail.test', stagedName: 'Testa Q', stagedLoc: '3708', consumedAt: '2026-12-10T00:00:00Z' }] });
    expect(r.match).toBeNull();
  });

  it('placeholder LifeLenz emails and store inboxes are not identity evidence', () => {
    const e = entry({ email: 'a1b2c3@noop.lifelenz.net', preferredEmail: null, name: 'Nobody Alike' });
    const r1 = suggestSyncMatch(e, { profiles: [{ id: 'p4', name: 'Different Person', email: 'a1b2c3@noop.lifelenz.net' }] });
    expect(r1.match).toBeNull();
    const e2 = entry({ email: 'store3708@example-mail.test', preferredEmail: null, name: 'Nobody Alike' });
    const r2 = suggestSyncMatch(e2, { profiles: [{ id: 'p5', name: 'Different Person', email: 'store3708@example-mail.test' }] });
    expect(r2.match).toBeNull();
  });

  it('same name at the same store', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null }), { pendingInvites: [{ email: 'tq2@example-mail.test', stagedName: 'Testa Quillon', stagedLoc: '3708' }] });
    expect(r.signal).toBe('name_same_store');
    expect(r.reason).toBe('Same name at the same store (store 3708) as a staged invite');
  });

  it('same name at a different store is reported as weaker', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null }), { pendingInvites: [{ email: 'tq2@example-mail.test', stagedName: 'Testa Quillon', stagedLoc: '5183' }] });
    expect(r.signal).toBe('name_other_store');
    expect(r.match.loc).toBe('5183');
    expect(r.reason).toBe('Same name as a staged invite at store 5183, a different store -- weaker match, check before acting');
  });

  it('same name where one side has no store is also weaker, and says there is no store to compare', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null, loc: null }), { pendingInvites: [{ email: 'tq2@example-mail.test', stagedName: 'Testa Quillon', stagedLoc: '3708' }] });
    expect(r.signal).toBe('name_other_store');
    expect(r.reason).toBe('Same name as a staged invite, no store to compare -- weaker match, check before acting');
  });

  it('no counterpart at all -> No likely match', () => {
    const r = suggestSyncMatch(entry(), {
      profiles: [{ id: 'p9', name: 'Orrin Valdessa', email: 'ov@example-mail.test', person: 'E999', accessible_locs: ['3708'] }],
      pendingInvites: [{ email: 'mz@example-mail.test', stagedName: 'Mirela Zent', stagedLoc: '3708' }],
    });
    expect(r).toEqual({ match: null, reason: 'No likely match', signal: null, alsoMatches: 0 });
    expect(suggestSyncMatch(null).reason).toBe('No likely match');
  });

  it('a partial name is not a match (exact name, not a substring search)', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null, name: 'Ann Lirro' }), { pendingInvites: [{ email: 'j@example-mail.test', stagedName: 'Joann Lirro', stagedLoc: '3708' }] });
    expect(r.match).toBeNull();
  });
});

describe('suggestSyncMatch -- priority and ties', () => {
  it('signal strength order is id > email > same-store name > other-store name', () => {
    const s = SYNC_MATCH_SIGNAL_STRENGTH;
    expect(s.lifelenz_id > s.email && s.email > s.name_same_store && s.name_same_store > s.name_other_store).toBe(true);
  });

  it('a stronger signal on a weaker source beats a weaker signal on a stronger source', () => {
    const r = suggestSyncMatch(entry(), {
      profiles: [{ id: 'p1', name: 'Testa Quillon', email: 'nope@example-mail.test', accessible_locs: ['3708'] }], // same name, same store
      pendingInvites: [{ email: 'testa.q@example-mail.test', stagedName: 'T Q', stagedLoc: '9001' }], // same email
    });
    expect(r.signal).toBe('email');
    expect(r.match.source).toBe('invite');
  });

  it('id beats email even when both point at different people', () => {
    const r = suggestSyncMatch(entry(), {
      profiles: [
        { id: 'pe', name: 'Email Twin', email: 'testa.q@example-mail.test' },
        { id: 'pi', name: 'Id Twin', email: 'id@example-mail.test', person: 'E100' },
      ],
    });
    expect(r.match.personId).toBe('pi');
    expect(r.signal).toBe('lifelenz_id');
  });

  it('same signal: an existing login is preferred over a staged invite, and the tie is reported', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null }), {
      profiles: [{ id: 'p1', name: 'Testa Quillon', email: 'a@example-mail.test', accessible_locs: ['3708'] }],
      pendingInvites: [{ email: 'b@example-mail.test', stagedName: 'Testa Quillon', stagedLoc: '3708' }],
    });
    expect(r.match.source).toBe('profile');
    expect(r.alsoMatches).toBe(1);
    expect(r.reason).toBe('Same name at the same store (store 3708) as an existing login (1 more match the same way -- check before acting)');
  });

  it('merged or disabled logins are never suggested', () => {
    const r = suggestSyncMatch(entry(), {
      profiles: [
        { id: 'pm', name: 'Testa Quillon', email: 'testa.q@example-mail.test', merged_into: 'px' },
        { id: 'pd', name: 'Testa Quillon', email: 'testa.q@example-mail.test', disabled_at: '2026-12-01' },
      ],
    });
    expect(r.match).toBeNull();
  });
});

describe('suggestSyncMatch -- accent-blind names and padded store codes', () => {
  it('matches across accents, case and extra spaces', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null, name: 'José  Ñúñez' }), {
      pendingInvites: [{ email: 'jn@example-mail.test', stagedName: 'jose nunez', stagedLoc: '3708' }],
    });
    expect(r.signal).toBe('name_same_store');
  });

  it('a padded store code and an unpadded one are the same store', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null, loc: '0003708' }), {
      profiles: [{ id: 'p1', name: 'Testa Quillon', email: 'a@example-mail.test', accessible_locs: ['3708'] }],
    });
    expect(r.signal).toBe('name_same_store');
    expect(r.match.loc).toBe('3708');
    expect(r.reason).toContain('store 3708');
  });

  it('a profile with no single store (all stores, or the no-stores marker) has no store to compare', () => {
    const r = suggestSyncMatch(entry({ email: null, preferredEmail: null }), {
      profiles: [{ id: 'p1', name: 'Testa Quillon', email: 'a@example-mail.test', accessible_locs: ['__none__'] }],
    });
    expect(r.signal).toBe('name_other_store');
    expect(r.match.loc).toBeNull();
  });
});

describe('suggestSyncMatch -- flagged-inactive entries (has a login)', () => {
  const flagged = (over = {}) => entry({ key: 'person:E200', personId: 'acct-1', personKey: 'E200', lifelenzPersonKey: 'E200', name: 'Rennick Aldo', loc: '3708', lifelenzStatus: 'Terminated', email: null, preferredEmail: null, ...over });

  it('an active LifeLenz record at another store under the same id reads as a possible transfer', () => {
    const r = suggestSyncMatch(flagged(), {
      profiles: [{ id: 'acct-1', name: 'Rennick Aldo', person: 'E200', accessible_locs: ['3708'] }], // its own login, skipped
      lifelenzRoster: [
        { loc: '0003708', personKey: 'E200', fullName: 'Rennick Aldo', status: 'Terminated' }, // its own (inactive) row
        { loc: '0005183', personKey: 'E200', fullName: 'Rennick Aldo', status: 'Active' },
      ],
    });
    expect(r.signal).toBe('lifelenz_id');
    expect(r.match).toMatchObject({ source: 'lifelenz', loc: '5183' });
    expect(r.reason).toBe('Same LifeLenz id as an active LifeLenz record for store 5183 -- may be a transfer');
  });

  it('inactive LifeLenz rows are never offered as a match', () => {
    const r = suggestSyncMatch(flagged(), {
      lifelenzRoster: [{ loc: '5183', personKey: 'E200', fullName: 'Rennick Aldo', status: 'Terminated' }],
    });
    expect(r.match).toBeNull();
  });

  it('an entry with no login is checked against OTHER LifeLenz rows, never its own (owner ask, 2026-12-21)', () => {
    const own = suggestSyncMatch(entry({ email: null, preferredEmail: null }), {
      lifelenzRoster: [{ loc: '0003708', personKey: 'E100', fullName: 'Testa Quillon', status: 'Active' }],
    });
    expect(own.match).toBeNull();
    const other = suggestSyncMatch(entry({ email: null, preferredEmail: null }), {
      lifelenzRoster: [{ loc: '5183', personKey: 'E100', fullName: 'Testa Quillon', status: 'Active' }],
    });
    expect(other.match).toMatchObject({ source: 'lifelenz', loc: '5183' });
  });

  it('never suggests the person their own login', () => {
    const r = suggestSyncMatch(flagged(), { profiles: [{ id: 'acct-1', name: 'Rennick Aldo', person: 'E200', accessible_locs: ['3708'] }] });
    expect(r.match).toBeNull();
  });
});

describe('AdminSyncTab -- Suggested match column', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }

  it('shows the header, the matched person and the reason, and "No likely match" for an entry without one', async () => {
    const roster = [
      { key: 'person:E100', personId: null, personKey: 'E100', lifelenzPersonKey: 'E100', name: 'Testa Quillon', loc: '3708',
        email: 'testa.q@example-mail.test', preferredEmail: 'testa.q@example-mail.test', provenance: 'staff_assignment' },
      { key: 'person:E101', personId: null, personKey: 'E101', lifelenzPersonKey: 'E101', name: 'Orrin Valdessa', loc: '3708',
        email: null, preferredEmail: null, provenance: 'staff_assignment' },
    ];
    const pendingInvites = [{ email: 'testa.q@example-mail.test', stagedName: 'Testa Q', stagedLoc: '3708' }];
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], statusChanges: null, onChanged: vi.fn(), profiles: [], pendingInvites,
    }));
    expect(container.textContent).toContain('Suggested match');
    const cells = [...container.querySelectorAll('[data-suggested-match]')];
    expect(cells.map(c => c.getAttribute('data-suggested-match')).sort()).toEqual(['email', 'none']);
    const hit = cells.find(c => c.getAttribute('data-suggested-match') === 'email');
    expect(hit.textContent).toContain('Testa Q');
    expect(hit.textContent).toMatch(/Same email as a staged invite for /);
    const miss = cells.find(c => c.getAttribute('data-suggested-match') === 'none');
    expect(miss.textContent).toBe('No likely match');
    // Read-only: no new action button came with the column.
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(labels.filter(t => /merge|link|accept|apply/i.test(t))).toEqual([]);
  });
});
