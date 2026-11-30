// @ts-nocheck
// Real backlog file caught this (11 "Operations Report" uploads stuck in pending_reports since
// 2026-07, most recent "...2026-11-25 to 2026-11-28.xlsx", downloaded + inspected directly):
// QSRSoft's "Operations Report" Service/Controls sheets use a TWO-ROW header -- row 0 carries
// sparse group labels ("Drive Thru", "T-Red Before", each spanning several blank sub-columns),
// and the specific field names ("OEPE W/O Parked", "T-Red Before Pct") live on the row directly
// below. autoHdrRow finds row 0 (it's the row containing "Loc"), so parseOpsData/parseCtrlData's
// fc()/findCol() lookups ran against the sparse group-label row and silently returned -1 (-> 0)
// for every field whose real name wasn't ALSO the group label. Measured against the real file:
// parseOpsData returned oepe/park/kvst/kvsu/r2p = 0 for every one of 108 real rows; parseCtrlData
// returned 0 for cashOS*/tRed*/posOver*/promo*/disc*/cashRef*/cashlessRef*/empMeal/mgrMeal (any
// field that is a SPLIT sub-column of a group) while fields that happen to BE their own group
// label (drawerOpens, tpph, spph, avgRate, crewHrs, actHrs, depositAmt, actVsNeed, otHrs/otD since
// "OT" is the group) read correctly -- a silent partial-zero, not an obvious all-or-nothing break.
// Fixed by mergeSubHeaderRow(): merge the group-label row with the row below it (preferring the
// more specific sub-header name, falling back to the group label only where the sub-header cell
// is blank), detected by checking the row below isn't real data (its loc-column cell isn't a
// valid store number) -- so the legacy single-row-header OpsData/ControlsData sheets, where the
// row below the header IS real data, are untouched.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseOpsData, parseCtrlData, opsReportIsDaily, ensureParsersXLSXReady } from '../parsers/index.js';

await ensureParsersXLSXReady();

function wbFromSheets(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
  }
  return wb;
}

// Real two-row header shape, columns trimmed to the ones parseOpsData/parseCtrlData read.
const SERVICE_GROUP_ROW = ['Loc', 'Date', 'Drive Thru', '', 'Parked Cars', '', 'KVS Prep Time', '', 'Expeditor Time'];
const SERVICE_SUB_ROW   = ['', '', 'Avg CTP', 'OEPE W/O Parked', 'DT Parked Count', 'DT Parked %', 'KVS Time Per GC', 'KVS Healthy Usage', 'R2P'];
const SERVICE_DATA_ROW  = ['3708', 46351, 97, 145, 169, 0.1821, 54, 0.5, 158];

const CTRL_GROUP_ROW = ['Loc', 'Date', 'OT', '', 'Drawer Opens', 'Over/Short', '', 'T-Red Before', '', '', '', 'Act vs Need', 'TPPH', 'Crew Labor Hours'];
const CTRL_SUB_ROW   = ['', '', 'OT Hrs', 'OT $', '', 'Cash Over/Short', 'Cash Over/Short %', 'T-Red Before Cnt', 'T-Red Before Amt', 'T-Red Before Avg', 'T-Red Before Pct', '', '', ''];
const CTRL_DATA_ROW  = ['3708', 46351, 0, 0, 10, 0.81, 0.0001, 297, 841.94, 2.83, 0.0614, -10.85, 6.23, 188.65];

describe('parseOpsData — two-row header (Service sheet)', () => {
  const wb = wbFromSheets([['Service 2026-11-25', [SERVICE_GROUP_ROW, SERVICE_SUB_ROW, SERVICE_DATA_ROW]]]);
  const rows = parseOpsData(wb);

  it('parses exactly one real data row (the sub-header row is not mistaken for data)', () => {
    expect(rows.length).toBe(1);
  });

  it('reads oepe/park/kvst/kvsu/r2p from the sub-header row, not 0', () => {
    expect(rows[0].oepe).toBe(145);
    expect(rows[0].park).toBeCloseTo(0.1821, 4);
    expect(rows[0].kvst).toBe(54);
    expect(rows[0].kvsu).toBeCloseTo(0.5, 4);
    expect(rows[0].r2p).toBe(158);
  });

  it('still reads loc/date from the group-label row', () => {
    expect(rows[0].loc).toBe('3708');
    expect(rows[0].date.getUTCFullYear()).toBe(2026);
  });
});

describe('opsReportIsDaily — two-row header', () => {
  it('still detects the real Business Date column (group row already has "Date")', () => {
    const wb = wbFromSheets([
      ['Sales 2026-11-25', [SERVICE_GROUP_ROW, SERVICE_SUB_ROW, SERVICE_DATA_ROW]],
      ['Service 2026-11-25', [SERVICE_GROUP_ROW, SERVICE_SUB_ROW, SERVICE_DATA_ROW]],
    ]);
    expect(opsReportIsDaily(wb)).toBe(true);
  });
});

describe('parseCtrlData — two-row header (Controls sheet)', () => {
  const wb = wbFromSheets([['Controls 2026-11-25', [CTRL_GROUP_ROW, CTRL_SUB_ROW, CTRL_DATA_ROW]]]);
  const rows = parseCtrlData(wb);

  it('parses exactly one real data row', () => {
    expect(rows.length).toBe(1);
  });

  it('reads split sub-columns (cashOS*, tRedB*) from the sub-header row, not 0', () => {
    expect(rows[0].cashOSAmt).toBeCloseTo(0.81, 2);
    expect(rows[0].cashOSPct).toBeCloseTo(0.0001, 4);
    expect(rows[0].tRedBCnt).toBe(297);
    expect(rows[0].tRedBPct).toBeCloseTo(0.0614, 4);
  });

  it('still reads single-column groups (their own group label) correctly', () => {
    expect(rows[0].actVsNeed).toBeCloseTo(-10.85, 2);
    expect(rows[0].tpph).toBeCloseTo(6.23, 2);
    expect(rows[0].crewHrs).toBeCloseTo(188.65, 2);
  });
});

describe('legacy single-row header (OpsData/ControlsData) — no regression', () => {
  it('parseOpsData: the row below the header is real data, not merged as a sub-header', () => {
    const HEADER = ['Loc', 'Business Date', 'OEPE W/O Parked', 'DT Parked %', 'KVS Time Per GC', 'KVS Healthy Usage', 'R2P'];
    const ROW1 = ['3708', '2026-11-25', 120, 0.15, 50, 0.6, 140];
    const ROW2 = ['3708', '2026-11-26', 110, 0.12, 48, 0.55, 150];
    const wb = wbFromSheets([['OpsData', [HEADER, ROW1, ROW2]]]);
    const rows = parseOpsData(wb);
    expect(rows.length).toBe(2);
    expect(rows[0].oepe).toBe(120);
    expect(rows[1].oepe).toBe(110);
  });

  it('parseCtrlData: same — single header row, first data row untouched', () => {
    const HEADER = ['Loc', 'Business Date', 'Cash Over/Short %', 'T-Red Before Pct', 'TPPH'];
    const ROW1 = ['3708', '2026-11-25', 0.0002, 0.05, 6.1];
    const wb = wbFromSheets([['ControlsData', [HEADER, ROW1]]]);
    const rows = parseCtrlData(wb);
    expect(rows.length).toBe(1);
    expect(rows[0].cashOSPct).toBeCloseTo(0.0002, 4);
    expect(rows[0].tRedBPct).toBeCloseTo(0.05, 4);
    expect(rows[0].tpph).toBeCloseTo(6.1, 2);
  });
});
