// @ts-nocheck
// scripts/supabase-health-check.mjs — exercises runHealthCheck() end-to-end (real control flow:
// probe -> write attempt -> returned result) against a mocked supabase-js-shaped client, per
// CLAUDE.md's "would this verification still pass if the change were reverted" rule: a test
// that only unit-tests checkSupabaseHealth() can't tell "the script records its result" from
// "the script never writes anything."
import { describe, it, expect, vi } from 'vitest';
import { runHealthCheck } from '../../scripts/supabase-health-check.mjs';

function okBuilder(resolveWith) {
  const b = { abortSignal: () => b, then: (resolve) => resolve(resolveWith) };
  return b;
}
function hangingBuilder() {
  let signal = null;
  const b = {
    abortSignal: (s) => { signal = s; return b; },
    then: (resolve, reject) => { if (signal) signal.addEventListener('abort', () => reject(new Error('aborted'))); },
  };
  return b;
}

describe('runHealthCheck', () => {
  it('a healthy probe is recorded to supabase_health_checks with the real upsert shape', async () => {
    const upsertCalls = [];
    const client = {
      from: (table) => ({
        select: () => ({ limit: () => okBuilder({ error: null }) }),
        upsert: (row, opts) => { upsertCalls.push({ table, row, opts }); return okBuilder({ error: null }); },
      }),
    };
    const { result, writeError } = await runHealthCheck(client);
    expect(result.status).toBe('healthy');
    expect(writeError).toBeNull();
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0].table).toBe('supabase_health_checks');
    expect(upsertCalls[0].row).toMatchObject({ id: 'latest', status: 'healthy', error: null });
    expect(upsertCalls[0].opts).toEqual({ onConflict: 'id' });
  });

  it('an unreachable probe (a real hang, the 2026-12-11 shape) still attempts the write, and reports the probe status regardless of whether the write itself succeeds', async () => {
    let fromCallCount = 0;
    const client = {
      from: (table) => {
        fromCallCount++;
        if (table === 'org_config') return { select: () => ({ limit: () => hangingBuilder() }) };
        // The write-back ALSO hangs during a real outage (every table-touching query hung,
        // writes included, per the finding file) — must not throw unhandled or hang the test.
        return { upsert: () => hangingBuilder() };
      },
    };
    const { result, writeError } = await runHealthCheck(client, { timeoutMs: 20 });
    expect(result.status).toBe('unreachable');
    expect(result.error).toMatch(/timed out after 20ms/);
    expect(writeError).toMatch(/timed out after 20ms/);
    expect(fromCallCount).toBe(2); // probe + write attempt both really happened
  }, 2000);

  it('no client at all is unreachable and never attempts a write (nothing to write to)', async () => {
    const { result, writeError } = await runHealthCheck(null);
    expect(result.status).toBe('unreachable');
    expect(writeError).toMatch(/no supabase client/i);
  });

  it('a write that errors (not hangs) is surfaced as writeError without throwing, and does not change the probe result', async () => {
    const client = {
      from: (table) => ({
        select: () => ({ limit: () => okBuilder({ error: null }) }),
        upsert: () => okBuilder({ error: { message: 'permission denied for table supabase_health_checks' } }),
      }),
    };
    const { result, writeError } = await runHealthCheck(client);
    expect(result.status).toBe('healthy');
    expect(writeError).toBe('permission denied for table supabase_health_checks');
  });
});
