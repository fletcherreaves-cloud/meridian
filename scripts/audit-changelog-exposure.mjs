#!/usr/bin/env node
// @ts-nocheck
// scripts/audit-changelog-exposure.mjs -- COUNT-ONLY audit of which src/app/changelog/<version>.js
// files look like they carry sensitive content. Prints version numbers and counts, never a value or
// a line of text. Heuristic regexes (a coarse net, not a classifier): a hit means "worth a human
// look", a miss is not a guarantee. Written 2026-12-15 for the changelog restriction (the files
// stay in the public repo; the owner decides on private-repo handling).
//
//   node scripts/audit-changelog-exposure.mjs            # summary counts + per-category version lists
//   node scripts/audit-changelog-exposure.mjs --json     # machine-readable
import fs from 'node:fs';

const DIR = 'src/app/changelog';
export const CATEGORIES = {
  // $1,234 / $12K / $4.2M / $1234+ -- an actual money magnitude, the "district sales totals" shape
  dollarFigures: /\$\s?\d{1,3}(?:,\d{3})+|\$\s?\d+(?:\.\d+)?\s?[kKmM]\b|\$\s?\d{4,}/,
  // a district mentioned within one sentence of a dollar amount or a percentage
  districtFigures: /district[^.]{0,80}(?:\$\s?\d|\d+(?:\.\d+)?\s?%)|(?:\$\s?\d|\d+(?:\.\d+)?\s?%)[^.]{0,80}district/i,
  // internal debugging vocabulary: root causes, live-data measurements, service-role use, incidents
  debugNotes: /root[- ]caus|measured (?:live|against|on the live)|live (?:db|database|data|production)|service[- ]role|reproduc|debug|diagnos|incident|post-?mortem|stack ?trace|misdiagnos|stale claim|the bug|bug was/i,
};

const vnum = (f) => f.replace(/\.js$/, '').split('.').map(Number);
export function audit(dir = DIR) {
  const files = fs.readdirSync(dir).filter(f => /^\d[\w.]*\.js$/.test(f)).sort((a, b) => {
    const x = vnum(a), y = vnum(b); return x[0] - y[0] || x[1] - y[1];
  });
  const hits = Object.fromEntries(Object.keys(CATEGORIES).map(k => [k, []]));
  for (const f of files) {
    const t = fs.readFileSync(`${dir}/${f}`, 'utf8');
    for (const [k, re] of Object.entries(CATEGORIES)) if (re.test(t)) hits[k].push(f.replace(/\.js$/, ''));
  }
  const figures = new Set([...hits.dollarFigures, ...hits.districtFigures]);
  const any = new Set([...figures, ...hits.debugNotes]);
  return { total: files.length, hits, figuresUnion: [...figures], anyCount: any.size };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = audit();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); }
  else {
    console.log(`${r.total} version files scanned.`);
    for (const [k, v] of Object.entries(r.hits)) console.log(`\n${k}: ${v.length} files\n  ${v.join(' ')}`);
    console.log(`\nfigures (dollarFigures or districtFigures): ${r.figuresUnion.length} files; any category: ${r.anyCount} files.`);
  }
}
