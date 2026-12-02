// @ts-nocheck
// Dispatch 2026-12-01: detectType() had NO filename rule at all for a standalone FOB/Food
// Cost report -- QSRSoft's real export is literally named "Food Over Base ...xlsx", never
// "FOB". Every such upload fell through to type:'unknown', requiring a manual type pick in
// the upload dialog -- believed to be the real cause of fob_rows/Supervisor Rollup's
// food-cost MTD figures sitting 30 days stale (nobody knew the auto-detect was silently
// missing this report entirely). Confirmed against the owner's own real export
// (Food_Over_Base_2026-11-01_to_2026-11-30.xlsx, a workbook with a literal "FOB" sheet) --
// now detects as type:'fob' and parseFOBData() already knows how to read that sheet by name,
// so no parser change was needed, only this filename rule.
import { describe, it, expect } from 'vitest';
import { detectType } from '../parsers/index.js';

const EMPTY_WB = { SheetNames: [], Sheets: {} };

describe('detectType — FOB / Food Cost report ("Food Over Base" filename)', () => {
  it('detects the real QSRSoft export filename shape as type:fob', () => {
    const det = detectType('Food_Over_Base_2026-11-01_to_2026-11-30.xlsx', EMPTY_WB);
    expect(det.type).toBe('fob');
    expect(det.confidence).toBe('high');
  });

  it('also matches the space-separated filename form', () => {
    const det = detectType('Food Over Base 2026-11-01 to 2026-11-30.xlsx', EMPTY_WB);
    expect(det.type).toBe('fob');
  });

  it('is case-insensitive', () => {
    const det = detectType('FOOD_OVER_BASE_2026-11.XLSX', EMPTY_WB);
    expect(det.type).toBe('fob');
  });

  it('does not fire for an unrelated filename containing neither phrase', () => {
    const det = detectType('Operations Report 2026-11-01 to 2026-11-30.xlsx', EMPTY_WB);
    expect(det.type).not.toBe('fob');
  });
});
