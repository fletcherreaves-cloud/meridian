#!/usr/bin/env node
// scripts/stream-reconciliation.mjs — the "standing, scheduled" version of the one-off
// cross-stream reconciliation audits this repo has done by hand before
// (memory/audit-emailed-stream-redundancy-2026-08-27.md, dispatch #165; CLAUDE.md's LifeLenz
// net_sales-vs-QSRSoft product_sales measurement). Owner-requested 2026-12-10, in session,
// after liking the idea raised live.
//
// WHAT THIS DOES: for each pair in scripts/lib/reconciliation-pairs.mjs's PAIRS, reads a
// bounded recent window of both sides' rows, joins them by (loc,date), computes a per-FIELD
// match rate (scripts/lib/stream-reconciliation.mjs — the same method the 08-27 audit did by
// hand), and compares the result against the last stored baseline for that pair (persisted in
// a dedicated GitHub issue's body, not a new Supabase table — see that module's own header for
// why). A pair's baseline is updated every run; a GitHub issue COMMENT is posted only when a
// field moved meaningfully from its last baseline (>=10 pts, or crossed a match-quality band)
// or the pair's overlap status itself changed — never every run for a still-stable result.
//
// THIS IS READ-ONLY. It never writes, upserts, or otherwise modifies any production
// (Supabase) data — only Supabase READS, plus writes to a GitHub issue (not production data)
// for its own state. It never changes a metric's source, chain ordering, or fallback — if a
// measurement surfaces something that looks like a real code gap (the dtMixPct-style "zero
// fallback at all" bug the 08-27 audit itself found and fixed in the same PR), this script
// only REPORTS it in the issue; fixing it is separate, Tier-B-or-higher work per CLAUDE.md.
//
// CADENCE: weekly (see .github/workflows/stream-reconciliation.yml for the exact cron + the
// reasoning — daily would re-measure a number that moves slowly, if at all, at 7x the cost for
// no extra signal; this is explicitly NOT the kind of thing scheduled-pull-watchdog.mjs's
// "should have run by now" check is for).
//
// Env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY (same
// four every other scheduled script in this repo reads). RECONCILE_LOOKBACK_DAYS (default 35)
// bounds the daily-grain pairs' query window; RECONCILE_LOOKBACK_DAYS_HOURLY (default 14)
// bounds the one hourly-grain pair (lifelenz_dar) separately, since an hourly table is ~24x
// more rows per day of window than a daily one at the same lookback.

import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { PAIRS, aggregateLifelenzDarDaily } from './lib/reconciliation-pairs.mjs';
import {
  joinByLocDate, reconcilePair, diffPairAgainstBaseline,
  parseBaselineFromBody, buildIssueBody, buildEscalationComment,
} from './lib/stream-reconciliation.mjs';

const DEBUG = process.env.QSRSOFT_DEBUG === '1';
export const ISSUE_LABEL = 'stream-reconciliation-baseline';
const LOOKBACK_DAYS = Number(process.env.RECONCILE_LOOKBACK_DAYS ?? 35);
const LOOKBACK_DAYS_HOURLY = Number(process.env.RECONCILE_LOOKBACK_DAYS_HOURLY ?? 14);

function isoDaysAgo(n, now = new Date()) {
  const d = new Date(now); d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// ── Supabase read (paginated — a 35-day/27-store daily table can sit right at/over the 1000-row
// default page cap; the hourly lifelenz_dar pair at a 14-day lookback is ~9,000 rows and
// definitely needs it). Real implementation; tests inject fixtures directly into the pure
// reconciliation functions instead of calling this. ──────────────────────────────────────────
export async function fetchWindow(supabase, { table, select, dateCol }, cutoffIso) {
  if (!supabase) return [];
  const PAGE = 1000;
  let from = 0, out = [];
  for (;;) {
    const { data, error } = await supabase.from(table).select(select).gte(dateCol, cutoffIso)
      .order(dateCol, { ascending: true }).range(from, from + PAGE - 1);
    if (error) { console.warn(`[reconcile] ${table} query error: ${error.message}`); break; }
    out = out.concat(data || []);
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

// ── GitHub REST helpers (self-contained — mirrors scheduled-pull-watchdog.mjs's own small
// helpers rather than importing them, since this script's issue lifecycle (always-open
// baseline issue, body rewritten every run, comment only on drift) differs from the
// watchdog's (open-on-incident, close-on-recovery) and the two shouldn't be coupled). ────────
export function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}
export async function ensureLabel({ fetchImpl = fetch, token, owner, repo, label, description = 'Standing cross-stream reconciliation baseline (read-only, weekly)' }) {
  const getUrl = `https://api.github.com/repos/${owner}/${repo}/labels/${encodeURIComponent(label)}`;
  const got = await fetchImpl(getUrl, { headers: ghHeaders(token) }).catch(() => null);
  if (got && got.ok) return;
  const createUrl = `https://api.github.com/repos/${owner}/${repo}/labels`;
  await fetchImpl(createUrl, {
    method: 'POST', headers: ghHeaders(token),
    body: JSON.stringify({ name: label, color: '0e8a16', description }),
  }).catch(() => {});
}
export async function findIssue({ fetchImpl = fetch, token, owner, repo, label, title }) {
  // state=all — a baseline issue is never closed by this script (it's a persistent record,
  // not an incident), but don't blow up if a human closed it by hand; reopen rather than
  // silently starting a second one.
  const url = `https://api.github.com/repos/${owner}/${repo}/issues?state=all&labels=${encodeURIComponent(label)}&per_page=100`;
  const res = await fetchImpl(url, { headers: ghHeaders(token) });
  if (!res.ok) return null;
  const list = await res.json();
  return (Array.isArray(list) ? list : []).find(i => i.title === title) || null;
}
export async function createIssue({ fetchImpl = fetch, token, owner, repo, title, body, label }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues`;
  const res = await fetchImpl(url, { method: 'POST', headers: ghHeaders(token), body: JSON.stringify({ title, body, labels: [label] }) });
  return res.ok ? res.json() : null;
}
export async function updateIssueBody({ fetchImpl = fetch, token, owner, repo, number, body, reopen }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${number}`;
  const payload = reopen ? { body, state: 'open' } : { body };
  return fetchImpl(url, { method: 'PATCH', headers: ghHeaders(token), body: JSON.stringify(payload) });
}
export async function commentOnIssue({ fetchImpl = fetch, token, owner, repo, number, body }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments`;
  return fetchImpl(url, { method: 'POST', headers: ghHeaders(token), body: JSON.stringify({ body }) });
}

// ── Per-pair orchestration — fetch both sides, shape, join, reconcile, diff vs baseline,
// update the issue. Exported + deps-injected (fetchRows/fetchImpl) the same way
// scheduled-pull-watchdog.mjs's checkStream() is, so this is unit-testable without Supabase or
// network. ──────────────────────────────────────────────────────────────────────────────────
export async function runPair(pair, deps) {
  const { fetchRows, now = new Date(), token, owner, repo, fetchImpl = fetch, dryRun = false } = deps;
  const lookback = pair.grain === 'hourly-sum' ? LOOKBACK_DAYS_HOURLY : LOOKBACK_DAYS;
  const cutoff = isoDaysAgo(lookback, now);

  const rawA = await fetchRows(pair, 'A', cutoff);
  const rawB = await fetchRows(pair, 'B', cutoff);
  let shapedA = (rawA || []).map(pair.shapeA);
  const shapedB = (rawB || []).map(pair.shapeB);
  if (pair.grain === 'hourly-sum') shapedA = aggregateLifelenzDarDaily(shapedA);

  const joined = joinByLocDate(shapedA, shapedB);
  const result = reconcilePair(joined, pair.fields);
  const measuredAt = now.toISOString();

  const title = `📊 Stream reconciliation baseline: ${pair.label}`;
  if (dryRun) return { key: pair.key, result, title, action: 'computed-only' };

  await ensureLabel({ fetchImpl, token, owner, repo, label: ISSUE_LABEL });
  const existing = await findIssue({ fetchImpl, token, owner, repo, label: ISSUE_LABEL, title });
  const previous = existing ? parseBaselineFromBody(existing.body) : null;
  const diff = diffPairAgainstBaseline(result, previous);
  const body = buildIssueBody(pair.key, pair.label, measuredAt, result);

  if (!existing) {
    await createIssue({ fetchImpl, token, owner, repo, label: ISSUE_LABEL, title, body });
    return { key: pair.key, result, action: 'baseline-created' };
  }

  await updateIssueBody({ fetchImpl, token, owner, repo, number: existing.number, body, reopen: existing.state === 'closed' });
  if (diff.flagged) {
    await commentOnIssue({ fetchImpl, token, owner, repo, number: existing.number, body: buildEscalationComment(pair.label, diff, measuredAt) });
    return { key: pair.key, result, action: 'drift-flagged', issueNumber: existing.number, diff };
  }
  return { key: pair.key, result, action: 'baseline-updated', issueNumber: existing.number };
}

// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const token = process.env.GITHUB_TOKEN;
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  if (!token || !owner || !repo) {
    console.error('[reconcile] missing GITHUB_TOKEN or GITHUB_REPOSITORY — cannot record/compare baselines');
    process.exit(1);
  }
  const now = new Date();
  const fetchRows = (pair, side, cutoffIso) => fetchWindow(
    supabase,
    side === 'A'
      ? { table: pair.tableA, select: pair.selectA, dateCol: pair.dateColA }
      : { table: pair.tableB, select: pair.selectB, dateCol: pair.dateColB },
    cutoffIso,
  );

  let flagged = 0, created = 0;
  for (const pair of PAIRS) {
    const r = await runPair(pair, { fetchRows, now, token, owner, repo });
    if (r.action === 'baseline-created') { created++; console.log(`[reconcile] ${pair.key}: first run — baseline created (${r.result.overlapRows} overlap rows, status ${r.result.status})`); }
    else if (r.action === 'drift-flagged') { flagged++; console.log(`[reconcile] 🔔 ${pair.key}: moved meaningfully from baseline — commented on issue #${r.issueNumber}`); }
    else if (DEBUG) console.log(`[reconcile] ${pair.key}: stable (${r.result.overlapRows} overlap rows, status ${r.result.status})`);
  }
  console.log(`[reconcile] ✓ checked ${PAIRS.length} pair(s) — ${created} new baseline(s), ${flagged} flagged drift`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error('[reconcile] fatal:', err); process.exit(1); });
}
