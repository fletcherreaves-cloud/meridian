// @ts-nocheck
// Request-body whitelist for sage-chat. Plain, Deno/Node-agnostic JS (same pattern as scope.js).
//
// The client is NOT trusted to say anything about instructions, identity or scope. The body may carry:
//   messages  -- the conversation: user/assistant TEXT turns only, size-capped
//   mode      -- 'chat' (the SAGE panel) | 'task' (every other one-shot caller; the default)
//   context   -- three UI hints that cannot carry instructions: view (enum), storeLoc (digits),
//                routePanelId ([a-z0-9-], then looked up in a server-side panel table)
// EVERYTHING else (system, systemPrompt, instructions, role, accessible_locs, scope, tools, model,
// max_tokens, thinking, ...) is ignored -- not read, not validated, not echoed -- and the system
// prompt, role, scope, tool list and model parameters are all built from the verified JWT + profile
// on the server (system-prompt.js / scope.js / index.ts).

export const LIMITS = { maxMessages: 40, maxMessageChars: 60000, maxTotalChars: 200000 };
export const VIEWS = ['store', 'district', 'org', 'command'];
const ROLES = ['user', 'assistant'];

// Neutralise text that tries to impersonate the server's own framing. The server's access block
// opens with a line of three '=' ("=== ACCESS CONTROL ..."), and a model can be tricked by a user
// turn that reproduces it. Also strips control characters (other than newline/tab).
export function neutralizeText(s) {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/={3,}/g, m => m.split('').join(' '))
    .replace(/<\/?\s*(system|developer|instructions?)\b[^>]*>/gi, '[removed]');
}

// content -> plain string, or null when it carries anything but text. A client-sent tool_use /
// tool_result / image / thinking block is refused outright (null), never passed through.
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const b of content) {
      if (!b || typeof b !== 'object' || b.type !== 'text' || typeof b.text !== 'string') return null;
      parts.push(b.text);
    }
    return parts.join('\n');
  }
  return null;
}

// -> { ok:true, messages } | { ok:false, status, error }
export function normalizeMessages(raw, limits = LIMITS) {
  if (!Array.isArray(raw) || !raw.length) return { ok: false, status: 400, error: 'messages must be a non-empty array' };
  if (raw.length > 400) return { ok: false, status: 413, error: 'Conversation too long -- start a new SAGE session.' };

  let out = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    if (!ROLES.includes(m.role)) continue;               // system/developer/tool/... turns are dropped
    const txt = textOf(m.content);
    if (txt === null) return { ok: false, status: 400, error: 'Only plain text messages are accepted.' };
    const clean = neutralizeText(txt).trim();
    if (!clean) continue;
    // Only role + text are rebuilt; any other property on the message (name, cache_control, ...) is dropped.
    out.push({ role: m.role, content: clean });
  }
  // Consecutive same-role turns merge; a conversation must open with and end on a user turn.
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else merged.push({ ...m });
  }
  while (merged.length && merged[0].role !== 'user') merged.shift();
  if (!merged.length || merged[merged.length - 1].role !== 'user') {
    return { ok: false, status: 400, error: 'The last message must be a user message.' };
  }

  const final = merged[merged.length - 1];
  if (final.content.length > limits.maxMessageChars) return { ok: false, status: 413, error: 'Message too long.' };
  // Older turns: truncate an oversized one, then drop the OLDEST turns until the count and total fit.
  let msgs = merged.map((m, i) => (i < merged.length - 1 && m.content.length > limits.maxMessageChars)
    ? { ...m, content: m.content.slice(0, limits.maxMessageChars) + ' [truncated]' } : m);
  const total = (a) => a.reduce((n, m) => n + m.content.length, 0);
  while (msgs.length > 1 && (msgs.length > limits.maxMessages || total(msgs) > limits.maxTotalChars)) msgs = msgs.slice(1);
  while (msgs.length > 1 && msgs[0].role !== 'user') msgs = msgs.slice(1);
  if (total(msgs) > limits.maxTotalChars) return { ok: false, status: 413, error: 'Message too long.' };
  return { ok: true, messages: msgs };
}

// Interactive request (a signed-in user). Never throws.
export function parseChatRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'Invalid request body' };
  const norm = normalizeMessages(body.messages);
  if (!norm.ok) return norm;
  const mode = body.mode === 'chat' ? 'chat' : 'task';

  // Hints are only meaningful (and only read) in chat mode; a value that fails its pattern is dropped, not repaired.
  const c = body.context && typeof body.context === 'object' ? body.context : {};
  const context = {};
  if (VIEWS.includes(c.view)) context.view = c.view;
  if (typeof c.storeLoc === 'string' && /^\d{1,7}$/.test(c.storeLoc.trim())) context.storeLoc = c.storeLoc.trim();
  if (typeof c.routePanelId === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(c.routePanelId)) context.routePanelId = c.routePanelId;
  return { ok: true, messages: norm.messages, mode, context: mode === 'chat' ? context : {}, previewLocs: parsePreviewLocs(body.previewLocs) };
}

// "View as" preview scope sent by the client (card req-1797516000001). It can only NARROW: request-pipeline intersects it with the
// caller's real accessible stores (scope.js narrowScopeToPreview). Absent/null -> no preview. A present value that is not an
// array fails CLOSED (zero stores) rather than being ignored; array entries that are not real store locs are dropped.
export function parsePreviewLocs(raw) {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).filter(l => /^\d{1,7}$/.test(String(l == null ? '' : l).trim())).map(l => String(parseInt(String(l).trim(), 10)));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Scheduled run request (machine credential). The ONLY accepted field is the prompt id; the prompt
// text, owner and scope all come from the sage_prompts row on the server.
export function parseScheduledRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'Invalid request body' };
  const id = typeof body.scheduledPromptId === 'string' ? body.scheduledPromptId.trim() : '';
  if (!UUID.test(id)) return { ok: false, status: 400, error: 'scheduledPromptId (uuid) is required' };
  return { ok: true, scheduledPromptId: id.toLowerCase() };
}
