// @vitest-environment happy-dom
// @ts-nocheck
// Owner-requested security fix, 2026-12-15: the full technical changelog is visible to admin,
// owner and developer (profiles.is_developer) ONLY. These are real renderings of the About
// changelog panel for each audience, with the data loader mocked at its module boundary so we can
// assert both what is on screen AND whether a request was ever issued.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';

const SENTINEL = 'ZZ-SENTINEL-DISTRICT-TOTAL-DO-NOT-LEAK';

vi.mock('../lib/app-changelog.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, loadAppChangelog: vi.fn() };
});

import { loadAppChangelog } from '../lib/app-changelog.js';
import { ChangelogPanel, safeHeadline } from '../app/changelog-panel.js';
import { LATEST_CHANGELOG_ENTRY } from '../app/changelog-latest.js';
// The newest changelog file by version (picked by glob so a new release never needs this test edited).
const _verKey = (f) => f.match(/(\d+)\.(\d+)\.js$/).slice(1).map(Number);
const _changelogFiles = import.meta.glob('../app/changelog/*.js', { eager: true });
const latestEntryFile = Object.entries(_changelogFiles)
  .filter(([f]) => /\/\d+\.\d+\.js$/.test(f))
  .sort(([a], [b]) => { const [a1, a2] = _verKey(a), [b1, b2] = _verKey(b); return b1 - a1 || b2 - a2; })[0][1].default;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROWS = [
  { version: '6.001', date: '2026-12-01', changes: ['Older entry. ' + SENTINEL, 'second line'] },
  { version: '6.010', date: '2026-12-10', changes: ['Newest entry. Detail follows.', SENTINEL + ' second'] },
  { version: '6.002', date: '2026-12-02', changes: ['Middle entry.'] },
];

let container, root;
async function render(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(ChangelogPanel, props)); });
}
beforeEach(() => { loadAppChangelog.mockReset(); loadAppChangelog.mockResolvedValue({ status: 'ok', rows: ROWS }); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('privileged viewers get the technical changelog, from the database loader', () => {
  const PRIVILEGED = [
    ['admin', { userRole: 'admin', isDeveloper: false }],
    ['owner', { userRole: 'owner', isDeveloper: false }],
    ['developer (is_developer true) on a gm role', { userRole: 'gm', isDeveloper: true }],
    ['developer on a manager role', { userRole: 'manager', isDeveloper: true }],
  ];
  for (const [label, props] of PRIVILEGED) {
    it(`${label}: loads once, renders newest-first, expandable to full text`, async () => {
      await render(props);
      expect(loadAppChangelog).toHaveBeenCalledTimes(1);
      const headers = [...container.querySelectorAll('[role="button"]')];
      expect(headers.map(h => h.textContent.match(/v\d+\.\d+/)[0])).toEqual(['v6.010', 'v6.002', 'v6.001']);
      expect(container.textContent).toContain('Changelog');
      expect(container.querySelector('[data-testid="changelog-restricted"]')).toBeNull();
      // Collapsed by default: the sentinel lives in a later line of the entries, not the theme line.
      expect(container.querySelectorAll('li').length).toBe(0);
      await act(async () => { headers[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(container.textContent).toContain(SENTINEL + ' second');
    });
  }
});

describe('everyone else gets a generic note and the loader is never called', () => {
  const RESTRICTED = [
    ['gm', { userRole: 'gm', isDeveloper: false }],
    ['manager', { userRole: 'manager', isDeveloper: false }],
    ['area_supervisor', { userRole: 'area_supervisor', isDeveloper: false }],
    ['vp', { userRole: 'vp', isDeveloper: false }],
    ['do', { userRole: 'do', isDeveloper: false }],
    ['office_staff', { userRole: 'office_staff', isDeveloper: false }],
    ['sm_am_dm', { userRole: 'sm_am_dm', isDeveloper: false }],
    ['unknown role id (fails closed)', { userRole: 'developer', isDeveloper: false }],
    ['no role at all', {}],
    ['truthy-but-not-true developer flag', { userRole: 'gm', isDeveloper: 'true' }],
    ['developer flag 1', { userRole: 'gm', isDeveloper: 1 }],
  ];
  for (const [label, props] of RESTRICTED) {
    it(`${label}: restricted message, no entry text, no request issued`, async () => {
      await render(props);
      expect(loadAppChangelog).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="changelog-restricted"]')).not.toBeNull();
      expect(container.textContent).toContain("What's new");
      expect(container.textContent).toContain('version ' + LATEST_CHANGELOG_ENTRY.version);
      expect(container.textContent).not.toContain(SENTINEL);
      expect(container.querySelectorAll('[role="button"]').length).toBe(0);
      expect(container.querySelectorAll('li').length).toBe(0);
    });
  }

  it('the generic render contains no text from the real newest changelog entry beyond its one-line headline', async () => {
    await render({ userRole: 'gm', isDeveloper: false });
    for (const line of latestEntryFile.changes) {
      expect(container.textContent).not.toContain(line.slice(0, 60));
    }
    // ...but the headline (the only changelog-derived text allowed through) is shown.
    expect(latestEntryFile.headline).toBe(LATEST_CHANGELOG_ENTRY.headline);
    expect(container.textContent).toContain(LATEST_CHANGELOG_ENTRY.headline);
  });

  it('a restricted viewer who becomes privileged (View-As cleared) starts loading, and the reverse stops showing it', async () => {
    await render({ userRole: 'gm', isDeveloper: false });
    expect(loadAppChangelog).not.toHaveBeenCalled();
    await act(async () => { root.render(React.createElement(ChangelogPanel, { userRole: 'admin', isDeveloper: false })); });
    expect(loadAppChangelog).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[role="button"]').length).toBe(3);
    await act(async () => { root.render(React.createElement(ChangelogPanel, { userRole: 'gm', isDeveloper: false })); });
    expect(container.querySelectorAll('[role="button"]').length).toBe(0);
    expect(container.textContent).not.toContain(SENTINEL);
  });
});

describe('privileged viewer, non-happy loader outcomes are explicit, never a silent blank', () => {
  const cases = [
    ['not-published', { status: 'not-published', rows: [] }, /not been published/],
    ['empty (nothing published, or RLS denied this login)', { status: 'empty', rows: [] }, /No changelog entries were returned/],
    ['unavailable (no client)', { status: 'unavailable', rows: [] }, /No database connection/],
    ['error', { status: 'error', rows: [], message: 'boom' }, /Could not load the changelog: boom/],
  ];
  for (const [label, result, re] of cases) {
    it(label, async () => {
      loadAppChangelog.mockResolvedValue(result);
      await render({ userRole: 'owner', isDeveloper: false });
      expect(container.querySelector('[data-testid="changelog-status"]').textContent).toMatch(re);
      expect(container.querySelectorAll('[role="button"]').length).toBe(0);
    });
  }

  it('a thrown loader error is shown as an error, not an unhandled rejection', async () => {
    loadAppChangelog.mockRejectedValue(new Error('network down'));
    await render({ userRole: 'admin', isDeveloper: false });
    expect(container.textContent).toContain('network down');
  });

  it('paints the first page while later pages are still loading', async () => {
    let release;
    loadAppChangelog.mockImplementation(({ onPage }) => new Promise(res => {
      onPage([ROWS[1]]);
      release = () => res({ status: 'ok', rows: ROWS });
    }));
    await render({ userRole: 'admin', isDeveloper: false });
    expect(container.querySelectorAll('[role="button"]').length).toBe(1);
    expect(container.textContent).toContain('Loading older entries');
    await act(async () => { release(); });
    expect(container.querySelectorAll('[role="button"]').length).toBe(3);
    expect(container.textContent).not.toContain('Loading older entries');
  });
});

describe('safeHeadline', () => {
  it('collapses to one line, bounds the length, and ignores non-strings', () => {
    expect(safeHeadline('a\n  b\tc')).toBe('a b c');
    expect(safeHeadline('x'.repeat(300)).length).toBeLessThanOrEqual(160);
    expect(safeHeadline(undefined)).toBe('');
    expect(safeHeadline({ evil: true })).toBe('');
  });
});

describe('App.js wiring', () => {
  const APP = fs.readFileSync('src/app/App.js', 'utf8');
  it('passes the EFFECTIVE role and the developer flag into the changelog panel', () => {
    expect(APP).toMatch(/h\(ChangelogPanel,\{userRole:effectiveRole,isDeveloper:isDeveloper&&!\(canViewAsRole&&viewAsRole\)\}\)/);
  });
  it('no longer renders a bare <ChangelogPanel/> with no role props', () => {
    expect(APP).not.toMatch(/h\(ChangelogPanel\)/);
  });
});
