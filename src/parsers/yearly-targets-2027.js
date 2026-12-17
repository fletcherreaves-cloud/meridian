// @ts-nocheck
// Yearly targets, "2027 layout" reader (cards ...001 and ...007, 2026-12-16).
//
// The owner's yearly workbook (sheet "Table 1") stacks several header rows over the store rows:
//   metric-group titles / metric names / sub-columns ("2026 Target", "2026 YTD Results",
//   "2027 Target") / a "Maps To" band / a second names row (the one that spells out "Bonus Labor",
//   "Bonus FOB", "Bonus OEPE w/o Park - Open - 11pm").
// The old reader looked for headers such as "OEPE PACE" / "Park %" that this file no longer uses
// and took the FIRST matching column, so most lookups missed or read a 2026 column. This reader
// walks every column, keeps only the sub-column for the file's own target year, names each one by
// its header text and puts it in its own field. It never takes "first match".
//
// Pure function over an already-parsed array-of-arrays (+ optional worksheet for number formats),
// so it is testable without Supabase.
import { hmsToSec } from '../engine/people-reports.js';

// Stores that must never load from the workbook (owner: leave out 18213, closed).
export const YEARLY_EXCLUDED_STORES = ['18213'];

// [field, label] pairs. Order = display order in the preview.
export const YEARLY_FIELD_LABELS = {
  tOepePk1: 'OEPE w/o Parked 7am-9am', tOepePk2: 'OEPE w/o Parked 11am-2pm', tOepePk3: 'OEPE w/o Parked 5pm-7pm',
  tOepe: 'OEPE w/o Parked (3 peaks)', tPark: 'DT Parked % (3 peaks)', tKvst: 'KVS Times Per GC (3 peaks)',
  tKvsu: 'KVS Healthy Usage (3 peaks)', tR2p: 'R2P (3 peaks)',
  tOepeDay: 'OEPE w/o Parked (total day)', tParkDay: 'DT Parked % (total day)', tKvstDay: 'KVS Times Per GC (total day)',
  tKvsuDay: 'KVS Healthy Usage (total day)', tR2pDay: 'R2P (total day)',
  tOsat: 'Overall Satisfaction', tVoiceEAD: 'Executed As Designed', tOsatB2B: 'Overall Satisfaction B2B', t1800Contacts: '1-800 Complaints/100K GC',
  tDigAppPct: 'Digital App % of Sales', tDigAppGCRD: 'Digital App GC/R/D', tMcdGCRD: 'McDelivery GC/R/D',
  tMcdWait: 'McDelivery Wait Time (sec)', tMcdStars: 'McDelivery Star Rating',
  tCrewStaffing: 'Crew Staffing', tCrewTrainers: 'Crew Trainer Staffing', tManagers: 'GM/DM/Swing Mgr Staffing', tShiftLeaders: 'Shift Leader Staffing',
  tHeadcount: 'Total Headcount', tToShiftLeader: 'TTM Shift Manager Turnover', tToCrew090: '0-90 Day Crew Turnover', tToCrewYTD: 'YTD Crew Turnover',
  tTpph: 'TPPH', tLabor: 'Labor', tBonusLabor: 'Bonus Labor', tFOBTarget: 'FOB', tBonusFOB: 'Bonus FOB', tBonusOepe: 'Bonus OEPE w/o Park Open-11pm',
  tR2pPk1: 'R2P 7am-9am', tR2pPk2: 'R2P 11am-2pm', tR2pPk3: 'R2P 5pm-7pm',
  tKvstPk1: 'KVS 7am-9am', tKvstPk2: 'KVS 11am-2pm', tKvstPk3: 'KVS 5pm-7pm',
  tKvsuPk1: 'KVS Usage 7am-9am', tKvsuPk2: 'KVS Usage 11am-2pm', tKvsuPk3: 'KVS Usage 5pm-7pm',
  tParkPk1: 'Parked % 7am-9am', tParkPk2: 'Parked % 11am-2pm', tParkPk3: 'Parked % 5pm-7pm',
  tYearSales: 'Product Sales (year)', tYearGuests: 'Guest Counts (year)',
};

// Fields whose cell is a percentage.
export const PCT_FIELDS = new Set([
  'tPark', 'tKvsu', 'tParkDay', 'tKvsuDay', 'tOsat', 'tVoiceEAD', 'tOsatB2B', 'tDigAppPct',
  'tToShiftLeader', 'tToCrew090', 'tToCrewYTD', 'tLabor', 'tBonusLabor', 'tFOBTarget', 'tBonusFOB',
  'tKvsuPk1', 'tKvsuPk2', 'tKvsuPk3', 'tParkPk1', 'tParkPk2', 'tParkPk3',
]);

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const low = (s) => norm(s).toLowerCase();

function peakIdx(label) {
  const m = /(\d{1,2})\s*[ap]m/i.exec(label);
  if (!m) return 0;
  return { 7: 1, 11: 2, 5: 3 }[+m[1]] || 0;
}

// metric kind from a label: 'oepe' | 'r2p' | 'kvsu' | 'kvst' | 'park' | ''
function metricKind(label) {
  const l = low(label);
  if (/oepe/.test(l)) return 'oepe';
  if (/r2p/.test(l)) return 'r2p';
  if (/usage|healthy/.test(l)) return 'kvsu';
  if (/kvs/.test(l)) return 'kvst';
  if (/park/.test(l)) return 'park';
  return '';
}
const KIND_BASE = { oepe: 'Oepe', r2p: 'R2p', kvsu: 'Kvsu', kvst: 'Kvst', park: 'Park' };

// Resolve one column to a field name. ctx = 'peak' | 'combo' | 'day' | ''.
export function resolveYearlyField(label, ctx) {
  const l = low(label);
  if (!l) return null;
  if (/^bonus\b.*oepe|oepe.*\bbonus\b/.test(l)) return 'tBonusOepe';
  if (/^bonus\s+labor/.test(l)) return 'tBonusLabor';
  if (/^bonus\s+(fob|food)/.test(l)) return 'tBonusFOB';
  const kind = metricKind(l);
  if (kind && (ctx === 'peak' || ctx === 'combo' || ctx === 'day')) {
    const base = KIND_BASE[kind];
    if (ctx === 'day') return 't' + base + 'Day';
    if (ctx === 'combo') return 't' + base;
    const n = peakIdx(l);
    return n ? 't' + base + 'Pk' + n : null;
  }
  if (/overall satisfaction b2b|osat b2b/.test(l)) return 'tOsatB2B';
  if (/overall satisfaction/.test(l)) return 'tOsat';
  if (/executed as designed|execute as designed/.test(l)) return 'tVoiceEAD';
  if (/1-?800/.test(l)) return 't1800Contacts';
  if (/digital app (%|percent)/.test(l)) return 'tDigAppPct';
  if (/digital app gc/.test(l)) return 'tDigAppGCRD';
  if (/mcdelivery.*gc/.test(l)) return 'tMcdGCRD';
  if (/mcdelivery.*wait/.test(l)) return 'tMcdWait';
  if (/mcdelivery.*star/.test(l)) return 'tMcdStars';
  if (/crew trainer/.test(l)) return 'tCrewTrainers';
  if (/crew staffing/.test(l)) return 'tCrewStaffing';
  if (/shift leader (staffing|target)/.test(l)) return 'tShiftLeaders';
  if (/(gm|dm).*mgr/.test(l)) return 'tManagers';
  if (/total headcount/.test(l)) return 'tHeadcount';
  if (/shift (manager|leader) turnover/.test(l)) return 'tToShiftLeader';
  if (/0-90/.test(l)) return 'tToCrew090';
  if (/ytd crew turnover/.test(l)) return 'tToCrewYTD';
  if (l === 'tpph') return 'tTpph';
  if (l === 'labor') return 'tLabor';
  if (l === 'fob') return 'tFOBTarget';
  if (/product sales/.test(l)) return 'tYearSales';
  if (/guest counts?/.test(l)) return 'tYearGuests';
  return null;
}

function colLetter(c) { let s = ''; c += 1; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }
function cellFmt(ws, r, c) {
  const cell = ws && ws[colLetter(c) + (r + 1)];
  return cell ? String(cell.z || cell.w || '') : '';
}

const NOTE_MARK = /(?:\s*(?:\*+|†|‡|§|#|\^|\(\d+\)|[¹²³⁴⁵⁶⁷⁸⁹⁰]+))+\s*$/;

// Returns {value} | {blank:true} | {bad:true, raw}
function readNumber(v, isPct, fmt) {
  if (v == null) return { blank: true };
  if (v instanceof Date) return { bad: true, raw: 'date' };
  if (typeof v === 'number') {
    if (!isFinite(v)) return { bad: true, raw: String(v) };
    if (isPct) {
      if (/%/.test(fmt)) return { value: v };
      return { value: Math.abs(v) > 1.5 ? v / 100 : v };
    }
    return { value: v };
  }
  let s = String(v).trim();
  if (!s) return { blank: true };
  s = s.replace(NOTE_MARK, '').replace(/^[<>≤≥=\s]+/, '').replace(/[$,\s]/g, '');
  if (!s) return { blank: true };
  const hasPct = /%$/.test(s);
  const n = parseFloat(s.replace(/%$/, ''));
  if (isNaN(n) || !/^[-+]?\d*\.?\d+%?$/.test(s)) return { bad: true, raw: String(v).trim().slice(0, 40) };
  if (hasPct) return { value: n / 100 };
  if (isPct) return { value: Math.abs(n) > 1.5 ? n / 100 : n };
  return { value: n };
}

function durationSec(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.getUTCHours() * 3600 + v.getUTCMinutes() * 60 + v.getUTCSeconds();
  return hmsToSec(v);
}

// Returns null when the sheet is not the 2027-style layout (caller falls back to the old reader).
export function parseYearlyTargets2027(raw, ws) {
  if (!raw || !raw.length) return null;
  // Sub-column header row: >= 3 cells that read "<year> Target".
  let sub = -1;
  const yearRe = /^(20\d{2})\s*target$/i;
  for (let i = 0; i < Math.min(12, raw.length); i++) {
    const hits = (raw[i] || []).filter((c) => yearRe.test(norm(c))).length;
    if (hits >= 3) { sub = i; break; }
  }
  if (sub < 0) return null;
  const subRow = raw[sub] || [];
  // The target year is the file's own, never the filename's. When the file carries "Target" columns for
  // more than one year, do not guess silently: take the year with the most Target columns (ties go to the
  // later year) and report every other year so the preview can show it as a warning.
  const yearCounts = {};
  for (const c of subRow) { const m = yearRe.exec(norm(c)); if (m) yearCounts[m[1]] = (yearCounts[m[1]] || 0) + 1; }
  const year = +Object.keys(yearCounts).sort((a, b) => yearCounts[b] - yearCounts[a] || +b - +a)[0];
  const yearWarnings = Object.keys(yearCounts).filter((y) => +y !== year).sort()
    .map((y) => `The file also has ${yearCounts[y]} "${y} Target" column${yearCounts[y] === 1 ? '' : 's'}; only the ${year} Target columns (${yearCounts[year]}) were read.`);
  const locCol = subRow.findIndex((c) => /^location number$/i.test(norm(c)));
  if (locCol < 0) return null;
  // Second names row: first row below the sub row whose store-number header repeats.
  let namesRow = -1;
  for (let i = sub + 1; i <= sub + 6 && i < raw.length; i++) {
    if (low((raw[i] || [])[locCol]) === 'location number') { namesRow = i; break; }
  }
  const metricRow = sub > 0 ? raw[sub - 1] || [] : [];
  const groupRow = sub > 1 ? raw[sub - 2] || [] : [];
  const names = namesRow >= 0 ? raw[namesRow] : [];
  const width = Math.max(subRow.length, names.length, metricRow.length, groupRow.length);

  const columns = []; // {col, field, label}
  const unmapped = [];
  let group = '';
  for (let c = 0; c < width; c++) {
    if (norm(groupRow[c])) group = norm(groupRow[c]);
    const subTxt = norm(subRow[c]);
    const nameTxt = norm(names[c]);
    const isTarget = subTxt && yearRe.test(subTxt) && +yearRe.exec(subTxt)[1] === year;
    // A target column with no sub-header of its own (the single "Bonus ..." column).
    const isBlankBonus = !subTxt && /^bonus\b/i.test(nameTxt);
    if (!isTarget && !isBlankBonus) continue;
    const ctx = /combination of peaks/i.test(group) ? 'combo' : /total day/i.test(group) ? 'day' : /peak periods/i.test(group) ? 'peak' : '';
    let field = resolveYearlyField(nameTxt, ctx);
    if (!field) field = resolveYearlyField(norm(metricRow[c]), ctx);
    if (!field) { unmapped.push(nameTxt || norm(metricRow[c]) || ('column ' + (c + 1))); continue; }
    if (columns.some((x) => x.field === field)) { unmapped.push((nameTxt || field) + ' (duplicate of ' + YEARLY_FIELD_LABELS[field] + ')'); continue; }
    columns.push({ col: c, field, label: YEARLY_FIELD_LABELS[field] || field });
  }

  const targets = {};
  const skipped = [];
  const excluded = [];
  const storeLocs = [];
  for (let i = sub + 1; i < raw.length; i++) {
    const r = raw[i];
    if (!r) continue;
    if (i === namesRow) continue;
    const rawLoc = r[locCol];
    // Store rows only: a bare store number. Roll-ups (organization / owner / patch) carry text here.
    if (rawLoc == null || !/^\d{4,6}$/.test(String(rawLoc).trim())) continue;
    const loc = String(rawLoc).trim();
    if (YEARLY_EXCLUDED_STORES.includes(loc)) { excluded.push(loc); continue; }
    storeLocs.push(loc);
    const t = {};
    for (const { col, field, label } of columns) {
      let cell = r[col];
      let readCol = col;
      if (field === 'tMcdWait') {
        // The target cell is a bare "<"; the duration sits one column right, under no header.
        let sec = durationSec(typeof cell === 'string' && /^[<>\s]*$/.test(cell) ? null : cell);
        if (sec == null && col + 1 < width + 2 && !norm(subRow[col + 1]) && !norm(names[col + 1])) { sec = durationSec(r[col + 1]); readCol = col + 1; }
        if (sec == null || !isFinite(sec)) {
          const txt = r[col + 1] != null ? r[col + 1] : cell;
          skipped.push({ loc, field, label, reason: txt == null || norm(txt) === '' || /^[<>\s]*$/.test(String(txt)) ? 'blank' : 'not a number', raw: null });
        } else t[field] = sec;
        continue;
      }
      const res = readNumber(cell, PCT_FIELDS.has(field), cellFmt(ws, i, readCol));
      if (res.value != null) t[field] = res.value;
      else skipped.push({ loc, field, label, reason: res.blank ? 'blank' : 'not a number', raw: res.raw || null });
    }
    targets[loc] = t;
  }
  return { year, yearWarnings, targets, columns, skipped, excluded, unmapped, storeLocs };
}
