// @ts-nocheck
// Time Off > Approvals "Coming up" and Reports > Approvals (owner, 2027-01-01: "make it where we can see all of them", "an
// approval report that shows all approvals"). Pure: rows already loaded in, plain rows out.
import { unpadLoc } from '../constants.js';
import { inReportScope } from './time-off.js';

const LIVE = new Set(['approved', 'pending']);

/** Every approved or waiting request that has not finished yet, soonest first. Someone off right now counts. */
export function upcomingTimeOff(requests = [], today) {
  return requests.filter(r => LIVE.has(r.status) && r.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
}

/** requestId -> { approverId, at } from the decision log; the newest approval wins. */
export function approvalsByRequest(log = []) {
  const out = new Map();
  for (const e of log) {
    if (!/^request\.(approve|approve_bucket_override|override_approve)$/.test(e?.action || '') || !e.targetId) continue;
    const cur = out.get(e.targetId);
    if (!cur || String(e.createdAt) > String(cur.at)) out.set(e.targetId, { approverId: e.actorId || null, at: e.createdAt });
  }
  return out;
}

/** One row per approved request, newest approval first. One approved and later cancelled stays, marked as cancelled. */
export function approvalsReport({ requests = [], log = [], scopeLocs = null, scopePersonId = null } = {}) {
  const by = approvalsByRequest(log);
  const rows = requests.filter(r => (r.status === 'approved' || (r.status === 'cancelled' && by.has(r.id)))
    && (scopePersonId ? r.personId === scopePersonId : inReportScope(r.loc, scopeLocs)))
    .map(r => ({
      id: r.id, personId: r.personId, loc: r.loc ? unpadLoc(r.loc) : null, bucket: r.bucket, startDate: r.startDate, endDate: r.endDate,
      days: r.daysRequested ?? null, requestedAt: r.createdAt || null, status: r.status,
      approverId: by.get(r.id)?.approverId || null, approvedAt: by.get(r.id)?.at || (r.status === 'approved' ? r.decidedAt : null) || null,
    }))
    .sort((a, b) => String(b.approvedAt || '').localeCompare(String(a.approvedAt || '')));
  return { rows, count: rows.length };
}

export function approvalsExportRows(rows, { nameOf = String, storeOf = String, typeOf = String, whenOf = String, dateOf = String } = {}) {
  return {
    headers: ['Name', 'Store', 'Type', 'First day', 'Last day', 'Days', 'Requested', 'Approved by', 'Approved', 'Status'],
    rows: rows.map(r => [nameOf(r.personId), storeOf(r.loc), typeOf(r.bucket), dateOf(r.startDate), dateOf(r.endDate), r.days ?? '',
      r.requestedAt ? whenOf(r.requestedAt) : '', r.approverId ? nameOf(r.approverId) : 'Not recorded', r.approvedAt ? whenOf(r.approvedAt) : '',
      r.status === 'cancelled' ? 'Cancelled later' : 'Approved']),
  };
}
