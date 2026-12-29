// @vitest-environment happy-dom
// @ts-nocheck
// Time Off go-live (2026-12-20): a Knowledge Base article for GMs and other approvers,
// `timeoff_approving_guide`, opened from the Approvals tab only (a "?" next to Pending approvals and a
// labelled link under it), so only approvers and Time Off admins see it; Time Off Help no longer lists
// it (owner, 2026-12-20). Covers the article's content against the code it describes and that
// placement, all through the real components.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';

vi.mock('../lib/supabase.js', async (importOriginal) => ({ ...(await importOriginal()), supabase: null }));

import { KB_ARTICLES } from '../engine/knowledge-base.js';
import { KB_INDEX } from '../engine/kb-index.js';
import { ApprovalsTab, TimeOffHelpModal } from '../views/time-off.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = React.createElement;
let container, root;
afterEach(() => { if (root) act(() => root.unmount()); if (container) container.remove(); root = null; container = null; });

async function mount(el) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(el); });
  return container;
}
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const article = KB_ARTICLES.timeoff_approving_guide;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('timeoff_approving_guide -- content', () => {
  it('exists, is indexed, and is written for approvers', () => {
    expect(article).toBeTruthy();
    expect(KB_INDEX.timeoff_approving_guide).toBe('Approving time off');
    expect(article.summary).toContain('For GMs and other approvers');
  });

  it('describes routing the way the engine and database do it: Primary, then Secondary, no self-approval', () => {
    const engine = read('../engine/time-off.js');
    const enforcement = read('../../supabase/schema-timeoff-approval-chain-2026-12-22.sql');
    expect(engine).toContain("if (stepOrder === 1) return 'Primary'");
    expect(engine).toContain('Nobody approves their own request');
    expect(enforcement).toContain('any step');
    expect(article.detail).toContain('**Primary**');
    expect(article.detail).toContain('**Secondary**');
    expect(article.detail).toContain('Every approver on the list can approve or deny at any time');
    expect(article.detail).toContain('**Leaders outside the chain can approve**');
    expect(article.detail).toContain('Nobody approves their own time off');
    expect(article.detail).toContain('Time Off admins');
  });

  it('says first decision wins, as the database enforces it', () => {
    const authority = read('../../supabase/schema-timeoff-write-authority-2026-12-19.sql');
    expect(authority).toContain('one winner');
    expect(article.detail).toContain('The first decision wins');
  });

  it('explains approve, deny with a reason, cancel and balances', () => {
    const balance = read('../../supabase/schema-time-off.sql');
    expect(balance).toContain('Transition OUT of approved (a later cancellation) -- give the days back');
    for (const s of ['**check** to approve', 'comes off their balance', '**X** to deny', 'reason', 'cancel a request while it is still pending',
      'time goes back on the balance', '**Override & Approve**', '**Team Calendar**']) {
      expect(article.detail, s).toContain(s);
    }
  });

  it('points approvers at the bell, not email', () => {
    expect(article.detail).toContain('**bell**');
    expect(article.detail).toContain('Email and phone alerts may not be on yet');
  });
});

describe('timeoff_approving_guide -- wiring', () => {
  it('the Approvals tab shows its InfoIcon, and clicking it opens the article', async () => {
    await mount(h(ApprovalsTab, { me: { id: 'gm1', role: 'gm' }, requests: [], profilesById: {}, onDecided: () => {} }));
    expect(container.textContent).toContain('Pending approvals');
    const icon = container.querySelector('span[title="Click for details: Approving time off"]');
    expect(icon).toBeTruthy();
    await click(icon);
    await vi.waitFor(() => expect(container.textContent).toContain('How a request reaches you'));
    expect(container.textContent).toContain('What the employee sees');
  });

  // Owner, 2026-12-20: the approver guide lives on the Approvals tab only ("force gate it to approvers only, and
  // other users will not see it at all"), so the tab carries a labelled link and Help no longer lists it.
  it('the Approvals tab also has a labelled "Open the approver guide" link that opens it in place', async () => {
    await mount(h(ApprovalsTab, { me: { id: 'gm1', role: 'gm' }, requests: [], profilesById: {}, onDecided: () => {} }));
    const link = container.querySelector('[data-approver-guide-link] button[data-kb-article="timeoff_approving_guide"]');
    expect(link).toBeTruthy();
    expect(link.textContent).toBe('Open the approver guide');
    await click(link);
    await vi.waitFor(() => expect(document.body.textContent).toContain('How a request reaches you'));
  });

  // Owner, 2026-12-29: "i do not see anything specifically for approvers in the help section".
  it('an approver gets a For approvers section first in Help, with the full guide one tap away', async () => {
    await mount(h(TimeOffHelpModal, { me: { id: 'gm1', name: 'Test GM' }, approver: true, onClose: () => {} }));
    const t = document.body.textContent;
    expect(t).toContain('For approvers');
    expect(t.indexOf('For approvers')).toBeLessThan(t.indexOf('Requesting time off'));
    expect(t).toContain('Open the full approver guide');
    expect(document.querySelector('[data-help-guide-link="timeoff_approving_guide"]')).not.toBeNull();
  });

  it('Help shows nobody else an approver section or either guide', async () => {
    await mount(h(TimeOffHelpModal, { me: { id: 'emp1', name: 'Test Employee' }, onClose: () => {} }));
    expect(document.body.textContent).toContain('Requesting time off');
    expect(document.body.textContent).not.toContain('Step-by-step guides');
    // The employee guide (2026-12-29) is for everyone; the approver and admin guides still are not.
    expect([...document.body.querySelectorAll('[data-kb-article]')].map(e => e.dataset.kbArticle)).toEqual(['timeoff_employee_guide']);
    expect(document.body.textContent).not.toContain('Open the approver guide');
    expect(document.body.textContent).not.toContain('Open the admin guide');
  });

  it("Help topics no longer promise a magic-link-only sign-in or email notices", async () => {
    await mount(h(TimeOffHelpModal, { me: { id: 'emp1', name: 'Test Employee' }, onClose: () => {} }));
    const text = document.body.textContent;
    expect(text).toContain('How do I sign in the first time?');
    expect(text).toContain('create a password');
    expect(text).toContain('6-digit code');
    expect(text).not.toMatch(/no password to remember/i);
    expect(text).not.toMatch(/fresh magic-link email/i);
    expect(text).not.toContain('plus push/email where');
  });
});
