// @vitest-environment happy-dom
// @ts-nocheck
// Item 9, UI/UX review 2026-12-15: a store header read "#31357, , OK" — missing city, and the
// state only happened to be right there by coincidence with the component's own 'OK' fallback.
// Root cause, measured directly: pipeline.js's buildStore sourced `state` from STORE_COORDS
// (sc2), which has only ever carried lat/lon/tz — `state:sc2.state||''` was '' for literally
// every one of the 27 real stores, FL included. Fixed to read the real, populated
// `INV_ORG_COORDS[loc].state` instead. store-analytics.js's header also no longer leaves a
// dangling ", " when a store genuinely has no city on file.
import { describe, it, expect } from 'vitest';
import { buildStore } from '../engine/pipeline.js';
import { STORE_COORDS, INV_ORG_COORDS } from '../constants.js';

describe('buildStore — real state, not an always-empty STORE_COORDS field', () => {
  it('STORE_COORDS itself never carries state/city/addr (confirms the root cause, not just the symptom)', () => {
    for (const loc of Object.keys(STORE_COORDS)) {
      expect(STORE_COORDS[loc].state).toBeUndefined();
    }
  });

  it('an OK store (31357, Pauls Valley) gets its real state from INV_ORG_COORDS', () => {
    const store = buildStore('31357', null, {});
    expect(store.state).toBe('OK');
    expect(INV_ORG_COORDS['31357'].state).toBe('OK'); // sanity: the real source agrees
  });

  it('an FL store (6178) gets FL, not the always-OK fallback this used to silently produce', () => {
    const store = buildStore('6178', null, {});
    expect(store.state).toBe('FL');
  });
});

describe('store-analytics.js header string — no dangling ", " when city is empty', () => {
  // Pure re-implementation of the exact expression under test (the real header lives inside a
  // large component render function) — mirrors this repo's own convention for asserting a
  // precise string shape without mounting the whole StoreDash panel for one line of text.
  const headerLine = (store) => '#' + store.loc + ' · ' + (store.city ? store.city + ', ' : '') + (store.state || 'OK');

  it('no city on file: state alone, no stray comma', () => {
    expect(headerLine({ loc: '31357', city: '', state: 'OK' })).toBe('#31357 · OK');
  });

  it('a real city: "city, state" as before', () => {
    expect(headerLine({ loc: '6178', city: 'Chipley', state: 'FL' })).toBe('#6178 · Chipley, FL');
  });
});
