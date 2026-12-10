// @ts-nocheck
// scripts/weekly-platform-digest-send.mjs — orchestration smoke test. Stubs the Supabase env to
// empty BEFORE the dynamic import (module-scope `safeCreateClient` call runs at import time —
// same precedent eom-digest-notify.test.js already established) so this never makes a real
// network call, and points PLATFORM_DIGEST_LOG at a real temp file so the bundle-size section
// exercises the real file-read path end to end.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { appendBundleSizeEntry } from '../../scripts/lib/bundle-size-history.mjs';

let dir;
afterEach(() => { if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; } });

describe('buildDigest — end-to-end with no Supabase configured (CI-less local run)', () => {
  it('still produces a valid, non-crashing digest, with Stream Health present (it needs no Supabase for a null fetchLatest result) and the data-dependent sections gracefully absent', async () => {
    dir = mkdtempSync(join(tmpdir(), 'platform-digest-test-'));
    const logPath = join(dir, 'bundle-size-history.jsonl');
    appendBundleSizeEntry(logPath, { date: '2026-12-03', eagerKB: 780, entryKB: 400, budgetKB: 850, buildId: 'aaa' });
    appendBundleSizeEntry(logPath, { date: '2026-12-10', eagerKB: 786.6, entryKB: 402, budgetKB: 850, buildId: 'bbb' });

    vi.stubEnv('PLATFORM_DIGEST_LOG', logPath);
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');

    const { buildDigest } = await import('../../scripts/weekly-platform-digest-send.mjs');
    const { subject, html } = await buildDigest(new Date('2026-12-10T15:00:00Z'));

    expect(subject).toContain('2026-12-10');
    // No Supabase -> fetchLatest always resolves null -> every non-paused stream reads
    // maximally stale, but the SECTION still renders (it's a real, if alarming, result).
    expect(html).toContain('Stream Health');
    // Crash reports / least-used panels both need a real Supabase client -> gracefully absent,
    // never a crash and never a placeholder claiming data exists.
    expect(html).toContain('Not available this run');
    // Bundle history WAS read from a real file on disk -> real numbers show up.
    expect(html).toContain('786.6');
  });
});
