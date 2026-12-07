// @ts-nocheck
// 2026-12-07 (Time Off push dispatch; extended same day for the follow-on email dispatch) —
// pure-logic tests for the send-push Edge Function's supabase/functions/send-push/push-targets.js.
// No Deno test runner exists in this repo, so this is the closest thing to exercising the real
// logic — same precedent as src/__tests__/sage-data-health.test.js importing
// supabase/functions/sage-chat/data-health.js directly (see that file's own header). index.ts's
// own network/IO glue (the RLS-scoped read, the service-role push_subscriptions/profiles/
// user_settings reads, the actual VAPID send, the actual Resend fetch) is NOT exercised here — it
// has no network-mockable seam the way scripts/lib/app-notification-delivery.mjs's
// deliverAppNotification() does, and deploying/invoking the real function is out of reach from
// this sandbox. See memory/finding-timeoff-push-delivery-2026-12-07.md and
// memory/finding-timeoff-email-delivery-2026-12-07.md.
import { describe, it, expect } from 'vitest';
import {
  resolveTargetUserIds, filterSubscriptionsByUserIds, usesPersonalPushPrefs,
  filterByPersonalPushPrefs, usesPersonalEmailPrefs, filterByPersonalEmailPrefs,
  buildPushUrl, buildPushPayload, buildEmailContent,
} from '../../supabase/functions/send-push/push-targets.js';

describe('push-targets.js re-exports the shared resolver (no second copy of the precedence rule)', () => {
  it('resolveTargetUserIds/filterSubscriptionsByUserIds behave exactly as notification-targets.mjs documents', () => {
    expect(resolveTargetUserIds({ target_user_ids: ['u1'] }, null)).toEqual(new Set(['u1']));
    expect(resolveTargetUserIds({ title: 't' }, [])).toBeNull();
    expect(filterSubscriptionsByUserIds([{ user_id: 'u1' }, { user_id: 'u2' }], new Set(['u1']))).toEqual([{ user_id: 'u1' }]);
    expect(filterSubscriptionsByUserIds([{ user_id: 'u1' }], null)).toEqual([{ user_id: 'u1' }]);
  });
});

describe('usesPersonalPushPrefs', () => {
  it('true only for a time_off row that is personally targeted', () => {
    expect(usesPersonalPushPrefs({ type: 'time_off', target_user_ids: ['u1'] })).toBe(true);
  });
  it('false for a time_off row with no target_user_ids (shouldn\'t happen in practice, but no prefs to check)', () => {
    expect(usesPersonalPushPrefs({ type: 'time_off' })).toBe(false);
  });
  it('false for a different producer\'s type, even if it happens to be personally targeted', () => {
    expect(usesPersonalPushPrefs({ type: 'panel_ownership', target_user_ids: ['u1'] })).toBe(false);
  });
  it('false for a null/undefined row', () => {
    expect(usesPersonalPushPrefs(null)).toBe(false);
    expect(usesPersonalPushPrefs(undefined)).toBe(false);
  });
});

describe('filterByPersonalPushPrefs', () => {
  it('keeps a user with no saved prefs row (TimeOffProfileScreen\'s own default is push:true)', () => {
    const result = filterByPersonalPushPrefs(new Set(['u1']), new Map());
    expect(result).toEqual(new Set(['u1']));
  });
  it('keeps a user whose saved prefs have push:true (or any value other than explicit false)', () => {
    const prefs = new Map([['u1', { push: true, email: true, digest: false }]]);
    expect(filterByPersonalPushPrefs(new Set(['u1']), prefs)).toEqual(new Set(['u1']));
  });
  it('drops a user whose saved prefs have push:false — the real opt-out', () => {
    const prefs = new Map([['u1', { push: false, email: true, digest: false }], ['u2', { push: true }]]);
    expect(filterByPersonalPushPrefs(new Set(['u1', 'u2']), prefs)).toEqual(new Set(['u2']));
  });
});

describe('buildPushUrl', () => {
  it('a plain panel link with no requestId', () => {
    expect(buildPushUrl({ link: 'time-off' }, 'https://meridianbi.vercel.app'))
      .toBe('https://meridianbi.vercel.app/?panel=time-off');
  });
  it('appends req=<requestId> for the "new pending request" deep link (Task 3)', () => {
    const row = { link: 'time-off', payload: { requestId: 'req-123' } };
    expect(buildPushUrl(row, 'https://meridianbi.vercel.app'))
      .toBe('https://meridianbi.vercel.app/?panel=time-off&req=req-123');
  });
  it('falls back to the bare app URL for no link at all', () => {
    expect(buildPushUrl({ link: null }, 'https://meridianbi.vercel.app')).toBe('https://meridianbi.vercel.app');
  });
});

describe('buildPushPayload', () => {
  it('builds the {title,body,url} shape web-push expects', () => {
    const row = { title: 'Time off request approved', detail: '2026-12-10', link: 'time-off' };
    expect(buildPushPayload(row, 'https://meridianbi.vercel.app')).toEqual({
      title: 'Time off request approved', body: '2026-12-10',
      url: 'https://meridianbi.vercel.app/?panel=time-off',
    });
  });
  it('falls back to an empty body when there is no detail', () => {
    expect(buildPushPayload({ title: 't', detail: null, link: null }, 'https://x').body).toBe('');
  });
});

// 2026-12-07 follow-on email dispatch — mirrors the push-prefs describe blocks above exactly,
// same field ('email' instead of 'push'), same default-eligible/explicit-false-opts-out shape.
describe('usesPersonalEmailPrefs', () => {
  it('true only for a time_off row that is personally targeted', () => {
    expect(usesPersonalEmailPrefs({ type: 'time_off', target_user_ids: ['u1'] })).toBe(true);
  });
  it('false for a time_off row with no target_user_ids', () => {
    expect(usesPersonalEmailPrefs({ type: 'time_off' })).toBe(false);
  });
  it('false for a different producer\'s type, even if personally targeted', () => {
    expect(usesPersonalEmailPrefs({ type: 'panel_ownership', target_user_ids: ['u1'] })).toBe(false);
  });
  it('false for a null/undefined row', () => {
    expect(usesPersonalEmailPrefs(null)).toBe(false);
    expect(usesPersonalEmailPrefs(undefined)).toBe(false);
  });
});

describe('filterByPersonalEmailPrefs', () => {
  it('keeps a user with no saved prefs row (TimeOffProfileScreen\'s own default is email:true)', () => {
    expect(filterByPersonalEmailPrefs(new Set(['u1']), new Map())).toEqual(new Set(['u1']));
  });
  it('keeps a user whose saved prefs have email:true (or any value other than explicit false)', () => {
    const prefs = new Map([['u1', { push: true, email: true, digest: false }]]);
    expect(filterByPersonalEmailPrefs(new Set(['u1']), prefs)).toEqual(new Set(['u1']));
  });
  it('drops a user whose saved prefs have email:false — the real opt-out', () => {
    const prefs = new Map([['u1', { push: true, email: false }], ['u2', { email: true }]]);
    expect(filterByPersonalEmailPrefs(new Set(['u1', 'u2']), prefs)).toEqual(new Set(['u2']));
  });
  it('a push:false, email:true user is dropped by the push filter but kept by the email filter — the two channels are independent', () => {
    const prefs = new Map([['u1', { push: false, email: true }]]);
    expect(filterByPersonalPushPrefs(new Set(['u1']), prefs)).toEqual(new Set());
    expect(filterByPersonalEmailPrefs(new Set(['u1']), prefs)).toEqual(new Set(['u1']));
  });
});

describe('buildEmailContent', () => {
  it('builds a {subject, html} body with the title, detail, and a deep link (reusing buildPushUrl)', () => {
    const row = { title: 'Time off request approved', detail: '2026-12-10', link: 'time-off' };
    const { subject, html } = buildEmailContent(row, 'https://meridianbi.vercel.app');
    expect(subject).toBe('Time off request approved');
    expect(html).toContain('Time off request approved');
    expect(html).toContain('2026-12-10');
    expect(html).toContain('https://meridianbi.vercel.app/?panel=time-off');
  });
  it('omits the detail paragraph entirely when there is no detail', () => {
    const { html } = buildEmailContent({ title: 't', detail: null, link: null }, 'https://x');
    expect(html).not.toContain('null');
  });
  it('appends the req=<requestId> deep link the same way buildPushUrl does for a new-request notification', () => {
    const row = { title: 'New time off request to review', link: 'time-off', payload: { requestId: 'req-123' } };
    const { html } = buildEmailContent(row, 'https://meridianbi.vercel.app');
    expect(html).toContain('&req=req-123');
  });
});
