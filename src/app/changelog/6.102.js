// @ts-nocheck
export default {version:'6.102', date:'2026-12-13', changes:[
  'Panel Readiness triage (Batch 5) — Layout Planner: the 7-group/39-type equipment catalog '
  + 'column ran taller than the floor plan + inspector columns, so scrolling the panel body to '
  + 'reach a catalog item below the fold scrolled the floor plan (the drag TARGET) out of view '
  + 'along with it. Gave the catalog column its own bounded, independently-scrollable pane '
  + '(sticky + overflowY:auto + a viewport-capped maxHeight) so the floor plan stays reachable '
  + 'no matter how far down the catalog list you scroll.',
  'Equipment Results: aligned column formatting across every table in the panel — the main '
  + 'cross-store rollup, Manage Links, and (the real inconsistency) EquipmentStoreDetailModal\'s '
  + 'one table PER floor-plan zone group, each previously sizing its own columns independently '
  + '(width:\'max-content\') so the same 4 columns visibly shifted width between adjacent zone '
  + 'sections. Fixed with table-layout:fixed + a shared <colgroup> per table shape, and '
  + 'right-aligned the numeric columns (Items Logged / PQRG Reviewed / Views) to match every '
  + 'other count-shaped table in the app.',
  'Performance Reviews: added a visible "● In Progress" pill on the KPI grid\'s month-column '
  + 'header that matches the real current calendar month, distinct from every completed/future '
  + 'month, so it\'s clear at a glance which month is still open.',
  'About: the changelog list (1400+ entries) always rendered every entry\'s full multi-paragraph '
  + 'change text with no collapse. Now collapsed by default behind a one-line mechanical "theme" '
  + '(the first change\'s text up to its earliest sentence boundary, or a word-boundary '
  + 'truncation) — click an entry to expand its full text, independently of every other entry.',
]}
