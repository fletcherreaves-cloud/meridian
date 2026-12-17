// @vitest-environment happy-dom
// @ts-nocheck
// Owner request 2026-11-12: "Let's leave it the same for the panel manager, but for developer/
// admin role add a secondary toggle to disable systemwide." Reworded 2026-12-15 (owner: it is a PAUSE, not a
// kill): the saved list is the HOLD list -- a panel named there is on hold for every role EXCEPT admin/owner, who
// still see it (see dispatch-panel-bundles-2026-12-15.test.js for the role-aware behavior). The pure list helpers
// tested here take no role, so they are unchanged; the file name keeps its old identifier.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getGloballyDisabledPanels, saveGloballyDisabledPanels, isPanelGloballyEnabled,
  syncGloballyDisabledPanelsFromSupabase, pushGloballyDisabledPanelsToSupabase,
} from '../engine/permissions.js';

describe('isPanelGloballyEnabled / getGloballyDisabledPanels / saveGloballyDisabledPanels (permissions.js)', () => {
  const ORIGINAL = localStorage.getItem('mf_global_disabled_panels_v1');
  afterEach(() => {
    if (ORIGINAL == null) localStorage.removeItem('mf_global_disabled_panels_v1');
    else localStorage.setItem('mf_global_disabled_panels_v1', ORIGINAL);
  });

  it('defaults to an empty list (everything enabled) when nothing is persisted', () => {
    localStorage.removeItem('mf_global_disabled_panels_v1');
    expect(getGloballyDisabledPanels()).toEqual([]);
    expect(isPanelGloballyEnabled('district-lens')).toBe(true);
  });

  it('saveGloballyDisabledPanels persists, and a listed panel id reads disabled', () => {
    saveGloballyDisabledPanels(['district-lens']);
    expect(getGloballyDisabledPanels()).toEqual(['district-lens']);
    expect(isPanelGloballyEnabled('district-lens')).toBe(false);
    expect(isPanelGloballyEnabled('pmix')).toBe(true); // untouched panel stays on
  });

  it('isPanelGloballyEnabled accepts an explicit list (avoids a redundant localStorage read when the caller already has state)', () => {
    expect(isPanelGloballyEnabled('district-lens', ['district-lens'])).toBe(false);
    expect(isPanelGloballyEnabled('district-lens', [])).toBe(true);
  });

  // This function takes no roleId at all, so it cannot bypass anything itself. Since 2026-12-15 the admin/owner
  // exemption lives in canSeePanel/isPanelKilledForRole (tested in dispatch-panel-bundles-2026-12-15.test.js).
  it('the list check itself has no role argument -- the pure list check takes no role, so it reads the same for every caller (admin/owner are exempted one level up, in canSeePanel)', () => {
    saveGloballyDisabledPanels(['district-lens']);
    // isPanelGloballyEnabled's signature doesn't even accept a role -- structurally, there is no
    // bypass path to take. Calling it any number of times gives the same false.
    expect(isPanelGloballyEnabled('district-lens')).toBe(false);
    expect(isPanelGloballyEnabled('district-lens')).toBe(false);
  });
});

describe('syncGloballyDisabledPanelsFromSupabase / pushGloballyDisabledPanelsToSupabase (permissions.js)', () => {
  afterEach(() => { localStorage.removeItem('mf_global_disabled_panels_v1'); });

  it('sync reads org_config key "globally_disabled_panels" and caches it to localStorage', async () => {
    // org_config reads are coalesced now (lib/org-config-batch.js): select('key,data').eq('key', k) resolves to rows.
    const sb = { from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [{ key: 'globally_disabled_panels', data: ['pmix', 'why-engine'] }], error: null }) }) }) };
    const result = await syncGloballyDisabledPanelsFromSupabase(sb);
    expect(result).toEqual(['pmix', 'why-engine']);
    expect(getGloballyDisabledPanels()).toEqual(['pmix', 'why-engine']);
  });

  it('sync with no client, no rows, or a thrown error all resolve to null without crashing (fail-open to "nothing disabled")', async () => {
    expect(await syncGloballyDisabledPanelsFromSupabase(null)).toBe(null);
    const emptySb = { from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    expect(await syncGloballyDisabledPanelsFromSupabase(emptySb)).toBe(null);
    const throwingSb = { from: () => ({ select: () => ({ eq: () => Promise.reject(new Error('down')) }) }) };
    expect(await syncGloballyDisabledPanelsFromSupabase(throwingSb)).toBe(null);
  });

  it('push upserts the list to org_config under the same key, keyed for onConflict semantics', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const sb = { from: () => ({ upsert }) };
    await pushGloballyDisabledPanelsToSupabase(sb, ['district-lens']);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ key: 'globally_disabled_panels', data: ['district-lens'] }));
  });

  it('push with no client is a safe no-op', async () => {
    await expect(pushGloballyDisabledPanelsToSupabase(null, ['district-lens'])).resolves.toBeUndefined();
  });
});
