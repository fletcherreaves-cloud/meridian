// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { STREAMS } from '../engine/stream-freshness.js';
import { computeStaleness } from '../../scripts/scheduled-pull-watchdog.mjs';

const mcp = STREAMS.find(s => s.key === 'qsrMcp');
const check = (row, now) => computeStaleness(row, mcp.cadenceDays, new Date(now), mcp.watchdogGraceHours).isStale;

describe('QSRSoft Time Slice lateness limit', () => {
  it('stays quiet until the next morning pull has had time to land', () => {
    expect(check('2026-12-22', '2026-12-23T16:01:00Z')).toBe(false); // the exact moment of the false alarm
    expect(check('2026-12-22', '2026-12-24T11:45:00Z')).toBe(false); // the next pull lands about 11:30 UTC
  });
  it('still alarms the same morning when a pull is missed', () => {
    expect(check('2026-12-22', '2026-12-24T14:30:00Z')).toBe(true);
  });
});
