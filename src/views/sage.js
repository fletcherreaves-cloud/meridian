// @ts-nocheck
import { confirmAction } from '../components/ConfirmDialog.js';
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { supabase, saveTask, saveFeatureRequest, loadSagePrompts, saveSagePrompt, deleteSagePrompt, updateSagePromptSchedule, setSagePromptShared, searchQsrKb } from '../lib/supabase.js';
import { escapeHtml as esc } from '../utils/fmt.js';
import { printHtml } from '../utils/print-html.js';
import { InfoIcon } from '../engine/forecast.js';
import { ModalShell, Z } from '../components/ModalShell.js';
// Cross-device cloud persistence (dispatch #187): reuse the SAME generic {data,savedAt}
// blob-sync helpers labor-tools.js/analytics.js already use for model_backtest_summary/
// dialed_in — CLAUDE.md's "check whether a helper exists before writing one." blob-sync.js
// is already the shared push/hydrate abstraction; no SAGE-specific wrapper needed.
import { pushBlob as _pushBlob, readBlobLocal as _readBlobLocal, hydrateBlob as _hydrateBlob } from '../lib/blob-sync.js';
import { callSageStream } from '../lib/sage-client.js';

const h = React.createElement;
const { useState: uSt, useRef: uRef, useEffect: uEf, useCallback: uCb, useMemo: uMemo } = React;

const amber = '#f59e0b';
const muted = '#6b7280';
const grn   = '#10b981';
const red   = '#ef4444';

const SAGE_THREAD_KEY = 'mf_sage_thread_v1';
const SAGE_SESSIONS_KEY = 'mf_sage_sessions_v1';   // archived past conversations (recoverable "tabs")
const SAGE_THREAD_SETTING = 'sage_thread';         // user_settings key — cloud mirror of the active thread
const SAGE_SESSIONS_SETTING = 'sage_sessions';     // user_settings key — cloud mirror of archived sessions

// SAGE_THREAD_KEY/SAGE_SESSIONS_KEY predate the {data,savedAt} cloud-sync envelope
// (dispatch #187) — existing localStorage may still hold a bare array from a pre-#187
// build. Treated as savedAt:0 (oldest) so it never wins a hydration comparison against a
// genuine timestamped write, local or cloud — mirrors blob-sync.js's own normalizeDialedIn
// legacy-shape handling for the pre-#118 dialed-in blob (same migration problem, same fix).
export function _normSageBlob(raw) {
  if (Array.isArray(raw)) return { data: raw, savedAt: 0 };
  if (raw && typeof raw === 'object' && Array.isArray(raw.data)) return { data: raw.data, savedAt: raw.savedAt || 0 };
  return { data: [], savedAt: 0 };
}

// Payload bound for archived sessions (dispatch #187, task 4 — "measure before shipping, cap
// only if genuinely large"). Measured: a synthetic-but-realistic 25-session archive (2-9 turns
// each, SAGE's actual answer length — ranked tables + root-cause + tiered action plans run
// long) serializes to 428 KB typical / 646 KB heavy-tail. That's well past "multiple hundred
// KB", so this caps TOTAL SERIALIZED SIZE, not just the pre-existing 25-session count cap —
// dropping the OLDEST sessions (end of the newest-first array) until back under budget. 300KB
// is comfortably under both a browser's localStorage quota and a reasonable per-save network
// payload, while still holding a real multi-conversation archive.
const SAGE_SESSIONS_MAX_BYTES = 300 * 1024;
function _byteLen(s) {
  try { return new TextEncoder().encode(s).length; } catch { return s.length; }
}
export function _capSessionsBySize(newestFirst, maxBytes = SAGE_SESSIONS_MAX_BYTES) {
  let arr = newestFirst;
  while (arr.length > 1 && _byteLen(JSON.stringify(arr)) > maxBytes) {
    arr = arr.slice(0, -1); // drop the oldest (last) session
  }
  return arr;
}

// #270 phase 1, defect #1 (most severe): this used to gate on ds.laborRows.length > 0 — the
// same manual-upload dependency the rest of this fix removes elsewhere, so a device with only
// cloud data (no manual upload, ever) concluded SAGE had "no data at all" and hid the
// data-driven empty-state copy + quick prompts entirely.
//
// Historically NOT using ds.loaded here even though it looks like the obvious fix: ds.loaded
// used to be ALSO laborRows-derived (`ds.loaded = ds.laborRows.length > 0` verbatim), so
// swapping to it would have traded one manual-only check for an identically-broken one under
// a different name. That wider bug — every `if (!ds.loaded)` gate across the app (analytics.js
// alone had 10+) potentially blocked on a device with cloud data and no manual upload — was
// out of this issue's stated phase-1 scope (SAGE's own summaries) and got its own fix later
// (engine/pipeline.js's dsHasData/annotateAutoFirstFlags, wired into App.js's setDs). ds.loaded
// is now itself auto-first-aware and would work here too, but sageHasData is left as its own
// explicit field list rather than swapped to it: it deliberately also checks ctrlRows (manual-
// only, not one of stream-freshness.js's STREAMS, so dsHasData doesn't check it) as a real
// SAGE-specific "has anything at all" signal, which is a genuine behavior difference, not
// leftover duplication to clean up blindly.
export function sageHasData(ds) {
  return !!(ds && (
    ds.qsrActSummaryRows?.length || ds.glimpseRows?.length || ds.cashRows?.length ||
    ds.qsrFobRows?.length || ds.salesLedgerRows?.length ||
    ds.opsCashRows?.length || ds.opsLaborRows?.length || ds.opsServiceRows?.length ||
    ds.ctrlRows?.length || ds.laborRows?.length || ds.schedRows?.length
  ));
}

// ── Edge Function call with SSE streaming — src/lib/sage-client.js (shared with
// coaching.js/analytics.js so those panels reuse the same already-deployed
// sage-chat Edge Function instead of requiring their own Anthropic API key) ────

// ── Markdown renderer ─────────────────────────────────────────────────────────
function renderInline(text) {
  // Bold (**text**) and inline code (`text`)
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/);
  if (parts.length === 1) return text;
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return h('strong', { key: i }, p.slice(2, -2));
    if (p.startsWith('`') && p.endsWith('`')) return h('code', { key: i, style: { fontFamily: 'monospace', background: 'var(--surf2)', padding: '1px 4px', borderRadius: 3, fontSize: '0.9em' } }, p.slice(1, -1));
    return p;
  });
}

function renderMarkdown(text) {
  if (!text) return [];
  const lines = text.split('\n');
  const elements = [];
  let tableLines = [];
  let inTable = false;
  let keyN = 0;
  const k = () => keyN++;

  const flushTable = () => {
    if (!tableLines.length) { inTable = false; return; }
    const rows = tableLines
      .filter(l => !/^\|[-:\s|]+\|?\s*$/.test(l))
      .map(l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));

    if (rows.length < 1) { tableLines = []; inTable = false; return; }
    const [header, ...body] = rows;
    // Right-align NUMERIC columns with tabular figures so data reads cleanly (the "clean app
    // format" — numbers left-aligned look messy). A column is numeric if most of its non-empty
    // body cells parse as a number ($, %, s, commas, parens, ± all allowed).
    const isNum = (s) => { const v = String(s).trim(); if (!v || v === '—' || v === '-') return null; return /^[-+±]?\$?\(?-?[\d,]*\.?\d+\)?\s*[%s×xkKmMbB]?$/.test(v.replace(/\s/g, '')); };
    const align = header.map((_, ci) => {
      let num = 0, tot = 0;
      for (const row of body) { const r = isNum(row[ci]); if (r === null) continue; tot++; if (r) num++; }
      return tot > 0 && num / tot >= 0.6 ? 'right' : 'left';
    });
    elements.push(
      h('div', { key: k(), style: { overflowX: 'auto', margin: '8px 0' } },
        h('table', { style: { borderCollapse: 'collapse', fontSize: 11, width: 'max-content', minWidth: '100%' } },
          h('thead', null, h('tr', null,
            header.map((cell, i) => h('th', { key: i, style: {
              padding: '5px 10px', background: 'rgba(245,158,11,.1)', color: amber,
              fontWeight: 700, textAlign: align[i], border: '1px solid var(--bdr)',
              fontSize: 10, textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap',
            } }, cell))
          )),
          h('tbody', null,
            body.map((row, ri) => h('tr', { key: ri },
              row.map((cell, ci) => h('td', { key: ci, style: {
                padding: '4px 10px', border: '1px solid var(--bdr)', fontSize: 11,
                color: 'var(--text,#f1f5f9)', textAlign: align[ci] || 'left',
                fontVariantNumeric: align[ci] === 'right' ? 'tabular-nums' : 'normal',
                whiteSpace: align[ci] === 'right' ? 'nowrap' : 'normal',
                background: ri % 2 === 0 ? 'transparent' : 'var(--surf2)',
              } }, renderInline(cell)))
            ))
          )
        )
      )
    );
    tableLines = []; inTable = false;
  };

  for (const line of lines) {
    const t = line.trim();

    if (t.startsWith('|')) { inTable = true; tableLines.push(t); continue; }
    if (inTable) flushTable();

    if (!t) { elements.push(h('div', { key: k(), style: { height: 6 } })); continue; }
    if (t === '---' || t === '***' || t.match(/^─+$/)) {
      elements.push(h('hr', { key: k(), style: { border: 'none', borderTop: '1px solid var(--bdr)', margin: '10px 0' } }));
      continue;
    }
    if (t.startsWith('### ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 700, fontSize: 13, color: 'var(--text,#f1f5f9)', marginTop: 10, marginBottom: 3 } }, renderInline(t.slice(4))));
      continue;
    }
    if (t.startsWith('## ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 700, fontSize: 14, color: amber, marginTop: 14, marginBottom: 4, borderBottom: '1px solid rgba(245,158,11,.2)', paddingBottom: 3 } }, renderInline(t.slice(3))));
      continue;
    }
    if (t.startsWith('# ')) {
      elements.push(h('div', { key: k(), style: { fontWeight: 900, fontSize: 16, marginTop: 14, marginBottom: 6 } }, renderInline(t.slice(2))));
      continue;
    }
    if (t.startsWith('- ') || t.startsWith('• ') || t.startsWith('* ')) {
      elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 2, paddingLeft: 8 } },
        h('span', { style: { color: amber, flexShrink: 0 } }, '•'),
        h('span', null, renderInline(t.slice(2))),
      )); continue;
    }
    const numMatch = t.match(/^(\d+)\. (.+)/);
    if (numMatch) {
      elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 2, paddingLeft: 8 } },
        h('span', { style: { color: muted, flexShrink: 0, minWidth: 20 } }, numMatch[1] + '.'),
        h('span', null, renderInline(numMatch[2])),
      )); continue;
    }
    // Tier markers
    if (t.startsWith('■')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: red, flexShrink: 0, fontWeight: 700 } }, '■'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }
    if (t.startsWith('▲')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: amber, flexShrink: 0, fontWeight: 700 } }, '▲'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }
    if (t.startsWith('○')) { elements.push(h('div', { key: k(), style: { display: 'flex', gap: 8, marginBottom: 4, paddingLeft: 6 } }, h('span', { style: { color: muted, flexShrink: 0, fontWeight: 700 } }, '○'), h('span', null, renderInline(t.slice(1).trimStart())))); continue; }

    elements.push(h('div', { key: k(), style: { marginBottom: 2, lineHeight: 1.65 } }, renderInline(t)));
  }
  if (inTable) flushTable();
  return elements;
}

// ── Markdown → HTML (for PDF print window) ───────────────────────────────────
function mdToHTML(text) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.match(/^\|.+\|$/)) {
      // collect table block
      const tLines = [];
      while (i < lines.length && lines[i].match(/^\|.+\|$/)) { tLines.push(lines[i]); i++; }
      const dataRows = tLines.filter(l => !l.match(/^\|[\s\-:|]+\|$/));
      const cells = dataRows.map(r => r.split('|').filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim()));
      if (cells.length) {
        const head = cells[0].map(c=>`<th>${esc(c)}</th>`).join('');
        const body = cells.slice(1).map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('');
        out.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
      }
      continue;
    }
    // Escape each text segment BEFORE wrapping it in tags. For the paragraph case
    // the markdown transforms run on the escaped text — ** and ` are not escaped,
    // so bold/code still render, but any literal < & > in SAGE's answer is inert.
    if (line.startsWith('## ')) out.push(`<h2>${esc(line.slice(3))}</h2>`);
    else if (line.startsWith('# ')) out.push(`<h1>${esc(line.slice(2))}</h1>`);
    else if (line.startsWith('### ')) out.push(`<h3>${esc(line.slice(4))}</h3>`);
    else if (line.startsWith('---')) out.push('<hr/>');
    else if (line.startsWith('■ ')) out.push(`<p class="t1"><strong>■</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('▲ ')) out.push(`<p class="t2"><strong>▲</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('○ ')) out.push(`<p class="t3"><strong>○</strong> ${esc(line.slice(2))}</p>`);
    else if (line.startsWith('- ')) out.push(`<li>${esc(line.slice(2))}</li>`);
    else if (/^\d+\.\s/.test(line)) out.push(`<li>${esc(line.replace(/^\d+\.\s/,''))}</li>`);
    else if (!line.trim()) out.push('<br/>');
    else out.push(`<p>${esc(line).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`(.+?)`/g,'<code>$1</code>')}</p>`);
    i++;
  }
  return out.join('\n');
}

// ── Extract markdown tables → array of {header, rows} ────────────────────────
function extractTables(text) {
  const tables = [];
  const lines = text.split('\n');
  let cur = [];
  for (const line of lines) {
    if (line.match(/^\|.+\|$/)) { cur.push(line); }
    else if (cur.length) { tables.push(cur); cur = []; }
  }
  if (cur.length) tables.push(cur);
  return tables.map(tLines => {
    const data = tLines
      .filter(l => !l.match(/^\|[\s\-:|]+\|$/))
      .map(r => r.split('|').filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim()));
    return data;
  }).filter(t => t.length > 1);
}

// ── Feature A: turn a SAGE data issue into a Task / Feature Request ───────────
// Maps a SAGE answer to its likely data source (tool + table) so the ticket +
// troubleshooting prompt carry the pertinent details.
const DATA_SOURCES = [
  { kw: /\b(sales|revenue|guest count|\bgc\b|drive.?thru|\bdt\b|oepe|kvs|speed of service|transactions|tickets)\b/i, tool: 'query_daily_activity', table: 'qsr_daily_activity', label: 'Daily Activity (sales / DT / speed)' },
  { kw: /\b(labor|vlh|schedul|hours|tpph|tpmh|crew|fixed labor|floor)\b/i, tool: 'query_lifelenz_labor', table: 'lifelenz_schedule', label: 'LifeLenz labor / scheduling' },
  { kw: /\b(forecast|mape|projection accuracy|snapshot|model accuracy)\b/i, tool: 'query_forecast_snapshots', table: 'forecast_snapshots', label: 'Forecast snapshots' },
  { kw: /\b(promo|promotion|discount|coupon|give.?away|roi|paying off|margin.*(spend|give))\b/i, tool: 'query_promo_roi', table: 'daily_glimpse_daily / ctrl_rows', label: 'Promo / Discount ROI' },
  { kw: /\b(recount|re-count|eom close|end.?of.?month (invent|count)|item variance|count ledger)\b/i, tool: 'query_eom_recount_impact', table: 'qsr_raw_item_detail', label: 'EOM recount / FOB impact' },
  { kw: /\b(osat|smg|voice|guest satisfaction|customer satisfaction|top.?2|accuracy b2b|b2b)\b/i, tool: 'query_smg', table: 'smg_fullscale', label: 'SMG VOICE (OSAT / B2B)' },
];
const detectSource = text => DATA_SOURCES.find(s => s.kw.test(text || '')) || null;
// Language that suggests SAGE couldn't get the data (→ a troubleshooting Task).
const FAIL_RE = /\b(no data|don'?t have|do not have|unable to|couldn'?t|could not|can'?t|cannot|not available|isn'?t available|no access|missing|returned (no|0|zero)|no (results|rows|records|data)|not found|don'?t see|do not see|not enough data|insufficient data|error|failed)\b/i;
const looksLikeFailure = text => FAIL_RE.test(text || '');

function buildTroubleshootPrompt(question, answer, src) {
  const a = (answer || '').replace(/\s+/g, ' ').trim().slice(0, 800);
  return [
    'Investigate a SAGE data issue in Meridian.', '',
    'USER ASKED:', question || '(unknown)', '',
    'SAGE RESPONDED (excerpt):', a, '',
    'LIKELY SOURCE: ' + (src ? `${src.label} — edge tool \`${src.tool}\`, table \`${src.table}\`` : 'unknown — infer from the question'), '',
    'TROUBLESHOOT:',
    '1. Reproduce: query the tool/loader for the same store(s) and date(s) the user asked about.',
    '2. Loader check (src/lib/supabase.js): 1000-row Supabase cap must be paginated; loc must be NSN zero-padded to 7 chars; verify the date filters.',
    `3. Freshness: is ${src ? '`' + src.table + '`' : 'the source table'} actually populated for that window? (the daily GitHub Action sync may have failed).`,
    `4. Edge tool (supabase/functions/sage-chat/index.ts): check ${src ? '`' + src.tool + '`' : 'the relevant tool'} arg mapping + is_error handling.`,
    '5. Root-cause, fix, and report what was wrong and the fix.',
  ].join('\n');
}

// Thin affirmations ("yes please", "go ahead") aren't the real prompt — when the
// user logs an answer that followed one, we want the SUBSTANTIVE prompt behind it.
const AFFIRM_RE = /^\s*(yes|yep|yeah|ya|sure|ok(ay)?|k|go ahead|do it|please|yes[,! ]*please|sounds good|proceed|continue|correct|right|agreed|absolutely|👍|👌)\b[\s.!]*$/i;
// Build the log context for the assistant message at index i: the substantive user
// prompt (walking back past affirmations) + the last few turns of the exchange, so a
// multi-prompt session is captured accurately — not just a "Yes, please" follow-up.
function buildLogTarget(messages, i) {
  const answer = (messages[i] && messages[i].content) || '';
  const immediate = (messages[i - 1] && messages[i - 1].role === 'user') ? messages[i - 1].content : '';
  let primary = immediate;
  if (!immediate || AFFIRM_RE.test(immediate.trim()) || immediate.trim().length < 12) {
    for (let j = i - 2; j >= 0; j--) {
      const m = messages[j];
      if (m.role === 'user' && !AFFIRM_RE.test((m.content || '').trim()) && (m.content || '').trim().length >= 12) { primary = m.content; break; }
    }
  }
  const conversation = messages.slice(Math.max(0, i - 5), i + 1)
    .map(m => (m.role === 'user' ? 'You: ' : 'SAGE: ') + (m.content || '').replace(/\s+/g, ' ').trim())
    .join('\n');
  return { question: primary || immediate, immediate, conversation, answer };
}

// Panel-contract round 2 (Task #72) -- converted to ModalShell (was a hand-rolled backdrop/
// card, the exact pattern src/__tests__/ratchet-modal-backdrop-bypass.test.js's R7 flags).
// zIndex:2100 preserved explicitly (ModalShell's default is Z.modal=300) -- this modal and its
// sibling PromptLibraryModal (still hand-rolled, not touched this pass) both stack above SAGE's
// own composer/chat surface, which itself sits at a high z-index; changing that silently would
// risk this modal rendering BEHIND the chat panel it's meant to cover.
export function LogIssueModal({ question, answer, conversation, onClose }) {
  const src = detectSource((question || '') + ' ' + (answer || ''));
  const [dest, setDest] = uSt(looksLikeFailure(answer) ? 'task' : 'fr');
  const [title, setTitle] = uSt(('SAGE data issue: ' + (question || '').trim()).slice(0, 80));
  const [priority, setPriority] = uSt('high');
  const troubleshoot = buildTroubleshootPrompt(question, answer, src);
  const context = [
    'Reported from SAGE.',
    src ? 'Likely source: ' + src.label + ' (tool ' + src.tool + ', table ' + src.table + ').' : 'Source: unknown.',
    '', 'Prompt: ' + (question || '(unknown)'),
    conversation ? '\nConversation:\n' + conversation : '',
    '', 'SAGE said: ' + (answer || '').replace(/\s+/g, ' ').trim().slice(0, 600),
  ].filter(Boolean).join('\n');
  const [notes, setNotes] = uSt(troubleshoot);
  const [saving, setSaving] = uSt(false);
  const [msg, setMsg] = uSt('');

  const doSave = async () => {
    if (!title.trim()) { setMsg('Title required'); return; }
    setSaving(true); setMsg('Saving…');
    let res;
    if (dest === 'task') {
      res = await saveTask({ title: title.trim(), description: context, notes,
        tier: 2, priority: priority === 'high' ? 1 : priority === 'low' ? 3 : 2, status: 'backlog', source: 'sage' });
    } else {
      res = await saveFeatureRequest({ title: title.trim(), description: context, dev_notes: notes,
        category: 'Data', priority, status: 'idea', submitted_by: 'SAGE', votes: 0, is_seed: false });
    }
    setSaving(false);
    if (res == null || (res.errors && res.errors.length)) { setMsg('⚠ ' + ((res && res.errors && res.errors[0]) || 'Save failed — is the table created?')); return; }
    setMsg('✓ Saved to ' + (dest === 'task' ? 'Task Queue' : 'Feature Requests'));
    setTimeout(onClose, 900);
  };

  const fld = { width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '7px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 6, color: 'var(--text,#f1f5f9)', fontFamily: 'inherit' };
  const seg = (val, label, hint) => h('button', { onClick: () => setDest(val), title: hint, style: { flex: 1, padding: '7px 9px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700, border: '1px solid ' + (dest === val ? amber : 'var(--bdr)'), background: dest === val ? 'rgba(245,158,11,.14)' : 'transparent', color: dest === val ? amber : muted } }, label);

  return h(ModalShell, { title: '🐞 Log this as an issue', onClose, maxWidth: 560, zIndex: 2100, closeOnBackdrop: true },
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Turn SAGE’s response into a tracked ticket with a ready-to-run troubleshooting prompt.' + (src ? ' Detected source: ' + src.label + '.' : '')),
      h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: muted, marginBottom: 5 } }, 'Where should this go?'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 4 } },
        seg('task', '🔧 Task Queue', 'A bug / troubleshooting task (a data pull that failed or returned nothing).'),
        seg('fr', '💡 Feature Request', 'A capability gap — data or an answer SAGE can’t provide yet.')),
      h('div', { style: { fontSize: 9.5, color: muted, marginBottom: 12 } }, dest === 'task' ? 'Suggested: this reads like a data-pull failure to troubleshoot.' : 'Suggested: this reads like a capability to add.'),
      h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4 } }, 'Title'),
      h('input', { value: title, onChange: e => setTitle(e.target.value), style: { ...fld, marginBottom: 10 } }),
      h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4, display: 'flex', justifyContent: 'space-between' } }, h('span', null, dest === 'task' ? 'Notes (troubleshooting prompt — paste to Claude Code)' : 'Dev notes (troubleshooting prompt)'), h('span', { style: { fontWeight: 400, fontStyle: 'italic' } }, 'editable')),
      h('textarea', { value: notes, onChange: e => setNotes(e.target.value), rows: 9, style: { ...fld, fontFamily: 'var(--mono,monospace)', fontSize: 11, resize: 'vertical', marginBottom: 10 } }),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontSize: 10, fontWeight: 700, color: muted } }, 'Priority'),
        h('select', { value: priority, onChange: e => setPriority(e.target.value), style: { ...fld, width: 'auto', padding: '5px 8px', colorScheme: 'dark' } },
          h('option', { value: 'high' }, 'High'), h('option', { value: 'medium' }, 'Medium'), h('option', { value: 'low' }, 'Low')),
        h('span', { style: { flex: 1, fontSize: 10, color: msg.startsWith('⚠') ? red : grn } }, msg),
        h('button', { onClick: onClose, style: { padding: '6px 12px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Cancel'),
        h('button', { onClick: doSave, disabled: saving, style: { padding: '6px 16px', borderRadius: 6, border: 'none', background: amber, color: '#000', fontSize: 11, fontWeight: 800, cursor: saving ? 'default' : 'pointer' } }, saving ? '…' : 'Create')));
}

// ── QSRSoft KB viewer — search + read the vendor's Help Center corpus (qsrsoft_kb) ──────────────
// Same corpus SAGE grounds on (search_qsr_kb). Lets the owner browse the docs directly and, from any
// article, hand it to SAGE to explain in plain English against their own operation.
function KbViewerModal({ onClose, onAskSage }) {
  const [q, setQ] = uSt('');
  const [results, setResults] = uSt([]);
  const [busy, setBusy] = uSt(false);
  const [open, setOpen] = uSt(null);   // the expanded article
  const [ran, setRan] = uSt(false);
  const run = uCb(async (term) => {
    const t = (term != null ? term : q).trim();
    if (!t) { setResults([]); setRan(false); return; }
    setBusy(true); setRan(true); setOpen(null);
    try { setResults(await searchQsrKb(t, { limit: 30 }) || []); } catch { setResults([]); }
    setBusy(false);
  }, [q]);
  const card = { background: 'var(--surf,#0f1117)', border: '1px solid var(--bdr)', borderRadius: 10, width: '100%', maxWidth: 720, maxHeight: '86vh', overflow: 'auto', padding: 18, position: 'relative' };
  return createPortal(
    h('div', { onClick: onClose, style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.72)', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 } },
      h('div', { onClick: e => e.stopPropagation(), style: card },
        h('button', { onClick: onClose, style: { position: 'absolute', top: 12, right: 12, background: 'none', border: 'none', color: muted, fontSize: 18, cursor: 'pointer', lineHeight: 1 } }, '✕'),
        h('div', { style: { fontSize: 14, fontWeight: 800, color: 'var(--text,#f1f5f9)', marginBottom: 2 } }, '📖 QSRSoft Help Center'),
        h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Search the vendor\'s own docs — reports, eBOS, DAR, food cost, inventory, forms. Same corpus SAGE cites.'),
        h('div', { style: { display: 'flex', gap: 7, marginBottom: 12 } },
          h(SearchInput, { value: q, autoFocus: true, placeholder: 'e.g. stat variance, OEPE, raw item report, red model…',
            onChange: e => setQ(e.target.value), onKeyDown: e => { if (e.key === 'Enter') run(); },
            style: { flex: 1, background: 'var(--surf2,#161a22)', border: '1px solid var(--bdr)', borderRadius: 7, padding: '8px 10px', color: 'var(--text,#f1f5f9)', fontSize: 13 } }),
          h('button', { onClick: () => run(), disabled: busy, style: { background: amber, color: '#000', border: 'none', borderRadius: 7, padding: '8px 16px', fontWeight: 800, fontSize: 12, cursor: busy ? 'default' : 'pointer' } }, busy ? '…' : 'Search')),
        busy && h('div', { style: { color: muted, fontSize: 12, padding: '10px 2px' } }, 'Searching…'),
        !busy && ran && !results.length && h('div', { style: { color: muted, fontSize: 12, padding: '10px 2px' } }, `No articles matched "${q}". Try different terms.`),
        !busy && h('div', null, results.map((a, i) => {
          const isOpen = open === i;
          return h('div', { key: a.id || i, style: { border: '1px solid var(--bdr)', borderRadius: 8, marginBottom: 7, background: 'var(--surf2,#161a22)', overflow: 'hidden' } },
            h('div', { onClick: () => setOpen(o => o === i ? null : i), style: { padding: '9px 11px', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'baseline' } },
              h('span', { style: { color: amber, fontSize: 11 } }, isOpen ? '▾' : '▸'),
              h('div', { style: { flex: 1 } },
                h('div', { style: { fontSize: 12.5, fontWeight: 700, color: 'var(--text,#f1f5f9)' } }, a.title || '(untitled)'),
                h('div', { style: { fontSize: 10, color: muted, marginTop: 1 } }, [a.category, a.section].filter(Boolean).join(' · ')))),
            isOpen && h('div', { style: { padding: '2px 12px 11px', borderTop: '1px solid var(--bdr)' } },
              h('div', { style: { fontSize: 12, color: 'var(--text2,#cbd5e1)', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto', marginTop: 8 } }, (a.bodyText || '').trim() || '(no text captured)'),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                h('button', { onClick: () => onAskSage(a), style: { background: 'transparent', border: `1px solid ${amber}`, color: amber, borderRadius: 6, padding: '5px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' } }, '🧠 Explain with SAGE'),
                a.htmlUrl && h('a', { href: a.htmlUrl, target: '_blank', rel: 'noreferrer', style: { color: muted, fontSize: 11, alignSelf: 'center', textDecoration: 'underline' } }, 'Open in QSRSoft ↗'))));
        })))),
    document.body);
}

function PromptLibraryModal({ prompts, currentInput, sessionPrompts = [], userRole, userName, onClose, onUse, onRun, onRefresh }) {
  // Locked to Admin/Owner (owner-stated 2026-09-03, "Admin/Developer" in intent -- 'developer' is
  // not a real profiles.role value, corrected RBAC audit 2026-09-16, same fix as
  // src/views/task-queue.js and src/views/management.js). This is a UI convenience only; the real
  // enforcement boundary is the sage_prompts_guard DB trigger
  // (schema-sage-prompts-sharing.sql + schema-sage-prompts-role-fix.sql), which rejects a
  // non-privileged share attempt outright.
  const canShare = userRole === 'admin' || userRole === 'owner';
  const creatorLabel = userName || 'Unknown';
  // Org-level byline for the SHARED badge, not the sharer's personal name (owner-stated
  // 2026-09-03) -- cleaner for a stranger encountering the badge who wouldn't know who a
  // personal name refers to, and reads correctly once a second operator is on the platform.
  // "Development Team" over the product name ("Meridian BI") -- a team can plausibly SHARE
  // something, a product name reads oddly as the subject of "Shared by ___".
  // Private/unshared prompts still show the real creatorLabel above -- only the shared byline
  // is org-generic.
  const ORG_SHARE_LABEL = 'Development Team';
  // Editable draft — NO longer gated on the SAGE composer having text. Prefilled from
  // the composer when it has text, but you can always type/paste a prompt to save here.
  const [draft, setDraft] = uSt((currentInput || '').trim());
  const [title, setTitle] = uSt('');
  const [msg, setMsg] = uSt('');
  const [busy, setBusy] = uSt(false);
  const [sel, setSel] = uSt(() => new Set());   // indices of this chat's prompts selected for combine/save
  const canSave = (draft || '').trim().length > 0;
  // Save is always clickable — validate on click and surface WHY it can't save,
  // instead of a silently-disabled button (the "Save was not enabled" report).
  const saveCurrent = async () => {
    if (!canSave) { setMsg('⚠ Type or paste a prompt above first'); return; }
    setBusy(true); setMsg('Saving…');
    try {
      const res = await saveSagePrompt({ title: (title.trim() || draft.trim().slice(0, 48)), promptText: draft.trim(), createdBy: creatorLabel });
      if (res == null || (res.errors && res.errors.length)) { setMsg('⚠ ' + ((res && res.errors && res.errors[0]) || 'Save failed — is the sage_prompts table created?')); return; }
      setTitle(''); setDraft(''); setMsg('✓ Saved'); onRefresh();
      setTimeout(() => setMsg(''), 1500);
    } catch (e) {
      setMsg('⚠ ' + (e?.message || 'Save failed'));
    } finally { setBusy(false); }
  };
  // Distinct prompts used in THIS chat (newest first), for multi-select save/combine.
  const chatPrompts = uMemo(() => {
    const seen = new Set(), out = [];
    for (let i = sessionPrompts.length - 1; i >= 0; i--) {
      const p = (sessionPrompts[i] || '').trim();
      if (p && !seen.has(p)) { seen.add(p); out.push(p); }
    }
    return out;
  }, [sessionPrompts]);
  const toggleSel = i => setSel(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const selectedTexts = () => chatPrompts.filter((_, i) => sel.has(i));
  const combineIntoDraft = () => {
    const picks = selectedTexts(); if (!picks.length) { setMsg('⚠ Select at least one prompt below'); return; }
    setDraft(picks.map((p, i) => (picks.length > 1 ? `${i + 1}. ${p}` : p)).join('\n\n'));
    setMsg('Combined ' + picks.length + ' prompt' + (picks.length > 1 ? 's' : '') + ' — edit a title & Save');
  };
  const saveSelectedSeparately = async () => {
    const picks = selectedTexts(); if (!picks.length) { setMsg('⚠ Select at least one prompt below'); return; }
    setBusy(true); setMsg('Saving ' + picks.length + '…');
    try {
      for (const p of picks) await saveSagePrompt({ title: p.slice(0, 48), promptText: p, createdBy: creatorLabel });
      setSel(new Set()); setMsg('✓ Saved ' + picks.length); onRefresh();
      setTimeout(() => setMsg(''), 1500);
    } catch (e) { setMsg('⚠ ' + (e?.message || 'Save failed')); }
    finally { setBusy(false); }
  };
  const del = async (p) => {
    if (!(await confirmAction({ title: 'Delete this saved prompt?', body: `${p.title || 'It'} will be gone for good${p.scheduleEnabled ? ', and its scheduled runs stop' : ''}.`, confirmLabel: 'Delete' }))) return;
    await deleteSagePrompt(p.id); onRefresh(); };
  const toggleShared = async (p) => {
    setBusy(true);
    const res = await setSagePromptShared(p.id, !p.shared, ORG_SHARE_LABEL);
    if (res && res.errors && res.errors.length) setMsg('⚠ ' + res.errors[0]);
    onRefresh(); setBusy(false);
  };
  const [schedFor, setSchedFor] = uSt(null);   // prompt id whose schedule editor is open
  const [sdraft, setSdraft] = uSt({ freq: 'daily', hour: 13, dow: 1 });
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const schedLabel = p => p.scheduleEnabled ? '⏰ ' + ((p.scheduleFreq === 'weekly') ? DOW[p.scheduleDow || 0] : 'Daily') + ' ' + String(p.scheduleHour == null ? 0 : p.scheduleHour).padStart(2, '0') + ':00 UTC' : null;
  const openSched = p => { setSdraft({ freq: p.scheduleFreq || 'daily', hour: p.scheduleHour != null ? p.scheduleHour : 13, dow: p.scheduleDow != null ? p.scheduleDow : 1 }); setSchedFor(p.id); };
  const saveSched = async (p) => { await updateSagePromptSchedule(p.id, { enabled: true, hour: +sdraft.hour, freq: sdraft.freq, dow: +sdraft.dow }); setSchedFor(null); onRefresh(); };
  const clearSched = async (p) => { await updateSagePromptSchedule(p.id, { enabled: false }); setSchedFor(null); onRefresh(); };
  const fld = { width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '7px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 6, color: 'var(--text,#f1f5f9)', fontFamily: 'inherit' };
  const miniSel = { fontSize: 10.5, padding: '3px 6px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: 5, color: 'var(--text,#f1f5f9)', colorScheme: 'dark' };
  return h('div', { onClick: onClose, style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 2100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 } },
    h('div', { onClick: e => e.stopPropagation(), style: { background: 'var(--surf,#1e293b)', border: '1px solid var(--bdr)', borderRadius: 12, width: 'min(560px,96vw)', maxHeight: '88vh', overflowY: 'auto', padding: 16, boxShadow: '0 16px 56px rgba(0,0,0,.5)' } },
      h('div', { style: { fontSize: 14, fontWeight: 800, color: 'var(--text,#f1f5f9)', marginBottom: 2 } }, '📚 Prompt library'),
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Save prompts you run often; use, re-run, or schedule them to run automatically. Scheduled results land on the At-A-Glance “Scheduled Runs” tile.'),
      h('div', { style: { marginBottom: 6 } },
        h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, marginBottom: 4 } }, 'Save a prompt' + (currentInput && currentInput.trim() ? ' (pre-filled from SAGE)' : '')),
        h('textarea', { value: draft, onChange: e => setDraft(e.target.value), placeholder: 'Type or paste a prompt to save…', rows: 3, style: { ...fld, resize: 'vertical', minHeight: 54, lineHeight: 1.4 } }),
        h('div', { style: { display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' } },
          h('input', { value: title, onChange: e => setTitle(e.target.value), placeholder: 'Optional title…', style: { ...fld, flex: 1 } }),
          // Always clickable — saveCurrent validates and explains, so an empty draft never leaves a dead-looking button.
          h('button', { onClick: saveCurrent, disabled: busy, style: { padding: '7px 14px', borderRadius: 6, border: 'none', background: canSave ? amber : 'rgba(245,158,11,.25)', color: canSave ? '#000' : 'rgba(245,158,11,.85)', fontSize: 11, fontWeight: 800, cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap', opacity: busy ? 0.6 : 1 } }, busy ? '…' : '★ Save'))),
      msg && h('div', { style: { fontSize: 10, color: msg.startsWith('⚠') ? red : grn, marginBottom: 8 } }, msg),
      // This chat's prompts — multi-select to save individually or combine into one saved prompt.
      chatPrompts.length > 0 && h('div', { style: { marginBottom: 8, border: '1px solid var(--bdr)', borderRadius: 8, padding: '8px 10px', background: 'var(--surf2)' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, flex: 1 } }, 'This chat\'s prompts' + (sel.size ? ' · ' + sel.size + ' selected' : '')),
          h('button', { onClick: combineIntoDraft, disabled: busy, title: 'Combine the selected prompts into the box above to edit & save as one', style: { fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, cursor: 'pointer', whiteSpace: 'nowrap' } }, '⧉ Combine → edit'),
          h('button', { onClick: saveSelectedSeparately, disabled: busy, title: 'Save each selected prompt as its own library entry', style: { fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 5, border: 'none', background: amber, color: '#000', cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap' } }, '★ Save each')),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto' } },
          ...chatPrompts.map((p, i) => h('label', { key: i, style: { display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 11, color: 'var(--text,#f1f5f9)', cursor: 'pointer', padding: '3px 2px' } },
            h('input', { type: 'checkbox', checked: sel.has(i), onChange: () => toggleSel(i), style: { marginTop: 2, accentColor: amber, cursor: 'pointer' } }),
            h('span', { style: { flex: 1, lineHeight: 1.35, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' } }, p))))),
      h('div', { style: { borderTop: '1px solid var(--bdr)', margin: '8px 0' } }),
      !prompts.length
        ? h('div', { style: { fontSize: 11, color: muted, textAlign: 'center', padding: '20px 0' } }, 'No saved prompts yet.')
        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            ...prompts.map(p => h('div', { key: p.id, style: { border: '1px solid ' + (p.scheduleEnabled ? 'rgba(245,158,11,.3)' : 'var(--bdr)'), borderRadius: 8, padding: '8px 10px', background: 'var(--surf2)' } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 } },
                h('div', { style: { fontSize: 12, fontWeight: 700, color: 'var(--text,#f1f5f9)', flex: 1 } }, p.title),
                p.shared && h('span', { title: p.sharedBy ? ('Shared by ' + p.sharedBy) : 'Shared with your organization', style: { fontSize: 9, fontWeight: 700, color: '#22c55e', background: 'rgba(34,197,94,.14)', borderRadius: 99, padding: '1px 7px' } }, '🌐 Shared'),
                schedLabel(p) && h('span', { title: 'Auto-runs on this schedule', style: { fontSize: 9, fontWeight: 700, color: amber, background: 'rgba(245,158,11,.14)', borderRadius: 99, padding: '1px 7px' } }, schedLabel(p))),
              h('div', { style: { fontSize: 10.5, color: muted, marginBottom: 6, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, (p.promptText || '').slice(0, 220)),
              h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
                h('button', { onClick: () => onRun(p.promptText), style: { padding: '3px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' } }, '▶ Run'),
                h('button', { onClick: () => onUse(p.promptText), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, 'Use'),
                h('button', { onClick: () => (schedFor === p.id ? setSchedFor(null) : openSched(p)), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid ' + (p.scheduleEnabled ? 'rgba(245,158,11,.4)' : 'var(--bdr)'), background: 'transparent', color: p.scheduleEnabled ? amber : muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, '⏰ Schedule'),
                canShare && h('button', { onClick: () => toggleShared(p), disabled: busy, title: p.shared ? 'Remove from the shared organization library' : 'Share with everyone in your organization', style: { padding: '3px 10px', borderRadius: 5, border: '1px solid rgba(34,197,94,.35)', background: 'transparent', color: '#22c55e', fontSize: 10.5, fontWeight: 600, cursor: busy ? 'default' : 'pointer' } }, p.shared ? '🌐 Unshare' : '🌐 Share'),
                h('button', { onClick: () => del(p), title: 'Delete', style: { padding: '3px 9px', borderRadius: 5, border: '1px solid rgba(239,68,68,.25)', background: 'transparent', color: red, fontSize: 10.5, fontWeight: 600, cursor: 'pointer', marginLeft: 'auto' } }, 'Delete')),
              // Inline schedule editor
              schedFor === p.id && h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--bdr)' } },
                h('span', { style: { fontSize: 10, color: muted } }, 'Run'),
                h('select', { value: sdraft.freq, onChange: e => setSdraft(d => ({ ...d, freq: e.target.value })), style: miniSel }, h('option', { value: 'daily' }, 'Daily'), h('option', { value: 'weekly' }, 'Weekly')),
                sdraft.freq === 'weekly' && h('select', { value: sdraft.dow, onChange: e => setSdraft(d => ({ ...d, dow: +e.target.value })), style: miniSel }, ...DOW.map((d, i) => h('option', { key: i, value: i }, d))),
                h('span', { style: { fontSize: 10, color: muted } }, 'at'),
                h('select', { value: sdraft.hour, onChange: e => setSdraft(d => ({ ...d, hour: +e.target.value })), style: miniSel }, ...Array.from({ length: 24 }, (_, i) => h('option', { key: i, value: i }, String(i).padStart(2, '0') + ':00'))),
                h('span', { style: { fontSize: 9, color: muted } }, 'UTC'),
                h('button', { onClick: () => saveSched(p), style: { padding: '3px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer', marginLeft: 'auto' } }, 'Set'),
                p.scheduleEnabled && h('button', { onClick: () => clearSched(p), style: { padding: '3px 10px', borderRadius: 5, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, 'Turn off'))))),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 12 } },
        h('button', { onClick: onClose, style: { padding: '6px 14px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'transparent', color: muted, fontSize: 11, fontWeight: 600, cursor: 'pointer' } }, 'Close'))));
}

// ── Message bubble ────────────────────────────────────────────────────────────
function MsgBubble({ msg, streaming, onLog, onSavePrompt }) {
  const isUser = msg.role === 'user';
  const [copied, setCopied] = uSt(false);

  const content = isUser
    ? (msg.display || msg.content)   // seeded messages keep the clean prompt visible; the report context rides along invisibly
    : h('div', { style: { fontSize: 13 } }, ...renderMarkdown(msg.content));

  function handleCopy() {
    navigator.clipboard.writeText(msg.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleEmail() {
    const subject = encodeURIComponent('SAGE Analysis');
    const body = encodeURIComponent(msg.content);
    window.open(`mailto:fletcher.reaves@mcreaves.com?subject=${subject}&body=${body}`);
  }

  function handlePDF() {
    const date = new Date().toISOString().slice(0,10);
    const html = `<!DOCTYPE html><html><head><title>SAGE ${date}</title><style>
      body{font-family:Arial,sans-serif;font-size:12px;color:#111;max-width:760px;margin:40px auto;line-height:1.7}
      h1{font-size:20px;margin:20px 0 8px}h2{font-size:15px;border-bottom:2px solid #f5bc00;padding-bottom:4px;margin:18px 0 8px}h3{font-size:13px;margin:14px 0 6px}
      table{border-collapse:collapse;width:100%;margin:12px 0;font-size:11px}
      th{background:#f5bc00;color:#111;padding:6px 10px;text-align:left;font-weight:700}
      td{border:1px solid #ccc;padding:5px 10px}tr:nth-child(even){background:#f9f9f9}
      hr{border:none;border-top:1px solid #ddd;margin:14px 0}code{background:#f0f0f0;padding:1px 4px;border-radius:3px}
      .t1{color:#c0392b;margin:4px 0}.t2{color:#d35400;margin:4px 0}.t3{color:#7f8c8d;margin:4px 0}
      li{margin:3px 0}p{margin:4px 0}
      @media print{body{margin:20px}}
    </style></head><body><p style="color:#888;font-size:10px">SAGE Analysis · ${date}</p>${mdToHTML(msg.content)}</body></html>`;
    printHtml(html);
  }

  function handleExcel() {
    const date = new Date().toISOString().slice(0,10);
    const wb = XLSX.utils.book_new();
    const tables = extractTables(msg.content);
    if (tables.length) {
      tables.forEach((rows, i) => {
        const ws = XLSX.utils.aoa_to_sheet(rows);
        XLSX.utils.book_append_sheet(wb, ws, `Table ${i+1}`);
      });
    } else {
      const ws = XLSX.utils.aoa_to_sheet(msg.content.split('\n').map(l => [l]));
      XLSX.utils.book_append_sheet(wb, ws, 'SAGE Analysis');
    }
    XLSX.writeFile(wb, `sage-${date}.xlsx`);
  }

  const btnStyle = (active) => ({
    background: 'none',
    border: `1px solid ${active ? 'rgba(16,185,129,.4)' : 'var(--bdr)'}`,
    borderRadius: 4,
    color: active ? grn : muted,
    fontSize: 11,
    padding: '2px 9px',
    cursor: 'pointer',
    transition: 'color .15s, border-color .15s',
  });

  const actionBar = !isUser && !streaming && h('div', {
    style: { display: 'flex', gap: 6, marginTop: 6, paddingLeft: 4 }
  },
    h('button', { onClick: handleCopy, style: btnStyle(copied) }, copied ? '✓ Copied' : 'Copy'),
    h('button', { onClick: handleEmail, style: btnStyle(false) }, 'Email'),
    h('button', { onClick: handlePDF,   style: btnStyle(false) }, 'PDF'),
    h('button', { onClick: handleExcel, style: btnStyle(false) }, 'Excel'),
    onSavePrompt && h('button', { onClick: onSavePrompt, title: 'Save the question that produced this answer to your prompt library', style: btnStyle(false) }, '★ Save prompt'),
    onLog && h('button', { onClick: onLog, title: 'Log this as an issue → Task or Feature Request (with a troubleshooting prompt)', style: btnStyle(false) }, '🐞 Log'),
  );

  return h('div', {
    style: { display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-end' : 'flex-start', marginBottom: 16 }
  },
    h('div', {
      style: {
        maxWidth: isUser ? '80%' : '94%',
        padding: '10px 14px',
        borderRadius: isUser ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
        background: isUser ? 'rgba(245,158,11,.12)' : 'var(--surf2)',
        border: `1px solid ${isUser ? 'rgba(245,158,11,.22)' : 'var(--bdr)'}`,
        fontSize: '13px',
        lineHeight: 1.65,
        color: 'var(--text, #f1f5f9)',
        whiteSpace: isUser ? 'pre-wrap' : 'normal',
        wordBreak: 'break-word',
      }
    }, content),
    h('div', { style: { fontSize: '10px', color: muted, marginTop: 3, paddingLeft: isUser ? 0 : 6, paddingRight: isUser ? 6 : 0 } },
      isUser ? 'You' : (streaming ? 'SAGE · typing…' : 'SAGE'),
    ),
    actionBar,
  );
}

// ── Thinking dots ─────────────────────────────────────────────────────────────
function ThinkingDots() {
  const [n, setN] = uSt(1);
  uEf(() => {
    const iv = setInterval(() => setN(p => p >= 3 ? 1 : p + 1), 400);
    return () => clearInterval(iv);
  }, []);
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', color: muted, fontSize: '12px' } },
    h('div', { style: { display: 'flex', gap: 4 } },
      ...[0, 1, 2].map(i => h('div', {
        key: i,
        style: {
          width: 6, height: 6, borderRadius: '50%',
          background: i < n ? amber : 'rgba(245,158,11,.2)',
          transition: 'background .15s',
        }
      }))
    ),
    'SAGE is thinking…',
  );
}

// ── Quick-start prompt chips ──────────────────────────────────────────────────
const QUICK_PROMPTS = [
  'Which stores are lagging vs projection yesterday?',
  'How did DT speed look this week across all stores?',
  'Which stores have the biggest scheduling gaps this week?',
  'Which stores need my attention today?',
  'Give me a full food cost analysis.',
  'Where are my biggest labor opportunities?',
];

// ── Main panel ────────────────────────────────────────────────────────────────
export function SagePanel({ ds, signals, customSignalDefs, onBusy, userRole, userName, activeContext }) {
  const [messages, setMessages] = uSt(() => _normSageBlob(_readBlobLocal(SAGE_THREAD_KEY)).data);
  const [sessions, setSessions] = uSt(() => _normSageBlob(_readBlobLocal(SAGE_SESSIONS_KEY)).data);
  const [sessionsOpen, setSessionsOpen] = uSt(false);
  const [input, setInput]       = uSt('');
  const [streaming, setStreaming] = uSt(false);
  const [streamText, setStreamText] = uSt('');
  const [toolStatus, setToolStatus] = uSt('');
  const [error, setError]       = uSt(null);
  const [logTarget, setLogTarget] = uSt(null);   // {question, answer} for the issue-logger modal
  const [promptLibOpen, setPromptLibOpen] = uSt(false);
  const [kbOpen, setKbOpen] = uSt(false);              // QSRSoft KB viewer
  const [promptLibSeed, setPromptLibSeed] = uSt('');   // prefill for the library (from a response's ★ Save prompt)
  const openPromptLib = (seed) => { setPromptLibSeed(seed || ''); setPromptLibOpen(true); };
  const [prompts, setPrompts]   = uSt([]);        // saved SAGE prompts
  const threadRef = uRef(null);
  const abortRef  = uRef(null);

  const refreshPrompts = uCb(() => { loadSagePrompts().then(setPrompts).catch(() => setPrompts([])); }, []);
  uEf(() => { refreshPrompts(); }, [refreshPrompts]);

  // Cross-device hydration (dispatch #187) — SAGE-mount-only, not app-wide startup: SAGE is
  // already lazy-loaded and its conversation data is heavier/less universally needed than
  // dialed_in/model_assignments, so pulling it into every app boot for every user isn't
  // justified. `_hydrateBlob` applies the local copy first (matches the useState initializer
  // above — a harmless re-render), then applies the cloud copy ONLY if its savedAt is
  // strictly newer, exactly the `_stDialedIn` guard this dispatch calls for. The `data.length`
  // check mirrors `_stDialedIn`'s own `Object.keys(remoteData).length>0` guard — a newer-but-
  // empty cloud value does not clobber a present local thread/history (matches the existing
  // Dialed-In precedent; an intentional cross-device "clear" does not propagate through this
  // path any more than a Dialed-In reset does through its own mount-time hydrate).
  uEf(() => {
    _hydrateBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, (blob) => {
      const { data } = _normSageBlob(blob);
      if (data.length) setMessages(data);
    });
    _hydrateBlob(SAGE_SESSIONS_KEY, SAGE_SESSIONS_SETTING, (blob) => {
      const { data } = _normSageBlob(blob);
      if (data.length) setSessions(data);
    });
    // Mount-only — mirrors every other cloud-hydrate effect in this codebase (App.js,
    // DialedInPanel). eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Instant local read/write path (unchanged behavior, envelope-stamped per dispatch #187 so
  // the savedAt this leaves behind is meaningful at the NEXT mount's hydration comparison —
  // see _normSageBlob). Cloud is pushed separately, only at the settle points below, NOT on
  // every message array change (that would fire once per user-send AND once per assistant
  // reply, i.e. up to 2x/turn — the streaming-transition push below covers a full turn in one).
  uEf(() => {
    try { localStorage.setItem(SAGE_THREAD_KEY, JSON.stringify({ data: messages, savedAt: Date.now() })); } catch (_) { /* quota exceeded — ignore */ }
  }, [messages]);

  uEf(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages, streamText]);

  // Report thinking/idle status to the shell (drives the minimized pill's light).
  uEf(() => { onBusy?.(streaming); }, [streaming]);

  // Settle point (dispatch #187): a turn just finished — streaming transitioned true→false
  // (success, error, AND abort all land here, since all three take the same finally-block
  // path in sendMessage). NOT on every stream chunk — streamText updates every token but never
  // touches `messages`/`streaming`, so this effect is inert for the whole body of a response.
  const prevStreamingRef = uRef(false);
  uEf(() => {
    if (prevStreamingRef.current && !streaming && messages.length > 0) {
      _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: messages });
    }
    prevStreamingRef.current = streaming;
  }, [streaming, messages]);

  const persistSessions = (next) => {
    // Count cap (pre-existing) THEN size cap (dispatch #187 task 4 — measured 428-646 KB for a
    // realistic 25-session archive, genuinely large, see _capSessionsBySize above).
    const capped = _capSessionsBySize(next.slice(0, 25));
    setSessions(capped);
    // Settle point (dispatch #187): archive-to-history and delete are explicit user actions,
    // not per-keystroke — safe to push straight to cloud every call, matching DialedInPanel's
    // per-action (not per-render) push convention.
    _pushBlob(SAGE_SESSIONS_KEY, SAGE_SESSIONS_SETTING, { data: capped });
  };
  // Archive the current conversation into the recoverable session list.
  const archiveCurrent = () => {
    if (!messages.length) return;
    const firstUser = messages.find(m => m.role === 'user');
    const entry = {
      id: 's' + messages.length + '_' + (messages[0]?.content || '').length + '_' + (firstUser?.content || '').slice(0, 8),
      title: (firstUser?.content || 'Conversation').replace(/\s+/g, ' ').trim().slice(0, 60),
      count: messages.length,
      messages,
    };
    // De-dupe by id, newest first, cap 25.
    persistSessions([entry, ...sessions.filter(s => s.id !== entry.id)].slice(0, 25));
  };

  const clearThread = () => {
    archiveCurrent();
    setMessages([]);
    // Settle point (dispatch #187): clear the CLOUD copy too, with a fresh savedAt — mirrors
    // DialedInPanel's clearAll (`memory` note there: without this, a stale cloud copy wins the
    // next hydration and silently resurrects the "cleared" thread on another device).
    _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: [] });
    setError(null);
  };

  const reopenSession = (s) => {
    archiveCurrent();
    const reopened = s.messages || [];
    setMessages(reopened);
    // Settle point (dispatch #187): session switch is an explicit user action, not a stream
    // chunk — push straight to cloud so the newly-active thread follows to other devices too.
    _pushBlob(SAGE_THREAD_KEY, SAGE_THREAD_SETTING, { data: reopened });
    setSessionsOpen(false);
    setError(null);
  };
  const deleteSession = (id) => persistSessions(sessions.filter(s => s.id !== id));

  // Seed context injected from elsewhere (e.g. the EOM diagnosis "Ask SAGE" button): the
  // report rides along as background on the FIRST message only, then clears.
  const seedCtxRef = uRef(null);
  uEf(() => {
    const g = (typeof window !== 'undefined') && window.__MF_SAGE_SEED__;
    if (g && g.context) { seedCtxRef.current = g.context; if (g.prompt) setInput(g.prompt); window.__MF_SAGE_SEED__ = null; }
  }, []);

  const sendMessage = uCb(async (raw) => {
    const text = (raw || '').trim();
    if (!text || streaming) return;

    setInput('');
    setError(null);
    // Prepend any one-shot seed context (report) as background to this message.
    const ctx = seedCtxRef.current; seedCtxRef.current = null;
    const content = ctx ? `Context I'm referencing:\n\n${ctx}\n\n---\n\n${text}` : text;
    const userMsg = { role: 'user', content, display: ctx ? text : undefined };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setStreaming(true);
    setStreamText('');
    setToolStatus('');

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    // The system prompt is built ENTIRELY on the server (supabase/functions/sage-chat/system-prompt.js)
    // from the verified login -- this client sends the conversation, mode:'chat', and three UI hints
    // (which view / store / panel is open) that the server re-validates against its own tables.
    // No prompt text, role, or store scope is sent from here.
    const hints = activeContext ? { view: activeContext.view, storeLoc: activeContext.storeLoc, routePanelId: activeContext.routePanel } : undefined;
    let full = '';

    try {
      await callSageStream(
        newMessages.map(m => ({ role: m.role, content: m.content })),
        '',
        (chunk) => { full += chunk; setStreamText(full); },
        ctrl.signal,
        (status) => setToolStatus(status),
        { mode: 'chat', context: hints },
      );
      if (full) setMessages(prev => [...prev, { role: 'assistant', content: full }]);
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message || 'SAGE is unavailable.');
      }
    } finally {
      setStreaming(false);
      setStreamText('');
      setToolStatus('');
      abortRef.current = null;
    }
  }, [messages, streaming, activeContext]);

  const send = uCb(() => sendMessage(input), [sendMessage, input]);

  const stop = () => { abortRef.current?.abort(); };

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const hasData = sageHasData(ds);
  const sbConfigured = !!import.meta.env.VITE_SUPABASE_URL;

  return h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' } },

    // ── Header ──────────────────────────────────────────────────────────────
    h('div', { style: { padding: '16px 20px 14px', borderBottom: '1px solid var(--bdr)', flexShrink: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' } },
      h('div', null,
        h('div', { style: { fontSize: '10px', fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: amber, marginBottom: 4 } }, 'AI Assistant'),
        h('div', { style: { display: 'flex', alignItems: 'center' } },
          h('div', { style: { fontFamily: "'Syne',sans-serif", fontSize: '24px', fontWeight: 900, letterSpacing: '-.04em', color: 'var(--text, #f1f5f9)', lineHeight: 1 } }, 'SAGE'),
          h(InfoIcon, { articleKey: 'sage_guide' })),
        h('div', { style: { fontSize: '11px', color: muted, marginTop: 4 } }, 'Strategic Analytics & Guidance Engine · Claude Opus'),
        // Task #70 punch-list #7 (memory/plan-legal-ip-protection-2026-11-04.md §2.2) -- SAGE is
        // an LLM: it can be wrong, and nothing disclaimed that to the end user inside the app
        // itself before this. A visible, not just contractual, disclaimer.
        h('div', { style: { fontSize: '10px', color: amber, opacity: .85, marginTop: 3 } }, '⚠ AI-generated — advisory, not a guarantee. Verify before acting.'),
      ),
      h('div', { style: { display: 'flex', gap: 6, flexShrink: 0, marginTop: 2 } },
        h('button', {
          onClick: () => setPromptLibOpen(true),
          title: 'Saved prompts — save & re-run your go-to questions',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; e.currentTarget.style.color = amber; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '📚 Prompts' + (prompts.length ? ' · ' + prompts.length : '')),
        h('button', {
          onClick: () => setKbOpen(true),
          title: 'QSRSoft Help Center — search the vendor docs SAGE grounds on',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; e.currentTarget.style.color = amber; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '📖 Docs'),
        sessions.length > 0 && h('button', {
          onClick: () => setSessionsOpen(true),
          title: 'Past conversations — reopen a previous SAGE session',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(96,165,250,.4)'; e.currentTarget.style.color = '#60a5fa'; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '🕘 History · ' + sessions.length),
        messages.length > 0 && !streaming && h('button', {
          onClick: clearThread,
          title: 'Archive this conversation to History and start fresh',
          style: {
            background: 'transparent', border: '1px solid var(--bdr)',
            borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
            fontSize: '11px', color: muted, transition: 'all .15s',
          },
          onMouseEnter: e => { e.currentTarget.style.borderColor = 'rgba(239,68,68,.4)'; e.currentTarget.style.color = '#ef4444'; },
          onMouseLeave: e => { e.currentTarget.style.borderColor = 'var(--bdr)'; e.currentTarget.style.color = muted; },
        }, '✕ New chat'),
      ),
    ),

    // ── Thread ───────────────────────────────────────────────────────────────
    h('div', { ref: threadRef, style: { flex: 1, overflowY: 'auto', padding: '16px 20px' } },

      // Empty state
      messages.length === 0 && !streaming && h('div', { style: { textAlign: 'center', padding: '40px 16px', color: muted } },
        h('div', { style: { fontSize: '36px', marginBottom: 14 } }, '🧠'),
        h('div', { style: { fontSize: '15px', fontWeight: 700, color: 'var(--text, #f1f5f9)', marginBottom: 8 } }, 'Ask SAGE anything'),
        h('div', { style: { fontSize: '12px', lineHeight: 1.7, maxWidth: 380, margin: '0 auto' } },
          hasData
            ? 'SAGE has access to all data loaded in Meridian — labor, food cost, OEPE, scheduling, SMG, controls, and correlation signals. It responds with ranked tables, root cause analysis, and tiered action plans.'
            : 'Load your Operations Reports, Labor Analysis, and FOB files first. SAGE uses your real data to give specific, actionable recommendations.',
        ),
        !sbConfigured && h('div', { style: { marginTop: 16, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,.08)', border: '1px solid rgba(239,68,68,.18)', fontSize: '11px', color: '#ef4444', maxWidth: 380, margin: '16px auto 0', textAlign: 'left', lineHeight: 1.6 } },
          '⚠ Supabase not configured. Deploy the sage-chat Edge Function and set ANTHROPIC_API_KEY. SAGE requires an active Supabase connection.',
        ),
        hasData && sbConfigured && h('div', { style: { marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 420, margin: '24px auto 0' } },
          QUICK_PROMPTS.map(p => h('button', {
            key: p,
            onClick: () => setInput(p),
            style: {
              background: 'var(--surf2)', border: '1px solid var(--bdr)',
              borderRadius: 8, padding: '9px 14px', cursor: 'pointer',
              fontSize: '12px', color: 'var(--text, #f1f5f9)', textAlign: 'left',
            },
            onMouseEnter: e => { e.currentTarget.style.background = 'rgba(245,158,11,.07)'; e.currentTarget.style.borderColor = 'rgba(245,158,11,.2)'; },
            onMouseLeave: e => { e.currentTarget.style.background = 'var(--surf2)'; e.currentTarget.style.borderColor = 'var(--bdr)'; },
          }, '→  ' + p))
        ),
      ),

      // Messages
      messages.map((msg, i) => h(MsgBubble, { key: i, msg, streaming: false,
        onLog: msg.role === 'assistant'
          ? () => setLogTarget(buildLogTarget(messages, i))
          : null,
        onSavePrompt: msg.role === 'assistant'
          ? () => openPromptLib(buildLogTarget(messages, i).question || '')
          : null })),

      // Streaming assistant message
      streaming && streamText && h(MsgBubble, { key: 'stream', msg: { role: 'assistant', content: streamText + '▌' }, streaming: true }),

      // Thinking / tool-status indicator (before first token)
      streaming && !streamText && h('div', { key: 'think', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        h(ThinkingDots, null),
        toolStatus && h('div', { style: {
          fontSize: '11px', color: amber, opacity: 0.8,
          display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 2,
        } },
          h('span', { style: { fontSize: 10 } }, '🔍'),
          toolStatus,
        ),
      ),

      // Error
      error && h('div', { style: { marginTop: 8, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,.08)', border: '1px solid rgba(239,68,68,.18)', color: '#ef4444', fontSize: '12px', lineHeight: 1.5 } },
        '⚠ ' + error,
      ),
    ),

    // ── Input area ────────────────────────────────────────────────────────────
    h('div', {
      style: {
        padding: '12px 16px',
        borderTop: '1px solid var(--bdr)',
        flexShrink: 0,
        display: 'flex',
        gap: 8,
        alignItems: 'flex-end',
        background: 'var(--surf, #1e293b)',
      }
    },
      h('textarea', {
        value: input,
        onChange: e => setInput(e.target.value),
        onKeyDown: onKey,
        placeholder: 'Ask about your district, stores, or performance… (Enter to send)',
        disabled: streaming,
        rows: 2,
        style: {
          flex: 1,
          background: 'var(--surf3)',
          border: '1px solid var(--bdr)',
          borderRadius: 8,
          padding: '10px 12px',
          color: 'var(--text, #f1f5f9)',
          fontSize: '13px',
          lineHeight: 1.5,
          resize: 'none',
          outline: 'none',
          fontFamily: 'inherit',
        },
        onFocus: e => { e.currentTarget.style.borderColor = 'rgba(245,158,11,.4)'; },
        onBlur:  e => { e.currentTarget.style.borderColor = 'var(--bdr)'; },
      }),
      streaming
        ? h('button', {
            onClick: stop,
            style: {
              background: 'rgba(239,68,68,.15)', border: '1px solid rgba(239,68,68,.3)',
              borderRadius: 8, padding: '10px 14px', cursor: 'pointer',
              color: '#ef4444', fontWeight: 700, fontSize: '12px', flexShrink: 0,
            }
          }, '■ Stop')
        : h('button', {
            onClick: send,
            disabled: !input.trim(),
            style: {
              background: input.trim() ? amber : 'rgba(245,158,11,.15)',
              border: 'none', borderRadius: 8,
              padding: '10px 18px', cursor: input.trim() ? 'pointer' : 'not-allowed',
              color: input.trim() ? '#000' : 'rgba(245,158,11,.4)',
              fontWeight: 700, fontSize: '13px', flexShrink: 0, transition: 'all .15s',
            }
          }, '→'),
    ),

    // Footer note
    h('div', { style: { padding: '6px 16px 10px', fontSize: '9px', color: muted, flexShrink: 0 } },
      'Powered by Claude Opus 5 with adaptive thinking · Messages are sent to Anthropic via Supabase Edge Function',
    ),

    // Modals — portaled to document.body so they escape the SAGE overlay's
    // z-index:360 stacking context (otherwise app layers at 400/600/2000 sit on
    // top and swallow every click/tap — the "opens but nothing responds" bug).
    logTarget && createPortal(h(LogIssueModal, { question: logTarget.question, answer: logTarget.answer, conversation: logTarget.conversation, onClose: () => setLogTarget(null) }), document.body),
    promptLibOpen && createPortal(h(PromptLibraryModal, {
      prompts, currentInput: promptLibSeed || input, userRole, userName,
      sessionPrompts: messages.filter(m => m.role === 'user' && (m.content || '').trim()).map(m => m.content.trim()),
      onClose: () => { setPromptLibOpen(false); setPromptLibSeed(''); },
      onRefresh: refreshPrompts,
      onUse: (t) => { setInput(t); setPromptLibOpen(false); setPromptLibSeed(''); },
      onRun: (t) => { setPromptLibOpen(false); setPromptLibSeed(''); sendMessage(t); },
    }), document.body),
    sessionsOpen && createPortal(h(SessionsModal, {
      sessions, onClose: () => setSessionsOpen(false), onReopen: reopenSession, onDelete: deleteSession,
    }), document.body),
    kbOpen && h(KbViewerModal, {
      onClose: () => setKbOpen(false),
      onAskSage: (a) => {
        seedCtxRef.current = `QSRSoft Help Center article — "${a.title || 'untitled'}"${a.section ? ` (${a.section})` : ''}:\n\n${(a.bodyText || '').trim()}`;
        setKbOpen(false);
        sendMessage('Explain this QSRSoft doc in plain English, and how it applies to how I run my stores.');
      },
    }),
  );
}

// Past-conversation history ("tabs") — reopen or delete an archived session.
function SessionsModal({ sessions, onClose, onReopen, onDelete }) {
  return h(ModalShell, { title: '🕘 Conversation history', onClose, maxWidth: 560, zIndex: Z.nested, closeOnBackdrop: true },
    h('div', { style: { padding: '12px 16px' } },
      h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Reopen a past SAGE conversation. Your current chat is archived here automatically when you start a new one.'),
      !sessions.length && h('div', { style: { fontSize: 12, color: muted, padding: 16, textAlign: 'center', border: '1px dashed var(--bdr)', borderRadius: 8 } }, 'No past conversations yet.'),
      sessions.map(s => h('div', { key: s.id, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 10px', borderRadius: 8, border: '1px solid var(--bdr)', marginBottom: 6 } },
        h('div', { onClick: () => onReopen(s), style: { flex: 1, minWidth: 0, cursor: 'pointer' } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: 'var(--text,#f1f5f9)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, s.title || 'Conversation'),
          h('div', { style: { fontSize: 10, color: muted } }, (s.count || 0) + ' messages')),
        h('button', { onClick: () => onReopen(s), style: { padding: '4px 11px', borderRadius: 5, border: 'none', background: amber, color: '#000', fontSize: 10.5, fontWeight: 800, cursor: 'pointer' } }, 'Reopen'),
        h('button', { onClick: () => onDelete(s.id), title: 'Delete conversation', style: { padding: '4px 9px', borderRadius: 5, border: '1px solid rgba(239,68,68,.25)', background: 'transparent', color: red, fontSize: 10.5, fontWeight: 600, cursor: 'pointer' } }, '🗑')))));
}
