// @vitest-environment happy-dom
// @ts-nocheck
// "Third check" card 12 (2026-12-15): number formats. Controls & Integrity printed Cash O/S as
// "($14480.73)" / "($22768.12)" -- brackets, no thousands separator, cents -- while other panels
// printed "$1,966,602". One shared rule now (src/utils/fmt.js fmtMoney): commas always, a real
// minus sign in front of the "$", whole dollars from $1,000 up, cents kept below $1,000.
//
// Layers: (1) the formatter, (2) the REAL consumer -- the At-A-Glance Controls & Integrity tile
// rendered from a Cash O/S of -$14,480.73 / -$22,768.12, (3) a ratchet so the bad patterns this
// card removed cannot creep back.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fmtMoney, f$, fmtCompact$ } from '../utils/fmt.js';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('fmtMoney -- the shared dollar formatter', () => {
  it('the two reported figures: no brackets, commas, whole dollars', () => {
    expect(fmtMoney(-14480.73)).toBe('-$14,481');
    expect(fmtMoney(-22768.12)).toBe('-$22,768');
  });
  it('the figure other panels already print stays as it was', () => {
    expect(fmtMoney(1966602)).toBe('$1,966,602');
    expect(f$(1966602)).toBe('$1,966,602');
  });
  it('whole dollars from $1,000; cents kept below it (an $8.55 over/short is not "$9")', () => {
    expect(fmtMoney(1000)).toBe('$1,000');
    expect(fmtMoney(999.99)).toBe('$999.99');
    expect(fmtMoney(0.5)).toBe('$0.50');
    expect(fmtMoney(-8.55)).toBe('-$8.55');
    expect(fmtMoney(999.996)).toBe('$1,000'); // decided on the ROUNDED value, never "$1,000.00"
  });
  it('a real minus sign in front of the $ -- never brackets, never "$-"', () => {
    for (const v of [-1, -999.5, -1234.5, -99999]) {
      const out = fmtMoney(v);
      expect(out.startsWith('-$'), out).toBe(true);
      expect(out).not.toMatch(/[()]/);
      expect(out).not.toMatch(/\$-/);
    }
  });
  it('options: cents:never / cents:always keep a panel\'s deliberate precision; commas + minus still apply', () => {
    expect(fmtMoney(-8.55, { cents: 'never' })).toBe('-$9');
    expect(fmtMoney(14480.7, { cents: 'always' })).toBe('$14,480.70'); // hourly rate / payout recon: cents ARE the number
    expect(fmtMoney(-14480.7, { cents: 'always' })).toBe('-$14,480.70');
  });
  it('a missing figure is a dash, not $0; a value that rounds to zero never prints -$0', () => {
    for (const v of [null, undefined, NaN, '']) expect(fmtMoney(v)).toBe('—');
    expect(fmtMoney(null, { blank: 'n/a' })).toBe('n/a');
    expect(fmtMoney(-0.004)).toBe('$0.00');
    expect(fmtMoney(-0.4, { cents: 'never' })).toBe('$0');
  });
  it('f$ (whole-dollar, null->$0): a negative used to print "$-1,234"', () => {
    expect(f$(-1234)).toBe('-$1,234');
    expect(f$(-1234.5)).toBe('-$1,235');
    expect(f$(-0.4)).toBe('$0');
    expect(f$(null)).toBe('$0');
    expect(f$(5)).toBe('$5');
  });
  it('fmtCompact$ (K/M abbreviations) is untouched and used for the abbreviation sites converted here', () => {
    expect(fmtCompact$(2197000)).toBe('$2.2M');
    expect(fmtCompact$(-5400)).toBe('-$5.4K');
    expect(fmtCompact$(512)).toBe('$512');
  });
});

describe('At-A-Glance Controls & Integrity tile (the real consumer)', () => {
  let container, root;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

  const NOOP = () => {};
  const recent = n => new Date(Date.now() - n * 864e5);
  const dk = d => d.toISOString().slice(0, 10);
  function render(cashOSAmt) {
    const d = recent(2);
    const ds = {
      loaded: true,
      qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }],
      ctrlRows: [{ loc: '3708', date: d, cashOSAmt, cashOSPct: -0.012, tRedAPct: 0, tRedACnt: 0, tRedBPct: 0, tRedBCnt: 0, promoPct: 0, posOverCnt: 0, cashRefCnt: 0, otHrs: 4 }],
      ctrlIdx: { ['3708_' + dk(d)]: [{ loc: '3708', date: d, cashOSAmt }] },
    };
    act(() => {
      root.render(React.createElement(AtAGlance, {
        stores: [{ loc: '3708' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
        dateRange: { s: recent(10), e: recent(1) }, onOpenStore: NOOP, onCoachingSaved: NOOP,
        onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP, ds,
      }));
    });
    return container.textContent;
  }

  it('Cash O/S $ of -14480.73 reads "-$14,481" -- not "($14480.73)"', () => {
    const text = render(-14480.73);
    expect(text).toContain('Cash O/S $');
    expect(text).toContain('-$14,481');
    expect(text).not.toContain('($14480.73)');
    expect(text).not.toMatch(/\(\$\d/);
  });

  it('-22768.12 -> "-$22,768"; a small over/short keeps its cents', () => {
    expect(render(-22768.12)).toContain('-$22,768');
    act(() => { root.unmount(); });
    container.remove(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    expect(render(-8.55)).toContain('-$8.55');
  });
});

describe('ratchet -- money rendered without the shared formatter', () => {
  const SRC = 'src';
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name === '__tests__' || e.name === 'changelog') continue; walk(p); }
      else if (/\.(js|jsx)$/.test(e.name)) files.push(p);
    }
  })(SRC);
  const read = f => fs.readFileSync(f, 'utf8');

  it('no money is wrapped in brackets for a negative any more (the exact pattern behind "($14480.73)")', () => {
    const bad = [];
    for (const f of files) {
      read(f).split('\n').forEach((line, i) => {
        if (/\?\s*'\('\s*:\s*''/.test(line) && /\$/.test(line)) bad.push(`${f}:${i + 1}`);
        if (/'\('\s*\+\s*f\$\(/.test(line)) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('files converted in this card contain no hand-rolled "$"+x.toFixed money (except the named unit-price/rate/prompt-context lines)', () => {
    // Per-file ceilings of what is DELIBERATELY left (unit prices, hourly rates, avg check, SAGE prompt
    // context that needs exact cents). Lower is fine; a rise means new unshared money formatting.
    const CEILING = {
      'src/views/inventory.js': 0, 'src/views/fob-eom.js': 0, 'src/views/pay-rate-history.js': 1, // 1 = `rate` ($/hr)
      'src/features/morning-brief.js': 0, 'src/views/eom-dashboard.js': 3, // 3 = SAGE prompt context (exact cents)
      'src/views/store-analytics.js': 1, // 1 = $/second opportunity (a unit rate)
      'src/views/store-dash.js': 2, // 2 = avg check + a per-unit metric -- both cents-level
      'src/engine/gm-monthly-recap.js': 0, 'src/views/delivery-reconciliation-panel.js': 0,
    };
    const PAT = [/'\$'\s*\+[^;]{0,80}toFixed\(/g, /\$\$\{[^}]{0,80}toFixed\(/g];
    const over = [];
    for (const [f, max] of Object.entries(CEILING)) {
      const text = read(f);
      const n = PAT.reduce((a, re) => a + (text.match(re) || []).length, 0);
      if (n > max) over.push(`${f}: ${n} > ${max}`);
    }
    expect(over, over.join('\n')).toEqual([]);
  });
});
