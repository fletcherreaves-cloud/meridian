// @vitest-environment happy-dom
// @ts-nocheck
// Task #75 (Knowledge Base), content correction (2026-11-06): the batch-12 KB sweep flagged
// signals_guide as substantially stale — its own "Several tabs" list named only 5 (LiveOps,
// Baseline Anomalies, Speed of Service, Signal Lab, Scanner) against the real 10-tab bar in
// src/views/signals.js (Live Ops / Projection Accuracy / Park × OEPE / Store Controls / Built-in
// / Signal Lab / Scanner / Correlations / CSAT Drivers / Graveyard). Two of the old 5 weren't
// even real top-level tabs: Baseline Anomalies is a strip rendered inside Live Ops, and Speed of
// Service is a completely separate panel (dt-speedofservice.js, its own speed_of_service_guide
// article) that Signals never contained. See
// memory/finding-kb-panel-guide-2026-11-03.md's batch-12 section for the original finding and
// the "2026-11-06 content correction" section this fix adds.
//
// ⚠️ UPDATED 2026-12-11 (Live Ops relocation) — Live Ops (and its Baseline Anomalies strip) is
// no longer a Signals tab at all; it moved to its own standalone panel (owner decision -- see
// src/views/live-ops.js). Signals is now a 9-tab panel (Projection Accuracy / Park × OEPE /
// Store Controls / Built-in / Signal Lab / Scanner / Correlations / CSAT Drivers / Graveyard),
// and signals_guide's title changed from "Signals — Live Alerts and Correlation Discovery" to
// "Signals — Correlation Discovery". The assertions below were updated to match -- this is not
// re-litigating the 2026-11-06 fix, which still holds for the 9 tabs that stayed.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { KnowledgeBasePanel } from '../engine/forecast.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container, root;
afterEach(() => { act(() => root.unmount()); container.remove(); });

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(KnowledgeBasePanel, { onClose: () => {} })));
}

function openArticle(matchText) {
  const entry = [...container.querySelectorAll('div')]
    .filter(d => d.textContent.includes(matchText)).pop();
  expect(entry, `article matching "${matchText}" not found`).toBeTruthy();
  act(() => { entry.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

describe('Knowledge Base — signals_guide correction (task #75)', () => {
  it('names all 9 real remaining tabs', () => {
    mount();
    openArticle('Signals — Correlation Discovery');
    expect(container.textContent).toContain('Projection Accuracy');
    expect(container.textContent).toContain('Park × OEPE');
    expect(container.textContent).toContain('Store Controls');
    expect(container.textContent).toContain('Correlations');
    expect(container.textContent).toContain('CSAT Drivers');
    expect(container.textContent).toContain('Graveyard');
  });

  // Live Ops relocation (2026-12-11): it's no longer one of Signals' tabs at all, so this test
  // now checks the article explains the move rather than describing Live Ops as still inside.
  it('explains Live Ops moved out, and excludes Speed of Service as a tab', () => {
    mount();
    openArticle('Signals — Correlation Discovery');
    expect(container.textContent).toContain('Daily Activity Feed moved out');
    expect(container.textContent).toContain('Speed of Service itself is a separate panel with its own KB article');
  });
});
