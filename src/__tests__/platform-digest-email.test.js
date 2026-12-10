// @ts-nocheck
// scripts/lib/platform-digest-email.mjs — pure email-content tests. Each section's own
// graceful-omission rule gets a direct test: a `null` summary omits (or shows a distinct
// "not available" line) rather than rendering a placeholder claiming data that isn't there.
import { describe, it, expect } from 'vitest';
import { buildPlatformDigestEmail } from '../../scripts/lib/platform-digest-email.mjs';

const STREAM_HEALTH = {
  totalChecked: 3, staleCount: 1, okCount: 2, pausedCount: 5,
  results: [
    { key: 'lifelenz', label: 'LifeLenz Schedule', staleHours: 60, isStale: true },
    { key: 'glimpse', label: 'Daily Glimpse', staleHours: 10, isStale: false },
    { key: 'salesLedger', label: 'Sales Ledger', staleHours: 5, isStale: false },
  ],
};

const CRASH_SUMMARY = { count: 2, topError: { message: 'TypeError: x is undefined', panel: 'labor-tools', occurrenceCount: 42 } };

const BUNDLE_TREND = {
  latest: { date: '2026-12-08', eagerKB: 786.6, budgetKB: 850 },
  earliest: { date: '2026-11-10', eagerKB: 770 },
  headroomKB: 63.4, deltaKB: 16.6, entryCount: 4, severity: 'warn',
};

describe('buildPlatformDigestEmail', () => {
  it('includes the date and every section when all summaries are present', () => {
    const { subject, html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: CRASH_SUMMARY,
      bundleTrend: BUNDLE_TREND, panelUsage: { rows: [{ panel: 'inventory', count: 2 }] },
    });
    expect(subject).toContain('2026-12-10');
    expect(html).toContain('LifeLenz Schedule');
    expect(html).toContain('TypeError: x is undefined');
    expect(html).toContain('786.6');
    expect(html).toContain('inventory');
  });

  it('omits the Least-Used Panels section entirely (no header, no placeholder) when panelUsage is null', () => {
    const { html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: CRASH_SUMMARY,
      bundleTrend: BUNDLE_TREND, panelUsage: null,
    });
    expect(html).not.toContain('Least-Used Panels');
  });

  it('shows a real "no sessions logged yet" line, not an omission, when the table exists but is empty', () => {
    const { html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: CRASH_SUMMARY,
      bundleTrend: BUNDLE_TREND, panelUsage: { rows: [] },
    });
    expect(html).toContain('Least-Used Panels');
    expect(html).toContain('no sessions logged yet');
  });

  it('crash section reads "not available" (not zero) when the summary is null', () => {
    const { html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: null,
      bundleTrend: BUNDLE_TREND, panelUsage: null,
    });
    expect(html).toContain('Not available this run');
    expect(html).not.toContain('0 distinct crash');
  });

  it('crash section reads a real zero when the summary legitimately found nothing this week', () => {
    const { html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: { count: 0, topError: null },
      bundleTrend: BUNDLE_TREND, panelUsage: null,
    });
    expect(html).toContain('No distinct crashes seen this week');
  });

  it('bundle section reads "no history yet" on the very first recorded week', () => {
    const { html } = buildPlatformDigestEmail({
      dateStr: '2026-12-10', streamHealth: STREAM_HEALTH, crashSummary: CRASH_SUMMARY,
      bundleTrend: null, panelUsage: null,
    });
    expect(html).toContain('No history yet');
  });
});
