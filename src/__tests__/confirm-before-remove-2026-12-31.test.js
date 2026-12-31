// @ts-nocheck
// @vitest-environment happy-dom
// Owner ask 2026-12-31: anything that removes or revokes asks first.
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { confirmAction } from '../components/ConfirmDialog.js';
import { answerConfirm } from './helpers/confirm.js';

vi.unmock('../components/TimeOffOverlay.js'); // the real wrapper, not the shared test stand-in
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const ask = async (opts = {}) => { let p; await act(async () => { p = confirmAction({ title: 'Remove this blackout?', body: 'All stores', ...opts }); }); return p && { p }; };

const themed = () => !!document.querySelector('[data-confirm-dialog]').closest('[data-timeoff-overlay]').hasAttribute('data-timeoff-root');

describe('confirmAction', () => {
  it('resolves true only on the action button, and closes', async () => {
    const { p } = await ask({ confirmLabel: 'Remove blackout' });
    expect(document.querySelector('[data-confirm-dialog]').textContent).toContain('All stores');
    expect(document.querySelector('[data-confirm-yes]').textContent).toBe('Remove blackout');
    await answerConfirm(true);
    expect(await p).toBe(true);
    expect(document.querySelector('[data-confirm-dialog]')).toBeNull();
  });
  it('Keep it, Escape and the X all mean no', async () => {
    let r = await ask(); await answerConfirm(false); expect(await r.p).toBe(false);
    r = await ask();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise(x => setTimeout(x, 5)); });
    expect(await r.p).toBe(false);
    r = await ask();
    await act(async () => { document.querySelector('[aria-label="Close"]').click(); await new Promise(x => setTimeout(x, 5)); });
    expect(await r.p).toBe(false);
    expect(document.querySelector('[data-confirm-dialog]')).toBeNull();
  });
  it('a second question answers the first one no', async () => {
    const a = await ask(); const b = await ask({ title: 'Second' });
    expect(await a.p).toBe(false);
    await act(async () => { await new Promise(x => setTimeout(x, 5)); });
    expect(document.querySelectorAll('[data-confirm-dialog]')).toHaveLength(1);
    await answerConfirm(true); expect(await b.p).toBe(true);
  });
  it('uses Time Off colors only when asked', async () => {
    let r = await ask({ timeOff: true }); expect(themed()).toBe(true); await answerConfirm(false);
    r = await ask(); expect(themed()).toBe(false); await answerConfirm(false); await r.p;
  });
});

describe('every delete or revoke in a view asks first', () => {
  // Not one-tap removals: each is behind its own Save, editor or in-page confirm step.
  const OK = new Set(['time-off.js:deletePendingInvites', 'admin.js:deletePanelAccessOverride', 'eom-dashboard.js:deleteEomCountException']);
  it('has a confirm in the handler', () => {
    const dir = path.join(__dirname, '../views');
    const bare = [];
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
      const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
      lines.forEach((l, i) => {
        for (const m of l.matchAll(/await ((?:delete|revoke)[A-Z]\w*)\(/g)) {
          if (OK.has(`${f}:${m[1]}`)) continue;
          if (!/confirm(Action)?\(/.test(lines.slice(Math.max(0, i - 8), i + 1).join('\n'))) bare.push(`${f}:${m[1]}`);
        }
      });
    }
    expect(bare).toEqual([]);
  });
});
