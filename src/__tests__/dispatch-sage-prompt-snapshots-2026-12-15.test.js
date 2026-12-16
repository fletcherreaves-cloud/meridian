// @ts-nocheck
// supabase/functions/sage-chat/prompt-snapshots.js is a COMMITTED snapshot of three client-side
// sources that the server-built SAGE prompt needs but the Deno edge function cannot import
// (panel-registry.js pulls in React lazy panels): the per-role APP NAVIGATION directory, the
// panel id -> label table behind the "Currently viewing" hint, and the static QSRSoft field
// dictionaries. This test regenerates all of it from the REAL sources and fails on any drift.
//
//   Regenerate after touching panel-registry.js / permissions.js / the QSR_*_FIELDS dictionaries:
//     SAGE_SNAPSHOT_WRITE=1 VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= SUPABASE_SERVICE_ROLE_KEY= \
//       npx vitest run src/__tests__/dispatch-sage-prompt-snapshots-2026-12-15.test.js
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PANELS, navigationDirectory } from '../app/panel-registry.js';
import { DEFAULT_ROLES, hasPermission } from '../engine/permissions.js';
import { QSR_DAR_FIELDS, QSR_FOB_FIELDS, QSR_EBOS_FIELDS, qsrFieldLabelMap, activeStoreCount } from '../constants.js';
import { KNOWN_ROLES } from '../../supabase/functions/sage-chat/scope.js';
import * as snap from '../../supabase/functions/sage-chat/prompt-snapshots.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/functions/sage-chat/prompt-snapshots.js');

function build() {
  const dir = (role) => navigationDirectory((p) => !p.perm || hasPermission(role, p.perm));
  const roles = [...new Set([...DEFAULT_ROLES.map(r => r.id), ...KNOWN_ROLES])].sort();
  const NAV_BY_ROLE = Object.fromEntries(roles.map(r => [r, dir(r)]));
  // A role id no profile can carry -> hasPermission fails closed -> only perm-less panels.
  const NAV_UNKNOWN_ROLE = dir('__no_such_role__');
  const PANEL_LABELS = Object.fromEntries(PANELS.map(p => [p.id, p.label]));
  const STATIC_FIELD_DEFS = {
    dar: qsrFieldLabelMap(QSR_DAR_FIELDS), fob: qsrFieldLabelMap(QSR_FOB_FIELDS), ebos: qsrFieldLabelMap(QSR_EBOS_FIELDS),
  };
  return { ACTIVE_STORE_COUNT: activeStoreCount(), NAV_BY_ROLE, NAV_UNKNOWN_ROLE, PANEL_LABELS, STATIC_FIELD_DEFS };
}

function render(o) {
  const j = (v) => JSON.stringify(v);
  const navLines = Object.entries(o.NAV_BY_ROLE).map(([r, v]) => `  ${j(r)}: ${j(v)},`).join('\n');
  const labelLines = Object.entries(o.PANEL_LABELS).map(([k, v]) => `  ${j(k)}: ${j(v)},`).join('\n');
  return `// GENERATED -- do not hand-edit. Regenerate: SAGE_SNAPSHOT_WRITE=1 npx vitest run src/__tests__/dispatch-sage-prompt-snapshots-2026-12-15.test.js
// Sources: src/app/panel-registry.js (navigationDirectory, PANELS), src/engine/permissions.js (hasPermission,
// DEFAULT_ROLES), src/constants.js (QSR_*_FIELDS, activeStoreCount). A drift test fails when this file is stale.
export const ACTIVE_STORE_COUNT = ${o.ACTIVE_STORE_COUNT};
export const NAV_BY_ROLE = {\n${navLines}\n};
export const NAV_UNKNOWN_ROLE = ${j(o.NAV_UNKNOWN_ROLE)};
export const PANEL_LABELS = {\n${labelLines}\n};
export const STATIC_FIELD_DEFS = ${j(o.STATIC_FIELD_DEFS)};
`;
}

describe('sage-chat prompt-snapshots.js (committed snapshot of client-side sources)', () => {
  it('matches what the real sources produce right now (regenerate with SAGE_SNAPSHOT_WRITE=1 if this fails)', async () => {
    const want = render(build());
    if (process.env.SAGE_SNAPSHOT_WRITE === '1') { fs.writeFileSync(FILE, want); }
    const have = fs.readFileSync(FILE, 'utf8');
    expect(have === want, 'prompt-snapshots.js is stale -- run the regenerate command in this test file\'s header').toBe(true);
  });

  it('the exported values agree with the sources, field by field (not just file text)', () => {
    const want = build();
    expect(snap.NAV_BY_ROLE).toEqual(want.NAV_BY_ROLE);
    expect(snap.NAV_UNKNOWN_ROLE).toEqual(want.NAV_UNKNOWN_ROLE);
    expect(snap.PANEL_LABELS).toEqual(want.PANEL_LABELS);
    expect(snap.STATIC_FIELD_DEFS).toEqual(want.STATIC_FIELD_DEFS);
    expect(snap.ACTIVE_STORE_COUNT).toBe(want.ACTIVE_STORE_COUNT);
  });

  it('an unknown role gets ONLY perm-less panels (fails closed, never the admin directory)', () => {
    const adminCount = snap.NAV_BY_ROLE.admin.sections.reduce((n, s) => n + s.panels.length, 0);
    const unknownCount = snap.NAV_UNKNOWN_ROLE.sections.reduce((n, s) => n + s.panels.length, 0);
    expect(unknownCount).toBeLessThan(adminCount);
  });
});
