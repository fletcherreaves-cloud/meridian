// scripts/lib/bundle-budget-parse.mjs — pure parsing helpers for the eager-payload gzip
// measurement, extracted so the weekly bundle-size history logger (record-bundle-size.mjs) can
// reuse the SAME parsing rules scripts/check-bundle-budget.mjs's CI gate uses, without either
// file importing the other's CLI/process.exit side effects and without duplicating the regexes.
//
// Deliberately NOT a refactor of check-bundle-budget.mjs itself (that script gates every `npm run
// build` — CI runs it twice per PR, once per Node-version matrix leg — so it stays untouched here;
// this is a new, additive, independently-testable copy of its two regexes used by the new weekly
// logger only). If the two ever need to diverge (e.g. a future vite reporter format change),
// update both call sites deliberately rather than assuming one fix covers the other.
//
// Every function here is pure — no filesystem, no child process — so it can be unit tested with
// plain fixture strings instead of a real `vite build`.

const GZIP_LINE_RE = /dist\/assets\/([\w.-]+\.(?:js|css))\s+[\d,]+\.\d+\s*kB\s*(?:│|\|)\s*gzip:\s*([\d,]+\.\d+)\s*kB/g;

/** Parses vite's own build-output lines into a Map<filename, gzipKB>. */
export function parseGzipByFile(viteOutput) {
  const gzipByFile = new Map();
  for (const m of String(viteOutput || '').matchAll(GZIP_LINE_RE)) {
    const [, file, gzipKBStr] = m;
    gzipByFile.set(file, Number(gzipKBStr.replace(/,/g, '')));
  }
  return gzipByFile;
}

function basename(url) {
  return String(url).split('/').pop();
}

/**
 * Parses dist/index.html for the entry `<script type="module">` and every eagerly-fetched
 * `<link rel="modulepreload">` — explicitly NOT `rel="prefetch"` (idle-time, not eager), same
 * distinction check-bundle-budget.mjs's own parser draws. Throws if the entry script tag or its
 * `src` can't be found — an HTML-shape change should fail loudly, not report a silently wrong
 * (too-small) eager total.
 */
export function parseEagerFiles(html) {
  const scriptTagMatch = String(html || '').match(/<script\b[^>]*\btype="module"[^>]*>/);
  if (!scriptTagMatch) throw new Error('Could not find entry <script type="module"> tag in index.html.');
  const entrySrcMatch = scriptTagMatch[0].match(/\bsrc="([^"]+)"/);
  if (!entrySrcMatch) throw new Error('Entry <script type="module"> tag has no src attribute.');
  const entryFile = basename(entrySrcMatch[1]);

  const modulepreloadFiles = [];
  for (const linkMatch of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = linkMatch[0];
    if (!/\brel="modulepreload"/.test(tag)) continue;
    const hrefMatch = tag.match(/\bhref="([^"]+)"/);
    if (hrefMatch) modulepreloadFiles.push(basename(hrefMatch[1]));
  }
  return { entryFile, modulepreloadFiles };
}

/**
 * Sums the gzip KB of the entry + every modulepreload chunk. Throws (rather than silently
 * under-reporting) if any eager file has no matching gzip size in `gzipByFile`.
 */
export function computeEagerTotal(gzipByFile, { entryFile, modulepreloadFiles }) {
  const eagerFiles = [entryFile, ...modulepreloadFiles];
  let eagerKB = 0;
  const missing = [];
  for (const file of eagerFiles) {
    const kb = gzipByFile.get(file);
    if (kb === undefined) { missing.push(file); continue; }
    eagerKB += kb;
  }
  if (missing.length) {
    throw new Error(`Eager chunk(s) with no matching gzip size: ${missing.join(', ')}`);
  }
  return { eagerKB, entryKB: gzipByFile.get(entryFile) };
}
