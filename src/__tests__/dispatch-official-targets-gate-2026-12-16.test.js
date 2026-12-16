// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900010, "Only Fletcher changes official targets" -- owner decision 2026-12-16:
// official targets (Smart Targets Apply as Official, the monthly upload, the yearly upload, and the
// in-app editors) are for role admin/owner plus anyone an admin/owner explicitly assigned. VP/DO and
// every other role are refused unless assigned. These tests go through the REAL SmartTargetsPanel
// render, the REAL applyOfficialTargets and the REAL mergeDS upload path (only the Supabase client
// is faked), so reverting the wiring -- not just the gate function -- fails them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import * as XLSX from 'xlsx';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const _upserts = []; // every monthly_targets / yearly_targets upsert payload (table, rows)
let _mtRows = [];
let _upsertErrors = []; // queued errors, one per upsert call    // what monthly_targets selects return

vi.hoisted(() => { vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key'); });
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => ({
      select: () => {
        const chain = { eq: () => chain, in: () => chain, order: () => chain, then: (res) => res({ data: table === 'monthly_targets' ? _mtRows : table === 'profiles' ? [{ id: 'u', name: 'Fletcher Reaves', email: null }] : [], error: null }) };
        return chain;
      },
      upsert: (rows) => { _upserts.push({ table, rows }); return Promise.resolve({ error: _upsertErrors.shift() || null }); },
    }),
  }),
}));
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadDailySales: vi.fn(), loadGlimpse: vi.fn(), loadQsrFob: vi.fn(), loadQsrActSummary: vi.fn(),
    loadSmartTargetAdjustments: vi.fn(), saveSmartTargetAdjustment: vi.fn(),
  };
});

import { loadDailySales, loadQsrFob, loadSmartTargetAdjustments, applyOfficialTargets, APPLY_OFFICIAL_COLS, saveMonthlyTargets } from '../lib/supabase.js';
import { SmartTargetsPanel, METRICS } from '../views/smart-targets.js';
import { canEditOfficialTargets, targetsUploadRefusalEntry, OFFICIAL_TARGETS_PANEL, OFFICIAL_TARGETS_ASSIGNER_ROLES } from '../engine/panel-ownership.js';
import { ensureParsersXLSXReady } from '../parsers/index.js';
import { mergeDS, buildDS } from '../engine/pipeline.js';
import { takeAllStagedTargetsUploads } from '../engine/targets-upload-preview.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
await ensureParsersXLSXReady();

const grant = (user_id, over = {}) => ({ panel_id: OFFICIAL_TARGETS_PANEL, user_id, revoked_at: null, ...over });

describe('canEditOfficialTargets -- the one shared gate (designated person only)', () => {
  it('NO role passes by itself: not owner, not admin, not anyone', () => {
    for (const r of ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff', 'developer', '', undefined, null, 'nonsense'])
      expect(canEditOfficialTargets(r, [], 'u1')).toBe(false);
    expect(canEditOfficialTargets('owner', null, null)).toBe(false);
  });
  it('a designated user passes whatever their role; revoked, other-user and other-zone grants do not', () => {
    for (const r of ['do', 'gm', 'owner', 'admin', 'vp']) expect(canEditOfficialTargets(r, [grant('u1')], 'u1')).toBe(true);
    expect(canEditOfficialTargets('do', [grant('u1', { revoked_at: '2026-12-01T00:00:00Z' })], 'u1')).toBe(false);
    expect(canEditOfficialTargets('do', [grant('u2')], 'u1')).toBe(false);
    expect(canEditOfficialTargets('do', [{ panel_id: 'projections', user_id: 'u1', revoked_at: null }], 'u1')).toBe(false);
    expect(canEditOfficialTargets('do', [grant('u1')], null)).toBe(false);
  });
  it('only role admin may assign (the tab and RLS use this list)', () => {
    expect(OFFICIAL_TARGETS_ASSIGNER_ROLES).toEqual(['admin']);
  });
});

// ── real SmartTargetsPanel render ────────────────────────────────────────────────────────────
const recent = n => new Date(Date.now() - n * 864e5);
function salesRows() {
  const rows = [];
  for (let n = 3; n <= 100; n += 3) { rows.push({ loc: '3708', date: recent(n), sales: 3000 }); rows.push({ loc: '5183', date: recent(n), sales: 6500 }); }
  return rows;
}
const NOOP = () => {};
const flush = () => new Promise(r => setTimeout(r, 0));

describe('SmartTargetsPanel + applyOfficialTargets (real code, fake Supabase client)', () => {
  let container, root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T15:00:00Z')); // planning month = January 2027
    _upserts.length = 0; _mtRows = [];
    loadDailySales.mockResolvedValue(salesRows());
    loadQsrFob.mockResolvedValue([]);
    loadSmartTargetAdjustments.mockResolvedValue({});
    window.confirm = () => true;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

  const mount = async (role, grants, userId) => {
    const canEditTargets = canEditOfficialTargets(role, grants, userId); // exactly what App.js computes
    await act(async () => {
      root.render(React.createElement(SmartTargetsPanel, { ds: {}, stores: [{ loc: '3708' }, { loc: '5183' }], settings: {}, onClose: NOOP, embedded: true,
        canEditTargets, canOwnProjections: true /* a DO/VP still owns Projections -- must not leak into targets */, userId, userName: 'Fletcher Reaves' }));
      await flush();
    });
  };
  const bulkBtn = () => [...container.querySelectorAll('button')].find(b => b.textContent.includes('Apply as Official'));
  const rowBtns = () => [...container.querySelectorAll('button')].filter(b => b.textContent.includes('→ Official'));
  const applyTh = () => [...container.querySelectorAll('th')].find(t => t.textContent.trim() === 'Apply');

  it('DONE-1: a DO with no assignment sees no Apply (bulk, per-store, column) -- even though canOwnProjections is true', async () => {
    await mount('do', [], 'u-do');
    expect(container.querySelectorAll('tbody tr').length).toBe(2); // panel really rendered
    expect(bulkBtn()).toBeFalsy(); expect(rowBtns().length).toBe(0); expect(applyTh()).toBeFalsy();
  });
  it('DONE-1: a VP with no assignment sees no Apply', async () => {
    await mount('vp', [], 'u-vp');
    expect(container.querySelectorAll('tbody tr').length).toBe(2);
    expect(bulkBtn()).toBeFalsy(); expect(rowBtns().length).toBe(0);
  });
  it('an owner and an admin with no designation see no Apply either', async () => {
    await mount('owner', [], 'u-owner');
    expect(bulkBtn()).toBeFalsy(); expect(rowBtns().length).toBe(0);
    act(() => { root.unmount(); }); container.remove();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await mount('admin', [], 'u-admin');
    expect(container.querySelectorAll('tbody tr').length).toBe(2);
    expect(bulkBtn()).toBeFalsy(); expect(rowBtns().length).toBe(0);
  });
  it('DONE-1: the action is refused if called anyway (no actor, canEdit:false) and nothing is written', async () => {
    const entries = [{ loc: '3708', val: 123 }];
    for (const actor of [undefined, null, {}, { canEdit: false }, { canEdit: 'true' }]) {
      const res = await applyOfficialTargets(entries, 2027, 1, 'sales_proj', actor);
      expect(res.saved).toBe(0); expect(res.errors[0]).toMatch(/in charge of targets/);
    }
    expect(_upserts.length).toBe(0);
  });

  it('DONE-2: the designated person sees Apply, and DONE-3: applying January sales writes only January sales + provenance, and the screen shows the source', async () => {
    await mount('owner', [grant('u-owner')], 'u-owner');
    expect(bulkBtn()).toBeTruthy(); expect(applyTh()).toBeTruthy();
    const btns = rowBtns(); expect(btns.length).toBe(2);
    await act(async () => { btns[0].click(); await flush(); await flush(); });
    const writes = _upserts.filter(u => u.table === 'monthly_targets');
    expect(writes.length).toBe(1);
    const rows = writes[0].rows; expect(rows.length).toBe(1);
    const row = rows[0];
    expect(row.year).toBe(2027); expect(row.month).toBe(1);                       // only the month being planned
    expect(Object.keys(row).sort()).toEqual(['loc', 'month', 'sales_proj', 'source', 'updated_at', 'year']); // ONLY sales + audit source
    expect(typeof row.sales_proj).toBe('number');
    expect(row.source).toBe('smart_targets');
    // the screen shows source, who, when
    const tag = container.querySelector('[data-smart-source]');
    expect(tag).toBeTruthy();
    expect(tag.textContent).toMatch(/from Smart Targets/); expect(tag.textContent).toMatch(/Fletcher Reaves/); expect(tag.textContent).toMatch(/2026/);
  });
  it('DONE-2: a DO who is explicitly assigned sees Apply and can apply', async () => {
    await mount('do', [grant('u-do')], 'u-do');
    expect(bulkBtn()).toBeTruthy();
    await act(async () => { bulkBtn().click(); await flush(); await flush(); });
    const w = _upserts.filter(u => u.table === 'monthly_targets');
    expect(w.length).toBe(1); expect(w[0].rows.length).toBe(2);
    for (const r of w[0].rows) { expect(Object.keys(r).sort()).toEqual(['loc', 'month', 'sales_proj', 'source', 'updated_at', 'year']); expect(r.source).toBe('smart_targets'); }
  });
  it('a stored provenance renders on a fresh mount (already official from Smart Targets)', async () => {
    _mtRows = [{ loc: '3708', year: 2027, month: 1, sales_proj: 99, source: 'smart_targets', updated_by: 'u', updated_at: '2026-12-15T12:00:00Z' }];
    await mount('owner', [grant('u-owner')], 'u-owner');
    const tag = container.querySelector('[data-smart-source]');
    expect(tag && tag.textContent).toMatch(/Fletcher Reaves/);
  });
});

describe('applyOfficialTargets retry on source', () => {
  const actor = { canEdit: true, userId: 'u', label: 'L' };
  beforeEach(() => { _upserts.length = 0; _upsertErrors = []; });
  it('retries without source ONLY on the missing-column error (PGRST204 or its message)', async () => {
    _upsertErrors = [{ code: 'PGRST204', message: 'x' }];
    let r = await applyOfficialTargets([{ loc: '3708', val: 1 }], 2027, 1, 'sales_proj', actor);
    expect(r.saved).toBe(1); expect(_upserts.length).toBe(2); expect('source' in _upserts[1].rows[0]).toBe(false);
    _upserts.length = 0; _upsertErrors = [{ message: "Could not find the 'source' column of 'monthly_targets' in the schema cache" }];
    r = await applyOfficialTargets([{ loc: '3708', val: 1 }], 2027, 1, 'sales_proj', actor);
    expect(r.saved).toBe(1); expect(_upserts.length).toBe(2);
  });
  it('any other error (even one mentioning "source") surfaces with no retry', async () => {
    _upsertErrors = [{ message: 'new row violates row-level security policy; source=smart_targets' }];
    const r = await applyOfficialTargets([{ loc: '3708', val: 1 }], 2027, 1, 'sales_proj', actor);
    expect(r.saved).toBe(0); expect(r.errors[0]).toMatch(/row-level security/); expect(_upserts.length).toBe(1);
  });
});

describe('DONE-4: Apply can never write a bonus field', () => {
  it('every Smart metric\'s officialCol is on the allow-list and none is a bonus field', () => {
    for (const m of METRICS) if (m.officialCol) {
      expect(APPLY_OFFICIAL_COLS).toContain(m.officialCol);
      expect(m.officialCol).not.toMatch(/bonus/i);
    }
    for (const c of APPLY_OFFICIAL_COLS) expect(c).not.toMatch(/bonus/i);
  });
  it('applyOfficialTargets refuses a bonus column outright, even for an authorised actor', async () => {
    _upserts.length = 0;
    for (const col of ['bonus_crew_pct', 'fob_bonus_base_pct', 'tBonusLabor', 'labor_pct', 'anything_else']) {
      const res = await applyOfficialTargets([{ loc: '3708', val: 1 }], 2027, 1, col, { canEdit: true, userId: 'u', label: 'L' });
      expect(res.saved).toBe(0); expect(res.errors.length).toBe(1);
    }
    expect(_upserts.length).toBe(0);
  });
  it('refuses an unspecified month (never writes a range / the wrong month)', async () => {
    for (const [y, m] of [[2027, 13], [2027, 0], [undefined, 1], [2027, '1']]) {
      const res = await applyOfficialTargets([{ loc: '3708', val: 1 }], y, m, 'sales_proj', { canEdit: true });
      expect(res.saved).toBe(0);
    }
  });
});

// ── upload paths: real mergeDS ───────────────────────────────────────────────────────────────
const wbFromAOA = (name, aoa) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name); return wb; };
const MONTHLY_AOA = [['Restaurant', 'Base Food %', 'Crew Labor %'], ['3708 - ARDMORE-BROADWAY', '21.0%', '23.0%']];
const YEARLY_AOA = [['Restaurant', 'OEPE PACE', 'Park %'], ['3708 - ARDMORE-BROADWAY', 60, '10%']];
const tick = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

describe('monthly + yearly uploads (real mergeDS)', () => {
  beforeEach(() => { _upserts.length = 0; });
  it('DONE-1: a user who may not edit official targets has BOTH uploads refused whole -- nothing applied, nothing saved', async () => {
    for (const opts of [undefined, {}, { canEditTargets: false }, { canEditTargets: 'yes' }]) {
      const base = buildDS([]);
      const m = mergeDS(base, wbFromAOA('S', MONTHLY_AOA), 'projections', 'January 2027 - Restaurant Projections.xlsx', opts);
      expect(m._targetsUploadRefused).toMatchObject({ type: 'projections' });
      expect(Object.keys(m.monthlyTargets || {}).length).toBe(0);
      const y = mergeDS(base, wbFromAOA('Table 1', YEARLY_AOA), 'targets', 'Yearly Targets 2027.xlsx', opts);
      expect(y._targetsUploadRefused).toMatchObject({ type: 'targets' });
      expect(Object.keys(y.targets || {}).length).toBe(0);
    }
    await tick();
    expect(_upserts.length).toBe(0);
  });
  it('DONE-2: an allowed (designated) user uploads both and they reach the approval preview (saved only on approve)', async () => {
    takeAllStagedTargetsUploads();
    const m = mergeDS(buildDS([]), wbFromAOA('S', MONTHLY_AOA), 'projections', 'January 2027 - Restaurant Projections.xlsx', { canEditTargets: true });
    expect(m._targetsUploadRefused).toBeUndefined();
    const y = mergeDS(buildDS([]), wbFromAOA('Table 1', YEARLY_AOA), 'targets', 'Yearly Targets 2027.xlsx', { canEditTargets: true });
    expect(y._targetsUploadRefused).toBeUndefined();
    await tick();
    const staged = takeAllStagedTargetsUploads();
    expect(staged.map(x => x.kind).sort()).toEqual(['monthly', 'yearly']);
    expect(staged.find(x => x.kind === 'monthly')).toEqual(expect.objectContaining({ year: 2027, month: 1 }));
    expect(_upserts.filter(u => u.table === 'monthly_targets' || u.table === 'yearly_targets')).toEqual([]);
  });
  it('the real gate decides it: an admin with no designation is refused, a designated user is not', () => {
    const wb = () => wbFromAOA('S', MONTHLY_AOA);
    const f = 'January 2027 - Restaurant Projections.xlsx';
    expect(mergeDS(buildDS([]), wb(), 'projections', f, { canEditTargets: canEditOfficialTargets('admin', [], 'u') })._targetsUploadRefused).toBeTruthy();
    expect(mergeDS(buildDS([]), wb(), 'projections', f, { canEditTargets: canEditOfficialTargets('do', [grant('u')], 'u') })._targetsUploadRefused).toBeUndefined();
  });
  it('an upload or in-app edit rewrites the row as source upload (never keeps claiming Smart Targets)', async () => {
    await saveMonthlyTargets({ '3708': { tProdSales: 100 } }, 2027, 1);
    expect(_upserts.at(-1).rows[0].source).toBe('upload');
  });
});

describe('background vs manual targets upload by a non-editor', () => {
  beforeEach(() => { _upserts.length = 0; });
  it('background: nothing saved, nothing reported (no saveErr, no toast entry)', async () => {
    const ds = mergeDS(buildDS([]), wbFromAOA('S', MONTHLY_AOA), 'projections', 'January 2027 - Restaurant Projections.xlsx', { canEditTargets: false });
    expect(ds._targetsUploadRefused).toBeTruthy();
    expect(targetsUploadRefusalEntry({ background: true, name: 'a.xlsx', type: { type: 'projections' } })).toBeNull();
    await tick(); expect(_upserts.length).toBe(0);
  });
  it('manual: the refusal is still shown as a saveErr', () => {
    const e = targetsUploadRefusalEntry({ background: false, name: 'a.xlsx', type: { type: 'targets' } });
    expect(e.saveErr).toMatch(/in charge of targets/); expect(e.name).toBe('a.xlsx');
    expect(targetsUploadRefusalEntry({ name: 'a.xlsx', type: {} }).saveErr).toBeTruthy();
  });
  it('App.js routes the refusal through it with the real background flag', () => {
    const app = readFileSync(resolve(process.cwd(), 'src/app/App.js'), 'utf8');
    expect(app).toMatch(/targetsUploadRefusalEntry\(\{background:isBackground/);
  });
});

describe('wiring contract (so deleting a call site fails)', () => {
  const app = readFileSync(resolve(process.cwd(), 'src/app/App.js'), 'utf8');
  it('App.js derives canEditTargets from the shared gate and feeds the upload funnel and the Planning hub', () => {
    expect(app).toMatch(/const canEditTargets\s*=\s*canEditOfficialTargets\(effectiveRole,\s*targetEditGrants,\s*userId\)/);
    expect(app).toMatch(/mergeDS\(currentDS,wb,type,file\.name,\{canEditTargets:canEditTargetsRef\.current===true\}\)/);
    expect(app).toMatch(/PlanningHubPanel,\{[^}]*canOwnProjections,canEditTargets/);
    expect(app).toMatch(/loadPanelOwnerGrants\(OFFICIAL_TARGETS_PANEL\)/);
  });
  it('the Monthly and Yearly editors and Smart Targets no longer gate target writes on canOwnProjections', () => {
    for (const f of ['src/views/smart-targets.js', 'src/views/yearly-projections.js']) {
      expect(readFileSync(resolve(process.cwd(), f), 'utf8').replace(/\/\/.*$/gm, '')).not.toMatch(/canOwnProjections/);
    }
  });
});
