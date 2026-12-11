// @ts-nocheck
// Owner follow-up to the Scanner "curated library of givens" work (2026-12-11): "when promoting
// they touched 2 more panels" -- Projections (analytics.js's signal-influence strip +
// getProjectionInfluence) and SAGE (sage.js's system-prompt custom-signals block) both read
// customSignalDefs by promoted_to the same way Morning Brief's Signal Watch did, so they get the
// same obviousness treatment: an obvious pair (classifyObviousPair) never drives a real
// projection adjustment, and never gets handed to SAGE framed as a fresh finding.
import { describe, it, expect } from 'vitest';
import { getProjectionInfluence } from '../engine/signal-registry.js';
import { buildSystemPrompt } from '../views/sage.js';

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

describe('buildSystemPrompt -- splits promoted-to-sage custom signals into noteworthy vs known/given', () => {
  const minimalDs = {};
  const customSignalDefs = [
    { id: 'noteworthy-1', name: 'Weather vs Sales', xMetric: 'wxTmax', yMetric: 'sales',
      status: 'promoted', promoted_to: ['sage'], latest_r: 0.42, latest_n: 300 },
    { id: 'given-1', name: 'Net Sales vs Guest Count', xMetric: 'glSales', yMetric: 'glGC',
      status: 'promoted', promoted_to: ['sage'], latest_r: 0.99, latest_n: 648 },
  ];

  it('puts the genuine candidate under CUSTOM SIGNALS and the obvious one under KNOWN/EXPECTED', () => {
    const prompt = buildSystemPrompt(minimalDs, [], customSignalDefs, null, 'owner');
    expect(prompt).toMatch(/CUSTOM SIGNALS \(user-promoted to SAGE\):[\s\S]*Weather vs Sales/);
    expect(prompt).toMatch(/KNOWN\/EXPECTED RELATIONSHIPS[\s\S]*Net Sales vs Guest Count/);
    // The obvious one must NOT also appear in the noteworthy block.
    const customSignalsBlock = prompt.split('CUSTOM SIGNALS (user-promoted to SAGE):')[1]?.split('\n\n')[0] || '';
    expect(customSignalsBlock).not.toMatch(/Net Sales vs Guest Count/);
  });

  it('tells the model never to present a known/expected pair as a new finding', () => {
    const prompt = buildSystemPrompt(minimalDs, [], customSignalDefs, null, 'owner');
    expect(prompt).toMatch(/never present these as a new finding or discovery/);
  });

  it('omits the KNOWN/EXPECTED block entirely when nothing promoted is obvious', () => {
    const onlyNoteworthy = [customSignalDefs[0]];
    const prompt = buildSystemPrompt(minimalDs, [], onlyNoteworthy, null, 'owner');
    expect(prompt).not.toMatch(/KNOWN\/EXPECTED RELATIONSHIPS/);
  });
});
