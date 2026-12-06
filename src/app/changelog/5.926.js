// @ts-nocheck
export default {version:'5.926', date:'2026-12-06', changes:[
  'Time Off: adopted the new visual-design language (owner decision 2026-12-06 -- "I really like ' +
  'the mockup look... ok to adopt everywhere") in the Admin Users tab and the Approvals tab: ' +
  'role-colored avatar circles, status pills, an eyebrow+title header, a search+role-filter bar, ' +
  'an exception banner linking straight to Sync Exceptions, and a card-table row layout.',
  'Extracted the reusable pieces (Avatar, StatusPill, Eyebrow, PageTitle) into a new shared ' +
  'src/components/PersonBadge.js so the next panel that wants this look imports it instead of ' +
  're-deriving its own avatar/pill markup.',
  'Documented the design-language decision in memory/plan-visual-design-language-2026-12-06.md ' +
  'and pointed to it from CLAUDE.md\'s UI Conventions -- new panels default to it; existing ones ' +
  'get it opportunistically, not a from-scratch redesign of all ~94 panels.',
]};
