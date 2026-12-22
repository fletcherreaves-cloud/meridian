// @ts-nocheck
// Owner, 2026-12-22: the upload summary "should say qtr hourly now since we require it". The label must match what
// checkDarUploadShape accepts: 96 quarter-hour rows load, a 24-row hourly export is held back.
import { describe, it, expect } from 'vitest';
import { detectType } from '../parsers/index.js';

describe('Daily Activity Report upload label', () => {
  it('says quarter-hourly', () => {
    expect(detectType('Daily Activity Report 12-22-2026.xlsx')).toMatchObject({ type: 'dar', label: 'Daily Activity Report (Qtr Hourly)' });
  });
});
