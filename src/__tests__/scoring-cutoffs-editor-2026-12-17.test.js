// @vitest-environment happy-dom
// @ts-nocheck
// Colors editor (card req-1797474900005, item 6). Every number below is SYNTHETIC, not the owner's workbook.
// Goes through the REAL chain: PerformanceReviewsPanel -> Customize -> Colors tab -> ScoringCutoffsSection ->
// scoring-cutoffs-db.js -> a fake Supabase client. Only the client is faked. Saving is proven by what the app
// then does: the map the editor announces (the same one App.js puts on ds.scoringCutoffs) changes scoreColor().
//
// NOT proven here: the database trigger that writes scoring_cutoffs_history. The fake below imitates it so the
// history panel has rows to show; the real trigger needs the SQL applied and a rolled-back check (see the PR body).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const db = { rows: [], history: [], profiles: [{ id: 'u-editor', name: 'Test Editor', email: null }], uid: 'u-editor', hasHistoryTable: true, upserts: [] };
const key = r => `${r.metric}|${r.year}|${r.month}`;

vi.hoisted(() => { vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key'); });
vi.mock('@supabase/supabase-js', () => {
  const chain = (get) => { const c = { eq: () => c, in: () => c, order: () => c, limit: () => c, then: (res, rej) => Promise.resolve(get()).then(res, rej) }; return c; };
  return { createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: db.uid } }, error: null }) },
    from: (table) => ({
      select: () => chain(() => {
        if (table === 'scoring_cutoffs') return { data: db.rows.map(r => ({ ...r })), error: null };
        if (table === 'scoring_cutoffs_history') return db.hasHistoryTable ? { data: db.history.map(r => ({ ...r })).reverse(), error: null } : { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } };
        if (table === 'profiles') return { data: db.profiles, error: null };
        return { data: [], error: null };
      }),
      upsert: (rows) => {
        db.upserts.push({ table, rows });
        if (table !== 'scoring_cutoffs') return Promise.resolve({ error: null });
        for (const r of rows) {
          const i = db.rows.findIndex(x => key(x) === key(r));
          const old = i >= 0 ? db.rows[i] : null;
          // imitation of the scoring_cutoffs_log trigger (the real one is SQL)
          if (!old || old.yellow_up_to !== r.yellow_up_to || old.source !== r.source)
            db.history.push({ id: 'h' + db.history.length, metric: r.metric, year: r.year, month: r.month, op: old ? 'update' : 'insert', old_value: old ? old.yellow_up_to : null, new_value: r.yellow_up_to, old_source: old ? old.source : null, new_source: r.source, changed_by: r.updated_by, changed_at: new Date().toISOString() });
          const merged = { ...(old || {}), ...r };
          if (i >= 0) db.rows[i] = merged; else db.rows.push(merged);
        }
        return Promise.resolve({ error: null });
      },
    }),
  }) };
});

import { scoreColor, cutoffMapFromRows, normalizeCutoff, RULEBOOK_STARTING_BANDS } from '../engine/scoring-rulebook.js';
import { startingBandStored } from '../engine/scoring-cutoff-editor.js';
import { onScoringCutoffs } from '../lib/scoring-cutoffs-events.js';
import { saveScoringCutoffs, saveScoringCutoffEdits } from '../lib/scoring-cutoffs-db.js';
import { PerformanceReviewsPanel } from '../views/performance-reviews.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const seed = () => {
  db.rows = [
    { metric: 'labor', year: 2027, month: 1, yellow_up_to: 0.3, source: 'upload', updated_at: '2026-12-17T01:00:00Z', updated_by: null },
    { metric: 'oepe', year: 2027, month: 1, yellow_up_to: 8, source: 'upload', updated_at: '2026-12-17T01:00:00Z', updated_by: null },
    { metric: 'osat', year: 2027, month: 1, yellow_up_to: null, source: 'upload', updated_at: '2026-12-17T01:00:00Z', updated_by: null },
    { metric: 'opsupply', year: 2027, month: 1, yellow_up_to: 4, source: 'upload', updated_at: '2026-12-17T01:00:00Z', updated_by: null },
  ];
  db.history = []; db.upserts = []; db.hasHistoryTable = true; db.uid = 'u-editor';
};

let container, root, announced, off;
beforeEach(() => {
  seed();
  announced = [];
  off = onScoringCutoffs(m => announced.push(m));
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { off(); act(() => { root.unmount(); }); container.remove(); });

async function openColors(canEditTargets) {
  await act(async () => { root.render(React.createElement(PerformanceReviewsPanel, { stores: [], ds: { loaded: true }, settings: {}, onClose: () => {}, userRole: 'admin', initialTab: 'customize', initialCustomizeSection: 'colors', canEditTargets })); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}
const rowEl = m => container.querySelector(`[data-metric="${m}"]`);
const inputOf = m => rowEl(m).querySelector('input');
async function type(m, v) {
  const el = inputOf(m);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const saveBtn = () => [...container.querySelectorAll('button')].find(b => /^Save( \d+ change)?/.test(b.textContent) && !/Save Changes/.test(b.textContent));
async function clickSave() { await act(async () => { saveBtn().click(); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); }

describe('Colors editor: what the screen shows', () => {
  it('lists every scored metric with unit, current cutoff and where it came from', async () => {
    await openColors(true);
    expect(container.textContent).toMatch(/Colors and yellow cutoffs/);
    const labor = rowEl('labor');
    expect(labor.textContent).toMatch(/Labor %/);
    expect(labor.textContent).toMatch(/points/);
    expect(labor.querySelector('[data-role="current"]').textContent).toBe('0.3 pt');
    expect(labor.textContent).toMatch(/Upload/);
    // an upload row with a blank cell: no yellow, said in plain words, input empty
    const osat = rowEl('osat');
    expect(osat.querySelector('[data-role="current"]').textContent).toBe('Blank: no yellow');
    expect(inputOf('osat').value).toBe('');
    expect(osat.textContent).toMatch(/Blank means no yellow: this metric shows only green or red/);
    // no row but a D5 starting band: the band is shown and sourced as such, in stored (points) units
    const fob = rowEl('fob');
    expect(fob.querySelector('[data-role="current"]').textContent).toBe('0.25 pt');
    expect(fob.textContent).toMatch(/Starting band/);
    expect(inputOf('fob').value).toBe('0.25');
    expect(rowEl('sales').querySelector('[data-role="current"]').textContent).toBe('3% of target');
    expect(rowEl('opsupply').textContent).toMatch(/percent of target/);
    // no row and no band (park, kvst, r2p): green or red only
    for (const m of ['park', 'kvst', 'r2p']) expect(rowEl(m).querySelector('[data-role="current"]').textContent).toBe('None set: green or red only');
    // the five band metrics are all listed and editable
    for (const m of ['oepe', 'park', 'kvst', 'r2p', 'osat']) expect(inputOf(m).disabled).toBe(false);
  });

  it('read-only for everyone but the official-targets editor: inputs disabled, no Save button, reason shown', async () => {
    await openColors(false);
    expect(inputOf('labor').disabled).toBe(true);
    expect(saveBtn()).toBeUndefined();
    expect(container.textContent).toMatch(/Only the person an Admin has put in charge of targets can change official targets/);
    expect(container.textContent).toMatch(/Read only/);
  });

  it('the refusal also holds below the screen: a save without the gate writes nothing', async () => {
    for (const actor of [null, {}, { canEdit: false }, { canEdit: 'yes' }]) {
      const r = await saveScoringCutoffEdits([{ metric: 'labor', year: 2027, month: 1, value: 9 }], 2027, 1, actor);
      expect(r.saved).toBe(0); expect(r.errors[0]).toMatch(/Only the person an Admin/);
    }
    expect(db.upserts.length).toBe(0);
  });
});

describe('Colors editor: a save changes what the app colors', () => {
  it('widening a stored cutoff turns red into yellow, source becomes App edit, updated_by is recorded', async () => {
    const before = cutoffMapFromRows(db.rows);
    const args = { metric: 'labor', actual: 0.226, target: 0.22 }; // miss 0.6 pt
    expect(scoreColor({ ...args, cutoffs: before })).toBe('red'); // cutoff 0.3 pt
    await openColors(true);
    await type('labor', '0.6');
    expect(saveBtn().textContent).toBe('Save 1 change');
    await clickSave();
    const row = db.rows.find(r => r.metric === 'labor');
    expect(row.yellow_up_to).toBe(0.6); expect(row.source).toBe('app'); expect(row.updated_by).toBe('u-editor');
    expect(row.source_label ?? null).toBeNull(); // not sent; an update would keep the uploaded label
    expect(announced.length).toBe(1);
    expect(scoreColor({ ...args, cutoffs: announced[0] })).toBe('yellow');
    // the screen re-reads: source pill and current value follow
    expect(rowEl('labor').textContent).toMatch(/App edit/);
    expect(rowEl('labor').querySelector('[data-role="current"]').textContent).toBe('0.6 pt');
    expect(container.textContent).toMatch(/Saved 1 cutoff for January 2027/);
  });

  it('clearing a cutoff stores a blank (NO yellow), never zero', async () => {
    const args = { metric: 'oepe', actual: 165, target: 160 }; // 5 s over
    expect(scoreColor({ ...args, cutoffs: cutoffMapFromRows(db.rows) })).toBe('yellow'); // stored 8 s
    await openColors(true);
    await type('oepe', '');
    expect(rowEl('oepe').textContent).toMatch(/Blank means no yellow/);
    await clickSave();
    const row = db.rows.find(r => r.metric === 'oepe');
    expect(row.yellow_up_to).toBeNull(); expect(row.source).toBe('app');
    expect(scoreColor({ ...args, cutoffs: announced[0] })).toBe('red');
  });

  it('a typed zero is a real zero: any miss is red, an exact hit stays green', async () => {
    await openColors(true);
    await type('labor', '0');
    await clickSave();
    expect(db.rows.find(r => r.metric === 'labor').yellow_up_to).toBe(0);
    expect(scoreColor({ metric: 'labor', actual: 0.2201, target: 0.22, cutoffs: announced[0] })).toBe('red');
    expect(scoreColor({ metric: 'labor', actual: 0.22, target: 0.22, cutoffs: announced[0] })).toBe('green');
  });

  it('a D5 band metric becomes editable: saving stores a row that now wins over the band', async () => {
    const args = { metric: 'fob', actual: 0.2235, target: 0.22 }; // miss 0.35 pt
    expect(scoreColor({ ...args, cutoffs: cutoffMapFromRows(db.rows) })).toBe('red'); // fob not in map: band 0.25 pt
    await openColors(true);
    await type('fob', '0.5');
    await clickSave();
    expect(db.rows.find(r => r.metric === 'fob')).toMatchObject({ yellow_up_to: 0.5, source: 'app' });
    expect(scoreColor({ ...args, cutoffs: announced[0] })).toBe('yellow');
    expect(rowEl('fob').textContent).toMatch(/App edit/);
  });

  it('percent-of-target metrics save the percent (4 = 4%) and grade relative to target', async () => {
    await openColors(true);
    await type('sales', '6');
    await clickSave();
    expect(db.rows.find(r => r.metric === 'sales').yellow_up_to).toBe(6);
    expect(scoreColor({ metric: 'sales', actual: 95000, target: 100000, cutoffs: announced[0] })).toBe('yellow'); // 5% down, band was 3%
    expect(scoreColor({ metric: 'sales', actual: 93000, target: 100000, cutoffs: announced[0] })).toBe('red');
  });

  it('an untouched metric, or one typed back to its stored value, is not an edit', async () => {
    await openColors(true);
    await type('labor', '0.3'); // same as stored
    expect(saveBtn().disabled).toBe(true);
    await type('fob', '0.25'); // same as the band shown
    expect(saveBtn().disabled).toBe(true);
    expect(db.upserts.length).toBe(0);
  });

  it('bad input blocks the save and says why', async () => {
    await openColors(true);
    await type('labor', 'abc');
    await type('oepe', '-3');
    expect(container.querySelectorAll('[role="alert"]').length).toBe(2);
    expect(saveBtn().disabled).toBe(true);
    await type('labor', '0.4'); await type('oepe', '9');
    expect(saveBtn().disabled).toBe(false);
  });
});

describe('Colors editor: history and uploads', () => {
  it('every save shows in the history with who, old and new value', async () => {
    await openColors(true);
    await type('labor', '0.6');
    await clickSave();
    const hr = container.querySelectorAll('[data-role="history-row"]');
    expect(hr.length).toBe(1);
    expect(hr[0].textContent).toMatch(/Labor %/);
    expect(hr[0].textContent).toMatch(/0\.3 pt to 0\.6 pt/);
    expect(hr[0].textContent).toMatch(/Test Editor/);
    expect(hr[0].textContent).toMatch(/App edit/);
  });

  it('a later monthly upload overwrites an in-app edit for the same month, and the history shows it', async () => {
    await openColors(true);
    await type('labor', '0.6'); await clickSave();
    // the owner uploads that month's workbook again; its Settings tab lists labor and oepe, not fob
    await type('fob', '0.5'); await clickSave();
    const res = await saveScoringCutoffs({ labor: 0.2, oepe: 8 }, { labor: 'Labor %', oepe: 'OEPE' }, 2027, 1);
    expect(res.saved).toBe(2);
    const labor = db.rows.find(r => r.metric === 'labor');
    expect(labor).toMatchObject({ yellow_up_to: 0.2, source: 'upload', updated_by: 'u-editor' });
    // a metric the workbook does not list keeps its in-app edit
    expect(db.rows.find(r => r.metric === 'fob')).toMatchObject({ yellow_up_to: 0.5, source: 'app' });
    const over = db.history.filter(h => h.metric === 'labor').pop();
    expect(over).toMatchObject({ old_source: 'app', new_source: 'upload', old_value: 0.6, new_value: 0.2 });
    // reopen the screen: the source pill says Upload for labor, App edit for fob
    act(() => { root.unmount(); }); root = createRoot(container);
    await openColors(true);
    expect(rowEl('labor').textContent).toMatch(/Upload/);
    expect(rowEl('fob').textContent).toMatch(/App edit/);
    expect([...container.querySelectorAll('[data-role="history-row"]')].some(r => /Labor %/.test(r.textContent) && /Upload/.test(r.textContent))).toBe(true);
  });

  it('says so when the history table is not in the database yet, instead of an empty log', async () => {
    db.hasHistoryTable = false;
    await openColors(true);
    expect(container.textContent).toMatch(/change-history table is not in the database yet/);
  });
});

describe('Colors editor: units', () => {
  it('a starting band shown in the editor converts back to exactly the band the rulebook uses', () => {
    for (const [metric, b] of Object.entries(RULEBOOK_STARTING_BANDS)) {
      expect(normalizeCutoff(metric, startingBandStored(metric))).toBeCloseTo(b.v, 9);
    }
    expect(startingBandStored('park')).toBeNull(); // no D5 band for park, KVS or R2P
  });
});

describe('Colors editor: wiring', () => {
  it('App.js listens for the announcement and puts it on ds.scoringCutoffs', () => {
    const app = readFileSync(resolve(__dirname, '../app/App.js'), 'utf8');
    expect(app).toMatch(/onScoringCutoffs\(map => setDs\(prev => prev \? \{ \.\.\.prev, scoringCutoffs: map \} : prev\)\)/);
  });
  it('the history SQL is append-only: no insert/update/delete policy, trigger on all three operations', () => {
    const sql = readFileSync(resolve(__dirname, '../../supabase/schema-scoring-cutoffs-history-2026-12-17.sql'), 'utf8');
    expect(sql).not.toMatch(/create policy[^;]*for (insert|update|delete|all)/i);
    expect(sql).toMatch(/after insert or update or delete on public\.scoring_cutoffs/);
    expect(sql).toMatch(/security definer/);
  });
});
