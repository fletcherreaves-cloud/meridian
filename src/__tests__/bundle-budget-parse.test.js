// @ts-nocheck
// scripts/lib/bundle-budget-parse.mjs — pure parsing tests, fixture strings only (no real vite
// build, no filesystem) matching the real shape vite/the built index.html produce.
import { describe, it, expect } from 'vitest';
import { parseGzipByFile, parseEagerFiles, computeEagerTotal } from '../../scripts/lib/bundle-budget-parse.mjs';

const VITE_OUTPUT = `
vite v5.0.0 building for production...
✓ 1234 modules transformed.
dist/index.html                      1.23 kB │ gzip:   0.65 kB
dist/assets/index-abc123.css         45.67 kB │ gzip:   8.90 kB
dist/assets/index-abc123.js         469.36 kB │ gzip: 145.20 kB
dist/assets/vendor-def456.js        300.00 kB │ gzip: 100.00 kB
dist/assets/signals-ghi789.js       200.00 kB │ gzip:  60.00 kB
✓ built in 12.34s
`;

const HTML = `<!doctype html><html><head>
<link rel="modulepreload" href="/assets/vendor-def456.js">
<link rel="prefetch" href="/assets/signals-ghi789.js">
</head><body>
<script type="module" crossorigin src="/assets/index-abc123.js"></script>
</body></html>`;

describe('parseGzipByFile', () => {
  it('maps every asset file to its gzip KB, ignoring the index.html line', () => {
    const map = parseGzipByFile(VITE_OUTPUT);
    expect(map.get('index-abc123.css')).toBe(8.90);
    expect(map.get('index-abc123.js')).toBe(145.20);
    expect(map.get('vendor-def456.js')).toBe(100.00);
    expect(map.get('signals-ghi789.js')).toBe(60.00);
    expect(map.has('index.html')).toBe(false);
  });

  it('returns an empty Map for output with no matching lines', () => {
    expect(parseGzipByFile('nothing matches here').size).toBe(0);
  });
});

describe('parseEagerFiles', () => {
  it('finds the entry script and only the modulepreload link, not prefetch', () => {
    const { entryFile, modulepreloadFiles } = parseEagerFiles(HTML);
    expect(entryFile).toBe('index-abc123.js');
    expect(modulepreloadFiles).toEqual(['vendor-def456.js']);
  });

  it('throws when there is no module script tag', () => {
    expect(() => parseEagerFiles('<html><body>no script here</body></html>')).toThrow(/entry/i);
  });
});

describe('computeEagerTotal', () => {
  it('sums entry + modulepreload gzip KB, excluding prefetch-only files', () => {
    const gzipByFile = parseGzipByFile(VITE_OUTPUT);
    const eagerFiles = parseEagerFiles(HTML);
    const { eagerKB, entryKB } = computeEagerTotal(gzipByFile, eagerFiles);
    expect(entryKB).toBe(145.20);
    expect(eagerKB).toBeCloseTo(145.20 + 100.00, 5); // entry + vendor (modulepreload), NOT signals (prefetch)
  });

  it('throws if an eager file has no matching gzip size, rather than silently under-reporting', () => {
    const gzipByFile = new Map([['index-abc123.js', 50]]);
    expect(() => computeEagerTotal(gzipByFile, { entryFile: 'index-abc123.js', modulepreloadFiles: ['missing-chunk.js'] }))
      .toThrow(/missing-chunk\.js/);
  });
});
