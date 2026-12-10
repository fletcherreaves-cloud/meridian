// @vitest-environment happy-dom
// @ts-nocheck
// LegalPanel -- owner feedback 2026-12-10: the panel's hand-written plain-language summary ended
// with "See legal/TERMS_OF_USE.md in the repository for the complete text," and no signed-in user
// of the deployed app has any way to reach a file in the GitHub repository. Fixed by importing
// the real .md text at build time and rendering it in an expandable "Read the full ..." section.
// Renders the actual LegalPanel component (not renderLegalMarkdown in isolation) and clicks the
// real toggle button, per CLAUDE.md's "would this verification still pass if reverted" rule --
// a test that only calls renderLegalMarkdown() directly could pass even if the toggle were never
// wired into the panel at all.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { LegalPanel, renderLegalMarkdown } from '../views/legal.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  if (container) container.remove();
  container = root = null;
});

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root.render(React.createElement(LegalPanel, { onClose: () => {} })); });
}

describe('LegalPanel -- full text is actually reachable, not just referenced', () => {
  it('Terms of Use: summary never shows the full text until the toggle is clicked, then it does', () => {
    mount();
    // Section the summary never mentions, which only exists in the real, complete document.
    expect(container.textContent).not.toMatch(/Governing law/);
    expect(container.textContent).not.toMatch(/See legal\/TERMS_OF_USE\.md in the repository/);

    const toggle = [...container.querySelectorAll('button')].find(b => /Read the full Terms of Use/.test(b.textContent));
    expect(toggle).toBeTruthy();
    act(() => { toggle.click(); });

    expect(container.textContent).toMatch(/Governing law/);
    expect(container.textContent).toMatch(/Who this agreement is between/);
  });

  it('Privacy Policy tab: same toggle behavior, independent of the Terms tab', () => {
    mount();
    const privacyTab = [...container.querySelectorAll('button')].find(b => b.textContent === 'Privacy Policy');
    act(() => { privacyTab.click(); });

    expect(container.textContent).not.toMatch(/Children's privacy/);
    const toggle = [...container.querySelectorAll('button')].find(b => /Read the full Privacy Policy/.test(b.textContent));
    expect(toggle).toBeTruthy();
    act(() => { toggle.click(); });

    expect(container.textContent).toMatch(/Children's privacy/);
  });

  it('neither document shows the retired "not yet reviewed by an attorney / not binding" banner', () => {
    mount();
    expect(container.textContent).not.toMatch(/not yet reviewed by an attorney/i);
    expect(container.textContent).not.toMatch(/not binding/i);
  });
});

describe('renderLegalMarkdown -- handles the constructs the real documents actually use', () => {
  it('renders a heading, a bullet list with wrapped continuation lines, and inline bold/code as one item each', () => {
    const md = [
      '# Title',
      '',
      '## Section',
      '',
      '- **Bold lead-in.** Some text that wraps',
      '  onto a continuation line.',
      '- A second item with `inline code`.',
    ].join('\n');
    const nodes = renderLegalMarkdown(md);
    expect(nodes.length).toBe(3); // h1, h2, ul
    const ul = nodes[2];
    expect(ul.props.children.length).toBe(2);
  });

  it('renders a leading *italic*-wrapped paragraph as italic, not as a bullet or heading', () => {
    const md = '*Effective date: 2026-12-09. Subject to change without notice.*';
    const nodes = renderLegalMarkdown(md);
    expect(nodes.length).toBe(1);
    expect(nodes[0].props.style.fontStyle).toBe('italic');
  });
});
