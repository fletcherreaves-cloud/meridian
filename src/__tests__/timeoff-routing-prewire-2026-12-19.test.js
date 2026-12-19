// @ts-nocheck
// Prewired Teams rules (owner ask 2026-12-19): rules can name people who have not signed in yet.
// A waiting rule must never shadow a live rule, and nobody approves their own request.
import { describe, it, expect } from 'vitest';
import { resolveApprovalChain, activeRoutingRows, isWaitingRoutingRow } from '../engine/time-off.js';

const org = { id: 'org', loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: 'catchall', escalateAfterHours: null };
const waitingStore = [
  { id: 's1', loc: '3708', personId: null, patch: null, stepOrder: 1, approverPersonId: null, approverEmail: 'gm@example.com' },
  { id: 's2', loc: '3708', personId: null, patch: null, stepOrder: 2, approverPersonId: null, approverEmail: 'sup@example.com' },
];
const waitingPerson = { id: 'p1', loc: null, personId: null, patch: null, stepOrder: 1, approverPersonId: null, approverEmail: 'sup@example.com', personEmail: 'gm@example.com' };

describe('prewired routing rules', () => {
  it('a rule with no approver account yet, or no requester account yet, is waiting', () => {
    expect(isWaitingRoutingRow(waitingStore[0])).toBe(true);
    expect(isWaitingRoutingRow({ ...waitingPerson, approverPersonId: 'sup' })).toBe(true);
    expect(isWaitingRoutingRow(org)).toBe(false);
  });

  it('waiting rules never shadow the org-wide catch-all', () => {
    const live = activeRoutingRows([org, ...waitingStore, waitingPerson], []);
    expect(live.map(r => r.id)).toEqual(['org']);
    const chain = resolveApprovalChain({ personId: 'crew1', loc: '3708', routingRows: live });
    expect(chain[0].approverPersonId).toBe('catchall');
  });

  it('once the approvers sign in, the store chain takes over from the catch-all', () => {
    const activated = [org, { ...waitingStore[0], approverPersonId: 'gm' }, { ...waitingStore[1], approverPersonId: 'sup' }];
    const chain = resolveApprovalChain({ personId: 'crew1', loc: '3708', routingRows: activeRoutingRows(activated, []) });
    expect(chain.map(s => s.approverPersonId)).toEqual(['gm', 'sup']);
  });

  it('a GM never approves their own request: the store chain starts at the next approver', () => {
    const rows = [org, { ...waitingStore[0], approverPersonId: 'gm' }, { ...waitingStore[1], approverPersonId: 'sup' }];
    const chain = resolveApprovalChain({ personId: 'gm', loc: '3708', routingRows: activeRoutingRows(rows, []) });
    expect(chain.map(s => s.approverPersonId)).toEqual(['sup']);
  });

  it('an activated person rule wins over the store chain', () => {
    const rows = [org, { ...waitingStore[0], approverPersonId: 'gm' }, { ...waitingPerson, approverPersonId: 'do1', personId: 'gm' }];
    const chain = resolveApprovalChain({ personId: 'gm', loc: '3708', routingRows: activeRoutingRows(rows, []) });
    expect(chain[0].approverPersonId).toBe('do1');
  });
});

import { inviteEmailProblem, stagedInviteWave } from '../engine/time-off.js';
describe('junk invite emails (owner 2026-12-19: "make it clear we need a good email")', () => {
  it('flags LifeLenz placeholders and store inboxes, not ordinary addresses', () => {
    expect(inviteEmailProblem('00000000-0000-4000-8000-000000000000@noop.lifelenz.net')).toBe('Placeholder email');
    expect(inviteEmailProblem('mcdonalds12345@gmail.com')).toBe('Store inbox, not a personal email');
    expect(inviteEmailProblem('pat.sample@example-co.com')).toBeNull();
    expect(inviteEmailProblem('jane.doe92@gmail.com')).toBeNull();
    expect(inviteEmailProblem('')).toBe('No email');
  });
  it('invite waves skip people with a junk email', () => {
    const rows = [
      { staged: true, email: 'ok@gmail.com' },
      { staged: true, email: 'x@noop.lifelenz.net' },
      { staged: true, email: 'store3708@gmail.com' },
    ];
    expect(stagedInviteWave(rows).map(r => r.email)).toEqual(['ok@gmail.com']);
  });
});

import { rowInLocationScope, rowScopeLocs } from '../engine/time-off.js';
describe('Users list location scope (owner 2026-12-19: "everyone from the uploads was OK only")', () => {
  const OK = ['3708', '5183', '24471', '43380'];
  const FL = ['6178', '10034'];
  const office = { loc: '99999', accessibleLocs: null };
  const officeSup = { loc: '99999', accessibleLocs: ['5183'] };
  const multiStoreSup = { loc: null, accessibleLocs: ['3708', '24471', '43380'] };
  const flGm = { loc: null, accessibleLocs: ['6178'] };
  const crew = { loc: '0003708' };
  it('Office people with no stores count as Oklahoma, never Florida', () => {
    expect(rowInLocationScope(office, OK, OK)).toBe(true);
    expect(rowInLocationScope(office, FL, OK)).toBe(false);
  });
  it('supervisors count toward the stores they cover, Office home or not', () => {
    expect(rowInLocationScope(officeSup, OK, OK)).toBe(true);
    expect(rowInLocationScope(officeSup, ['3708'], OK)).toBe(false);
    expect(rowInLocationScope(multiStoreSup, ['24471'], OK)).toBe(true);
    expect(rowInLocationScope(multiStoreSup, FL, OK)).toBe(false);
  });
  it('a store person counts at their own store only; Florida stays Florida', () => {
    expect(rowScopeLocs(crew, OK)).toEqual(['3708']);
    expect(rowInLocationScope(flGm, FL, OK)).toBe(true);
    expect(rowInLocationScope(flGm, OK, OK)).toBe(false);
  });
  it('no scope keeps everyone', () => {
    expect(rowInLocationScope(office, null, OK)).toBe(true);
  });
});
