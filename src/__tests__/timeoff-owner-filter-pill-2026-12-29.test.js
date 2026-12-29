// @ts-nocheck
// The Owner / Operator filter on Users (and the announcement Group picker) finds business owners who are set up as Time Off
// only, i.e. VP role + Position Tag "Owner"/"Operator" (owner, 2026-12-29: "their filter option on users went away").
import { describe, it, expect } from 'vitest';
import { presentRolePillIds, rolePillIds, rolePillLabel, rowMatchesRolePill, buildStagedInviteRows } from '../engine/time-off.js';

const ownerA = { name: 'Owner A', role: 'vp', positionTag: 'Owner' };
const operatorB = { name: 'Operator B', role: 'vp', positionTag: ' operator ' };
const fullOwner = { name: 'Owner C', role: 'owner', positionTag: null };
const realVp = { name: 'VP D', role: 'vp', positionTag: 'VP' };
const gm = { name: 'GM E', role: 'gm', positionTag: 'GM' };

describe('Owner / Operator filter', () => {
  it('shows for Time Off only owners, and VP does not show when nobody else is a VP', () => {
    const ids = presentRolePillIds([gm, ownerA, operatorB]);
    expect(ids).toEqual(['gm', 'owner']);
    expect(rolePillLabel('owner')).toBe('Owner / Operator');
    expect(rolePillIds([ownerA])).toEqual(['office', 'owner']);
  });
  it('matches owners by title or role, and a real VP stays under VP', () => {
    const rows = [gm, ownerA, operatorB, fullOwner, realVp];
    const names = id => rows.filter(r => rowMatchesRolePill(r, id)).map(r => r.name);
    expect(names('owner')).toEqual(['Owner A', 'Operator B', 'Owner C']);
    expect(names('vp')).toEqual(['VP D']);
    expect(presentRolePillIds(rows)).toEqual(['gm', 'vp', 'owner']);
  });
  it('works for a staged owner who has not been invited yet', () => {
    const [row] = buildStagedInviteRows([{ email: 'o@example.com', stagedName: 'Owner A', role: 'vp', positionTag: 'Owner' }]);
    expect(rowMatchesRolePill(row, 'owner')).toBe(true);
  });
});
