// @ts-nocheck
// src/engine/supabase-health.js — real Supabase-reachability check (2026-12-11).
// See memory/finding-supabase-spend-cap-outage-and-resilience-2026-12-11.md for the incident
// this was built to catch: a spend-cap throttle made every service-role query touching a real
// table hang for 10s+ with zero response, while the bare REST edge endpoint still answered
// fine. These tests exercise the classification boundaries AND the actual query/timeout
// control flow against a mocked supabase-js-shaped client — not just the pure math in
// isolation (CLAUDE.md's "would this verification still pass if the change were reverted"
// standing rule: a test that only checks classifyLatency() can't tell "checkSupabaseHealth
// calls the real query" from "checkSupabaseHealth never queries anything").
import { describe, it, expect, vi } from 'vitest';
import {
  classifyLatency, withBoundedTimeout, checkSupabaseHealth, healthColor, healthLabel,
  HEALTHY_MS, DEGRADED_MS, HEALTH_CHECK_TABLE,
} from '../engine/supabase-health.js';

describe('classifyLatency — pure boundary math', () => {
  it('fast response is healthy', () => {
    expect(classifyLatency(0)).toBe('healthy');
    expect(classifyLatency(HEALTHY_MS)).toBe('healthy');
  });
  it('slower than healthy but still answering is degraded', () => {
    expect(classifyLatency(HEALTHY_MS + 1)).toBe('degraded');
    expect(classifyLatency(DEGRADED_MS)).toBe('degraded');
  });
  it('slower than the degraded ceiling is unreachable', () => {
    expect(classifyLatency(DEGRADED_MS + 1)).toBe('unreachable');
    expect(classifyLatency(60000)).toBe('unreachable');
  });
  it('no measured latency at all (timeout/throw before a number exists) is unreachable, never a false healthy', () => {
    expect(classifyLatency(null)).toBe('unreachable');
    expect(classifyLatency(undefined)).toBe('unreachable');
    expect(classifyLatency(NaN)).toBe('unreachable');
    expect(classifyLatency(Infinity)).toBe('unreachable');
    expect(classifyLatency(-5)).toBe('unreachable');
  });
});

describe('healthColor / healthLabel', () => {
  it('maps each status to a distinct color and label', () => {
    expect(healthColor('healthy')).not.toBe(healthColor('degraded'));
    expect(healthColor('degraded')).not.toBe(healthColor('unreachable'));
    expect(healthLabel('healthy')).toMatch(/reach/i);
    expect(healthLabel('unreachable')).toMatch(/unreach/i);
  });
});

// A minimal supabase-js-shaped query-builder stub: thenable (so `await` on it resolves),
// optionally supports .abortSignal(), and lets a test control exactly what resolves/rejects
// and when — including never resolving at all, the real 2026-12-11 hang shape.
function makeBuilder({ resolveWith, rejectWith, neverResolves = false, supportsAbort = true } = {}) {
  let signal = null;
  const builder = {
    abortSignal: supportsAbort ? (s) => { signal = s; return builder; } : undefined,
    then(resolve, reject) {
      if (neverResolves) {
        // Simulate a real hang: only ever settle if the caller's AbortController fires.
        if (signal) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
        return; // otherwise: never calls resolve or reject — a genuine hang
      }
      if (rejectWith) return reject(rejectWith);
      resolve(resolveWith ?? { error: null });
    },
  };
  return builder;
}

describe('withBoundedTimeout', () => {
  it('resolves normally when the query answers before the timeout', async () => {
    const builder = makeBuilder({ resolveWith: { error: null, data: 'ok' } });
    const result = await withBoundedTimeout(builder, 1000);
    expect(result).toEqual({ error: null, data: 'ok' });
  });

  it('a query that never resolves is cut off at the timeout and reported as a timeout, not left hanging forever', async () => {
    const builder = makeBuilder({ neverResolves: true });
    await expect(withBoundedTimeout(builder, 30)).rejects.toThrow(/timed out after 30ms/);
  });

  it('a real rejection (not a timeout) is passed through with its own message, not relabeled as a timeout', async () => {
    const builder = makeBuilder({ rejectWith: new Error('ECONNRESET') });
    await expect(withBoundedTimeout(builder, 1000)).rejects.toThrow('ECONNRESET');
  });

  it('works even when the builder has no .abortSignal (does not throw on a missing method)', async () => {
    const builder = makeBuilder({ resolveWith: { error: null }, supportsAbort: false });
    const result = await withBoundedTimeout(builder, 1000);
    expect(result).toEqual({ error: null });
  });
});

describe('checkSupabaseHealth', () => {
  it('no client configured reads as unreachable with a clear reason, not silently skipped', async () => {
    const r = await checkSupabaseHealth(null);
    expect(r.status).toBe('unreachable');
    expect(r.latencyMs).toBeNull();
    expect(r.error).toMatch(/no supabase client/i);
  });

  it('a fast, error-free response against the real table/query shape is healthy', async () => {
    let queriedTable = null;
    const client = {
      from: (table) => {
        queriedTable = table;
        return { select: () => ({ limit: () => makeBuilder({ resolveWith: { error: null } }) }) };
      },
    };
    const r = await checkSupabaseHealth(client);
    expect(r.status).toBe('healthy');
    expect(queriedTable).toBe(HEALTH_CHECK_TABLE);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.error).toBeNull();
  });

  it('a Postgres/PostgREST error response is unreachable with the real error message, not a generic one', async () => {
    const client = {
      from: () => ({ select: () => ({ limit: () => makeBuilder({ resolveWith: { error: { message: 'relation does not exist' } } }) }) }),
    };
    const r = await checkSupabaseHealth(client);
    expect(r.status).toBe('unreachable');
    expect(r.error).toBe('relation does not exist');
  });

  it('a genuine hang (the real 2026-12-11 symptom — no response at all) is classified unreachable via the timeout, not left pending', async () => {
    const client = {
      from: () => ({ select: () => ({ limit: () => makeBuilder({ neverResolves: true }) }) }),
    };
    const r = await checkSupabaseHealth(client, { timeoutMs: 25 });
    expect(r.status).toBe('unreachable');
    expect(r.error).toMatch(/timed out after 25ms/);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  }, 2000);

  it('a slow but answering query is degraded, not healthy and not unreachable', async () => {
    const client = {
      from: () => ({
        select: () => ({
          limit: () => ({
            then: (resolve) => {
              // Simulate real latency by resolving after a short real delay, placing the
              // measured latency between HEALTHY_MS and DEGRADED_MS using a controllable clock.
              resolve({ error: null });
            },
          }),
        }),
      }),
    };
    vi.spyOn(Date, 'now')
      .mockReturnValueOnce(1000) // start
      .mockReturnValueOnce(1000 + HEALTHY_MS + 500); // end — inside the degraded band
    const r = await checkSupabaseHealth(client);
    expect(r.status).toBe('degraded');
    vi.restoreAllMocks();
  });
});
