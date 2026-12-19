// @ts-nocheck
// Owner report 2026-12-17 (phone screenshot): Today's Movers' "N of N comparable stores behind LY (… left out: …)" line was
// white-space:nowrap, so on a 390px phone the At a Glance page grew to ~641px and scrolled sideways. Measured in Chromium at
// 390px: 641 -> 390 scrollWidth with the label allowed to wrap. This guards the label and the strip container.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

const src = readFileSync(new URL('../views/at-a-glance.js', import.meta.url), 'utf8');

describe("At a Glance Today's Movers wraps on mobile", () => {
  it('the behind-LY label span may wrap and shrink', () => {
    const spanStart = src.indexOf('moversStrip.total>0&&span(');
    expect(spanStart).toBeGreaterThan(0);
    const style = src.slice(spanStart, src.indexOf('moversBehindLabel(moversStrip)', spanStart));
    expect(style).not.toMatch(/whiteSpace:'nowrap'/);
    expect(style).toMatch(/whiteSpace:'normal'/);
    expect(style).toMatch(/minWidth:0/);
  });
  it('the caption (as-of / today-so-far comparison line) may wrap and shrink', () => {
    const i = src.indexOf("'📊 Today so far'");
    const capStart = src.indexOf("span({style:{fontSize:'8px'", i);
    expect(capStart).toBeGreaterThan(i);
    const style = src.slice(capStart, src.indexOf('}', capStart));
    expect(style).not.toMatch(/whiteSpace:'nowrap'/);
    expect(style).toMatch(/whiteSpace:'normal'/);
    expect(style).toMatch(/minWidth:0/);
  });
  it('the strip container cannot exceed the screen width', () => {
    const i = src.indexOf("'📊 Today so far'");
    const container = src.slice(src.lastIndexOf("background:'var(--surf2)',borderLeft:'3px solid var(--amber)'", i), i);
    expect(container).toMatch(/flexWrap:'wrap'/);
    expect(container).toMatch(/maxWidth:'100%'/);
  });
});
