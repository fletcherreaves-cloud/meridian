// @ts-nocheck
// Owner follow-up to the Scanner "curated library of givens" work (2026-12-11): "when promoting
// they touched 2 more panels" -- Projections (analytics.js's signal-influence strip +
// getProjectionInfluence) and SAGE (sage.js's system-prompt custom-signals block) both read
// customSignalDefs by promoted_to the same way Morning Brief's Signal Watch did, so they get the
// same obviousness treatment: an obvious pair (classifyObviousPair) never drives a real
// projection adjustment, and never gets handed to SAGE framed as a fresh finding.
import { describe, it, expect } from 'vitest';
import { getProjectionInfluence } from '../engine/signal-registry.js';

describe('getProjectionInfluence -- blocks an obvious pair from driving a projection adjustment', () => {
  const confirmedSig = { confirmed: true, regression: { slope: 1.1, intercept: 0, mx: 1000, my: 1100 } };

  it('returns null for an obvious pair even with a confirmed regression and an outcome-metric Y', () => {
    const def = { xMetric: 'gc', yMetric: 'sales', promoted_to: ['projections'] };
    // gc<->sales is a VOLUME_KEYS pair (classifyObviousPair) AND 'sales' is a literal
    // OUTCOME_METRICS key -- exactly the case that would otherwise compute a circular adjustment.
    expect(getProjectionInfluence(confirmedSig, def, 1200)).toBeNull();
  });

  it('still computes normally for a genuine, non-obvious pair', () => {
    const def = { xMetric: 'wxTmax', yMetric: 'sales', promoted_to: ['projections'] };
    const result = getProjectionInfluence(confirmedSig, def, 85);
    expect(result).not.toBeNull();
    expect(result.predictedY).toBeCloseTo(1.1 * 85 + (1100 - 1.1 * 1000), 5);
  });
});

// The SAGE half (buildSystemPrompt's CUSTOM SIGNALS / KNOWN-EXPECTED blocks) was retired 2026-12-15: those blocks were
// built in the browser from the user's own saved signal definitions and pasted into the system prompt, so the
// prompt is now built server-side WITHOUT them (memory/finding-sage-tool-scope-audit-2026-12-15.md). If signals
// are re-added to SAGE they must be read server-side from the signal tables and keep this obviousness split.
