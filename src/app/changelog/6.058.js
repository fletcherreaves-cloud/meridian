// @ts-nocheck
export default {version:'6.058', date:'2026-12-10', changes:[
  'Removed User Settings\' "🤖 AI" tab (owner report: "AI still in there, need to move that to ' +
  'org settings"). Checked before moving anything: the tab\'s one field (a personal Anthropic API ' +
  'key, localStorage-only) has had no live reader since the SAGE migration shipped in v5.516 -- ' +
  'every feature that used to hand-roll its own api.anthropic.com call off a personal key now ' +
  'goes through SAGE\'s server-side tool use. Nothing in the codebase still calls api.anthropic.com ' +
  'directly or reads mf_anthropic_key to make a request. So it wasn\'t misplaced, it was stale: ' +
  'removed the tab entirely rather than relocating dead UI into Organization Settings, and added ' +
  'a one-time cleanup that clears any already-stored mf_anthropic_key value from localStorage.',
]};
