// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797474900004: Open-to-11pm OEPE + Bonus Scoreboard. Synthetic data only (the repo is
// public): every value below is generated, none is a real store-day.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  resolveHours, bonusStoreDay, buildBonusScoreboard, darShape, clockToMin, normalizeCloseMin, windowSlots,
} from '../engine/bonus-oepe.js';
import { checkDarUploadShape } from '../engine/dar-upload-check.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const lab = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
// DAR labels for a business day: 04:15 ... 28:00 (96 quarter-hours, label = END of slot).
const LABELS = Array.from({ length: 96 }, (_, i) => lab(4 * 60 + 15 + i * 15));
// Deterministic synthetic day: oepe and gc depend on store seed, day and slot only.
function synthDay(loc, date, seed, { until = 28 * 60, open = 300, overnightOepe = 600 } = {}) {
  return LABELS.filter((l) => clockToMin(l) <= until).map((hour) => {
    const m = clockToMin(hour);
    const live = m > open && m <= 23 * 60;
    const overnight = m > 23 * 60 || m <= open;
    const d = +date.slice(-2);
    return { loc, date, hour, oepePk: live ? 90 + ((seed * 7 + d * 3 + m / 15) % 11) * 9 : (overnight ? overnightOepe : 0), gc: live ? 1 + ((seed + d + m / 15) % 6) : (overnight ? 5 : 0) };
  });
}
const days = (from, n) => Array.from({ length: n }, (_, i) => { const d = new Date(from + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });

// Hours list as the table would hold it (seed shape).
const HOURS = [
  { loc: '44689', open_time: '00:00', close_time: '23:00', is_24h: true },
  { loc: '43701', open_time: '00:00', close_time: '23:00', is_24h: true },
  { loc: '32525', open_time: '06:00', close_time: '23:00' },
  { loc: '3708', open_time: '05:00', close_time: '23:00' },
  { loc: '6838', open_time: '05:00', close_time: '23:00' },
  { loc: '5183', open_time: '05:00', close_time: '23:00' },
  { loc: '5183', dow: 6, open_time: '00:00', close_time: '23:00', is_24h: true },
];
const FIVE = [['44689', 1, 'a24'], ['43701', 2, 'a24'], ['32525', 3, 'six'], ['3708', 4, 'five'], ['6838', 5, 'five']];
const DAYS14 = days('2026-12-01', 14);

// Independent hand calculation: explicit label lists per store type, plain sums.
function handCalc(rowsByStore, type) {
  const first = type === 'six' ? '06:15' : '05:15';
  const included = LABELS.filter((l) => l >= first && l <= '23:00');
  const out = {};
  for (const [loc, rows] of Object.entries(rowsByStore)) {
    let num = 0, den = 0;
    for (const r of rows) if (included.includes(r.hour)) { num += r.oepePk * r.gc; den += r.gc; }
    out[loc] = num / den;
  }
  return out;
}

describe('window and hours resolution', () => {
  it('starts at 5:00 AM for a 24-hour store and counts the slot labeled 05:15 first', () => {
    const hrs = resolveHours(HOURS, '44689', '2026-12-03');
    expect(hrs.is24h).toBe(true);
    expect(hrs.startMin).toBe(300);
    expect(windowSlots(hrs.startMin, hrs.closeMin)[0]).toBe(clockToMin('05:15'));
    expect(windowSlots(hrs.startMin, hrs.closeMin).at(-1)).toBe(clockToMin('23:00'));
  });
  it('a day-of-week rule beats the every-day rule; a date rule beats both', () => {
    expect(new Date('2026-12-05T12:00:00Z').getUTCDay()).toBe(6); // Saturday
    const fri = resolveHours(HOURS, '5183', '2026-12-04'), sat = resolveHours(HOURS, '5183', '2026-12-05');
    expect(fri.source).toBe('default'); expect(fri.is24h).toBe(false); expect(fri.startMin).toBe(300);
    expect(sat.source).toBe('dow'); expect(sat.is24h).toBe(true); expect(sat.startMin).toBe(300);
    const dated = resolveHours([...HOURS, { loc: '5183', on_date: '2026-12-05', open_time: '07:00', close_time: '22:00' }], '5183', '2026-12-05');
    expect(dated.source).toBe('date'); expect(dated.startMin).toBe(420); expect(dated.closeMin).toBe(22 * 60); expect(dated.is24h).toBe(false);
  });
  it('treats a :59 close as the next full hour and an early-close date as the end of the window', () => {
    expect(normalizeCloseMin('21:59')).toBe(22 * 60);
    const hrs = resolveHours([...HOURS, { loc: '3708', on_date: '2026-12-02', close_time: '21:59', open_time: '05:00' }], '3708', '2026-12-02');
    expect(hrs.closeMin).toBe(22 * 60);
  });
});

describe('DONE WHEN 1 -- matches a hand calculation over 14 complete quarter-hour days for 5 stores', () => {
  const darRows = [], byStore = {};
  for (const [loc, seed] of FIVE) for (const d of DAYS14) { const r = synthDay(loc, d, seed); darRows.push(...r); (byStore[loc] ||= []).push(...r); }
  const sb = buildBonusScoreboard({ darRows, hoursRows: HOURS, targets: {}, year: 2026, to: '2026-12-14', locs: FIVE.map((f) => f[0]) });
  it('every store figure equals the independent hand calculation', () => {
    const types = { 44689: 'a24', 43701: 'a24', 32525: 'six', 3708: 'five', 6838: 'five' };
    for (const [loc, , t] of FIVE) {
      const hand = handCalc({ [loc]: byStore[loc] }, t)[loc];
      const s = sb.stores.find((x) => x.loc === loc);
      expect(s.counted).toBe(14);
      expect(s.oepe).toBeCloseTo(hand, 9);
    }
  });
  it('a store with no 2027 target is graded against the labelled 145 s fallback', () => {
    for (const s of sb.stores) { expect(s.target).toBe(145); expect(s.targetIsFallback).toBe(true); }
  });
  it('patch and district figures sum guest counts, they do not average the store figures', () => {
    const num = sb.stores.reduce((a, s) => a + s.num, 0), gc = sb.stores.reduce((a, s) => a + s.gc, 0);
    expect(sb.district.oepe).toBeCloseTo(num / gc, 9);
    const mean = sb.stores.reduce((a, s) => a + s.oepe, 0) / sb.stores.length;
    expect(Math.abs(sb.district.oepe - mean)).toBeGreaterThan(1e-6);
  });
});

describe('DONE WHEN 2 -- 24-hour stores: nothing that ends at or before 5:00 AM is counted', () => {
  it('ignores a huge reading in every slot from 04:15 to 05:00 and in the overnight tail, and counts 05:15 first', () => {
    const rows = synthDay('44689', '2026-12-03', 1, { overnightOepe: 9999 });
    const hrs = resolveHours(HOURS, '44689', '2026-12-03');
    const withHuge = bonusStoreDay(rows, hrs);
    const calm = bonusStoreDay(synthDay('44689', '2026-12-03', 1, { overnightOepe: 0 }), hrs);
    expect(withHuge.status).toBe('complete');
    expect(withHuge.oepe).toBeCloseTo(calm.oepe, 9);
    // The slot labeled 05:00 (4:45-5:00) carries the planted value too, and still does not count.
    expect(rows.find((r) => r.hour === '05:00').oepePk).toBe(9999);
    // Only 05:15 onwards: put a distinctive value in 05:15 alone and zero everywhere else.
    const only = LABELS.map((hour) => ({ loc: '44689', date: '2026-12-03', hour, oepePk: hour === '05:15' ? 123 : hour === '05:00' ? 9999 : 0, gc: hour === '05:15' ? 2 : hour === '05:00' ? 50 : 0 }));
    const r = bonusStoreDay(only, hrs);
    expect(r.oepe).toBe(123);
    expect(r.gc).toBe(2);
  });
  it('the scoreboard shows the 24-hour day as 24-hour', () => {
    const sb = buildBonusScoreboard({ darRows: synthDay('44689', '2026-12-03', 1), hoursRows: HOURS, targets: {}, year: 2026, to: '2026-12-03', locs: ['44689'] });
    expect(sb.stores[0].lastWindow.is24h).toBe(true);
    expect(sb.stores[0].lastWindow.startMin).toBe(300);
  });
});

describe('DONE WHEN 3 and 4 -- part days are left out and shown; a missing store-day is named', () => {
  const rows = [...synthDay('3708', '2026-12-01', 4), ...synthDay('3708', '2026-12-02', 4, { until: 15 * 60 }), ...synthDay('3708', '2026-12-04', 4)];
  const sb = buildBonusScoreboard({ darRows: rows, hoursRows: HOURS, targets: {}, year: 2026, to: '2026-12-04', locs: ['3708'] });
  const s = sb.stores[0];
  it('the part day (upload stopped at 3:00 PM) does not count and is listed as part', () => {
    expect(s.counted).toBe(2);
    expect(s.notCounted.find((n) => n.date === '2026-12-02').reason).toBe('part');
    const only = bonusStoreDay(synthDay('3708', '2026-12-02', 4, { until: 15 * 60 }), resolveHours(HOURS, '3708', '2026-12-02'));
    expect(only.status).toBe('part');
    expect(only.oepe).toBeNull();
  });
  it('the day with no rows is named as missing, by date', () => {
    expect(s.notCounted.find((n) => n.date === '2026-12-03').reason).toBe('missing');
    expect(s.runs.map((r) => r.from + ':' + r.reason)).toEqual(['2026-12-02:part', '2026-12-03:missing']);
  });
  it('the figure is built from the two complete days only', () => {
    const two = buildBonusScoreboard({ darRows: [...synthDay('3708', '2026-12-01', 4), ...synthDay('3708', '2026-12-04', 4)], hoursRows: HOURS, targets: {}, year: 2026, to: '2026-12-04', locs: ['3708'] }).stores[0];
    expect(s.oepe).toBeCloseTo(two.oepe, 9);
  });
  it('an hourly (24-row) store-day is shown as hourly and not counted; a day still open is not counted', () => {
    const hourly = LABELS.filter((l) => l.endsWith(':00')).map((hour) => ({ loc: '3708', date: '2026-12-01', hour, oepePk: 100, gc: 3 }));
    expect(darShape(hourly)).toBe('hourly');
    expect(bonusStoreDay(hourly, resolveHours(HOURS, '3708', '2026-12-01')).status).toBe('hourly');
    expect(bonusStoreDay(synthDay('3708', '2026-12-01', 4), resolveHours(HOURS, '3708', '2026-12-01'), { isOpenDay: true }).status).toBe('open');
  });
  it('OEPE before the listed opening is shown, not silently counted', () => {
    const six = synthDay('32525', '2026-12-03', 3, { open: 360 });
    six.filter((r) => r.hour < '05:45' || (r.hour > '05:45' && r.hour <= '06:00')).forEach((r) => { r.gc = 0; r.oepePk = 0; });
    six.find((r) => r.hour === '05:45').oepePk = 80; six.find((r) => r.hour === '05:45').gc = 4;
    const r = bonusStoreDay(six, resolveHours(HOURS, '32525', '2026-12-03'));
    expect(r.preOpen).toBe(clockToMin('05:45'));
    const cleanRows = synthDay('32525', '2026-12-03', 3, { open: 360 });
    cleanRows.filter((r) => r.hour <= '06:00').forEach((r) => { r.gc = 0; r.oepePk = 0; });
    const clean = bonusStoreDay(cleanRows, resolveHours(HOURS, '32525', '2026-12-03'));
    expect(r.oepe).toBeCloseTo(clean.oepe, 9);
  });
});

describe('DONE WHEN 5 -- a 24-row upload is flagged and not loaded', () => {
  const hourlyDay = (loc) => LABELS.filter((l) => l.endsWith(':00')).map((hour) => ({ loc, date: new Date('2026-12-15T12:00:00Z'), hour, oepePk: 100, gc: 3 }));
  const quarterDay = (loc) => synthDay(loc, '2026-12-15', 2).map((r) => ({ ...r, date: new Date('2026-12-15T12:00:00Z') }));
  it('flags every 24-row store-day, names the count, and keeps it out of the rows to load', () => {
    const chk = checkDarUploadShape([...hourlyDay('3708'), ...hourlyDay('5183')]);
    expect(chk.ok).toHaveLength(0);
    expect(chk.flagged.map((f) => f.loc + ':' + f.count + ':' + f.shape)).toEqual(['3708:24:hourly', '5183:24:hourly']);
    expect(chk.message).toMatch(/24 rows per store-day, expected 96/);
  });
  it('holds back only the wrong-shaped store-days of a mixed file', () => {
    const chk = checkDarUploadShape([...quarterDay('3708'), ...hourlyDay('5183')]);
    expect(chk.ok).toHaveLength(96);
    expect(chk.ok.every((r) => r.loc === '3708')).toBe(true);
    expect(chk.flagged).toHaveLength(1);
  });
  it('a partial quarter-hour day (a same-morning export) is held back as partial; a clean file has no message', () => {
    const part = checkDarUploadShape(quarterDay('3708').slice(0, 20));
    expect(part.ok).toHaveLength(0);
    expect(part.flagged[0]).toMatchObject({ loc: '3708', count: 20, shape: 'partial' });
    expect(part.message).toMatch(/20 rows per store-day, expected 96/);
    expect(part.message).toMatch(/exported before it closed/);
    const full = checkDarUploadShape(quarterDay('3708'));
    expect(full.ok).toHaveLength(96);
    expect(full.message).toBeNull();
  });
  it('a complete day loads beside a partial one in the same file', () => {
    const chk = checkDarUploadShape([...quarterDay('3708'), ...quarterDay('5183').slice(0, 95)]);
    expect(chk.ok).toHaveLength(96);
    expect(chk.ok.every((r) => r.loc === '3708')).toBe(true);
    expect(chk.flagged.map((f) => f.loc + ':' + f.shape)).toEqual(['5183:partial']);
  });
  it('a store-day with more than 96 rows (duplicates) is held back as other', () => {
    const dup = checkDarUploadShape([...quarterDay('3708'), ...quarterDay('3708').slice(0, 4)]);
    expect(dup.ok).toHaveLength(0);
    expect(dup.flagged[0]).toMatchObject({ loc: '3708', count: 100, shape: 'other' });
  });
});

describe('DONE WHEN 6 -- changing the hours list changes the window with no code change', () => {
  const rows = synthDay('3708', '2026-12-03', 4);
  const run = (hoursRows) => buildBonusScoreboard({ darRows: rows, hoursRows, targets: {}, year: 2026, to: '2026-12-03', locs: ['3708'] }).stores[0];
  it('a later opening and an earlier close move the figure', () => {
    const base = run([{ loc: '3708', open_time: '05:00', close_time: '23:00' }]);
    const later = run([{ loc: '3708', open_time: '08:00', close_time: '23:00' }]);
    const earlier = run([{ loc: '3708', open_time: '05:00', close_time: '21:59' }]);
    expect(later.oepe).not.toBeCloseTo(base.oepe, 6);
    expect(earlier.oepe).not.toBeCloseTo(base.oepe, 6);
    expect(later.lastWindow.startMin).toBe(8 * 60);
    expect(earlier.lastWindow.endMin).toBe(22 * 60);
    const want = (first, last) => { let n = 0, d = 0; for (const r of rows) if (r.hour >= first && r.hour <= last) { n += r.oepePk * r.gc; d += r.gc; } return n / d; };
    expect(later.oepe).toBeCloseTo(want('08:15', '23:00'), 9);
    expect(earlier.oepe).toBeCloseTo(want('05:15', '22:00'), 9);
  });
  it('a closed store drops off the scoreboard', () => {
    expect(buildBonusScoreboard({ darRows: rows, hoursRows: [{ loc: '3708', is_closed: true }], targets: {}, year: 2026, to: '2026-12-03', locs: ['3708'] }).stores).toHaveLength(0);
  });
});

describe('targets', () => {
  it('2027 uses each store\'s own bonus OEPE target; a null target falls back to 145 and is labelled', () => {
    const rows = synthDay('3708', '2027-01-04', 4).concat(synthDay('5183', '2027-01-04', 5));
    const sb = buildBonusScoreboard({ darRows: rows, hoursRows: HOURS, targets: { 3708: { tBonusOepe: 131 }, 5183: { tBonusOepe: null } }, year: 2027, to: '2027-01-04', locs: ['3708', '5183'] });
    const a = sb.stores.find((s) => s.loc === '3708'), b = sb.stores.find((s) => s.loc === '5183');
    expect(a.target).toBe(131); expect(a.targetIsFallback).toBe(false);
    expect(b.target).toBe(145); expect(b.targetIsFallback).toBe(true);
  });
});

// ── The panel itself: rendered through the real component, loaders mocked ──────────────────────────
let _dar = [], _hours = [], _saved = [];
vi.mock('../lib/supabase.js', async (orig) => ({
  ...(await orig()),
  loadDarRowsForBonus: vi.fn(async () => _dar),
  loadStoreDtHours: vi.fn(async () => _hours),
  loadYearlyTargets: vi.fn(async () => ({})),
  saveStoreDtHour: vi.fn(async (rule) => { _saved.push(rule); _hours = _hours.map((r) => (String(r.loc) === String(rule.loc) && r.dow == null && !r.on_date ? { ...r, ...rule } : r)); return { row: rule }; }),
  deleteStoreDtHour: vi.fn(async () => ({})),
}));
import { BonusScoreboardPanel } from '../views/bonus-scoreboard.js';

describe('Bonus Scoreboard panel', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); _dar = []; _hours = []; _saved = []; });
  async function mount(role = 'owner') {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(React.createElement(BonusScoreboardPanel, { onClose: () => {}, userRole: role, now: new Date('2026-12-15T18:00:00Z') })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }
  const text = () => container.textContent;
  const setVal = (el, v) => { const proto = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

  it('shows days covered, the fallback label, and names a missing store-day and a part day', async () => {
    _hours = [{ id: 'h1', loc: '3708', open_time: '05:00', close_time: '23:00' }];
    _dar = [...synthDay('3708', '2026-12-01', 4), ...synthDay('3708', '2026-12-03', 4, { until: 15 * 60 })];
    await mount();
    expect(container.querySelector('[data-testid="bonus-days-3708"]').textContent).toBe('1 of 14');
    expect(text()).toContain('fallback');
    await act(async () => { container.querySelector('[data-testid="bonus-row-3708"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(text()).toContain('Dec 2 (1 day): no DAR rows');
    expect(text()).toContain('Dec 3 (1 day): part day');
  });

  it('editing a store\'s hours in the list changes its scoreboard figure and window', async () => {
    _hours = [{ id: 'h1', loc: '3708', dow: null, on_date: null, open_time: '05:00', close_time: '23:00' }];
    _dar = synthDay('3708', '2026-12-01', 4);
    await mount();
    const before = container.querySelector('[data-testid="bonus-oepe-3708"]').textContent;
    await act(async () => { container.querySelector('[data-testid="bonus-row-3708"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.querySelector('[data-testid="bonus-window-3708"]').textContent).toContain('5:00 AM to 11:00 PM');
    const open = container.querySelector('[data-testid="hours-open-h1"]');
    await act(async () => { setVal(open, '09:00'); });
    await act(async () => { container.querySelector('[data-testid="hours-save-h1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(_saved[0].open_time).toBe('09:00');
    expect(container.querySelector('[data-testid="bonus-oepe-3708"]').textContent).not.toBe(before);
    expect(container.querySelector('[data-testid="bonus-window-3708"]').textContent).toContain('9:00 AM to 11:00 PM');
  });

  it('a non-admin sees the hours list read-only', async () => {
    _hours = [{ id: 'h1', loc: '3708', open_time: '05:00', close_time: '23:00' }];
    await mount('gm');
    expect(container.querySelector('[data-testid="hours-open-h1"]')).toBeNull();
    expect(container.querySelector('[data-testid="hours-add"]')).toBeNull();
  });
});

describe('upload wiring', () => {
  it('the upload check keeps its own 96 in step with the engine and does not import the scoreboard engine eagerly', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/engine/dar-upload-check.js', 'utf8');
    expect(src).not.toMatch(/^import .*bonus-oepe/m);
    expect(src).toMatch(/QUARTER_ROWS_PER_DAY = 96/);
    const { QUARTER_ROWS_PER_DAY } = await import('../engine/bonus-oepe.js');
    expect(QUARTER_ROWS_PER_DAY).toBe(96);
  });
  it('App.js runs checkDarUploadShape on each parsed DAR file and drops held store-days from the session rows', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/app/App.js', 'utf8');
    expect(src).toMatch(/checkDarUploadShape\(freshDarRows\(_bD,currentDS\)\)/);
    expect(src).toMatch(/_freshDarFiles\.push\(_darChk\.ok\)/);
    expect(src).toMatch(/_held\.has\(_dk\(r\)\)/);
    expect(src).toMatch(/data-testid': 'dar-held-banner'/);
  });
});
