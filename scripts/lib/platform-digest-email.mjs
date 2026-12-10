// scripts/lib/platform-digest-email.mjs — email content for the Weekly Platform Digest.
// Pure (no I/O, no Supabase) — takes already-computed summaries and returns {subject, html},
// matching eom-digest-notify.mjs / weekly-cycle-digest-send.mjs's own content/send split so this
// is independently testable without a real Supabase client or a real vite build.

const SEVERITY_LABEL = { ok: '🟢 Healthy', warn: '🟡 Watch', crit: '🔴 Attention' };

function hoursLabel(h) {
  if (h === Infinity || h == null) return 'no usable date on file';
  if (h < 48) return `${h.toFixed(1)}h old`;
  return `${(h / 24).toFixed(1)}d old`;
}

function streamHealthSectionHtml(streamHealth) {
  if (!streamHealth || !streamHealth.totalChecked) {
    return `<h3 style="margin:16px 0 8px">Stream Health</h3><p style="margin:0 0 8px;color:#888">No streams were checkable this run.</p>`;
  }
  const worst = streamHealth.results.slice(0, 5);
  const rows = worst.map(r => {
    const sev = r.isStale ? 'crit' : 'ok';
    return `<tr><td style="padding:4px 12px 4px 0;border-bottom:1px solid #eee">${SEVERITY_LABEL[sev]}</td>` +
      `<td style="padding:4px 12px 4px 0;border-bottom:1px solid #eee"><strong>${r.label}</strong></td>` +
      `<td style="padding:4px 0;border-bottom:1px solid #eee">${hoursLabel(r.staleHours)}</td></tr>`;
  }).join('');
  return `<h3 style="margin:16px 0 8px">Stream Health</h3>
<p style="margin:0 0 8px;color:#555">${streamHealth.totalChecked} stream${streamHealth.totalChecked === 1 ? '' : 's'} checked · ${streamHealth.staleCount} stale · ${streamHealth.pausedCount} schedule-paused (QSRSoft compliance, not an incident) · showing the ${worst.length} stalest</p>
<table style="border-collapse:collapse;width:100%;font-size:13px;margin:0 0 4px">${rows}</table>`;
}

function crashSectionHtml(crashSummary) {
  if (crashSummary == null) {
    return `<h3 style="margin:16px 0 8px">Crash Reports</h3><p style="margin:0 0 8px;color:#888">Not available this run (table not set up, or unreadable) — omitted, not reported as zero.</p>`;
  }
  if (!crashSummary.count) {
    return `<h3 style="margin:16px 0 8px">Crash Reports</h3><p style="margin:0 0 8px;color:#4a4">No distinct crashes seen this week.</p>`;
  }
  const top = crashSummary.topError;
  return `<h3 style="margin:16px 0 8px">Crash Reports</h3>
<p style="margin:0 0 8px">${crashSummary.count} distinct crash signature${crashSummary.count === 1 ? '' : 's'} seen this week.</p>
${top ? `<p style="margin:0 0 8px;color:#555">Most frequent (lifetime): <strong>${top.message}</strong>${top.panel ? ` (panel: ${top.panel})` : ''} — seen ${top.occurrenceCount} time${top.occurrenceCount === 1 ? '' : 's'} total.</p>` : ''}`;
}

function bundleSectionHtml(bundleTrend) {
  if (!bundleTrend) {
    return `<h3 style="margin:16px 0 8px">Bundle Size</h3><p style="margin:0 0 8px;color:#888">No history yet — this is the first recorded week.</p>`;
  }
  const { latest, deltaKB, headroomKB, entryCount, severity } = bundleTrend;
  const deltaTxt = deltaKB === 0 ? 'flat' : `${deltaKB > 0 ? '+' : ''}${deltaKB.toFixed(1)} KB`;
  return `<h3 style="margin:16px 0 8px">Bundle Size</h3>
<p style="margin:0 0 8px">${SEVERITY_LABEL[severity] || severity} — eager payload <strong>${latest.eagerKB.toFixed(1)} KB</strong> of ${latest.budgetKB} KB budget${headroomKB != null ? ` (${headroomKB.toFixed(1)} KB headroom)` : ''}. ${deltaTxt} since the oldest of the last ${entryCount} recorded week${entryCount === 1 ? '' : 's'}.</p>`;
}

function panelUsageSectionHtml(panelUsage) {
  // Deliberately NO section at all (not even a header) when the table isn't there yet — the
  // ask is to omit gracefully, not to show a placeholder claiming data that doesn't exist.
  if (panelUsage == null) return '';
  if (!panelUsage.rows.length) {
    return `<h3 style="margin:16px 0 8px">Least-Used Panels</h3><p style="margin:0 0 8px;color:#888">Panel-usage table is live but has no sessions logged yet this week.</p>`;
  }
  const rows = panelUsage.rows.map(r => `<li>${r.panel} — ${r.count} session${r.count === 1 ? '' : 's'}</li>`).join('');
  return `<h3 style="margin:16px 0 8px">Least-Used Panels</h3><ul style="margin:0 0 8px;padding-left:20px">${rows}</ul>`;
}

export function buildPlatformDigestEmail({ dateStr, streamHealth, crashSummary, bundleTrend, panelUsage }) {
  const subject = `Meridian — Weekly Platform Digest (${dateStr})`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:600px">
<h2 style="margin:0 0 4px">Weekly Platform Digest</h2>
<p style="margin:0 0 16px;color:#555">${dateStr} — one rollup instead of checking Stream Health, Crash Reporting and bundle size separately.</p>
${streamHealthSectionHtml(streamHealth)}
${crashSectionHtml(crashSummary)}
${bundleSectionHtml(bundleTrend)}
${panelUsageSectionHtml(panelUsage)}
</div>`;
  return { subject, html };
}
