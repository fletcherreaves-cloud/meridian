// @ts-nocheck
// ── Bulk Import: Time Off staging sheet review (owner ask, 2026-12-19) ───────────────────────────
// "build the staging import with LifeLenz email default". Shown by BulkImportTool (bulk-import.js) when the
// pasted/uploaded CSV is the owner's 14-column staging layout. Everything on screen is a DRY RUN computed by
// engine/timeoff-staging.js's buildStagingPreview; nothing is written until the admin presses "Stage", and
// Stage writes only pending_invites + time_off_staged_approvers for rows whose status is ready. It never
// sends an invite -- sending stays in Bulk Import's Step 3. "Apply approver routing" is a separate, explicit
// action with its own preview. See memory/plan-timeoff-staging-import-2026-12-19.md.
import * as React from 'react';
import {
  supabase, loadLifelenzEmployeeRoster, loadLifelenzEmployeeContact, loadTimeOffApprovalRouting, saveTimeOffApprovalRoutingRow,
  loadTimeOffBenefitTiers, loadTimeOffPolicies, loadLifelenzHireDates,
} from '../lib/supabase.js';
import { jobCodeTableFromTiers, roleTableFromTiers, GRANT_TABLE_BY_JOB_CODE } from '../engine/time-off-grants.js';
import { probeStagingSchema, writeStagingPlan, loadStagedApprovers, loadProfilesForRouting } from '../lib/timeoff-staging-io.js';
import { parseStagingSheet, buildStagingPreview, planApproverRouting, STAGING_GRANT_YEAR } from '../engine/timeoff-staging.js';
import { DEFAULT_ROLES } from '../engine/permissions.js';
import { StatusPill, Eyebrow, PageTitle, SegmentedPills } from '../components/PersonBadge.js';
import { STORE_NAMES, INV_ORG_COORDS, activeStoreLocs, supervisorGroups, omGroups, doGroups, operatorGroups } from '../constants.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const { useState, useEffect, useMemo, useCallback } = React;

const EDITS_KEY = 'mf_bulk_import_staging_edits_v1';
function loadEdits() { try { return JSON.parse(localStorage.getItem(EDITS_KEY) || '{}') || {}; } catch { return {}; } }
function saveEdits(e) { try { localStorage.setItem(EDITS_KEY, JSON.stringify(e)); } catch {} }
export function clearStagingEdits() { try { localStorage.removeItem(EDITS_KEY); } catch {} }

const roleLabel = id => DEFAULT_ROLES.find(r => r.id === id)?.label || id || '--';
const small = { fontSize: 11, color: 'var(--text3)' };
const lab = { fontSize: 9.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em' };
const inputSt = { padding: '5px 7px', borderRadius: 6, border: '.5px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text)', fontSize: 11.5 };
const MODE_LABEL = { new: 'New invite', update: 'Updates a staged invite', account: 'Has an account', consumed: 'Invite already used' };
const INVITE_RESULT = { inserted: 'Staged', updated: 'Staged (updated)', consumed: 'Invite already used -- left alone', not_staged: 'Approvers only' };

function StagingRow({ row, setEdit, result }) {
  const e = row.e || {};
  const tone = row.status === 'ready' ? 'good' : row.status === 'skipped' ? 'muted' : 'warn';
  const roleOptions = [...row.roleSuggestions, ...DEFAULT_ROLES.map(r => r.id).filter(id => !row.roleSuggestions.includes(id))];
  const pick = row.emailPick;
  const llEmail = row.ll && (row.ll.status === 'match' || row.ll.status === 'job_code') ? row.ll.email : null;
  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 10, padding: 10, background: 'var(--surf2)', display: 'flex', flexDirection: 'column', gap: 8 } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      span({ style: { fontWeight: 700, fontSize: 13 } }, row.name || '(no name)'),
      span({ style: small }, `row ${row.rowNum}`),
      h(StatusPill, { label: row.status === 'ready' ? 'Ready' : row.status === 'skipped' ? 'Skipped' : 'Needs attention', tone }),
      row.status !== 'skipped' && h(StatusPill, { label: MODE_LABEL[row.mode] || row.mode, tone: 'muted' }),
      result && h(StatusPill, { label: result.error ? 'Error' : INVITE_RESULT[result.invite] || 'Done', tone: result.error ? 'crit' : 'good' }),
      h('label', { style: { marginLeft: 'auto', fontSize: 11, display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: !!e.skip, onChange: ev => setEdit({ skip: ev.target.checked }) }), 'Skip row')),
    row.status !== 'skipped' && div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 } },
      div(null, div({ style: lab }, 'Role'),
        h('select', { value: row.role || '', onChange: ev => setEdit({ roleId: ev.target.value || undefined }), style: { ...inputSt, width: '100%' } },
          h('option', { value: '' }, row.roleRaw ? `Pick a role for "${row.roleRaw}"` : 'Pick a role'),
          roleOptions.map(id => h('option', { key: id, value: id }, (row.roleSuggestions.includes(id) ? 'Suggested: ' : '') + roleLabel(id)))),
        row.roleRaw && span({ style: small }, `Sheet: ${row.roleRaw}`)),
      div(null, div({ style: lab }, 'Stores'), div({ style: { fontSize: 11.5 } }, row.stores?.label || '--'), row.storesRaw && span({ style: small }, `Sheet: ${row.storesRaw}`)),
      div(null, div({ style: lab }, 'Home store'), div({ style: { fontSize: 11.5 } }, row.homeLoc ? `${STORE_NAMES[row.homeLoc] || row.homeLoc} (${row.homeLoc})` : '--')),
      div(null, div({ style: lab }, 'Access'), div({ style: { fontSize: 11.5 } },
        row.access?.error ? '--' : (row.access.accessType === 'timeoff_only' ? 'Time Off only' : 'Full access') +
          (row.access.superAdmin ? ' + Time Off super admin' : row.access.grantAdmin ? ' + Time Off admin' : '')))),
    row.status !== 'skipped' && div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } },
      div({ style: lab }, 'Invite email'),
      div({ style: { fontSize: 11.5 } }, h('b', null, pick.email || 'none'), span({ style: small }, `  ${pick.reason}`)),
      div({ style: { ...small, display: 'flex', gap: 14, flexWrap: 'wrap' } },
        span(null, `LifeLenz: ${llEmail || (row.ll?.status === 'noop_only' ? 'placeholder only' : 'none')}`),
        span(null, `Sheet: ${row.sheetEmail || 'blank'}`)),
      (llEmail && row.sheetEmail) && h(SegmentedPills, {
        value: e.emailChoice || 'auto', onChange: v => setEdit({ emailChoice: v }),
        options: [{ id: 'auto', label: 'Default' }, { id: 'lifelenz', label: 'Use LifeLenz' }, { id: 'sheet', label: 'Use sheet' }] }),
      (llEmail && !row.sheetEmail && row.ll.status === 'job_code') && h('label', { style: { fontSize: 11, display: 'flex', gap: 5, alignItems: 'center' } },
        h('input', { type: 'checkbox', checked: e.emailChoice === 'lifelenz', onChange: ev => setEdit({ emailChoice: ev.target.checked ? 'lifelenz' : 'auto' }) }),
        'Same person -- use this LifeLenz email')),
    row.status !== 'skipped' && div({ style: { display: 'flex', flexDirection: 'column', gap: 4 } },
      div({ style: lab }, 'Approvers (1st and 2nd can approve; 3rd is escalation only)'),
      row.approvers.map(a => div({ key: a.step, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11.5 } },
        span({ style: { width: 26, color: 'var(--text3)' } }, ['1st', '2nd', '3rd'][a.step - 1]),
        span({ style: { minWidth: 120 } }, a.raw || 'blank'),
        a.status === 'ok' ? span({ style: { color: 'var(--good)' } }, `-> ${a.email}`)
          : a.status === 'none' ? span({ style: small }, 'not used')
          : span({ style: { color: 'var(--warn)' } }, a.status === 'ambiguous' ? 'more than one match' : 'no match'),
        a.status === 'ambiguous' && h('select', { value: '', onChange: ev => setEdit({ approvers: { ...(e.approvers || {}), [a.step]: ev.target.value } }), style: inputSt },
          h('option', { value: '' }, 'Pick one'), a.candidates.map(c => h('option', { key: c, value: c }, c))),
        (a.status !== 'ok' && a.status !== 'none' || a.overridden) && h('input', {
          type: 'email', placeholder: 'approver email', defaultValue: a.overridden ? (e.approvers?.[a.step] || '') : '', style: { ...inputSt, width: 190 },
          onBlur: ev => setEdit({ approvers: { ...(e.approvers || {}), [a.step]: ev.target.value.trim().toLowerCase() } }) }),
        (a.status !== 'none') && btn({ type: 'button', onClick: () => setEdit({ approvers: { ...(e.approvers || {}), [a.step]: '' } }), style: { ...inputSt, cursor: 'pointer' } }, 'Not used')))),
    row.status !== 'skipped' && (() => {
      const a = row.allotment || {};
      const c = a.computed;
      const cell = (label, computedV, overrideV, finalV) => span(null, `${label}: `, h('b', null, finalV ?? '--'),
        overrideV != null ? ` (override; computed ${computedV ?? '--'})` : computedV != null ? ' (computed)' : '');
      return div({ style: { display: 'flex', flexDirection: 'column', gap: 3 } },
        div({ style: lab }, `${STAGING_GRANT_YEAR} allotment (days)`),
        div({ style: { fontSize: 11.5, display: 'flex', gap: 14, flexWrap: 'wrap' } },
          cell('Vacation', c?.vacation, row.vacation, a.vacation), cell('PTO', c?.pto, row.pto, a.pto), cell('Holiday', c?.holiday, null, a.holiday)),
        div({ style: { ...small, display: 'flex', gap: 14, flexWrap: 'wrap' } },
          span(null, `Job: ${a.jobCode ? `${a.jobCode}${a.jobFrom === 'LifeLenz' ? ' (LifeLenz)' : ''}` : (row.job.title || '--')}`),
          span(null, `Hire date: ${a.hireDate ? `${a.hireDate}${a.hireFrom === 'LifeLenz' ? ' (LifeLenz)' : ''}` : '--'}`),
          span(null, a.label ? `Benefit tier: ${a.label}${a.source === 'role' ? ' (by role)' : ''}` : a.source === 'fallback' ? 'Grant & Carryover default (title not in the benefit guide)' : 'No benefit tier')));
    })(),
    row.status !== 'skipped' && (row.needsConfirm.topRole || row.needsConfirm.superAdmin || row.needsConfirm.allotment) && div({ style: { display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5, fontWeight: 700 } },
      row.needsConfirm.topRole && h('label', { style: { display: 'flex', gap: 5, alignItems: 'center' } },
        h('input', { type: 'checkbox', checked: !!e.confirmTopRole, onChange: ev => setEdit({ confirmTopRole: ev.target.checked }) }), 'Confirm owner-level access'),
      row.needsConfirm.superAdmin && h('label', { style: { display: 'flex', gap: 5, alignItems: 'center' } },
        h('input', { type: 'checkbox', checked: !!e.confirmSuperAdmin, onChange: ev => setEdit({ confirmSuperAdmin: ev.target.checked }) }),
        row.access.superAdmin ? 'Confirm Time Off super admin' : 'Confirm Time Off admin'),
      row.needsConfirm.allotment && h('label', { style: { display: 'flex', gap: 5, alignItems: 'center' } },
        h('input', { type: 'checkbox', checked: !!e.noAllotment, onChange: ev => setEdit({ noAllotment: ev.target.checked }) }), 'Stage without allotment')),
    row.status !== 'skipped' && row.blockers.map((b, i) => div({ key: 'b' + i, style: { fontSize: 11, color: 'var(--crit)' } }, b)),
    row.status !== 'skipped' && row.notes.map((n, i) => div({ key: 'n' + i, style: small }, n)),
    result?.error && div({ style: { fontSize: 11, color: 'var(--crit)' } }, result.error),
  );
}

export function StagingImportReview({ csvText, profiles = [], pendingInvites = [], createdBy = null, onStaged, onStartOver }) {
  const parsed = useMemo(() => parseStagingSheet(csvText), [csvText]);
  const [edits, setEdits] = useState(loadEdits);
  useEffect(() => { saveEdits(edits); }, [edits]);
  const [roster, setRoster] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [grantCtx, setGrantCtx] = useState({ tiers: [], policies: null, hireDates: [] });
  const [schema, setSchema] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState({});
  const [summary, setSummary] = useState('');
  const [applyPlan, setApplyPlan] = useState(null);
  const [applyMsg, setApplyMsg] = useState('');

  useEffect(() => {
    let off = false;
    (async () => {
      const [r, c, s, tiers, policies, hireDates] = await Promise.all([
        loadLifelenzEmployeeRoster(), loadLifelenzEmployeeContact(), probeStagingSchema(supabase),
        loadTimeOffBenefitTiers(), loadTimeOffPolicies(), loadLifelenzHireDates()]);
      if (off) return;
      setRoster(r); setContacts(c); setSchema(s); setGrantCtx({ tiers, policies, hireDates }); setLoading(false);
    })();
    return () => { off = true; };
  }, []);

  const ctx = useMemo(() => ({
    profiles, pendingInvites, roster, contacts, storeNames: STORE_NAMES, activeLocs: activeStoreLocs(),
    stateOfLoc: l => INV_ORG_COORDS[l]?.state || null,
    groupMaps: { supervisor: supervisorGroups(), om: omGroups(), do: doGroups(), operator: operatorGroups() },
    // Same tables and fallback Users & Balances' Apply Auto Grants uses (time-off.js applyAutoGrantsTo).
    jobCodeTable: grantCtx.tiers.length ? jobCodeTableFromTiers(grantCtx.tiers) : GRANT_TABLE_BY_JOB_CODE,
    roleTable: roleTableFromTiers(grantCtx.tiers),
    grantFallback: { vacationDaysPerYear: grantCtx.policies?.vacationDaysPerYear, ptoDaysPerYear: grantCtx.policies?.ptoDaysPerYear },
    hireDateByKey: new Map(grantCtx.hireDates.map(x => [String(x.personKey || '').trim(), x.hireDate])),
  }), [profiles, pendingInvites, roster, contacts, grantCtx]);
  const rows = useMemo(() => buildStagingPreview(parsed.rows, ctx, edits), [parsed, ctx, edits]);
  const counts = useMemo(() => ({
    ready: rows.filter(r => r.status === 'ready').length,
    attention: rows.filter(r => r.status === 'attention').length,
    skipped: rows.filter(r => r.status === 'skipped').length,
    lifelenz: rows.filter(r => r.status !== 'skipped' && r.emailPick.source === 'lifelenz').length,
  }), [rows]);
  const shown = rows.filter(r => filter === 'all' || r.status === filter);
  const setEdit = useCallback((rowNum, patch) => setEdits(prev => ({ ...prev, [rowNum]: { ...(prev[rowNum] || {}), ...patch } })), []);

  async function stage() {
    const ready = rows.filter(r => r.status === 'ready');
    if (!ready.length || !schema?.ready) return;
    if (!window.confirm(`Stage ${ready.length} people? This writes staged invites and approver chains only. No email is sent.`)) return;
    setBusy(true);
    const out = {};
    let ok = 0, failed = 0;
    for (const r of ready) {
      const res = await writeStagingPlan(supabase, r.plan, { createdBy });
      out[r.rowNum] = res;
      res.error ? failed++ : ok++;
    }
    setResults(out);
    setBusy(false);
    setSummary(`${ok} staged, ${failed} failed. No invites were sent.`);
    onStaged?.();
  }

  async function previewApply() {
    setApplyMsg('');
    const [staged, profs, routing] = await Promise.all([loadStagedApprovers(supabase), loadProfilesForRouting(supabase), loadTimeOffApprovalRouting()]);
    setApplyPlan({ ...planApproverRouting({ staged, profiles: profs, routingRows: routing }), staged: staged.length });
  }
  async function applyRouting() {
    if (!applyPlan?.writes.length) return;
    setBusy(true);
    let ok = 0; const errs = [];
    for (const w of applyPlan.writes) {
      const { error } = await saveTimeOffApprovalRoutingRow({ id: w.id || undefined, personId: w.personId, stepOrder: w.stepOrder, approverPersonId: w.approverPersonId, escalateAfterHours: w.escalateAfterHours });
      error ? errs.push(error) : ok++;
    }
    setBusy(false);
    setApplyMsg(`${ok} routing row${ok === 1 ? '' : 's'} written${errs.length ? `, ${errs.length} failed (${errs[0]})` : ''}.`);
    await previewApply();
  }

  const btnSt = (on, bg) => ({ padding: '8px 16px', borderRadius: 8, border: 'none', background: bg, color: bg === 'var(--good)' ? '#fff' : '#000', fontWeight: 700, fontSize: 12.5, cursor: on ? 'pointer' : 'not-allowed', opacity: on ? 1 : .55 });

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' } },
      div(null, h(Eyebrow, null, 'Step 2 -- Time Off staging sheet (dry run)'), h(PageTitle, null, `Review ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`)),
      btn({ type: 'button', onClick: () => { clearStagingEdits(); onStartOver?.(); }, style: { ...inputSt, cursor: 'pointer' } }, 'Start over')),
    div({ style: small }, 'Nothing is written until you press Stage, and Stage never sends an invite. The LifeLenz email on file is used when exactly one LifeLenz person matches; otherwise the sheet email. Switch any row below.'),
    parsed.missingColumns.length > 0 && div({ style: { fontSize: 11, color: 'var(--warn)' } }, `Columns not found in this file: ${parsed.missingColumns.join(', ')}.`),
    loading && div({ style: small }, 'Loading LifeLenz roster and contacts...'),
    !loading && !roster.length && div({ style: { fontSize: 11, color: 'var(--warn)' } }, 'The LifeLenz roster is not readable from this account, so every row uses its sheet email.'),
    schema && !schema.ready && div({ style: { fontSize: 11.5, color: 'var(--warn)', border: '.5px solid var(--warn)', borderRadius: 8, padding: 8 } },
      `Stage is off until the database migration schema-timeoff-staging-import-2026-12-19.sql is applied (missing: ${schema.missing.join(', ')}). The preview below is complete.`),
    div({ style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
      h(SegmentedPills, { value: filter, onChange: setFilter, options: [
        { id: 'all', label: `All (${rows.length})` }, { id: 'attention', label: `Needs attention (${counts.attention})` },
        { id: 'ready', label: `Ready (${counts.ready})` }, { id: 'skipped', label: `Skipped (${counts.skipped})` }] }),
      span({ style: small }, `${counts.lifelenz} using a LifeLenz email`)),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      shown.map(r => h(StagingRow, { key: r.rowNum, row: r, result: results[r.rowNum], setEdit: patch => setEdit(r.rowNum, patch) }))),
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '.5px solid var(--bdr)', paddingTop: 10 } },
      span({ style: small }, `${counts.ready} ready, ${counts.attention} need attention, ${counts.skipped} skipped`),
      btn({ type: 'button', onClick: stage, disabled: busy || !counts.ready || !schema?.ready, style: btnSt(!busy && counts.ready && schema?.ready, 'var(--good)') },
        busy ? 'Working...' : `Stage ${counts.ready}`)),
    summary && div({ style: { fontSize: 11.5, color: 'var(--good)' } }, summary),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 6, borderTop: '.5px solid var(--bdr)', paddingTop: 10 } },
      h(Eyebrow, null, 'Approver routing'),
      div({ style: small }, 'Staged approver chains become real routing once the person AND the approver both have accounts. Run this after invites are accepted; it is safe to run again. 1st and 2nd approvers can approve; the 3rd is escalation only.'),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        btn({ type: 'button', onClick: previewApply, disabled: busy || !schema?.ready, style: btnSt(!busy && schema?.ready, 'var(--accent,#f5bc00)') }, 'Check what can be applied'),
        applyPlan && btn({ type: 'button', onClick: applyRouting, disabled: busy || !applyPlan.writes.length, style: btnSt(!busy && applyPlan.writes.length, 'var(--good)') },
          `Apply approver routing (${applyPlan.writes.length})`)),
      applyPlan && div({ style: small }, `${applyPlan.staged} staged steps: ${applyPlan.writes.length} ready to write, ${applyPlan.unchanged} already in place, ${applyPlan.waiting.length} waiting.`),
      applyPlan && applyPlan.waiting.length > 0 && div({ style: { display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 160, overflowY: 'auto' } },
        applyPlan.waiting.map((w, i) => div({ key: i, style: small }, `${w.email} step ${w.stepOrder} -> ${w.approverEmail}: ${w.reason}`))),
      applyMsg && div({ style: { fontSize: 11.5, color: 'var(--good)' } }, applyMsg)),
  );
}
