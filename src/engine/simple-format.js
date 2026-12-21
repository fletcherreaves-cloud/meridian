// @ts-nocheck
// Simple message formatting for Time Off announcements (owner ask, 2026-12-21: "I may want ability
// to format messaging ... take effect where allowed and default to plain text elsewhere").
//
// One small, safe markup subset, parsed in ONE place so the in-app splash, the composer preview,
// the email and the plain-text fallbacks can never disagree about what a message says:
//   **bold**   *italic*   [link text](https://example.com)   "- " or "* " at line start = bullet
//   blank line = new paragraph, single newline = line break
// Never raw HTML: every renderer here escapes text, and links are https:// only.
//
// Dependency-free on purpose: supabase/functions/send-push/push-targets.js imports this same file
// from Deno (the same reach-into-src/engine precedent sage-chat already uses), so the email and the
// app can never drift.

const INLINE_RE = /\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)|\*([^*\n]+?)\*/g;

// -> [{ t: 'text'|'b'|'i'|'a', v: string, href?: string }]
export function parseInline(text) {
  const s = String(text ?? '');
  const out = [];
  let last = 0;
  INLINE_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_RE.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[1] != null) out.push({ t: 'b', v: m[1] });
    else if (m[2] != null) out.push({ t: 'a', v: m[2], href: m[3] });
    else if (m[4] != null) out.push({ t: 'i', v: m[4] });
    last = INLINE_RE.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

const BULLET_RE = /^\s*[-*]\s+(.*)$/;

// -> [{ type: 'p', lines: Inline[][] } | { type: 'ul', items: Inline[][] }]
export function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (!line.trim()) { cur = null; continue; }
    const bm = line.match(BULLET_RE);
    if (bm) {
      if (!cur || cur.type !== 'ul') { cur = { type: 'ul', items: [] }; blocks.push(cur); }
      cur.items.push(parseInline(bm[1]));
    } else {
      if (!cur || cur.type !== 'p') { cur = { type: 'p', lines: [] }; blocks.push(cur); }
      cur.lines.push(parseInline(line));
    }
  }
  return blocks;
}

// True when the text uses any markup, so callers can skip the formatted path for plain messages.
export function hasFormatting(text) {
  return parseBlocks(text).some(b => b.type === 'ul'
    || b.lines.some(l => l.some(tok => tok.t !== 'text')));
}

export function escapeHtmlText(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inlineHtml(tokens) {
  return tokens.map(tok => {
    const v = escapeHtmlText(tok.v);
    if (tok.t === 'b') return `<strong>${v}</strong>`;
    if (tok.t === 'i') return `<em>${v}</em>`;
    if (tok.t === 'a') return `<a href="${escapeHtmlText(tok.href)}" style="color:#0a66c2">${v}</a>`;
    return v;
  }).join('');
}

// Email-safe HTML. `pStyle` lets the email template keep its own paragraph styling.
export function formatToHtml(text, { pStyle = 'margin:0 0 10px' } = {}) {
  return parseBlocks(text).map(b => b.type === 'ul'
    ? `<ul style="margin:0 0 10px;padding-left:20px">${b.items.map(it => `<li>${inlineHtml(it)}</li>`).join('')}</ul>`
    : `<p style="${pStyle}">${b.lines.map(inlineHtml).join('<br>')}</p>`).join('\n');
}

function inlinePlain(tokens) {
  return tokens.map(tok => tok.t === 'a' ? `${tok.v} (${tok.href})` : tok.v).join('');
}

// Plain text for every channel that can't render formatting (bell, device notification, email
// text part): markers removed, bullets as "• ", links as "text (url)".
export function formatToPlain(text) {
  return parseBlocks(text).map(b => b.type === 'ul'
    ? b.items.map(it => `• ${inlinePlain(it)}`).join('\n')
    : b.lines.map(inlinePlain).join('\n')).join('\n\n');
}
