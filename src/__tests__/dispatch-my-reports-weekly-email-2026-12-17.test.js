// @vitest-environment happy-dom
// @ts-nocheck
// Card req-1797366000009: "Any report can be set to email weekly from My Reports." Renders the REAL
// ReportsHub (My Reports tab) and drives the real controls. Nothing here can send mail: the screen only
// records a setting; the sender is tested in dispatch-report-email-sender-2026-12-17.test.js.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ReportsHub } from '../views/reports-hub.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const SUBS_KEY = 'mf_report_subs';
let container, root;
beforeEach(() => { try { localStorage.clear(); } catch {} container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => { root.unmount(); }); container.remove(); });

async function mount(props = {}) {
  await act(async () => { root.render(React.createElement(ReportsHub, { sees: () => true, onOpenPanel: () => {}, onLaunchSubscription: () => {}, onClose: () => {}, ...props })); });
  await act(async () => { await Promise.resolve(); });
  const tab = [...container.querySelectorAll('button')].find(b => b.textContent.includes('My Reports'));
  await act(async () => { tab.click(); });
  await act(async () => { await Promise.resolve(); });
}
const click = async (el) => { await act(async () => { el.click(); }); await act(async () => { await Promise.resolve(); }); };
const change = async (el, value) => {
  const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event('change', { bubbles: true })); });
};
const btn = (text) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(text));
// The admin panel is a lazy chunk: poll for it rather than sleeping a fixed time (a loaded machine is slower).
const until = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await act(async () => { await new Promise(r => setTimeout(r, 25)); }); } return fn(); };
const saved = () => JSON.parse(localStorage.getItem(SUBS_KEY) || '[]');

describe('My Reports: Email me weekly', () => {
  it('a saved report gets a day, an hour (CT) and a format, and they persist on the entry', async () => {
    await mount();
    await click(btn('Save to My Reports'));
    const sub = saved()[0];
    expect(sub.email).toBeUndefined(); // nothing is emailed until the person asks
    const box = container.querySelector(`[data-email-enable="${sub.id}"]`);
    expect(box).toBeTruthy();
    await click(box);
    await change(container.querySelector(`[data-email-dow="${sub.id}"]`), '5');
    await change(container.querySelector(`[data-email-hour="${sub.id}"]`), '15');
    await change(container.querySelector(`[data-email-format="${sub.id}"]`), 'xlsx');
    expect(saved()[0].email).toEqual({ enabled: true, dow: 5, hourCt: 15, format: 'xlsx' });
    expect(container.querySelector(`[data-email-hour="${sub.id}"]`).textContent).toContain('3 PM CT');
    expect([...container.querySelectorAll(`[data-email-format="${sub.id}"] option`)].map(o => o.textContent)).toEqual(['PDF', 'CSV', 'Excel']);
  });

  it('says plainly that sending is off while the kill switch is not on', async () => {
    await mount();
    await click(btn('Save to My Reports'));
    const sub = saved()[0];
    expect(container.querySelector(`[data-email-off-line="${sub.id}"]`)).toBeNull(); // not enabled yet, no line
    await click(container.querySelector(`[data-email-enable="${sub.id}"]`));
    expect(container.querySelector(`[data-email-off-line="${sub.id}"]`).textContent).toBe('Email sending is off, nothing will be sent yet.');
  });

  it('any of the hub reports can be saved and set to email weekly, not just the five legacy ones', async () => {
    await mount();
    const pick = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Forecast accuracy'));
    expect(pick, 'Forecast accuracy offered in Build a report').toBeTruthy();
    await click(pick);
    await click(btn('Save to My Reports'));
    const sub = saved()[0];
    expect(sub).toMatchObject({ report: 'forecast-accuracy', hub: true });
    await click(container.querySelector(`[data-email-enable="${sub.id}"]`));
    expect(saved()[0].email.enabled).toBe(true);
  });

  it('only offers the reports the reader can open (same gate as the hub)', async () => {
    await mount({ sees: (p) => p.id === 'forecast-reports' || p.id === 'above-store' });
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent);
    expect(labels.some(t => t.includes('Forecast accuracy'))).toBe(true);
    expect(labels.some(t => t.includes('Pay rate history'))).toBe(false);
  });

  it('shows the kill switch and dry-run log to admin/owner only, defaulting to OFF', async () => {
    await mount({ canManageReportEmail: true });
    await until(() => container.querySelector('[data-email-switch-state]'));
    const panel = container.querySelector('[data-report-email-admin]');
    expect(panel).toBeTruthy();
    expect(panel.querySelector('[data-email-switch-state]').getAttribute('data-email-switch-state')).toBe('off');
    expect(panel.textContent).toContain('Email sending is off, nothing will be sent yet.');
  });
  it('does not mount the admin panel for anyone else', async () => {
    await mount({ canManageReportEmail: false });
    await act(async () => { await new Promise(r => setTimeout(r, 100)); });
    expect(container.querySelector('[data-report-email-admin]')).toBeNull();
  });
});
