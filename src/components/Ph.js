// @ts-nocheck
// Phosphor icon renderer (owner decision 2026-12-17: Phosphor, Lucide fallback; DayBreak card 6).
// Local SVG map of only the icons used -- no icon font, no package at runtime. One weight (Regular)
// and one size scale. Colour is always `currentColor`, so callers set it with a theme token.
//   PH_SIZE.sm 14 -- inline with text / inside buttons
//   PH_SIZE.md 16 -- top bar, nav, icon-only buttons
//   PH_SIZE.lg 20 -- tiles and empty states
// Core icons ship eager (tiny); the Time Off view registers its larger set when its chunk loads.
import * as React from 'react';
import { PH_CORE } from './ph-core-icons.js';

const h = React.createElement;
export const PH_SIZE = { sm: 14, md: 16, lg: 20 };
const REGISTRY = { ...PH_CORE };
export function registerPhIcons(map) { Object.assign(REGISTRY, map); }

// `label` makes the icon meaningful (role=img); without it the icon is decorative (aria-hidden).
export function Ph({ name, size = 'sm', label, style }) {
  const inner = REGISTRY[name];
  if (!inner) return null;
  const px = PH_SIZE[size] || size;
  return h('svg', {
    width: px, height: px, viewBox: '0 0 256 256', fill: 'currentColor', focusable: 'false',
    'data-ph': name, style: { flexShrink: 0, verticalAlign: '-0.15em', ...style },
    ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }),
    dangerouslySetInnerHTML: { __html: inner },
  });
}

// Icon + text, for buttons/links: <Ph/> then the label, centred with a fixed gap. `trailing` puts
// the icon after the text (arrow-right call-to-action links).
export function phLabel(name, text, { trailing = false, size = 'sm', top = false } = {}) {
  const icon = h(Ph, { name, size, style: top ? { marginTop: 2 } : undefined });
  return h('span', { style: { display: 'inline-flex', alignItems: top ? 'flex-start' : 'center', gap: 6, ...(top ? { textAlign: 'left' } : null) } }, trailing ? text : icon, trailing ? icon : text);
}
