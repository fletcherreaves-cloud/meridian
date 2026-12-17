// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797373938004: short About for every role, full About kept for admin/owner/developer.
// Renders the real AboutPanel and the real AppSidebar; the Supabase client is mocked at its module
// boundary so we can assert both what is on screen and which tables were ever requested.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import ReactDOMServer from 'react-dom/server';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// ── mocked client: records every table + filter, answers per-table from `db` ─────────────────
const calls = [];
let db = {};
function chain(table) {
  const q = { table, filters: [] };
  const api = {
    select() { return api; },
    eq(c, v) { q.filters.push(['eq', c, v]); return api; },
    in(c, v) { q.filters.push(['in', c, v]); return api; },
    order() { return api; },
    limit() { return api; },
    range() { return api; },
    then(res, rej) {
      calls.push(q);
      const kind = (q.filters.find(f => f[1] === 'kind') || [])[2];
      const entry = db[table];
      let out;
      if (entry && entry.error) out = { data: null, error: entry.error };
      else out = { data: ((entry && entry[kind]) || (entry && entry.rows) || []), error: null };
      return Promise.resolve(out).then(res, rej);
    },
  };
  return api;
}
vi.mock('../lib/supabase.js', () => ({ supabase: { from: (t) => chain(t) } }));

import { AboutPanel, ABOUT_TEXT } from '../app/about-panel.js';
import { canViewTechnicalChangelog } from '../lib/app-changelog.js';
import { audiencesForRole, hasUnseenRelease, getWhatsNewSeen, setWhatsNewSeen, WHATS_NEW_SEEN_KEY, versionCmp } from '../lib/release-notes.js';

const rel = (version, released_at, headline, items, audience = 'all') => ({ id: version, kind: 'release', version, released_at, headline, items, audience });
const mon = (month, version_range, headline, items, audience = 'all') => ({ id: 'month-' + month.slice(0, 7), kind: 'month', month, version_range, released_at: month, headline, items, audience });

const RELEASES = [
  rel('6.149', '2026-12-10T12:00:00Z', 'Older note', ['Older item']),
  rel('6.151', '2026-12-12T12:00:00Z', 'Newest note', ['Newest item one', 'Newest item two']),
  rel('6.150', '2026-12-11T12:00:00Z', 'Middle note', ['Middle item']),
  rel('6.140', '2026-12-01T12:00:00Z', 'Fourth, must not show', ['Fourth item']),
  rel('6.152', '2026-12-13T12:00:00Z', 'Admin only note', ['Admin item'], 'admin'),
];
const MONTHS = [
  mon('2026-08-01', '4.710 to 5.297', 'August headline', ['August item A']),
  mon('2026-09-01', '5.298 to 5.500', 'September headline', ['September item A']),
];

let container, root;
async function renderAbout(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(AboutPanel, props)); });
  await act(async () => { await Promise.resolve(); });
}
// The consumer's own gate for "Open full About" is canOpenFull, derived in App.js from
// canViewTechnicalChangelog; mirror that derivation here from a role so tests start from a role.
const propsFor = (role, isDeveloper = false, extra = {}) => ({
  role, canOpenFull: canViewTechnicalChangelog({ role, isDeveloper }), canSeeSage: role === 'admin' || role === 'owner', ...extra,
});
beforeEach(() => { calls.length = 0; db = { meridian_release_notes: { release: RELEASES, month: MONTHS }, app_changelog: { rows: [{ version: '9.9', released: '2026-01-01', entries: ['LEAK'] }] } }; window.localStorage.clear(); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('short About as a GM', () => {
  it('shows What\'s new (3 newest by date), collapsed Past updates, the About text and Get help; nothing technical', async () => {
    await renderAbout(propsFor('gm'));
    const text = container.textContent;
    const releases = [...container.querySelectorAll('[data-testid="about-release"]')];
    expect(releases.map(r => r.textContent.match(/v\d+\.\d+/)[0])).toEqual(['v6.151', 'v6.150', 'v6.149']);
    expect(text).toContain('Newest item two');
    expect(text).not.toContain('Fourth, must not show');
    expect(text).not.toContain('Admin only note'); // audience 'admin' is hidden from a GM
    // Past updates collapsed: the toggle is there, the month lines are not.
    expect(text).toContain('Past updates');
    expect(container.querySelectorAll('[data-testid="about-month"]').length).toBe(0);
    expect(container.querySelector('[data-testid="about-text"]').textContent).toContain(ABOUT_TEXT);
    const help = [...container.querySelectorAll('[data-help]')].map(b => b.textContent);
    expect(help).toEqual(['Knowledge Base', 'What You Can Do', 'Troubleshooting']); // no SAGE for this role
    // No stats row, no architecture lines, no changelog, no full-About link.
    expect(text).not.toMatch(/Rows Loaded|Forecast Models|Correlation Rules|Architecture|Data sources/);
    expect(container.querySelector('[data-testid="open-full-about"]')).toBeNull();
    // Only the release-notes table was requested; the technical changelog table never was.
    expect(new Set(calls.map(c => c.table))).toEqual(new Set(['meridian_release_notes']));
    expect(text).not.toContain('LEAK');
  });

  it('asks the server only for audiences a GM may read', async () => {
    await renderAbout(propsFor('gm'));
    const inFilters = calls.flatMap(c => c.filters.filter(f => f[0] === 'in'));
    expect(inFilters.length).toBeGreaterThan(0);
    for (const f of inFilters) expect(f[2]).toEqual(['all', 'managers']);
    expect(audiencesForRole('office_staff')).toEqual(['all']);
    expect(audiencesForRole('manager')).toEqual(['all']);
    expect(audiencesForRole('vp')).toEqual(['all', 'managers']);
    expect(audiencesForRole('owner')).toEqual(['all', 'managers', 'admin']);
  });

  it('Past updates opens to one line per month, newest first, and a tap opens that month', async () => {
    await renderAbout(propsFor('gm'));
    const toggle = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Past updates'));
    await act(async () => { toggle.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const lines = [...container.querySelectorAll('[data-testid="about-month"]')];
    expect(lines.length).toBe(2);
    expect(lines[0].textContent).toContain('September 2026');
    expect(lines[0].textContent).toContain('5.298 to 5.500');
    expect(lines[1].textContent).toContain('August 2026');
    expect(lines[1].textContent).toContain('4.710 to 5.297');
    expect(container.textContent).not.toContain('August item A');
    await act(async () => { lines[1].querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('August item A');
  });

  it('Get help buttons call back with the target id', async () => {
    const onOpenHelp = vi.fn();
    await renderAbout(propsFor('gm', false, { onOpenHelp }));
    for (const b of container.querySelectorAll('[data-help]')) await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onOpenHelp.mock.calls.map(c => c[0])).toEqual(['kb', 'role-explainer', 'troubleshoot']);
  });
});

describe('short About for admin, owner and a developer', () => {
  const CASES = [['admin', 'admin', false], ['owner', 'owner', false], ['developer on a gm login', 'gm', true]];
  for (const [label, role, dev] of CASES) {
    it(`${label}: same short page plus "Open full About"`, async () => {
      const onOpenFull = vi.fn();
      await renderAbout({ ...propsFor(role, dev), canSeeSage: role !== 'gm', onOpenFull });
      expect(container.querySelector('[data-testid="about-whats-new"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="about-text"]')).not.toBeNull();
      const link = container.querySelector('[data-testid="open-full-about"]');
      expect(link.textContent).toBe('Open full About');
      await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(onOpenFull).toHaveBeenCalledTimes(1);
      if (role !== 'gm') expect([...container.querySelectorAll('[data-help]')].map(b => b.textContent)).toContain('SAGE');
    });
  }
  it('an admin sees an audience-admin row', async () => {
    await renderAbout(propsFor('admin'));
    expect(container.textContent).toContain('Admin only note');
  });
});

describe('empty / missing / unreadable table renders gracefully', () => {
  it('empty table: "No updates yet", no error', async () => {
    db = { meridian_release_notes: { release: [], month: [] } };
    await renderAbout(propsFor('gm'));
    expect(container.querySelector('[data-testid="about-empty"]').textContent).toBe('No updates yet');
    expect(container.textContent).toContain(ABOUT_TEXT);
    expect(container.textContent).not.toMatch(/error|undefined|could not/i);
  });
  it('table not created yet (42P01): same empty state', async () => {
    db = { meridian_release_notes: { error: { code: '42P01', message: 'relation does not exist' } } };
    await renderAbout(propsFor('gm'));
    expect(container.querySelector('[data-testid="about-empty"]').textContent).toBe('No updates yet');
  });
  it('any other failure still renders the page', async () => {
    db = { meridian_release_notes: { error: { code: '500', message: 'boom' } } };
    await renderAbout(propsFor('gm'));
    expect(container.querySelector('[data-testid="about-empty"]')).not.toBeNull();
    expect(container.textContent).not.toContain('boom');
  });
});

describe('sidebar dot (mf_whats_new_seen)', () => {
  it('versionCmp is numeric per segment', () => { expect(versionCmp('6.10', '6.9')).toBeGreaterThan(0); });
  it('unseen when no key or an older version; seen when equal or newer', () => {
    const rows = [{ version: '6.151', releasedAt: '2026-12-12' }, { version: '6.150', releasedAt: '2026-12-11' }];
    expect(hasUnseenRelease(rows, '')).toBe(true);
    expect(hasUnseenRelease(rows, '6.150')).toBe(true);
    expect(hasUnseenRelease(rows, '6.151')).toBe(false);
    expect(hasUnseenRelease(rows, '6.200')).toBe(false);
    expect(hasUnseenRelease([], '')).toBe(false); // empty table: no dot
  });
  it('a new release row lights the dot until About is opened, then it clears', async () => {
    setWhatsNewSeen('6.150');
    expect(hasUnseenRelease([{ version: '6.151', releasedAt: '2026-12-12' }], getWhatsNewSeen())).toBe(true);
    const onSeen = vi.fn((v) => setWhatsNewSeen(v));
    await renderAbout(propsFor('gm', false, { onSeen }));
    expect(onSeen).toHaveBeenCalledWith('6.151'); // newest the viewer may read (the admin-only 6.152 is hidden)
    expect(window.localStorage.getItem(WHATS_NEW_SEEN_KEY)).toBe('6.151');
    expect(hasUnseenRelease([{ version: '6.151', releasedAt: '2026-12-12' }], getWhatsNewSeen())).toBe(false);
  });

  // The real sidebar: dot present only when the prop says so; collapsed section header carries it too.
  global.performance = global.performance || { now: () => 0 };
  async function sidebarHtml(whatsNewDot, navStyle = 'classic') {
    const { AppSidebar } = await import('../app/shell.js');
    return ReactDOMServer.renderToStaticMarkup(React.createElement(AppSidebar, {
      view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: {},
      settings: { districtName: 'T', navStyle }, onOpenModal: () => {}, onLoadFiles: () => {},
      loadMsg: '', perm: () => true, betaMode: false, panelVis: {}, initialCollapsed: false, canSeeDevDetail: true, whatsNewDot,
    }));
  }
  it('About nav entry shows the dot only when whatsNewDot is true', async () => {
    const on = await sidebarHtml(true);
    const off = await sidebarHtml(false);
    expect(on).toContain('data-testid="nav-dot"');
    expect(off).not.toContain('data-testid="nav-dot"');
    // the dot sits inside the About row
    const aboutRow = on.slice(on.indexOf('>About<') - 600, on.indexOf('>About<') + 400);
    expect(aboutRow).toContain('nav-dot');
  });
  it('v2 nav: a collapsed section header carries the dot too', async () => {
    const on = await sidebarHtml(true, 'v2');
    expect(on).toContain('nav-section-dot');
    expect(await sidebarHtml(false, 'v2')).not.toContain('nav-section-dot');
  });
});

describe('the hidden route to the full About (App.js wiring)', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
  it('the full gate is exactly the changelog gate, for admin / owner / developer', () => {
    expect(canViewTechnicalChangelog({ role: 'admin' })).toBe(true);
    expect(canViewTechnicalChangelog({ role: 'owner' })).toBe(true);
    expect(canViewTechnicalChangelog({ role: 'gm', isDeveloper: true })).toBe(true);
    for (const r of ['gm', 'vp', 'do', 'om', 'area_supervisor', 'manager', 'sm_am_dm', 'office_staff', undefined])
      expect(canViewTechnicalChangelog({ role: r, isDeveloper: false }), String(r)).toBe(false);
    expect(app).toMatch(/const canOpenFullAbout = canViewTechnicalChangelog\(\{ role: effectiveRole, isDeveloper: isDeveloper && !\(canViewAsRole && viewAsRole\) \}\)/);
  });
  it('setShowAbout(true) exists once, inside openFullAbout, behind the gate', () => {
    expect(app.match(/setShowAbout\(true\)/g).length).toBe(1);
    expect(app).toMatch(/const openFullAbout = \(\) => \{ if \(!canOpenFullAbout\) return; setShowAboutShort\(false\); setShowAbout\(true\); \};/);
  });
  it('sidebar / search / direct onOpenModal("about") opens the SHORT page, never the full one', () => {
    expect(app).toMatch(/if\(modal==='about'\)\s+openAboutShort\(\);/);
    expect(app).not.toMatch(/modal==='about'\)\s+setShowAbout/);
    expect(app.match(/modal==='about'/g).length).toBe(1); // a single open path
  });
  it('the full modal also re-checks the gate at render, so even a stray showAbout=true shows nothing', () => {
    expect(app).toMatch(/showAbout&&canOpenFullAbout&&h\(ModalShell/);
    expect(app).toContain("'About Meridian (full) · v'+MERIDIAN_VERSION");
  });
  it('the full About content is still there (stats row, ChangelogPanel, architecture lines)', () => {
    for (const s of ["'Rows Loaded'", "'Correlation Rules'", 'h(ChangelogPanel,', '⚡ Architecture:', '📊 Data sources:', '🔒 Cloud-first'])
      expect(app).toContain(s);
  });
  it('the short About chunk and the loader never import the technical changelog', () => {
    for (const f of ['../app/about-panel.js', '../lib/release-notes.js']) {
      const src = fs.readFileSync(path.resolve(__dirname, f), 'utf8');
      const imports = src.split('\n').filter(l => /^\s*(import\b|.*\bimport\()/.test(l)).join('\n');
      expect(imports).not.toMatch(/app-changelog|changelog-panel|\/changelog\//);
    }
    expect(app).toMatch(/const AboutPanel = lazyPanel\(\(\) => import\('\.\/about-panel\.js'\)/);
  });
});

describe('DDL and house style', () => {
  const sql = fs.readFileSync(path.resolve(__dirname, '../../supabase/schema-meridian-release-notes-2026-12-17.sql'), 'utf8');
  it('table shape, RLS and write lockdown', () => {
    for (const s of ['id            text        primary key', "check (kind in ('release', 'month'))", "check (audience in ('all', 'managers', 'admin'))",
      'check (char_length(headline) <= 100)', 'array_length(items, 1) between 1 and 6', 'char_length(i) > 160', "default 'all'",
      'enable row level security', 'revoke all on public.meridian_release_notes from anon',
      'revoke insert, update, delete, truncate, references, trigger on public.meridian_release_notes from authenticated'])
      expect(sql, s).toContain(s);
    expect(sql).not.toMatch(/create policy[^;]*for\s+(insert|update|delete|all)/i);
    expect(sql).toMatch(/audience = 'admin'\s+and get_my_role\(\) in \('admin', 'owner'\)/);
    expect(sql).toMatch(/audience = 'managers' and get_my_role\(\) in \('admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm'\)/);
  });
  it('no typed-in colors in the new files', () => {
    for (const f of ['../app/about-panel.js', '../lib/release-notes.js']) {
      const src = fs.readFileSync(path.resolve(__dirname, f), 'utf8');
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
    const shell = fs.readFileSync(path.resolve(__dirname, '../app/shell.js'), 'utf8');
    const dotLines = shell.split('\n').filter(l => /nav-dot|nav-section-dot/.test(l) || /Unread dot/.test(l));
    for (const l of dotLines) expect(l).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });
});
