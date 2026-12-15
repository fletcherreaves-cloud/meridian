// @ts-nocheck
// "Third check" card 3 (2026-12-15): the "Upload summary" window opened by itself on the first
// load after a fresh sign-in ("Received 4 files · parsed 4 · On-Hand Inventory (EOM count
// progress)"), with no upload started, and blocked clicks until closed with its X.
//
// Producer: handleFiles() in src/app/App.js is the one parse/merge/persist pipeline, and two
// automatic cloud syncs on every sign-in feed it (the pending_reports email auto-ingest and the
// cross-device manual-upload sync). It raised the summary unconditionally at the end of every
// batch. It skipped the 2nd load only because those syncs are one-shot per device.
//
// Fix: those two producers pass {background:true}; the summary is gated on
// shouldShowUploadSummary() (src/lib/upload-summary-gate.js).
//
// HOW THIS IS VERIFIED (be honest about the layers):
//  1. Pure gate, below.
//  2. Source contract on the real App.js: App.js is far too large to mount in vitest (AuthGate,
//     Supabase, dozens of lazy panels -- see quick-upload-wiring.test.js's own header), so the
//     wiring is asserted against the real file: each background producer is flagged, the modal
//     state setter is reachable ONLY through the gate, and every user-initiated entry point is
//     NOT flagged.
//  3. The real consumer, end to end, was run in Playwright against the dev server with Supabase
//     mocked (4 pending email reports -> parsed -> NO modal; a hand-picked file through the real
//     #file-input-main -> modal shown; and with the two {background:true} flags removed the modal
//     DOES open after the background sync, i.e. the check fails on revert). That harness lives in
//     e2e/third-check-upload-summary.spec.js.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { shouldShowUploadSummary } from '../lib/upload-summary-gate.js';

const app = fs.readFileSync('src/app/App.js', 'utf8');
const report = { received: 4, loaded: 4, errored: [], skipped: [], lines: [{ label: 'On-Hand Inventory (EOM count progress)', files: 4, months: [] }], saveErrs: [] };

describe('shouldShowUploadSummary (the gate)', () => {
  it('a background sync never shows the summary, however many files it parsed', () => {
    expect(shouldShowUploadSummary({ background: true, report })).toBe(false);
  });
  it('a user-initiated batch (no flag) shows it', () => {
    expect(shouldShowUploadSummary({ report })).toBe(true);
    expect(shouldShowUploadSummary({ background: false, report })).toBe(true);
  });
  it('only a literal true counts as background -- an event/array/truthy junk second argument must NOT silence a real upload', () => {
    for (const junk of ['yes', 1, {}, [], 'background']) {
      expect(shouldShowUploadSummary({ background: junk, report }), String(junk)).toBe(true);
    }
  });
  it('nothing to show without a report', () => {
    expect(shouldShowUploadSummary({})).toBe(false);
    expect(shouldShowUploadSummary()).toBe(false);
  });
});

describe('App.js wiring (real source)', () => {
  it('both automatic cloud syncs flag their handleFiles call as background', () => {
    expect(app).toMatch(/await handleFiles\(filesToProcess,\s*\{\s*background:\s*true\s*\}\)/); // pending_reports email auto-ingest
    expect(app).toMatch(/await handleFiles\(filesToSync,\s*\{\s*background:\s*true\s*\}\)/);    // cross-device manual-upload sync
  });

  it('every handleFiles call carrying background:true is one of those two (nothing user-initiated is silenced)', () => {
    const flagged = app.match(/handleFiles\([^)]*background:\s*true[^)]*\)/g) || [];
    expect(flagged).toHaveLength(2);
  });

  it('the user-initiated entry points do NOT pass the flag: drop, share target, file picker, Quick Upload', () => {
    expect(app).toMatch(/if\(files&&files\.length\)handleFiles\(files\);/);                 // drag-drop
    expect(app).toMatch(/if\(valid\.length\) handleFiles\(valid\);/);                        // Web Share Target
    expect(app).toMatch(/onChange:e=>handleFiles\(Array\.from\(e\.target\.files\|\|\[\]\)\)/); // sidebar/profile Load picker
    expect(app).toMatch(/onFiles:\s*handleFiles,/);                                            // Quick Upload view
  });

  it('setUploadReport(<report>) is only ever called behind shouldShowUploadSummary', () => {
    const calls = [...app.matchAll(/setUploadReport\(([^)]*)\)/g)].map(m => m[1].trim());
    const raising = calls.filter(c => c !== 'null'); // setUploadReport(null) is the close handler
    expect(raising).toEqual(['_report']);
    const idx = app.indexOf('setUploadReport(_report)');
    const before = app.slice(Math.max(0, idx - 160), idx);
    expect(before).toMatch(/shouldShowUploadSummary\(\{\s*background:isBackground,\s*report:_report\s*\}\)/);
  });

  it('handleFiles derives isBackground strictly from opts.background === true', () => {
    expect(app).toMatch(/const handleFiles = useCallback\(async\(files, opts\)=>\{/);
    expect(app).toMatch(/const isBackground = !!opts && opts\.background === true;/);
  });
});
