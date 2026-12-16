// @ts-nocheck
// Owner audit ask (2026-12-15): "before SAGE opens to Supervisor level and up, confirm that every SAGE data
// tool enforces store scope on the server, not just in the prompt." The audit table is in
// memory/finding-sage-tool-scope-audit-2026-12-15.md; this file pins every gap it found and fixed, plus a
// structural ratchet so a NEW tool cannot ship without a scope decision.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyScope, locInScope, deriveScope, checkLogEventScope, planFindingSave, scopeCoverage, memoryQueryPolicy, normLoc,
  businessDateChicago,
} from '../../supabase/functions/sage-chat/scope.js';
import { qualifiesForRestricted, buildMemorySearchResult } from '../../supabase/functions/sage-chat/memory-kb.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INDEX_TS = fs.readFileSync(path.join(ROOT, 'supabase/functions/sage-chat/index.ts'), 'utf8');

const gm = deriveScope({ role: 'gm', accessible_locs: ['0003708'] });
const sup = deriveScope({ role: 'area_supervisor', accessible_locs: ['3708', '5183'] });
const owner = deriveScope({ role: 'owner', accessible_locs: null });
const newbie = deriveScope({ role: 'manager', accessible_locs: ['__none__'] });

describe('log_event never writes outside the caller\'s scope, and writes a CANONICAL loc', () => {
  it('in-scope store: allowed, and the loc written is the canonical unpadded one', () => {
    expect(checkLogEventScope('3708', gm.allowed)).toEqual({ ok: true, loc: '3708' });
    expect(checkLogEventScope('0003708', gm.allowed)).toEqual({ ok: true, loc: '3708' });
    expect(checkLogEventScope(' 5183 ', sup.allowed)).toEqual({ ok: true, loc: '5183' });
    expect(checkLogEventScope('5183', owner.allowed)).toEqual({ ok: true, loc: '5183' });
  });
  it('out-of-scope store is refused outright (never redirected), for a GM and a supervisor', () => {
    expect(checkLogEventScope('5183', gm.allowed).ok).toBe(false);
    expect(checkLogEventScope('5183', gm.allowed).message).toMatch(/outside your accessible stores/);
    expect(checkLogEventScope('9999', sup.allowed).ok).toBe(false);
  });
  it('the old parseInt-style match is gone: "3708x" / "3708; drop" / "3708 5183" do not pass as store 3708', () => {
    for (const l of ['3708x', '3708; drop', '3708 5183', '3708.0', '-3708', '0x3708']) {
      expect(checkLogEventScope(l, gm.allowed).ok, l).toBe(false);
      expect(checkLogEventScope(l, owner.allowed).ok, l + ' (even unrestricted)').toBe(false);
    }
  });
  it("the '__none__' sentinel user can log nothing -- not for a real store, and not for the sentinel string itself", () => {
    for (const l of ['3708', '5183', '__none__', '0']) expect(checkLogEventScope(l, newbie.allowed).ok, l).toBe(false);
  });
  it('empty / missing loc is a clear error', () => {
    expect(checkLogEventScope('', owner.allowed).ok).toBe(false);
    expect(checkLogEventScope(undefined, owner.allowed).ok).toBe(false);
  });
  it('index.ts log_event writes the CHECKED loc (not input.loc) and the Chicago business day', () => {
    const block = INDEX_TS.slice(INDEX_TS.indexOf("if (name === 'log_event')"), INDEX_TS.indexOf("if (name === 'check_delivery_tax_rates')"));
    expect(block).toContain('checkLogEventScope(input.loc, allowed)');
    expect(block).toMatch(/const loc = scopeCheck\.loc;/);
    expect(block).not.toMatch(/String\(input\.loc/);
    expect(block).not.toContain('businessDateUtc');
    expect(block).toContain('businessDateChicago()');
  });
});

describe('check_delivery_tax_rates save_finding: store-specific findings stay in scope; district-wide ones carry no per-store breakdown', () => {
  it('a single in-scope requested store -> a store-specific finding with its per-store line', () => {
    expect(planFindingSave(['3708'], gm.allowed, ['3708'])).toEqual({ loc: '3708', includePerStore: true });
    expect(planFindingSave(['0003708'], owner.allowed, ['3708'])).toEqual({ loc: '3708', includePerStore: true });
  });
  it('a model-supplied OUT-OF-SCOPE store never becomes the finding\'s loc (it used to be written verbatim as locs[0])', () => {
    const p = planFindingSave(['5183'], gm.allowed, ['3708']);
    expect(p.loc).not.toBe('5183');
    expect(p).toEqual({ loc: '3708', includePerStore: true }); // falls back to the caller's one scoped store
    const s = planFindingSave(['5183'], sup.allowed.size ? new Set(['3708', '5183']) : null, []);
    expect(s.loc).toBe('5183'); // supervisor owns 5183: fine
    expect(planFindingSave(['9999'], sup.allowed, ['3708', '5183'])).toEqual({ loc: null, includePerStore: false });
  });
  it('a district-wide finding (loc NULL is visible to EVERY role under schema-sage-findings.sql) omits the per-store list', () => {
    expect(planFindingSave(undefined, owner.allowed, ['3708', '5183', '6178'])).toEqual({ loc: null, includePerStore: false });
    expect(planFindingSave([], sup.allowed, ['3708', '5183'])).toEqual({ loc: null, includePerStore: false });
    expect(planFindingSave(['__none__', 'junk'], owner.allowed, ['3708', '5183'])).toEqual({ loc: null, includePerStore: false });
  });
  it('index.ts uses the plan for BOTH the loc and the body', () => {
    const block = INDEX_TS.slice(INDEX_TS.indexOf("if (saveFinding && summary.rateMismatchCount > 0)"), INDEX_TS.indexOf("sage_findings').insert"));
    expect(block).toContain('planFindingSave(locs, allowed,');
    expect(block).toContain('const scopedLoc = plan.loc;');
    expect(block).toContain('plan.includePerStore');
    expect(block).not.toMatch(/locs\?\.length === 1\) \? locs\[0\]/);
  });
});

describe('query_promo_roi: the coverage map is keyed by every store and is scoped for restricted callers', () => {
  const cov = { covStart: { '3708': '2026-01-01', '5183': '2026-02-01', '6178': '2026-03-01' }, covEnd: { '3708': '2026-12-01', '5183': '2026-12-02', '6178': '2026-12-03' } };
  it('restricted -> only own stores\' windows; unrestricted / undefined untouched', () => {
    expect(scopeCoverage(cov, gm.allowed)).toEqual({ covStart: { '3708': '2026-01-01' }, covEnd: { '3708': '2026-12-01' } });
    expect(Object.keys(scopeCoverage(cov, sup.allowed).covStart)).toEqual(['3708', '5183']);
    expect(scopeCoverage(cov, newbie.allowed)).toEqual({ covStart: {}, covEnd: {} });
    expect(scopeCoverage(cov, null)).toBe(cov);
    expect(scopeCoverage(undefined, gm.allowed)).toBeUndefined();
  });
  it('padded keys are matched by normalised loc', () => {
    expect(scopeCoverage({ covStart: { '0003708': 'a' }, covEnd: {} }, gm.allowed).covStart).toEqual({ '0003708': 'a' });
  });
  it('index.ts wires it', () => { expect(INDEX_TS).toContain('scopeCoverage(promo.coverage, allowed)'); });
});

describe('search_project_memory: a store-restricted caller sees only the generic product knowledge; restricted-sensitivity rows only for UNRESTRICTED admin/owner', () => {
  const pol = (scope) => memoryQueryPolicy({ role: scope.role, restricted: scope.allowed !== null, tenantId: scope.tenantId || 't1', qualifiesForRestricted });
  it('policy by scope', () => {
    expect(pol(owner)).toEqual({ excludeRestricted: false, productOnly: false });
    expect(pol(gm)).toEqual({ excludeRestricted: true, productOnly: true });
    expect(pol(sup)).toEqual({ excludeRestricted: true, productOnly: true });
    // RLS hardening D (2026-12-16): NULL accessible_locs is no longer "all stores" for a non-admin/owner, so a VP with NULL is store-restricted (zero stores) here.
    expect(pol(deriveScope({ role: 'vp', accessible_locs: null }))).toEqual({ excludeRestricted: true, productOnly: true });
    expect(pol(newbie).productOnly).toBe(true);
  });
  it('an admin who is store-restricted does not get restricted rows either', () => {
    expect(pol(deriveScope({ role: 'admin', accessible_locs: ['3708'] })).excludeRestricted).toBe(true);
  });
  it('a caller with NO tenant gets product rows only (the old code dropped the tenant filter entirely and saw every tenant)', () => {
    expect(memoryQueryPolicy({ role: 'owner', restricted: false, tenantId: null, qualifiesForRestricted }).productOnly).toBe(true);
  });
  it('the defence-in-depth layer agrees: a restricted-sensitivity row never survives for a store-restricted admin', () => {
    const rows = [{ filename: 'a.md', title: 'x', sensitivity: 'restricted', chunk_text: 'secret x', scope: 'product' }, { filename: 'b.md', title: 'x', sensitivity: 'open', chunk_text: 'open x', scope: 'product' }];
    const asRestrictedAdmin = buildMemorySearchResult(rows, pol(deriveScope({ role: 'admin', accessible_locs: ['3708'] })).excludeRestricted ? 'unknown' : 'admin', 'x', 5);
    expect(JSON.stringify(asRestrictedAdmin)).not.toContain('secret x');
    expect(JSON.stringify(asRestrictedAdmin)).toContain('open x');
  });
  it('index.ts applies productOnly as a hard .eq(scope, product) and the policy to the SQL', () => {
    const block = INDEX_TS.slice(INDEX_TS.indexOf("if (name === 'search_project_memory')"), INDEX_TS.indexOf("return `Unknown tool"));
    expect(block).toContain('memoryQueryPolicy(');
    expect(block).toContain("q.eq('scope', 'product')");
    expect(block).toContain('memPolicy.excludeRestricted');
  });
});

describe('structural ratchet: every tool has a scope decision (a new tool cannot ship without one)', () => {
  const toolNames = [...INDEX_TS.matchAll(/^\s{4}name: '([a-z_]+)',\n\s{4}description:/gm)].map(m => m[1]);
  const body = INDEX_TS.slice(INDEX_TS.indexOf('async function runTool'), INDEX_TS.indexOf('// Stream one Anthropic call'));
  const blockOf = (n) => {
    const start = body.indexOf(`if (name === '${n}')`);
    const rest = body.slice(start + 10);
    const next = rest.search(/\n  if \(name === '/);
    return next === -1 ? body.slice(start) : body.slice(start, start + 10 + next);
  };
  // Tools that return PER-STORE figures MUST go through applyScope (server-side filter on the verified allowed set).
  const PER_STORE = ['query_daily_activity', 'query_lifelenz_labor', 'query_labor_summary', 'query_staffing_presence', 'query_forecast_snapshots',
    'query_promo_roi', 'query_eom_recount_impact', 'query_smg', 'query_forms', 'check_delivery_tax_rates'];
  // Tools with no store-level figures: each has a documented reason (see the audit file).
  const NO_STORE_DATA = { query_data_health: 'latest date per stream only', search_qsr_kb: 'public vendor docs', search_project_memory: 'memoryQueryPolicy', log_event: 'checkLogEventScope' };

  it('finds all 15 tools (14 executed here + the server-side web_search)', () => {
    expect(toolNames.length).toBe(14);
    expect(INDEX_TS).toContain("name: 'web_search'");
  });
  it('every tool in TOOLS is classified exactly once -- adding one without classifying it fails here', () => {
    const classified = [...PER_STORE, ...Object.keys(NO_STORE_DATA)].sort();
    expect([...toolNames].sort()).toEqual(classified);
  });
  it.each(PER_STORE)('%s filters its per-store output through applyScope(…, allowed)', (n) => {
    expect(blockOf(n)).toMatch(/applyScope\(/);
    expect(blockOf(n)).toMatch(/,\s*allowed\)/);
  });
  it.each(PER_STORE)('%s never trusts a model-supplied locs list for a restricted caller (the loc filter is applied only when !allowed)', (n) => {
    const b = blockOf(n);
    const inLocs = b.split('\n').filter(l => l.includes(".in('loc'") && !l.trim().startsWith('//'));
    // query_promo_roi accepts `locs` but has never applied it at all (a functional gap, not a scope one: the
    // per-store output is still filtered through applyScope). Listed explicitly so any OTHER tool losing its
    // loc filter fails here.
    if (n !== 'query_promo_roi') expect(inLocs.length, `${n} has no loc filter at all`).toBeGreaterThan(0);
    for (const line of inLocs) expect(line, `${n}: ${line}`).toMatch(/!allowed/);
  });
  it('the scope the tools receive is the VERIFIED one: runTool is called with scope.allowed from resolveRequest', () => {
    expect(INDEX_TS).toMatch(/runTool\(tu\.name, tu\.input as Record<string, unknown>, scope\.allowed, scope\.role, scope\.tenantId,/);
  });
});

describe('applyScope on the real result shapes (padded DB locs, sentinel, rank context)', () => {
  const stores = [{ loc: '0003708', n: 1 }, { loc: '0005183', n: 2 }, { loc: '0006178', n: 3 }];
  it('GM sees only their store (DB-padded loc vs unpadded profile), with district rank/of_stores context', () => {
    const r = applyScope(stores, gm.allowed);
    expect(r.stores.map(s => s.loc)).toEqual(['0003708']);
    expect(r.stores[0]).toMatchObject({ rank: 1, of_stores: 3 });
    expect(r.hidden).toBe(2);
    expect(r.restricted).toBe(true);
  });
  it('supervisor sees exactly their patch; unrestricted owner sees all, unannotated', () => {
    expect(applyScope(stores, sup.allowed).stores.map(s => s.loc)).toEqual(['0003708', '0005183']);
    expect(applyScope(stores, owner.allowed)).toEqual({ stores, restricted: false, hidden: 0 });
  });
  it('the sentinel profile sees zero stores through every tool\'s applyScope', () => {
    expect(applyScope(stores, newbie.allowed)).toMatchObject({ stores: [], restricted: true, hidden: 3 });
  });
});

describe('business day "today" is the Chicago 4am cutover (the old UTC-4h helper flipped at 23:00 Central)', () => {
  it('02:00 CST is still the previous business day; 05:00 CST is the new one; 22:30 CST is the same calendar day', () => {
    expect(businessDateChicago(new Date('2026-12-15T08:00:00Z'))).toBe('2026-12-14'); // 02:00 CST
    expect(businessDateChicago(new Date('2026-12-15T11:00:00Z'))).toBe('2026-12-15'); // 05:00 CST
    expect(businessDateChicago(new Date('2026-12-16T04:30:00Z'))).toBe('2026-12-15'); // 22:30 CST (UTC-4h would already say 12-16)
  });
  it('DST: 03:30 CDT on a summer date is still the previous day; 04:00 CDT is the new one', () => {
    expect(businessDateChicago(new Date('2026-07-15T08:30:00Z'))).toBe('2026-07-14'); // 03:30 CDT
    expect(businessDateChicago(new Date('2026-07-15T09:00:00Z'))).toBe('2026-07-15'); // 04:00 CDT
  });
  it('month boundary', () => {
    expect(businessDateChicago(new Date('2026-12-01T08:00:00Z'))).toBe('2026-11-30');
  });
});
