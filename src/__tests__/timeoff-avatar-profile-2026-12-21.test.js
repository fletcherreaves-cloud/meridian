// @vitest-environment happy-dom
// @ts-nocheck
// Time Off only avatar opens the profile screen (owner, 2026-12-21: "Should we add change email as an option here.
// Anything else"). TimeOffProfileScreen (who approves you, notification settings, change email, sign out) existed but
// was never mounted; the minimal shell's avatar fell back to a sign-out-only dropdown.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';
import { MinimalTimeOffShell } from '../app/shell-minimal.js';

const h = React.createElement;

describe('Time Off only avatar', () => {
  it('calls onOpenProfile instead of showing the sign-out-only dropdown', async () => {
    const onOpenProfile = vi.fn();
    const c = document.createElement('div'); document.body.appendChild(c);
    await act(async () => { createRoot(c).render(h(MinimalTimeOffShell, { perm: () => true, seesPanel: () => true, onOpenModal: () => {}, onOpenProfile }, h('div', null, 'panel'))); });
    const avatar = c.querySelector('button[aria-label="Profile"]');
    expect(avatar).toBeTruthy();
    await act(async () => { avatar.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
  });
  it('App wires the avatar to the profile screen and TimeOffPanel renders it when open', () => {
    const app = readFileSync('src/app/App.js', 'utf8');
    expect(app).toMatch(/onOpenProfile: \(\) => setTimeOffProfileOpen\(o => !o\)/);
    expect(app).toMatch(/profileOpen: timeOffProfileOpen, onCloseProfile: \(\) => setTimeOffProfileOpen\(false\)/);
    const panel = readFileSync('src/views/time-off.js', 'utf8');
    // 2026-12-22: the full app's header Notifications button opens the same screen (ownProfileOpen).
    expect(panel).toMatch(/if \(\(profileOpen \|\| ownProfileOpen\) && me\) return h\(TimeOffProfileScreen, \{ me, onBack:/);
  });
});

// Owner phone test, 2026-12-21 (opened from an email link): the top bar with the bell and the profile initial sat above
// the screen and could not be scrolled back, because the shell was height:100vh (taller than the visible area while the
// browser bar shows). The shell is now pinned to the visible screen, and the panel drops its own TIME OFF title there.
describe('Time Off only shell layout', () => {
  it('is pinned to the visible screen with the bell and initial in a bar that never scrolls away', async () => {
    const c = document.createElement('div'); document.body.appendChild(c);
    await act(async () => { createRoot(c).render(h(MinimalTimeOffShell, { perm: () => true, seesPanel: () => true, onOpenModal: () => {}, onOpenProfile: () => {} }, h('div', null, 'panel'))); });
    const shell = c.querySelector('[data-minimal-shell]');
    expect(shell.style.position).toBe('fixed');
    expect(shell.style.height).not.toBe('100vh');
    const scroller = shell.querySelector('.mf-main-content');
    expect(scroller.style.overflowY).toBe('auto');
    expect(scroller.contains(c.querySelector('button[aria-label="Profile"]'))).toBe(false);
  });
  it('App asks the panel for the compact header, which drops only the title', () => {
    expect(readFileSync('src/app/App.js', 'utf8')).toMatch(/compactHeader: true/);
    const panel = readFileSync('src/views/time-off.js', 'utf8');
    expect(panel).toMatch(/!compactHeader && h\(TimeOffBrandMark\)/);
  });
});
