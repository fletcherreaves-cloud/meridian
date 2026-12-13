#!/usr/bin/env node
// scripts/scheduled-pull-watchdog.mjs — dispatch #210, "should have run by now, silently
// didn't" safety net.
//
// WHY THIS EXISTS: on 2026-08-29 the QSRSoft Daily Activity Pull silently failed to fire
// for its two morning scheduled runs (~3am and ~5am CT) — not a failure, the workflow
// simply never started (confirmed live via the GitHub Actions API: no run exists between
// 01:57 UTC and manual intervention at 11:52 UTC, while sibling pull workflows ran fine
// in the same window). This matches GitHub's own documented behavior: scheduled cron
// triggers are best-effort and can be silently dropped under platform load. A repo with
// many workflows clustered at the same top-of-hour times (this one) is more exposed to
// it. A second, independent measurement the same day found the same failure mode on the
// on-hand pull's own daily progress-snapshot window.
//
// This is EXPLICITLY NOT sync-failure-watch.yml, which watches for a workflow that RAN
// and FAILED (`workflow_run` + conclusion=failure) — a different, already-covered
// failure mode. This watchdog instead reads the DATA each critical stream is supposed to
// produce and asks "is it as fresh as it should be by now", independent of whether any
// workflow run even started. Neither replaces the other.
//
// SOURCE OF TRUTH: src/engine/stream-freshness.js's STREAMS array — the same registry
// At-A-Glance's own per-stream freshness checklist reads (#171). This file does not
// hand-list streams a second time; it only adds the Supabase table/column + owning
// workflow file that a browser-side `dsField` can't carry (see
// scripts/lib/scheduled-pull-registry.mjs's own header for why that's additive, not
// duplicated, and src/__tests__/scheduled-pull-registry.test.js for the guard that keeps
// the two in lockstep).
//
// DETECTION: a stream is "stale" when its latest row's date is older than
// (cadenceDays × 24h) + WATCHDOG_GRACE_HOURS. Grace defaults to 16h (40h total for a
// daily stream) — deliberately generous, not a hair-trigger. These streams carry a DATE
// column, not a timestamp, and every pull runs once a morning (UTC), so the NORMAL
// worst-case age of the freshest row — right before the next run lands — is already
// close to 24h + however late that run is, and GitHub's scheduled runs are documented as
// sparse/delayed (every pull script's own comments already assume this, e.g.
// qsrsoft-onhand-pull.mjs's PROGRESS_SNAPSHOT_WINDOW). 40h leaves real margin above that
// normal cycle while still catching a genuine multi-hour-to-multi-day no-show. This is a
// reasoned default, not a live-measured threshold (CLAUDE.md's own standing rule against
// inventing thresholds) — recalibrate once this watchdog has accumulated real detections
// to compare against, the same way the swing alarm's -10% and the count-completeness
// 0.75 were eventually grounded in measured distributions instead of a first guess.
//
// RETRIGGER: workflow_dispatch via the GitHub REST API, using GITHUB_TOKEN (this repo's
// default token already has `actions: write` granted explicitly below in the workflow —
// workflow_dispatch is one of the two events GitHub explicitly exempts from the
// GITHUB_TOKEN "won't trigger further workflow runs" restriction, the other being
// repository_dispatch, so this works with the default token and needs no extra PAT).
//
// THROTTLE: at most one automatic retrigger per stream PER INCIDENT (not per detection
// cycle in the trivial sense, but in the meaningful one — this watchdog will not
// re-dispatch the same still-stale stream every 30-60 min forever). State lives in a
// GitHub issue (same mechanism sync-failure-watch.yml already uses for its own state) —
// no open issue for a stream yet: retrigger AND open one. Issue already open (the
// previous retrigger didn't clear the staleness by this cycle): comment instead of
// dispatching again — a workflow that's still failing after a retrigger is failing for a
// REAL reason, which is sync-failure-watch.yml's job once that workflow run completes and
// reports failure. The issue is the louder signal this dispatch's Task 3.4 asks for.
//
// 🔴 PUSH NOTIFICATION + COMMENT THROTTLE (added 2026-12-13, owner report: LifeLenz DAR
// looked stale in the app and nobody had been told). Found live: this watchdog's own
// escalation path had NO throttle at all (every ~2h detection cycle posted a fresh
// comment on the open issue, forever, for as long as the stream stayed stale) and NO
// push notification of any kind (sync-failure-watch.yml sends email+SMS via Resend on a
// workflow FAILURE; this watchdog's "data never showed up" failure mode had no equivalent
// — a silently-stale stream was "covered" by an open GitHub issue nobody was pinged about).
// Measured consequence: issue #1531 (Sales Ledger email) and #1263 (Cash Sheet email) had
// accumulated 1676 and 1776 unthrottled comments respectively, open since 2026-10-22 and
// 2026-09-15 — genuine multi-month outages sitting in plain sight with no alert ever sent.
// Mirrors sync-failure-watch.yml's own design exactly: immediate email+SMS on first
// detection (new issue + retrigger), a NOTIFY_THROTTLE_HOURS-gated email-only comment on
// continued staleness (no repeat SMS for something already known to be down), and no
// comment/send at all inside the throttle window. Reuses postResend()/EMAIL_TO/SMS_TO from
// scripts/lib/resend-notify.mjs rather than duplicating sync-failure-watch.yml's inlined
// copy — this script already has a checkout+npm ci step (unlike that workflow's bare
// github-script job), so importing the real module is strictly better than copying it a
// second time. See memory/finding-lifelenz-dar-watchdog-datecol-2026-12-13.md.

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { STREAMS } from '../src/engine/stream-freshness.js';
import { postResend, EMAIL_TO, SMS_TO } from './lib/resend-notify.mjs';

export const NOTIFY_THROTTLE_HOURS = Number(process.env.WATCHDOG_NOTIFY_THROTTLE_HOURS ?? 12);
import { PULL_REGISTRY } from './lib/scheduled-pull-registry.mjs';

const DEBUG = process.env.QSRSOFT_DEBUG === '1';
export const ISSUE_LABEL = 'scheduled-pull-stale';
export const GRACE_HOURS = Number(process.env.WATCHDOG_GRACE_HOURS ?? 16);

// ── Pure staleness math ────────────────────────────────────────────────────────
/**
 * `latestDateStr`: a plain 'YYYY-MM-DD' date (most registry entries) OR a full ISO
 * timestamp string like a Postgres `timestamptz` select returns (the `updated_at`-keyed
 * entries -- onHand/variance/inventorySummary, and 'lifelenz' since the 2026-11-30 fix
 * below) -- OR null (no row found at all, treated as maximally stale, matching
 * stream-freshness.js's own Infinity-staleDays convention for a stream with no usable
 * date). Appending `T00:00:00Z` unconditionally (the old behavior) corrupted a timestamp
 * input into an invalid, doubled datetime string ("...+00:00T00:00:00Z") that parsed to
 * NaN -- every `updated_at`-keyed entry would have read as permanently maximally stale
 * the moment it was ever actually checked. Never caught live because every entry that used
 * `updated_at` (onHand/variance/inventorySummary) has also been `paused:true` since before
 * this function was ever exercised against one, so `checkStream` always short-circuited
 * before reaching here. Detect which shape it is instead of assuming: a bare date has no
 * 'T', a timestamp does.
 */
export function computeStaleness(latestDateStr, cadenceDays, now = new Date(), graceHours = GRACE_HOURS) {
  return _staleFromThresholdHours(latestDateStr, cadenceDays * 24 + graceHours, now);
}

// Hour-cadence sibling (2026-12-02) -- for a stream whose real pull cadence is hours, not
// days (lifelenzDar, 'cadenceHours:1' in STREAMS). `cadenceDays * 24` above silently assumes
// every stream is daily-or-slower; a genuinely hourly stream needs its threshold built from
// hours directly, not a day fraction, and with its own (much smaller) grace -- see
// stream-freshness.js's WARN_GRACE_HOURS/CRIT_GRACE_HOURS for why. See
// memory/finding-lifelenz-dar-stale-threshold-2026-12-02.md for the live incident
// (cadenceDays:1 + this script's own default 16h grace meant an hourly pull could run ~40h
// silent before even crossing this watchdog's threshold) that motivated this.
export function computeStalenessFromHours(latestDateStr, cadenceHours, now = new Date(), graceHours) {
  return _staleFromThresholdHours(latestDateStr, cadenceHours + graceHours, now);
}

// Picks computeStaleness (days) vs computeStalenessFromHours (hours) per the STREAMS entry's
// own declared cadence unit, and threads a per-stream grace override (`watchdogGraceHours`)
// through either path -- so a stream doesn't have to accept this script's one global
// GRACE_HOURS default when its own real cadence calls for something tighter or looser.
function _computeStreamStaleness(streamMeta, latest, now) {
  const grace = streamMeta.watchdogGraceHours ?? GRACE_HOURS;
  return streamMeta.cadenceHours != null
    ? computeStalenessFromHours(latest, streamMeta.cadenceHours, now, grace)
    : computeStaleness(latest, streamMeta.cadenceDays, now, grace);
}

function _staleFromThresholdHours(latestDateStr, thresholdHours, now) {
  if (!latestDateStr) return { staleHours: Infinity, isStale: true, thresholdHours };
  const latestMs = latestDateStr.includes('T')
    ? new Date(latestDateStr).getTime()
    : new Date(`${latestDateStr}T00:00:00Z`).getTime();
  if (Number.isNaN(latestMs)) return { staleHours: Infinity, isStale: true, thresholdHours };
  const staleHours = (now.getTime() - latestMs) / 3.6e6;
  return { staleHours, isStale: staleHours > thresholdHours, thresholdHours };
}

// ── Supabase read (real implementation; tests inject a stub instead) ──────────
export async function fetchLatestDate(supabase, { table, dateCol, clampToToday }, now = new Date()) {
  let q = supabase.from(table).select(dateCol).order(dateCol, { ascending: false }).limit(1);
  if (clampToToday) q = q.lte(dateCol, now.toISOString().slice(0, 10));
  const { data, error } = await q;
  if (error) { console.warn(`[watchdog] ${table} query error: ${error.message}`); return null; }
  return data && data[0] ? data[0][dateCol] : null;
}

// ── GitHub REST helpers (injectable fetchImpl so this is testable with no network) ──
function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

export async function dispatchWorkflow({ fetchImpl = fetch, token, owner, repo, workflowFile, ref = 'main' }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const res = await fetchImpl(url, { method: 'POST', headers: ghHeaders(token), body: JSON.stringify({ ref }) });
  if (!res.ok) console.warn(`[watchdog] workflow_dispatch ${workflowFile} HTTP ${res.status}`);
  return res;
}

export async function ensureLabel({ fetchImpl = fetch, token, owner, repo, label }) {
  const getUrl = `https://api.github.com/repos/${owner}/${repo}/labels/${encodeURIComponent(label)}`;
  const got = await fetchImpl(getUrl, { headers: ghHeaders(token) }).catch(() => null);
  if (got && got.ok) return;
  const createUrl = `https://api.github.com/repos/${owner}/${repo}/labels`;
  await fetchImpl(createUrl, {
    method: 'POST', headers: ghHeaders(token),
    body: JSON.stringify({ name: label, color: 'fbca04', description: 'A scheduled data pull should have run by now and did not' }),
  }).catch(() => {}); // harmless race if two runs finish together
}

export async function findOpenIssue({ fetchImpl = fetch, token, owner, repo, label, title }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`;
  const res = await fetchImpl(url, { headers: ghHeaders(token) });
  if (!res.ok) return null;
  const list = await res.json();
  return (Array.isArray(list) ? list : []).find(i => i.title === title) || null;
}

export async function createIssue({ fetchImpl = fetch, token, owner, repo, title, body, label }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues`;
  return fetchImpl(url, { method: 'POST', headers: ghHeaders(token), body: JSON.stringify({ title, body, labels: [label] }) });
}

export async function commentOnIssue({ fetchImpl = fetch, token, owner, repo, number, body }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments`;
  return fetchImpl(url, { method: 'POST', headers: ghHeaders(token), body: JSON.stringify({ body }) });
}

// One GET, no pagination -- an issue that's been escalating for months can carry hundreds
// of comments, but all this needs is "when was the last one", so `per_page=1` + a
// `page=last` derivation would be ideal; GitHub's REST API has no cheap "just the last
// one" primitive, so this takes the simple, honest route (matches sync-failure-watch.yml's
// own github.paginate(listComments) exactly, just without octokit's helper). A malformed or
// non-array response (including this file's own test mocks, which don't model a comments
// GET distinctly from a comment POST) is treated as "no comments" -- NOT a throttle false
// positive, since `_hoursSinceLastComment` below falls back to `createdAt` when the list is
// empty, and a NaN hoursSince (no createdAt either) always reads as "not throttled" --
// preserving this function's pre-2026-12-13 "just comment" behavior when the throttle
// signal is unavailable, rather than silently going quiet.
export async function listIssueComments({ fetchImpl = fetch, token, owner, repo, number }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`;
  const res = await fetchImpl(url, { headers: ghHeaders(token) }).catch(() => null);
  if (!res || !res.ok) return [];
  const list = await res.json().catch(() => []);
  return Array.isArray(list) ? list : [];
}

// Hours since the last throttle-relevant activity on an issue: the newest comment if any
// exist, else the issue's own creation time. NaN (no createdAt either, or an invalid date)
// reads as "not throttled" everywhere this is compared with `<`, since `NaN < anything` is
// always false -- the safe default when the throttle signal can't be computed.
function _hoursSinceLastComment(comments, createdAt, now) {
  const last = comments.length ? comments[comments.length - 1].created_at : createdAt;
  const lastMs = new Date(last).getTime();
  return (now.getTime() - lastMs) / 3.6e6;
}

function buildBody({ label, latest, staleHours, thresholdHours, workflowFile }, isEscalation) {
  const footer = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code) — scheduled-pull-watchdog_';
  const staleTxt = `**${label}** is ${staleHours === Infinity ? 'unreadable (no usable date found)' : `${staleHours.toFixed(1)}h stale`} — threshold is ${thresholdHours}h.`;
  if (!isEscalation) {
    return `${staleTxt}\n\n` +
      `Last row date: \`${latest ?? 'none'}\`.\n\n` +
      `Automatically re-triggered **${workflowFile}** via \`workflow_dispatch\`. If this was ` +
      `a genuine silent no-show (a scheduled cron trigger that simply never fired — GitHub's ` +
      `own documented best-effort behavior for scheduled runs), the retrigger should clear it ` +
      `within one run. If it's still stale on the next detection cycle, that likely means the ` +
      `workflow IS running but failing for a real reason — check ` +
      `[Sync Failure Watch](../../issues?q=label%3Async-failure) for a matching issue, and the ` +
      `job log directly.${footer}`;
  }
  return `Still stale after the automatic retrigger — ${staleTxt}\n\n` +
    `Last row date: \`${latest ?? 'none'}\`.\n\n` +
    `This watchdog does not retrigger a second time for the same incident (that would loop ` +
    `a workflow that's failing for a real reason, which is ` +
    `[Sync Failure Watch](../../actions/workflows/sync-failure-watch.yml)'s job once it runs ` +
    `and fails). **This needs a human look** — check the job log for **${workflowFile}** ` +
    `directly.${footer}`;
}

// ── Per-stream orchestration ────────────────────────────────────────────────────
/**
 * `deps.fetchLatest(registryEntry, now) => Promise<dateStr|null>` — injected so tests
 * never touch a real Supabase client. `deps.fetchImpl` — injected fetch for the GitHub
 * calls. `deps.dryRun` — compute and report, but never actually call the GitHub API
 * (used by --dry-run and by tests that only want the detection half).
 */
// Email+SMS (first detection) / email-only (throttled-through continued escalation) — see
// this file's 2026-12-13 header comment. `notifyImpl` defaults to the real `postResend`
// but is injectable so a test can assert on it without touching the network; the real
// `postResend` itself already no-ops (returns false, no fetch) when RESEND_API_KEY is
// unset, which is the case in every test/dry-run environment, so an un-stubbed call here
// is safe by default, not just in principle.
async function _notifyFirstDetection(base, notifyImpl) {
  const staleTxt = base.staleHours === Infinity ? 'unreadable (no usable date found)' : `${base.staleHours.toFixed(1)}h stale`;
  const text = `Meridian: ${base.label} is ${staleTxt} (threshold ${base.thresholdHours}h). Automatically re-triggered ${base.workflowFile}.`;
  await notifyImpl({ to: EMAIL_TO, subject: `🟡 Meridian scheduled pull may be stale: ${base.label}`, text }).catch(() => {});
  await notifyImpl({ to: SMS_TO, subject: 'Meridian', text: text.length > 300 ? text.slice(0, 297) + '...' : text }).catch(() => {});
}

async function _notifyContinuedEscalation(base, issueNumber, notifyImpl) {
  const staleTxt = base.staleHours === Infinity ? 'unreadable (no usable date found)' : `${base.staleHours.toFixed(1)}h stale`;
  const text = `Meridian: ${base.label} is STILL ${staleTxt} (threshold ${base.thresholdHours}h) after the automatic retrigger — needs a human look. Issue #${issueNumber}.`;
  await notifyImpl({ to: EMAIL_TO, subject: `🔴 Meridian scheduled pull still stale: ${base.label}`, text }).catch(() => {});
}

export async function checkStream(key, deps) {
  const { fetchLatest, now = new Date(), token, owner, repo, fetchImpl = fetch, dryRun = false, notifyImpl = postResend } = deps;
  const streamMeta = STREAMS.find(s => s.key === key);
  const reg = PULL_REGISTRY[key];
  if (!streamMeta || !reg) return { key, action: 'unknown-stream' };
  if (streamMeta.paused || reg.paused) {
    return { key, label: streamMeta.label, action: 'paused', pausedReason: streamMeta.pausedReason || reg.pausedReason };
  }

  const latest = await fetchLatest(reg, now);
  const { staleHours, isStale, thresholdHours } = _computeStreamStaleness(streamMeta, latest, now);
  const base = { key, label: streamMeta.label, latest, staleHours, isStale, thresholdHours, workflowFile: reg.workflowFile };
  if (!isStale) return { ...base, action: 'ok' };

  const title = `🟡 Scheduled pull may be stale: ${streamMeta.label}`;
  if (dryRun) return { ...base, action: 'would-check-issue', title };

  await ensureLabel({ fetchImpl, token, owner, repo, label: ISSUE_LABEL });
  const existing = await findOpenIssue({ fetchImpl, token, owner, repo, label: ISSUE_LABEL, title });

  if (!existing) {
    await dispatchWorkflow({ fetchImpl, token, owner, repo, workflowFile: reg.workflowFile });
    await createIssue({ fetchImpl, token, owner, repo, label: ISSUE_LABEL, title, body: buildBody(base, false) });
    await _notifyFirstDetection(base, notifyImpl);
    return { ...base, action: 'retriggered' };
  }

  // Throttle continued escalation the same way sync-failure-watch.yml throttles its own
  // continued-failure comments — at most one comment (and one email) per
  // NOTIFY_THROTTLE_HOURS, not one every single detection cycle forever. A malformed/empty
  // comments read or a missing `existing.created_at` makes hoursSince NaN, which always
  // reads as "not throttled" (see _hoursSinceLastComment's own comment) — this stream's
  // pre-2026-12-13 behavior of "just comment" whenever the throttle signal is unavailable.
  const comments = await listIssueComments({ fetchImpl, token, owner, repo, number: existing.number });
  const hoursSinceLast = _hoursSinceLastComment(comments, existing.created_at, now);
  if (hoursSinceLast < NOTIFY_THROTTLE_HOURS) {
    return { ...base, action: 'throttled', issueNumber: existing.number };
  }
  await commentOnIssue({ fetchImpl, token, owner, repo, number: existing.number, body: buildBody(base, true) });
  await _notifyContinuedEscalation(base, existing.number, notifyImpl);
  return { ...base, action: 'escalated', issueNumber: existing.number };
}

// Recovery: close any open stale-issue for a stream that is fresh again — mirrors
// sync-failure-watch.yml's own success-path close, so an incident doesn't sit open forever
// once the (re-triggered or otherwise recovered) pull catches back up.
export async function closeIfRecovered(key, deps) {
  const { fetchLatest, now = new Date(), token, owner, repo, fetchImpl = fetch, dryRun = false } = deps;
  const streamMeta = STREAMS.find(s => s.key === key);
  const reg = PULL_REGISTRY[key];
  if (!streamMeta || !reg || dryRun) return null;
  const latest = await fetchLatest(reg, now);
  const { isStale } = _computeStreamStaleness(streamMeta, latest, now);
  if (isStale) return null;
  const title = `🟡 Scheduled pull may be stale: ${streamMeta.label}`;
  const existing = await findOpenIssue({ fetchImpl, token, owner, repo, label: ISSUE_LABEL, title });
  if (!existing) return null;
  await commentOnIssue({ fetchImpl, token, owner, repo, number: existing.number, body: `✅ Recovered — ${streamMeta.label} is fresh again.` });
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${existing.number}`;
  await fetchImpl(url, { method: 'PATCH', headers: ghHeaders(token), body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
  return existing.number;
}

// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const token = process.env.GITHUB_TOKEN;
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  if (!token || !owner || !repo) {
    console.error('[watchdog] missing GITHUB_TOKEN or GITHUB_REPOSITORY — cannot check/retrigger');
    process.exit(1);
  }
  const now = new Date();
  const fetchLatest = (reg, asOf) => fetchLatestDate(supabase, reg, asOf);

  let staleCount = 0, retriggered = 0, escalated = 0, throttled = 0;
  for (const key of Object.keys(PULL_REGISTRY)) {
    const result = await checkStream(key, { fetchLatest, now, token, owner, repo });
    if (result.action === 'paused') {
      if (DEBUG) console.log(`[watchdog] ${key}: paused (${result.pausedReason})`);
      continue;
    }
    if (result.action === 'ok') {
      if (DEBUG) console.log(`[watchdog] ${key}: ok (${result.staleHours.toFixed(1)}h, threshold ${result.thresholdHours}h)`);
      await closeIfRecovered(key, { fetchLatest, now, token, owner, repo }); // no-op if nothing was open
      continue;
    }
    staleCount++;
    if (result.action === 'retriggered') { retriggered++; console.log(`[watchdog] 🔔 ${result.label} stale (${result.staleHours.toFixed(1)}h > ${result.thresholdHours}h) — retriggered ${result.workflowFile}`); }
    else if (result.action === 'escalated') { escalated++; console.log(`[watchdog] 🔴 ${result.label} STILL stale after a prior retrigger — escalated on issue #${result.issueNumber}`); }
    else if (result.action === 'throttled') { throttled++; if (DEBUG) console.log(`[watchdog] ${result.label} still stale, issue #${result.issueNumber} already commented within ${NOTIFY_THROTTLE_HOURS}h — not re-commenting`); }
    else console.warn(`[watchdog] ${key}: unexpected action ${result.action}`);
  }
  console.log(`[watchdog] ✓ checked ${Object.keys(PULL_REGISTRY).length} streams — ${staleCount} stale (${retriggered} retriggered, ${escalated} escalated, ${throttled} throttled)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[watchdog] fatal:', err); process.exit(1); });
}
