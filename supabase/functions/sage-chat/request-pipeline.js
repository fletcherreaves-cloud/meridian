// @ts-nocheck
// The ONE place a sage-chat request turns into (conversation, mode, verified scope, system prompt,
// tool list). index.ts's Deno.serve calls resolveRequest() and nothing else decides any of those, so
// the Vitest suite can drive a hostile request body through the exact function production runs
// (dependencies -- Supabase auth, the profile / prompt lookups, the env token -- are injected).
//
// Trust rules, in order of authority:
//   1. WHO the caller is  -> the credential only: a verified Supabase user JWT -> that user's profile
//      row, or the machine token -> the saved prompt's OWNER's profile row. Never the body.
//   2. WHAT they asked    -> the whitelisted parts of the body (request-guard.js): conversation text,
//      mode enum, three UI hints. (Scheduled runs: only a prompt id; the text is the saved prompt's.)
//   3. HOW SAGE behaves   -> system-prompt.js / tool-policy.js, server-side. Any client system /
//      systemPrompt / instructions / role / accessible_locs / scope / tools / model field is not read.

import { deriveScope, businessDateChicago, narrowScopeToPreview } from './scope.js';
import { buildSystemPrompt } from './system-prompt.js';
import { parseChatRequest, parseScheduledRequest } from './request-guard.js';
import { RUNNER_HEADER, isRunnerPath, verifyRunnerToken } from './runner-auth.js';
import { toolsForMode } from './tool-policy.js';

const fail = (status, error) => ({ ok: false, status, error });

// deps: { getUser(token)->{id}|null, loadProfile(id)->row|null, loadPrompt(id)->row|null,
//         liveFieldDefs()->map|null, runnerToken: string|undefined, tools: [], now?: Date }
export async function resolveRequest({ headers, url, readBody }, deps) {
  const runnerHeader = headers.get(RUNNER_HEADER);

  if (runnerHeader !== null) {
    // Scheduled run: handled as one or refused -- never falls through to the JWT path.
    if (!isRunnerPath(url)) return fail(404, 'Not found');
    const auth = await verifyRunnerToken(runnerHeader, deps.runnerToken);
    if (!auth.ok) return fail(auth.status, auth.error);
    const rawBody = await readBody();
    if (rawBody === undefined) return fail(400, 'Invalid JSON');
    const parsed = parseScheduledRequest(rawBody);
    if (!parsed.ok) return fail(parsed.status, parsed.error);

    // The prompt TEXT and its OWNER both come from the sage_prompts row, not the request.
    const row = await deps.loadPrompt(parsed.scheduledPromptId);
    if (!row) return fail(404, 'Scheduled prompt not found');
    if (!row.schedule_enabled) return fail(403, 'Prompt is not scheduled');
    if (!row.created_by_id) return fail(403, 'Prompt has no owner -- a scheduled run needs an owner whose access it can inherit');
    const owner = deriveScope(await deps.loadProfile(row.created_by_id), row.created_by_id);
    if (!owner.ok) return fail(403, `Prompt owner cannot run scheduled prompts (${owner.reason})`);
    const conv = parseChatRequest({ messages: [{ role: 'user', content: String(row.prompt_text || '') }] });
    if (!conv.ok) return fail(conv.status, conv.error);
    const mode = 'scheduled';
    return {
      ok: true, mode, scope: owner, messages: conv.messages,
      systemPrompt: buildSystemPrompt({ mode, scope: owner, today: businessDateChicago(deps.now), context: {} }),
      tools: toolsForMode(deps.tools, mode),
    };
  }

  // Interactive request: verified Supabase user JWT.
  const token = (headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return { ok: false, status: 401, error: 'Unauthorized — session token required' };
  let derived;
  try {
    const user = await deps.getUser(token);
    if (!user) return fail(401, 'Unauthorized');
    // FAIL CLOSED: no readable profile / disabled / merged => 403.
    derived = deriveScope(await deps.loadProfile(user.id), user.id);
  } catch (e) {
    return fail(401, 'Unauthorized');
  }
  if (!derived.ok) return fail(403, 'No active Meridian profile for this account');
  const rawBody = await readBody();
  if (rawBody === undefined) return fail(400, 'Invalid JSON');
  const parsed = parseChatRequest(rawBody);
  if (!parsed.ok) return fail(parsed.status, parsed.error);

  // A "View as" preview narrows the verified scope (intersection only) and makes the request read-only.
  const scoped = narrowScopeToPreview(derived, parsed.previewLocs);
  return {
    ok: true, mode: parsed.mode, scope: scoped, messages: parsed.messages,
    // Tool-policy mode: a preview runs read-only exactly like a scheduled run (no log_event, no save_finding).
    toolMode: scoped.previewing ? 'preview' : parsed.mode,
    systemPrompt: buildSystemPrompt({
      mode: parsed.mode, scope: scoped, today: businessDateChicago(deps.now), context: parsed.context,
      liveFieldDefs: parsed.mode === 'chat' ? await deps.liveFieldDefs() : null,
    }),
    tools: toolsForMode(deps.tools, scoped.previewing ? 'preview' : parsed.mode),
  };
}
