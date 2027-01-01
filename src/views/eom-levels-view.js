// @ts-nocheck
// ── One food cost report, four depths: the screen for engine/eom-levels.js ────────────────────────
// Used by the Food-Cost Diagnosis popup and the GM's own "My Store" tab. The store message and the shared link print the same `levels` text.
import * as React from 'react';
import { mdToHtml } from '../utils/markdown.js';
import { LEVELS, plainText } from '../engine/eom-levels.js';
import { Eyebrow, SegmentedPills } from '../components/PersonBadge.js';

const { useState, useEffect } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const TONE = { good: 'var(--good)', warn: 'var(--warn)', info: 'var(--text2)' };
const card = (tone) => ({ background: 'var(--surf2)', border: '1px solid var(--bdr)', borderTop: `3px solid ${TONE[tone] || TONE.info}`, borderRadius: '12px', padding: '18px 20px' });
const btn = (main) => ({ background: main ? 'var(--accent)' : 'none', color: main ? '#1a1400' : 'var(--text2)', border: main ? 'none' : '1px solid var(--bdr2)', borderRadius: '8px', padding: '10px 18px', fontWeight: 700, fontSize: '14px', cursor: 'pointer' });
const line = { fontSize: '14.5px', lineHeight: 1.5, color: 'var(--text2)', marginTop: '8px' };

// The text that Copy and Print use for a depth; null = the full report, which the caller owns.
export const levelText = (levels, depth) => !levels ? null : depth === 'glance' ? levels.glance : depth === 'start' ? levels.start : depth === 'patterns' ? levels.patterns : null;

// Copy and Print take every depth the person has opened, in page order, plus the one on screen now.
export const openedPages = (seen, depth) => LEVELS.filter(l => l.id === depth || (seen || []).includes(l.id));
// [{ id, label, md }] for those pages; `full` is the whole report's own text. Start here opens with every line of Glance, so the two share one sheet.
export const pagesText = (levels, seen, depth, full) => openedPages(seen, depth).filter((l, _, all) => l.id !== 'glance' || !all.some(x => x.id === 'start')).map(l => ({ ...l, md: l.id === 'everything' ? full : levelText(levels, l.id) })).filter(l => l.md);
export const pagesToCopy = pages => pages.map(l => l.id === 'everything' ? l.md : plainText(l.md)).join('\n\n----------\n\n');

export function EomLevels({ levels, depth, onDepth, loading = false, children }) {
  const [n, setN] = useState(0);
  useEffect(() => { setN(0); }, [depth, levels && levels.store]);
  const wait = (loading || !levels) && depth !== 'everything';
  const acts = (levels && levels.actions) || [], a = acts[n];
  const head = levels && h(Eyebrow, null, `${levels.store} · ${levels.month}`);
  const title = (t, size) => div({ style: { fontSize: size, fontWeight: 800, color: 'var(--text)', lineHeight: 1.25, margin: '6px 0 2px' } }, t);

  // --accent is only defined inside Time Off and one theme family, so the page sets the house gold for its own buttons and pills.
  return div({ style: { '--accent': '#f5bc00' } },
    div({ style: { marginBottom: '14px' } }, h(SegmentedPills, { options: LEVELS, value: depth, onChange: onDepth })),
    wait && div({ style: { padding: '28px', textAlign: 'center', color: 'var(--text3)' } }, 'Checking past months…'),

    !wait && depth === 'glance' && div({ style: card(levels.tone) }, head,
      title(levels.headline, '20px'),
      levels.wayBack && div({ style: line }, levels.wayBack),
      levels.good && div({ style: line }, levels.good),
      div({ style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '16px' } },
        h('button', { style: btn(true), onClick: () => onDepth('start') }, acts.length ? 'Start here' : 'See the page'),
        div({ style: { fontSize: '13px', color: 'var(--text3)' } }, acts.length ? `${acts.length} thing${acts.length === 1 ? '' : 's'} to check ${levels.when}` : 'Nothing to recount'))),

    !wait && depth === 'start' && div({ style: card(a ? 'warn' : levels.tone) },
      a
        ? div(null,
            h(Eyebrow, null, `${n + 1} of ${acts.length}`),
            title(a.title, '20px'),
            div({ style: { ...line, color: 'var(--text)' } }, a.what),
            a.where && div({ style: line }, a.where),
            div({ style: line }, h('strong', null, 'Done when '), `${a.done}.`))
        : div(null, head,
            title(acts.length ? "That's the list" : levels.tone === 'good' ? 'Nothing to recount. Nice work.' : 'Nothing to recount', '20px'),
            !acts.length && div({ style: line }, levels.headline),
            levels.tooEarly && div({ style: line }, 'Single items show up here once the count is done.'),
            levels.toysLeft > 0 && div({ style: line }, `Non-Product: ${levels.toysLeft} item${levels.toysLeft === 1 ? '' : 's'} left to count.`),
            levels.skip.length > 0 && div({ style: { marginTop: '14px' } }, h(Eyebrow, null, 'Nothing to do here'), ...levels.skip.map((s, i) => div({ key: i, style: line }, s)))),
      div({ style: { display: 'flex', gap: '10px', marginTop: '18px' } },
        h('button', { style: btn(false), onClick: () => n > 0 ? setN(n - 1) : onDepth('glance') }, 'Back'),
        a && h('button', { style: btn(true), onClick: () => setN(n + 1) }, 'Next'))),

    !wait && depth === 'patterns' && div({ className: 'md-rpt', dangerouslySetInnerHTML: { __html: mdToHtml(levels.patterns) } }),
    depth === 'everything' && children);
}
