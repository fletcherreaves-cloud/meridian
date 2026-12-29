// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { isLinkLanding, askOtherTabs, answerOtherTabs } from '../lib/fresh-login.js';
import supabaseSrc from '../lib/supabase.js?raw';

describe('fresh sign-in signals', () => {
  it('recognises only the exact session the emailed link carried', () => {
    expect(isLinkLanding({ access_token: 'a' }, 'a')).toBe(true);
    expect(isLinkLanding({ access_token: 'b' }, 'a')).toBe(false);
    expect(isLinkLanding({ access_token: 'a' }, null)).toBe(false);
    expect(isLinkLanding(null, 'a')).toBe(false);
  });
  it('is loaded before the client that clears the address bar', () => {
    expect(supabaseSrc.indexOf("import './fresh-login.js'")).toBeGreaterThan(-1);
    expect(supabaseSrc.indexOf("import './fresh-login.js'")).toBeLessThan(supabaseSrc.indexOf("import { createClient }"));
  });
  it('an open tab vouches only for the person it signed in, and nobody answers once it is gone', async () => {
    const stop = answerOtherTabs(id => id === 'u1');
    expect(await askOtherTabs('u1', 300)).toBe(true);
    expect(await askOtherTabs('u2', 60)).toBe(false);
    stop();
    expect(await askOtherTabs('u1', 60)).toBe(false);
  });
});
