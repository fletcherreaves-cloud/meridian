// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-08: "could you add this to the in-app help too" -- the Time Off onboarding
// step-by-step (memory/project-timeoff-onboarding-guide.md) as KB_ARTICLES' `timeoff_onboarding_guide`,
// wired to an InfoIcon next to "Apply Auto Grants" on the Users tab (src/views/time-off.js).
//
// Rewritten 2026-12-20 for the Time Off go-live: the article now describes today's code, not the Dec 8
// flow. Where a claim rests on a specific piece of code, the test reads that code too, so the article and
// the code cannot drift apart silently (sign-in + forced password: src/components/AuthGate.js; link and
// code lifetime: supabase/functions/auth-send-email; first year: TIME_OFF_FIRST_YEAR; owner exemption:
// TIME_OFF_EXEMPT_ROLES).
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { KnowledgeBasePanel } from '../engine/forecast.js';
import { KB_ARTICLES } from '../engine/knowledge-base.js';
import { TIME_OFF_FIRST_YEAR } from '../engine/time-off.js';
import { TIME_OFF_EXEMPT_ROLES } from '../engine/time-off-grants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root.unmount()); container.remove(); });

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(KnowledgeBasePanel, { onClose: () => {} })));
}

function openArticle(matchText) {
  const entry = [...container.querySelectorAll('div')]
    .filter(d => d.textContent.includes(matchText)).pop();
  expect(entry, `article matching "${matchText}" not found`).toBeTruthy();
  act(() => { entry.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

const SUMMARY = 'how people go from staged to invited to signed in';
const detail = KB_ARTICLES.timeoff_onboarding_guide.detail;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('Knowledge Base -- timeoff_onboarding_guide (rewritten for go-live, 2026-12-20)', () => {
  it('is findable in the Knowledge Base and opens', () => {
    mount();
    openArticle(SUMMARY);
    expect(container.textContent).toContain('Who this is for');
    expect(container.textContent).toContain('Time Off super admin');
  });

  it('describes sign-in as the code shows it: link or 6-digit code, 7 days, single use, then a password', () => {
    const authGate = read('../components/AuthGate.js');
    const sendEmail = read('../../supabase/functions/_shared/invite-email.js') + read('../../supabase/functions/auth-send-email/index.ts');
    // The code the claims rest on.
    expect(sendEmail).toMatch(/good for 7 days and each works once/);
    expect(sendEmail).toMatch(/\^\\d\{6\}\$/);
    expect(authGate).toContain('export function mustSetPasswordAfterSignIn');
    expect(authGate).toContain('Forgot password?');
    // The article.
    expect(detail).toContain('6-digit code');
    expect(detail).toContain('7 days');
    expect(detail).toContain('works once');
    expect(detail).toContain('create a password');
    expect(detail).toContain('Forgot password?');
    // The Dec 8 wording that is no longer true.
    expect(detail).not.toMatch(/no password/i);
    expect(detail).not.toMatch(/magic.?link/i);
  });

  it('says accounts are made server-side only for staged invites, and every Time Off invite is Time Off only', () => {
    const ensure = read('../../supabase/functions/invite-ensure-user/index.ts');
    expect(ensure).toContain("no_staged_invite");
    expect(ensure).toContain('writeSentinel');
    expect(detail).toContain('Nobody can make their own account');
    expect(detail).toContain('**Time Off only**');
    expect(detail).toContain('saved on the server before the email goes out');
  });

  it('keeps the three states, with invited people already holding an account and their allotments', () => {
    expect(read('../lib/staged-invite-send.js')).toMatch(/creates the account from the staged invite/);
    expect(detail).toContain('**Staged**');
    expect(detail).toContain('**Invited**');
    expect(detail).toContain('**Signed in**');
    expect(detail).toContain('Last login **Never**');
    expect(detail).toContain('date and time');
    expect(detail).not.toContain('NO LOGIN YET');
    expect(detail).not.toContain('handle_new_user');
  });

  it('states the first Time Off year, Oklahoma-only default, Florida switch and owner exemption', () => {
    expect(TIME_OFF_FIRST_YEAR).toBe(2027);
    expect(TIME_OFF_EXEMPT_ROLES).toEqual(['owner']);
    expect(detail).toContain(`starts in **${TIME_OFF_FIRST_YEAR}**`);
    expect(detail).toContain('**Oklahoma only**');
    expect(detail).toContain('**Florida stores in Time Off**');
    expect(detail).toContain('**Owners are exempt**');
    expect(detail).toContain('Admins still get theirs');
  });

  it('covers the Users tab tools: invite waves, Adjust with the Saved flash, Deactivate/Reactivate, Remove invite', () => {
    const view = read('../views/time-off.js');
    expect(view).toContain('flashSaved(row.key, `Saved ${y}`)');
    expect(view).toContain("'Reactivate'");
    expect(view).toContain("'Remove invite'");
    for (const s of ['**Send invites**', '**Needs a real email**', '**Resend invite**', '**Adjust**',
      `**Saved ${TIME_OFF_FIRST_YEAR}**`, '**Deactivate**', '**Deactivated**', '**Reactivate**', '**Remove invite**',
      '**Apply Auto Grants**', '**More**', '**Year** selector']) {
      expect(detail, s).toContain(s);
    }
    // The "app version next to Help" line was removed (owner, 2026-12-20, "remove for now"): Help requests now
    // record the version on their own (helpRequestStamp), so the guide no longer asks anyone to read it out.
    expect(detail).not.toContain('next to **Help**');
  });

  it('renders numbered steps as an ordered list', () => {
    mount();
    openArticle(SUMMARY);
    const ol = container.querySelector('ol');
    expect(ol).toBeTruthy();
    expect(ol.textContent).toContain('Office / Above Store');
  });

  it('names no real person and no email address (public repo)', () => {
    expect(detail).not.toMatch(/@/);
    expect(KB_ARTICLES.timeoff_approving_guide.detail).not.toMatch(/@/);
  });
});
