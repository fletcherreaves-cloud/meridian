// @vitest-environment happy-dom
// @ts-nocheck
// Time Off go-live (2026-12-20): a Knowledge Base article for GMs and other approvers,
// `timeoff_approving_guide`, opened from an InfoIcon on the Approvals tab and from Time Off's own
// Help window -- the only help a Time-Off-only account can reach (the Knowledge Base panel is denied
// to that account). Covers the article's content against the code it describes, the Approvals-tab
// icon, and the Help window link, all through the real components.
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
    const enforcement = read('../../supabase/schema-time-off-teams-enforcement-2026-12-07.sql');
    expect(engine).toContain("if (stepOrder === 1) return 'Primary'");
    expect(engine).toContain('Nobody approves their own request');
    expect(enforcement).toMatch(/step_order in \(1, 2\)/);
    expect(article.detail).toContain('**Primary**');
    expect(article.detail).toContain('**Secondary**');
    expect(article.detail).toContain('The Secondary can act any time');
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

  it("a Time-Off-only user's Help window links to it and opens it in place", async () => {
    await mount(h(TimeOffHelpModal, { me: { id: 'emp1', name: 'Test Employee' }, onClose: () => {} }));
    expect(document.body.textContent).toContain('Step-by-step guides');
    const link = document.body.querySelector('button[data-kb-article="timeoff_approving_guide"]');
    expect(link).toBeTruthy();
    expect(link.textContent).toBe('Open the approver guide');
    await click(link);
    await vi.waitFor(() => expect(document.body.textContent).toContain('How a request reaches you'));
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
