// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — Forecast Brief (analytics.js's LocationBrief)
// owner notes: (1) add a wait-screen/progress indicator while it's generating (owner report: it
// "looks frozen for minutes with no feedback"); (2) add a location/patch scope selector; (3) —
// the one that matters most — show the actual math/methodology behind any "$X–$Y annualized
// opportunity" claim rather than just asserting the number. Renders the REAL LocationBrief.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { openLocationPicker } from './helpers/open-location-picker.js';
import { STORE_NAMES } from '../constants.js';
import { districtOpportunity, trailing6moRange, annualizedFromSixMo } from '../engine/opportunity-district.js';

// `emitChunk` delivers a chunk WITHOUT finishing the call (same shape as the real streaming
// fetch -- the promise stays pending while chunks keep arriving); `finishStream` resolves it,
// same as reaching the real "[DONE]" sentinel. Kept separate so a test can observe the
// mid-stream "still generating" state before the call ever completes.
let emitChunk, finishStream;
const callSageStream = vi.fn((messages, systemPrompt, onChunk) => new Promise(res => {
  emitChunk = (text) => onChunk(text);
  finishStream = () => res();
}));
vi.mock('../lib/sage-client.js', () => ({
  callSageStream: (...a) => callSageStream(...a),
  callSageOnce: vi.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LOC_A = Object.keys(STORE_NAMES)[0];
const LOC_B = Object.keys(STORE_NAMES)[1];
const STORES = [
  { loc: LOC_A, p: { t2w: 0.02, t6w: 0.01, oepe: 180, tpph: 6.2, laborPct: 0.24 }, t: {}, opsScore: 85 },
  { loc: LOC_B, p: { t2w: -0.01, t6w: 0.03, oepe: 190, tpph: 5.9, laborPct: 0.25 }, t: {}, opsScore: 80 },
];
const DS = { loaded: true };

let container, root;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  callSageStream.mockClear();
});

async function mount(props) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const { LocationBrief } = await import('../views/analytics.js');
  await act(async () => {
    root.render(React.createElement(LocationBrief, {
      stores: STORES, ds: DS, settings: {}, onClose: () => {}, ...props,
    }));
  });
}

function clickGenerate() {
  const btn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('Generate'));
  expect(btn, 'Generate button not found').toBeTruthy();
  return act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('LocationBrief — real location/patch scope selector', () => {
  // 2026-12-14 UPDATE (location-selector rollout) -- this call site (mode:'full', multi:true)
  // converted from variant:'dropdown' (a native <select multiple> listbox) to variant:'checklist'
  // (circle rows), per the owner's "make sure they both have the circle selection options" ask.
  it('renders a real LocationSelector (circle-row checklist), not just fixed scope buttons', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    expect(container.querySelector('select[multiple]')).toBeNull();
    const storeRows = (await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]');
    expect(storeRows.length, 'expected real store circle rows').toBeGreaterThan(0);
  }, 20000);

  it('narrowing the scope selector to one store changes the Generate button label and the locs sent', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    const storeRow = [...(await openLocationPicker(container)).querySelectorAll('[role="checkbox"][data-kind="store"]')]
      .find(r => r.textContent.includes(LOC_A));
    expect(storeRow, 'expected a circle row for LOC_A').toBeTruthy();
    await act(async () => { storeRow.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Custom (1 store)');
    await clickGenerate();
    const context = callSageStream.mock.calls[0][0][0].content;
    expect(context).toContain('DATA (1 location):');
  }, 20000);
});

describe('LocationBrief — wait-screen / progress while generating', () => {
  it('shows a live elapsed-time progress readout before any text streams in, not a static message', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    await clickGenerate();
    expect(container.textContent).toMatch(/\d+s elapsed/);
  }, 20000);

  it('renders the partial brief text live as chunks stream in, with a trailing cursor, while the call is still pending', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    await clickGenerate();
    await act(async () => { emitChunk('Partial sentence so far'); });
    expect(container.textContent).toContain('Partial sentence so far');
    expect(container.textContent).toContain('▌');
    await act(async () => { finishStream(); });
  }, 20000);
});

describe('LocationBrief — real measured opportunity math, not an asserted number', () => {
  it('shows a "The Math" box whose figures equal a direct districtOpportunity()/annualizedFromSixMo() call on the same inputs', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    await clickGenerate();

    const range = trailing6moRange();
    const expected = districtOpportunity(DS, [], [LOC_A, LOC_B], range);
    const expectedAnnualized = annualizedFromSixMo(expected.district.total$);

    expect(container.textContent).toContain('The Math Behind Any $ Claim Below');
    expect(container.textContent).toContain(range.s);
    expect(container.textContent).toContain(range.e);
    expect(container.textContent).toContain('$' + Math.round(expected.district.labor$).toLocaleString());
    expect(container.textContent).toContain('$' + Math.round(expected.district.food$).toLocaleString());
    expect(container.textContent).toContain('$' + Math.round(expected.district.gc$).toLocaleString());
    expect(container.textContent).toContain('$' + Math.round(expectedAnnualized).toLocaleString());
  }, 20000);

  it('instructs the AI to cite the measured figure verbatim rather than inventing its own', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    await clickGenerate();
    const context = callSageStream.mock.calls[0][0][0].content;
    expect(context).toContain('MEASURED OPPORTUNITY');
    expect(context).toMatch(/never your own estimate|do not estimate or invent/);
  }, 20000);

  it('the math box stays visible once the brief finishes generating, next to the final text', async () => {
    await mount({ scope: 'district', scopeLabel: 'Test District' });
    await clickGenerate();
    await act(async () => { emitChunk('Final brief text.'); finishStream(); });
    expect(container.textContent).toContain('The Math Behind Any $ Claim Below');
    expect(container.textContent).toContain('Final brief text.');
  }, 20000);
});
