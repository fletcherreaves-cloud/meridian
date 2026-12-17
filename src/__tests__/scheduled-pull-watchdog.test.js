// @ts-nocheck
// Dispatch #210 -- a REAL test of scripts/scheduled-pull-watchdog.mjs's detection +
// retrigger, per CLAUDE.md's "would this verification still pass if the change were
// reverted?" standing rule: this exercises checkStream() end-to-end with a mocked
// `fetchLatest` (stands in for the Supabase read) and a mocked `fetchImpl` (stands in for
// the GitHub REST calls) and asserts the actual HTTP calls made — a `workflow_dispatch`
// POST really gets issued for a genuinely stale stream, and does NOT for a fresh one.
import { describe, it, expect, vi } from 'vitest';
import {
  computeStaleness, computeStalenessFromHours, checkStream, closeIfRecovered, ISSUE_LABEL,
  NOTIFY_THROTTLE_HOURS, listIssueComments, sendDigest,
} from '../../scripts/scheduled-pull-watchdog.mjs';

const NOW = new Date('2026-08-29T15:00:00Z');
const OWNER = 'fletcherreaves-cloud', REPO = 'meridian', TOKEN = 'fake-token';

/** A fetchImpl stub that records every call and answers per-URL-substring.
 * `comments`: the array a GET to .../comments?per_page=100 returns (default []) --
 * distinct from a POST to the same base path, which always creates one and returns 201. */
function makeFetchImpl({ openIssue = null, comments = [] } = {}) {
  const calls = [];
  const impl = vi.fn(async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/labels/')) return { ok: true, json: async () => ({}) }; // label exists
    if (url.includes('/dispatches')) return { ok: true, status: 204, json: async () => ({}) };
    if (url.match(/\/issues\?state=open/)) return { ok: true, json: async () => (openIssue ? [openIssue] : []) };
    if (url.match(/\/issues$/)) return { ok: true, status: 201, json: async () => ({ number: 42 }) };
    if (method === 'GET' && url.match(/\/issues\/\d+\/comments/)) return { ok: true, json: async () => comments };
    if (url.match(/\/issues\/\d+\/comments$/)) return { ok: true, status: 201, json: async () => ({}) };
    if (url.match(/\/issues\/\d+$/)) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: true, json: async () => ({}) };
  });
  return { impl, calls };
}

/** A notifyImpl stub that records every (would-be) Resend send without touching the network. */
function makeNotifyImpl() {
  const sends = [];
  const impl = vi.fn(async (args) => { sends.push(args); return true; });
  return { impl, sends };
}

describe('computeStaleness — pure math', () => {
  it('fresh (today, daily cadence) is not stale', () => {
    const r = computeStaleness('2026-08-29', 1, NOW, 16);
    expect(r.isStale).toBe(false);
  });
  it('a stream stuck 2+ days back is stale (63h > 40h threshold)', () => {
    // 2026-08-27T00:00Z -> 2026-08-29T15:00Z = 63h. threshold = 24+16 = 40h -- clearly stale.
    const r = computeStaleness('2026-08-27', 1, NOW, 16);
    expect(r.staleHours).toBeCloseTo(63, 0);
    expect(r.isStale).toBe(true);
  });
  it('normal same-morning lag before the daily pull lands is NOT flagged', () => {
    // A pull that lands ~10:30 UTC each day: at 09:00 UTC the freshest row is still
    // yesterday's -- 33h old (2026-08-28T00:00Z -> 2026-08-29T09:00Z), comfortably under
    // the 40h default threshold even though it's already well past a naive 24h.
    const morningBefore = new Date('2026-08-29T09:00:00Z');
    const r = computeStaleness('2026-08-28', 1, morningBefore, 16);
    expect(r.staleHours).toBeCloseTo(33, 0);
    expect(r.isStale).toBe(false);
  });
  it('no usable date at all reads as maximally stale, not a false ok', () => {
    expect(computeStaleness(null, 1, NOW, 16).isStale).toBe(true);
    expect(computeStaleness(null, 1, NOW, 16).staleHours).toBe(Infinity);
  });

  // 🔴 2026-11-30 regression — a full ISO timestamp (what `updated_at`-keyed registry entries
  // return, e.g. 'lifelenz' since this same fix, plus onHand/variance/inventorySummary) used to
  // get `T00:00:00Z` appended unconditionally, producing an invalid double-timestamp string
  // that parsed to NaN -- every such entry would have read as PERMANENTLY maximally stale the
  // moment it was ever actually checked (never caught live because every other `updated_at`
  // entry has also been `paused:true` since before this was exercised). Must now correctly
  // tell a fresh timestamp from a stale one, not just fail safe-but-wrong in one direction.
  describe('a full ISO timestamp input (the updated_at-keyed registry entries)', () => {
    it('a fresh timestamp just now is not stale', () => {
      const r = computeStaleness('2026-08-29T14:30:00.000+00:00', 1, NOW, 16);
      expect(r.staleHours).toBeCloseTo(0.5, 1);
      expect(r.isStale).toBe(false);
    });
    it('a timestamp 2+ days old is stale, correctly, not an always-Infinity false crit', () => {
      const r = computeStaleness('2026-08-27T15:00:00.000+00:00', 1, NOW, 16);
      expect(r.staleHours).toBeCloseTo(48, 0);
      expect(r.isStale).toBe(true);
      expect(r.staleHours).not.toBe(Infinity); // the bug this guards against
    });
  });
});

// computeStalenessFromHours — the hour-cadence sibling added 2026-12-02 for lifelenzDar (the
// one genuinely-hourly stream). Mirrors the day-based describe block above but in hours, with
// no implicit ×24 -- the exact gap that let a ~19h-stale hourly stream hide under the old
// cadenceDays:1 model (40h effective threshold) until this fix.
describe('computeStalenessFromHours — pure math', () => {
  it('fresh (just synced, hourly cadence) is not stale', () => {
    const r = computeStalenessFromHours('2026-08-29T14:30:00.000+00:00', 1, NOW, 3);
    expect(r.staleHours).toBeCloseTo(0.5, 1);
    expect(r.isStale).toBe(false);
    expect(r.thresholdHours).toBe(4); // 1 (cadence) + 3 (grace), NOT ×24
  });
  it('a plain YYYY-MM-DD date is read as that day\'s midnight UTC, same as the day-based path', () => {
    const r = computeStalenessFromHours('2026-08-29', 1, NOW, 3); // NOW is 2026-08-29T15:00Z -> 15h old
    expect(r.staleHours).toBeCloseTo(15, 0);
    expect(r.isStale).toBe(true); // 15h > 4h threshold
  });
  it('~19h stale is correctly flagged under the tight hour threshold -- the exact live incident', () => {
    const r = computeStalenessFromHours('2026-08-28T20:00:00.000+00:00', 1, NOW, 3); // NOW - 19h
    expect(r.staleHours).toBeCloseTo(19, 0);
    expect(r.isStale).toBe(true);
    expect(r.thresholdHours).toBe(4);
  });
  it('no usable date at all reads as maximally stale, not a false ok', () => {
    const r = computeStalenessFromHours(null, 1, NOW, 3);
    expect(r.isStale).toBe(true);
    expect(r.staleHours).toBe(Infinity);
  });
});

describe('checkStream() — lifelenzDar hour-cadence end-to-end (2026-12-02)', () => {
  // The live incident: lifelenzDar went silent for ~19h. Under the OLD cadenceDays:1 model
  // (40h effective threshold, this script's default 16h grace) that would NOT have tripped --
  // 19h < 40h. Under the new cadenceHours:1 + watchdogGraceHours:3 model (4h effective
  // threshold, read straight off STREAMS via checkStream's own _computeStreamStaleness
  // dispatch, not hardcoded here) it correctly retriggers.
  it('a ~19h-stale lifelenzDar retriggers (would NOT have under the old day-cadence model)', async () => {
    const { impl, calls } = makeFetchImpl({ openIssue: null });
    const nineteenHoursAgo = new Date(NOW.getTime() - 19 * 3.6e6).toISOString();
    const fetchLatest = vi.fn(async () => nineteenHoursAgo);
    const result = await checkStream('lifelenzDar', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });

    expect(result.action).toBe('retriggered');
    expect(result.isStale).toBe(true);
    expect(result.thresholdHours).toBe(4); // cadenceHours:1 + watchdogGraceHours:3 -- not 40

    const dispatchCall = calls.find(c => c.url.includes('/dispatches'));
    expect(dispatchCall, 'expected a workflow_dispatch POST').toBeTruthy();
    expect(dispatchCall.url).toBe(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/lifelenz-dar-pull.yml/dispatches`,
    );
  });

  it('a lifelenzDar row from ~2h ago is ok -- normal run-to-run lag, not a false alarm', async () => {
    const { impl, calls } = makeFetchImpl();
    const twoHoursAgo = new Date(NOW.getTime() - 2 * 3.6e6).toISOString();
    const fetchLatest = vi.fn(async () => twoHoursAgo);
    const result = await checkStream('lifelenzDar', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(result.action).toBe('ok');
    expect(calls.length).toBe(0);
  });

  it('closeIfRecovered clears the lifelenzDar incident once a fresh row lands', async () => {
    const existing = { number: 11, title: '🟡 Scheduled pull may be stale: LifeLenz DAR' };
    const { impl, calls } = makeFetchImpl({ openIssue: existing });
    const justNow = new Date(NOW.getTime() - 0.1 * 3.6e6).toISOString();
    const fetchLatest = vi.fn(async () => justNow);
    const closed = await closeIfRecovered('lifelenzDar', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(closed).toBe(11);
    const patchCall = calls.find(c => c.method === 'PATCH');
    expect(patchCall.body).toEqual({ state: 'closed', state_reason: 'completed' });
  });
});

describe('checkStream() — real detection + retrigger against a mocked GitHub API', () => {
  // These generic detection/retrigger tests use 'lifelenz', not 'dar' -- dar is one of the 18
  // streams the 2026-11-16 QSRSoft Operator Security Notice compliance pause marks
  // `paused:true` in STREAMS (see the dedicated describe block below), so checkStream() now
  // short-circuits for it before ever calling fetchLatest. lifelenz is LifeLenz, not QSRSoft,
  // and is unaffected, so it still exercises the plain stale/fresh/escalate math this block is
  // actually about. See memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md.
  it('a fresh stream makes NO GitHub API calls at all', async () => {
    const { impl, calls } = makeFetchImpl();
    const fetchLatest = vi.fn(async () => '2026-08-29');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(result.action).toBe('ok');
    expect(calls.length).toBe(0);
  });

  it('a genuinely stale stream (no prior issue) issues a workflow_dispatch call AND opens an issue', async () => {
    const { impl, calls } = makeFetchImpl({ openIssue: null });
    const fetchLatest = vi.fn(async () => '2026-08-26'); // 3 days stale
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });

    expect(result.action).toBe('retriggered');
    expect(result.isStale).toBe(true);

    const dispatchCall = calls.find(c => c.url.includes('/dispatches'));
    expect(dispatchCall, 'expected a workflow_dispatch POST').toBeTruthy();
    expect(dispatchCall.method).toBe('POST');
    // lifelenz's registry entry owns lifelenz-pull.yml -- assert the RIGHT workflow was hit.
    expect(dispatchCall.url).toBe(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/lifelenz-pull.yml/dispatches`,
    );
    expect(dispatchCall.body).toEqual({ ref: 'main' });

    const issueCreateCall = calls.find(c => c.url.endsWith('/issues') && c.method === 'POST');
    expect(issueCreateCall, 'expected an issue to be opened recording the retrigger').toBeTruthy();
    expect(issueCreateCall.body.labels).toContain(ISSUE_LABEL);
  });

  it('a stream STILL stale with an issue already open escalates (comments) but does NOT dispatch again', async () => {
    const existing = { number: 7, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule' };
    const { impl, calls } = makeFetchImpl({ openIssue: existing });
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });

    expect(result.action).toBe('escalated');
    expect(result.issueNumber).toBe(7);

    const dispatchCall = calls.find(c => c.url.includes('/dispatches'));
    expect(dispatchCall, 'must NOT retrigger a second time for the same incident').toBeUndefined();

    // .find() over .includes('/issues/7/comments') would also match the new GET
    // (listIssueComments' own throttle check, .../comments?per_page=100, issued first) --
    // scope to the POST specifically so this keeps asserting the actual escalation comment.
    const commentCall = calls.find(c => c.url.includes('/issues/7/comments') && c.method === 'POST');
    expect(commentCall, 'expected an escalation comment on the existing issue').toBeTruthy();
    expect(commentCall.method).toBe('POST');
  });

  // 2026-12-13 -- push notification + comment throttle, added after LifeLenz DAR's own
  // false-positive staleness buried a real ~8-day outage inside 500+ unthrottled escalation
  // comments with zero push notification of any kind. See scripts/scheduled-pull-watchdog.mjs's
  // header comment and memory/finding-lifelenz-dar-watchdog-datecol-2026-12-13.md.
  it('first detection (new issue) sends an immediate email AND SMS', async () => {
    const { impl } = makeFetchImpl({ openIssue: null });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    expect(result.action).toBe('retriggered');
    expect(sends.length).toBe(2); // email + SMS
    expect(sends.some(s => s.subject.includes('LifeLenz labor/schedule'))).toBe(true);
  });

  it('continued escalation past the throttle window comments AND sends an email, but no SMS', async () => {
    const existing = { number: 7, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule', created_at: '2026-08-20T00:00:00Z' };
    // Last comment was 13h before NOW -- past NOTIFY_THROTTLE_HOURS (12h) -- so this escalates.
    const comments = [{ created_at: new Date(NOW.getTime() - 13 * 3.6e6).toISOString() }];
    const { impl, calls } = makeFetchImpl({ openIssue: existing, comments });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    expect(result.action).toBe('escalated');
    const commentCall = calls.find(c => c.url.includes('/issues/7/comments') && c.method === 'POST');
    expect(commentCall, 'past the throttle window -- expected a new comment').toBeTruthy();
    expect(sends.length).toBe(1); // email only, no repeat SMS
  });

  it('continued staleness WITHIN the throttle window does not comment or notify again', async () => {
    const existing = { number: 7, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule', created_at: '2026-08-20T00:00:00Z' };
    // Last comment was 3h before NOW -- well inside the 12h throttle window.
    const comments = [{ created_at: new Date(NOW.getTime() - 3 * 3.6e6).toISOString() }];
    const { impl, calls } = makeFetchImpl({ openIssue: existing, comments });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    expect(result.action).toBe('throttled');
    expect(result.issueNumber).toBe(7);
    const commentCall = calls.find(c => c.url.includes('/issues/7/comments') && c.method === 'POST');
    expect(commentCall, 'within the throttle window -- must NOT comment again').toBeUndefined();
    const dispatchCall = calls.find(c => c.url.includes('/dispatches'));
    expect(dispatchCall, 'must NOT retrigger either').toBeUndefined();
    expect(sends.length).toBe(0);
  });

  it('a prior comment older than the throttle window but a fresher one still inside it is NOT re-escalated', async () => {
    // Guards against reading only the FIRST comment instead of the most recent one.
    const existing = { number: 7, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule', created_at: '2026-08-15T00:00:00Z' };
    const comments = [
      { created_at: new Date(NOW.getTime() - 48 * 3.6e6).toISOString() }, // old
      { created_at: new Date(NOW.getTime() - 1 * 3.6e6).toISOString() },  // most recent -- 1h ago
    ];
    const { impl, calls } = makeFetchImpl({ openIssue: existing, comments });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });
    expect(result.action).toBe('throttled');
    expect(sends.length).toBe(0);
  });

  it('dryRun computes the verdict but makes no GitHub API calls even when stale', async () => {
    const { impl, calls } = makeFetchImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, dryRun: true });
    expect(result.action).toBe('would-check-issue');
    expect(calls.length).toBe(0);
  });

  it('an unknown stream key is a no-op, not a crash', async () => {
    const { impl } = makeFetchImpl();
    const result = await checkStream('not-a-real-stream', { fetchLatest: vi.fn(), now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(result.action).toBe('unknown-stream');
  });
});

// 🔴 2026-12-13 regression — the throttle silently never engaged once an issue passed 100
// comments, because listIssueComments() always read page 1 (the OLDEST 100), not the newest.
// Owner report: emails every ~30 min on issues with 1700-1900+ comments. See
// memory/finding-watchdog-email-noise-2026-12-13.md.
describe('listIssueComments() — pagination fix for issues past 100 comments (2026-12-13)', () => {
  it('requests the LAST page when totalComments exceeds one page', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url) => { calls.push(url); return { ok: true, json: async () => [] }; });
    await listIssueComments({ fetchImpl, token: TOKEN, owner: OWNER, repo: REPO, number: 1263, totalComments: 1900 });
    // 1900 comments / 100 per page = page 19 (ceil), not page 1.
    expect(calls[0]).toContain('page=19');
    expect(calls[0]).toContain('per_page=100');
  });

  it('still requests page 1 when totalComments fits in one page (or is omitted)', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url) => { calls.push(url); return { ok: true, json: async () => [] }; });
    await listIssueComments({ fetchImpl, token: TOKEN, owner: OWNER, repo: REPO, number: 7, totalComments: 40 });
    expect(calls[0]).toContain('page=1');
    calls.length = 0;
    await listIssueComments({ fetchImpl, token: TOKEN, owner: OWNER, repo: REPO, number: 7 });
    expect(calls[0]).toContain('page=1');
  });

  it('checkStream() throttles correctly on an issue with 1900+ comments once the real latest comment is on the last page', async () => {
    // Reproduces the live incident: an issue with 1900 total comments whose actual MOST RECENT
    // comment (on page 19) was posted 2h ago -- well within the 12h throttle. The old
    // page-1-always behavior would have read a ~months-old comment instead and never throttled.
    const existing = {
      number: 1263, title: '🟡 Scheduled pull may be stale: Sales Ledger (email)',
      created_at: '2026-09-15T14:06:40Z', comments: 1900,
    };
    const recentComment = { created_at: new Date(NOW.getTime() - 2 * 3.6e6).toISOString() };
    const { impl, calls } = makeFetchImpl({ openIssue: existing, comments: [recentComment] });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('salesLedger', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    // salesLedger is also notifyMuted (see the dedicated mute describe block below), but the
    // throttle check itself runs before the mute check -- this test is purely about whether
    // _hoursSinceLastComment reads the right page, which 'throttled' vs 'escalated' proves either way.
    expect(result.action).toBe('throttled');
    const commentCall = calls.find(c => c.url.includes('/issues/1263/comments') && c.method === 'POST');
    expect(commentCall, 'must NOT re-comment -- the real last comment is recent').toBeUndefined();
    expect(sends.length).toBe(0);
    // Confirm the GET actually asked for the last page, not page 1.
    const getCall = calls.find(c => c.method === 'GET' && c.url.includes('/issues/1263/comments'));
    expect(getCall.url).toContain('page=19');
  });
});

// Added 2026-12-13 (owner request: "dial back the alerts, this is overkill") -- Cash Sheet and
// Sales Ledger are both long-known, deliberately deferred outages (task #232) that should stay
// tracked (GH issue, retrigger) but stop pushing a notification every cycle.
describe('checkStream() — notifyMuted streams (2026-12-13)', () => {
  it('a muted stream (salesLedger) still retriggers + opens an issue, but sends NO email/SMS', async () => {
    const { impl, calls } = makeFetchImpl({ openIssue: null });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('salesLedger', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    expect(result.action).toBe('retriggered');
    expect(result.muted).toBe(true);
    expect(calls.find(c => c.url.includes('/dispatches')), 'still retriggers despite being muted').toBeTruthy();
    expect(calls.find(c => c.url.endsWith('/issues') && c.method === 'POST'), 'still opens an issue despite being muted').toBeTruthy();
    expect(sends.length).toBe(0);
  });

  it('a muted stream past the throttle still comments on its issue, but sends no email', async () => {
    const existing = { number: 1531, title: '🟡 Scheduled pull may be stale: Cash Sheet (email)', created_at: '2026-10-22T15:27:30Z', comments: 1700 };
    const oldComment = { created_at: new Date(NOW.getTime() - 24 * 3.6e6).toISOString() };
    const { impl, calls } = makeFetchImpl({ openIssue: existing, comments: [oldComment] });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('cashSheet', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl });

    expect(result.action).toBe('escalated');
    expect(result.muted).toBe(true);
    const commentCall = calls.find(c => c.url.includes('/issues/1531/comments') && c.method === 'POST');
    expect(commentCall, 'still comments for tracking purposes').toBeTruthy();
    expect(sends.length).toBe(0);
  });

  it('a muted stream never populates the digest collect array', async () => {
    const { impl } = makeFetchImpl({ openIssue: null });
    const collect = [];
    const fetchLatest = vi.fn(async () => '2026-08-26');
    await checkStream('salesLedger', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, collect });
    expect(collect.length).toBe(0);
  });
});

// Added 2026-12-13 -- consolidating per-run alerts into one digest instead of one email per
// stream (owner report: 3 separate emails back-to-back in the same run).
describe('checkStream() with `collect` — digest mode (2026-12-13)', () => {
  it('a first-detection stream pushes into collect instead of notifying directly', async () => {
    const { impl } = makeFetchImpl({ openIssue: null });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const collect = [];
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl, collect });

    expect(result.action).toBe('retriggered');
    expect(sends.length).toBe(0); // nothing sent directly
    expect(collect.length).toBe(1);
    expect(collect[0]).toMatchObject({ kind: 'first', label: 'LifeLenz labor/schedule' });
  });

  it('a continued-escalation stream pushes into collect with its issue number', async () => {
    const existing = { number: 7, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule', created_at: '2026-08-20T00:00:00Z' };
    const comments = [{ created_at: new Date(NOW.getTime() - 13 * 3.6e6).toISOString() }];
    const { impl } = makeFetchImpl({ openIssue: existing, comments });
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    const collect = [];
    const fetchLatest = vi.fn(async () => '2026-08-26');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl, notifyImpl, collect });

    expect(result.action).toBe('escalated');
    expect(sends.length).toBe(0);
    expect(collect.length).toBe(1);
    expect(collect[0]).toMatchObject({ kind: 'continued', issueNumber: 7 });
  });
});

describe('sendDigest() — one combined email (and conditional SMS) per run', () => {
  it('sends nothing when the collect array is empty', async () => {
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    await sendDigest([], notifyImpl);
    expect(sends.length).toBe(0);
  });

  it('a single combined email lists every stream, one line each', async () => {
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    await sendDigest([
      { kind: 'first', label: 'Sales Ledger (email)', staleHours: 61.5, thresholdHours: 40 },
      { kind: 'first', label: 'Cash Sheet (email)', staleHours: 61.5, thresholdHours: 40 },
      { kind: 'continued', label: 'Daily Glimpse (email)', staleHours: 61.0, thresholdHours: 40, issueNumber: 2301 },
    ], notifyImpl);
    expect(sends.length).toBe(2); // one combined email + one combined SMS (first detections present) -- not three of each
    const email = sends[0];
    expect(email.text).toContain('Sales Ledger (email)');
    expect(email.text).toContain('Cash Sheet (email)');
    expect(email.text).toContain('Daily Glimpse (email)');
    expect(email.text).toContain('#2301');
  });

  it('sends one email only (no SMS) when every entry is a continued escalation, nothing NEW', async () => {
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    await sendDigest([{ kind: 'continued', label: 'Daily Glimpse (email)', staleHours: 61, thresholdHours: 40, issueNumber: 2301 }], notifyImpl);
    expect(sends.length).toBe(1); // email only, no SMS -- nothing NEW this run
  });

  it('sends exactly one SMS (not one per stream) when multiple first detections land in the same run', async () => {
    const { impl: notifyImpl, sends } = makeNotifyImpl();
    await sendDigest([
      { kind: 'first', label: 'Sales Ledger (email)', staleHours: 61.5, thresholdHours: 40 },
      { kind: 'first', label: 'Cash Sheet (email)', staleHours: 61.5, thresholdHours: 40 },
    ], notifyImpl);
    expect(sends.length).toBe(2); // one email + one SMS, not two of each
  });
});

describe('checkStream() — QSRSoft Operator Security Notice compliance pause (2026-11-16)', () => {
  // The owner's own follow-up instruction was "make sure there are no other failsafes that
  // will override it again" -- this is the watchdog half of that: a paused stream must never
  // reach fetchLatest, dispatchWorkflow, or issue creation, no matter how stale it looks.
  it('a retired stream (dar, archived 2026-12-17: no registry entry) short-circuits before fetchLatest is even called -- no GitHub API calls, regardless of staleness', async () => {
    const { impl, calls } = makeFetchImpl();
    const fetchLatest = vi.fn(async () => '2000-01-01'); // maximally stale, if it were ever checked
    const result = await checkStream('dar', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(result.action).toBe('paused');
    expect(result.pausedReason).toBeTruthy();
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(calls.length).toBe(0);
  });

  it('a paused stream short-circuits the same way even in dryRun mode', async () => {
    const fetchLatest = vi.fn(async () => '2000-01-01');
    const result = await checkStream('ebos', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, dryRun: true });
    expect(result.action).toBe('paused');
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it('an unpaused stream (lifelenz) is unaffected by the compliance pause', async () => {
    const { impl } = makeFetchImpl();
    const fetchLatest = vi.fn(async () => '2026-08-29');
    const result = await checkStream('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(result.action).toBe('ok');
    expect(fetchLatest).toHaveBeenCalled();
  });
});

describe('closeIfRecovered() — closes a stale-issue once the stream is fresh again', () => {
  it('closes and comments on the open issue when the stream has recovered', async () => {
    const existing = { number: 9, title: '🟡 Scheduled pull may be stale: LifeLenz labor/schedule' };
    const { impl, calls } = makeFetchImpl({ openIssue: existing });
    const fetchLatest = vi.fn(async () => '2026-08-29'); // fresh now
    await closeIfRecovered('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });

    const patchCall = calls.find(c => c.method === 'PATCH');
    expect(patchCall, 'expected the issue to be closed via PATCH').toBeTruthy();
    expect(patchCall.body).toEqual({ state: 'closed', state_reason: 'completed' });
  });

  it('does nothing when the stream is fresh and no issue is open', async () => {
    const { impl, calls } = makeFetchImpl({ openIssue: null });
    const fetchLatest = vi.fn(async () => '2026-08-29');
    const closed = await closeIfRecovered('lifelenz', { fetchLatest, now: NOW, token: TOKEN, owner: OWNER, repo: REPO, fetchImpl: impl });
    expect(closed).toBeNull();
    expect(calls.some(c => c.method === 'PATCH')).toBe(false);
  });
});
