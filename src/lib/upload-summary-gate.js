// @ts-nocheck
// Gate for App.js's "Upload summary" modal (UploadSummaryModal, setUploadReport).
//
// Card 3 of the 2026-12-15 "third check": the first load after a fresh sign-in opened the
// summary by itself ("Received 4 files / parsed 4 / On-Hand Inventory (EOM count progress)") with
// no upload started, blocking clicks until its X was pressed. Cause: handleFiles() is the ONE
// parse/merge/persist pipeline, and two automatic cloud syncs run on every sign-in (the
// pending_reports email auto-ingest and the cross-device manual-upload sync) -- both feed it, and
// it unconditionally raised the summary at the end of every batch. It did not appear on the 2nd
// load only because those syncs are one-shot per device (a localStorage "already synced" id set).
//
// The summary exists to confirm what the PERSON just dropped. A sync nobody started has nobody
// to confirm to, so it is gated on a user-initiated flag: handleFiles(files, {background:true})
// is how an automatic producer says "not a user action". Strictly `=== true` -- every
// user-initiated caller (file picker, drag-drop, Web Share Target, Quick Upload) passes nothing
// or an event/array, and keeps the summary exactly as before.
export function shouldShowUploadSummary({ background, report } = {}) {
  if (background === true) return false;
  return !!report;
}
