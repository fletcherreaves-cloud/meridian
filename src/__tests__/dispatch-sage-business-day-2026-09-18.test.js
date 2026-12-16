// @ts-nocheck
// SAGE's system prompt built its "Today:" line from calendar-day new Date().toISOString(),
// not businessDate() -- so between midnight and 4am local, SAGE would tell the owner "today"
// is a business day that, by CLAUDE.md's own "business day runs 4am -> 4am" standing rule,
// hasn't started yet. That wrong date then gets used as the actual argument SAGE passes to its
// own query_* tools when asked about "today" -- not just a cosmetic prompt-text issue. Fixed to
// reuse businessDate() (utils/date.js), the same shared ABC-cutover helper every other "today"
// in the app already uses.
//
// Per "would this verification still pass if reverted?": these fixed-clock assertions fail
// against the old new Date().toISOString() code (which would print the calendar date, one day
// ahead of the business date, for the 2am case below).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildSystemPrompt as buildServerPrompt } from '../../supabase/functions/sage-chat/system-prompt.js';
import { businessDateChicago } from '../../supabase/functions/sage-chat/scope.js';
// 2026-12-15: the prompt (and its "Today:" line) is built on the server, in America/Chicago -- the
// district's one timezone -- not from the browser's clock. Same assertions, now through the server path
// exactly as index.ts calls it: buildSystemPrompt({ today: businessDateChicago(), ... }).
const buildSystemPrompt = () => buildServerPrompt({
  mode: 'chat', today: businessDateChicago(), scope: { role: 'owner', restricted: false, allowed: null, name: '' },
});

afterEach(() => { vi.useRealTimers(); });

describe('SAGE system prompt -- business-day-aware "today" (4am ABC cutover)', () => {
  it('at 2am local, "Today:" reports the PREVIOUS calendar day (still the prior business day)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-18T07:00:00Z')); // 02:00 CDT
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('Today: 2026-09-17');
    expect(prompt).not.toContain('Today: 2026-09-18');
  });

  it('at 5am local (past the cutover), "Today:" reports the current calendar day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-18T10:00:00Z')); // 05:00 CDT
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('Today: 2026-09-18');
  });

  it('explains the 4am->4am business-day boundary so SAGE reasons about early-morning hours correctly', () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toMatch(/4:00am\s*->\s*4:00am|4:00am to 4:00am/);
    expect(prompt).toContain('BUSINESS DAY');
  });
});
