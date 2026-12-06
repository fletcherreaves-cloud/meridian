// @ts-nocheck
export default {version:'5.933', date:'2026-12-06', changes:[
  'Time Off: "Time Off only" App-access toggle (Add User Manually) is now REALLY wired to the ' +
  'live panel_access_overrides mechanism -- selecting it locks the new user to the lowest-' +
  'privilege role (Manager) and writes a belt-and-suspenders ALLOW override guaranteeing they see ' +
  'Time Off (savePanelAccessOverride). Honest limitation, stated in the UI and in code: this is ' +
  'NOT a hard lockdown of every other panel -- the override table is per-panel allow/deny, not a ' +
  'single "only this one panel" switch, so a DENY row for all ~94 other panels would be ' +
  'impractical and wouldn\'t auto-cover a future panel. For a real per-panel lockdown, an admin ' +
  'still uses Admin > Users\' own 🧩 Panel Access editor afterward.',
  'New shared component, CapsuleToggle (PersonBadge.js) -- the mockup\'s exact flat, borderless, ' +
  'neutral-capsule toggle (read directly off the Design artifact\'s own markup), genuinely ' +
  'different from SegmentedPills\' bordered-pill/amber-accent idiom, so it ships as its own ' +
  'component rather than a variant. Colors route through this app\'s real tokens (container ' +
  'var(--surf2), active pill var(--text) on var(--surf)), checked against all 8 theme/mode blocks ' +
  'for legible inversion in dark mode.',
  'Time Off > Reports: the Organization/Operator/Patch/Location/Individual scope selector is now ' +
  'one CapsuleToggle tier row. Clicking a tier defaults straight to the VIEWER\'S OWN scope at ' +
  'that tier (a GM clicking Location sees their own store immediately, zero extra clicks) -- a ' +
  'small "change →" link reveals a plain picker for a different instance only when needed. ' +
  'Replaces the old LocationSelector dropdown + bolted-on Individual <select> entirely; the ' +
  'report-filtering engine itself is unchanged.',
  'Time Off panel: new Employee/Admin preview toggle (CapsuleToggle, admin-only) lets an admin see ' +
  'exactly what a non-admin viewer of their own role/scope would see, then flip back instantly ' +
  'with no data re-fetch. Purely a client-side render filter -- never touches RLS, roles, or ' +
  'panel_access_overrides.',
  'Time Off > Approvals: new admin-only "Needs action now" / "Coming up" landing section -- ' +
  'oldest-pending highlight, open LifeLenz sync-exception count, requests starting in the next 14 ' +
  'days, and the Reports engine\'s real at-risk-of-forfeiture count. Built entirely from state this ' +
  'panel already loads; a per-step escalation-breach signal was deliberately left out since ' +
  'nothing in this panel\'s state loads current_step/escalated_at yet -- not faked.',
  'Time Off "My Time Off" (Home) rebuilt to the mockup\'s layout: greeting header with a "+ Request ' +
  'Time Off" button (opens the existing request form, now in a modal rather than always on ' +
  'screen), one balance card per real bucket the person actually holds (never a hardcoded ' +
  'vacation+PTO pair) with a progress bar and a real pending-days/carryover-policy footer note, ' +
  'plus "Your requests" and "Off this week" (real approved teammates at the viewer\'s own store, ' +
  'this calendar week) cards.',
  'Time Off > Team Calendar rebuilt to match the mockup exactly: large month/year title + store ' +
  'subtitle, a dynamic legend (real leave-type buckets in use, plus a diagonal-hatch "Blackout" ' +
  'swatch), full 6-row grid with grayed prior/next-month overflow days, per-person colored pills ' +
  '("You" for the viewer\'s own time off, else first-name + last-initial), hatched blackout/' +
  '"Store closed" cells (closed-day detection is a text heuristic on the blackout\'s own `reason` ' +
  'field, not a second holiday calendar), and a bottom blackout-period banner with a "How ' +
  'conflicts get resolved →" explainer.',
  'New TimeOffBrandMark (icon tile + all-caps "TIME OFF" wordmark, owner-confirmed exactly) in the ' +
  'panel header, and a new TimeOffProfileScreen (exported for the shell/avatar-menu dispatch to ' +
  'reuse) -- identity, a real "who approves your requests" card (resolveApprovalChain), a ' +
  'Notifications card (three toggles, HONESTLY local-only/localStorage -- no real delivery system ' +
  'exists yet), an Account card (real email, a stubbed "change sign-in email" since there is no ' +
  'real flow for that today), and a real Sign Out (the same supabase.auth.signOut() AuthGate.js ' +
  'already calls).',
  'The whole Time Off panel (every tab, including the new Profile screen) now always renders a ' +
  'fixed, standalone white/light palette via a new [data-timeoff-root] token block in ' +
  'meridian.css, independent of the app\'s current theme family or dark/light mode -- owner ' +
  'decision, matching the mockup\'s own fixed look ("I like this look so much, we may default to ' +
  'it throughout the app"). Deliberately NOT routed through the existing 4-theme/2-mode ladder, so ' +
  'it stays easy to rename/promote later.',
  '"Invite from LifeLenz Roster" is now manager-level and above only -- hourly crew are excluded ' +
  'from the candidate list (owner ask). New engine/time-off.js isManagerCandidate()/' +
  'MANAGER_JOB_CODES, measured against lifelenz-shift-jobs.js\'s own confirmed job-code->title map ' +
  '(\'00641\' GM, \'00647\' Cert. Swing Mgr., \'00739\' Shift Manager Trainee, \'10001\' Dept Mgr I); ' +
  'an org-assigned (staff_assignments) candidate always qualifies regardless of LifeLenz job code, ' +
  'an unconfirmed/unmapped code is excluded rather than guessed in. Scoped to which candidates ' +
  'show up in this one picker -- never touches an already-invited person\'s real role or access.',
]};
