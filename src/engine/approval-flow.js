// @ts-nocheck
// Time Off > Reports > Approval Flow (owner ask, 2026-12-30: "is there a report for a list of the approval flow for all
// employees, by group"). Who approves each person's requests, in order. Every chain comes from resolveApprovalChain(), the same
// function a real request uses, so the report and the app can never disagree.
import { resolveApprovalChain } from './time-off.js';
import { STORE_NAMES, OFFICE_LOC, unpadLoc } from '../constants.js';

// Owners are never listed. The Director of Operations, admins and Time Off super admins are (owner, 2027-01-01: list them
// again, with an "option to print or export without us included"); `canLeaveOut` marks them for that option.
export const APPROVAL_FLOW_LEFT_OFF = new Set(['owner', 'vp']);
const LEAVE_OUT_ROLES = new Set(['do', 'admin']);
// Shown by role, in this order; everyone else is listed under their store.
const GROUPS = [
  ['do', 'Director of Operations'], ['om', 'Operations Managers'], ['area_supervisor', 'Area Supervisors'], ['office_staff', 'Office Staff'],
  ['people_training', 'People / Training'], ['it_tech', 'IT / Tech'], ['maintenance', 'Maintenance'],
  ['store_support', 'Store Support'], ['gm', 'General Managers'],
];
const byText = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const storeLabel = loc => loc ? `${loc} ${STORE_NAMES[loc] || ''}`.trim() : '';

/** { groups: [{ id, label, people: [{ personId, name, store, approvers: [name], fallback }] }], peopleCount, noApprover, fallbackCount } */
export function approvalFlowReport({
  profiles = [], routing = [], staffAssignments = [], tempCoverage = [], patchByLoc = {}, approverNames = {},
  scopeLocs = null, scopePersonId = null, superAdminIds = [], asOfDate = new Date(),
} = {}) {
  const nameById = new Map(profiles.map(p => [p.id, p.name]));
  const idByKey = new Map(profiles.filter(p => p.person).map(p => [p.person, p.id]));
  const wanted = scopeLocs && new Set(scopeLocs.map(unpadLoc));
  const known = new Map();
  for (const p of profiles) {
    if (!p?.id || p.merged_into || p.disabled_at || p.is_test || APPROVAL_FLOW_LEFT_OFF.has(p.role)) continue;
    const stores = (p.accessible_locs || []).map(unpadLoc).filter(l => l !== OFFICE_LOC);
    if (scopePersonId ? p.id !== scopePersonId : wanted && !(stores.length ? stores.some(l => wanted.has(l)) : wanted.has(OFFICE_LOC))) continue;
    const loc = stores.length === 1 ? stores[0] : null;
    const ask = rows => resolveApprovalChain({ personId: p.id, loc, routingRows: rows, personKey: p.person, staffAssignments, asOfDate, patchByLoc, tempCoverageRows: tempCoverage });
    const chain = ask(routing);
    const approvers = chain.map(s => {
      const id = s.approverPersonId || idByKey.get(s.approverPersonKey);
      return nameById.get(id) || approverNames[id] || 'Name not available';
    });
    // The catch-all rule (no person, store or patch on it) decided this one: worth giving the person an approver of their own.
    const fallback = chain.length > 0 && !ask(routing.filter(r => r.personId || r.loc || r.patch)).length;
    const role = p.role === 'admin' ? 'office_staff' : p.role; // admins sit with the office staff
    const group = GROUPS.find(g => g[0] === role);
    const id = group ? role : loc || 'none';
    if (!known.has(id)) known.set(id, { id, label: group ? group[1] : storeLabel(loc) || 'No single store', people: [] });
    known.get(id).people.push({ personId: p.id, name: p.name || 'Name not available', store: storeLabel(loc), approvers, fallback, canLeaveOut: LEAVE_OUT_ROLES.has(p.role) || superAdminIds.includes(p.id) });
  }
  const order = GROUPS.map(g => g[0]);
  const rank = g => { const i = order.indexOf(g.id); return i >= 0 ? i : g.id === 'none' ? 9999 : 100; };
  const groups = [...known.values()].sort((a, b) => rank(a) - rank(b) || byText(a.label, b.label));
  for (const g of groups) g.people.sort((a, b) => (g.id === 'gm' ? byText(a.store, b.store) : 0) || byText(a.name, b.name));
  const everyone = groups.flatMap(g => g.people);
  return {
    groups, peopleCount: everyone.length,
    noApprover: everyone.filter(p => !p.approvers.length).length,
    fallbackCount: everyone.filter(p => p.fallback).length,
  };
}

/** Same rows for the CSV and the PDF; as many approver columns as the longest chain needs (at least three). */
export function approvalFlowExportRows(groups) {
  const people = groups.flatMap(g => g.people.map(p => ({ g, p })));
  const steps = Math.max(3, ...people.map(({ p }) => p.approvers.length));
  const ordinal = n => `${n}${['th', 'st', 'nd', 'rd'][n] || 'th'} approver`;
  return {
    headers: ['Group', 'Name', 'Store', ...Array.from({ length: steps }, (_, i) => ordinal(i + 1))],
    rows: people.map(({ g, p }) => [g.label, p.name, p.store, ...Array.from({ length: steps }, (_, i) => p.approvers[i] || (i === 0 ? 'No approver set' : ''))]),
  };
}
