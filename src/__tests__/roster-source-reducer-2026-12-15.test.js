// @ts-nocheck
// The active-roster provenance transitions (engine/roster-source.js), tested behaviorally -- App.js has no mount
// harness, so its rosterSource state is a thin shell over this pure reducer.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  initialRosterSource, rosterSourceReduce as R, isRosterKnown, ROSTER_WATCHDOG_MS,
  ROSTER_PENDING, ROSTER_PERSISTED, ROSTER_CLOUD, ROSTER_FALLBACK,
} from '../engine/roster-source.js';

const cloud = (appSettings) => ({ type: 'cloud', cfg: appSettings === undefined ? {} : { app_settings: appSettings } });

describe('initialRosterSource', () => {
  it('persisted only for a NON-EMPTY saved storeLifecycle; {} / missing / junk are pending', () => {
    expect(initialRosterSource({ storeLifecycle: { '18213': '2026-11-10' } })).toBe(ROSTER_PERSISTED);
    expect(initialRosterSource({ storeLifecycle: {} })).toBe(ROSTER_PENDING);   // the saved DEF_SETTINGS default is not proof
    expect(initialRosterSource({})).toBe(ROSTER_PENDING);
    expect(initialRosterSource(null)).toBe(ROSTER_PENDING);
  });
});

describe('rosterSourceReduce', () => {
  it('pending -> fallback on the 10 s watchdog, on no Supabase, and on a failed fetch', () => {
    expect(ROSTER_WATCHDOG_MS).toBe(10000);
    for (const t of ['watchdog', 'noSupabase', 'cloudFailed']) expect(R(ROSTER_PENDING, { type: t })).toBe(ROSTER_FALLBACK);
  });
  it('a cloud row WITH a storeLifecycle key upgrades pending AND fallback to cloud (explicit {} counts: nothing closed)', () => {
    expect(R(ROSTER_PENDING, cloud({ storeLifecycle: { '18213': '2026-11-10' } }))).toBe(ROSTER_CLOUD);
    expect(R(ROSTER_FALLBACK, cloud({ storeLifecycle: { '18213': '2026-11-10' } }))).toBe(ROSTER_CLOUD);
    expect(R(ROSTER_PENDING, cloud({ storeLifecycle: {} }))).toBe(ROSTER_CLOUD);
    expect(R(ROSTER_FALLBACK, cloud({ storeLifecycle: {} }))).toBe(ROSTER_CLOUD);
  });
  it('a cloud row with NO storeLifecycle key (owner never set one) or no row at all is NOT known -> fallback', () => {
    expect(R(ROSTER_PENDING, cloud({ theme: 'x' }))).toBe(ROSTER_FALLBACK);       // absent key != explicit {}
    expect(R(ROSTER_PENDING, cloud(undefined))).toBe(ROSTER_FALLBACK);            // no app_settings row
    expect(R(ROSTER_PENDING, { type: 'cloud', cfg: null })).toBe(ROSTER_FALLBACK);
    expect(isRosterKnown(R(ROSTER_PENDING, cloud({ theme: 'x' })))).toBe(false);
  });
  it('known sources never downgrade (persisted stays persisted, cloud stays cloud) on any failure/absent-key event', () => {
    for (const known of [ROSTER_PERSISTED, ROSTER_CLOUD]) {
      for (const ev of [{ type: 'watchdog' }, { type: 'noSupabase' }, { type: 'cloudFailed' }, cloud(undefined), cloud({ theme: 'x' })]) {
        expect(R(known, ev)).toBe(known);
      }
    }
    expect(R(ROSTER_PERSISTED, cloud({ storeLifecycle: {} }))).toBe(ROSTER_CLOUD);    // ...but a real cloud value wins
  });
  it('fallback stays fallback on watchdog/failure; unknown events are ignored', () => {
    expect(R(ROSTER_FALLBACK, { type: 'watchdog' })).toBe(ROSTER_FALLBACK);
    expect(R(ROSTER_PENDING, { type: 'nonsense' })).toBe(ROSTER_PENDING);
    expect(R(ROSTER_PENDING, undefined)).toBe(ROSTER_PENDING);
  });
  it('known = persisted | cloud only', () => {
    expect([ROSTER_PENDING, ROSTER_PERSISTED, ROSTER_CLOUD, ROSTER_FALLBACK].map(isRosterKnown)).toEqual([false, true, true, false]);
  });
});

describe('App.js is a thin shell over the reducer (no mount harness -> wiring check) and its notice is built from the fallback data', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../app/App.js'), 'utf8');
  it('every rosterSource transition goes through rosterSourceReduce; the old inline setRosterSource logic is gone', () => {
    expect(src).toMatch(/_setRosterSource\(s=>rosterSourceReduce\(s,ev\)\)/);
    expect(src).toMatch(/dispatchRoster\(\{type:'noSupabase'\}\)/);
    expect(src).toMatch(/dispatchRoster\(\{type:'cloud',cfg\}\)/);
    expect(src).toMatch(/dispatchRoster\(\{type:'watchdog'\}\),ROSTER_WATCHDOG_MS/);
    expect(src).not.toMatch(/(?<!_)setRosterSource\(/);
  });
  it('the fallback notice reads FALLBACK_STORE_LIFECYCLE + store names and calls itself a last-known default (no hardcoded Lindsay text)', () => {
    expect(src).toMatch(/built-in last-known default: '\s*\n?\s*\+Object\.entries\(FALLBACK_STORE_LIFECYCLE\)/);
    expect(src).not.toMatch(/Lindsay-Wal-Mart, closed 2026-11-10/);
  });
});
