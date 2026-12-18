// @vitest-environment happy-dom
// @ts-nocheck
// v6.243: the Knowledge Base text loads on first click, not at startup. The vitest setup file
// pre-registers it (so ~50 older tests render synchronously); THIS file clears that registration to
// exercise the real cold path: a click while the chunk is in flight must show a fallback, never throw,
// and then swap to the real article once it resolves. Also covers a failed load.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
let container, root;
beforeEach(() => { delete globalThis.__mfKB; vi.resetModules(); });
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = null; });
const mount = el => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); act(() => { root.render(el); }); };
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5)); });

describe('InfoIcon cold path', () => {
  it('renders the icon with the real title before the KB loads, shows a fallback, then the real article', async () => {
    const { InfoIcon } = await import('../components/InfoIcon.js');
    const { KB_INDEX } = await import('../engine/kb-index.js');
    const key = Object.keys(KB_INDEX)[0];
    mount(h(InfoIcon, { articleKey: key }));
    expect(globalThis.__mfKB).toBeUndefined();
    const icon = container.querySelector('span[title^="Click for details"]');
    expect(icon.getAttribute('title')).toBe('Click for details: ' + KB_INDEX[key]);
    act(() => { icon.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Loading...');           // fallback, no throw
    await flush();
    expect(globalThis.__mfKB).toBeTruthy();
    expect(container.textContent).not.toContain('Loading...');
    expect(container.textContent).toContain(KB_INDEX[key]);          // real article card
  });
  it('unknown key renders nothing, same as before', async () => {
    const { InfoIcon } = await import('../components/InfoIcon.js');
    mount(h(InfoIcon, { articleKey: 'no_such_article' }));
    expect(container.innerHTML).toBe('');
  });
  it('KnowledgeBasePanel shows a loading backdrop, then the real panel', async () => {
    const { KnowledgeBasePanel } = await import('../components/InfoIcon.js');
    mount(h(KnowledgeBasePanel, { onClose: () => {} }));
    expect(container.textContent).toContain('Loading Knowledge Base');
    await flush();
    expect(container.textContent).toContain('Knowledge Base');
    expect(container.textContent).toContain('Select an article');
  });
  it('a failed chunk load closes the panel and never throws', async () => {
    vi.doMock('../engine/knowledge-base.js', () => { throw new Error('chunk load failed'); });
    const { KnowledgeBasePanel } = await import('../components/InfoIcon.js');
    const onClose = vi.fn();
    mount(h(KnowledgeBasePanel, { onClose }));
    await flush();
    expect(onClose).toHaveBeenCalled();
    vi.doUnmock('../engine/knowledge-base.js');
  });
});
