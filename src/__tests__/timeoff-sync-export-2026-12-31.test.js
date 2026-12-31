// @vitest-environment happy-dom
// @ts-nocheck
// Sync Exceptions print/export plus one row per person (owner ask, 2026-12-31). Everyone below is invented.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const csv = vi.fn(), pdf = vi.fn().mockResolvedValue(undefined), print = vi.fn();
vi.mock('../lib/supabase.js', () => ({ loadCustomLocationGroups: async () => [], supabase: null }));
vi.mock('../utils/report-export.js', async (orig) => ({ ...(await orig()),
  exportReportCSV: (...a) => csv(...a), exportReportPDF: (...a) => pdf(...a), printReportHTML: (...a) => print(...a) }));

import { buildEligibleRoster, detectSyncExceptions, benefitEligibilityChangeRows } from '../engine/time-off.js';
const { AdminSyncTab } = await import('../views/time-off.js');

const LL = (personKey, fullName, loc, jobTitleCode = '00647') => ({ loc, personKey, fullName, jobTitleCode, status: 'Active' });
const seen = (id, personKey, employeeName, loc, date, jobTitle = '00647') => ({ id, loc, personKey, employeeName, jobTitle,
  changeType: 'first_seen', priorStatus: null, newStatus: 'Active', effectiveDate: date, detectedAt: `${date}T12:00:00Z` });
const login = (id, name, email, locs) => ({ id, name, email, role: 'manager', accessible_locs: locs });

// Tarn has a login (same email, no store on the login). Orla has a login (same LifeLenz record, other email).
// The Ivo with a login is a different person from the Ivo at the other store. Wren is really new.
const lifelenzRoster = [LL('E1', 'Tarn Oakes', '0003708'), LL('E2', 'Orla Finch', '0006972'), LL('E3', 'Ivo Marsh', '0005183'),
  LL('E4', 'Ivo Marsh', '0010422'), LL('E5', 'Wren Holt', '0010422')];
const lifelenzContact = [{ personKey: 'E1', email: 'tarn@example-mail.test' }, { personKey: 'E2', email: 'orla.old@example-mail.test' },
  { personKey: 'E3', email: 'ivo.new@example-mail.test' }];
const profiles = [login('p1', 'Tarn Oakes', 'Tarn@example-mail.test', null), login('p2', 'Orla Finch', 'orla@example-mail.test', ['6972']),
  login('p3', 'Ivo Marsh', 'ivo@example-mail.test', ['10422'])];
const statusChanges = [seen(1, 'E1', 'Tarn Oakes', '0003708', '2026-12-16'), seen(2, 'E1', 'Tarn Oakes', '0003708', '2026-12-17'),
  seen(3, 'E1', 'Tarn Oakes', '0003708', '2026-12-18'), seen(4, 'E2', 'Orla Finch', '0006972', '2026-12-20'),
  seen(5, 'E3', 'Ivo Marsh', '0005183', '2026-12-21'), seen(6, 'E5', 'Wren Holt', '0010422', '2026-12-22')];
const roster = buildEligibleRoster({ profiles, lifelenzRoster, lifelenzContact });

describe('Sync Exceptions lists a person once', () => {
  it('someone with a login is not offered as new; a namesake and a real new hire still are', () => {
    const r = detectSyncExceptions({ roster, statusChanges });
    expect(r.newOrEligible.map(x => `${x.name} ${x.loc}`)).toEqual(['Wren Holt 10422', 'Ivo Marsh 5183']);
    expect(r.hasLoginCount).toBe(3); // Tarn, Orla, and the Ivo whose login is at that store
    expect(r.baselineCount).toBe(0);
  });
  it('a login that has left LifeLenz is still flagged', () => {
    const left = buildEligibleRoster({ profiles, lifelenzRoster: [{ ...lifelenzRoster[0], status: 'Terminated' }], lifelenzContact });
    expect(detectSyncExceptions({ roster: left, statusChanges: [] }).flaggedInactive.map(x => x.name)).toEqual(['Tarn Oakes']);
  });
  it('role changes: one row per person, the login row, and a repeated change shows once with its first date', () => {
    const rows = benefitEligibilityChangeRows({ roster, statusChanges });
    const tarn = rows.filter(r => r.row.name === 'Tarn Oakes');
    expect(tarn).toHaveLength(1);
    expect(tarn[0].row.personId).toBe('p1');
    expect(tarn[0].events.map(e => e.date)).toEqual(['2026-12-16']);
    expect(rows.filter(r => r.row.name === 'Orla Finch')).toHaveLength(1);
  });
});

describe('Sync Exceptions print and export', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  async function mount(props) {
    const c = document.createElement('div'); document.body.appendChild(c);
    await act(async () => { createRoot(c).render(React.createElement(AdminSyncTab, { accountStatus: [], dismissals: [], onChanged: vi.fn(), ...props })); });
    return c;
  }
  const click = (c, id) => act(async () => { c.querySelector(`[data-sync-export="${id}"]`).click(); });

  it('Print, CSV and PDF all carry the people and changes on screen', async () => {
    const c = await mount({ roster, statusChanges, profiles, lifelenzRoster });
    expect(c.querySelector('[data-sync-explainer]').textContent).toContain('What this list means');
    await click(c, 'csv'); await click(c, 'print'); await click(c, 'pdf');
    const t = csv.mock.calls[0][0];
    expect(t.rows.every(r => r.length === t.headers.length)).toBe(true);
    expect(t.rows.filter(r => r[0] === 'New, no login').map(r => r[1])).toEqual(['Wren Holt', 'Ivo Marsh']);
    expect(t.rows.filter(r => r[1] === 'Tarn Oakes')).toEqual([['Role change (information only)', 'Tarn Oakes', 'District/patch', expect.stringContaining('Became eligible Dec 16'), '', 'Yes']]);
    expect(print.mock.calls[0][0].rows).toEqual(t.rows);
    expect(pdf.mock.calls[0][0].rows).toEqual(t.rows);
    expect(JSON.stringify(t.rows)).not.toContain('→'); // the PDF font cannot draw it
    expect(t.rows.at(-1)[0]).toBe('Note');
    expect(print.mock.calls[0][0].subtitle).toContain('2 to review');
  });
  it('with nothing listed the buttons are off', async () => {
    const c = await mount({ roster: [], statusChanges: [] });
    expect([...c.querySelectorAll('[data-sync-export]')].every(b => b.disabled)).toBe(true);
  });
});
