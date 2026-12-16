// @vitest-environment happy-dom
// @ts-nocheck
// Card 11 leftover: the tour backdrop used a hard-coded top:44, but on a phone (<768px) the top
// bar wraps to two rows, so the backdrop covered row 2. It now measures the real bar.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { TutorialOverlay, measureTopbarBottom, TOPBAR_FALLBACK_HEIGHT } from '../views/tutorial.js';
import fs from 'fs';
import path from 'path';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container, root, bar;
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); bar?.remove(); root = container = bar = undefined; });
const fakeBar = bottom => { bar = document.createElement('div'); bar.setAttribute('data-app-topbar', 'true'); bar.getBoundingClientRect = () => ({ bottom, top: 0, height: bottom }); document.body.appendChild(bar); };
const mount = () => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); act(() => root.render(React.createElement(TutorialOverlay, { onClose: () => {} }))); };

describe('TutorialOverlay measures the real top bar', () => {
  it('no bar in the DOM -> the old 44px fallback', () => {
    expect(measureTopbarBottom()).toBe(TOPBAR_FALLBACK_HEIGHT);
    mount();
    expect(container.firstElementChild.style.top).toBe('44px');
  });
  it('a wrapped two-row phone bar (~85px) -> backdrop starts below it, not at 44', () => {
    fakeBar(85);
    mount();
    expect(container.firstElementChild.style.top).toBe('85px');
  });
  it('the real AppTopbar root carries the attribute the overlay measures (revert of the tag fails this)', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/app/shell.js'), 'utf8');
    expect(src).toContain("'data-app-topbar':true");
  });
});
