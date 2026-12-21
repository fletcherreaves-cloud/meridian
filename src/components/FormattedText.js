// @ts-nocheck
// Renders a message written with the simple formatting in src/engine/simple-format.js (bold,
// italic, https links, bullets, paragraphs) as React elements. No dangerouslySetInnerHTML: every
// piece of text is a React text node, so nothing in a message can become markup.
// Used by the Time Off announcement splash, the composer preview and the admin list.
import * as React from 'react';
import { parseBlocks, FORMAT_COLORS, FORMAT_HIGHLIGHT } from '../engine/simple-format.js';

const h = React.createElement;

function inline(tokens, keyBase) {
  return tokens.map((tok, i) => {
    const key = `${keyBase}-${i}`;
    if (tok.t === 'b') return h('strong', { key }, inline(tok.children, key));
    if (tok.t === 'i') return h('em', { key }, inline(tok.children, key));
    if (tok.t === 'color') return h('span', { key, style: { color: FORMAT_COLORS[tok.color].app } }, inline(tok.children, key));
    if (tok.t === 'hl') return h('span', { key, style: { background: FORMAT_HIGHLIGHT.background, color: FORMAT_HIGHLIGHT.color, padding: '0 2px', borderRadius: 2 } }, inline(tok.children, key));
    if (tok.t === 'a') return h('a', { key, href: tok.href, target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--accent,#f5bc00)', textDecoration: 'underline' } }, tok.v);
    return h(React.Fragment, { key }, tok.v);
  });
}

export function FormattedText({ text, style }) {
  const blocks = parseBlocks(text);
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, ...(style || {}) } },
    blocks.map((b, bi) => b.type === 'img'
      ? h('img', { key: bi, src: b.src, alt: b.alt, loading: 'lazy', style: { display: 'block', maxWidth: '100%', height: 'auto', borderRadius: 8 } })
      : b.type === 'ul'
      ? h('ul', { key: bi, style: { margin: 0, paddingLeft: 20 } },
          b.items.map((it, ii) => h('li', { key: ii }, inline(it, `${bi}-${ii}`))))
      : h('p', { key: bi, style: { margin: 0 } },
          b.lines.flatMap((ln, li) => li ? [h('br', { key: `br${li}` }), ...inline(ln, `${bi}-${li}`)] : inline(ln, `${bi}-${li}`)))));
}
