// @ts-nocheck
// SAGE's system prompt had no way to know what the owner was actually looking at when they
// asked a question -- backlog item "pass active panel state as context instead of screenshots"
// (memory/backlog-open-2026-09-06.md's SAGE enhancements list). SAGE renders as a right-anchored
// drawer over whatever panel is open behind it (App.js), so "what is the owner looking at right
// now" is real, live state already sitting in App.js's view/selStore/routePanel -- not something
// that needs a pasted screenshot to answer "what's driving this?" while looking at one store.
//
// App.js builds `sageActiveContext` from that state and passes it to SagePanel as `activeContext`.
// 2026-12-15: the prompt is built on the SERVER now, so the client sends only three validated hints
// (view enum / storeLoc digits / routePanelId) and the server renders the "Currently viewing" line
// from its OWN tables (store names; the committed panel-label snapshot) -- the client can no longer
// put free text (a panel "label", a store "name") into the system prompt, and a store outside the
// caller's scope is never named. These tests exercise the server builder with those hints.
import { describe, it, expect } from 'vitest';
import { buildSystemPrompt as buildServerPrompt, setStoreNames } from '../../supabase/functions/sage-chat/system-prompt.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';

setStoreNames({ '3708': 'Ardmore-Broadway' });
const scope = { role: 'owner', restricted: false, allowed: null, name: '' };
const buildSystemPrompt = (_ds, _s, _d, context) => buildServerPrompt({ mode: 'chat', today: '2026-12-15', scope, context: context || {} });

const ds = { loaded: false };

describe('SAGE system prompt -- active panel context (no screenshot needed)', () => {
  it('names the store when viewing Store Dashboard', () => {
    const ctx = { view: 'store', storeLoc: '3708' };
    const prompt = buildSystemPrompt(ds, [], [], ctx);
    expect(prompt).toContain('Currently viewing: Store Dashboard — Ardmore-Broadway (3708)');
  });

  it('names a routed panel by its registry label when one is open (routePanel wins over view)', () => {
    const ctx = { view: 'command', routePanelId: 'proj' };
    const prompt = buildSystemPrompt(ds, [], [], ctx);
    expect(prompt).toContain(`Currently viewing: ${PANEL_BY_ID.proj.label}`);
    expect(prompt).not.toContain('At A Glance');
  });

  it('falls back to a friendly label for each plain view with no routePanel', () => {
    expect(buildSystemPrompt(ds, [], [], { view: 'command' })).toContain('Currently viewing: At A Glance');
    expect(buildSystemPrompt(ds, [], [], { view: 'district' })).toContain('Currently viewing: Analytics (District Grid)');
    expect(buildSystemPrompt(ds, [], [], { view: 'org' })).toContain('Currently viewing: Org View');
  });

  it('omits the "Currently viewing" line entirely when no activeContext is passed (e.g. a headless/scheduled call)', () => {
    const prompt = buildSystemPrompt(ds, [], []);
    expect(prompt).not.toContain('Currently viewing:');
  });

  it('store view without a resolved storeName does not fabricate a line', () => {
    const ctx = { view: 'store', storeLoc: '9999' }; // not a store the SERVER knows
    const prompt = buildSystemPrompt(ds, [], [], ctx);
    expect(prompt).not.toContain('Currently viewing: Store Dashboard');
  });
});
