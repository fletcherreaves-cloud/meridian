// @ts-nocheck
// Machine credential for SAGE's scheduled runs (replaces the SAGE_RUNNER_EMAIL / SAGE_RUNNER_PASSWORD
// human-account sign-in that scripts/sage-run.mjs used). Plain, Deno/Node-agnostic JS -- imported by
// supabase/functions/sage-chat/index.ts and by its Vitest tests (same pattern as scope.js).
//
// Design (memory/finding-sage-runner-token-2026-12-15.md):
//  - ONE single-purpose shared secret, SAGE_RUNNER_TOKEN, held as an edge-function secret AND a
//    GitHub Actions secret of the same name. It is sent in the `x-sage-runner-token` header.
//  - It authenticates ONLY the scheduled-run path of sage-chat (see index.ts): it is never read by
//    any other function, never accepted on a normal chat request, and a request that carries it is
//    handled as a scheduled run or refused -- it never falls through to the user-JWT path.
//  - A scheduled run executes under the identity of the PROMPT OWNER (sage_prompts.created_by_id's
//    profile), never wider, read-only, and the prompt text itself comes from the sage_prompts row,
//    not from the request -- so the token cannot be used as a general "run any text as SAGE".

export const RUNNER_HEADER = 'x-sage-runner-token';
export const MIN_TOKEN_LENGTH = 32;

// Route check: the token is honoured only on the function's own root path. Supabase also serves
// /functions/v1/sage-chat/<anything> to the same function, which must not accept it.
export function isRunnerPath(url) {
  let p = '';
  try { p = new URL(url).pathname; } catch { return false; }
  return /(^|\/)sage-chat\/?$/.test(p);
}

async function sha256(s) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))));
}

// Constant-time comparison. Both sides are hashed to 32 bytes first so the comparison length never
// depends on the secret's length, then every byte is always visited.
export async function constantTimeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

// -> { ok:true } | { ok:false, status, error }. `expected` is the edge secret (may be undefined).
// A missing, empty, or short expected token disables the scheduled path entirely (503) -- never
// "accept anything" and never "accept an empty header".
export async function verifyRunnerToken(provided, expected) {
  if (typeof expected !== 'string' || expected.length < MIN_TOKEN_LENGTH) {
    return { ok: false, status: 503, error: 'Scheduled runs are not configured (SAGE_RUNNER_TOKEN missing or too short).' };
  }
  if (typeof provided !== 'string' || !provided) return { ok: false, status: 401, error: 'Unauthorized' };
  const same = await constantTimeEqual(provided, expected);
  return same ? { ok: true } : { ok: false, status: 401, error: 'Unauthorized' };
}
