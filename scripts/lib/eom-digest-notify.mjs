// scripts/lib/eom-digest-notify.mjs — dispatch #215 Task 3: roll-up digest email content + send.
//
// Sibling to resend-notify.mjs, matching how #211/#213 split notification CONTENT+SEND into a
// small, independently-testable lib imported by both the real pull script and its own unit
// tests. Reuses postResend()/EMAIL_TO from resend-notify.mjs (dispatch #215 exported postResend
// for exactly this reuse) rather than a second Resend POST implementation.
import { postResend, EMAIL_TO, gateRecipients, fobComponentsTableHtml } from './resend-notify.mjs';
import { safeCreateClient } from './safe-supabase-client.mjs';
import { loadDigestSubscriberEmails } from './email-digest-subscriptions.mjs';
import { resolveDigestRecipients, ensureContactDirectory, contactDirectoryHealth } from '../../src/engine/contact-directory.js';
import { escapeHtml } from '../../src/utils/fmt.js';

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const CLASS_ORDER = ['food', 'condiment', 'paper', 'nonproduct'];
const CLASS_LABELS = { food: 'Food', condiment: 'Condiment', paper: 'Paper', nonproduct: 'Non-Product' };
// dispatch #224 Task 3 — 'operator' joins district/patch/org as a real digest level.
// 2026-10-29 — 'store' joins them too (owner req: resend a digest for just one location).
const LEVEL_LABELS = { district: 'District', org: 'Market', patch: 'Patch', operator: 'Operator', store: 'Store' };

const money = (n) => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('en-US');

// dispatch #215 Task 3 (v1) had EVERY (level, group) resolve to the owner's own email — necessary
// bootstrap given Resend's sandbox-sender restriction and no per-user contact registry existing
// yet. 2026-09-01 (owner req, verbatim: "allow anyone to sign up or opt in to whichever reports
// they want emailed to them") added opt-in subscriptions (email_digest_subscriptions,
// scripts/lib/email-digest-subscriptions.mjs) on top, but `level`/`groupKey` stayed unused — every
// subscriber got every level's digest, and nobody got a digest automatically just by being the
// relevant GM/supervisor for it.
//
// 2026-10-29 (owner req, verbatim: "automatically send the email digests to the stores and
// supervisor over it as well as the owner (operator) and hugh... I want to be able to send those
// emails directly to them") — `level`/`groupKey` are used now. For every level, the group's own
// stores' GMs are included (reusing STORE_STAFF, src/engine/contact-directory.js -- GM emails
// come from the admin-only org_contact_directory table now, loaded below), plus the role-appropriate
// leadership via getReportRecipients() (the SAME scope-based routing already live elsewhere in
// this app -- not a second lookup). CONTACTS.aboveStore (Hugh Bonner + Fletcher Reaves + Molly
// Mcgill) is returned by every getReportRecipients() branch, so "owner and hugh" is covered at
// every level without special-casing; Molly rides along too since this reuses the SAME
// above-store list the rest of the app already treats as one unit, not three individually-opted
// roles -- flag to the owner if that's not what he wants for EOM specifically.
//
// Explicit opt-in subscribers are additive, not replaced: the Sep 1 "anyone can opt in" feature
// still works exactly as before, union'd on top of the new automatic routing, so someone outside
// a patch's own stores/supervisor/leadership can still subscribe to see it.
//
// `stores` (3rd param, defaults to [] for callers that only have level+groupKey — e.g. this
// file's own existing tests) should be the group's `stores` array (eom-digest.js's rollupGroup()
// shape: { loc, patch, operator, ... } per store) whenever the caller has it; sendDigestEmail()
// below always passes it. The actual role-based + GM resolution lives in
// resolveDigestRecipients() (src/engine/contact-directory.js) now, not here — pulled out so the
// EOM Dashboard panel (browser) can compute the SAME list to show a checkable recipients preview
// before sending (owner req 2026-10-30: "make the pre-determined email group selectable...
// unselect that person"); this function layers the opt-in-subscribers DB read and the exclude
// filter on top, since those two genuinely need to stay Node/DB-side (or, for exclude, are just
// as easy to apply here as duplicate in the browser).
//
// `excludeEmails` (4th param, defaults to []) — owner-chosen addresses to drop from the FINAL
// list, applied after both the automatic routing AND opt-in subscribers (so unchecking someone in
// the preview also overrides their own subscription for this one send, not just the automatic
// routing — the owner's "unselect that person" request is "don't send to them this time",
// without qualification). Case-insensitive; matches whatever the UI collected in its checklist.
export async function recipientsFor(level, groupKey, stores = [], excludeEmails = []) {
  const subs = await loadDigestSubscriberEmails(supabase, 'eom_digest');
  // 2026-12-15: the GM/supervisor/operator/leadership addresses live in the admin-only
  // org_contact_directory table, not in the repo. Load it (service role) before resolving; a no-op
  // when addresses are already in memory. An empty/unreachable table is REPORTED, never silent --
  // see reportContactDirectoryHealth() and its callers' exit-code handling.
  await ensureContactDirectory(supabase);
  reportContactDirectoryHealth('recipientsFor');
  const automatic = resolveDigestRecipients(level, groupKey, stores);
  const all = subs.length ? [...new Set([...automatic, ...subs])] : automatic;
  if (!excludeEmails.length) return all;
  const excluded = new Set(excludeEmails.map(e => String(e).toLowerCase()));
  return all.filter(e => !excluded.has(e.toLowerCase()));
}

// Loud, once-per-process-per-state report of the contact directory's health (2026-12-15). A GitHub
// Actions `::error::`/`::warning::` annotation surfaces it on the run page; the string it returns
// is also embedded in the owner's digest copy (buildDigestEmailContent's 4th param) so the problem
// is visible in the one email that still lands while the owner-only gate is on. Returns the health
// object. NEVER prints an address (counts and roster names only).
const _reported = new Set();
export function reportContactDirectoryHealth(tag = 'eom-digest-notify') {
  const health = contactDirectoryHealth();
  if (health.complete) return health;
  const key = `${health.state}|${health.have}|${health.ok}`;
  if (!_reported.has(key)) {
    _reported.add(key);
    const line = `[${tag}] ${health.message}`;
    if (health.ok) console.warn(`::warning title=Contact directory incomplete::${line}`);
    else console.error(`::error title=Contact directory unavailable::${line}`);
    console.error(line);
  }
  return health;
}

// dispatch #224 Task 6 — one store's full FOB+components table + recount-opportunities list,
// reusing fobComponentsTableHtml() (resend-notify.mjs, extracted in this same dispatch) rather
// than a second table renderer. Decision 2 (full detail everywhere, no leaner rollup variant) is
// why this renders for EVERY store in the group unconditionally — a 27-store District email gets
// long, and that's accepted per the dispatch, not capped preemptively (see main() below for
// whether that has actually hit a real delivery-size problem).
function storeSectionHtml(s) {
  const table = fobComponentsTableHtml(s.fob, s.fobTarget, s.countComplete);
  const items = s.recountItems || [];
  const recountRows = items.map(it =>
    `<tr><td style="padding:3px 10px 3px 0;border-bottom:1px solid #eee">${it.wrin || '—'}</td>` +
    `<td style="padding:3px 10px 3px 0;border-bottom:1px solid #eee">${it.descr || '—'}</td>` +
    `<td style="padding:3px 10px 3px 0;border-bottom:1px solid #eee">${CLASS_LABELS[it.cls] || it.cls || '—'}</td>` +
    `<td style="padding:3px 0;border-bottom:1px solid #eee">${money(it.valueAtRisk)}</td></tr>`
  ).join('');
  const recountHtml = items.length
    ? `<p style="margin:8px 0 4px;font-weight:600">Recount opportunities (${items.length})</p>
<table style="border-collapse:collapse;width:100%;font-size:12.5px;margin:0 0 4px">
<thead><tr style="text-align:left;border-bottom:2px solid #ccc"><th style="padding:3px 10px 3px 0">WRIN</th><th style="padding:3px 10px 3px 0">Description</th><th style="padding:3px 10px 3px 0">Class</th><th style="padding:3px 0">$ at risk</th></tr></thead>
<tbody>${recountRows}</tbody>
</table>`
    : `<p style="margin:8px 0 4px;color:#4a4">No uncounted-item gaps flagged — not a signal to skip the routine of recounting top stat/variance items for consistency.</p>`;
  return `<div style="margin:14px 0;padding-top:10px;border-top:1px solid #ddd">
<h4 style="margin:0 0 6px">${s.name || s.loc}</h4>
${table || '<p style="margin:0 0 8px;color:#888">No FOB data on record for this store yet.</p>'}
${recountHtml}
</div>`;
}

// One roll-up GROUP (buildEomDigest()'s per-group shape, src/engine/eom-digest.js) -> one email.
//
// `recipients` (owner req, 2026-10-29: "create a way for me to copy the context that's actually
// emailed to me currently... so I can just paste in the emails and email it out myself") -- this
// was originally written for Resend's sandbox-sender limitation (every recipient but the owner
// silently 403'd); as of 2026-12-07 the real constraint is resend-notify.mjs's
// EMAIL_DIGESTS_OWNER_ONLY_GATE, a deliberate owner-stated gate, not a Resend limitation -- the
// domain itself is verified and could deliver to everyone now. The stopgap value is identical
// either way: rendering the full resolved list INSIDE the one copy that does land (the owner's)
// turns that copy into a manual-forward tool -- open it, select the monospace list, paste into
// To/Bcc, forward the rest of the body. Harmless to leave in place once the gate lifts and every
// recipient starts receiving their own copy directly (optional to remove then, not required to).
export function buildDigestEmailContent(group, level, recipients = [], directoryWarning = null) {
  const levelLabel = LEVEL_LABELS[level] || level;
  const subject = `Meridian — ${levelLabel} EOM Digest: ${group.label}`;
  const recipientsBlock = recipients.length ? `<div style="margin:0 0 14px;padding:10px 14px;background:#fff8e1;border:1px dashed #f5bc00;border-radius:8px;font-size:11.5px;color:#555">
<strong>📬 Intended recipients (${recipients.length})</strong> — this copy currently reaches only you, by a deliberate owner-set gate (not a Resend limitation — the sending domain is verified). Copy the list below into your email client's To/Bcc field and forward/paste the rest of this message to send it yourself; once the gate lifts, every recipient gets their own copy automatically and this block goes away.<br>
<span style="font-family:ui-monospace,Menlo,monospace">${recipients.map(escapeHtml).join(', ')}</span>
</div>` : '';
  // 2026-12-15: an unseeded/unreachable org_contact_directory used to be indistinguishable from "no
  // recipients" (the block above simply vanished). Say so, in red, in the one copy that still lands.
  const directoryWarningBlock = directoryWarning ? `<div style="margin:0 0 14px;padding:10px 14px;background:#fdecea;border:1px solid #d93025;border-radius:8px;font-size:12px;color:#8a1c14">
<strong>⚠️ Recipient directory problem</strong> — ${escapeHtml(directoryWarning)} The intended-recipients list ${recipients.length ? 'above is INCOMPLETE' : 'could not be built'}; do not rely on it until this is fixed.
</div>` : '';

  const classRows = CLASS_ORDER.map(k => {
    const c = group.completion[k];
    const extra = [c.inProgress ? `${c.inProgress} in progress` : null, c.notStarted ? `${c.notStarted} not started` : null, c.na ? `${c.na} n/a` : null]
      .filter(Boolean).join(' · ');
    return `<tr><td style="padding:4px 12px 4px 0"><strong>${CLASS_LABELS[k]}</strong></td>` +
      `<td style="padding:4px 12px">${c.complete}/${c.total} complete</td>` +
      `<td style="padding:4px">${extra}</td></tr>`;
  }).join('');

  const openList = (group.openFoodCond || []).map(s => `<li>${s.name || s.loc}</li>`).join('');
  const worstList = (group.fob.worstStores || []).map(s => `<li>${s.name || s.loc}: +${s.gapPP}pp over target</li>`).join('');
  // dispatch #224 Task 6 — per-store detail, EVERY store in the group (decision 2: full detail
  // everywhere, not just District's own worst-5).
  const storesHtml = (group.stores || []).map(storeSectionHtml).join('');

  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:600px">
<h2 style="margin:0 0 4px">${levelLabel} EOM Digest — ${group.label}</h2>
${directoryWarningBlock}${recipientsBlock}
<p style="margin:0 0 16px;color:#555">${group.storeCount} store${group.storeCount === 1 ? '' : 's'}${group.daysLeft != null ? ` · ${group.daysLeft} day${group.daysLeft === 1 ? '' : 's'} left in the count window` : ''}</p>
<p style="margin:0 0 12px;font-weight:600">${group.headline}</p>
<table style="border-collapse:collapse;margin-bottom:16px">${classRows}</table>
${openList ? `<h3 style="margin:0 0 8px">Still open — Food/Condiment</h3><ul style="margin:0 0 12px;padding-left:20px">${openList}</ul>` : ''}
${group.uncountedValue ? `<p style="margin:0 0 12px">Open uncounted-item risk: ${money(group.uncountedValue)} (from each store's most recent fired notification this period — a store that hasn't fired one yet reads $0 here, which is "not yet observed," not "confirmed clean").</p>` : ''}
${group.fob.nWithFobData ? `<h3 style="margin:16px 0 8px">FOB vs target</h3>
<p style="margin:0 0 8px">Avg gap ${group.fob.avgGapPP != null ? `${group.fob.avgGapPP > 0 ? '+' : ''}${group.fob.avgGapPP}pp` : '—'} across ${group.fob.nWithFobData} store${group.fob.nWithFobData === 1 ? '' : 's'} with fresh FOB data — ${group.fob.overTargetCount} over target, ${group.fob.underTargetCount} at/under.</p>
${worstList ? `<ul style="margin:0 0 4px;padding-left:20px">${worstList}</ul>` : ''}` : ''}
${group.stores && group.stores.length ? `<h3 style="margin:20px 0 4px;border-top:2px solid #ccc;padding-top:12px">Per-store detail</h3>${storesHtml}` : ''}
</div>`;

  return { subject, html };
}

export async function sendDigestEmail(group, level, excludeEmails = []) {
  const recipients = await recipientsFor(level, group.key, group.stores || [], excludeEmails);
  // buildDigestEmailContent() renders the REAL recipients list in its own "📬 Intended
  // recipients" preview block regardless of the gate below -- see that function's own comment.
  const health = contactDirectoryHealth();
  const { subject, html } = buildDigestEmailContent(group, level, recipients, health.complete ? null : health.message);
  // Owner-only safety gate (resend-notify.mjs's EMAIL_DIGESTS_OWNER_ONLY_GATE) -- caps the
  // actual Resend send to the owner's own address only, until other users/recipients are ready.
  const sendTo = gateRecipients(recipients);
  // Gate lifted + nobody resolved: `[].every(Boolean)` below would report success having sent
  // NOTHING. That is the exact silent failure this table move must not introduce -- fail loudly.
  if (!sendTo.length) {
    console.error(`::error title=EOM digest has no recipients::[eom-digest-notify] ${level}/${group.key}: resolved 0 recipients -- ${health.message}`);
    return false;
  }
  const results = await Promise.all(sendTo.map(to => postResend({ to, subject, html })));
  return results.every(Boolean);
}
