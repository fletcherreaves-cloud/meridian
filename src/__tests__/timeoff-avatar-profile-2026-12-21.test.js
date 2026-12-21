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
    expect(panel).toMatch(/if \(profileOpen && me\) return h\(TimeOffProfileScreen, \{ me, onBack:/);
  });
});
