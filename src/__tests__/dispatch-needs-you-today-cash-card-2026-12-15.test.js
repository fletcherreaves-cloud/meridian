// @ts-nocheck
// Item 1, UI/UX review 2026-12-15: "Needs You Today" cash-integrity cards read "CRITICAL —
// CASH INTEGRITY" with a dollar figure and NO store name or number — one claimed $160,224
// "recoverable" at Ponce de Leon. Three real bugs, all fixed here (the underlying
// cash_sheet_daily parser bug that produced an implausible % is a separate, parallel dispatch
// — Briggs — not this one; this covers presentation only):
//
//   1. findingsToFeedItems() never prefixed the store name, unlike every other detector in
//      attention-feed.js (fobOutliers, salesBehindLY, etc. all do `${storeName(loc)} — ...`).
//      Every finding-driven card (cash integrity among them) was indistinguishable from the
//      same finding at a different store.
//   2. The dollar chip gave no period/basis — a $ figure that is actually a single DAY's
//      dollars-at-stake read as an unscoped, possibly cumulative total.
//   3. No sanity check at all on the cashOS dollar calc, so a corrupted cashOSPct (the
//      parser bug) multiplied straight through into a card presented as plain fact.
import { describe, it, expect } from 'vitest';
import { FINDING_RULES, attachFindingMeta } from '../engine/finding-rules.js';
import { findingsToFeedItems, buildAttentionFeed } from '../engine/attention-feed.js';

describe('findingsToFeedItems — store identity', () => {
  const nm = (loc) => ({ '31357': 'Ponce de Leon' }[String(loc)] || `Store ${loc}`);

  it('prefixes the store name onto every finding-derived title (same convention as every other detector)', () => {
    const findings = [{ rule: 'cashOS', severity: 'crit', category: 'Controls', icon: '💵',
      title: 'CRITICAL — CASH INTEGRITY', detail: 'Cash Over/Short averaging 2.29% of sales.',
      dollars: 160224, loc: '31357' }];
    const items = findingsToFeedItems(findings, 'analytics', nm);
    expect(items[0].title).toBe('Ponce de Leon — CRITICAL — CASH INTEGRITY');
    expect(items[0].title).not.toBe('CRITICAL — CASH INTEGRITY');
  });

  it('two different stores with the identical finding text now render two distinguishable titles', () => {
    const base = { rule: 'cashOS', severity: 'crit', category: 'Controls', icon: '💵',
      title: 'CRITICAL — CASH INTEGRITY', detail: 'x', dollars: 100 };
    const items = findingsToFeedItems([{ ...base, loc: '31357' }, { ...base, loc: '10422' }], 'analytics', nm);
    expect(items[0].title).not.toBe(items[1].title);
    expect(items[0].title).toContain('Ponce de Leon');
    expect(items[1].title).toContain('10422');
  });

  it('buildAttentionFeed threads its own storeName through to the findings source (regression guard — the call site itself used to default to String)', () => {
    const out = buildAttentionFeed({
      briefFindings: [{ rule: 'cashOS', severity: 'crit', category: 'Controls', icon: '💵',
        title: 'CRITICAL — CASH INTEGRITY', detail: 'x', dollars: 100, loc: '31357' }],
      storeName: nm, max: 50,
    });
    const item = out.find(i => i.loc === '31357');
    expect(item).toBeTruthy();
    expect(item.title).toContain('Ponce de Leon');
  });
});

describe('cashOS dollar figure — basis label + sanity cap', () => {
  it('tags a normal cashOS finding with dollarBasis:"day" (a day figure, never a period total)', () => {
    expect(FINDING_RULES.cashOS.dollarBasis).toBe('day');
  });

  it('a plausible cashOSPct is unaffected by the cap', () => {
    const p = { weeklySales: 70000, cashOSPct: 0.01 };
    expect(FINDING_RULES.cashOS.dollars(p)).toBeCloseTo(0.01 * 10000, 6); // $100/day, unchanged
    expect(FINDING_RULES.cashOS.suspect(p)).toBe(false);
  });

  it('an implausible cashOSPct (the live $160,224 case — a parser-bug-sized percentage) is capped, not passed through raw', () => {
    // weeklySales/7 = daily sales of $10,000; an uncapped 180% cashOSPct would read as
    // $18,000/day "cash over/short" -- obviously impossible on its face. The cap holds the
    // figure to 50% of daily sales ($5,000) and flags it, instead of showing $18,000 as fact.
    const p = { weeklySales: 70000, cashOSPct: 1.8 };
    const d = FINDING_RULES.cashOS.dollars(p);
    expect(d).toBeCloseTo(0.5 * 10000, 6);
    expect(d).toBeLessThan(1.8 * 10000);
    expect(FINDING_RULES.cashOS.suspect(p)).toBe(true);
  });

  it('attachFindingMeta carries dollarBasis + suspect onto the finding itself', () => {
    const p = { weeklySales: 70000, cashOSPct: 1.8 };
    const f = [{ rule: 'cashOS', t: 'crit', m: 'CRITICAL — CASH INTEGRITY: x.', loc: '31357' }];
    attachFindingMeta(f, p, {});
    expect(f[0].dollarBasis).toBe('day');
    expect(f[0].suspect).toBe(true);
    expect(f[0].dollars).toBeLessThan(1.8 * 10000);
  });

  it('findingsToFeedItems carries dollarBasis + suspect through to the feed item', () => {
    const p = { weeklySales: 70000, cashOSPct: 1.8 };
    const f = [{ rule: 'cashOS', t: 'crit', m: 'CRITICAL — CASH INTEGRITY: x.', loc: '31357' }];
    attachFindingMeta(f, p, {});
    const items = findingsToFeedItems(f, 'analytics', () => 'Ponce de Leon');
    expect(items[0].dollarBasis).toBe('day');
    expect(items[0].suspect).toBe(true);
  });

  it('a rule with no suspect() defined (e.g. overtime) never reports suspect — no false positives from rules that opted out', () => {
    const p = { weeklySales: 70000, otHrs: 6, avgRate: 14 };
    const f = [{ rule: 'overtime', t: 'watch', m: 'WATCH — OVERTIME: x.', loc: '31357' }];
    attachFindingMeta(f, p, {});
    expect(f[0].suspect).toBe(false);
    expect(f[0].dollarBasis).toBe('day');
  });
});
