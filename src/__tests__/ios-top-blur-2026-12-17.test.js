// @ts-nocheck
// Owner report 2026-12-17 (iPhone, Home Screen app): a frosted strip at the top of the screen. iOS 26+ blurs the area under
// the clock unless the first thing at top-centre is a full-width, opaque, fixed/sticky bar (WebKit's scroll-edge rules; see
// github.com/rexdotsh/ios-pwa-top-blur). The app's top bar was a plain flex row. Measured in Chromium at 390px with WebKit's
// hit-test rule: before = no fixed/sticky candidate; after = [data-app-topbar] sticky, 390px wide, rgb(255,255,255), opacity 1.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
const shell = readFileSync(new URL('../app/shell.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

describe('iOS Home Screen app top strip is not blurred', () => {
  it('index.html asks for the full screen and uses the default (not translucent) status bar', () => {
    expect(html).toMatch(/name="viewport" content="[^"]*viewport-fit=cover/);
    expect(html).toMatch(/name="apple-mobile-web-app-status-bar-style" content="default"/);
    expect(html).not.toMatch(/black-translucent/);
  });
  it('the top bar is a sticky, opaque, full-width bar that owns the safe-area inset', () => {
    const i = shell.indexOf("div({'data-app-topbar':true");
    expect(i).toBeGreaterThan(0);
    const style = shell.slice(i, shell.indexOf('}},', i) + 3);
    expect(style).toMatch(/position:'sticky'/);
    expect(style).toMatch(/top:0/);
    expect(style).toMatch(/background:'var\(--surf\)'/);
    expect(style).toMatch(/env\(safe-area-inset-top/);
    expect(style).not.toMatch(/backdropFilter|opacity/);
  });
});
