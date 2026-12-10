// @ts-nocheck
export default {version:'6.031', date:'2026-12-10', changes:[
  'Fixed a real, live bug on At a Glance\'s hero header: the "Good evening, {name}" greeting ' +
  '(both the named and un-named states) and the AI Narrative comment text all used ' +
  'var(--text)/var(--text2), which are near-black in every light theme (e.g. the default ' +
  'daybreak light theme\'s --text:#0A0A0A). The hero\'s own background is a hardcoded, ' +
  'always-dark gradient regardless of theme/mode -- so this text rendered nearly invisible in ' +
  'light mode, confirmed directly from an owner-sent live screenshot. Fixed with ' +
  'rgba(255,255,255,.92)/.6, the same already-reviewed white-alpha-over-a-constant-dark-' +
  'background exception this hero\'s pre-existing badge backgrounds already use (5th Daybreak ' +
  'pass, v6.026) -- a deterministic, correct lighten here, not the light-theme-invisibility bug ' +
  'class the light-mode-white-alpha ratchet test exists to catch. Raised that test\'s ceiling ' +
  '40 -> 43 to match, with the reasoning recorded in the test file itself. ' +
  'Full vitest suite green (1091 files / 10348 tests), npm run build clean, eager-payload ' +
  'budget unchanged at 786.52 KB of 850 KB.',
]}
