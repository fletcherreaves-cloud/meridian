// @ts-nocheck
// Test fixture for src/engine/contact-directory.js (2026-12-15). The real GM/supervisor/operator
// addresses no longer live in the repo -- they come from the admin-only `org_contact_directory`
// table -- so every test that needs recipients applies THIS fake directory instead. Every address
// here is on the reserved `.test` TLD (RFC 2606) and carries no real person's name or mailbox.
//
// Rows have the SAME shape the table returns ({kind,key,name,org,role,emails}), keyed off the
// roster of NAMES/locs that still ships in contact-directory.js, so it exercises the real
// applyContactDirectoryRows() path rather than poking CONTACTS directly.
//
// Operator org matters: getReportRecipients() routes by `o.org` ('MCDOK' vs 'Emerald Arches'), so
// the FL operator gets the second fake domain, mirroring the real two-domain split.
import { CONTACTS, STORE_STAFF, applyContactDirectoryRows } from '../../engine/contact-directory.js';

export const FAKE_DOMAIN = 'meridian.test';
export const FAKE_DOMAIN_EA = 'ea.meridian.test';
// How many addresses each operator carries (co-owner pairs have two) -- same counts as production.
const OPERATOR_EMAIL_COUNT = { 'Ryan Thorley': 2, 'Gary Mornhinweg': 1, 'Rick/Kathy Thorley': 2, 'Jacob Thorley': 1 };

export function buildFakeDirectoryRows() {
  const rows = [];
  CONTACTS.aboveStore.forEach((c, i) => rows.push({
    kind: 'above_store', key: c.name, name: c.name, role: c.role || 'Above Store',
    emails: [i === CONTACTS.aboveStore.length - 1 ? `owner@${FAKE_DOMAIN}` : `lead${i + 1}@${FAKE_DOMAIN}`],
  }));
  Object.entries(CONTACTS.operators).forEach(([name, o], i) => {
    const n = OPERATOR_EMAIL_COUNT[name] || 1;
    // 'MCDOK/EA' (the one operator who spans both markets) carries one address on each domain.
    const dom = (j) => (o.org === 'Emerald Arches' || (o.org === 'MCDOK/EA' && j === 1)) ? FAKE_DOMAIN_EA : FAKE_DOMAIN;
    rows.push({ kind: 'operator', key: name, name, org: o.org, emails: Array.from({ length: n }, (_, j) => `op${i + 1}${n > 1 ? 'abcd'[j] : ''}@${dom(j)}`) });
  });
  Object.keys(CONTACTS.supervisors).forEach((name, i) => rows.push({ kind: 'supervisor', key: name, name, emails: [`sup${i + 1}@${FAKE_DOMAIN}`] }));
  Object.entries(STORE_STAFF).forEach(([loc, st]) => rows.push({ kind: 'gm', key: loc, name: st.gm, emails: [`gm${loc}@${FAKE_DOMAIN}`] }));
  return rows;
}

export function applyFakeContactDirectory() {
  const rows = buildFakeDirectoryRows();
  const res = applyContactDirectoryRows(rows);
  return { rows, ...res };
}
