// @vitest-environment happy-dom
// @ts-nocheck
// Mounts the real staging review (bulk-import-staging.js) with mocked loaders and synthetic data: the dry run
// renders, LifeLenz is the default email, nothing is written before Stage, Stage writes only ready rows, and
// Stage stays off until the migration is detected.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const writeStagingPlan = vi.fn().mockResolvedValue({ invite: 'inserted', chain: 1, error: null });
const probeStagingSchema = vi.fn().mockResolvedValue({ ready: true, missing: [] });
const saveRouting = vi.fn().mockResolvedValue({ error: null });

vi.mock('../lib/supabase.js', () => ({
  supabase: {},
  loadLifelenzEmployeeRoster: async () => [{ loc: '0003708', personKey: 'k1', fullName: 'Riley Testgm', jobTitleCode: '00641', status: 'Active' }],
  loadLifelenzEmployeeContact: async () => [{ loc: '0003708', personKey: 'k1', email: 'riley.ll@example.com' }],
  loadLifelenzHireDates: async () => [{ personKey: 'k1', hireDate: '2018-04-01' }],
  loadTimeOffBenefitTiers: async () => [],
  loadTimeOffPolicies: async () => null,
  loadTimeOffApprovalRouting: async () => [],
  saveTimeOffApprovalRoutingRow: (...a) => saveRouting(...a),
}));
vi.mock('../lib/timeoff-staging-io.js', () => ({
  probeStagingSchema: (...a) => probeStagingSchema(...a),
  writeStagingPlan: (...a) => writeStagingPlan(...a),
  loadStagedApprovers: async () => [],
  loadProfilesForRouting: async () => [],
}));

import { StagingImportReview } from '../views/bulk-import-staging.js';

const CSV = 'Name,Email,Role,Position Tag,Store(s),Account Access,Home Store,First Email Approver,Second Email Approver,Third Email Approver,Job Code or Job Title,Hire Date,2027 PTO Override,2027 Vacation Override\n' +
  'Riley Testgm,riley.sheet@example.com,GENERAL MANAGER,GM,,Time Off only,3708,NOT USED,,,,,,\n' +
  'Sam Unknownrole,sam@example.com,Wizard,,,Time Off only,3708,,,,00641,1/1/2015,,';

async function mount(el) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  return { container };
}

beforeEach(() => {
  writeStagingPlan.mockClear(); saveRouting.mockClear();
  probeStagingSchema.mockResolvedValue({ ready: true, missing: [] });
  try { localStorage.clear(); } catch {}
});

describe('StagingImportReview', () => {
  it('renders the dry run with the LifeLenz email as default and writes nothing until Stage', async () => {
    const { container } = await mount(React.createElement(StagingImportReview, { csvText: CSV, profiles: [], pendingInvites: [] }));
    const text = container.textContent;
    expect(text).toContain('Review 2 people');
    expect(text).toContain('riley.ll@example.com');
    expect(text).toContain('LifeLenz email on file (name at home store)');
    expect(text).toContain('Role "Wizard" is not a role this import maps');
    expect(text).toContain('1 ready, 1 need attention');
    expect(text).toContain('2027 allotment');
    expect(writeStagingPlan).not.toHaveBeenCalled();
  });
  it('Stage writes only the ready row, after confirmation', async () => {
    const { container } = await mount(React.createElement(StagingImportReview, { csvText: CSV, profiles: [], pendingInvites: [] }));
    window.confirm = vi.fn(() => true);
    const stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Stage 1');
    await act(async () => { stageBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(writeStagingPlan).toHaveBeenCalledTimes(1);
    const plan = writeStagingPlan.mock.calls[0][1];
    expect(plan.email).toBe('riley.ll@example.com');
    expect(plan.pendingRow).toMatchObject({ role: 'gm', accessible_locs: ['3708'], staged_loc: '3708', staged_grant_year: 2027, staged_vacation_days: 10, staged_pto_days: 5 });
  });
  it('Stage stays off while the migration is missing', async () => {
    probeStagingSchema.mockResolvedValue({ ready: false, missing: ['time_off_staged_approvers table'] });
    const { container } = await mount(React.createElement(StagingImportReview, { csvText: CSV, profiles: [], pendingInvites: [] }));
    expect(container.textContent).toContain('Stage is off until the database migration');
    const stageBtn = [...container.querySelectorAll('button')].find(b => b.textContent === 'Stage 1');
    expect(stageBtn.disabled).toBe(true);
  });
});
