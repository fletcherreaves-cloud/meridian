// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, 2026-12-08: "could you add this to the in-app help too" -- the Time Off onboarding
// step-by-step (memory/project-timeoff-onboarding-guide.md) added to KB_ARTICLES
// (src/engine/forecast.js) as `timeoff_onboarding_guide`, and wired to a real InfoIcon next to
// "Apply Auto Grants" on the Users tab (src/views/time-off.js), not a brand-new help surface.
// Verified against the same real code paths the memory doc itself cites.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { KnowledgeBasePanel } from '../engine/forecast.js';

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

describe('Knowledge Base -- new timeoff_onboarding_guide article (owner ask, 2026-12-08)', () => {
  it('is findable and states the real profiles/auth.users rule', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain('auth.users');
    expect(container.textContent).toContain('handle_new_user()');
  });

  it('names all three roster states and that Apply Auto Grants only works for the logged-in one', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain('Staged');
    expect(container.textContent).toContain('Invited');
    expect(container.textContent).toContain('Logged in');
    expect(container.textContent).toContain('NO LOGIN YET');
  });

  it('describes Bulk Import as the only stage-without-inviting path', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain('Stage All');
    expect(container.textContent).toContain('zero emails sent');
    expect(container.textContent).toContain('Send in waves');
  });

  it('explains how to correct a wrong auto grant', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain("grant_source: 'manual'");
    expect(container.textContent).toContain('balance.auto_grant');
  });

  // Owner ask, 2026-12-08: "let's make sure we are capturing all of these questions/answers and
  // adding to help/kb" -- the invite-email Q&A from that same conversation (branding/SMTP, the
  // 7-day link validity bump, the resend protocol for a lapsed link, and the Bulk Import
  // crash-survival draft) folded into this same article rather than a new, harder-to-find one.
  it('explains the shared invite email template, its 7-day validity, and the lapsed-link resend protocol', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain('notify.meridianbi.app');
    expect(container.textContent).toContain('7 days');
    expect(container.textContent).toContain('no special resend procedure');
  });

  it('explains the Bulk Import crash-survival draft so "did not save" is answered here too', () => {
    mount();
    openArticle('why Apply Auto Grants always skips anyone');
    expect(container.textContent).toContain('autosaves');
    expect(container.textContent).toContain('nothing was lost');
  });
});
