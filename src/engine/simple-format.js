// @ts-nocheck
// Simple message formatting for Time Off announcements (owner ask, 2026-12-21: "I may want ability
// to format messaging ... take effect where allowed and default to plain text elsewhere").
//
// One small, safe markup subset, parsed in ONE place so the in-app splash, the composer preview,
// the email and the plain-text fallbacks can never disagree about what a message says:
//   **bold**   *italic*   [link text](https://example.com)   "- " or "* " at line start = bullet
//   {red:text} {orange:text} {green:text} {blue:text} = colored text (owner ask 2026-12-21)
//   ==text== = highlighted text
//   ![description](https://<project>.supabase.co/storage/v1/object/public/announcement-images/...)
//     on its own line = a picture. Only pictures from the announcement-images bucket are allowed,
//     never an arbitrary image URL (owner ask 2026-12-21; one picture per announcement in the UI).
//   blank line = new paragraph, single newline = line break
// Styles nest: **{red:Closed}** is bold red. Colors are a fixed palette, never a free value.
// Never raw HTML: every renderer here escapes text, and links are https:// only.
//
// Dependency-free on purpose: supabase/functions/send-push/push-targets.js imports this same file
// from Deno (the same reach-into-src/engine precedent sage-chat already uses), so the email and the
// app can never drift.

// Colors: email gets the hex (white background); the app uses theme tokens so the text stays
// readable in light and dark mode.
export const FORMAT_COLORS = {
  red:    { email: '#c62828', app: 'var(--crit)' },
  orange: { email: '#c2410c', app: 'var(--warn)' },
  green:  { email: '#15803d', app: 'var(--good)' },
  blue:   { email: '#1d4ed8', app: 'var(--blue)' },
};
// Highlight is the same pale yellow with dark text everywhere, so it reads on any background.
export const FORMAT_HIGHLIGHT = { background: '#fde68a', color: '#1f2937' };

const COLOR_NAMES = Object.keys(FORMAT_COLORS).join('|');
// Order matters: bold before italic; color and highlight are matched as whole spans.
const INLINE_RE = new RegExp(
  '\\*\\*([^*\\n]+?)\\*\\*'                                     // 1 bold
  + '|\\{(' + COLOR_NAMES + '):([^{}\\n]+)\\}'                      // 2,3 color
  + '|==([^=\\n]+?)=='                                              // 4 highlight
  + '|\\[([^\\]\\n]+)\\]\\((https:\\/\\/[^\\s)]+)\\)'    // 5,6 link
  + '|\\*([^*\\n]+?)\\*',                                         // 7 italic
  'g');

// -> [{ t: 'text', v } | { t: 'b'|'i'|'hl', children } | { t: 'color', color, children }
//     | { t: 'a', v, href }]
export function parseInline(text, depth = 0) {
  const s = String(text ?? '');
  if (depth > 4) return s ? [{ t: 'text', v: s }] : [];
  const re = new RegExp(INLINE_RE.source, 'g');
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[1] != null) out.push({ t: 'b', children: parseInline(m[1], depth + 1) });
    else if (m[2] != null) out.push({ t: 'color', color: m[2], children: parseInline(m[3], depth + 1) });
    else if (m[4] != null) out.push({ t: 'hl', children: parseInline(m[4], depth + 1) });
    else if (m[5] != null) out.push({ t: 'a', v: m[5], href: m[6] });
    else if (m[7] != null) out.push({ t: 'i', children: parseInline(m[7], depth + 1) });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

const BULLET_RE = /^\s*[-*]\s+(.*)$/;
export const ANNOUNCEMENT_IMAGE_BUCKET = 'announcement-images';
const IMAGE_RE = /^\s*!\[([^\]\n]*)\]\((https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/announcement-images\/[A-Za-z0-9/_.-]+)\)\s*$/;
export function isAnnouncementImageUrl(url) {
  return IMAGE_RE.test(`![](${url})`);
}
export function imageMarkup(url, alt = 'Picture') {
  return `![${String(alt).replace(/[\[\]\n]/g, '')}](${url})`;
}

// -> [{ type: 'p', lines: Inline[][] } | { type: 'ul', items: Inline[][] } | { type: 'img', src, alt }]
export function parseBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    if (!line.trim()) { cur = null; continue; }
    const im = line.match(IMAGE_RE);
    if (im) { blocks.push({ type: 'img', alt: im[1] || 'Picture', src: im[2] }); cur = null; continue; }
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
  return parseBlocks(text).some(b => b.type === 'ul' || b.type === 'img'
    || b.lines.some(l => l.some(tok => tok.t !== 'text')));
}

export function escapeHtmlText(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inlineHtml(tokens) {
  return tokens.map(tok => {
    if (tok.t === 'b') return `<strong>${inlineHtml(tok.children)}</strong>`;
    if (tok.t === 'i') return `<em>${inlineHtml(tok.children)}</em>`;
    if (tok.t === 'color') return `<span style="color:${FORMAT_COLORS[tok.color].email}">${inlineHtml(tok.children)}</span>`;
    if (tok.t === 'hl') return `<span style="background:${FORMAT_HIGHLIGHT.background};color:${FORMAT_HIGHLIGHT.color};padding:0 2px;border-radius:2px">${inlineHtml(tok.children)}</span>`;
    if (tok.t === 'a') return `<a href="${escapeHtmlText(tok.href)}" style="color:#0a66c2">${escapeHtmlText(tok.v)}</a>`;
    return escapeHtmlText(tok.v);
  }).join('');
}

// Email-safe HTML. `pStyle` lets the email template keep its own paragraph styling.
export function formatToHtml(text, { pStyle = 'margin:0 0 10px' } = {}) {
  return parseBlocks(text).map(b => b.type === 'img'
    ? `<p style="margin:0 0 12px"><img src="${escapeHtmlText(b.src)}" alt="${escapeHtmlText(b.alt)}" style="display:block;max-width:100%;height:auto;border-radius:6px;border:0"></p>`
    : b.type === 'ul'
    ? `<ul style="margin:0 0 10px;padding-left:20px">${b.items.map(it => `<li>${inlineHtml(it)}</li>`).join('')}</ul>`
    : `<p style="${pStyle}">${b.lines.map(inlineHtml).join('<br>')}</p>`).join('\n');
}

function inlinePlain(tokens) {
  return tokens.map(tok => tok.t === 'a' ? `${tok.v} (${tok.href})` : tok.children ? inlinePlain(tok.children) : tok.v).join('');
}

// Plain text for every channel that can't render formatting (bell, device notification, email
// text part): markers removed, bullets as "• ", links as "text (url)".
export function formatToPlain(text) {
  return parseBlocks(text).filter(b => b.type !== 'img').map(b => b.type === 'ul'
    ? b.items.map(it => `• ${inlinePlain(it)}`).join('\n')
    : b.lines.map(inlinePlain).join('\n')).join('\n\n');
}
