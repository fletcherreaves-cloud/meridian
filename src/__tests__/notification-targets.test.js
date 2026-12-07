// @ts-nocheck
// 2026-12-07 (Time Off push dispatch) — unit tests for scripts/lib/notification-targets.mjs, the
// pure target-resolution logic shared between scripts/lib/app-notification-delivery.mjs (Node) and
// supabase/functions/send-push/push-targets.js (Deno, via a plain relative import). See that
// module's own header comment for why it has zero imports.
import { describe, it, expect } from 'vitest';
import { resolveTargetUserIds, filterSubscriptionsByUserIds } from '../../scripts/lib/notification-targets.mjs';

describe('resolveTargetUserIds', () => {
  it('returns null (broadcast) when neither target_user_ids nor target_roles is set', () => {
    expect(resolveTargetUserIds({ title: 't' }, [])).toBeNull();
  });

  it('returns the target_user_ids as a Set, ignoring profiles entirely', () => {
    const result = resolveTargetUserIds({ target_user_ids: ['u1', 'u2'] }, null);
    expect(result).toEqual(new Set(['u1', 'u2']));
  });

  it('target_user_ids wins outright over an also-set target_roles', () => {
    const result = resolveTargetUserIds({ target_user_ids: ['u1'], target_roles: ['gm'] }, [{ id: 'u2', role: 'gm', accessible_locs: null }]);
    expect(result).toEqual(new Set(['u1']));
  });

  it('an empty target_user_ids array is treated as absent, falling through to target_roles', () => {
    const profiles = [{ id: 'u1', role: 'gm', accessible_locs: null }];
    const result = resolveTargetUserIds({ target_user_ids: [], target_roles: ['gm'] }, profiles);
    expect(result).toEqual(new Set(['u1']));
  });

  it('target_roles filters by role AND accessible_locs covering the row\'s loc', () => {
    const profiles = [
      { id: 'u-match', role: 'gm', accessible_locs: ['3708'] },
      { id: 'u-wrong-store', role: 'gm', accessible_locs: ['9999'] },
      { id: 'u-wrong-role', role: 'vp', accessible_locs: null },
      { id: 'u-unrestricted', role: 'gm', accessible_locs: null },
    ];
    const result = resolveTargetUserIds({ target_roles: ['gm'], loc: '3708' }, profiles);
    expect(result).toEqual(new Set(['u-match', 'u-unrestricted']));
  });
});

describe('filterSubscriptionsByUserIds', () => {
  const subs = [{ user_id: 'u1' }, { user_id: 'u2' }];

  it('passes every subscription through unchanged for null (broadcast)', () => {
    expect(filterSubscriptionsByUserIds(subs, null)).toEqual(subs);
  });

  it('filters down to the eligible Set', () => {
    expect(filterSubscriptionsByUserIds(subs, new Set(['u2']))).toEqual([{ user_id: 'u2' }]);
  });

  it('returns [] for an empty eligible Set, not broadcast', () => {
    expect(filterSubscriptionsByUserIds(subs, new Set())).toEqual([]);
  });

  it('handles a null/undefined subs list safely', () => {
    expect(filterSubscriptionsByUserIds(null, null)).toEqual([]);
    expect(filterSubscriptionsByUserIds(undefined, new Set(['u1']))).toEqual([]);
  });
});
