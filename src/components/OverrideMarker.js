// @ts-nocheck
// ── The one "this grade used an override" marker (card req-1797474900011) ───────────────────
// Every screen that grades with a target a scoped override changed shows THIS, never its own text:
//   "Override: Store 3708, Jan 2027, set 2026-12-17"  (hover: the sheet value it replaced).
// `info` is the payload target-overrides.js's overrideInfo()/applyTargetOverrides()._overrides[field]
// and target-resolver.js's result.override carry. Renders nothing when there is no override.
import * as React from 'react';
import { overrideLabel } from '../engine/target-overrides.js';

export function OverrideMarker({ info, storeLabel, short = false, style }) {
  if (!info) return null;
  const full = overrideLabel(info, storeLabel);
  const tip = full + (info.sheetValue != null ? ` (replaces the uploaded target ${info.sheetValue})` : '');
  return React.createElement('span', {
    title: tip, 'data-override-marker': info.scope,
    style: { display: 'inline-block', fontSize: 8, fontWeight: 700, lineHeight: 1.2, color: 'var(--amber)',
      border: '.5px solid var(--amber)', borderRadius: 999, padding: '0 5px', whiteSpace: short ? 'nowrap' : 'normal', ...style },
  }, short ? 'Override' : full);
}
