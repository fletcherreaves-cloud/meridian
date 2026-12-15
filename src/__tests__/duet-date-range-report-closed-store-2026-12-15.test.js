// @vitest-environment happy-dom
// @ts-nocheck
// Duet card 5 review (risk 1, non-Home panels): the Date Range Report's "All stores" run walks every loc with data
// in ds.storeIds, then looked each one up in the ACTIVE `stores` prop and skipped the miss -- so a window that
// reached back to days a since-closed store traded silently dropped its real sales. App now hands the report the
// built closed stores as a separate `closedStores` prop (never listed in the picker).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { DateRangeReport } = await import('../views/analytics.js');
const h = React.createElement;
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); container = root = undefined; });

const mk = (loc, name) => ({ loc, name, p: { oepe: 150, tpph: 5, laborPct: 0.2, avgCheck: 10 }, t: { tOepe: 140 }, opsScore: 80, ctrlScore: 80, findings: [] });
function rowsFor(loc, sales) {
  const out = [];
  for (let i = 3; i <= 8; i++) { const d = new Date(); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0); out.push({ loc, date: d, sales, lySales: sales, gc: 100 }); }
  return out;
}
async function run(props) {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  const ds = { loaded: true, storeIds: ['3708', '18213'], targets: {}, monthlyTargets: {}, laborIdx: {}, opsIdx: {}, ctrlIdx: {}, laborByLoc: {}, opsByLoc: {}, ctrlByLoc: {}, darByLoc: {}, wxByDate: {}, weatherIdx: {}, laborRows: [], opsRows: [], ctrlRows: [], weatherRows: [], darRows: [], lastActual: {}, qsrActSummaryRows: [...rowsFor('3708', 1000), ...rowsFor('18213', 2000)] };
  act(() => root.render(h(DateRangeReport, { ds, settings: {}, userEvents: [], onClose() {}, onOpenStore() {}, ...props })));
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate Report'));
  await act(async () => { btn.click(); await new Promise(r => setTimeout(r, 600)); });
  return container.textContent;
}

describe('Date Range Report keeps a closed store\'s traded days', () => {
  it('with closedStores supplied, the closed store\'s row (and its sales) is in the report', async () => {
    const t = await run({ stores: [mk('3708', 'Ardmore-Broadway')], closedStores: [mk('18213', 'Lindsay-Wal-Mart')] });
    expect(t).toContain('Lindsay-Wal-Mart');
    expect(t).toContain('Ardmore-Broadway');
  });
  it('control (what the bug did): without closedStores the closed store is silently dropped', async () => {
    const t = await run({ stores: [mk('3708', 'Ardmore-Broadway')], closedStores: [] });
    expect(t).toContain('Ardmore-Broadway');
    expect(t).not.toContain('Lindsay-Wal-Mart');
  });
});
