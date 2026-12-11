import { describe, it, expect } from 'vitest';
import { buildAppNotification, isNotificationVisible, isNotificationForUser, resolvedKeys, newlyOpenedKeys, SEVERITY_COLOR, SEVERITIES }
  from '../engine/app-notifications.js';

describe('buildAppNotification', () => {
  it('builds a minimal row with sane defaults', () => {
    const row = buildAppNotification({ type: 'signal_anomaly', title: 'Sales down 30%' });
    expect(row).toEqual({
      type: 'signal_anomaly', loc: null, period: null, severity: 'info',
      title: 'Sales down 30%', detail: null, link: null, resolve_key: null, payload: null,
      notify_push: false, notify_email: false,
    });
  });

  it('carries every optional field through', () => {
    const row = buildAppNotification({
      type: 'sync_failure', loc: 3708, period: '2026-10', severity: 'crit',
      title: 'LifeLenz pull failing', detail: '3 days stale', link: 'data-manager',
      resolveKey: 'sync_failure:lifelenz-pull', payload: { streamId: 'lifelenz' },
    });
    expect(row).toEqual({
      type: 'sync_failure', loc: '3708', period: '2026-10', severity: 'crit',
      title: 'LifeLenz pull failing', detail: '3 days stale', link: 'data-manager',
      resolve_key: 'sync_failure:lifelenz-pull', payload: { streamId: 'lifelenz' },
      notify_push: true, notify_email: true,
    });
  });

  it('falls back to info for an unrecognized severity rather than throwing', () => {
    const row = buildAppNotification({ type: 'x', title: 't', severity: 'bogus' });
    expect(row.severity).toBe('info');
  });

  it('throws on a missing type or title -- a producer bug, not user input', () => {
    expect(() => buildAppNotification({ title: 't' })).toThrow(/type/);
    expect(() => buildAppNotification({ type: 'x' })).toThrow(/title/);
  });

  it('SEVERITY_COLOR/SEVERITIES cover exactly the three severities the UI renders', () => {
    expect(SEVERITIES).toEqual(['crit', 'warn', 'info']);
    expect(Object.keys(SEVERITY_COLOR).sort()).toEqual(['crit', 'info', 'warn']);
  });
});

describe('buildAppNotification — delivery defaults by severity ("where appropriate and valuable")', () => {
  it('crit defaults to BOTH push and email', () => {
    const row = buildAppNotification({ type: 'x', title: 't', severity: 'crit' });
    expect(row.notify_push).toBe(true);
    expect(row.notify_email).toBe(true);
  });
  it('warn defaults to push only', () => {
    const row = buildAppNotification({ type: 'x', title: 't', severity: 'warn' });
    expect(row.notify_push).toBe(true);
    expect(row.notify_email).toBe(false);
  });
  it('info defaults to neither -- in-app only', () => {
    const row = buildAppNotification({ type: 'x', title: 't', severity: 'info' });
    expect(row.notify_push).toBe(false);
    expect(row.notify_email).toBe(false);
  });
  it('an explicit notifyPush/notifyEmail always overrides the severity default', () => {
    const row = buildAppNotification({ type: 'x', title: 't', severity: 'info', notifyPush: true, notifyEmail: true });
    expect(row.notify_push).toBe(true);
    expect(row.notify_email).toBe(true);
    const row2 = buildAppNotification({ type: 'x', title: 't', severity: 'crit', notifyPush: false, notifyEmail: false });
    expect(row2.notify_push).toBe(false);
    expect(row2.notify_email).toBe(false);
  });
});

describe('isNotificationVisible', () => {
  it('is true for a fresh row', () => {
    expect(isNotificationVisible({ title: 't' })).toBe(true);
  });
  it('is false once dismissed or cleared', () => {
    expect(isNotificationVisible({ dismissed_at: '2026-10-12T00:00:00Z' })).toBe(false);
    expect(isNotificationVisible({ cleared_at: '2026-10-12T00:00:00Z' })).toBe(false);
  });
  it('is false for a null/undefined row', () => {
    expect(isNotificationVisible(null)).toBe(false);
    expect(isNotificationVisible(undefined)).toBe(false);
  });
});

// This is the "general, not EOM-specific" proof -- a synthetic type (sync_failure) no live
// producer writes yet, run through the exact same pure logic a real producer would call.
describe('resolvedKeys — the auto-clear primitive, proven generic with a synthetic type', () => {
  const row = (key, extra = {}) => ({ type: 'sync_failure', resolve_key: key, ...extra });

  it('clears a key no longer in the producer\'s current still-open set', () => {
    const prior = [row('sync_failure:lifelenz'), row('sync_failure:qsrsoft')];
    // Producer re-ran: lifelenz recovered, qsrsoft is still failing.
    expect(resolvedKeys(prior, ['sync_failure:qsrsoft'])).toEqual(['sync_failure:lifelenz']);
  });

  it('clears nothing when every prior key is still open', () => {
    const prior = [row('a'), row('b')];
    expect(resolvedKeys(prior, ['a', 'b'])).toEqual([]);
  });

  it('clears everything when the producer reports nothing open at all', () => {
    const prior = [row('a'), row('b')];
    expect(resolvedKeys(prior, [])).toEqual(['a', 'b']);
  });

  it('ignores rows with no resolve_key (one-shot events, nothing to auto-clear)', () => {
    const prior = [row(null), { type: 'sync_failure' }];
    expect(resolvedKeys(prior, [])).toEqual([]);
  });

  it('ignores rows already dismissed or cleared -- never re-clears or double-processes', () => {
    const prior = [row('a', { dismissed_at: '2026-10-12T00:00:00Z' }), row('b', { cleared_at: '2026-10-12T00:00:00Z' })];
    expect(resolvedKeys(prior, [])).toEqual([]);
  });

  it('de-duplicates when the same resolve_key appears on more than one prior row', () => {
    const prior = [row('a'), row('a')];
    expect(resolvedKeys(prior, [])).toEqual(['a']);
  });
});

// newlyOpenedKeys is resolvedKeys' pure counterpart: given the producer's current still-open
// keys and its own prior open rows, returns the keys that need a brand-new row inserted.
describe('newlyOpenedKeys — the insert primitive, symmetric with resolvedKeys', () => {
  const row = (key, extra = {}) => ({ type: 'sync_failure', resolve_key: key, ...extra });

  it('flags a key with no matching prior open row', () => {
    const prior = [row('sync_failure:lifelenz')];
    expect(newlyOpenedKeys(['sync_failure:lifelenz', 'sync_failure:qsrsoft'], prior))
      .toEqual(['sync_failure:qsrsoft']);
  });

  it('flags nothing when every current key already has an open prior row', () => {
    const prior = [row('a'), row('b')];
    expect(newlyOpenedKeys(['a', 'b'], prior)).toEqual([]);
  });

  it('flags everything when there are no prior rows at all', () => {
    expect(newlyOpenedKeys(['a', 'b'], [])).toEqual(['a', 'b']);
  });

  it('treats a dismissed or cleared prior row as not open -- re-flags its key as new', () => {
    const prior = [row('a', { dismissed_at: '2026-10-12T00:00:00Z' }), row('b', { cleared_at: '2026-10-12T00:00:00Z' })];
    expect(newlyOpenedKeys(['a', 'b'], prior)).toEqual(['a', 'b']);
  });

  it('de-duplicates when the same current key appears twice', () => {
    expect(newlyOpenedKeys(['a', 'a'], [])).toEqual(['a']);
  });

  it('returns nothing when the producer reports no current keys', () => {
    expect(newlyOpenedKeys([], [row('a')])).toEqual([]);
  });
});

// Added 2026-12-06 (Time Off notification dispatch) -- app_notifications.target_user_ids existed
// on the schema (panel-ownership's own notifyPanelOwners) before this, but nothing actually
// filtered BELL VISIBILITY by it -- only push delivery (app-notification-delivery.mjs) read it.
// A Time Off request approve/deny is a genuinely personal event, so the bell has to stop
// broadcasting it to every signed-in user; this is the pure predicate the loader/UI both use.
describe('isNotificationForUser', () => {
  it('is visible to everyone when target_user_ids is absent -- every pre-existing broadcast producer, unchanged', () => {
    expect(isNotificationForUser({ type: 'movers_down' }, 'u1')).toBe(true);
    expect(isNotificationForUser({ type: 'movers_down', target_user_ids: null }, 'u1')).toBe(true);
    expect(isNotificationForUser({ type: 'movers_down', target_user_ids: [] }, 'u1')).toBe(true);
  });

  it('is visible to everyone when target_user_ids is absent even with no viewer id at all', () => {
    expect(isNotificationForUser({ type: 'movers_down' }, null)).toBe(true);
  });

  it('is visible ONLY to a listed target when target_user_ids is set', () => {
    const row = { type: 'time_off', target_user_ids: ['approver-1'] };
    expect(isNotificationForUser(row, 'approver-1')).toBe(true);
    expect(isNotificationForUser(row, 'someone-else')).toBe(false);
    expect(isNotificationForUser(row, null)).toBe(false);
  });

  it('supports more than one target (panel-ownership\'s own OR-with-target_roles use case)', () => {
    const row = { type: 'panel_ownership', target_user_ids: ['a', 'b'] };
    expect(isNotificationForUser(row, 'a')).toBe(true);
    expect(isNotificationForUser(row, 'b')).toBe(true);
    expect(isNotificationForUser(row, 'c')).toBe(false);
  });

  it('is false for a falsy row rather than throwing', () => {
    expect(isNotificationForUser(null, 'u1')).toBe(false);
    expect(isNotificationForUser(undefined, 'u1')).toBe(false);
  });
});
