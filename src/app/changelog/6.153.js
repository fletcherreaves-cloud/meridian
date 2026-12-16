// @ts-nocheck
export default {version:'6.153', date:'2026-12-15', changes:[
  'Third-check cards 3, 10, 11 and 12 (owner re-test of v6.146).',
  'CARD 3 -- the "Upload summary" window no longer opens by itself after sign-in. Producer: '
  + 'handleFiles() is the single parse/merge/persist pipeline, and the two automatic cloud syncs that '
  + 'run on every sign-in (the pending_reports email auto-ingest and the cross-device manual-upload '
  + 'sync) both feed it and it raised the summary at the end of every batch ("Received 4 files / parsed '
  + '4 / On-Hand Inventory"). It skipped the 2nd load only because those syncs are one-shot per device. '
  + 'Both now pass {background:true} and the summary is gated on shouldShowUploadSummary() '
  + '(src/lib/upload-summary-gate.js); a person picking/dropping/sharing a file still gets it. Verified in '
  + 'Chromium with Supabase mocked: 4 pending On-Hand reports parse with NO modal, a hand-picked file '
  + 'shows it, and with the two flags removed the modal opens after the background sync (fails on revert).',
  'CARD 10 -- developer details hidden from non-admins. The sidebar footer\'s "Very slow load" / '
  + '"Slow load" label, the build version and the "Startup load 105.6s - thresholds" tooltip, and the '
  + 'raw table/loader names in the red DATA INCOMPLETE banner (and its hover title) are now shown only '
  + 'when canSeeDevDetail() (src/lib/dev-detail.js) says so. Gate = the existing canSeePipelineDetail() '
  + '(admin or owner role, or profiles.is_developer) -- the same one SwingAlarm / Store Assessments / the '
  + 'DT Speed panel already use for raw-table text -- not a new permission key and not is_developer alone '
  + '(an admin with the flag unset must still see them). It follows the View-as sandbox, so an admin '
  + 'previewing GM sees the GM chrome. A non-admin keeps a plain "Data loaded" / "No data" dot. Narrows '
  + 'the 2026-12-09 "red/yellow/green for every role" footer ask, deliberately, per this card. The '
  + 'banner\'s WORDING is untouched (card 9): a non-admin\'s source label is simply "a data source".',
  'CARD 10 (bell) -- the badge read "99+" over a near-empty list. The count was a blind head-count of '
  + 'every unread row in the tenant (measured live 2026-12-15, service-role read: 90 unread EOM + 24 '
  + 'unread app rows), while the dropdown loaded 20 rows per source and filtered by target_user_ids and by '
  + 'the panel each row links into. countUnreadAppNotifications() now takes the bell\'s own visibility '
  + 'predicate (countVisibleUnread in engine/app-notifications.js), the dropdown loads up to 100 rows per '
  + 'source, and when neither source hits that cap the badge is re-derived from exactly the unread rows on '
  + 'screen. Opening an item still lowers it by one. NOT changed: 114 genuinely unread rows still exist '
  + 'for an admin and there is no "mark all read" -- a separate, product-level ask.',
  'CARD 11 -- phone layout (390px / 500px; Home, District View, store page). (a) The top bar wrapped to '
  + 'two rows below 768px: hamburger / title / bell / settings / account pinned on row 1, SAGE / Log / '
  + 'All-OK-FL / date range on row 2. The account circle used to sit at x=487-513 on a 390px screen, '
  + 'inside the bar\'s own scroll. Desktop is unchanged. (b) DATA INCOMPLETE is one ellipsized line on a '
  + 'phone and expands on tap (full text unchanged on wider screens). (c) Store page: Recent Events boxes '
  + 'were sized by their longest nowrap label (433px on a 390px screen) -- now minWidth:0 + wrapping; the '
  + 'five-column Metric Vitals grid left each tile ~70px, narrower than "71.4/100", pushing the page '
  + '85px sideways -- now auto-fit. Measured before: main content scrollWidth 475 on a 390 viewport; '
  + 'after: 390 on all three screens at both widths.',
  'CARD 12 -- one shared money formatter. New fmtMoney() in src/utils/fmt.js: commas always, a real minus '
  + 'sign in front of the $ (never brackets), whole dollars from $1,000, cents kept below $1,000, '
  + '"-" for a missing figure; cents:\'never\'/\'always\' for panels with a deliberate precision. '
  + 'Controls & Integrity Cash O/S $ now reads "-$14,481" / "-$22,768" (was "($14480.73)"). f$ no longer '
  + 'prints a negative as "$-1,234". Converted: bracket-negative sites, no-comma aggregate $ sites, local '
  + 'copies of the whole-dollar helper that put the minus after the $, and K/M abbreviations moved onto the '
  + 'existing fmtCompact$. Deliberately left alone (unit prices, hourly rates, avg check, $/second, SAGE '
  + 'prompt context that needs exact cents, percent helpers): listed in the PR body and pinned by a '
  + 'per-file ratchet test. Percent formatting was NOT folded in -- precision is a per-metric decision.',
  '5 new test files (card 3 gate + App.js wiring, card 10 gate/footer/banner/bell + the real count '
  + 'loader, card 11 phone structure, card 12 formatter + real Controls tile + ratchet) and 2 Playwright '
  + 'specs under e2e/ (upload summary, phone layout at both widths). 2 existing tests updated for the '
  + 'narrowed footer.',
]};
