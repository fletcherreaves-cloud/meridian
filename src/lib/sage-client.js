// @ts-nocheck
// Shared client for the already-deployed `sage-chat` Edge Function -- extracted from
// src/views/sage.js's own SAGE panel so any other panel that wants an AI-generated
// brief/letter can reuse it instead of requiring its own personal Anthropic API key
// (localStorage `mf_anthropic_key`, browser-direct `api.anthropic.com` call). Keeps
// ANTHROPIC_API_KEY server-side and reuses the RBAC scoping + auth `sage-chat`
// already does for every caller.
import { supabase } from './supabase.js';

// 2026-12-15 (owner security ask): sage-chat builds the ENTIRE system prompt on the server and ignores
// any system/instruction field in the request body. So this client no longer sends one. A caller that
// still hands us a one-line persona/format instruction (the ~12 one-shot brief/letter/lookup callers)
// gets it folded into the FIRST user message -- where it is ordinary user text, which is exactly what it
// always effectively was. `mode` ('chat' = the SAGE panel, which gets the full server-built SAGE prompt;
// default 'task' = a minimal server prompt for everything else) and `context` (three validated UI hints:
// view / storeLoc / routePanelId) are the only other fields sent.
export function foldInstructionsIntoMessages(messages, systemPrompt) {
  const instr = String(systemPrompt || '').trim();
  if (!instr) return messages;
  const out = (messages || []).map(m => ({ ...m }));
  const i = out.findIndex(m => m.role === 'user');
  if (i === -1) return [{ role: 'user', content: instr }, ...out];
  out[i] = { ...out[i], content: `Instructions for this request (apply to your whole reply):\n${instr}\n\n---\n\n${out[i].content}` };
  return out;
}

// "View as" preview (card req-1797516000001): while a preview is active App.js sets the stores it is showing, and every SAGE
// request carries them as `previewLocs`. The edge function (sage-chat/scope.js narrowScopeToPreview) intersects them with the
// caller's REAL accessible stores and makes the request read-only -- the client value can only ever narrow, never widen.
// null = no preview; an array (possibly empty = no stores) = narrow to it.
let _previewLocs = null;
export function setSagePreviewScope(locs) { _previewLocs = Array.isArray(locs) ? locs.slice() : null; }
export function getSagePreviewScope() { return _previewLocs; }

export function buildSageRequestBody(messages, systemPrompt, opts = {}) {
  const body = { messages: foldInstructionsIntoMessages(messages, systemPrompt) };
  if (_previewLocs) body.previewLocs = _previewLocs;
  if (opts.mode === 'chat') {
    body.mode = 'chat';
    if (opts.context) body.context = opts.context;
  }
  return body;
}

export async function callSageStream(messages, systemPrompt, onChunk, signal, onStatus, opts = {}) {
  const sbUrl = import.meta.env.VITE_SUPABASE_URL || '';
  if (!sbUrl) throw new Error('VITE_SUPABASE_URL not set — Supabase not configured.');

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error('Not signed in — sign in to use SAGE.');

  const response = await fetch(`${sbUrl}/functions/v1/sage-chat`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(buildSageRequestBody(messages, systemPrompt, opts)),
  });

  if (!response.ok) {
    const err = await response.text().catch(() => String(response.status));
    throw new Error(err || `SAGE error ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') return;
      try {
        const parsed = JSON.parse(data);
        if (parsed.text)   onChunk(parsed.text);
        if (parsed.status && onStatus) onStatus(parsed.status);
        if (parsed.error)  throw new Error(parsed.error);
      } catch (e) { if (e.message && !e.message.startsWith('data:')) throw e; }
    }
  }
}

// Convenience wrapper for callers that just want the final concatenated text (a
// one-shot letter/brief that renders complete or not at all), not a live stream.
export async function callSageOnce(messages, systemPrompt, signal) {
  let full = '';
  await callSageStream(messages, systemPrompt || '', (chunk) => { full += chunk; }, signal);
  return full;
}
