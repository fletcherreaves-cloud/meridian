// @ts-nocheck
// 2026-12-23 — the repository is public, and alert texts used to go to a phone number typed into
// the code. Both are gone (owner request); this keeps either from coming back. It scans every
// tracked text file for a carrier email-to-text address, which is a phone number by definition.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as resend from '../../scripts/lib/resend-notify.mjs';

const CARRIERS = ['txt.att.net', 'mms.att.net', 'vtext.com', 'vzwpix.com', 'tmomail.net', 'messaging.sprintpcs.com'];

describe('no phone numbers in the public repository', () => {
  it('no tracked file holds a real carrier email-to-text address', () => {
    const pattern = `[0-9]{10}@(${CARRIERS.map(c => c.replace(/\./g, '\\.')).join('|')})`;
    let hits = '';
    try { hits = execFileSync('git', ['grep', '-InoE', pattern], { encoding: 'utf8' }); }
    catch (e) { if (e.status !== 1) throw e; } // git grep exits 1 when nothing matches
    // 555 numbers are made up (test data).
    const real = hits.split('\n').filter(Boolean).filter(l => !/:\d{3}555\d{4}@/.test(l)).map(l => l.split(':').slice(0, 2).join(':'));
    expect(real).toEqual([]);
  });

  it('the alert sender has no text-message path', () => {
    expect(resend.SMS_TO).toBeUndefined();
    expect(resend.sendSmsViaCarrierGateway).toBeUndefined();
    expect(resend.EMAIL_TO).toBeTruthy();
  });
});
