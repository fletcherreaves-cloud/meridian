// @ts-nocheck
export default {version:'6.016', date:'2026-12-09', changes:[
  'Renamed "SMG VOICE" to "Guest Voice" (Phase 1 of the owner-announced Qualtrics migration -- ' +
  'official cutover 2026-12-30, possibly as early as 2026-12-28, replacing SMG for all customer ' +
  'survey/feedback reporting and newly adding 800 contacts + Google reviews under this same name). ' +
  '"Guest Voice" was already half-adopted -- the nav label has read "Guest Voice" since the ' +
  'panel-registry file\'s original commit, while the panel\'s own rendered title and CLAUDE.md both ' +
  'still said "SMG VOICE" -- this pass makes the two agree and formalizes the name going forward. ' +
  'Scoped deliberately to user-facing branding only (the panel\'s own title, the "My Reports" ' +
  'subscription label, CLAUDE.md) -- internal data-layer identifiers (ds.smgRows, the ' +
  'smg_fullscale/smg_voice_performance tables, parser type strings, metric-provenance.js\'s system/' +
  'table taxonomy, SAGE\'s query_smg tool) and prose that is still literally accurate today (how ' +
  'the data currently gets into the app) are deliberately untouched -- that\'s Phase 2, timed to ' +
  'land alongside the real Qualtrics/800-contacts/Google-reviews integration once real data/field ' +
  'mappings exist, not renamed blind ahead of it. Metric definitions (OSAT, Accuracy B2B, EAP, ' +
  'etc.) are unchanged per the owner. See ' +
  'memory/plan-guest-voice-qualtrics-migration-2026-12-09.md.',
]}
