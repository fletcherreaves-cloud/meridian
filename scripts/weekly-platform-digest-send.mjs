#!/usr/bin/env node
// scripts/weekly-platform-digest-send.mjs — ONE weekly "state of the platform" email.
//
// Owner-liked suggestion (coordinator, live session, 2026-12-10): instead of separately checking
// Stream Health, Crash Reporting, and (once it lands) panel-usage tracking, push a single weekly
// rollup of the highlights. Full design/content/cadence writeup:
// memory/project-weekly-platform-digest.md.
//
// Mirrors scripts/weekly-cycle-digest-send.mjs's own content+send split: this file is the
// orchestration glue only — the actual summarization lives in scripts/lib/platform-digest.mjs
// (testable without a real build or a real Supabase client) and the actual HTML lives in
// scripts/lib/platform-digest-email.mjs (pure, testable with fixture summaries).
//
// Delivery reuses the SAME Resend send path + owner-only safety gate every other scheduled
// digest in this repo already uses (scripts/lib/resend-notify.mjs's gateRecipients()) — not a
// third delivery mechanism. Recipients: real per-user opt-in via email_digest_subscriptions
// (digest_key 'platform_health_digest', src/engine/email-digest-catalog.js), falling back to
// EMAIL_TO only when nobody has subscribed yet — same fallback every sibling digest uses so this
// never silently sends to zero people mid-rollout.
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY
// Optional: PLATFORM_DIGEST_DRY_RUN=1 (build the email, print it, never call Resend)
//           PLATFORM_DIGEST_LOG=<path> (override the bundle-size history log path, for tests/local runs)

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { postResend, EMAIL_TO, gateRecipients } from './lib/resend-notify.mjs';
import { loadDigestSubscriberEmails } from './lib/email-digest-subscriptions.mjs';
import { fetchLatestDate } from './scheduled-pull-watchdog.mjs';
import { PULL_REGISTRY } from './lib/scheduled-pull-registry.mjs';
import { collectStreamHealthSummary, summarizeCrashReports, summarizeLeastUsedPanels } from './lib/platform-digest.mjs';
import { readBundleSizeHistory, summarizeBundleTrend } from './lib/bundle-size-history.mjs';
import { buildPlatformDigestEmail } from './lib/platform-digest-email.mjs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOG_PATH = join(__dirname, '..', 'memory', 'bundle-size-history.jsonl');

const DRY_RUN = process.env.PLATFORM_DIGEST_DRY_RUN === '1';
const LOG_PATH = process.env.PLATFORM_DIGEST_LOG || DEFAULT_LOG_PATH;

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export async function buildDigest(now = new Date()) {
  // No Supabase configured (e.g. a local/no-secrets run) -> every stream reads as "no usable
  // date found", same maximally-stale-but-not-crashing reading fetchLatestDate itself gives a
  // genuinely empty table. Short-circuiting here (rather than passing a null client into
  // fetchLatestDate, which throws on `.from()`) keeps that the SAME codepath/verdict either way.
  const fetchLatest = supabase ? (reg, asOf) => fetchLatestDate(supabase, reg, asOf) : async () => null;
  const streamHealth = Object.keys(PULL_REGISTRY).length
    ? await collectStreamHealthSummary(fetchLatest, now)
    : null;

  const sinceISO = new Date(now.getTime() - 7 * 86400000).toISOString();
  const crashSummary = await summarizeCrashReports(supabase, sinceISO);
  const panelUsage = await summarizeLeastUsedPanels(supabase, { sinceISO });

  const history = readBundleSizeHistory(LOG_PATH);
  const bundleTrend = summarizeBundleTrend(history);

  return buildPlatformDigestEmail({ dateStr: todayUtc(now), streamHealth, crashSummary, bundleTrend, panelUsage });
}

async function main() {
  const { subject, html } = await buildDigest();

  if (DRY_RUN) {
    console.log(`[weekly-platform-digest-send] DRY RUN — subject: ${subject}`);
    console.log(html);
    return;
  }

  const subs = await loadDigestSubscriberEmails(supabase, 'platform_health_digest');
  const recipients = subs.length ? subs : [EMAIL_TO];
  // Owner-only safety gate (resend-notify.mjs's EMAIL_DIGESTS_OWNER_ONLY_GATE) — caps the actual
  // Resend send to the owner's own address only, same as every other scheduled digest.
  const sendTo = gateRecipients(recipients);
  const results = await Promise.all(sendTo.map(to => postResend({ to, subject, html })));
  const ok = results.every(Boolean);
  console.log(`[weekly-platform-digest-send] ${ok ? '✓ sent' : '✗ FAILED'} — ${sendTo.length} recipient${sendTo.length === 1 ? '' : 's'}`);
  if (!ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[weekly-platform-digest-send] fatal:', err); process.exit(1); });
}
