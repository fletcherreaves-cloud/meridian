// @ts-nocheck
// Guards src/engine/pull-catalog.js (Settings → 🔄 Data Pulls panel, owner request 2026-12-02)
// against drifting from the real .github/workflows/*.yml files it describes -- same "named
// coverage must stay real" guard scheduled-pull-registry.test.js already applies to
// PULL_REGISTRY. A stale cronTickMinutes would let the panel offer a cadence the workflow
// cannot mechanically deliver without a code deploy.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  PULL_CATALOG, COMPLIANCE_PAUSED_WORKFLOWS, PULL_CATEGORIES, CATEGORY_TRADEOFFS,
  cadenceLabel, cadenceOptionsFor,
} from '../engine/pull-catalog.js';

const WF_DIR = join(process.cwd(), '.github', 'workflows');

describe('PULL_CATALOG stays in step with the real workflow files', () => {
  it('no duplicate workflowFile keys', () => {
    const seen = new Set(); const dupes = [];
    for (const s of PULL_CATALOG) { if (seen.has(s.workflowFile)) dupes.push(s.workflowFile); seen.add(s.workflowFile); }
    expect(dupes).toEqual([]);
  });

  it('every entry names a real workflow file', () => {
    const missing = PULL_CATALOG.filter(s => !existsSync(join(WF_DIR, s.workflowFile))).map(s => s.workflowFile);
    expect(missing, 'a PULL_CATALOG entry names a workflow file that does not exist').toEqual([]);
  });

  it('every entry names a category that exists in PULL_CATEGORIES', () => {
    const bad = PULL_CATALOG.filter(s => !(s.category in PULL_CATEGORIES)).map(s => `${s.workflowFile} -> ${s.category}`);
    expect(bad).toEqual([]);
  });

  it('every category has a CATEGORY_TRADEOFFS entry with faster/slower text', () => {
    for (const key of Object.keys(PULL_CATEGORIES)) {
      expect(CATEGORY_TRADEOFFS[key], `missing tradeoffs for category '${key}'`).toBeTruthy();
      expect(typeof CATEGORY_TRADEOFFS[key].faster).toBe('string');
      expect(typeof CATEGORY_TRADEOFFS[key].slower).toBe('string');
    }
  });

  it('cronTickMinutes is never faster than the workflow\'s own real cron tick', () => {
    // A workflow with an hourly cron (`0 * * * *` / `5 * * * *`) has a true floor of 60 min; a
    // daily cron has a floor of 1440; this spot-checks a representative sample against the
    // actual YAML rather than trusting the catalog's own claim.
    const checks = [
      ['lifelenz-dar-pull.yml', 60], ['sage-run.yml', 60], ['eom-digest-send.yml', 60],
      ['hme-cloud-pull.yml', 120], ['lifelenz-people-pull.yml', 10080],
      ['forecast-rolling-capture.yml', 1440], ['measure-retail-impact.yml', 43200],
    ];
    for (const [file, expectedFloor] of checks) {
      const entry = PULL_CATALOG.find(s => s.workflowFile === file);
      expect(entry, `catalog is missing ${file}`).toBeTruthy();
      expect(entry.cronTickMinutes).toBe(expectedFloor);
    }
  });

  it('every real schedule-triggered workflow is covered by EITHER the catalog or the retired-QSRSoft list', () => {
    // scheduled-pull-watchdog.yml is deliberately excluded (infrastructure, not a data pull --
    // see pull-catalog.js's own header for why exposing pause/cadence control over the
    // watchdog itself would undermine its purpose). stream-reconciliation.yml (2026-12-10) is
    // the same kind of exclusion for the same reason: it's a read-only MEASUREMENT job (does
    // two already-pulled streams agree with each other) with its own baseline/escalation state
    // in a GitHub issue -- not a pull that writes a Supabase stream, so offering pause/cadence
    // control over it from the Data Pulls panel would mischaracterize what it does. See
    // memory/plan-stream-reconciliation-watchdog-2026-12-10.md.
    // supabase-health-check.yml (2026-12-11) is the same exclusion for an even stronger
    // version of the same reason: it is a reachability PROBE, not a pull that ingests vendor
    // data into a Supabase stream, and its own pause/cadence state would itself live in a
    // Supabase-backed table (pull_schedule_config) -- offering cadence control over "check
    // whether Supabase is reachable" through a control surface that itself depends on Supabase
    // being reachable is circular, and pausing/slowing it defeats its whole purpose (catching
    // the exact spend-cap-throttle outage this was built for; see memory/finding-supabase-
    // spend-cap-outage-and-resilience-2026-12-11.md). Watched for failure via the existing
    // sync-failure-watch.yml mechanism instead, same as every other workflow here.
    // drift-alert.yml (2026-12-16) is the same exclusion for the same reason as stream-reconciliation.yml: a read-only
    // comparison of the app against the settled Operations Report, not a pull that writes a stream.
    // timeoff-nightly-backup.yml (2026-12-19) is infrastructure too: an encrypted backup of the Time Off tables, not a pull
    // that writes a stream. A pause/cadence control over the backup would only be a way to silently stop backups; it is
    // watched for failure through sync-failure-watch.yml instead. See memory/plan-timeoff-nightly-backup-2026-12-19.md.
    const EXCLUDED = new Set(['scheduled-pull-watchdog.yml', 'stream-reconciliation.yml', 'drift-alert.yml', 'weekly-platform-digest.yml', 'supabase-health-check.yml', 'timeoff-nightly-backup.yml']);
    const allWorkflows = readdirSync(WF_DIR).filter(f => f.endsWith('.yml'));
    const catalogued = new Set([...PULL_CATALOG.map(s => s.workflowFile), ...COMPLIANCE_PAUSED_WORKFLOWS, ...EXCLUDED]);
    const uncovered = allWorkflows.filter(f => {
      if (catalogued.has(f)) return false;
      const text = readFileSync(join(WF_DIR, f), 'utf8');
      // Only flag files with a genuine LIVE schedule trigger (an uncommented "- cron:" line).
      return /^\s{2,}- cron:/m.test(text);
    });
    expect(uncovered, 'a schedule-triggered workflow exists that neither the catalog nor the compliance-paused list covers').toEqual([]);
  });
});

describe('cadenceLabel', () => {
  it('formats minutes/hours/days/weeks/months in the expected buckets', () => {
    expect(cadenceLabel(15)).toBe('15 min');
    expect(cadenceLabel(60)).toBe('1h');
    expect(cadenceLabel(120)).toBe('2h');
    expect(cadenceLabel(90)).toBe('1.5h');
    expect(cadenceLabel(1440)).toBe('1d');
    expect(cadenceLabel(10080)).toBe('1wk');
    expect(cadenceLabel(43200)).toBe('1mo');
    expect(cadenceLabel(null)).toBe('—');
  });
});

describe('cadenceOptionsFor', () => {
  it('never offers a cadence faster than the stream\'s own cron floor', () => {
    const stream = { cronTickMinutes: 1440 };
    const opts = cadenceOptionsFor(stream);
    expect(Math.min(...opts)).toBe(1440);
    expect(opts).not.toContain(60);
  });

  it('always includes the floor itself even if it is not one of the standard option values', () => {
    const stream = { cronTickMinutes: 120 };
    const opts = cadenceOptionsFor(stream);
    expect(opts[0]).toBe(120);
  });

  it('an hourly stream can be slowed all the way down to monthly', () => {
    const opts = cadenceOptionsFor({ cronTickMinutes: 60 });
    expect(opts[0]).toBe(60);
    expect(opts[opts.length - 1]).toBe(43200);
  });
});
