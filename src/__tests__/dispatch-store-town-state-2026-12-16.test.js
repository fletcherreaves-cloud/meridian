// @ts-nocheck
// Regional-event alert card showed "undefined, undefined" (2026-12-16). Root cause: STORE_COORDS
// (constants.js) carries only lat/lon/tz for the weather API -- no city, no state -- yet four places
// read STORE_COORDS[loc].city / .state: the regional-event review card and the AI batch prompt in
// analytics.js, the Why Engine's AI lookup (why.js) and the Calendar's upcoming-events search
// (calendar.js). The three AI prompts silently searched every Florida store as Oklahoma, and the
// calendar one sent a blank city. All now read locality.js's storeTownState().
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const sent = [];
vi.mock('../lib/sage-client.js', () => ({
  callSageOnce: vi.fn(async (messages) => { sent.push(messages[0].content); return '[]'; }),
}));

import { STORE_COORDS } from '../constants.js';
import { storeTownState } from '../engine/locality.js';
import { lookupMissEvent } from '../engine/why.js';
import { searchUpcomingEvents } from '../features/calendar.js';

beforeEach(() => { sent.length = 0; });

describe('storeTownState', () => {
  it('knows the town and state of every store in STORE_COORDS', () => {
    const missing = Object.keys(STORE_COORDS).filter(l => !storeTownState(l));
    expect(missing).toEqual([]);
  });
  it('returns the right state, and accepts padded store numbers', () => {
    expect(storeTownState('6178')).toMatchObject({ town: 'Chipley', state: 'FL', stateName: 'Florida', label: 'Chipley, FL' });
    expect(storeTownState('0003708')).toMatchObject({ town: 'Ardmore', state: 'OK', label: 'Ardmore, OK' });
    expect(storeTownState('999999')).toBe(null);
  });
});

describe('AI lookups send the real town and state', () => {
  it('Why Engine lookup for a Florida store searches Florida, not Oklahoma', async () => {
    await lookupMissEvent(new Date('2026-12-10T12:00:00'), '6178', null, () => {}, []);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Chipley');
    expect(sent[0]).toContain('Florida');
    expect(sent[0]).not.toContain('undefined');
  });
  it('Calendar upcoming-events search names the town and state', async () => {
    await searchUpcomingEvents('6178');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Chipley, Florida');
    expect(sent[0]).not.toMatch(/, , |undefined/);
  });
});

describe('no code reads city/state off STORE_COORDS (it has neither)', () => {
  const files = ['src/views/analytics.js', 'src/views/store-dash.js', 'src/engine/why.js', 'src/features/calendar.js'];
  for (const f of files) {
    it(f, () => {
      const src = readFileSync(f, 'utf8');
      // calendar.js's retail-event generator passes (STORE_COORDS[l]||{}).city, which is always null
      // and harmless there (retail events are state-level); left alone so saved events don't change.
      const lines = src.split('\n').filter(l => /STORE_COORDS\[[^\]]+\](\|\|\{\}\))?\.(city|state)\b|\bcoords?\.(city|state)\b/.test(l)
        && !l.includes('expandRetailEvents') && !/stores = LOCS\.map/.test(l));
      expect(lines).toEqual([]);
    });
  }
  it('the regional-event card uses storeTownState', () => {
    const src = readFileSync('src/views/analytics.js', 'utf8');
    expect(src).toContain("const place=storeTownState(event.primaryRow.loc);");
    expect(src).toContain("(place?place.label:'Unknown location')");
  });
});
