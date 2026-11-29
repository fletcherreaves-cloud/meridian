// @ts-nocheck
// Owner request (2026-11-29): "give me an option in app to refresh it" (the on-hand/variance
// local-watcher pipeline) — surfaced a real, live, pre-existing issue along the way: EOM
// Dashboard's "↻ On-Hand"/"↻ Variance" buttons (eom-dashboard.js's doPull('onhand'|'variance'))
// dispatch the trigger-dar-sync Edge Function's WORKFLOWS['onhand']/['variance'] entries, which
// pointed at qsrsoft-onhand-pull.yml/qsrsoft-variance-pull.yml — QSRSoft credential-login
// scrapers, schedule-paused since 2026-11-16 for compliance (CLAUDE.md's QSRSoft Operator
// Security Notice), but with workflow_dispatch deliberately left enabled for manual/emergency
// runs. That means the button, unchanged, was STILL LIVE-DISPATCHABLE and would run the real
// prohibited scrape on a click — exactly the same shape of bug the lifelenz_dar fix
// (dispatch-liveops-sync-now-lifelenz-dar-2026-11-21.test.js) already fixed for Signals' "⟳ Sync
// Now" button, just not caught here yet.
//
// supabase/functions/trigger-dar-sync/index.ts is Deno, outside this repo's Vitest/Node
// coverage — this is a lightweight source-text check (same precedent as
// node-parser-consumers-init-xlsx.test.js's script-source scan) confirming the fix holds, not a
// full execution test of the Edge Function itself.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const EDGE_FN = join(dirname(fileURLToPath(import.meta.url)), '../../supabase/functions/trigger-dar-sync/index.ts');
const src = readFileSync(EDGE_FN, 'utf8');

// Extract each entry's `file:` value from the WORKFLOWS registry by key, same simple
// regex-over-source approach the sibling XLSX-readiness ratchet test already uses.
function workflowFileFor(key) {
  const re = new RegExp(`\\b${key}:\\s*\\{[^}]*file:\\s*'([^']+)'`);
  const m = src.match(re);
  return m ? m[1] : null;
}

describe('trigger-dar-sync WORKFLOWS registry — onhand/variance point at a compliant source', () => {
  it('never dispatches the paused QSRSoft credential-login pulls for onhand or variance', () => {
    expect(workflowFileFor('onhand')).not.toBe('qsrsoft-onhand-pull.yml');
    expect(workflowFileFor('variance')).not.toBe('qsrsoft-variance-pull.yml');
  });

  it('both now dispatch qsrsoft-email-parse.yml — the QSRSoft-free Storage-to-Supabase parse', () => {
    expect(workflowFileFor('onhand')).toBe('qsrsoft-email-parse.yml');
    expect(workflowFileFor('variance')).toBe('qsrsoft-email-parse.yml');
  });

  it('declares only inputs qsrsoft-email-parse.yml actually accepts (days, debug) — an undeclared key 422s the real dispatch', () => {
    const workflowYml = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../.github/workflows/qsrsoft-email-parse.yml'),
      'utf8'
    );
    for (const key of ['onhand', 'variance']) {
      const re = new RegExp(`\\b${key}:\\s*\\{[^}]*inputs:\\s*\\{([^}]*)\\}`);
      const m = src.match(re);
      expect(m, `expected to find ${key}'s inputs block`).toBeTruthy();
      const declaredInputKeys = [...m[1].matchAll(/(\w+):/g)].map(x => x[1]);
      for (const inputKey of declaredInputKeys) {
        expect(workflowYml).toMatch(new RegExp(`${inputKey}:\\s*\\n`));
      }
    }
  });
});
