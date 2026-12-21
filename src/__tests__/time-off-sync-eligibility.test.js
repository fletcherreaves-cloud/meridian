// @vitest-environment happy-dom
// @ts-nocheck
// Time Off > Sync Exceptions, benefit-eligibility events (owner ask, 2026-12-21: "List them and make
// it clear when they were added to a benefit eligible role. Could do the same for when someone is
// already in a benefit eligible role being promoted to another benefit eligible role."), plus new
// entries now checked against other active LifeLenz roster rows in suggestSyncMatch().
// All people, ids and emails below are invented fixtures.
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

vi.mock('../lib/supabase.js', () => ({
  loadCustomLocationGroups: async () => [],
  supabase: null,
}));

import {
  suggestSyncMatch, benefitEligibilityEvents, benefitEligibilityChangeRows, indexEligibilityEvents,
  eligibilityNotesForRow, describeEligibilityEvent, fmtEligibilityDate,
} from '../engine/time-off.js';
import { isBenefitEligibleJobCode, GRANT_TABLE_BY_JOB_CODE, jobCodeTableFromTiers } from '../engine/time-off-grants.js';
import { AdminSyncTab } from '../views/time-off.js';

// Codes used below, against the hardcoded benefit guide: 00650 Crew Person, 00648 Crew Trainer (not
// eligible); 00647 Cert. Swing Mgr., 00846 Salaried AM, 00641 General Manager (eligible).
const titleChange = (over = {}) => ({
  id: over.id ?? 1, loc: '0003708', personKey: 'E300', employeeName: 'Pell Marrow', changeType: 'job_title_change',
  priorJobTitle: '00650', jobTitle: '00647', newStatus: 'Active', effectiveDate: '2026-12-03', detectedAt: '2026-12-03T11:00:00Z', ...over,
});
const firstSeen = (over = {}) => ({
  id: over.id ?? 2, loc: '0003708', personKey: 'E400', employeeName: 'Ysolde Brack', changeType: 'first_seen',
  priorJobTitle: null, jobTitle: '00846', newStatus: 'Active', effectiveDate: '2026-12-10', detectedAt: '2026-12-10T11:00:00Z', ...over,
});

describe('isBenefitEligibleJobCode -- the Eligibility Worksheet\'s definition', () => {
  it('a code in the benefit guide is eligible; crew, maintenance and blanks are not', () => {
    expect(isBenefitEligibleJobCode('00647')).toBe(true);
    expect(isBenefitEligibleJobCode('00641')).toBe(true);
    expect(isBenefitEligibleJobCode('00650')).toBe(false);
    expect(isBenefitEligibleJobCode('00671')).toBe(false);
    expect(isBenefitEligibleJobCode('')).toBe(false);
    expect(isBenefitEligibleJobCode(null)).toBe(false);
  });
  it('follows the live admin-managed tiers when the caller passes them', () => {
    const table = jobCodeTableFromTiers([{ label: 'Crew Lead (test tier)', jobTitleCodes: ['00648'], vacationSchedule: [], ptoDaysPerYear: 1 }]);
    expect(isBenefitEligibleJobCode('00648', table)).toBe(true);
    expect(isBenefitEligibleJobCode('00647', table)).toBe(false);
  });
});

describe('benefitEligibilityEvents', () => {
  it('not eligible -> eligible is "became eligible", with from and to codes and the date', () => {
    const [ev] = benefitEligibilityEvents([titleChange()]);
    expect(ev).toMatchObject({ kind: 'became_eligible', source: 'job_title_change', fromCode: '00650', toCode: '00647', date: '2026-12-03', loc: '3708', personKey: 'E300' });
    const d = describeEligibilityEvent(ev, { currentYear: 2026 });
    expect(d.pill).toBe('Became eligible Dec 3');
    expect(d.fromTo).toBe('Crew Person → Cert. Swing Mgr.');
    expect(d.tone).toBe('good');
  });

  it('eligible -> a different eligible role is its own kind, with from and to', () => {
    const [ev] = benefitEligibilityEvents([titleChange({ priorJobTitle: '00647', jobTitle: '00846', effectiveDate: '2026-11-18' })]);
    expect(ev.kind).toBe('eligible_to_eligible');
    const d = describeEligibilityEvent(ev, { currentYear: 2026 });
    expect(d.pill).toBe('Moved between eligible roles Nov 18');
    expect(d.fromTo).toBe('Cert. Swing Mgr. → Department Manager II');
  });

  it('non-eligible -> non-eligible, eligible -> non-eligible and status-only events are ignored', () => {
    expect(benefitEligibilityEvents([
      titleChange({ priorJobTitle: '00648', jobTitle: '00650' }),
      titleChange({ priorJobTitle: '00647', jobTitle: '00650' }),
      { id: 9, loc: '3708', personKey: 'E300', changeType: 'status_change', priorStatus: 'Terminated', newStatus: 'Active', jobTitle: '00647', effectiveDate: '2026-12-04' },
      firstSeen({ jobTitle: '00650' }),
    ])).toEqual([]);
  });

  it('a person new to LifeLenz whose first title is eligible "became eligible", from "New to LifeLenz"', () => {
    const [ev] = benefitEligibilityEvents([firstSeen()]);
    expect(ev).toMatchObject({ kind: 'became_eligible', source: 'first_seen', fromCode: null, toCode: '00846' });
    const d = describeEligibilityEvent(ev, { currentYear: 2026 });
    expect(d.pill).toBe('Became eligible Dec 10');
    expect(d.fromTo).toBe('New to LifeLenz → Department Manager II');
  });

  it('a missing date says "date unknown", never a guessed day', () => {
    const [ev] = benefitEligibilityEvents([titleChange({ effectiveDate: null })]);
    expect(ev.date).toBeNull();
    expect(describeEligibilityEvent(ev).pill).toBe('Became eligible, date unknown');
  });

  it('a title change whose old code was not loaded is not guessed into either kind', () => {
    const [ev] = benefitEligibilityEvents([titleChange({ priorJobTitle: undefined })]);
    expect(ev.kind).toBe('eligible_unknown_from');
    const d = describeEligibilityEvent(ev, { currentYear: 2026 });
    expect(d.pill).toBe('Eligible title change Dec 3');
    expect(d.fromTo).toBe('Previous title unknown → Cert. Swing Mgr.');
  });

  it('a date from another year carries the year', () => {
    expect(fmtEligibilityDate('2027-01-05', 2026)).toBe('Jan 5, 2027');
    expect(fmtEligibilityDate('2026-01-05', 2026)).toBe('Jan 5');
    expect(fmtEligibilityDate(null, 2026)).toBeNull();
  });
});

describe('eligibility notes per row and the change list', () => {
  const rosterRow = (over = {}) => ({ key: 'person:E300', personId: null, personKey: 'E300', lifelenzPersonKey: 'E300', name: 'Pell Marrow', loc: '3708', jobTitleCode: '00647', lifelenzStatus: 'Active', provenance: 'lifelenz', ...over });

  it('a listed person in an eligible role with no event on file gets "Eligible role, date unknown"', () => {
    const notes = eligibilityNotesForRow(rosterRow({ key: 'person:E500', personKey: 'E500', lifelenzPersonKey: 'E500', name: 'Quill Osgard' }), indexEligibilityEvents([]));
    expect(notes).toHaveLength(1);
    expect(describeEligibilityEvent(notes[0]).pill).toBe('Eligible role, date unknown');
    expect(describeEligibilityEvent(notes[0]).fromTo).toBe('Cert. Swing Mgr.');
    // Not in an eligible role -> nothing.
    expect(eligibilityNotesForRow(rosterRow({ jobTitleCode: '00739', personKey: 'E501', lifelenzPersonKey: 'E501' }), indexEligibilityEvents([]))).toEqual([]);
  });

  it('events match a row by LifeLenz key, else by store and name', () => {
    const idx = indexEligibilityEvents(benefitEligibilityEvents([titleChange({ personKey: 'name:pell marrow' })]));
    expect(eligibilityNotesForRow(rosterRow({ personKey: 'E999', lifelenzPersonKey: 'E999' }), idx)[0].kind).toBe('became_eligible');
  });

  it('lists people with logins too, newest first, and leaves LifeLenz-terminated rows out', () => {
    const roster = [
      rosterRow(),
      rosterRow({ key: 'profile:acct-7', personId: 'acct-7', personKey: 'E600', lifelenzPersonKey: 'E600', name: 'Hale Wenrick', jobTitleCode: '00846', provenance: 'both' }),
      rosterRow({ key: 'person:E700', personKey: 'E700', lifelenzPersonKey: 'E700', name: 'Gone Person', lifelenzStatus: 'Terminated' }),
    ];
    const changes = [
      titleChange(),
      titleChange({ id: 3, personKey: 'E600', employeeName: 'Hale Wenrick', priorJobTitle: '00647', jobTitle: '00846', effectiveDate: '2026-12-15' }),
      titleChange({ id: 4, personKey: 'E700', employeeName: 'Gone Person' }),
    ];
    const rows = benefitEligibilityChangeRows({ roster, statusChanges: changes, jobCodeTable: GRANT_TABLE_BY_JOB_CODE });
    expect(rows.map(r => r.row.name)).toEqual(['Hale Wenrick', 'Pell Marrow']);
    expect(rows[0].events[0].kind).toBe('eligible_to_eligible');
  });
});

describe('suggestSyncMatch -- new entries are checked against other active LifeLenz rows', () => {
  const newEntry = (over = {}) => ({ key: 'person:E100', personId: null, personKey: 'E100', lifelenzPersonKey: 'E100', name: 'Testa Quillon', loc: '3708', email: null, preferredEmail: null, provenance: 'lifelenz', ...over });

  it('the same LifeLenz id active at another store is suggested', () => {
    const r = suggestSyncMatch(newEntry(), { lifelenzRoster: [
      { loc: '0003708', personKey: 'E100', fullName: 'Testa Quillon', status: 'Active' }, // its own row
      { loc: '0005183', personKey: 'E100', fullName: 'Testa Quillon', status: 'Active' },
    ] });
    expect(r.signal).toBe('lifelenz_id');
    expect(r.match).toMatchObject({ source: 'lifelenz', loc: '5183' });
  });

  it('the same name under a different LifeLenz row at the same store is suggested', () => {
    const r = suggestSyncMatch(newEntry(), { lifelenzRoster: [{ loc: '3708', personKey: 'E101', fullName: 'Testá  QUILLON', status: 'Active' }] });
    expect(r.signal).toBe('name_same_store');
    expect(r.reason).toBe('Same name at the same store (store 3708) as an active LifeLenz record');
  });

  it('never the entry\'s own row, even under a synthetic name: key', () => {
    const r = suggestSyncMatch(newEntry({ personKey: 'name:testa quillon', lifelenzPersonKey: 'name:testa quillon' }),
      { lifelenzRoster: [{ loc: '0003708', personKey: 'name:testa quillon', fullName: 'Testa Quillon', status: 'Active' }] });
    expect(r.match).toBeNull();
  });

  it('inactive LifeLenz rows and partial names are not offered', () => {
    const r = suggestSyncMatch(newEntry(), { lifelenzRoster: [
      { loc: '3708', personKey: 'E102', fullName: 'Testa Quillon', status: 'Terminated' },
      { loc: '3708', personKey: 'E103', fullName: 'Testa Quillonberg', status: 'Active' },
    ] });
    expect(r.match).toBeNull();
  });

  it('a login still outranks a LifeLenz row at the same signal', () => {
    const r = suggestSyncMatch(newEntry(), {
      profiles: [{ id: 'p9', name: 'Testa Quillon', email: 'tq@example-mail.test', accessible_locs: ['3708'] }],
      lifelenzRoster: [{ loc: '3708', personKey: 'E104', fullName: 'Testa Quillon', status: 'Active' }],
    });
    expect(r.match.source).toBe('profile');
    expect(r.alsoMatches).toBe(1);
  });
});

describe('AdminSyncTab -- eligibility pills and the change list', () => {
  async function mount(el) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(el); });
    return { container };
  }

  it('shows the pills with from/to titles, lists eligible-to-eligible logins, filters, and adds no write buttons', async () => {
    const yr = new Date().getFullYear();
    const roster = [
      // New in LifeLenz as a Salaried AM -> listed as new, with a "Became eligible" pill.
      { key: 'person:E400', personId: null, personKey: 'E400', lifelenzPersonKey: 'E400', name: 'Ysolde Brack', loc: '3708', jobTitleCode: '00846', lifelenzStatus: 'Active', provenance: 'lifelenz' },
      // Has a login, moved Swing Manager -> Salaried AM: not a sync exception, but in the change list.
      { key: 'profile:acct-7', personId: 'acct-7', personKey: 'E600', lifelenzPersonKey: 'E600', name: 'Hale Wenrick', loc: '3708', jobTitleCode: '00846', lifelenzStatus: 'Active', provenance: 'both' },
    ];
    const statusChanges = [
      firstSeen({ effectiveDate: `${yr}-12-10` }),
      titleChange({ id: 3, personKey: 'E600', employeeName: 'Hale Wenrick', priorJobTitle: '00647', jobTitle: '00846', effectiveDate: `${yr}-11-18` }),
    ];
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], statusChanges, onChanged: vi.fn(), profiles: [], pendingInvites: [],
    }));
    const text = container.textContent;
    expect(text).toContain('Moved into or between benefit-eligible roles');
    expect(text).toContain('Became eligible Dec 10');
    expect(text).toContain('New to LifeLenz → Department Manager II');
    expect(text).toContain('Moved between eligible roles Nov 18');
    expect(text).toContain('Cert. Swing Mgr. → Department Manager II');
    // The new entry carries its pill in the "Why they're listed" cell too.
    const kinds = [...container.querySelectorAll('[data-elig-kind]')].map(n => n.getAttribute('data-elig-kind'));
    expect(kinds.filter(k => k === 'became_eligible').length).toBe(2); // exception row + change list
    expect(kinds.filter(k => k === 'eligible_to_eligible').length).toBe(1);
    const listRows = () => [...container.querySelectorAll('[data-elig-row]')].map(n => n.getAttribute('data-elig-row'));
    expect(listRows()).toEqual(['person:E400', 'profile:acct-7']);
    expect(text).toContain('Has a login');
    expect(text).toContain('No login yet');

    const filterBtn = [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('Eligible to eligible'));
    await act(async () => { filterBtn.click(); });
    expect(listRows()).toEqual(['profile:acct-7']);

    // Read-only: no grant/apply button came with it.
    const labels = [...container.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(labels.filter(t => /grant|apply/i.test(t))).toEqual([]);
  });

  it('a listed person with no change history shows "Eligible role, date unknown"', async () => {
    const roster = [{ key: 'person:E500', personId: null, personKey: 'E500', lifelenzPersonKey: 'E500', name: 'Quill Osgard', loc: '3708', jobTitleCode: '00647', lifelenzStatus: 'Active', provenance: 'lifelenz' }];
    const { container } = await mount(React.createElement(AdminSyncTab, {
      roster, accountStatus: [], dismissals: [], statusChanges: null, onChanged: vi.fn(),
    }));
    expect(container.textContent).toContain('Eligible role, date unknown');
    expect(container.querySelector('[data-elig-kind="eligible_unknown_date"]')).not.toBeNull();
  });
});
