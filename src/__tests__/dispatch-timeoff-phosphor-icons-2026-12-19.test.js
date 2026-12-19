// @vitest-environment happy-dom
// @ts-nocheck
// Phosphor icon set on the Time Off surfaces (owner decision 2026-12-17: Phosphor, Lucide fallback;
// relayed on The Pass: "add in the new icons too, just so it is live for the Time Off piece").
// Proves (a) the shared renderer, (b) the Time Off screens actually render the icons through the real
// components, (c) none of the replaced emoji/glyph icons are left in Time Off's source, (d) icon-only
// buttons have accessible names, (e) no hardcoded white-alpha colours were introduced.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import ReactDOMServer from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  supabase: { auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) }, from: vi.fn() },
  loadTimeOffApprovalRouting: vi.fn().mockResolvedValue([]),
  loadTimeOffEligibleProfiles: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeRoster: vi.fn().mockResolvedValue([]),
  loadLifelenzEmployeeContact: vi.fn().mockResolvedValue([]),
  loadStaffAssignments: vi.fn().mockResolvedValue([]),
  decideTimeOffRequest: vi.fn().mockResolvedValue({ error: null }),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }),
  loadUserSetting: vi.fn().mockResolvedValue(null),
  saveUserSetting: vi.fn().mockResolvedValue(undefined),
  saveFeatureRequest: vi.fn().mockResolvedValue({}),
}));
vi.mock('../utils/report-export.js', () => ({ exportReportCSV: vi.fn(), exportReportPDF: vi.fn(), printReportHTML: vi.fn() }));

import { Ph, phLabel, PH_SIZE } from '../components/Ph.js';
import { PH_CORE } from '../components/ph-core-icons.js';
import { PH_TIMEOFF } from '../views/time-off-icons.js';
import { IconButton } from '../components/PersonBadge.js';
import { ModalShell } from '../components/ModalShell.js';
import { MinimalTimeOffShell } from '../app/shell-minimal.js';
import { TimeOffBrandMark, AdminReportsTab, TeamCalendarTab, TimeOffHelpModal } from '../views/time-off.js';

const h = React.createElement;
const root = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { createRoot(container).render(el); });
  return container;
}
const icons = (c) => [...c.querySelectorAll('svg[data-ph]')].map(n => n.getAttribute('data-ph'));

describe('Ph renderer', () => {
  it('is decorative (aria-hidden) by default, role=img only when given a label, one size scale, currentColor', () => {
    const dec = ReactDOMServer.renderToStaticMarkup(h(Ph, { name: 'bell' }));
    expect(dec).toContain('aria-hidden="true"');
    expect(dec).toContain('fill="currentColor"');
    expect(dec).toContain(`width="${PH_SIZE.sm}"`);
    const lab = ReactDOMServer.renderToStaticMarkup(h(Ph, { name: 'bell', size: 'lg', label: 'Alerts' }));
    expect(lab).toContain('role="img"');
    expect(lab).toContain('aria-label="Alerts"');
    expect(lab).toContain(`width="${PH_SIZE.lg}"`);
    expect(PH_SIZE).toEqual({ sm: 14, md: 16, lg: 20 });
  });
  it('renders nothing for an unknown icon instead of crashing', () => {
    expect(ReactDOMServer.renderToStaticMarkup(h(Ph, { name: 'nope' }))).toBe('');
  });
  it('every shipped icon has real path data and no hardcoded colours', () => {
    const all = { ...PH_CORE, ...PH_TIMEOFF };
    expect(Object.keys(all).length).toBe(20);
    for (const [k, v] of Object.entries(all)) {
      expect(v, k).toContain('<path');
      expect(v, k).not.toMatch(/#[0-9a-f]{3,6}|rgba?\(/i);
    }
  });
  it('phLabel puts the icon after the text when trailing', () => {
    const html = ReactDOMServer.renderToStaticMarkup(phLabel('arrow-right', 'Review', { trailing: true }));
    expect(html.indexOf('Review')).toBeLessThan(html.indexOf('<svg'));
  });
});

describe('Time Off shell and screens render Phosphor icons', () => {
  it('minimal shell: calendar tile + bell are Phosphor, bell and avatar have accessible names', () => {
    const html = ReactDOMServer.renderToStaticMarkup(h(MinimalTimeOffShell, { perm: () => false, seesPanel: () => false, onOpenModal: () => {} }, 'x'));
    expect(html).toContain('data-ph="calendar-check"');
    expect(html).toContain('data-ph="bell"');
    expect(html).toContain('aria-label="Notifications"');
    expect(html).toContain('aria-label="Account"');
    expect(html).not.toMatch(/🔔|📅/);
  });
  it('brand mark uses the Phosphor calendar', async () => {
    const c = await mount(h(TimeOffBrandMark));
    expect(icons(c)).toEqual(['calendar-check']);
  });
  it('Reports tab export buttons carry a download icon and no leftover glyph', async () => {
    const year = new Date().getFullYear();
    const c = await mount(h(AdminReportsTab, {
      balances: [{ personId: 'p1', loc: '3708', bucket: 'vacation', year, grantedDays: 10, carriedInDays: 0, adjustedDays: 0, usedDays: 2 }],
      policies: { carryoverRule: 'use_it_or_lose_it' }, roster: [{ key: 'p1', personId: 'p1', name: 'Alex Rivera', role: 'gm', loc: '3708' }], profilesById: {},
    }));
    const pdf = [...c.querySelectorAll('button')].find(b => b.textContent === 'PDF');
    expect(pdf.querySelector('svg[data-ph="download-simple"]')).toBeTruthy();
    expect(c.textContent).not.toMatch(/⬇|🖨|🖶/);
  });
  it('Team Calendar month navigation uses caret icons and keeps its aria-labels', async () => {
    const c = await mount(h(TeamCalendarTab, { me: { id: 'm1', role: 'gm' }, requests: [], blackouts: [], profilesById: {}, onOpenPerson: () => {}, onDecided: () => {} }));
    const prev = c.querySelector('button[aria-label="Previous month"]');
    const next = c.querySelector('button[aria-label="Next month"]');
    expect(prev.querySelector('svg[data-ph="caret-left"]')).toBeTruthy();
    expect(next.querySelector('svg[data-ph="caret-right"]')).toBeTruthy();
    expect(c.textContent).not.toMatch(/[←→]/);
  });
  it('Help modal: Phosphor close button (still labelled Close) and tab icons instead of emoji', async () => {
    const c = await mount(h(TimeOffHelpModal, { me: { id: 'u1', name: 'A' }, onClose: () => {} }));
    const close = c.querySelector('button[aria-label="Close"]');
    expect(close.querySelector('svg[data-ph="x"]')).toBeTruthy();
    expect(close.textContent).toBe('');
    expect(icons(c)).toEqual(expect.arrayContaining(['book-open', 'envelope-simple']));
    expect(c.textContent).not.toMatch(/📖|✉|✕/);
  });
});

describe('shared components keep their defaults for every other caller', () => {
  it('ModalShell still shows the text close glyph unless a closeIcon is passed', () => {
    const plain = ReactDOMServer.renderToStaticMarkup(h(ModalShell, { title: 'T', onClose: () => {} }, 'b'));
    expect(plain).toContain('✕');
    const custom = ReactDOMServer.renderToStaticMarkup(h(ModalShell, { title: 'T', onClose: () => {}, closeIcon: h(Ph, { name: 'x' }) }, 'b'));
    expect(custom).not.toContain('✕');
    expect(custom).toContain('data-ph="x"');
  });
  it('IconButton: default glyphs unchanged, glyph prop swaps in an icon, and it always has an aria-label', () => {
    const def = ReactDOMServer.renderToStaticMarkup(h(IconButton, { kind: 'check', title: 'Approve' }));
    expect(def).toContain('✓');
    expect(def).toContain('aria-label="Approve"');
    const ph = ReactDOMServer.renderToStaticMarkup(h(IconButton, { kind: 'x', title: 'Deny', glyph: h(Ph, { name: 'x' }) }));
    expect(ph).toContain('data-ph="x"');
    expect(ph).not.toContain('✕');
  });
});

describe('no leftover emoji/glyph icons in Time Off source (non-comment lines)', () => {
  const REPLACED = /[⬇🖨🖶📥🔗📖✉🧪◉◎⚠✓▲▼▾▸↺×🔔📅🧩]|\u2190|\u2192(?!\s*\$\{)/u;
  // Text arrows inside copy that describes a transition ("Granted → 5", "a → b") are data, not icons.
  const COPY_ARROW = /(\$\{[^}]*\}\s*→\s*\$\{|' → '|\.join\(' → '\)|→ (May|\$\{)|\(Memorial Day|Admin > Users > 🧩 Panel Access)/; // last: quotes the full app's own button label (admin.js, out of scope)
  for (const f of ['views/time-off.js', 'app/shell-minimal.js', 'features/time-off-announcement-gate.js']) {
    it(f, () => {
      const bad = read(f).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !l.trim().startsWith('//') && REPLACED.test(l) && !COPY_ARROW.test(l));
      expect(bad.map(([n, l]) => `${n}: ${l.trim().slice(0, 90)}`)).toEqual([]);
    });
  }
  it('every IconButton / ModalShell call in time-off.js goes through the Phosphor wrappers', () => {
    const s = read('views/time-off.js');
    expect((s.match(/h\(IconButton,/g) || []).length).toBe(1); // the ToIconButton wrapper itself
    expect((s.match(/h\(ModalShell,/g) || []).length).toBe(1); // the ToModal wrapper itself
  });
  it('the full-app nav entry for Time Off resolves to the Phosphor calendar via navIcon', () => {
    const s = read('app/shell.js');
    expect(s).toMatch(/navIcon = \(p\) => p\.id === 'time-off'/);
    expect(s).not.toMatch(/navItem\(p\.label, p\.icon,/);
  });
  it('introduces no hardcoded white-alpha colours', () => {
    for (const f of ['components/Ph.js', 'components/ph-core-icons.js', 'views/time-off-icons.js']) {
      expect(read(f)).not.toMatch(/rgba\(\s*255\s*,\s*255\s*,\s*255/);
    }
  });
});
