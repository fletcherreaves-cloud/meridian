// @vitest-environment happy-dom
// @ts-nocheck
// Every search box has an x that clears it (owner ask, 2026-12-29).
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SearchInput } from '../components/SearchInput.js';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = React.createElement;
const src = path.resolve(__dirname, '..');

async function mount(el) {
  const c = document.createElement('div');
  document.body.appendChild(c);
  await act(async () => { createRoot(c).render(el); });
  return c;
}
const x = c => c.querySelector('[data-search-clear]');

describe('SearchInput', () => {
  it('shows the x only while there is text; pressing it clears, reports the change and keeps the cursor in the box', async () => {
    const seen = vi.fn();
    function Host() {
      const [q, setQ] = React.useState('');
      return h(SearchInput, { value: q, placeholder: 'Search…', onChange: e => { seen(e.target.value); setQ(e.target.value); } });
    }
    const c = await mount(h(Host));
    const input = c.querySelector('input');
    expect(x(c)).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'ada');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(x(c).getAttribute('aria-label')).toBe('Clear search');
    expect(x(c).querySelector('svg[data-ph="x"]')).toBeTruthy();
    await act(async () => { x(c).click(); });
    expect(input.value).toBe('');
    expect(seen).toHaveBeenLastCalledWith('');
    expect(x(c)).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('places the wrapper where the box used to be and keeps the look on the box', async () => {
    const c = await mount(h(SearchInput, { value: 'a', onChange() {}, 'data-k': 'v', style: { flex: '1 1 200px', maxWidth: 320, marginBottom: 8, fontSize: 11, color: 'red' } }));
    const wrap = c.querySelector('[data-search-box]'), input = c.querySelector('input');
    expect(wrap.style.maxWidth).toBe('320px');
    expect(wrap.style.marginBottom).toBe('8px');
    expect(input.style.marginBottom).toBe('');
    expect(input.style.fontSize).toBe('11px');
    expect(input.getAttribute('data-k')).toBe('v');
    expect(x(c).style.color).toBe('red');
  });

  it('hands a ref through to the real input (the quick panel search focuses itself on open)', async () => {
    const ref = React.createRef();
    const c = await mount(h(SearchInput, { ref, value: '', onChange() {} }));
    expect(ref.current).toBe(c.querySelector('input'));
  });
});

describe('every search box in the app uses it', () => {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '__tests__') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) files.push(p);
    }
  })(src);
  it('has no plain input with a search or filter hint', () => {
    const bare = [];
    for (const f of files) {
      const s = fs.readFileSync(f, 'utf8');
      const re = /placeholder:\s*(?:[^'"`\n,]*\?\s*)?['"`](?:🔎 |🔍 )?(?:Search|Filter|Find)\b/g;
      for (let m; (m = re.exec(s));) {
        const open = [...s.slice(Math.max(0, m.index - 420), m.index).matchAll(/h\(SearchInput,|\bh\('input'|\binp\(/g)].pop();
        if (!open || !open[0].includes('SearchInput')) bare.push(path.relative(src, f) + ': ' + m[0]);
      }
    }
    expect(bare).toEqual([]);
  });
});
