// @vitest-environment happy-dom
// @ts-nocheck
// Panel Readiness triage (2026-12-13), Batch 5 — About owner note: "show a one-line theme
// summary per changelog entry in the collapsed list view, full text available on click/
// expand." Previously every one of the 1400+ changelog entries always rendered its full
// multi-paragraph `changes` list with no collapse at all.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { ChangelogPanel, changelogThemeLine } from '../app/changelog-panel.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('changelogThemeLine', () => {
  it('cuts at the first sentence boundary within maxLen', () => {
    const entry = { changes: ['Root-caused the thing. Second sentence that would otherwise run on for a very long time indeed.'] };
    expect(changelogThemeLine(entry)).toBe('Root-caused the thing.');
  });

  it('cuts at an em-dash or double-hyphen boundary when that comes first', () => {
    const entry = { changes: ['Fixed the bug -- a long explanation follows that goes on and on past any reasonable one-liner length for a summary'] };
    const line = changelogThemeLine(entry);
    expect(line).toBe('Fixed the bug --');
  });

  it('falls back to a word-boundary truncation with an ellipsis when there is no early sentence boundary', () => {
    const longNoBoundary = 'a'.repeat(200); // no spaces, no punctuation at all
    const entry = { changes: [longNoBoundary] };
    const line = changelogThemeLine(entry, 50);
    expect(line.length).toBeLessThanOrEqual(51);
    expect(line.endsWith('…')).toBe(true);
  });

  it('returns the whole first change verbatim when it is already short', () => {
    const entry = { changes: ['Short fix.'] };
    expect(changelogThemeLine(entry)).toBe('Short fix.');
  });

  it('returns an empty string for a malformed/empty entry rather than throwing', () => {
    expect(changelogThemeLine({ changes: [] })).toBe('');
    expect(changelogThemeLine({})).toBe('');
  });
});

describe('ChangelogPanel -- collapsed by default, full text on click', () => {
  let container, root;
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  function mount() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(React.createElement(ChangelogPanel)); });
  }

  it('renders every version number but none of the real changelog\'s full change text until expanded', () => {
    mount();
    // Sanity: the real changelog is large.
    expect(container.querySelectorAll('[role="button"]').length).toBeGreaterThan(300);
    expect(container.querySelectorAll('li').length).toBe(0);
  });

  it('clicking one entry\'s header reveals its full <li> list, and toggling it again collapses just that one entry', () => {
    mount();
    const headers = [...container.querySelectorAll('[role="button"]')];
    const first = headers[0];
    const second = headers[1];
    act(() => { first.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const liCountFirstOnly = container.querySelectorAll('li').length;
    expect(liCountFirstOnly).toBeGreaterThan(0);

    act(() => { second.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const liCountBothOpen = container.querySelectorAll('li').length;
    expect(liCountBothOpen).toBeGreaterThan(liCountFirstOnly); // opening a second entry never closes the first

    act(() => { first.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const liCountSecondOnly = container.querySelectorAll('li').length;
    expect(liCountSecondOnly).toBe(liCountBothOpen - liCountFirstOnly); // collapsing the first removes exactly its own <li>s
  });
});
