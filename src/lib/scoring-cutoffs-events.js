// @ts-nocheck
// Tiny bridge so an in-app cutoff edit reaches the running app without a reload. The Colors editor (inside Performance
// Review > Customize) announces the new cutoff map; App.js listens and puts it on ds.scoringCutoffs, the same field the
// startup load fills, so every tile and the Patch Heatmap re-color at once. Kept in its own file so App.js imports ~200
// bytes, not the editor.
export const SCORING_CUTOFFS_EVENT = 'meridian:scoring-cutoffs';
export function announceScoringCutoffs(map) {
  try { window.dispatchEvent(new CustomEvent(SCORING_CUTOFFS_EVENT, { detail: { map } })); } catch (e) { /* no window (tests, SSR) */ }
}
export function onScoringCutoffs(cb) {
  const fn = e => cb((e && e.detail && e.detail.map) || {});
  window.addEventListener(SCORING_CUTOFFS_EVENT, fn);
  return () => window.removeEventListener(SCORING_CUTOFFS_EVENT, fn);
}
