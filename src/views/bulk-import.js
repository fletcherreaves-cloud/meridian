// @ts-nocheck
// ── Bulk Import — onboarding editor (owner ask, live, 2026-12-08) ──────────────────────────────
// "Full bulk-import/editor feature to replace one-at-a-time invites" ahead of inviting dozens of
// real users over the next few weeks. Builds entirely on top of the SAME pending_invites staging
// primitive this same-day session shipped (stagePendingInvite/handle_new_user() — see
// supabase.js's and schema-pending-invites-2026-12-08.sql's own header comments) and the SAME
// Role/Store-scope/Position-tag UI pattern RosterInviteModal/AdminSyncTab/admin.js's quick-invite
// already use (time-off.js) — this is a new, standalone surface, not a rebuild of any of those.
//
// Three steps, matching the spec exactly:
//   1. CSV upload or paste -> parseInviteCsv (engine/bulk-onboarding.js)
//   2. Review table -- one editable row per person, with duplicate detection against BOTH
//      existing `profiles` rows and existing un-consumed `pending_invites` rows. A match renders
//      as "Existing -- N changes" with the real field-level diff, and a changed row must be
//      explicitly acknowledged before Stage All will touch it -- the one hard rule in this
//      feature's spec: never silently re-stage/overwrite an existing person.
//   3. Stage All (zero emails sent) + Send in waves (a durable, reusable "who's staged-not-sent
//      vs already-sent" view). `consumed_at` alone used to be treated as enough to tell those two
//      apart, but that was wrong: it is only set by a REAL first sign-in, never by a successful
//      send, so a reload between sending wave 1 and wave 2 of a real batch left an admin with no
//      way to tell who had already been emailed. `pending_invites.invited_at` (schema-pending-
//      invites-invited-at-2026-12-08.sql) closes that gap -- see markPendingInviteSent()'s own
//      header in supabase.js.
//
// A real EXISTING PROFILE match (the person already has a signed-in account) is a special case
// worth flagging explicitly: stagePendingInvite only writes to pending_invites, which
// handle_new_user() consumes on a NEW auth.users insert -- a row that already has a profile will
// never trigger that again, so staging a pending_invites row for them would be a silent no-op,
// not a real update. For an acknowledged change against an EXISTING PROFILE, this tool instead
// writes directly to `profiles` (role/accessible_locs/position_tag) -- the same write
// admin.js's updateRole()/saveLocs()/savePerson() already make -- so "Stage All" actually applies
// what the admin just acknowledged rather than quietly doing nothing. Each row's result pill says
// "Staged" vs "Updated" so this distinction is visible, never hidden. This is a judgment call
// beyond the spec's literal wording (which says "calls stagePendingInvite for every... row") and
// is called out in this PR's description for the owner's own review.
import * as React from 'react';
import {
  supabase, stagePendingInvite, loadPendingInvites, loadOrgEmailDirectory, savePanelAccessOverridesBatch,
  markPendingInviteSent, grantTimeOffAdmin,
} from '../lib/supabase.js';
import { isStagingSheet } from '../engine/bulk-onboarding.js';
// Lazy: the staging review + its engine load only when a staging sheet is opened (keeps them out of the
// eager bundle -- this file is reached statically through App.js -> admin.js).
const StagingImportReview = React.lazy(() => import('./bulk-import-staging.js').then(m => ({ default: m.StagingImportReview })));
import { sendInviteLink } from '../lib/invite-send.js';
import { updateProfileAsAdmin, applyInviteToExistingProfile, tenantNote, TENANT_ADOPT_FAIL_NOTE } from '../lib/profile-tenant.js';
import { DEFAULT_ROLES, buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';
import {
  parseInviteCsv, classifySeedRow, buildProfileEmailMap, buildPendingEmailMap,
  liveDiffForRow, desiredLocsFor, buildInviteCsvTemplateRows,
} from '../engine/bulk-onboarding.js';
import { Avatar, StatusPill, Eyebrow, PageTitle, SegmentedPills } from '../components/PersonBadge.js';
import { ModalShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, useCustomLocationGroups } from '../components/PanelControls.js';
import { STORE_NAMES, INV_ORG_COORDS, POSITION_TAG_SUGGESTIONS, activeStoreLocs, lazyRoster } from '../constants.js';
import { exportReportCSV } from '../utils/report-export.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const { useState, useEffect, useMemo, useCallback, useRef } = React;

// ── Crash-survival draft (owner report, live, 2026-12-08: a 40-row Step-2 review got wiped out by
// an app logout mid-session, before "Stage All" was ever clicked -- nothing in this tool's Step 2
// writes anything to Supabase, so the entire review was pure in-memory React state with no
// recovery path). localStorage (not sessionStorage) so the draft survives the exact failure mode
// that caused this -- a forced reload/re-auth, which can land the admin back here in a NEW tab,
// not just a refreshed one. Mirrors the house pattern for a lost-session-proof draft
// (time_off_request_drafts' client-side autosave -- see time-off.js's RequestTab) but local-only:
// this is scratch review state the admin is actively editing, not a record anyone else needs to
// see, so it doesn't need a Supabase round trip the way that one does.
const DRAFT_KEY = 'mf_bulk_import_draft_v1';
const STAGING_TEXT_KEY = 'mf_bulk_import_staging_text_v1';

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return (d && Array.isArray(d.rows) && d.rows.length) ? d : null;
  } catch { return null; }
}
function saveDraft(d) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch {} // quota/privacy-mode -- best effort only
}
function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
}

const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const _locTree = buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES);

// row.key is usually a raw email address ("new@example.com") -- fine as a React `key` or an HTML
// `id` attribute value (the HTML spec allows almost any character there), but NOT fine as the tail
// of a CSS id-selector, which `@`/`.` make invalid without escaping. Something in the render/test
// path resolves <input list="..."> against its <datalist id="..."> via an unescaped selector
// lookup and throws on exactly that (CI, 2026-12-08: "datalist#bulk-tag-opts-new@example.com is
// not a valid selector") -- sanitize once here rather than require every future id/list pairing
// built from row.key to remember to escape it.
function safeIdPart(key) { return String(key || '').replace(/[^a-zA-Z0-9_-]/g, '_'); }

// "2h ago" / "3d ago" -- just enough precision for "was this already sent" at a glance, never a
// precise timestamp (that's what hovering the row/exporting would be for, neither of which exists
// here yet).
function fmtAgo(iso) {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return 'just now';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function roleColor(roleId) { return DEFAULT_ROLES.find(r => r.id === roleId)?.color || '#64748b'; }
function roleLabel(roleId) { return DEFAULT_ROLES.find(r => r.id === roleId)?.label || roleId || '—'; }
function storeLabel(locs) {
  if (locs == null || !locs.length) return 'All stores';
  // Falls back to the leading-zero-stripped key too -- a pending_invites row staged by a
  // DIFFERENT invite surface (e.g. a LifeLenz-roster invite) can carry a zero-padded loc even
  // though STORE_NAMES' own keys are unpadded (see engine/bulk-onboarding.js's normLoc comment).
  if (locs.length === 1) { const l = locs[0]; return STORE_NAMES[l] || STORE_NAMES[String(l).replace(/^0+/, '')] || l; }
  return `${locs.length} stores`;
}
// Byte-identical to time-off.js's own _inviteRedirectTo()/admin.js's sendInvite() computation
// (not extracted for a 2-line expression, per that file's own comment -- getting this wrong sends
// a real invite email with a dead link, so it's kept visible here rather than guessed at).
function _redirectTo() {
  return window.location.origin + (window.location.pathname.startsWith('/meridian') ? '/meridian/' : '/');
}
const fieldLabel = {
  fontSize: 9.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 3,
};
const smallInput = {
  width: '100%', padding: '6px 8px', borderRadius: 6, border: '.5px solid var(--bdr)',
  background: 'var(--surf)', color: 'var(--text)', fontSize: 12,
};

// Shared status rule — used by both the per-row card below AND BulkImportTool's own Stage-All
// loop/counts, so the two can never disagree about which rows are ready (one source of truth for
// "blocked" (no email, or a 'custom' scope with nothing picked) / "noop" (existing match, nothing
// would change) / "needs_ack" (existing match, real changes, not yet checked) / "ready".
function rowEligibility(row) {
  const diffs = liveDiffForRow(row, STORE_NAMES);
  const storeUnset = row.storeScope === 'custom' && (!row.locs || !row.locs.length);
  if (!row.email || storeUnset) return { status: 'blocked', diffs, storeUnset };
  if (row.existing && diffs.length === 0) return { status: 'noop', diffs, storeUnset };
  if (row.existing && diffs.length > 0 && !row.acknowledged) return { status: 'needs_ack', diffs, storeUnset };
  return { status: 'ready', diffs, storeUnset };
}

// ═══════════════════════════════════════════════════════════════════════════════
// One row's editor card
// ═══════════════════════════════════════════════════════════════════════════════
function ImportRow({ row, onEdit, customGroups }) {
  const { status, diffs, storeUnset } = useMemo(() => rowEligibility(row), [row]);
  const noEmail = !row.email;
  const needsAck = status === 'needs_ack';
  const readyToStage = status === 'ready';

  const scopeOptions = [];
  if (row.locs && row.locs.length === 1) scopeOptions.push({ id: 'own', label: storeLabel(row.locs) });
  scopeOptions.push({ id: 'all', label: 'All stores' });
  scopeOptions.push({ id: 'custom', label: 'Specific…' });

  const setField = (patch) => onEdit({ ...row, ...patch });

  return div({ style: { border: '.5px solid var(--bdr)', borderRadius: 10, padding: 12, background: 'var(--surf2)', display: 'flex', flexDirection: 'column', gap: 10 } },
    // Identity row
    div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      h(Avatar, { name: row.name || row.email, color: roleColor(row.role), size: 28 }),
      div({ style: { flex: '1 1 220px', minWidth: 0 } },
        h('input', { type: 'text', value: row.name, placeholder: 'Full name', onChange: e => setField({ name: e.target.value }),
          style: { ...smallInput, fontWeight: 700, border: 'none', background: 'transparent', padding: '2px 0', fontSize: 13 } }),
        h('input', { type: 'email', value: row.email, placeholder: 'email@example.com', onChange: e => setField({ email: e.target.value.trim().toLowerCase() }),
          style: { ...smallInput, border: 'none', background: 'transparent', padding: '2px 0', color: 'var(--text3)', fontSize: 11 } })),
      row.matchType === 'profile' ? h(StatusPill, { label: diffs.length ? `Existing user — ${diffs.length} change${diffs.length === 1 ? '' : 's'}` : 'Existing user — up to date', tone: diffs.length ? 'warn' : 'muted' })
        : row.matchType === 'pending' ? h(StatusPill, { label: diffs.length ? `Already staged — ${diffs.length} change${diffs.length === 1 ? '' : 's'}` : 'Already staged — no changes', tone: diffs.length ? 'warn' : 'muted' })
        : h(StatusPill, { label: 'New', tone: 'good' }),
      row.stageStatus === 'staged' && h(StatusPill, { label: '✓ Staged', tone: 'good' }),
      row.stageStatus === 'updated' && h(StatusPill, { label: '✓ Updated', tone: 'good' }),
      row.stageStatus === 'skipped' && h(StatusPill, { label: 'No changes — skipped', tone: 'muted' }),
      row.stageStatus === 'error' && h(StatusPill, { label: 'Error', tone: 'crit' }),
    ),
    noEmail && div({ style: { fontSize: 11, color: 'var(--crit)' } }, 'No email on file — add one above before staging.'),

    // Diff + acknowledgment (only when an existing match has real changes)
    diffs.length > 0 && div({ style: { background: 'var(--surf)', border: '.5px solid var(--warn)', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 } },
      ...diffs.map(d => div({ key: d.field, style: { fontSize: 11.5, color: 'var(--text2)' } },
        h('b', null, d.label + ': '), d.from, ' → ', h('b', null, d.to))),
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 11.5, color: 'var(--text)', fontWeight: 700 } },
        h('input', { type: 'checkbox', checked: !!row.acknowledged, onChange: e => setField({ acknowledged: e.target.checked }), style: { width: 15, height: 15, cursor: 'pointer' } }),
        'Apply this change')),

    // Editable fields
    div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 } },
      div(null, div({ style: fieldLabel }, 'Role'),
        h('select', { value: row.role, onChange: e => setField({ role: e.target.value }), style: smallInput },
          DEFAULT_ROLES.map(r => h('option', { key: r.id, value: r.id }, r.label)))),
      div(null, div({ style: fieldLabel }, 'Position tag'),
        h('input', { type: 'text', list: `bulk-tag-opts-${safeIdPart(row.key)}`, value: row.positionTag, placeholder: 'e.g. GM, AM',
          onChange: e => setField({ positionTag: e.target.value }), style: smallInput }),
        h('datalist', { id: `bulk-tag-opts-${safeIdPart(row.key)}` }, POSITION_TAG_SUGGESTIONS.map(t => h('option', { key: t, value: t })))),
      div(null, div({ style: fieldLabel }, 'Account access'),
        h(SegmentedPills, { value: row.accessType, onChange: v => setField({ accessType: v }), options: [{ id: 'full', label: 'Full access' }, { id: 'timeoff_only', label: 'Time Off only' }] })),
    ),
    div(null,
      div({ style: fieldLabel }, 'Store scope'),
      h(SegmentedPills, { value: row.storeScope, onChange: v => setField({ storeScope: v }), options: scopeOptions }),
      row.storeScope === 'custom' && div({ style: { marginTop: 6 } },
        h(LocationSelector, {
          stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
          mode: 'full', variant: 'checklist', multi: true, value: { level: 'multi', ids: row.locs || [] },
          // The inner picker's own "All" pill switches this ROW to scope:'all' outright (same
          // meaning, no giant explicit loc list carried under 'custom') rather than being treated
          // as just another multi-select value.
          onChange: v => v.level === 'all' ? setField({ storeScope: 'all', locs: [] }) : setField({ locs: locationSelectorLocs(v, _locTree) }),
        })),
      storeUnset && div({ style: { fontSize: 10.5, color: 'var(--warn)', marginTop: 4 } }, 'Pick at least one store, or choose “All stores” — required before staging.'),
      row.unresolvedStoreTokens && div({ style: { fontSize: 10.5, color: 'var(--text3)', marginTop: 4 } },
        `Could not match from the file: ${row.unresolvedStoreTokens.join(', ')} — pick manually above.`),
    ),
    row.stageError && div({ style: { fontSize: 11, color: 'var(--crit)' } }, row.stageError),
    (row.stageStatus === 'idle' && (readyToStage || needsAck)) && div({ style: { fontSize: 10.5, color: readyToStage ? 'var(--good)' : 'var(--warn)' } },
      readyToStage ? 'Ready to stage.' : 'Needs “Apply this change” checked above before Stage All will touch it.'),
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main tool
// ═══════════════════════════════════════════════════════════════════════════════
export function BulkImportTool({ profiles = [], onChanged, onClose, createdBy = null }) {
  // Restored synchronously on first mount (not in an effect) so a reload that lands back on this
  // screen never shows an empty Step 1 for even one render -- see DRAFT_KEY's header comment.
  const _draft = useMemo(() => loadDraft(), []);
  const [csvText, setCsvText] = useState(_draft?.csvText || '');
  const [parseErr, setParseErr] = useState('');
  const [duplicateEmails, setDuplicateEmails] = useState(_draft?.duplicateEmails || []);
  const [rows, setRows] = useState(_draft?.rows || []); // null until first parse
  const [parsed, setParsed] = useState(!!_draft);
  // The owner's 14-column Time Off staging layout (2026-12-19) gets its own dry-run review
  // (bulk-import-staging.js); any other CSV keeps this tool's original review unchanged.
  const [stagingText, setStagingText] = useState(() => { try { return localStorage.getItem(STAGING_TEXT_KEY) || ''; } catch { return ''; } });
  // Hoisted here, not inside ImportRow (owner ask: location-selector rollout, 2026-12-14) --
  // ImportRow renders once per staged person, and useCustomLocationGroups() fires its own
  // Supabase load on mount, so calling it per-row would mean one load per row instead of one
  // for the whole review table.
  const customGroups = useCustomLocationGroups();
  const [restoredNotice, setRestoredNotice] = useState(!!_draft);
  const [staging, setStaging] = useState(false);
  const [stageSummary, setStageSummary] = useState('');
  const [pendingInvites, setPendingInvites] = useState([]);
  const [orgDirectory, setOrgDirectory] = useState([]);
  const [loadingCtx, setLoadingCtx] = useState(true);
  const [selectedSend, setSelectedSend] = useState(() => new Set());
  const [sendBusy, setSendBusy] = useState(false);
  const [sendMsg, setSendMsg] = useState({});
  const fileRef = useRef(null);

  // Keep the draft current with every edit -- the whole point is surviving an involuntary reload
  // (session kick, dead-chunk reload, tab crash) that can land mid-edit, not just between steps.
  useEffect(() => {
    if (parsed && rows.length) saveDraft({ csvText, duplicateEmails, rows });
  }, [parsed, csvText, duplicateEmails, rows]);

  const loadCtx = useCallback(async () => {
    setLoadingCtx(true);
    const [pend, dir] = await Promise.all([loadPendingInvites(), loadOrgEmailDirectory()]);
    setPendingInvites(pend);
    setOrgDirectory(dir);
    setLoadingCtx(false);
  }, []);
  useEffect(() => { loadCtx(); }, [loadCtx]);

  const profilesByEmail = useMemo(() => buildProfileEmailMap(profiles), [profiles]);
  const pendingByEmail = useMemo(() => buildPendingEmailMap(pendingInvites), [pendingInvites]);
  const orgDirectoryByEmail = useMemo(() => {
    const m = new Map();
    for (const d of orgDirectory) if (d.email) m.set(d.email.toLowerCase(), d);
    return m;
  }, [orgDirectory]);

  function doParse(text) {
    setParseErr('');
    if (isStagingSheet(text)) {
      try { localStorage.setItem(STAGING_TEXT_KEY, text); } catch {}
      setStagingText(text);
      return;
    }
    const { rows: parsedRows, duplicateEmails: dupes } = parseInviteCsv(text);
    if (!parsedRows.length) { setParseErr('No rows found — check the file has a Name or Email column with at least one person below it.'); return; }
    const seeded = parsedRows.map((r, i) => {
      const seed = classifySeedRow(r, { profilesByEmail, pendingByEmail, orgDirectoryByEmail, storeNames: STORE_NAMES });
      return { ...seed, key: seed.email || `row-${i}`, acknowledged: false, stageStatus: 'idle', stageError: null };
    });
    setRows(seeded);
    setDuplicateEmails(dupes);
    setParsed(true);
    setStageSummary('');
  }

  // Downloadable CSV template -- the owner's 14-column staging layout, blank (2026-12-19). See
  // buildInviteCsvTemplateRows' header comment.
  function downloadTemplate() {
    const { headers, rows } = buildInviteCsvTemplateRows();
    exportReportCSV({ filename: 'bulk-import-template', headers, rows });
  }

  function handleFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { setCsvText(String(reader.result || '')); doParse(String(reader.result || '')); };
    reader.readAsText(f);
  }

  function updateRow(idx, next) {
    setRows(prev => prev.map((r, i) => i === idx ? next : r));
  }

  const counts = useMemo(() => {
    if (!rows.length) return { ready: 0, blocked: 0, needsAck: 0, noop: 0 };
    const out = { ready: 0, blocked: 0, needsAck: 0, noop: 0 };
    for (const r of rows) {
      const { status } = rowEligibility(r);
      if (status === 'ready') out.ready++; else if (status === 'blocked') out.blocked++;
      else if (status === 'needs_ack') out.needsAck++; else out.noop++;
    }
    return out;
  }, [rows]);

  // Stage All -- see this file's own header comment for the profile-vs-pending split.
  async function stageAll() {
    setStaging(true);
    let staged = 0, updated = 0, skipped = 0, failed = 0;
    const next = [...rows];
    for (let i = 0; i < next.length; i++) {
      const row = next[i];
      const { status } = rowEligibility(row);
      if (status === 'blocked' || status === 'needs_ack') continue;
      if (status === 'noop') { next[i] = { ...row, stageStatus: 'skipped', stageError: null }; skipped++; continue; }
      const accessibleLocs = desiredLocsFor(row.storeScope, row.locs, row.role); // 'All stores' = explicit active list below admin/owner
      if (row.matchType === 'profile') {
        const { error: upErr, tenantError } = await updateProfileAsAdmin(supabase, row.existing.id, {
          role: row.role, accessible_locs: accessibleLocs, position_tag: row.positionTag || null,
        });
        const error = upErr || (tenantError ? { message: TENANT_ADOPT_FAIL_NOTE + tenantError } : null);
        next[i] = error ? { ...row, stageStatus: 'error', stageError: error.message } : { ...row, stageStatus: 'updated', stageError: null };
        error ? failed++ : updated++;
      } else {
        // The profile map the row was classified against can be stale or miss an email-case variant: ask the database. An
        // email that already has an account never reads a staged invite, so it is updated directly instead.
        const ex = await applyInviteToExistingProfile(supabase, row.email, {
          role: row.role, accessibleLocs, positionTag: row.positionTag || null });
        if (ex.existing) {
          const err = ex.error ? ex.error.message : (ex.tenantError ? TENANT_ADOPT_FAIL_NOTE + ex.tenantError : null);
          next[i] = err ? { ...row, stageStatus: 'error', stageError: err } : { ...row, stageStatus: 'updated', stageError: null };
          err ? failed++ : updated++;
          continue;
        }
        const res = await stagePendingInvite({
          email: row.email, role: row.role, accessibleLocs, positionTag: row.positionTag || null,
          accessType: row.accessType, createdBy,
        });
        next[i] = res?.error ? { ...row, stageStatus: 'error', stageError: res.error } : { ...row, stageStatus: 'staged', stageError: null };
        res?.error ? failed++ : staged++;
      }
    }
    setRows(next);
    setStaging(false);
    setStageSummary(`${staged} staged, ${updated} existing user${updated === 1 ? '' : 's'} updated directly, ${skipped} already up to date (skipped), ${failed} failed.`);
    await loadCtx();
    onChanged?.();
  }

  // ── Send in waves ──────────────────────────────────────────────────────────
  // The server-side account creation (invite-ensure-user) consumes the staged row BEFORE the sign-in link is emailed. If the link send then
  // fails (mail error, rate limit) the row is already consumed and would drop into "Already sent" with no link ever sent -- so an email whose
  // send failed in this session stays in the staged list until a send succeeds (review of #2491, 2026-12-16).
  const [retryEmails, setRetryEmails] = useState(() => new Set());
  const readyToSend = useMemo(() => pendingInvites.filter(p => !p.consumedAt || retryEmails.has(p.email)), [pendingInvites, retryEmails]);
  const alreadySent = useMemo(() => pendingInvites.filter(p => p.consumedAt && !retryEmails.has(p.email)), [pendingInvites, retryEmails]);

  function toggleSend(email) {
    setSelectedSend(prev => { const n = new Set(prev); n.has(email) ? n.delete(email) : n.add(email); return n; });
  }

  async function sendSelected() {
    if (!selectedSend.size) return;
    setSendBusy(true);
    const msgs = {};
    for (const email of selectedSend) {
      const pend = readyToSend.find(p => p.email === email);
      const nameMatch = rows.find(r => r.email === email)?.name;
      const { error } = await sendInviteLink(supabase, email, { redirectTo: _redirectTo(), name: nameMatch, accessType: pend?.accessType === 'timeoff_only' ? 'timeoff_only' : undefined });
      if (error) {
        msgs[email] = 'Could not send: ' + error.message + ' (the account may already exist -- it stays in this list so you can send the link again)';
        setRetryEmails(prev => new Set(prev).add(email));
        continue;
      }
      setRetryEmails(prev => { if (!prev.has(email)) return prev; const n = new Set(prev); n.delete(email); return n; });
      msgs[email] = 'Sign-in link sent.';
      await markPendingInviteSent(email); // so a reload mid-batch can't make this look un-sent
      if (pend?.accessType === 'timeoff_only' || pend?.grantAdmin) {
        await new Promise(r => setTimeout(r, 1500));
        const { data: prof } = await supabase.from('profiles').select('id').eq('email', email).maybeSingle();
        if (prof?.id && pend?.accessType === 'timeoff_only') {
          const overrideRows = buildTimeOffOnlyOverrideRows(prof.id, { note: 'Invited via Bulk Import, Time Off only' });
          const ovRes = await savePanelAccessOverridesBatch(supabase, overrideRows);
          const ovErr = ovRes.error;
          msgs[email] += ovErr ? ` Time Off only lockdown could not be saved (${ovErr}).` : ' Time Off only lockdown applied.' + tenantNote(ovRes);
        }
        // A staged Time Off admin / super admin grant (the staging sheet's "Time Off only - Super Admin") is applied
        // here, at send, the same way Add User Manually applies it -- never later, so a grant someone revoked is not re-applied.
        if (prof?.id && pend?.grantAdmin) {
          const grRes = await grantTimeOffAdmin({ personId: prof.id, superAdmin: !!pend.superAdmin });
          msgs[email] += grRes.error ? ` Time Off admin could not be granted (${grRes.error}) -- grant it from their Users row.`
            : (pend.superAdmin ? ' Time Off super admin granted.' : ' Time Off admin granted.') + tenantNote(grRes);
        }
        if (!prof?.id) {
          msgs[email] += ' Their account hasn’t shown up here yet — apply “Time Off only” / Time Off admin from their Users row once it appears.';
        }
      }
    }
    setSendMsg(m => ({ ...m, ...msgs }));
    setSelectedSend(new Set());
    setSendBusy(false);
    await loadCtx();
    onChanged?.();
  }

  return h(ModalShell, {
    title: 'Bulk Import', subtitle: 'Onboard many people at once — review everything before anything is sent', onClose, maxWidth: 920, scroll: true,
  },
    div({ style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 18 } },

      stagingText && h(React.Suspense, { fallback: div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Loading the staging review...') },
        h(StagingImportReview, {
          csvText: stagingText, profiles, pendingInvites, createdBy,
          onStaged: async () => { await loadCtx(); onChanged?.(); },
          onStartOver: () => { try { localStorage.removeItem(STAGING_TEXT_KEY); } catch {} setStagingText(''); setCsvText(''); },
        })),

      // ── Step 1: Input ──────────────────────────────────────────────────────
      !parsed && !stagingText && div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h(Eyebrow, null, 'Step 1'),
        h(PageTitle, null, 'Upload or paste a CSV'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
          'Use the template below (the Time Off staging layout): it opens a dry-run preview where the LifeLenz email on file is used by default, and nothing is written until you press Stage. A plain Name/Email/Role/Position Tag/Store(s)/Account Access CSV still works the original way.'),
        div({ style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
          btn({ onClick: () => fileRef.current?.click(), type: 'button',
            style: { padding: '9px 16px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' } },
            '📁 Upload CSV'),
          h('input', { ref: fileRef, type: 'file', accept: '.csv,text/csv', onChange: handleFile, style: { display: 'none' } }),
          btn({ onClick: downloadTemplate, type: 'button', title: 'A blank CSV with the staging columns: name, email, role, stores and access, plus home store, approvers, job and hire date, and 2027 overrides',
            style: { padding: '9px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' } },
            '⬇ Download CSV template'),
          span({ style: { fontSize: 11, color: 'var(--text3)' } }, 'or paste below'),
        ),
        h('textarea', {
          value: csvText, onChange: e => setCsvText(e.target.value),
          placeholder: 'Name,Email,Role,Position Tag,Store(s),Account Access\nDana Lee,dana@example.com,gm,GM,Ardmore,Full access',
          rows: 6, style: { ...smallInput, fontFamily: 'monospace', fontSize: 11.5, resize: 'vertical' },
        }),
        parseErr && div({ style: { fontSize: 11.5, color: 'var(--crit)' } }, parseErr),
        btn({ onClick: () => doParse(csvText), disabled: !csvText.trim(), type: 'button',
          style: { alignSelf: 'flex-start', padding: '8px 16px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text)', fontWeight: 700, fontSize: 12, cursor: csvText.trim() ? 'pointer' : 'not-allowed', opacity: csvText.trim() ? 1 : .5 } },
          'Parse & Review'),
      ),

      // ── Step 2: Review table ────────────────────────────────────────────────
      parsed && !stagingText && div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          div(null, h(Eyebrow, null, 'Step 2'), h(PageTitle, null, `Review ${rows.length} ${rows.length === 1 ? 'person' : 'people'}`)),
          btn({ onClick: () => { clearDraft(); setParsed(false); setRows([]); setCsvText(''); setStageSummary(''); setRestoredNotice(false); }, type: 'button',
            style: { padding: '7px 12px', borderRadius: 8, border: '.5px solid var(--bdr)', background: 'transparent', color: 'var(--text2)', fontSize: 11.5, cursor: 'pointer' } },
            'Start over')),
        restoredNotice && div({ style: { fontSize: 11, color: 'var(--good)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '8px 10px' } },
          span(null, '↺ Restored your in-progress review from before the app reloaded — nothing was lost.'),
          btn({ onClick: () => setRestoredNotice(false), type: 'button',
            style: { border: 'none', background: 'transparent', color: 'var(--text3)', cursor: 'pointer', fontSize: 11, fontWeight: 700 } }, 'Dismiss')),
        duplicateEmails.length > 0 && div({ style: { fontSize: 11, color: 'var(--warn)' } },
          `${duplicateEmails.length} duplicate email${duplicateEmails.length === 1 ? '' : 's'} in the file — kept the last occurrence of each.`),
        loadingCtx && div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'Checking against existing users and staged invites…'),
        div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } },
          rows.map((row, i) => h(ImportRow, { key: row.key, row, customGroups, onEdit: next => updateRow(i, next) }))),
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderTop: '.5px solid var(--bdr)', paddingTop: 12 } },
          div({ style: { fontSize: 11, color: 'var(--text3)' } },
            `${counts.ready} ready · ${counts.needsAck} need acknowledgment · ${counts.noop} already up to date · ${counts.blocked} need a store or email`),
          btn({ onClick: stageAll, disabled: staging || !counts.ready, type: 'button',
            style: { padding: '9px 18px', borderRadius: 8, border: 'none', background: 'var(--good)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: (staging || !counts.ready) ? 'not-allowed' : 'pointer', opacity: (staging || !counts.ready) ? .6 : 1 } },
            staging ? 'Staging…' : `Stage All (${counts.ready})`)),
        stageSummary && div({ style: { fontSize: 11.5, color: 'var(--good)' } }, stageSummary),
      ),

      // ── Step 3: Send in waves ───────────────────────────────────────────────
      div({ style: { display: 'flex', flexDirection: 'column', gap: 10, borderTop: '.5px solid var(--bdr)', paddingTop: 14 } },
        h(Eyebrow, null, 'Step 3'),
        h(PageTitle, null, 'Send in waves'),
        div({ style: { fontSize: 11.5, color: 'var(--text3)' } },
          'Everyone staged from here — or from any other invite screen — and not yet sent. Send a few today and the rest later; nobody is emailed until you check them and click Send.'),
        div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
          h(StatusPill, { label: `${readyToSend.length} staged, not sent`, tone: readyToSend.length ? 'warn' : 'muted' }),
          btn({ onClick: sendSelected, disabled: sendBusy || !selectedSend.size, type: 'button',
            style: { padding: '8px 16px', borderRadius: 8, border: 'none', background: 'var(--accent,#f5bc00)', color: '#000', fontWeight: 700, fontSize: 12, cursor: (sendBusy || !selectedSend.size) ? 'not-allowed' : 'pointer', opacity: (sendBusy || !selectedSend.size) ? .6 : 1 } },
            sendBusy ? 'Sending…' : `Send Selected (${selectedSend.size})`)),
        !readyToSend.length ? div({ style: { fontSize: 11.5, color: 'var(--text3)' } }, 'Nothing staged right now.')
          : div({ style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto' } },
              readyToSend.map(p => div({ key: p.email, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, background: 'var(--surf2)' } },
                h('input', { type: 'checkbox', checked: selectedSend.has(p.email), onChange: () => toggleSend(p.email), style: { width: 15, height: 15, cursor: 'pointer' } }),
                div({ style: { flex: 1, minWidth: 0 } },
                  div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
                    div({ style: { fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.email),
                    p.invitedAt && h(StatusPill, { label: `Invited ${fmtAgo(p.invitedAt)} — resend?`, tone: 'warn' })),
                  div({ style: { fontSize: 10.5, color: 'var(--text3)' } },
                    `${roleLabel(p.role)} · ${storeLabel(p.accessibleLocs)}${p.positionTag ? ' · ' + p.positionTag : ''}${p.accessType === 'timeoff_only' ? ' · Time Off only' : ''}`),
                  sendMsg[p.email] && div({ style: { fontSize: 10.5, color: sendMsg[p.email].startsWith('Could not') ? 'var(--crit)' : 'var(--good)' } }, sendMsg[p.email])),
              ))),
        alreadySent.length > 0 && div({ style: { marginTop: 4 } },
          div({ style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 6 } },
            `Already sent (${alreadySent.length})`),
          div({ style: { display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 140, overflowY: 'auto' } },
            alreadySent.slice(0, 50).map(p => div({ key: p.email, style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text3)', padding: '3px 8px' } },
              span(null, p.email), h(StatusPill, { label: 'Sent', tone: 'good' }))))),
      ),
    ),
  );
}
