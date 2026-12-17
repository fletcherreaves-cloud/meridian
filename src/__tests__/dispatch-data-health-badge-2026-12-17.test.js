// @vitest-environment happy-dom
// @ts-nocheck
// Data health badge (card req-1797373938001). Every behavior is driven through the REAL consumers
// (AppTopbar, CuratedHomePanel, StreamHealthPanel) with claude_data_health rows mocked at the
// loader boundary, so deleting the badge's wiring from any of the three fails a test.
// RLS itself (no-sign-in select fails, signed-in insert fails) can only be proven against the live
// database: the SQL file is asserted here, the live check is in the PR body.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';

const state = { rows: [] };
vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  loadClaudeDataHealthRows: async () => state.rows,
  loadEomCountNotifications: async () => [], countUnreadEomCountNotifications: async () => 0,
  markEomCountNotificationRead: async () => ({}), dismissEomCountNotification: async () => ({}),
  loadAppNotifications: async () => [], countUnreadAppNotifications: async () => 0,
  markAppNotificationRead: async () => ({}), dismissAppNotification: async () => ({}),
  checkSupabaseConnectivity: async () => ({ ok: true }), loadTimeOffLastLogins: async () => ({}),
  loadCustomLocationGroups: async () => [], loadUserSetting: async () => null, saveUserSetting: async () => ({}),
  loadInvCountSessions: async () => [], saveRecommendation: async () => ({ saved: 0, errors: [] }),
  triggerSync: async () => ({}),
}));
vi.mock('../features/morning-brief.js', () => ({
  computeMorningBrief: () => ({ stores: [], summary: { red: 0, amber: 0, green: 0, noData: 0, totalFlags: 0 } }),
  getLatestBriefDate: () => new Date('2026-12-17T12:00:00'),
  useBriefDarByLoc: () => ({}),
}));

const { AppTopbar } = await import('../app/shell.js');
const { CuratedHomePanel } = await import('../views/curated-home.js');
const { StreamHealthPanel } = await import('../views/stream-health.js');
const { lastBusinessDays, morningCheckLine, PARKED_CARDS_LINE } = await import('../engine/data-health-badge.js');
const { businessDate } = await import('../utils/date.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };

const AFTER_10_CT = '2026-12-17T18:00:00Z';   // 12:00 Central
const BEFORE_10_CT = '2026-12-17T14:00:00Z';  // 08:00 Central
let container, root;
const dayMs = 864e5;
const isoAgo = n => new Date(new Date(AFTER_10_CT).getTime() - n * dayMs).toISOString();
const dsWith = ageDays => ({ loaded: true, lifelenzAttendanceRows: [{ date: isoAgo(ageDays) }] });
const OK = () => dsWith(0), WARN = () => dsWith(3), CRIT = () => dsWith(8);
const todayRow = (status, extra = {}) => ({
  business_date: businessDate(new Date()), status, headline: 'Sales and speed match MyQSRSoft',
  checks: [{ name: 'Net sales', result: status === 'red' ? 'fail' : 'pass', note: 'matches' }, { name: 'Speed of service', result: 'warn', note: 'one store off' }],
  checked_at: '2026-12-17T12:30:00Z', ...extra,
});

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(AFTER_10_CT)); state.rows = []; });
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = undefined;
  vi.useRealTimers();
});

async function flush() { for (let i = 0; i < 25; i++) await act(async () => { await new Promise(r => setTimeout(r, 4)); }); }
async function mountNode(node) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(node));
  await flush();
}
const topbar = (o = {}) => mountNode(React.createElement(AppTopbar, {
  view: 'command', selStore: null, stores: [], ds: OK(), settings: {}, dateRange: null,
  onDateChange: () => {}, locScope: 'all', onScopeChange: () => {}, onOpenModal: () => {},
  onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
  setView: () => {}, sessionBanner: null, onClearSession: () => {}, userRole: 'admin',
  onOpenAdmin: null, perm: () => true, betaMode: false, onToggleBeta: () => {}, canViewAsRole: false, ...o,
}));
const home = (o = {}) => mountNode(React.createElement(CuratedHomePanel, {
  ds: OK(), settings: {}, role: 'gm', darRows: [], onNav: () => {}, userName: 'T', ...o,
}));
const badge = () => container.querySelector('[data-data-health]');
const popover = () => document.querySelector('[data-data-health-popover]');
async function openPopover() {
  await act(async () => { badge().querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  // The popover is React.lazy (DataHealthBadge.js): its chunk can take longer than flush()'s ~100 ms on a loaded CI
  // runner (verify (22) on PR #2563 saw popover() === null). Wait for it to actually mount, up to 5 s, instead of
  // assuming a fixed delay is enough.
  for (let i = 0; i < 100 && !popover(); i++) await act(async () => { await new Promise(r => setTimeout(r, 50)); });
}

describe('badge colour: worse of the Claude row and the app\'s own freshness check', () => {
  it('a red row for today turns the badge red on the top bar AND on Home', async () => {
    state.rows = [todayRow('red')];
    await topbar();
    expect(badge().getAttribute('data-data-health')).toBe('red');
    act(() => root.unmount()); container.remove(); root = null;
    await home();
    expect(badge().getAttribute('data-data-health')).toBe('red');
  });
  it('a yellow row while the app\'s own check is crit shows RED', async () => {
    state.rows = [todayRow('yellow')];
    await topbar({ ds: CRIT() });
    expect(badge().getAttribute('data-data-health')).toBe('red');
  });
  it('a green row and a warn app check shows yellow; green + ok shows green', async () => {
    state.rows = [todayRow('green')];
    await topbar({ ds: WARN() });
    expect(badge().getAttribute('data-data-health')).toBe('yellow');
    act(() => root.unmount()); container.remove(); root = null;
    await topbar({ ds: OK() });
    expect(badge().getAttribute('data-data-health')).toBe('green');
  });
  it('a row from another day does not count as today\'s', async () => {
    state.rows = [todayRow('red', { business_date: '2026-12-10' })];
    await topbar();
    expect(badge().getAttribute('data-data-health')).toBe('grey');
  });
});

describe('no row for today', () => {
  it('after 10:00 AM Central with the app check ok: grey "Not checked yet"', async () => {
    await topbar();
    expect(badge().getAttribute('data-data-health')).toBe('grey');
    expect(badge().textContent).toContain('Not checked yet');
    await openPopover();
    expect(popover().textContent).toContain('isn\'t in yet');
  });
  it('A: the app check warn or crit is NOT hidden behind grey; popover still says the check isn\'t in', async () => {
    await topbar({ ds: WARN() });
    expect(badge().getAttribute('data-data-health')).toBe('yellow');
    await openPopover();
    expect(popover().textContent).toContain('isn\'t in yet');
    expect(popover().textContent).toContain('freshness check');
    act(() => root.unmount()); container.remove(); root = null; document.body.innerHTML = '';
    await topbar({ ds: CRIT() });
    expect(badge().getAttribute('data-data-health')).toBe('red');
    expect(badge().textContent).not.toContain('Not checked yet');
    await openPopover();
    expect(popover().textContent).toContain('isn\'t in yet');
  });
  it('before 10:00 AM Central it is not grey yet', async () => {
    vi.setSystemTime(new Date(BEFORE_10_CT));
    await topbar({ ds: { loaded: true, lifelenzAttendanceRows: [{ date: '2026-12-17T00:00:00Z' }] } });
    expect(badge().getAttribute('data-data-health')).toBe('green');
  });
});

describe('popover and roles', () => {
  it('GM sees the badge, headline, one line per check, checked time -- and NO Stream Health link', async () => {
    state.rows = [todayRow('green')];
    await topbar({ userRole: 'gm' });
    await openPopover();
    const t = popover().textContent;
    expect(t).toContain('Sales and speed match MyQSRSoft');
    expect(popover().querySelectorAll('[data-check-result]').length).toBe(2);
    expect(t).toContain('Net sales');
    expect(t).toContain('6:30 AM CT');
    expect(t).not.toContain('Stream Health');
  });
  it('admin and owner get the Stream Health link, which navigates', async () => {
    state.rows = [todayRow('green')];
    for (const role of ['admin', 'owner']) {
      const opened = [];
      await topbar({ userRole: role, onOpenModal: id => opened.push(id) });
      await openPopover();
      const link = [...popover().querySelectorAll('button')].find(b => b.textContent.includes('Stream Health'));
      expect(link, role).toBeTruthy();
      await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(opened).toEqual(['stream-health']);
      act(() => root.unmount()); container.remove(); root = null; document.body.innerHTML = '';
    }
  });
});

describe('B: Stream Health "morning check ran on N of the last 14 business days"', () => {
  const rowsFor = n => lastBusinessDays(new Date(), 14).slice(0, n).map(d => ({ business_date: d }));
  it('engine: 13 shows only the count, 14 adds the parked-cards line, older dates do not count', () => {
    expect(morningCheckLine(rowsFor(13)).parked).toBeNull();
    expect(morningCheckLine(rowsFor(14)).parked).toBe(PARKED_CARDS_LINE);
    expect(morningCheckLine([...rowsFor(13), { business_date: '2026-01-01' }]).n).toBe(13);
    expect(morningCheckLine([...rowsFor(14), ...rowsFor(14)]).n).toBe(14);
  });
  for (const [role, visible] of [['admin', true], ['owner', true], ['gm', false]]) {
    it(`panel as ${role}: 13 of 14 -> count only; 14 of 14 -> parked line; visible=${visible}`, async () => {
      state.rows = rowsFor(13);
      await mountNode(React.createElement(StreamHealthPanel, { ds: OK(), role, onClose: () => {} }));
      const el = container.querySelector('[data-morning-check]');
      if (!visible) { expect(el).toBeNull(); return; }
      expect(el.textContent).toContain("Claude's morning check ran on 13 of the last 14 business days");
      expect(container.querySelector('[data-parked-cards]')).toBeNull();
      act(() => root.unmount()); container.remove(); root = null;
      state.rows = rowsFor(14);
      await mountNode(React.createElement(StreamHealthPanel, { ds: OK(), role, onClose: () => {} }));
      expect(container.querySelector('[data-morning-check]').textContent).toContain('ran on 14 of the last 14 business days');
      expect(container.querySelector('[data-parked-cards]').textContent).toBe(PARKED_CARDS_LINE);
    });
  }
});

describe('SQL file and hygiene', () => {
  const sql = fs.readFileSync('supabase/schema-claude-data-health-2026-12-17.sql', 'utf8');
  const code = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  it('select for signed-in only; no insert/update/delete policy; anon has no privileges', () => {
    expect(code).toMatch(/enable row level security/);
    expect(code).toMatch(/revoke all on public\.claude_data_health from anon/);
    expect(code).toMatch(/grant select on public\.claude_data_health to authenticated/);
    const policies = code.match(/create policy[\s\S]*?;/g) || [];
    expect(policies.length).toBe(1);
    expect(policies[0]).toMatch(/for select to authenticated/);
    expect(code).not.toMatch(/for (insert|update|delete|all)/i);
    expect(code).not.toMatch(/grant[^;]*(insert|update|delete)[^;]*to authenticated/i);
    expect(code).toMatch(/char_length\(headline\) <= 120/);
    expect(code).toMatch(/status in \('green', 'yellow', 'red'\)/);
  });
  it('0 typed-in colors in the new UI files', () => {
    for (const f of ['src/components/DataHealthBadge.js', 'src/components/DataHealthPopover.js', 'src/engine/data-health-badge.js']) {
      const src = fs.readFileSync(f, 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });
});
