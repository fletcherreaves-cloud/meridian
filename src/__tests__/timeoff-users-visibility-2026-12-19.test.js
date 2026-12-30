// @ts-nocheck
// 2026-12-19, owner: account holders (the owner, the Time Off super admin, a backup admin) were missing from Time Off >
// Users. Root cause: loadTimeOffEligibleProfiles selected profiles.is_test, which signed-in users could not read, so the
// whole read failed (fixed by schema-profiles-is-test-grant-2026-12-19.sql). Also: admins are now on the roster, and
// there is an OM filter that matches the org map's OMs.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildEligibleRoster } from '../engine/time-off.js';
import { isOmRow } from '../views/time-off.js';
import { omGroups } from '../constants.js';

// Columns signed-in users may SELECT on public.profiles (column-level grants, measured live 2026-12-19).
const GRANTED = new Set(['accessible_locs', 'new_password_required_at', 'created_at', 'disabled_at', 'email', 'force_relogin_at', 'hire_date', 'id',
  'is_developer', 'job_title_code', 'job_title_started_at', 'merged_into', 'name', 'notification_consent',
  'notification_consent_at', 'org', 'person', 'phone', 'phone_source', 'phone_verified_at', 'position_tag', 'role',
  'tenant_id', 'is_test']);

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== '__tests__') walk(p, out); }
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

describe('profiles reads only ask for columns signed-in users can read', () => {
  it('every from(\'profiles\').select(...) column is granted', () => {
    const bad = [];
    for (const file of walk(path.resolve(__dirname, '..'))) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/from\('profiles'\)\s*\.select\('([^']+)'/g)) {
        for (const col of m[1].split(',').map(c => c.trim()).filter(Boolean)) {
          if (col !== '*' && !GRANTED.has(col)) bad.push(`${path.basename(file)}: ${col}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
  it('the is_test grant ships as a migration', () => {
    const sql = fs.readFileSync(path.resolve(__dirname, '../../supabase/schema-profiles-is-test-grant-2026-12-19.sql'), 'utf8');
    expect(sql).toMatch(/grant select \(is_test\) on public\.profiles to authenticated/i);
  });
});

describe('admins are on the Time Off roster', () => {
  it('an admin account is listed', () => {
    const roster = buildEligibleRoster({ profiles: [{ id: 'a1', name: 'Sample Admin', email: 'a@acme-mail.org', role: 'admin', accessible_locs: null, person: null }] });
    expect(roster.map(r => r.personId)).toEqual(['a1']);
  });
});

describe('OM filter', () => {
  it('matches role om, and a name the org map lists as an OM regardless of case', () => {
    expect(isOmRow({ name: 'Anyone', role: 'om' })).toBe(true);
    const omName = Object.keys(omGroups())[0];
    expect(omName).toBeTruthy();
    expect(isOmRow({ name: omName.toUpperCase(), role: 'area_supervisor' })).toBe(true);
    expect(isOmRow({ name: 'Not An Om', role: 'gm' })).toBe(false);
  });
});
