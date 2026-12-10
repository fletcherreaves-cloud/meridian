// @vitest-environment happy-dom
// @ts-nocheck
// Admin-authored bulletin announcements (owner ask 2026-12-10, prompted by a real LifeLenz
// outage). Covers src/lib/announcements.js: the pure scope/dismissal filter (the one place "is
// this announcement in scope and still live for this viewer" is decided) and the polling hook
// that renders through it -- same harness shape as dispatch-update-available-banner-2026-12-08's
// own useUpdateAvailable test, since useActiveAnnouncements follows the identical cadence.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { filterVisibleAnnouncements, dismissAnnouncementLocal } from '../lib/announcements.js';

function mkAnnouncement(overrides = {}) {
  return {
    id: 'a1', message: 'test', severity: 'info', active: true,
    targetRoles: null, targetLocs: null, startsAt: null, expiresAt: null,
    ...overrides,
  };
}

describe('filterVisibleAnnouncements', () => {
  const NOW = new Date('2026-12-10T12:00:00Z').getTime();

  it('hides an inactive announcement regardless of everything else', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ active: false })], { now: NOW });
    expect(out).toEqual([]);
  });

  it('hides an announcement whose expires_at has already passed', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ expiresAt: '2026-12-01T00:00:00Z' })], { now: NOW });
    expect(out).toEqual([]);
  });

  it('shows an announcement whose expires_at is still in the future', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ expiresAt: '2026-12-31T00:00:00Z' })], { now: NOW });
    expect(out).toHaveLength(1);
  });

  it('hides an announcement whose starts_at is still in the future (pre-scheduled)', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ startsAt: '2026-12-31T00:00:00Z' })], { now: NOW });
    expect(out).toEqual([]);
  });

  it('role scope: null targetRoles means everyone sees it', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement()], { role: 'gm', now: NOW });
    expect(out).toHaveLength(1);
  });

  it('role scope: a role NOT in targetRoles is excluded', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ targetRoles: ['admin', 'owner'] })], { role: 'gm', now: NOW });
    expect(out).toEqual([]);
  });

  it('role scope: a role IN targetRoles is included', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ targetRoles: ['admin', 'gm'] })], { role: 'gm', now: NOW });
    expect(out).toHaveLength(1);
  });

  it('loc scope: null targetLocs means every store sees it, even an unrestricted (null accessibleLocs) viewer', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement()], { accessibleLocs: null, now: NOW });
    expect(out).toHaveLength(1);
  });

  it('loc scope: an unrestricted viewer (accessibleLocs null) sees a store-scoped announcement too -- the scope narrows WHO is targeted among restricted viewers, it does not exclude an unrestricted one', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ targetLocs: ['3708'] })], { accessibleLocs: null, now: NOW });
    expect(out).toHaveLength(1);
  });

  it('loc scope: a restricted viewer whose accessibleLocs does not intersect targetLocs is excluded', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ targetLocs: ['3708'] })], { accessibleLocs: ['24471'], now: NOW });
    expect(out).toEqual([]);
  });

  it('loc scope: matches across padded vs. unpadded loc forms (the DB "0003708" vs. UI "3708" trap)', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ targetLocs: ['0003708'] })], { accessibleLocs: ['3708'], now: NOW });
    expect(out).toHaveLength(1);
  });

  it('dismissed ids are filtered out', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ id: 'a1' }), mkAnnouncement({ id: 'a2' })], { dismissedIds: ['a1'], now: NOW });
    expect(out.map(a => a.id)).toEqual(['a2']);
  });

  it('a brand-new announcement (different id) is never hidden by an older dismissal', () => {
    const out = filterVisibleAnnouncements([mkAnnouncement({ id: 'a2' })], { dismissedIds: ['a1'], now: NOW });
    expect(out).toHaveLength(1);
  });
});

describe('dismissAnnouncementLocal / localStorage persistence', () => {
  beforeEach(() => { localStorage.clear(); });

  it('persists a dismissal across a fresh read of localStorage', () => {
    dismissAnnouncementLocal('a1');
    const raw = JSON.parse(localStorage.getItem('mf_announcements_dismissed_v1'));
    expect(raw).toEqual(['a1']);
  });

  it('never duplicates the same id twice', () => {
    dismissAnnouncementLocal('a1');
    dismissAnnouncementLocal('a1');
    const raw = JSON.parse(localStorage.getItem('mf_announcements_dismissed_v1'));
    expect(raw).toEqual(['a1']);
  });

  it('degrades to a no-op instead of throwing when localStorage is unavailable', () => {
    const orig = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }, configurable: true });
    expect(() => dismissAnnouncementLocal('a1')).not.toThrow();
    Object.defineProperty(window, 'localStorage', orig);
  });
});

// ── useActiveAnnouncements hook (mocked supabase, same harness shape as the update-available
// banner's own test) ──────────────────────────────────────────────────────────────────────────
const loadActiveAnnouncementsMock = vi.fn();
vi.mock('../lib/supabase.js', () => ({
  supabase: {},
  loadActiveAnnouncements: (...args) => loadActiveAnnouncementsMock(...args),
}));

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

describe('useActiveAnnouncements', () => {
  let useActiveAnnouncements, dismissAnnouncementLocal2;
  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    loadActiveAnnouncementsMock.mockReset();
    const mod = await import('../lib/announcements.js');
    useActiveAnnouncements = mod.useActiveAnnouncements;
    dismissAnnouncementLocal2 = mod.dismissAnnouncementLocal;
  });
  afterEach(() => { vi.restoreAllMocks(); });

  function Harness({ role, accessibleLocs }) {
    const { announcements, dismiss } = useActiveAnnouncements({ role, accessibleLocs });
    return React.createElement('div', null,
      React.createElement('span', { 'data-testid': 'count' }, String(announcements.length)),
      announcements.map(a => React.createElement('button', {
        key: a.id, 'data-testid': 'dismiss-' + a.id, onClick: () => dismiss(a.id),
      }, a.message)));
  }

  it('renders nothing fetched yet as zero, then shows what the loader returns', async () => {
    loadActiveAnnouncementsMock.mockResolvedValue([mkAnnouncement({ id: 'a1' })]);
    const { container } = await mount(React.createElement(Harness, {}));
    await flush();
    expect(container.querySelector('[data-testid="count"]').textContent).toBe('1');
  });

  it('dismissing in the UI removes it from the visible list without a reload', async () => {
    loadActiveAnnouncementsMock.mockResolvedValue([mkAnnouncement({ id: 'a1' })]);
    const { container } = await mount(React.createElement(Harness, {}));
    await flush();
    expect(container.querySelector('[data-testid="count"]').textContent).toBe('1');
    await act(async () => { container.querySelector('[data-testid="dismiss-a1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('[data-testid="count"]').textContent).toBe('0');
  });

  it('role-scopes what it shows for the given viewer', async () => {
    loadActiveAnnouncementsMock.mockResolvedValue([mkAnnouncement({ id: 'a1', targetRoles: ['admin'] })]);
    const { container } = await mount(React.createElement(Harness, { role: 'gm' }));
    await flush();
    expect(container.querySelector('[data-testid="count"]').textContent).toBe('0');
  });
});
