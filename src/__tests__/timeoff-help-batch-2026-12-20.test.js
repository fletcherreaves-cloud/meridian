// @vitest-environment happy-dom
// @ts-nocheck
// Time Off help batch (owner asks, 2026-12-20):
//  (a) two admin-guide lines removed ("remove for now"): the Time Off PIN line and the app-version line;
//  (b) "record the app version from the user if a problem is reported or any time a request is made in help" --
//      every Contact Us request carries App version / Device / Sent in its description, "unknown" when missing;
//  (c) "add a button in admin section for direct link to this help article" -- an Admin guide button at the top
//      of Time Off for Time Off admins only, opening timeoff_onboarding_guide in place; and (follow-up, same day)
//      "the admin guide should be the same way": nothing else links to it, Time Off Help included;
//  (d) "for all help articles, allow for print and export" -- Print and Export on the article card InfoIcon opens.
// All through the real components (TimeOffHelpModal, TimeOffPanel, InfoIcon), not just the helpers.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const { meRef, saveFeatureRequestMock, jspdfRef, makeSupabaseMock, ok, empty } = vi.hoisted(() => {
  const makeSupabaseMock = (profile) => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: profile, error: null }) };
    return { auth: { getUser: () => Promise.resolve({ data: { user: profile ? { id: profile.id } : null } }) }, from: () => chain };
  };
  return {
    meRef: { current: null },
    saveFeatureRequestMock: vi.fn().mockResolvedValue({ id: 'fr1' }),
    jspdfRef: { docs: [] },
    makeSupabaseMock,
    ok: () => vi.fn().mockResolvedValue({ error: null }),
    empty: () => vi.fn().mockResolvedValue([]),
  };
});

vi.mock('../lib/supabase.js', () => ({
  get supabase() { return makeSupabaseMock(meRef.current); },
  loadCustomLocationGroups: async () => [],
  loadTimeOffPolicies: vi.fn().mockResolvedValue(null), saveTimeOffPolicies: ok(),
  loadTimeOffAdmins: empty(), grantTimeOffAdmin: ok(), revokeTimeOffAdmin: ok(),
  loadTimeOffBalances: empty(), saveTimeOffBalance: ok(), loadTimeOffRequests: empty(),
  submitTimeOffRequest: vi.fn().mockResolvedValue({ error: null, id: 'r1' }), decideTimeOffRequest: ok(),
  notifyTimeOffEvent: vi.fn().mockResolvedValue({ saved: 1 }), cancelTimeOffRequest: ok(), awardTimeOff: ok(),
  getTimeOffOverlapCount: vi.fn().mockResolvedValue(0), loadTimeOffApprovalRouting: empty(), loadTimeOffBlackoutDates: empty(),
  loadTimeOffRequestDraft: vi.fn().mockResolvedValue(null), saveTimeOffRequestDraft: ok(), clearTimeOffRequestDraft: ok(),
  loadTimeOffAccountStatus: empty(), setTimeOffAccountStatus: ok(), loadTimeOffExceptionDismissals: empty(),
  dismissTimeOffException: ok(), undoTimeOffExceptionDismissal: ok(), loadTimeOffEligibleProfiles: empty(),
  loadLifelenzEmployeeRoster: empty(), loadLifelenzEmployeeContact: empty(), loadStaffAssignments: empty(),
  loadLifelenzRosterStatusChanges: vi.fn().mockResolvedValue(null), saveTimeOffApprovalSteps: ok(),
  writeTimeOffAuditLog: vi.fn().mockResolvedValue(undefined), saveTimeOffApprovalRoutingRow: ok(), deleteTimeOffApprovalRoutingRow: ok(),
  loadTimeOffTempCoverage: empty(), saveTimeOffTempCoverageRow: ok(), deleteTimeOffTempCoverageRow: ok(),
  saveTimeOffBlackoutDate: ok(), deleteTimeOffBlackoutDate: ok(), savePanelAccessOverridesBatch: vi.fn().mockResolvedValue({ error: null, rows: [] }),
  loadLifelenzHireDates: empty(), loadProfileRosterDates: empty(), applyAutoGrant: vi.fn().mockResolvedValue({ error: null, applied: true }),
  loadBalanceChangeRequests: empty(), proposeBalanceChange: vi.fn().mockResolvedValue({ error: null, id: 'bcr1' }), decideBalanceChangeRequest: ok(),
  loadTimeOffAuditLog: empty(), undoTimeOffDenial: ok(), loadOrgEmailDirectory: empty(), saveOrgEmailDirectoryEntry: ok(),
  loadTimeOffIdentityLinks: empty(), linkTimeOffIdentity: ok(), undoTimeOffIdentityLink: ok(),
  loadTimeOffLastLogins: vi.fn().mockResolvedValue({}), loadTimeOffBenefitTiers: empty(), saveTimeOffBenefitTier: ok(), deleteTimeOffBenefitTier: ok(),
  saveFeatureRequest: (...a) => saveFeatureRequestMock(...a),
  stagePendingInvite: ok(), loadPendingInvites: empty(), deletePendingInvites: ok(), loadQsrPayPeriods: empty(), setTimeOffPersonActive: ok(),
  hasTimeOffPin: vi.fn().mockResolvedValue(false), setTimeOffPin: ok(), verifyTimeOffPin: vi.fn().mockResolvedValue({ ok: true }),
  adminForceRelogin: ok(), loadUserSetting: vi.fn().mockResolvedValue(null), saveUserSetting: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../utils/report-export.js', () => ({ exportReportCSV: vi.fn(), exportReportPDF: vi.fn(), printReportHTML: vi.fn() }));
// A recording stand-in for jsPDF, so Export can be checked without a real download.
vi.mock('../lib/jspdf-lazy.js', () => ({
  loadJsPDF: async () => {
    class FakePDF {
      rect() {} addImage() {} getImageProperties() { return { width: 780, height: 1000 }; }
      constructor() { this.texts = []; this.saved = null; this.pages = 1; this.page = 1; jspdfRef.docs.push(this);
        this.internal = { pageSize: { getWidth: () => 612, getHeight: () => 792 } }; }
      setFont() {} setFontSize() {} setTextColor() {} setDrawColor() {} line() {} circle() {}
      splitTextToSize(t) { return [t]; }
      text(t) { this.texts.push(t); }
      addPage() { this.pages += 1; } getNumberOfPages() { return this.pages; } setPage(n) { this.page = n; }
      save(name) { this.saved = name; }
    }
    return { jsPDF: FakePDF, autoTable: () => {} };
  },
}));

import { KB_ARTICLES } from '../engine/knowledge-base.js';
import { KB_INDEX } from '../engine/kb-index.js';
import { TimeOffHelpModal, TimeOffPanel, helpRequestStamp } from '../views/time-off.js';
import { kbArticleFilename, pdfSafeText } from '../utils/kb-article-export.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
let roots = [];
async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  roots.push({ root, container });
  return container;
}
afterEach(async () => {
  for (const { root, container } of roots) { await act(async () => { root.unmount(); }); container.remove(); }
  roots = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
const click = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const settle = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const buttons = (root) => [...root.querySelectorAll('button')];

// ── (a) ───────────────────────────────────────────────────────────────────────────────────────────
describe('(a) admin guide lines removed', () => {
  const detail = KB_ARTICLES.timeoff_onboarding_guide.detail;
  it('no longer has the Time Off PIN line or the app-version line', () => {
    expect(detail).not.toContain('If you also use the full Meridian app');
    expect(detail).not.toContain('Time Off PIN once per tab');
    expect(detail).not.toContain('The app version shows in small type');
    expect(detail).not.toContain('Include it when you report a problem');
  });
  it('the rest of the Approvals and reports section is still there', () => {
    expect(detail).toContain('### Approvals and reports');
    expect(detail).toContain('**Year** selector');
  });
});

// ── (b) ───────────────────────────────────────────────────────────────────────────────────────────
describe('(b) Help requests record the app version, device and time', () => {
  let savedVersion;
  beforeEach(() => { savedVersion = window.__MERIDIAN_VERSION__; saveFeatureRequestMock.mockClear(); });
  afterEach(() => { if (savedVersion === undefined) delete window.__MERIDIAN_VERSION__; else window.__MERIDIAN_VERSION__ = savedVersion; });

  async function sendHelp(text) {
    const c = await mount(h(TimeOffHelpModal, { me: { id: 'emp1', name: 'Test Employee' }, onClose: () => {} }));
    const contact = buttons(document.body).find(b => b.textContent.includes('Contact Us'));
    await click(contact);
    const ta = document.body.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setter.call(ta, text); ta.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(buttons(document.body).find(b => b.textContent === 'Send'));
    await settle();
    expect(saveFeatureRequestMock).toHaveBeenCalledTimes(1);
    return { c, payload: saveFeatureRequestMock.mock.calls[0][0] };
  }

  it('appends App version / Device / Sent to the description, invisibly to the user', async () => {
    window.__MERIDIAN_VERSION__ = '6.281';
    const { payload } = await sendHelp('My balance looks wrong');
    expect(payload.description.startsWith('My balance looks wrong\n\n--\n')).toBe(true);
    expect(payload.description).toContain('App version: v6.281');
    expect(payload.description).toMatch(/\nDevice: .+/);
    expect(payload.description).toMatch(/\nSent: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    // Title stays the user's words; the stamp is not shown in the form.
    expect(payload.title).not.toContain('App version');
    expect(document.body.textContent).not.toContain('App version');
    expect(document.body.textContent).toContain('Sent -- thanks.');
  });

  it('says "unknown" when no version is set, and still sends', async () => {
    delete window.__MERIDIAN_VERSION__;
    const { payload } = await sendHelp('Cannot sign in');
    expect(payload.description).toContain('App version: unknown');
  });

  it('the stamp itself: trims the device to 200 characters, and never throws when navigator is missing', () => {
    window.__MERIDIAN_VERSION__ = '6.281';
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('x'.repeat(500));
    const s = helpRequestStamp(new Date('2026-12-20T15:04:05Z'));
    expect(s).toBe(['--', 'App version: v6.281', 'Device: ' + 'x'.repeat(200), 'Sent: 2026-12-20T15:04:05.000Z'].join('\n'));
    vi.restoreAllMocks();
    const nav = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true });
      delete window.__MERIDIAN_VERSION__;
      expect(helpRequestStamp(new Date('2026-12-20T00:00:00Z'))).toBe('--\nApp version: unknown\nDevice: unknown\nSent: 2026-12-20T00:00:00.000Z');
      expect(helpRequestStamp(new Date('not a date'))).toContain('Sent: unknown');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
    }
  });
});

// ── (c) ───────────────────────────────────────────────────────────────────────────────────────────
describe('(c) Admin guide button at the top of Time Off', () => {
  const admin = { id: 'admin-1', name: 'Test Admin', email: 'admin@example.test', role: 'admin', accessible_locs: null, person: null };
  const gm = { id: 'gm-1', name: 'Test GM', email: 'gm@example.test', role: 'gm', accessible_locs: ['3708'], person: null };
  const guideBtn = (c) => c.querySelector('[data-timeoff-admin-guide] button[data-kb-article="timeoff_onboarding_guide"]');

  it('renders for a Time Off admin, labelled Admin guide, and opens the admin guide in place', async () => {
    meRef.current = admin;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    const b = guideBtn(c);
    expect(b).toBeTruthy();
    expect(b.textContent).toContain('Admin guide');
    // Same header row as the Help button, so an admin sees it on every tab.
    const help = buttons(c).find(x => x.getAttribute('title') === 'Help & Support');
    expect(help.parentElement).toBe(b.closest('[data-timeoff-admin-guide]').parentElement);
    await click(b);
    await vi.waitFor(() => expect(document.body.textContent).toContain(KB_INDEX.timeoff_onboarding_guide));
    expect(document.body.textContent).toContain('### Approvals and reports'.replace('### ', ''));
  });

  it('is hidden when the admin switches to Employee view', async () => {
    meRef.current = admin;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    expect(guideBtn(c)).toBeTruthy();
    await click(buttons(c).find(x => x.textContent === 'Employee'));
    expect(guideBtn(c)).toBeNull();
  });

  it('does not render for a non-admin', async () => {
    meRef.current = gm;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    expect(c.textContent).toContain('Help');
    expect(guideBtn(c)).toBeNull();
    expect(c.querySelector('[data-timeoff-admin-guide]')).toBeNull();
    // No other way in either: nothing a non-admin sees links to the admin guide, Help included.
    expect(c.querySelector('[data-kb-article="timeoff_onboarding_guide"]')).toBeNull();
    await click(buttons(c).find(x => x.getAttribute('title') === 'Help & Support'));
    expect(document.body.textContent).toContain('Help Topics');
    expect(document.body.querySelector('[data-kb-article="timeoff_onboarding_guide"]')).toBeNull();
  });

  it('an approver who is not an admin gets an Approver guide button that opens the approver guide', async () => {
    meRef.current = gm;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    const b = c.querySelector('[data-timeoff-approver-guide] button[data-kb-article="timeoff_approving_guide"]');
    expect(b).toBeTruthy();
    expect(b.textContent).toContain('Approver guide');
    await click(b);
    await vi.waitFor(() => expect(document.body.textContent).toContain('How a request reaches you'));
  });

  it('someone who can only request gets neither guide button, and no approver section in Help', async () => {
    meRef.current = { id: 'sm-1', name: 'Test Shift', email: 'sm@example.test', role: 'sm_am_dm', accessible_locs: ['3708'], person: null };
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    expect(c.querySelector('[data-timeoff-approver-guide]')).toBeNull();
    expect(c.querySelector('[data-timeoff-admin-guide]')).toBeNull();
    await click(buttons(c).find(x => x.getAttribute('title') === 'Help & Support'));
    expect(document.body.textContent).toContain('Help Topics');
    expect(document.body.textContent).not.toContain('For approvers');
  });

  it('an admin sees the Admin guide button, not a second one', async () => {
    meRef.current = admin;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    expect(guideBtn(c)).toBeTruthy();
    expect(c.querySelector('[data-timeoff-approver-guide]')).toBeNull();
  });

  it("an admin's Help window does not list the admin guide either (it lives on the Admin guide button)", async () => {
    meRef.current = admin;
    const c = await mount(h(TimeOffPanel, {}));
    await settle();
    await click(buttons(c).find(x => x.getAttribute('title') === 'Help & Support'));
    expect(document.body.textContent).toContain('Help Topics');
    expect(document.body.textContent).not.toContain('Step-by-step guides');
    expect(document.body.querySelectorAll('[data-kb-article="timeoff_onboarding_guide"]').length).toBe(1); // the header button only
  });
});

// ── (d) ───────────────────────────────────────────────────────────────────────────────────────────
describe('(d) Print and Export on every help article card', () => {
  let InfoIcon;
  // The test setup pre-loads the Knowledge Base (and with it kb-article-export.js and the real jsPDF loader)
  // before this file's mocks exist, so load a fresh copy that picks up the recording jsPDF above.
  beforeEach(async () => {
    delete globalThis.__mfKB;
    vi.resetModules();
    ({ InfoIcon } = await import('../components/InfoIcon.js'));
    await import('../engine/knowledge-base.js');
    jspdfRef.docs = [];
  });

  async function openCard(key) {
    const c = await mount(h(InfoIcon, { articleKey: key }));
    await click(c.querySelector('span[title^="Click for details"]'));
    await vi.waitFor(() => expect(c.querySelector('[data-kb-actions]')).toBeTruthy());
    return c;
  }

  it('the card shows Print and Export', async () => {
    const c = await openCard('timeoff_onboarding_guide');
    const labels = buttons(c.querySelector('[data-kb-actions]')).map(b => b.textContent);
    expect(labels).toEqual(['Print', 'Export']);
  });

  it('Print opens a print view of just that article and calls print() on it, without window.open', async () => {
    const realOpen = window.open, realPrint = window.print;
    const openSpy = vi.fn(() => null), appPrint = vi.fn();
    window.open = openSpy; window.print = appPrint;
    try {
    const c = await openCard('timeoff_approving_guide');
    await click(buttons(c).find(b => b.textContent === 'Print'));
    const frame = document.body.querySelector('iframe');
    expect(frame).toBeTruthy();
    const printSpy = vi.fn();
    frame.contentWindow.print = printSpy;
    await vi.waitFor(() => expect(printSpy).toHaveBeenCalled(), { timeout: 2000 });
    expect(openSpy).not.toHaveBeenCalled();
    expect(appPrint).not.toHaveBeenCalled();             // the app page itself is never printed
    const doc = frame.contentWindow.document;
    const art = KB_ARTICLES.timeoff_approving_guide;
    expect(doc.querySelector('h1').textContent).toBe(art.title);
    expect(doc.body.textContent).toContain('How a request reaches you');
    expect(doc.querySelector('ol, ul')).toBeTruthy();     // lists render as lists, like the card
    expect(doc.body.innerHTML).not.toContain('**');       // bold markers are rendered, not printed
    expect(doc.head.innerHTML).toContain('background:#fff');
    } finally { window.open = realOpen; window.print = realPrint; }
  });

  it('Export downloads "<article title>.pdf" with the article text', async () => {
    const c = await openCard('timeoff_onboarding_guide');
    await click(buttons(c).find(b => b.textContent === 'Export'));
    await settle();
    await vi.waitFor(() => expect(jspdfRef.docs[0]?.saved).toBeTruthy());
    await settle();
    const art = KB_ARTICLES.timeoff_onboarding_guide;
    expect(jspdfRef.docs[0].saved).toBe(art.title + '.pdf');
    const text = jspdfRef.docs[0].texts.join('\n');
    expect(text).toContain(art.title);
    expect(text).toContain('Approvals and reports'.toUpperCase());
    expect(text).not.toContain('**');
    expect(text).not.toMatch(/[^\u0000-\u00ff]/);         // only what the PDF font can draw
  });

  it('both Time Off guides say Time Off in the footer, never Meridian, in Print and Export', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(4) })); // the guide's pictures
    for (const key of ['timeoff_onboarding_guide', 'timeoff_approving_guide']) {
      jspdfRef.docs = [];
      const c = await openCard(key);
      await click(buttons(c).find(b => b.textContent === 'Export'));
      await vi.waitFor(() => expect(jspdfRef.docs[0]?.saved).toBeTruthy());
      expect(jspdfRef.docs[0].texts).toContain(`${KB_ARTICLES[key].title} - Time Off`);
      expect(jspdfRef.docs[0].texts.join(' ')).not.toMatch(/meridian/i);
      const { kbArticlePrintHtml } = await import('../utils/kb-article-export.js');
      const html = kbArticlePrintHtml(KB_ARTICLES[key]);
      expect(html).toContain('<div class="foot">Time Off</div>');
      expect(html).not.toMatch(/meridian/i);
    }
    vi.unstubAllGlobals();
  });

  it('works for a non-Time-Off article too', async () => {
    const key = Object.keys(KB_INDEX).find(k => !k.startsWith('timeoff'));
    const c = await openCard(key);
    expect(buttons(c.querySelector('[data-kb-actions]')).map(b => b.textContent)).toEqual(['Print', 'Export']);
  });

  it('the Knowledge Base panel article view has them too', async () => {
    const { KnowledgeBasePanel } = await import('../components/InfoIcon.js');
    const c = await mount(h(KnowledgeBasePanel, { onClose: () => {} }));
    const first = [...c.querySelectorAll('div')].find(d => d.textContent === KB_ARTICLES.timeoff_onboarding_guide.title);
    await click(first);
    expect(c.querySelector('[data-kb-actions]')).toBeTruthy();
  });

  it('file names and PDF text are safe', () => {
    expect(kbArticleFilename('A/B: C?')).toBe('A-B- C-.pdf');
    expect(kbArticleFilename('')).toBe('Article.pdf');
    expect(pdfSafeText('a — b “c” … → ✓')).toBe('a - b "c" ... -> ');
  });
});
