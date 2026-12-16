// @ts-nocheck
// Card req-1797442000001, decision 1 (owner, 2026-12-16): the only change to src/lib/supabase.js is a guard so the
// module can be imported in plain Node with env passed in. This proves it imports in REAL Node (a child process --
// vitest itself always has import.meta.env), and that the browser/Vite path is untouched.
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Node 20 (one of CI's two runtimes) has no native WebSocket, and supabase-js builds its realtime
// client inside createClient, so it throws there before the guard under test is reached. The drift
// alert itself runs on Node 22 (drift-alert.yml pins it), which has WebSocket. So on Node 20 the
// child gets the `ws` package (already installed as a supabase-js dependency) as its WebSocket first.
const node = (env) => execFileSync(process.execPath, ['--input-type=module', '-e',
  `if (typeof globalThis.WebSocket === 'undefined') { globalThis.WebSocket = (await import('ws')).default; }
   const m = await import(${JSON.stringify(new URL('../lib/supabase.js', import.meta.url).href)});
   console.log(JSON.stringify({ hasClient: !!m.supabase, hasLoader: typeof m.loadQsrActSummary === 'function' }));
   process.exit(0);`], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 60000 }).trim().split('\n').pop();

describe('src/lib/supabase.js in plain Node', () => {
  it('imports (it used to throw on import.meta.env being undefined) and builds a client from process.env', () => {
    const out = JSON.parse(node({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'k' }));
    expect(out).toEqual({ hasClient: true, hasLoader: true });
  });
  it('with no env it still imports and runs in local-only mode (supabase null)', () => {
    const out = JSON.parse(node({}));
    expect(out).toEqual({ hasClient: false, hasLoader: true });
  });
});

describe('the browser/Vite path is unchanged', () => {
  it('still reads the two literal import.meta.env expressions Vite replaces statically', () => {
    const src = readFileSync('src/lib/supabase.js', 'utf8');
    expect(src).toContain('import.meta.env ? import.meta.env.VITE_SUPABASE_URL');
    expect(src).toContain('import.meta.env ? import.meta.env.VITE_SUPABASE_ANON_KEY');
    // exactly the two env reads at module scope were touched: the process.env fallback appears nowhere else
    expect((src.match(/_nodeEnv/g) || []).length).toBe(3);
  });
  it('with import.meta.env present (vitest/Vite) the client is built from it, not from process.env', async () => {
    vi.resetModules();
    const calls = [];
    vi.doMock('@supabase/supabase-js', () => ({ createClient: (u, k) => { calls.push([u, k]); return { auth: {} }; } }));
    vi.stubEnv('VITE_SUPABASE_URL', 'https://vite.example.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'vite-key');
    const m = await import('../lib/supabase.js');
    expect(m.supabase).toBeTruthy();
    expect(calls[0]).toEqual(['https://vite.example.co', 'vite-key']);
    vi.unstubAllEnvs(); vi.doUnmock('@supabase/supabase-js'); vi.resetModules();
  });
});
