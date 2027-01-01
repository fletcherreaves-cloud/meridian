// @ts-nocheck
// "A newer version is ready" bar (owner ask, 2026-12-08), in the full app and, since 2027-01-01, in the Time Off-only view, which had
// none. Dismissing silences this version only. On a Time Off page left idle the refresh happens by itself (useIdleRefresh).
import * as React from 'react';
import { useUpdateAvailable, useIdleRefresh } from '../lib/update-check.js';
import { AlertBanner, alertTone } from './PersonBadge.js';

const h = React.createElement;
export function UpdateAvailableBanner({ appName = 'Meridian' }) {
  const { available, latestBuildId, refresh } = useUpdateAvailable();
  useIdleRefresh(latestBuildId, refresh);
  const [dismissedBuildId, setDismissedBuildId] = React.useState(null);
  if (!available || latestBuildId === dismissedBuildId) return null;
  const { fg } = alertTone('info');
  return h(AlertBanner, { tone: 'info', label: 'UPDATE AVAILABLE' },
    h('span', { style: { flex: '1 1 240px', minWidth: 0 } }, `A newer version of ${appName} is ready. Refresh when you are at a good stopping point.`),
    h('button', { type: 'button', onClick: refresh,
      style: { background: 'none', border: `.5px solid ${fg}`, borderRadius: 4, color: fg, cursor: 'pointer', fontSize: 11, fontWeight: 700, padding: '4px 10px', flexShrink: 0 } }, 'Refresh now'),
    h('button', { type: 'button', onClick: () => setDismissedBuildId(latestBuildId), title: 'Hide this until the next version',
      style: { background: 'none', border: 'none', color: fg, cursor: 'pointer', fontSize: 11, padding: 4, flexShrink: 0 } }, 'Not now'));
}
