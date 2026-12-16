// @vitest-environment happy-dom
// @ts-nocheck
// "Third check" card 10 (2026-12-15): developer details shown to everyone -- the sidebar
// footer's "Very slow load" / "v6.146" with a "Startup load 105.6s · thresholds ..." tooltip, the
// red DATA INCOMPLETE banner naming a raw table ("squadle_checklist_records"), and a bell badge
// of "99+" over a nearly-empty list. Expected: admin-only; the bell counts real unread.
//
// HOW THE GM VIEW IS TESTED: the real exported AppSidebar / AppTopbar / NotificationBell are
// mounted, fed the SAME flag App.js feeds them -- canSeeDevDetail() (src/lib/dev-detail.js)
// evaluated for a REAL role id ('gm', 'admin', ...) -- so a revert of either the gate or its
// wiring into the component fails. The role -> flag step uses the app's real permission engine
// (permissions.js canSeePipelineDetail), not a hand-set boolean.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const mockState = { summary: null };
vi.mock('../utils/load-trace.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, getQuietSummary: () => mockState.summary, onQuietTrace: () => () => {} };
});

// ---- supabase mock for the bell: an in-memory app_notifications / eom table ----------------
const db = { eom: [], app: [] };
vi.mock('../lib/supabase.js', async () => {
  const { countVisibleUnread, isNotificationForUser } = await import('../engine/app-notifications.js');
  return {
    supabase: null,
    loadEomCountNotifications: async ({ limit = 20 } = {}) => db.eom.slice(0, limit),
    countUnreadEomCountNotifications: async () => db.eom.filter(r => !r.read_at).length,
    markEomCountNotificationRead: async id => { const r = db.eom.find(x => x.id === id); if (r) r.read_at = 'now'; return { saved: 1 }; },
    dismissEomCountNotification: async () => ({ saved: 1 }),
    loadAppNotifications: async ({ limit = 20, forUserId = null } = {}) => {
      const rows = db.app.slice(0, limit);
      return forUserId ? rows.filter(r => isNotificationForUser(r, forUserId)) : rows;
    },
    // Same contract as the real countUnreadAppNotifications (see its own test): rows -> the
    // shared countVisibleUnread() with the caller's predicate.
    countUnreadAppNotifications: async (forUserId = null, { isVisible = null } = {}) =>
      countVisibleUnread(db.app, { forUserId, isVisible }),
    markAppNotificationRead: async id => { const r = db.app.find(x => x.id === id); if (r) r.read_at = 'now'; return { saved: 1 }; },
    dismissAppNotification: async () => ({ saved: 1 }),
    checkSupabaseConnectivity: async () => ({ ok: true }),
    loadTimeOffLastLogins: async () => ({}),
  };
});

const { AppSidebar, AppTopbar, NotificationBell } = await import('../app/shell.js');
const { canSeeDevDetail, redactDataError, REDACTED_SOURCE_LABEL } = await import('../lib/dev-detail.js');
const { PANEL_BY_ID } = await import('../app/panel-registry.js');
const { canSeePanel, DEFAULT_ROLES } = await import('../engine/permissions.js');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
global.performance = global.performance || { now: () => 0 };

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = undefined;
  mockState.summary = null;
  vi.restoreAllMocks();
});
beforeEach(() => { window.__MERIDIAN_VERSION__ = '6.146'; });

function mountNode(node) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}
const sidebar = (o = {}) => mountNode(React.createElement(AppSidebar, {
  view: 'command', setView: () => {}, selStore: 'X', stores: [], ds: { loaded: true },
  settings: { districtName: 'Test' }, onOpenModal: () => {}, onLoadFiles: () => {},
  loadMsg: '', perm: () => true, betaMode: false, panelVis: {}, initialCollapsed: false, ...o,
}));
const topbar = (o = {}) => mountNode(React.createElement(AppTopbar, {
  view: 'command', selStore: null, stores: [], ds: {}, settings: {}, dateRange: null,
  onDateChange: () => {}, locScope: 'all', onScopeChange: () => {}, onOpenModal: () => {},
  onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
  setView: () => {}, sessionBanner: null, onClearSession: () => {}, userRole: 'admin',
  onOpenAdmin: null, perm: () => true, betaMode: false, onToggleBeta: () => {}, canViewAsRole: false, ...o,
}));
const footerText = () => container.querySelector('div').lastElementChild.textContent;
const footerTitle = () => container.querySelector('div').lastElementChild.getAttribute('title');

describe('canSeeDevDetail -- who may see engineering diagnostics', () => {
  it('admin and owner: yes; every other built-in role: no (is_developer unset)', () => {
    for (const role of DEFAULT_ROLES) {
      const expected = role.id === 'admin' || role.id === 'owner';
      expect(canSeeDevDetail({ userRole: role.id, isDeveloper: false }), role.id).toBe(expected);
    }
  });
  it('profiles.is_developer opens it for a non-admin role', () => {
    expect(canSeeDevDetail({ userRole: 'gm', isDeveloper: true })).toBe(true);
  });
  it('View-as sandbox: an admin previewing GM sees the GM view -- neither the real role nor is_developer leaks through', () => {
    expect(canSeeDevDetail({ userRole: 'admin', isDeveloper: true, viewAsRole: 'gm', effectiveRole: 'gm' })).toBe(false);
    expect(canSeeDevDetail({ userRole: 'admin', isDeveloper: true, viewAsRole: null, effectiveRole: 'admin' })).toBe(true);
  });
});

describe('role not yet resolved (App.js starts userRole at the local-dev "admin" placeholder)', () => {
  const slow = { n: 20, wall: 105600, sum: 105600, busy: 105600, idle: 0, ratio: 1 };
  // Exactly what App.js evaluates before the profile fetch lands: role 'admin' (placeholder),
  // identityResolved false.
  const unresolved = canSeeDevDetail({ userRole: 'admin', isDeveloper: false, identityResolved: false });

  it('the flag fails closed, even for the placeholder admin and even with is_developer', () => {
    expect(unresolved).toBe(false);
    expect(canSeeDevDetail({ userRole: 'admin', isDeveloper: true, identityResolved: false })).toBe(false);
    expect(canSeeDevDetail({ userRole: 'admin', isDeveloper: false, identityResolved: true })).toBe(true);
  });
  it('footer: no version, no "Very slow load", no startup tooltip', () => {
    mockState.summary = slow;
    sidebar({ canSeeDevDetail: unresolved });
    expect(footerText()).not.toMatch(/v\d|slow/i);
    expect(container.innerHTML).not.toContain('Startup load');
  });
  it('banner: no table name in text or title', () => {
    topbar({ userRole: 'admin', canSeeDevDetail: unresolved });
    act(() => { window.dispatchEvent(new CustomEvent('mf:data-error', { detail: { label: 'squadle_checklist_records', failed: 3, total: 3, detail: 'statement timeout' } })); });
    expect(container.textContent).toContain('DATA INCOMPLETE');
    expect(container.innerHTML).not.toContain('squadle_checklist_records');
  });
  it('App.js feeds identityResolved into the gate (revert of the wiring fails this)', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const src = fs.readFileSync(path.join(process.cwd(), 'src/app/App.js'), 'utf8');
    expect(src).toMatch(/canSeeDevDetailFor\(\{[^}]*identityResolved[^}]*\}\)/);
  });
});

describe('sidebar footer (load timer + version + tooltip)', () => {
  const slow = { n: 20, wall: 105600, sum: 105600, busy: 105600, idle: 0, ratio: 1 };

  it('GM: only "Data loaded" -- no "Very slow load", no version, no startup-load tooltip, no thresholds', () => {
    mockState.summary = slow;
    sidebar({ canSeeDevDetail: canSeeDevDetail({ userRole: 'gm', isDeveloper: false }) });
    expect(footerText()).toContain('Data loaded');
    expect(footerText()).not.toMatch(/slow/i);
    expect(footerText()).not.toContain('6.146');
    expect(footerText()).not.toMatch(/v\d/);
    expect(footerTitle()).toBe('Data loaded');
    expect(container.innerHTML).not.toContain('Startup load');
    expect(container.innerHTML).not.toContain('thresholds');
  });

  it('GM with no data loaded still just says "No data" (and no version)', () => {
    sidebar({ ds: {}, canSeeDevDetail: false });
    expect(footerText()).toContain('No data');
    expect(footerText()).not.toContain('6.146');
  });

  it('admin: "Very slow load", the version and the startup-load tooltip are all shown', () => {
    mockState.summary = slow;
    sidebar({ canSeeDevDetail: canSeeDevDetail({ userRole: 'admin', isDeveloper: false }) });
    expect(footerText()).toContain('Very slow load');
    expect(footerText()).toContain('v6.146');
    expect(footerTitle()).toContain('Startup load 105.6s');
    expect(footerTitle()).toContain('thresholds');
  });

  it('a caller that omits the prop fails CLOSED (no diagnostics)', () => {
    mockState.summary = slow;
    sidebar();
    expect(footerText()).not.toContain('6.146');
    expect(footerText()).not.toMatch(/slow/i);
  });
});

describe('DATA INCOMPLETE banner -- raw table names', () => {
  const fire = () => act(() => {
    window.dispatchEvent(new CustomEvent('mf:data-error', { detail: { label: 'squadle_checklist_records', failed: 3, total: 3, detail: 'statement timeout' } }));
  });

  it('GM: the banner still says something failed to load, but never names the table (text or hover title)', () => {
    topbar({ userRole: 'gm', canSeeDevDetail: false });
    fire();
    expect(container.textContent).toContain('DATA INCOMPLETE');
    // Merged with main's card-9 wording (2026-12-16): the sentence is plain-language for everyone;
    // the raw table name + detail live only in the hover title, which is what redaction guards.
    expect(container.textContent).toContain("didn't load");
    expect(container.innerHTML).not.toContain('squadle_checklist_records');
    expect(container.innerHTML).not.toContain('statement timeout');
  });

  it('admin: the table name is shown (hover title), as before', () => {
    topbar({ userRole: 'admin', canSeeDevDetail: true });
    fire();
    expect(container.innerHTML).toContain('squadle_checklist_records');
  });

  // Errors fire during startup, possibly before the profile/role resolves (userRole defaults to
  // 'admin' until it does), and the View-as sandbox can change the role afterwards -- so the
  // redaction must follow the CURRENT flag at render time, not whatever it was when the event arrived.
  it('an error that arrived while the viewer still looked like an admin is redacted once the role resolves to GM (and the reverse)', () => {
    const props = { userRole: 'admin', canSeeDevDetail: true };
    topbar(props);
    fire();
    expect(container.innerHTML).toContain('squadle_checklist_records');
    act(() => root.render(React.createElement(AppTopbar, {
      view: 'command', selStore: null, stores: [], ds: {}, settings: {}, dateRange: null,
      onDateChange: () => {}, locScope: 'all', onScopeChange: () => {}, onOpenModal: () => {},
      onLoadFiles: () => {}, onSaveSession: () => {}, onRestoreSession: () => {}, loadMsg: '',
      setView: () => {}, sessionBanner: null, onClearSession: () => {}, userRole: 'gm',
      onOpenAdmin: null, perm: () => true, betaMode: false, onToggleBeta: () => {}, canViewAsRole: false,
      canSeeDevDetail: false,
    })));
    expect(container.innerHTML).not.toContain('squadle_checklist_records');
    expect(container.textContent).toContain("didn't load");
  });

  it('redactDataError: pure pass-through for admin, label+detail stripped for everyone else', () => {
    const e = { label: 'qsr_labor_summary', failed: 1, total: 2, detail: 'x' };
    expect(redactDataError(e, true)).toBe(e);
    expect(redactDataError(e, false)).toEqual({ label: REDACTED_SOURCE_LABEL, failed: 1, total: 2, detail: '' });
  });
});

describe('notification bell -- the number is the unread items', () => {
  const now = Date.now();
  const eom = (id, read) => ({ id, loc: '3708', period: '2026-12', trigger_kind: 'food_condiment', class_statuses: {}, uncounted_items: { items: [] }, kb_links: [], created_at: new Date(now - id * 1000).toISOString(), read_at: read ? 'x' : null });
  const gen = (id, o = {}) => ({ id: 'g' + id, type: o.type || 'forecast-drift', title: 'T' + id, detail: '', severity: 'info', link: o.link === undefined ? 'projections' : o.link, created_at: new Date(now - id * 1000).toISOString(), read_at: o.read ? 'x' : null, target_user_ids: o.target || null });

  async function mountBell(props) {
    await act(async () => { mountNode(React.createElement(NotificationBell, { onOpenModal: () => {}, ...props })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }
  const badge = () => { const b = container.querySelector('button'); const m = b.textContent.replace('🔔', '').trim(); return m === '' ? 0 : m; };

  it('the exact reported shape: 90 unread EOM + 24 generic no longer collapses to a blind "99+" over a 20-row list -- the open list holds every unread item and the badge equals them', async () => {
    db.eom = Array.from({ length: 90 }, (_, i) => eom(i + 1, false));
    db.app = Array.from({ length: 9 }, (_, i) => gen(i + 1));
    await mountBell({ seesPanel: () => true });
    expect(badge()).toBe('99'); // 90 + 9 = 99 exactly
    await act(async () => { container.querySelector('button').click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(document.body.querySelectorAll('[data-notif-row]').length).toBe(99); // 90 EOM + 9 generic, every unread item listed
    expect(badge()).toBe('99');
  });

  it('GM: unread rows deep-linking into panels the role cannot open are NOT counted (they are not shown either)', async () => {
    db.eom = [];
    // The REAL seesPanel for the gm role: Curated Home is visible to a GM, SAGE (admin/owner only,
    // perm analytics.sageBeta) is not.
    const gmSees = panel => canSeePanel(panel, { roleId: 'gm', roles: DEFAULT_ROLES, globalList: [] });
    const visible = gen(1, { link: 'curated-home' });
    const hidden = gen(2, { link: 'sage' });
    expect(gmSees(PANEL_BY_ID['curated-home'])).toBe(true);
    expect(gmSees(PANEL_BY_ID['sage'])).toBe(false);
    db.app = [visible, hidden];
    await mountBell({ seesPanel: gmSees });
    expect(badge()).toBe('1'); // before: 2 (the hidden row inflated it)
    await act(async () => { container.querySelector('button').click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(document.body.textContent).toContain('T1');
    expect(document.body.textContent).not.toContain('T2');
    expect(badge()).toBe('1');
  });

  it('opening an unread item lowers the number by exactly one (and read items never counted)', async () => {
    db.eom = [eom(1, false), eom(2, true), eom(3, false)];
    db.app = [gen(1, { read: true })];
    await mountBell({ seesPanel: () => true });
    expect(badge()).toBe('2');
    await act(async () => { container.querySelector('button').click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(badge()).toBe('2');
    await act(async () => { document.body.querySelector('[data-notif-row="1"]').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(badge()).toBe('1');
  });
});
