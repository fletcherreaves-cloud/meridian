// @ts-nocheck
// Provisional (unconfirmed remembered-role) paint must not record usage under an identity the server has not confirmed -- and
// must not toast the viewer about it.  Real writes still block AND toast; a confirmed session records normally.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { wrapSupabaseClient, setProvisionalMode, setPreviewNotifier } from '../lib/preview-guard.js';

const mkClient = () => { const calls = []; return { calls, from: (t) => ({ insert: (...a) => { calls.push([t, 'insert']); return { ok: true }; }, upsert: (...a) => { calls.push([t, 'upsert']); return { ok: true }; } }) }; };

describe('provisional mode vs usage telemetry', () => {
  let notify; beforeEach(() => { notify = vi.fn(); setPreviewNotifier(notify); setProvisionalMode(false); });
  it('blocks telemetry silently while provisional, records once confirmed', () => {
    const c = mkClient(); const w = wrapSupabaseClient(c);
    setProvisionalMode(true);
    w.from('app_panel_sessions').upsert({}); w.from('app_access_log').insert({});
    expect(c.calls).toEqual([]); expect(notify).not.toHaveBeenCalled();
    setProvisionalMode(false);
    w.from('app_panel_sessions').upsert({});
    expect(c.calls).toEqual([['app_panel_sessions', 'upsert']]);
  });
  it('a real write while provisional is still blocked and toasts', () => {
    const c = mkClient(); const w = wrapSupabaseClient(c);
    setProvisionalMode(true);
    w.from('coaching_cycles').insert({});
    expect(c.calls).toEqual([]); expect(notify).toHaveBeenCalled();
    setProvisionalMode(false);
  });
});
