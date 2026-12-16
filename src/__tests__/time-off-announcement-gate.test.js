// @vitest-environment happy-dom
// @ts-nocheck
// Time Off forced-announcement splash (owner ask, live, 2026-12-12) — real-component test, same
// "exercise the actual call site, not just an isolated engine function" bar
// count-cycle-panel-verdict.test.js / crew-schedule-panel.test.js already apply in this repo
// (CLAUDE.md: "would this verification still pass if the change were reverted?"). Two things
// proven here:
//   1. TimeOffAnnouncementGate itself genuinely blocks (renders the pending announcement, no
//      close button reachable) and genuinely clears (acknowledging advances the queue, and the
//      caller-owned filter-by-readId pattern — the EXACT shape App.js's own call site uses —
//      actually empties it).
//   2. App.js's real wiring (not a re-implementation of it) actually has the gate BEFORE the
//      timeOffOnlyRestricted branch, imports the right component, and its onAcknowledged callback
//      is the same filter-by-readId shape exercised interactively below — so a revert of either
//      half (the component or the App.js splice point) fails this file, not just a passing build.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
// Node's own URL, explicitly -- the happy-dom environment this file runs under (@vitest-environment
// happy-dom, needed for the real-component mount below) replaces the global `URL` with its own
// implementation, which readFileSync's file-scheme check rejects. Importing Node's directly keeps
// the "read the live App.js source" pattern panel-registry.test.js already uses working here too.
import { URL as NodeURL } from 'node:url';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const acknowledgeMock = vi.fn(async () => ({ error: null }));
vi.mock('../lib/supabase.js', () => ({
  acknowledgeTimeOffAnnouncement: (...args) => acknowledgeMock(...args),
}));

const { TimeOffAnnouncementGate } = await import('../features/time-off-announcement-gate.js');
const h = React.createElement;

function mountRoot() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

// Mirrors App.js's own real call site exactly (pendingTimeOffAnnouncements state +
// setPendingTimeOffAnnouncements(prev => prev.filter(a => a.readId !== readId)) in
// onAcknowledged) — a harness around the real component, not a reimplementation of it.
function Harness({ initial }) {
  const [list, setList] = React.useState(initial);
  return h(TimeOffAnnouncementGate, {
    announcements: list,
    onAcknowledged: (readId) => setList(prev => prev.filter(a => a.readId !== readId)),
  });
}

describe('TimeOffAnnouncementGate — real component', () => {
  afterEach(() => { document.body.innerHTML = ''; acknowledgeMock.mockClear(); });

  it('renders nothing for an empty queue', async () => {
    const { container, root } = mountRoot();
    await act(async () => { root.render(h(Harness, { initial: [] })); });
    expect(container.textContent.trim()).toBe('');
    root.unmount();
  });

  it('blocks: shows the pending announcement\'s title/body, with NO close (✕) button present', async () => {
    const { container, root } = mountRoot();
    await act(async () => {
      root.render(h(Harness, { initial: [
        { readId: 'r1', announcementId: 'a1', title: 'Holiday schedule reminder', body: 'Please review the posted holiday hours.' },
      ] }));
    });
    expect(container.textContent).toMatch(/Holiday schedule reminder/);
    expect(container.textContent).toMatch(/Please review the posted holiday hours\./);
    // ModalShell's close button is always aria-label="Close" when rendered -- hideClose must
    // suppress it entirely, not just visually.
    expect(container.querySelector('[aria-label="Close"]')).toBeNull();
    // The acknowledge action is the only button on screen.
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent).toMatch(/I've read this/);
    root.unmount();
  });

  it('clears: acknowledging the only pending item empties the queue and the modal disappears', async () => {
    const { container, root } = mountRoot();
    await act(async () => {
      root.render(h(Harness, { initial: [{ readId: 'r1', announcementId: 'a1', title: 'One', body: 'Body one' }] }));
    });
    expect(container.textContent).toMatch(/One/);
    const button = container.querySelector('button');
    await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    expect(acknowledgeMock).toHaveBeenCalledWith('r1');
    expect(container.textContent.trim()).toBe('');
    root.unmount();
  });

  it('a second pending announcement is NOT skipped — acknowledging the first advances to the second, which still blocks', async () => {
    const { container, root } = mountRoot();
    await act(async () => {
      root.render(h(Harness, { initial: [
        { readId: 'r1', announcementId: 'a1', title: 'First message', body: 'Body one' },
        { readId: 'r2', announcementId: 'a2', title: 'Second message', body: 'Body two' },
      ] }));
    });
    expect(container.textContent).toMatch(/First message/);
    expect(container.textContent).not.toMatch(/Second message/);
    await act(async () => { container.querySelector('button').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    expect(acknowledgeMock).toHaveBeenCalledWith('r1');
    // Still blocked -- the second message now shows, the app has NOT proceeded.
    expect(container.textContent).toMatch(/Second message/);
    expect(container.querySelector('[aria-label="Close"]')).toBeNull();
    await act(async () => { container.querySelector('button').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    expect(acknowledgeMock).toHaveBeenCalledWith('r2');
    expect(container.textContent.trim()).toBe('');
    root.unmount();
  });

  it('a failed acknowledge write still advances the local queue (fails in the safe direction for a forced gate) rather than wedging the session', async () => {
    acknowledgeMock.mockImplementationOnce(async () => { throw new Error('network down'); });
    const { container, root } = mountRoot();
    await act(async () => {
      root.render(h(Harness, { initial: [{ readId: 'r1', announcementId: 'a1', title: 'One', body: 'Body one' }] }));
    });
    await act(async () => { container.querySelector('button').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
    expect(container.textContent.trim()).toBe('');
    root.unmount();
  });
});

// ── App.js's real wiring ─────────────────────────────────────────────────────────────────────
// Reads the live file (not a mock of it) so a revert of this splice point — removing the early
// return, moving it after timeOffOnlyRestricted, or breaking the onAcknowledged filter shape —
// fails this test, per the same "the bar must touch the call site" rule
// panel-registry.test.js's own header already applies to App.js elsewhere.
const APP = readFileSync(new NodeURL('../app/App.js', import.meta.url), 'utf8');

describe('App.js — the forced-splash gate is actually wired in', () => {
  it('imports TimeOffAnnouncementGate from the real feature file', () => {
    expect(APP).toMatch(/import\s*\{\s*TimeOffAnnouncementGate\s*\}\s*from\s*['"]\.\.\/features\/time-off-announcement-gate\.js['"]/);
  });

  it('loads pending announcements once a real userId is known', () => {
    expect(APP).toMatch(/loadPendingTimeOffAnnouncements\(userId\)/);
  });

  it('the early return for a pending queue is declared BEFORE the timeOffOnlyRestricted branch, so it gates BOTH shells', () => {
    // v6.166: the gate also yields to the Account Setup splash for an unassigned sign-up (`&& !accountSetupOnly`).
    const gateIdx = APP.indexOf('if (pendingTimeOffAnnouncements.length && !accountSetupOnly) {');
    const minimalShellIdx = APP.indexOf('if (timeOffOnlyRestricted) {');
    expect(gateIdx).toBeGreaterThan(-1);
    expect(minimalShellIdx).toBeGreaterThan(-1);
    expect(gateIdx).toBeLessThan(minimalShellIdx);
  });

  it('acknowledging in the real App.js removes exactly the acknowledged row by readId -- the same shape exercised interactively above', () => {
    expect(APP).toMatch(/setPendingTimeOffAnnouncements\(prev\s*=>\s*prev\.filter\(a\s*=>\s*a\.readId\s*!==\s*readId\)\)/);
  });
});
