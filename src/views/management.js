// @ts-nocheck
import * as React from 'react';
import { DEF_SETTINGS, sName, sNameC, STORE_NAMES, groupsAt, seedAssignmentsFromGroups, latestEffective } from '../constants.js';
import { businessDate } from '../utils/date.js';
import { PANELS } from '../app/panel-registry.js';
import { logOrgAssignmentChange, logAppAccess, loadRuntimeErrorReports } from '../lib/supabase.js';
import { usePanelViewSession } from '../lib/panel-tracking.js';
import { DEFAULT_ROLES, getRoleById } from '../engine/permissions.js';
import { InfoIcon, calibrateWeather } from '../engine/forecast.js';
import { ModalShell, Z } from '../components/ModalShell.js';
import { PullScheduleEditor } from './pull-schedule-settings.js';

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const inp=(p,...c)=>h('input',p,...c);
const sel=(p,...c)=>h('select',p,...c);
const opt=(p,...c)=>h('option',p,...c);
const { useState, useEffect, useRef, useMemo, useCallback } = React;

// ── Developer Dashboard ───────────────────────────────────────────────────────
const DEV_LINKS_KEY = 'mf_dev_links_v1';
const DEV_LINK_DEFAULTS = {
  supabaseUrl:       '',
  supabaseAnonKey:   '',
  netlifyUrl:        '',
  githubRepo:        '',
  appsScriptUrl:     '',
  netlifyAdminUrl:   'https://app.netlify.com',
};

function DevDashboard({settings, onUpdate}) {
  const [links, setLinks] = useState(() => {
    try { return { ...DEV_LINK_DEFAULTS, ...JSON.parse(localStorage.getItem(DEV_LINKS_KEY)||'{}') }; }
    catch { return { ...DEV_LINK_DEFAULTS }; }
  });
  const [sbStatus, setSbStatus] = useState(null); // null|'checking'|'ok'|'error'
  const [sbMsg,    setSbMsg]    = useState('');
  const [lsSize,   setLsSize]   = useState(null);
  const [copied,   setCopied]   = useState('');

  useEffect(() => {
    // Measure localStorage usage
    try {
      let bytes = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        bytes += (localStorage.getItem(k)||'').length * 2;
      }
      setLsSize((bytes/1024).toFixed(1));
    } catch {}
  }, []);

  const saveLinks = (next) => {
    setLinks(next);
    try { localStorage.setItem(DEV_LINKS_KEY, JSON.stringify(next)); } catch {}
  };

  const linkInp = (label, key, placeholder, isKey=false) =>
    div({style:{marginBottom:10}},
      div({style:{fontSize:'10px',fontWeight:600,color:'var(--text2)',marginBottom:3}}, label),
      div({style:{display:'flex',gap:4}},
        inp({
          type: isKey ? 'password' : 'text',
          value: links[key]||'',
          placeholder,
          onChange: e => saveLinks({...links, [key]: e.target.value}),
          style:{flex:1,background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:3,padding:'5px 8px',fontSize:11,color:'var(--text)',
            fontFamily: isKey ? 'var(--mono)' : 'inherit'}
        }),
        links[key] && !isKey && h('a', {
          href: links[key].startsWith('http') ? links[key] : 'https://'+links[key],
          target:'_blank', rel:'noopener',
          style:{padding:'4px 8px',background:'var(--surf2)',border:'.5px solid var(--bdr)',
            borderRadius:3,fontSize:11,color:'var(--accent)',textDecoration:'none',
            display:'flex',alignItems:'center'}
        }, '↗')
      )
    );

  const checkSupabase = async () => {
    setSbStatus('checking'); setSbMsg('');
    const url = links.supabaseUrl || (()=>{try{return JSON.parse(localStorage.getItem('mf_supabase')||'{}').url;}catch{return '';}})();
    if (!url) { setSbStatus('error'); setSbMsg('No Supabase URL configured'); return; }
    try {
      const res = await fetch(url+'/rest/v1/', { headers:{ apikey: links.supabaseAnonKey||'' }, signal: AbortSignal.timeout(5000) });
      if (res.ok || res.status===400 || res.status===401) {
        setSbStatus('ok'); setSbMsg('Reachable ('+res.status+')');
      } else {
        setSbStatus('error'); setSbMsg('HTTP '+res.status);
      }
    } catch(e) { setSbStatus('error'); setSbMsg(e.message); }
  };

  const statusDot = (st) => {
    const col = st==='ok'?'#10b981':st==='error'?'#ef4444':st==='checking'?'#f59e0b':'#475569';
    return div({style:{width:8,height:8,borderRadius:'50%',background:col,flexShrink:0}});
  };

  const card = (children) => div({style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',
    borderRadius:6,padding:'12px 14px',marginBottom:12}}, children);

  const sectionHead = (label) => div({style:{fontSize:'9px',fontWeight:700,letterSpacing:'.7px',
    textTransform:'uppercase',color:'var(--text3)',marginBottom:8}}, label);

  // Get version from window (set by App.js via global)
  const version = (typeof window !== 'undefined' && window.__MERIDIAN_VERSION__) || '—';

  return div({style:{display:'flex',flexDirection:'column',gap:0,padding:'2px 0'}},

    // ── Status bar
    card(
      div(null,
        sectionHead('System Status'),
        div({style:{display:'flex',gap:16,flexWrap:'wrap'}},
          div({style:{display:'flex',alignItems:'center',gap:6}},
            statusDot(sbStatus==='ok'?'ok':sbStatus==='error'?'error':sbStatus==='checking'?'checking':null),
            span({style:{fontSize:11,color:'var(--text2)'}},'Supabase'),
            sbMsg&&span({style:{fontSize:10,color:'var(--text3)'}}, sbMsg),
            btn({onClick:checkSupabase,style:{fontSize:9,padding:'2px 6px',marginLeft:4,
              background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:3,cursor:'pointer',color:'var(--text3)'}},
              sbStatus==='checking'?'…':'Ping')
          ),
          div({style:{display:'flex',alignItems:'center',gap:6}},
            statusDot('ok'),
            span({style:{fontSize:11,color:'var(--text2)'}},'LocalStorage'),
            span({style:{fontSize:10,color:'var(--text3)'}}, lsSize ? lsSize+'KB used' : '…')
          ),
          div({style:{display:'flex',alignItems:'center',gap:6}},
            statusDot(navigator.onLine?'ok':'error'),
            span({style:{fontSize:11,color:'var(--text2)'}},'Network'),
            span({style:{fontSize:10,color:'var(--text3)'}}, navigator.onLine?'Online':'Offline')
          )
        )
      )
    ),

    // ── Quick links
    card(
      div(null,
        sectionHead('Quick Links'),
        div({style:{display:'flex',flexWrap:'wrap',gap:6}},
          ...[
            ['Supabase Dashboard', links.supabaseUrl ? links.supabaseUrl.replace('.supabase.co','.supabase.co/project/default') : 'https://supabase.com/dashboard'],
            ['Netlify Admin', links.netlifyAdminUrl||'https://app.netlify.com'],
            ['GitHub Repo', links.githubRepo||null],
            ['Apps Script', links.appsScriptUrl||null],
          ].filter(([,u])=>u).map(([label, url]) =>
            h('a', {key:label, href:url, target:'_blank', rel:'noopener',
              style:{fontSize:10,padding:'4px 10px',background:'var(--surf)',
                border:'.5px solid var(--bdr)',borderRadius:20,color:'var(--accent)',
                textDecoration:'none',fontWeight:600}}, label)
          )
        )
      )
    ),

    // ── Config fields
    card(
      div(null,
        sectionHead('Infrastructure Config'),
        linkInp('Supabase Project URL', 'supabaseUrl', 'https://xxxx.supabase.co'),
        linkInp('Supabase Anon Key', 'supabaseAnonKey', 'eyJhbGci…', true),
        linkInp('Netlify Site URL', 'netlifyUrl', 'https://your-site.netlify.app'),
        linkInp('GitHub Repo URL', 'githubRepo', 'https://github.com/org/repo'),
        linkInp('Apps Script Webhook URL', 'appsScriptUrl', 'https://script.google.com/macros/s/…/exec'),
      )
    ),

    // ── Settings data tools
    card(
      div(null,
        sectionHead('Settings Data'),
        div({style:{display:'flex',gap:6,flexWrap:'wrap'}},
          btn({className:'btn',style:{fontSize:11,padding:'5px 10px'},
            onClick:()=>{try{localStorage.setItem('mf_settings',JSON.stringify(settings));
              alert('Settings saved to browser storage.');}catch(e){alert('Failed: '+e.message);}}},
            '💾 Save to Browser'),
          btn({className:'btn',style:{fontSize:11,padding:'5px 10px'},
            onClick:()=>{
              navigator.clipboard&&navigator.clipboard.writeText(JSON.stringify(settings,null,2))
                .then(()=>{setCopied('settings');setTimeout(()=>setCopied(''),2000);});
            }},
            copied==='settings'?'✓ Copied!':'📤 Export JSON'),
          btn({className:'btn',style:{fontSize:11,padding:'5px 10px'},
            onClick:()=>{const s=prompt('Paste settings JSON:');
              if(s)try{onUpdate(JSON.parse(s));alert('Imported!');}catch(e){alert('Invalid JSON');}}},
            '📋 Import JSON'),
          btn({className:'btn',style:{fontSize:11,padding:'5px 10px',color:'#ef4444',borderColor:'rgba(239,68,68,.3)'},
            onClick:()=>{if(confirm('Reset ALL settings to factory defaults?'))onUpdate(DEF_SETTINGS);}},
            '↺ Reset Defaults')
        )
      )
    ),

    // ── Forecast config quick-glance (harvested from the orphaned DevDashboard's Settings
    // Dump, issue #123 — a curated forecast-relevant subset, distinct from the full-settings
    // Export JSON button above which dumps every field including ones unrelated to forecasting).
    card(
      div(null,
        sectionHead('Forecast Config (Quick Glance)'),
        h('pre',{style:{fontSize:10,color:'var(--text2)',background:'var(--surf)',
          border:'.5px solid var(--bdr)',borderRadius:3,padding:10,overflowX:'auto',
          lineHeight:1.6,maxHeight:220,margin:0}},
          JSON.stringify({mode:settings.mode,cascade:settings.cascade,plusUp:settings.plusUp,
            tolerance:settings.tolerance,weeksBack:settings.weeksBack,scoringMode:settings.scoringMode,
            ctrlWeight:settings.ctrlWeight,useEmpirical:settings.useEmpirical,
            metricActive:settings.metricActive},null,2))
      )
    ),

    // ── Crash Reports (owner ask 2026-12-08, memory/finding-crash-reporting-2026-12-08.md) --
    // admin/owner-only viewer for runtime_error_reports (RLS-enforced: a non-admin's own direct
    // query would get zero rows back even if they somehow reached this card). One row per
    // distinct bug (deduped by fingerprint), newest-occurrence-first by default.
    card(h(CrashReportsCard)),

    // ── Version / build info
    div({style:{fontSize:9,color:'var(--text3)',textAlign:'center',paddingTop:4}},
      'Meridian · Built on Vite + React · Supabase · Netlify')
  );
}

// ── Crash Reports card (owner ask 2026-12-08) ───────────────────────────────────────────────────
// Deliberately simple per the brief ("a sortable/filterable table is plenty, this doesn't need
// to be fancy") -- a text filter, two clickable sort columns, click-to-expand for the stack. No
// pagination (loadRuntimeErrorReports caps at 200 rows -- one row per distinct bug, not per
// occurrence, so this repo would need ~200 DISTINCT unfixed bugs before that cap is ever the
// real limiter, not row volume).
const CRASH_KIND_LABEL = { render: 'Render', 'window-error': 'Window', unhandledrejection: 'Promise' };
function CrashReportsCard() {
  const [rows, setRows] = useState(null); // null = loading
  const [filter, setFilter] = useState('');
  const [sortKey, setSortKey] = useState('last_seen_at');
  const [sortDir, setSortDir] = useState('desc');
  const [expandedId, setExpandedId] = useState(null);

  useEffect(() => {
    loadRuntimeErrorReports({ limit: 200 }).then(setRows).catch(() => setRows([]));
  }, []);

  const sectionHead = (label) => div({style:{fontSize:'9px',fontWeight:700,letterSpacing:'.7px',
    textTransform:'uppercase',color:'var(--text3)',marginBottom:8}}, label);

  const toggleSort = (key) => {
    if (sortKey === key) setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    else { setSortKey(key); setSortDir('desc'); }
  };

  const filtered = useMemo(() => {
    const list = rows || [];
    const f = filter.trim().toLowerCase();
    const matched = !f ? list : list.filter(r =>
      (r.message || '').toLowerCase().includes(f) ||
      (r.panel || '').toLowerCase().includes(f) ||
      (r.view || '').toLowerCase().includes(f) ||
      (r.last_user_email || '').toLowerCase().includes(f));
    const sorted = [...matched].sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      const cmp = typeof av === 'number' ? av - bv : String(av || '').localeCompare(String(bv || ''));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [rows, filter, sortKey, sortDir]);

  const th = (label, key) => h('th', {
    onClick: key ? () => toggleSort(key) : undefined,
    style: { textAlign:'left', padding:'6px 8px', fontSize:9, fontWeight:700, letterSpacing:'.4px',
      textTransform:'uppercase', color:'var(--text3)', cursor: key ? 'pointer' : 'default', whiteSpace:'nowrap' },
  }, label + (key && sortKey === key ? (sortDir === 'desc' ? ' ▼' : ' ▲') : ''));

  return div(null,
    sectionHead('Crash Reports'),
    div({style:{fontSize:10,color:'var(--text3)',marginBottom:8}},
      'One row per distinct bug (deduplicated), newest occurrence first. Click a row for the full stack.'),
    inp({
      value: filter, onChange: e => setFilter(e.target.value),
      placeholder: 'Filter by message, panel, view, or user…',
      style: { width:'100%', boxSizing:'border-box', marginBottom:8, padding:'6px 10px',
        background:'var(--surf)', border:'.5px solid var(--bdr)', borderRadius:4, fontSize:11, color:'var(--text)' },
    }),
    rows === null ? div({style:{fontSize:11,color:'var(--text3)',padding:'8px 0'}}, 'Loading…')
    : filtered.length === 0 ? div({style:{fontSize:11,color:'var(--text3)',padding:'8px 0'}},
        rows.length === 0 ? 'No crash reports on file.' : 'No reports match that filter.')
    : div({style:{overflowX:'auto'}},
        h('table',{style:{width:'max-content',minWidth:'100%',borderCollapse:'collapse',fontSize:11}},
          h('thead',null,h('tr',null,
            th('Last Seen','last_seen_at'), th('Message'), th('View'), th('Build','build_id'),
            th('Kind'), th('User'), th('Count','occurrence_count'))),
          h('tbody',null,
            ...filtered.map(r => {
              const expanded = expandedId === r.id;
              return [
                h('tr',{
                  key: r.id, onClick: () => setExpandedId(expanded ? null : r.id),
                  style:{ borderTop:'.5px solid var(--bdr)', cursor:'pointer' },
                },
                  h('td',{style:{padding:'6px 8px',whiteSpace:'nowrap',color:'var(--text2)'}},
                    r.last_seen_at ? new Date(r.last_seen_at).toLocaleString() : '—'),
                  h('td',{style:{padding:'6px 8px',maxWidth:320,overflow:'hidden',textOverflow:'ellipsis',color:'var(--crit)'}}, r.message || '—'),
                  h('td',{style:{padding:'6px 8px',color:'var(--text2)'}}, r.view || r.panel || '—'),
                  h('td',{style:{padding:'6px 8px',color:'var(--text3)'}}, r.build_id || '—'),
                  h('td',{style:{padding:'6px 8px',color:'var(--text3)'}}, CRASH_KIND_LABEL[r.kind] || r.kind || '—'),
                  h('td',{style:{padding:'6px 8px',color:'var(--text3)'}}, r.last_user_email || '—'),
                  h('td',{style:{padding:'6px 8px',textAlign:'right',fontWeight:700,color:'var(--text)'}}, r.occurrence_count ?? 1),
                ),
                expanded && h('tr',{key: r.id+'-detail'},
                  h('td',{colSpan:7,style:{padding:'8px 10px',background:'var(--surf2)'}},
                    div({style:{fontSize:10,color:'var(--text3)',marginBottom:4}}, 'Error ID: '+r.fingerprint+' · first seen '+(r.first_seen_at?new Date(r.first_seen_at).toLocaleString():'—')),
                    r.panel && div({style:{fontSize:10,color:'var(--text3)',marginBottom:4}}, 'Panel: '+r.panel),
                    h('pre',{style:{fontSize:10,color:'var(--text2)',whiteSpace:'pre-wrap',margin:0,maxHeight:260,overflow:'auto'}}, r.stack || '(no stack captured)'))),
              ];
            }).flat().filter(Boolean),
          ))),
  );
}

// ── Supervisor Assignments editor (effective-dated / tenure-based) ────────────
// The supervisor of a store on a date = the assignment row with the latest effective
// start ≤ that date. Reassigning = add a row with the effective date (older rows stay
// as history; the newer date wins). Persists to settings.orgAssignments → org_config.
function SupervisorAssignmentsEditor({ S, onUpdate }) {
  // businessDate(), not new Date().toISOString().slice(0,10) -- the UTC calendar day is already
  // tomorrow for a US timezone past 6pm CST/7pm CDT, which would save a wrong effective date for
  // any assignment edited in the evening (same bug class as the Daypart Pace fix, 2026-11-12).
  const today = businessDate();
  const asg = (S.orgAssignments && S.orgAssignments.length) ? S.orgAssignments : seedAssignmentsFromGroups(S.supervisorGroups);
  // Persist the timeline as the source of truth AND a today-derived flat supervisorGroups so
  // panels that read settings.supervisorGroups directly (One-Pager, EOM, Store Dash, Labor
  // Tools, Projections) stay in sync with the current org.
  const save = (next) => onUpdate({ ...JSON.parse(JSON.stringify(S)), orgAssignments: next, supervisorGroups: groupsAt(today, next) });
  const current = groupsAt(today, asg);
  const [sup, setSup] = useState('');
  const [stores, setStores] = useState('');
  const [eff, setEff] = useState(today);

  const apply = () => {
    const name = sup.trim(); if (!name) { alert('Supervisor name required'); return; }
    const locs = stores.split(',').map(s => String(parseInt(s.trim(), 10))).filter(x => x && x !== 'NaN');
    if (!locs.length) { alert('Enter one or more store IDs'); return; }
    const added = locs.map(loc => ({ loc, supervisor: name, start: eff || '' }));
    save([...asg, ...added]);
    for (const row of added) logOrgAssignmentChange('supervisor', row.loc, 'add', null, row).catch(() => {});
    setSup(''); setStores('');
  };
  const editStart = (idx, val) => {
    const before = asg[idx];
    save(asg.map((a, i) => i === idx ? { ...a, start: val } : a));
    logOrgAssignmentChange('supervisor', before.loc, 'edit', before, { ...before, start: val }).catch(() => {});
  };
  const remove = (idx) => {
    const removed = asg[idx];
    save(asg.filter((_, i) => i !== idx));
    logOrgAssignmentChange('supervisor', removed.loc, 'remove', removed, null).catch(() => {});
  };
  const rows = asg.map((a, i) => ({ ...a, _i: i })).sort((a, b) => a.loc.localeCompare(b.loc) || (a.start || '').localeCompare(b.start || ''));
  const supNames = [...new Set(asg.map(a => a.supervisor))].sort();

  return div({ className: 'set-sec' },
    div({ className: 'set-sec-t' }, 'Supervisor Assignments (effective-dated)'),
    div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'Attribution follows tenure: a store\'s supervisor on any date = the assignment with the latest effective date on/before it. Reassign by adding a row with the effective date — no need to remove the old one, the newer date wins. Blank date = since always. Every add/edit/removal here is also logged to a separate, permanent audit trail — even a ✕ removal stays recoverable.'),
    div({ style: { fontWeight: 600, fontSize: 12, margin: '6px 0 4px' } }, 'Current — as of today'),
    Object.keys(current).length
      ? Object.entries(current).sort((a,b)=>a[0].localeCompare(b[0])).map(([name, locs]) => div({ key: name, style: { fontSize: 11.5, marginBottom: 2 } },
          span({ style: { fontWeight: 600 } }, name + ': '),
          span({ style: { color: 'var(--text3)' } }, locs.length + ' stores — ' + locs.join(', '))))
      : div({ style: { fontSize: 11, color: 'var(--text3)' } }, '—'),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assign / reassign stores'),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      inp({ className: 'set-inp', placeholder: 'Supervisor (new or existing)', value: sup, onChange: e => setSup(e.target.value), list: 'sup-names', style: { flex: '1 1 150px' } }),
      h('datalist', { id: 'sup-names' }, supNames.map(n => opt({ key: n, value: n }))),
      inp({ className: 'set-inp', placeholder: 'Store IDs, comma-separated', value: stores, onChange: e => setStores(e.target.value), style: { flex: '1 1 170px' } }),
      inp({ className: 'set-inp', type: 'date', value: eff, onChange: e => setEff(e.target.value), title: 'Effective date', style: { flex: '0 0 140px' } }),
      btn({ className: 'btn btn-sm btn-a', onClick: apply }, 'Apply')),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assignment history (' + asg.length + ')'),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 260, overflowY: 'auto' } },
      rows.map(r => div({ key: r._i, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
        span({ style: { minWidth: 120, fontWeight: 600 } }, r.supervisor),
        span({ style: { minWidth: 160, color: 'var(--text3)' } }, r.loc + ' — ' + (STORE_NAMES[r.loc] || r.loc)),
        inp({ className: 'set-inp', type: 'date', defaultValue: r.start || '', key: 'd' + r._i + (r.start || ''), onBlur: e => editStart(r._i, e.target.value), title: 'Effective date (blank = since always)', style: { width: 140 } }),
        btn({ className: 'btn btn-sm btn-red', style: { padding: '1px 6px', fontSize: '9px' }, onClick: () => remove(r._i) }, '✕')))));
}

// ── GM Assignments editor (2026-10-06 follow-up to Supervisor Assignments above) ─────────────
// Identical effective-dated model and identical audit trail (logOrgAssignmentChange, same
// org_assignment_audit table, assignment_type:'gm'), one store per row (a GM is 1:1 with a
// store, unlike a Supervisor's multi-store patch) with an optional email field. Reuses
// constants.js's shared latestEffective() tie-break primitive directly rather than importing
// morning-brief.js's whoIsGM() wrapper -- management.js is itself statically imported into
// App.js (Settings), and morning-brief.js is a lazyPanel() target, so a static import here
// would pull its whole STORE_STAFF/CONTACTS table into the eager entry chunk (the exact trap
// App.js's own contact_registry sync comment warns about). The ONE place this component needs
// morning-brief.js at all -- seeding the very first time, before anyone has saved a real
// gmAssignments row -- uses a dynamic import instead, same technique App.js's live-sync
// useEffect and its contact_registry sync already use.
function GmAssignmentsEditor({ S, onUpdate }) {
  const today = businessDate(); // see SupervisorAssignmentsEditor's comment above
  const [seed, setSeed] = useState(null);
  useEffect(() => {
    if (S.gmAssignments && S.gmAssignments.length) return;
    import('../features/morning-brief.js').then(m => setSeed(m.seedGmAssignmentsFromStaff(m.STORE_STAFF))).catch(() => {});
  }, [S.gmAssignments]);
  const asg = (S.gmAssignments && S.gmAssignments.length) ? S.gmAssignments : (seed || []);
  const save = (next) => onUpdate({ ...JSON.parse(JSON.stringify(S)), gmAssignments: next });
  const current = {};
  for (const loc of [...new Set(asg.map(a => a.loc))]) {
    const rec = latestEffective(loc, today, asg, a => ({ gm: a.gm, gmEmail: a.gmEmail || '' }));
    if (rec) current[loc] = rec;
  }
  const [gm, setGm] = useState('');
  const [gmEmail, setGmEmail] = useState('');
  const [store, setStore] = useState('');
  const [eff, setEff] = useState(today);

  const apply = () => {
    const name = gm.trim(); if (!name) { alert('GM name required'); return; }
    const loc = String(parseInt(store.trim(), 10)); if (!loc || loc === 'NaN') { alert('Enter a store ID'); return; }
    const row = { loc, gm: name, gmEmail: gmEmail.trim(), start: eff || '' };
    save([...asg, row]);
    logOrgAssignmentChange('gm', loc, 'add', null, row).catch(() => {});
    setGm(''); setGmEmail(''); setStore('');
  };
  const editStart = (idx, val) => {
    const before = asg[idx];
    save(asg.map((a, i) => i === idx ? { ...a, start: val } : a));
    logOrgAssignmentChange('gm', before.loc, 'edit', before, { ...before, start: val }).catch(() => {});
  };
  const remove = (idx) => {
    const removed = asg[idx];
    save(asg.filter((_, i) => i !== idx));
    logOrgAssignmentChange('gm', removed.loc, 'remove', removed, null).catch(() => {});
  };
  const rows = asg.map((a, i) => ({ ...a, _i: i })).sort((a, b) => a.loc.localeCompare(b.loc) || (a.start || '').localeCompare(b.start || ''));

  return div({ className: 'set-sec' },
    div({ className: 'set-sec-t' }, 'GM Assignments (effective-dated)'),
    div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'Same effective-dated model as Supervisor Assignments: a store\'s GM on any date = the assignment with the latest effective date on/before it. Reassign by adding a row with the effective date — no need to remove the old one, the newer date wins. Blank date = since always. Every add/edit/removal here is also logged to the same permanent audit trail — even a ✕ removal stays recoverable.'),
    div({ style: { fontWeight: 600, fontSize: 12, margin: '6px 0 4px' } }, 'Current — as of today'),
    Object.keys(current).length
      ? Object.entries(current).sort((a, b) => (STORE_NAMES[a[0]] || a[0]).localeCompare(STORE_NAMES[b[0]] || b[0])).map(([loc, rec]) => div({ key: loc, style: { fontSize: 11.5, marginBottom: 2 } },
          span({ style: { fontWeight: 600 } }, (STORE_NAMES[loc] || loc) + ': '),
          span({ style: { color: 'var(--text3)' } }, rec.gm + (rec.gmEmail ? ' (' + rec.gmEmail + ')' : ''))))
      : div({ style: { fontSize: 11, color: 'var(--text3)' } }, '—'),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assign / reassign a store'),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      inp({ className: 'set-inp', placeholder: 'Store ID', value: store, onChange: e => setStore(e.target.value), style: { flex: '0 0 110px' } }),
      inp({ className: 'set-inp', placeholder: 'GM name', value: gm, onChange: e => setGm(e.target.value), style: { flex: '1 1 150px' } }),
      inp({ className: 'set-inp', placeholder: 'GM email (optional)', value: gmEmail, onChange: e => setGmEmail(e.target.value), style: { flex: '1 1 170px' } }),
      inp({ className: 'set-inp', type: 'date', value: eff, onChange: e => setEff(e.target.value), title: 'Effective date', style: { flex: '0 0 140px' } }),
      btn({ className: 'btn btn-sm btn-a', onClick: apply }, 'Apply')),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assignment history (' + asg.length + ')'),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 260, overflowY: 'auto' } },
      rows.map(r => div({ key: r._i, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
        span({ style: { minWidth: 160, color: 'var(--text3)' } }, r.loc + ' — ' + (STORE_NAMES[r.loc] || r.loc)),
        span({ style: { minWidth: 140, fontWeight: 600 } }, r.gm),
        inp({ className: 'set-inp', type: 'date', defaultValue: r.start || '', key: 'd' + r._i + (r.start || ''), onBlur: e => editStart(r._i, e.target.value), title: 'Effective date (blank = since always)', style: { width: 140 } }),
        btn({ className: 'btn btn-sm btn-red', style: { padding: '1px 6px', fontSize: '9px' }, onClick: () => remove(r._i) }, '✕')))));
}

// ── Role Assignments editor (owner request 2026-10-20, generalizing GM/Supervisor) ───────────
// "for anytime I make notations such as this let's mark the change somehow so that we can also
// determine strengths and weaknesses of who our people are when assigned to specific roles such
// as accounting manager of the scheduling manager to kind of coincide with notating when GM's
// change or Supervisor patches change." Same effective-dated timeline + permanent audit-log
// model as GmAssignmentsEditor/SupervisorAssignmentsEditor above, generalized to ANY role name
// rather than a third/fourth/fifth near-identical editor -- the set of roles is open-ended by
// design (new ones get named as the owner thinks of them), so `role` is free text with a
// datalist of previously-used values, same pattern SupervisorAssignmentsEditor's own supervisor-
// name field already uses for an open-ended name set. GM/Supervisor themselves are left exactly
// as they are -- proven, heavily used, not worth the migration risk to fold in here; this is the
// parallel system for everything ELSE, per the owner's own "to kind of coincide with" framing.
// Logs to the SAME org_assignment_audit table GM/Supervisor already write to
// (logOrgAssignmentChange's assignmentType param already took an arbitrary string -- only the
// DB's own CHECK constraint restricted it to 'gm'/'supervisor', widened in schema-role-
// assignment-audit-widen.sql) under a slugified assignment_type (e.g. 'accounting_manager') so
// the one audit trail covers every role uniformly. Strengths/weaknesses-by-person analytics
// (the owner's own stated end goal) is a separate, later project that needs real assignment
// history to work from -- this just builds the thing that records it.
function roleSlug(name) {
  const s = String(name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return s.length >= 2 ? s : 'role';
}
function RoleAssignmentsEditor({ S, onUpdate }) {
  const today = businessDate(); // see SupervisorAssignmentsEditor's comment above
  const asg = S.roleAssignments || [];
  const save = (next) => onUpdate({ ...JSON.parse(JSON.stringify(S)), roleAssignments: next });
  const roleNames = [...new Set(asg.map(a => a.role))].sort();
  const personNames = [...new Set(asg.map(a => a.person))].sort();
  // Current, grouped by role then store -- each (role, loc) pair resolved independently via
  // latestEffective (same "latest start <= date wins" rule GM/Supervisor already use), since a
  // store can hold a current assignee under several different roles at once.
  const currentByRole = {};
  for (const role of roleNames) {
    const roleRows = asg.filter(a => a.role === role);
    const locs = [...new Set(roleRows.map(a => a.loc))];
    const perLoc = {};
    for (const loc of locs) {
      const rec = latestEffective(loc, today, roleRows, a => ({ person: a.person, email: a.email || '' }));
      if (rec) perLoc[loc] = rec;
    }
    if (Object.keys(perLoc).length) currentByRole[role] = perLoc;
  }
  const [role, setRole] = useState('');
  const [person, setPerson] = useState('');
  const [email, setEmail] = useState('');
  const [store, setStore] = useState('');
  const [eff, setEff] = useState(today);

  const apply = () => {
    const roleName = role.trim(); if (!roleName) { alert('Role name required'); return; }
    const name = person.trim(); if (!name) { alert('Person name required'); return; }
    const loc = String(parseInt(store.trim(), 10)); if (!loc || loc === 'NaN') { alert('Enter a store ID'); return; }
    const row = { loc, role: roleName, person: name, email: email.trim(), start: eff || '' };
    save([...asg, row]);
    logOrgAssignmentChange(roleSlug(roleName), loc, 'add', null, row).catch(() => {});
    setPerson(''); setEmail(''); setStore('');
  };
  const editStart = (idx, val) => {
    const before = asg[idx];
    save(asg.map((a, i) => i === idx ? { ...a, start: val } : a));
    logOrgAssignmentChange(roleSlug(before.role), before.loc, 'edit', before, { ...before, start: val }).catch(() => {});
  };
  const remove = (idx) => {
    const removed = asg[idx];
    save(asg.filter((_, i) => i !== idx));
    logOrgAssignmentChange(roleSlug(removed.role), removed.loc, 'remove', removed, null).catch(() => {});
  };
  const rows = asg.map((a, i) => ({ ...a, _i: i })).sort((a, b) => a.role.localeCompare(b.role) || a.loc.localeCompare(b.loc) || (a.start || '').localeCompare(b.start || ''));

  return div({ className: 'set-sec' },
    div({ className: 'set-sec-t' }, 'Role Assignments (effective-dated)'),
    div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'For any role besides GM/Supervisor — Accounting Manager, Scheduling Manager, whatever comes up. Same effective-dated model: a store\'s assignee for a role on any date = the assignment with the latest effective date on/before it. Reassign by adding a row with the effective date — no need to remove the old one, the newer date wins. Blank date = since always. Every add/edit/removal here is also logged to the same permanent audit trail GM/Supervisor changes use — even a ✕ removal stays recoverable.'),
    div({ style: { fontWeight: 600, fontSize: 12, margin: '6px 0 4px' } }, 'Current — as of today'),
    Object.keys(currentByRole).length
      ? Object.entries(currentByRole).sort((a, b) => a[0].localeCompare(b[0])).map(([roleName, perLoc]) =>
          div({ key: roleName, style: { marginBottom: 6 } },
            div({ style: { fontWeight: 700, fontSize: 11.5 } }, roleName + ':'),
            Object.entries(perLoc).sort((a, b) => (STORE_NAMES[a[0]] || a[0]).localeCompare(STORE_NAMES[b[0]] || b[0])).map(([loc, rec]) =>
              div({ key: loc, style: { fontSize: 11.5, marginLeft: 10 } },
                span({ style: { color: 'var(--text3)' } }, (STORE_NAMES[loc] || loc) + ': '),
                span({ style: { fontWeight: 600 } }, rec.person + (rec.email ? ' (' + rec.email + ')' : ''))))))
      : div({ style: { fontSize: 11, color: 'var(--text3)' } }, '—'),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assign / reassign a role'),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      inp({ className: 'set-inp', placeholder: 'Role (new or existing)', value: role, onChange: e => setRole(e.target.value), list: 'role-names', style: { flex: '1 1 150px' } }),
      h('datalist', { id: 'role-names' }, roleNames.map(n => opt({ key: n, value: n }))),
      inp({ className: 'set-inp', placeholder: 'Person name', value: person, onChange: e => setPerson(e.target.value), list: 'role-person-names', style: { flex: '1 1 150px' } }),
      h('datalist', { id: 'role-person-names' }, personNames.map(n => opt({ key: n, value: n }))),
      inp({ className: 'set-inp', placeholder: 'Email (optional)', value: email, onChange: e => setEmail(e.target.value), style: { flex: '1 1 170px' } }),
      inp({ className: 'set-inp', placeholder: 'Store ID', value: store, onChange: e => setStore(e.target.value), style: { flex: '0 0 110px' } }),
      inp({ className: 'set-inp', type: 'date', value: eff, onChange: e => setEff(e.target.value), title: 'Effective date', style: { flex: '0 0 140px' } }),
      btn({ className: 'btn btn-sm btn-a', onClick: apply }, 'Apply')),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Assignment history (' + asg.length + ')'),
    div({ style: { display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 260, overflowY: 'auto' } },
      rows.map(r => div({ key: r._i, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
        span({ style: { minWidth: 120, fontWeight: 700 } }, r.role),
        span({ style: { minWidth: 160, color: 'var(--text3)' } }, r.loc + ' — ' + (STORE_NAMES[r.loc] || r.loc)),
        span({ style: { minWidth: 120, fontWeight: 600 } }, r.person),
        inp({ className: 'set-inp', type: 'date', defaultValue: r.start || '', key: 'd' + r._i + (r.start || ''), onBlur: e => editStart(r._i, e.target.value), title: 'Effective date (blank = since always)', style: { width: 140 } }),
        btn({ className: 'btn btn-sm btn-red', style: { padding: '1px 6px', fontSize: '9px' }, onClick: () => remove(r._i) }, '✕')))));
}

// ── Store Status editor (dispatch 2026-10-14, Lindsay 18213 -> 44689 relocation) ─────────────
// Set or clear a store's LAST DAY OF OPERATION. Persists to settings.storeLifecycle -> org_config
// 'app_settings', the same blanket-merge sync every other settings key already uses -- no new
// Supabase table, no per-key allowlist to extend. Deliberately a flat {loc: date} map (not an
// effective-dated timeline like Supervisor/GM Assignments above) -- a store closes once.
//
// This is the "toggle it or set it when needed" control: set the real date whenever it's
// confirmed (even weeks ahead, per isStoreClosedOn/activeStoreIds in constants.js), or set it to
// today for an instant close, or clear it to reopen/undo. Closing a store here does NOT delete or
// hide its history anywhere -- Store Dashboard, Analytics and drilldowns are unaffected; only
// Smart Targets' roster (the first wired consumer) stops computing targets for it once the date
// is reached.
function StoreStatusEditor({ S, onUpdate }) {
  const today = businessDate(); // see SupervisorAssignmentsEditor's comment above
  const lifecycle = S.storeLifecycle || {};
  const openDates = S.storeOpenDates || {};
  const save = (next) => onUpdate({ ...JSON.parse(JSON.stringify(S)), storeLifecycle: next });
  const saveOpen = (next) => onUpdate({ ...JSON.parse(JSON.stringify(S)), storeOpenDates: next });
  const [store, setStore] = useState('');
  const [closeDate, setCloseDate] = useState(today);
  const [newStore, setNewStore] = useState('');
  const [openDate, setOpenDate] = useState(today);

  const apply = () => {
    const loc = String(parseInt(store.trim(), 10)); if (!loc || loc === 'NaN') { alert('Enter a store ID'); return; }
    if (!closeDate) { alert('Pick a close date (or use the ✕ on an existing row to reopen a store)'); return; }
    save({ ...lifecycle, [loc]: closeDate });
    setStore('');
  };
  const editDate = (loc, val) => {
    if (!val) { const next = { ...lifecycle }; delete next[loc]; save(next); return; }
    save({ ...lifecycle, [loc]: val });
  };
  const reopen = (loc) => { const next = { ...lifecycle }; delete next[loc]; save(next); };
  const rows = Object.entries(lifecycle).sort((a, b) => (STORE_NAMES[a[0]] || a[0]).localeCompare(STORE_NAMES[b[0]] || b[0]));

  const applyOpen = () => {
    const loc = String(parseInt(newStore.trim(), 10)); if (!loc || loc === 'NaN') { alert('Enter a store ID'); return; }
    if (!openDate) { alert('Pick an opening date (or use the ✕ on an existing row to clear it)'); return; }
    saveOpen({ ...openDates, [loc]: openDate });
    setNewStore('');
  };
  const editOpenDate = (loc, val) => {
    if (!val) { const next = { ...openDates }; delete next[loc]; saveOpen(next); return; }
    saveOpen({ ...openDates, [loc]: val });
  };
  const clearOpen = (loc) => { const next = { ...openDates }; delete next[loc]; saveOpen(next); };
  const openRows = Object.entries(openDates).sort((a, b) => (STORE_NAMES[a[0]] || a[0]).localeCompare(STORE_NAMES[b[0]] || b[0]));

  return div({ className: 'set-sec' },
    div({ className: 'set-sec-t' }, 'Store Status (closed/retired + new/opening stores)'),
    div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'Set a store\'s last day of operation ahead of time, or on the day itself — either way, it automatically drops out of Smart Targets\' roster once that date is reached, with no need to remember to flip anything on the day. A closed store\'s history stays fully visible everywhere else (Store Dashboard, Analytics, drilldowns) — this only stops it from being counted as a currently-operating store. Clear the date (✕) to reopen/undo.'),
    div({ style: { fontWeight: 600, fontSize: 12, margin: '6px 0 4px' } }, 'Closed / closing'),
    rows.length
      ? div({ style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          rows.map(([loc, date]) => div({ key: loc, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
            span({ style: { minWidth: 160, fontWeight: 600 } }, loc + ' — ' + (STORE_NAMES[loc] || loc)),
            inp({ className: 'set-inp', type: 'date', defaultValue: date, key: loc + date, onBlur: e => editDate(loc, e.target.value), title: 'Last day of operation', style: { width: 140 } }),
            date <= today
              ? span({ style: { fontSize: 10, color: 'var(--crit,#ef4444)', fontWeight: 600 } }, 'Closed')
              : span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'Closing'),
            btn({ className: 'btn btn-sm btn-red', style: { padding: '1px 6px', fontSize: '9px' }, onClick: () => reopen(loc) }, '✕ Reopen'))))
      : div({ style: { fontSize: 11, color: 'var(--text3)' } }, '— every store is active —'),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Close a store'),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      inp({ className: 'set-inp', placeholder: 'Store ID', value: store, onChange: e => setStore(e.target.value), style: { flex: '0 0 110px' } }),
      inp({ className: 'set-inp', type: 'date', value: closeDate, onChange: e => setCloseDate(e.target.value), title: 'Last day of operation', style: { flex: '0 0 140px' } }),
      btn({ className: 'btn btn-sm btn-a', onClick: apply }, 'Apply')),

    // Opening side (owner-reported 2026-11-03: new-store 44689 showing up with a real sales
    // target on the October Pace-to-Target view, weeks before its planned November open). A
    // store with no opening date set behaves exactly as before — always eligible — so this is
    // opt-in per new store, same as the closing side above.
    div({ style: { fontWeight: 700, fontSize: 12.5, margin: '18px 0 4px', borderTop: '.5px solid var(--bdr)', paddingTop: 12 } }, 'New / opening stores'),
    div({ style: { fontSize: 11, color: 'var(--text3)', marginBottom: 8, lineHeight: 1.5 } },
      'Set a brand-new store\'s FIRST day of operation ahead of time, and it stays out of Pace-to-Target / Monthly Projections for any month before that date — even if it already has a sales target entered — then appears automatically once the viewed month reaches the open date. Clear the date (✕) once the store is fully live and this no longer matters.'),
    openRows.length
      ? div({ style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          openRows.map(([loc, date]) => div({ key: loc, style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5 } },
            span({ style: { minWidth: 160, fontWeight: 600 } }, loc + ' — ' + (STORE_NAMES[loc] || loc)),
            inp({ className: 'set-inp', type: 'date', defaultValue: date, key: loc + date, onBlur: e => editOpenDate(loc, e.target.value), title: 'First day of operation', style: { width: 140 } }),
            date > today
              ? span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'Not yet open')
              : span({ style: { fontSize: 10, color: 'var(--good,#10b981)', fontWeight: 600 } }, 'Open'),
            btn({ className: 'btn btn-sm btn-red', style: { padding: '1px 6px', fontSize: '9px' }, onClick: () => clearOpen(loc) }, '✕ Clear'))))
      : div({ style: { fontSize: 11, color: 'var(--text3)' } }, '— no pending-open stores —'),

    div({ style: { fontWeight: 600, fontSize: 12, margin: '12px 0 4px' } }, 'Add a new store'),
    div({ style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      inp({ className: 'set-inp', placeholder: 'Store ID', value: newStore, onChange: e => setNewStore(e.target.value), style: { flex: '0 0 110px' } }),
      inp({ className: 'set-inp', type: 'date', value: openDate, onChange: e => setOpenDate(e.target.value), title: 'First day of operation', style: { flex: '0 0 140px' } }),
      btn({ className: 'btn btn-sm btn-a', onClick: applyOpen }, 'Apply')));
}

// Generic name→store-list group editor — mirrors the 'operators' section's add/rename/remove-row
// UI + "Sync from defaults" reset exactly (see activeSection==='operators' below), parameterized
// by settings field so DOs/OMs (and any future tier) reuse the same three UI states instead of a
// hand-rolled second implementation. `field` is the settings key (e.g. 'doGroups'); `title`/`note`
// are the section heading + description text.
function GroupsEditor({S, onUpdate, field, title, note}) {
  const groups = S[field] || {};
  const inputId = 'new-' + field;
  return div({className:'set-sec'},
    div({className:'set-sec-t'}, title),
    div({className:'set-note'}, note),
    div({style:{marginBottom:8}},
      btn({className:'btn btn-sm',onClick:()=>{
        const n={...S,[field]:{...(DEF_SETTINGS[field]||{})}};
        onUpdate(n);
      }},'↺ Sync from defaults')
    ),
    Object.entries(groups).map(([name,ids])=>div({key:name,className:'set-row'},
      div({style:{display:'flex',gap:6,alignItems:'center',marginBottom:3}},
        div({className:'set-lbl',style:{margin:0,fontWeight:600}},name),
        btn({className:'btn btn-sm btn-red',style:{padding:'1px 6px',fontSize:'9px'},onClick:()=>{if(confirm('Remove '+name+'?')){const next=JSON.parse(JSON.stringify(S));delete next[field][name];onUpdate(next);}}},'✕')
      ),
      inp({className:'set-inp',defaultValue:ids.join(','),key:name+ids.join(','),onBlur:e=>{
        const next=JSON.parse(JSON.stringify(S));
        if(!next[field])next[field]={};
        next[field][name]=e.target.value.split(',').map(s=>s.trim()).filter(Boolean);
        onUpdate(next);
      }})
    )),
    div({className:'set-row'},
      div({className:'set-lbl',style:{marginBottom:6}},'Add'),
      div({style:{display:'flex',gap:6}},
        inp({id:inputId,className:'set-inp',placeholder:'Name',style:{flex:1}}),
        btn({className:'btn btn-sm btn-a',onClick:()=>{const n=document.getElementById(inputId).value.trim();if(n){const next=JSON.parse(JSON.stringify(S));if(!next[field])next[field]={};next[field][n]=[];onUpdate(next);document.getElementById(inputId).value='';}}},' +')
      )
    )
  );
}

function Settings({settings, onUpdate, onClose, userRole, isDeveloper, accessibleLocs, onClearAll, onOpenStoreNotes, onOpenAdmin, onOpenRoleExplainer}) {
  const S=settings;
  const [activeSection, setActiveSection] = useState('identity');

  // Owner request 2026-10-17 (app_access_log) -- App.js only mounts this behind its own
  // perm('settings.view') gate (VP/DO/Admin/Owner only), so logging on mount needs no internal
  // permState dance like Security's.
  useEffect(() => { logAppAccess('panel_view', 'settings').catch(() => {}); }, []);
  // Panel-view duration (owner request, live 2026-12-10) -- settings is NOT route:true, so it
  // gets the same explicit hook call as Admin Panel/Panel Manager. No action_taken wiring here
  // (deliberate) -- Settings has dozens of independent save-as-you-go toggles, not one primary
  // CTA a "did they act" signal could meaningfully attach to; action_taken stays null for every
  // 'settings' session, which is the honest "not tracked here" value, not a measured false.
  usePanelViewSession('settings');
  const set=(path,val)=>{const keys=path.split('.');const next=JSON.parse(JSON.stringify(S));let cur=next;keys.slice(0,-1).forEach(k=>{if(!cur[k])cur[k]={};cur=cur[k];});cur[keys[keys.length-1]]=val;onUpdate(next);};
  const inp2=({path,...rest})=>inp({...rest,value:S[path]??'',onChange:e=>set(path,isNaN(e.target.value)?e.target.value:+e.target.value)});
  const Toggle=({label,path,options})=>div({className:'set-row'},div({className:'set-lbl'},label),div({style:{display:'flex',gap:4}},options.map(([l,v])=>btn({key:String(l),className:'sbtn'+(S[path]===v?' on':''),onClick:()=>set(path,v),style:{fontSize:'10px',padding:'2px 8px'}},l))));

  return h(ModalShell,{
    title:'⚙ Settings', subtitle:h(InfoIcon,{articleKey:'settings_guide'}), onClose, maxWidth:640, zIndex:Z.modal,
    justify:'flex-start', bodyStyle:{padding:0,display:'flex',overflow:'hidden'},
  },
        // ── Sidebar menu
        div({style:{width:140,flexShrink:0,borderRight:'.5px solid var(--bdr)',
          background:'var(--surf2)',padding:'8px 0',overflowY:'auto'}},
          ...[['identity','👤 Identity'],['forecast','📐 Forecast'],['labor','👥 Labor'],
              ['appearance','🎨 Theme'],['metrics','📊 Metrics'],['operators','🏢 Operators'],['dos','🏛 DOs'],['supervisors','🗂 Patches'],['gms','👔 GMs'],['roles','🧑‍💼 Roles'],['oms','⚙ OMs'],['store-status','🔁 Store Status'],
              ['ai','🤖 AI'],['store-notes','📍 Store Notes'],
              ...(onOpenAdmin?[['users','👥 Users']]:[]),
              // ⚠️ CORRECTED (RBAC audit, 2026-09-16): 'developer' is not a real profiles.role
              // value (the live DB constraint allows admin/owner/vp/do/om/area_supervisor/gm/
              // sm_am_dm/manager, per src/engine/permissions.js's DEFAULT_ROLES) -- all three tabs
              // below were previously unreachable by any real profile, including the owner's own.
              // ⚠️ CHANGED 2026-12-09 (RBAC dispatch, owner go-ahead): "🛠 Dev" specifically is now
              // gated by the independent, additive `profiles.is_developer` flag, not role --
              // this is genuinely engineering-only capability, which the owner was explicit
              // should NOT follow a business owner/operator's admin/owner-tier role. "🗄 Data" and
              // "🔄 Data Pulls" are UNCHANGED (still admin/owner role-gated) -- those are ordinary
              // app-wide admin capability, not engineering-only, so they stay with everything
              // else that was deliberately left alone this pass.
              ...(isDeveloper?[['dev','🛠 Dev']]:[]),
              ...(userRole==='admin'||userRole==='owner'?[['data','🗄 Data']]:[]),
              ...(userRole==='admin'||userRole==='owner'?[['pulls','🔄 Data Pulls']]:[])]
          .map(([k,l])=>div({key:k,
            onClick:()=>setActiveSection(k),
            style:{padding:'8px 14px',fontSize:'10px',fontWeight:activeSection===k?700:400,
              color:activeSection===k?'var(--amber)':'var(--text2)',
              background:activeSection===k?'rgba(245,158,11,.08)':'transparent',
              cursor:'pointer',borderLeft:activeSection===k?'2px solid var(--amber)':'2px solid transparent'}
          },l))
        ),
        // ── Section content
        div({style:{flex:1,overflowY:'auto',padding:'14px 18px'}},

        activeSection==='users'&&onOpenAdmin&&div({className:'set-sec'},
          div({className:'set-sec-t'},'👥 Users'),
          div({className:'set-note'},'Manage user roles, accessible stores, and org permissions.'),
          div({className:'set-row'},
            btn({className:'sbtn on',style:{fontSize:'11px',padding:'6px 14px'},onClick:onOpenAdmin},'Open User Management →')
          )
        ),

        activeSection==='ai'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'🤖 AI & Integrations'),
          div({className:'set-sec-t'},'AI & Integrations'),
          div({className:'set-note'},'Anthropic API key enables AI Lookup in Backtest and Anomaly panels. Stored locally in your browser.'),
          div({className:'set-row'},
            div({className:'set-lbl'},'Anthropic API Key',h('a',{href:'https://console.anthropic.com',target:'_blank',style:{fontSize:'9px',color:'#818cf8',marginLeft:6}},'Get key →')),
            inp({className:'set-inp',type:'password',defaultValue:(()=>{try{return localStorage.getItem('mf_anthropic_key')||'';}catch{return '';}})(),placeholder:'sk-ant-…',onBlur:e=>{try{if(e.target.value.trim())localStorage.setItem('mf_anthropic_key',e.target.value.trim());else localStorage.removeItem('mf_anthropic_key');}catch{}},style:{fontFamily:'var(--mono)',fontSize:'11px'}})
          )
        ),

        activeSection==='identity'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Identity'),
          div({className:'set-row'},div({className:'set-lbl'},'Your Name'),inp({className:'set-inp',defaultValue:S.userName||'',onBlur:e=>set('userName',e.target.value),placeholder:'e.g. Fletcher',title:'Used in the At a Glance welcome greeting'})),
          div({className:'set-row'},div({className:'set-lbl'},'District Name'),inp({className:'set-inp',defaultValue:S.districtName||'',onBlur:e=>set('districtName',e.target.value),placeholder:'e.g. McDOK'})),
          div({className:'set-note'},'Appears in report headers, file exports, and email subjects. Update if your district or operating company name changes. Stays editable.'),
          div({className:'set-row'},div({className:'set-lbl'},'Operator Name'),inp({className:'set-inp',defaultValue:S.operatorName||'',onBlur:e=>set('operatorName',e.target.value),placeholder:'e.g. Ryan Thorley'})),
          // Your Access (fresh-eyes role audit, 2026-11-11, memory/finding-fresh-eyes-role-audit-
          // 2026-11-11.md §4 Q11b, owner-approved "implement all of the items"): nothing
          // previously told the user themselves whether their accessible_locs scope was
          // narrower than "everything" -- a GM given access to only their own store had no
          // on-screen confirmation that was intentional vs. a bug, which matters most the first
          // time a second trusted operator (the stated beta plan) logs in and sees fewer stores
          // than they expected. accessible_locs/RLS is the real scoping mechanism (CLAUDE.md's
          // RBAC section) -- this is read-only confirmation of it, not a second access control.
          div({style:{marginTop:18,paddingTop:14,borderTop:'1px solid var(--bdr)'}},
            div({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.1em',textTransform:'uppercase',color:'var(--text2)',marginBottom:8}},'Your Access'),
            div({className:'set-row'},div({className:'set-lbl'},'Role'),
              div({style:{fontSize:12,color:'var(--text)',fontWeight:700}},getRoleById(userRole,DEFAULT_ROLES)?.label||userRole)),
            div({className:'set-row'},div({className:'set-lbl'},'Stores'),
              div({style:{fontSize:12,color:'var(--text)'}},
                Array.isArray(accessibleLocs)&&accessibleLocs.length
                  ? `${accessibleLocs.length} of ${Object.keys(STORE_NAMES).length}: `+accessibleLocs.map(l=>sName(l)||l).join(', ')
                  : `All ${Object.keys(STORE_NAMES).length} stores`)),
            div({className:'set-note'},Array.isArray(accessibleLocs)&&accessibleLocs.length
              ? 'This is intentional, set by an admin for your account — not every store is hidden by accident. Contact an admin if this looks wrong.'
              : 'No store restriction is set on your account — you see every store this role\'s permissions allow.'),
            // "What You Can Do" screen (fresh-eyes role audit, 2026-11-11, §4 Q11a) -- the fuller,
            // plain-language version of this exact summary, with every permission and panel
            // listed out rather than just role+store scope.
            onOpenRoleExplainer&&div({style:{marginTop:10}},
              btn({className:'btn btn-sm',style:{fontWeight:600,padding:'6px 14px'},
                onClick:()=>{ onClose&&onClose(); onOpenRoleExplainer(); }
              },'🧭 What You Can Do'))
          ),
          div({style:{marginTop:18,paddingTop:14,borderTop:'1px solid var(--bdr)'}},
            div({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.1em',textTransform:'uppercase',color:'var(--text2)',marginBottom:8}},'Data Policy'),
            div({className:'set-note',style:{lineHeight:1.7}},
              h('strong',{style:{color:'var(--text)'}},'Data Notice: '),
              'This tool processes McDonald\'s operational data (sales, labor, food cost, customer satisfaction). ' +
              'Data is stored in Supabase (PostgreSQL) and accessed only by authorized users. ' +
              'No data is shared with third parties. For questions, contact fletcher.reaves@mcreaves.com.'
            )
          )
        ),
        activeSection==='forecast'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Forecast Parameters'),
          div({className:'set-row'},div({className:'set-lbl'},'Weeks Back (trend)'),inp2({className:'set-inp',path:'weeksBack',type:'number',min:2,max:12})),
          div({className:'set-note'},'How many weeks of rolling data to use when computing the 6-week ops/labor averages shown on store dashboards. Default 6. Increase to 12 for very volatile stores; decrease to 2–3 for stores that changed recently (new manager, remodel, etc).'),
          div({className:'set-row'},div({className:'set-lbl'},'Week Start Day'),
            h('select',{className:'set-inp',value:S.weekStartDay!==undefined?S.weekStartDay:3,
              onChange:e=>set('weekStartDay',+e.target.value)},
              h('option',{value:0},'Sunday'),
              h('option',{value:1},'Monday'),
              h('option',{value:3},'Wednesday (McDonald\'s)'),
              h('option',{value:4},'Thursday'),
              h('option',{value:5},'Friday')
            )
          ),
          div({className:'set-row'},div({className:'set-lbl'},'Tolerance % (pass/miss)'),inp2({className:'set-inp',path:'tolerance',type:'number',min:1,max:15})),
          div({className:'set-note'},'The ± percentage band that defines Pass vs Miss on scorecards and in reports. A store within this range of its target counts as passing. Default 3%. Tighter = higher standards; wider = more tolerance for variance.'),
          div({className:'set-note'},'LY Method: Each projected day compares to the actual same day of week, 52 weeks prior (e.g., Monday Jun 1, 2026 → actual Monday Jun 2, 2025). Holidays and tagged events are skipped to the next clean comparable week. No synthetic blending is applied — LY always reflects real historical data you can verify.'),
          div({className:'set-note'},'If a LY date had an unusual result (event, closure, weather), tag it in Events. The engine automatically skips tagged dates and uses the next clean comparable week instead.'),
          div({className:'set-row'},div({className:'set-lbl'},'Plus-Up %'),inp2({className:'set-inp',path:'plusUp',type:'number',min:-10,max:20})),
          div({className:'set-note'},'+2% means the model adds 2% on top of its calculation. Management judgment override — applied directly to every forecast day. Use when model consistently under- or over-calls. Per-store override available in store settings.'),
          h(Toggle,{label:'Cascade',path:'cascade',options:[['On',true],['Off',false]]}),
          div({className:'set-note'},'Cascade: each week forecast anchors to the prior week projected sales. Best OFF for most stores.'),
          div({className:'set-note'},'Each week\'s forecast anchors to the prior week\'s projected sales instead of last year\'s actual. Best OFF for most stores — ON can compound errors over long projection windows.'),
          div({className:'set-row'},
            div({className:'set-lbl'},'Trend Weights (T2/T4/T6)'),
            div({style:{display:'flex',gap:4}},
              ['t2','t4','t6'].map(k=>inp({key:k,className:'set-inp',defaultValue:S.trendWeights?S.trendWeights[k]:'',type:'number',min:0,max:1,step:.05,style:{width:52},onBlur:e=>set('trendWeights.'+k,+e.target.value),placeholder:k==='t2'?.5:k==='t4'?.3:.2}))
            )
          )
        ),
        activeSection==='labor'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Labor % Thresholds'),
          div({className:'set-row'},div({className:'set-lbl'},'Green threshold (±%)'),inp2({className:'set-inp',path:'laborGreenPct',type:'number',min:.1,max:2,step:.1})),
          div({className:'set-note'},'Labor% within this many points of target shows green on scorecards. Default ±0.3%. This is your acceptable operating range — tighter for high-volume stores, slightly wider for smaller stores.'),
          div({className:'set-row'},div({className:'set-lbl'},'Yellow threshold (±%)'),inp2({className:'set-inp',path:'laborYellowPct',type:'number',min:.5,max:5,step:.1})),
          div({style:{marginTop:14,paddingTop:12,borderTop:'1px solid var(--bdr)'}},
            div({className:'set-row'},div({className:'set-lbl'},'Coaching threshold (±hrs/day)'),inp2({className:'set-inp',path:'laborCoachHrsPerDay',type:'number',min:1,max:40,step:1})),
            div({className:'set-note'},'Store Cockpit’s Labor & Scheduling "Coach" box: the planning (Needed→Scheduled) and execution (Scheduled→Actual) weekly gaps are each compared to this many hours per day, scaled by the week’s day count. Below it, neither gap is treated as a coaching signal — a 0-hour-flat schedule isn’t realistic, this is the accepted band. Above it, the box names which side (the schedule build or the shift execution) is driving the miss. Default 10, the owner’s stated rule of thumb.')
          )
        ),
        activeSection==='appearance'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'🎨 Appearance'),
          div({className:'set-note'},'Choose a color theme and display mode. Each theme reflects a different visual identity — all data and functionality are identical across themes.'),
          // Theme picker
          div({style:{marginBottom:10}},
            div({style:{fontSize:'10px',color:'var(--text2)',marginBottom:6,fontWeight:600}},'Color Theme'),
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6}},
              [
                {id:'daybreak',label:'Daybreak',desc:'Clean white + warm orange — Time Off mockup style (default)'},
                {id:'command',label:'Command Center',desc:'Navy + Gold (QSRSoft-inspired)'},
                {id:'golden', label:'Golden Standard',desc:'Warm charcoal + McD Gold'},
                {id:'dualbrand',label:'Dual Brand',desc:'MCDOK Red vs EA Teal - two orgs'},
                {id:'refined', label:'Refined Dark',desc:'Minimal premium — Bloomberg style'},
              ].map(({id,label,desc})=>
                div({key:id,
                  style:{border:'.5px solid '+(S.theme===id?'var(--acc1)':'var(--bdr)'),
                    borderRadius:'var(--r)',padding:'8px 10px',cursor:'pointer',
                    background:S.theme===id?'var(--adim)':'transparent',
                    transition:'all .15s'},
                  onClick:()=>set('theme',id)},
                  div({style:{display:'flex',alignItems:'center',gap:6}},
                    div({style:{width:10,height:10,borderRadius:'50%',
                      background:id==='daybreak'?'#FF5A1F':id==='command'?'#FFBC0D':id==='golden'?'#FFC72C':id==='dualbrand'?'#DA291C':'#FFB700'}}),
                    div({style:{fontWeight:600,fontSize:'10px'}},label),
                    S.theme===id&&span({style:{marginLeft:'auto',color:'var(--acc1)',fontSize:'9px'}},'✓ Active')
                  ),
                  div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},desc)
                )
              )
            )
          ),
          // Light / Dark toggle
          div({style:{display:'flex',alignItems:'center',gap:10,marginBottom:6}},
            div({style:{fontSize:'10px',color:'var(--text2)',fontWeight:600}},'Display Mode'),
            div({style:{display:'flex',gap:4}},
              ['light','dark'].map(mode=>
                btn({key:mode,
                  className:'btn btn-sm'+(S.colorMode===mode?' btn-a':''),
                  style:{padding:'3px 12px',fontSize:'10px'},
                  onClick:()=>set('colorMode',mode)},
                  mode==='light'?'☀ Light':'🌙 Dark'
                )
              )
            )
          ),
          div({className:'set-note'},'System preference is the default. Override here sticks across sessions.'),
          // Nav regroup pilot (2026-10-07, owner-approved) — ships active ('v2') by default;
          // Classic is a one-click revert, same spirit as the Food Cost Focus View toggle.
          div({style:{display:'flex',alignItems:'center',gap:10,marginTop:14,paddingTop:14,borderTop:'.5px solid var(--bdr)'}},
            div({style:{fontSize:'10px',color:'var(--text2)',fontWeight:600}},'Navigation'),
            div({style:{display:'flex',gap:4}},
              [['v2','✨ Grouped (new)'],['classic','📋 Classic']].map(([id,label])=>
                btn({key:id,
                  className:'btn btn-sm'+((S.navStyle==='classic'?'classic':'v2')===id?' btn-a':''),
                  style:{padding:'3px 12px',fontSize:'10px'},
                  onClick:()=>set('navStyle',id)},
                  label
                )
              )
            )
          ),
          div({className:'set-note'},'Grouped nav tucks forecasting/backtest/correlation tools under a collapsible "🔷 Deep Dive" section. Switch back to Classic any time — nothing is removed either way.'),
          // Default landing panel (owner request 2026-11-02): "give users a setting to decide
          // which panel they see first." Home/District View are the two reserved view-level
          // values; everything else is a real route:true panel-registry id, same set routePanel's
          // own URL mechanism already supports -- so this setting and a bookmarked `?panel=` link
          // can never disagree about what's a valid destination.
          div({style:{display:'flex',alignItems:'center',gap:10,marginTop:14,paddingTop:14,borderTop:'.5px solid var(--bdr)'}},
            div({style:{fontSize:'10px',color:'var(--text2)',fontWeight:600}},'Default Landing Panel'),
            sel({className:'set-inp',style:{fontSize:'10px',padding:'4px 8px'},
              value:S.defaultLandingPanel||'command',
              onChange:e=>set('defaultLandingPanel',e.target.value==='command'?null:e.target.value)},
              opt({value:'command'},'⌂ Home'),
              opt({value:'district'},'⊞ District View'),
              ...PANELS.filter(p=>p.route).sort((a,b)=>a.label.localeCompare(b.label))
                .map(p=>opt({key:p.id,value:p.id},(p.icon?p.icon+' ':'')+p.label))
            )
          ),
          div({className:'set-note'},'Which panel you land on when you open the app. A shared link with its own panel always takes you there instead.')
        ),
        activeSection==='metrics'&&div({className:'set-sec'},
          div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}},
            div({className:'set-sec-t',style:{margin:0}},'Scoring Weights '),
            h(InfoIcon,{articleKey:'model_health'})
          ),
          div({className:'set-note',style:{marginBottom:10}},'Adjust how Ops and Controls metrics are weighted in the combined score. Default 70/30. These weights affect ALL store scorecards — calibrate to reflect your district\'s priorities.'),
          h(Toggle,{label:'Scoring Mode',path:'scoringMode',options:[['Absolute','absolute'],['Relative','relative'],['Optimistic','optimistic']]}),
          div({className:'set-row'},div({className:'set-lbl'},'Controls Weight %'),inp2({className:'set-inp',path:'ctrlWeight',type:'number',min:0,max:80})),
          div({className:'set-note'},'Controls Weight: % of Ops Score from Controls scorecard vs Operations scorecard. Default 30%. Affects score display only — does not affect forecasts.')
        ),
        activeSection==='metrics'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Active Metrics'),
          div({className:'set-note'},'Toggle metrics off to exclude them from scoring.'),
          div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:4,marginTop:4}},
            Object.entries({oepe:'OEPE',kvst:'KVS Time',kvsu:'KVS Usage',park:'DT Parked%',tpph:'TPPH',labor:'Labor%',r2p:'R2P',cashOS:'Cash O/S',tRedA:'T-Red After',ot:'OT Hours',refund:'Refunds',disc:'Discounts'}).map(([key,label])=>{
              const active=(S.metricActive||{})[key]!==false;
              return div({key,style:{display:'flex',alignItems:'center',gap:6,padding:'3px 6px',background:active?'rgba(16,185,129,.06)':'rgba(239,68,68,.06)',border:`.5px solid ${active?'rgba(16,185,129,.2)':'rgba(239,68,68,.2)'}`,borderRadius:'var(--r)',cursor:'pointer'},onClick:()=>{const next=JSON.parse(JSON.stringify(S.metricActive||{}));next[key]=!active;set('metricActive',next);}},
                span({style:{fontSize:'10px'}}),active?'✓':'✗',
                span({style:{fontSize:'10px',color:active?'var(--text)':'var(--text3)',marginLeft:4}},label)
              );
            })
          )
        ),
        activeSection==='forecast'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Forecast Model — Enhancement Toggles'),
          div({className:'set-note'},'Control which forecast enhancements are active. Changes take effect immediately. Toggle off if you suspect an enhancement is affecting accuracy negatively.'),
          div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10,marginBottom:12}},
            ...([
              ['useTrendInForecast','Trend Integration','Blend recent trend into the primary forecast formula. Alpha controls how strongly trend moves the number.',true],
              ['useGCAModel','GC × Avg Check Model (primary)','When ON, forecast = Forecast Guest Count × LY Avg Check. Computes alongside LY model — compare both.',false],
              ['showGCAComparison','Show Both Models in Projection','Show LY model and GCA model side-by-side in the Projection Workflow table.',true],
              ['useEventRegistry','Event Registry Adjustment','Apply learned historical impact from tagged events to matching future forecast dates.',true],
              ['showDaypartSupplement','Daypart Supplement','Show B/L/D breakdown under projection rows (requires 3 Peaks data).',true],
            ].map(([key,label,note,def])=>div({key,style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',padding:'8px 10px'}},
              div({style:{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:3}},
                div({style:{fontSize:'10px',fontWeight:600,color:'var(--text)'}},(S[key]!==undefined?S[key]:def)?'🟢 '+label:'⚫ '+label),
                h('select',{className:'set-inp',style:{width:60,fontSize:'9px'},
                  value:(S[key]!==undefined?S[key]:def)?'on':'off',
                  onChange:e=>set(key,e.target.value==='on')},
                  h('option',{value:'on'},'On'),h('option',{value:'off'},'Off'))
              ),
              div({style:{fontSize:'8px',color:'var(--text3)',lineHeight:1.4}},note)
            )))
          ),
          S.useTrendInForecast!==false&&div({className:'set-row',style:{marginBottom:10}},
            div({className:'set-lbl'},'Trend Alpha (blend weight)'),
            div({style:{display:'flex',alignItems:'center',gap:8}},
              h('input',{type:'range',min:0,max:0.6,step:0.05,
                value:S.trendAlpha??0.30,
                onChange:e=>set('trendAlpha',+e.target.value),
                style:{width:120}}),
              div({style:{fontSize:'11px',fontFamily:'var(--mono)',color:'var(--amber)',fontWeight:700,minWidth:30}},
                (((S.trendAlpha??0.30)*100).toFixed(2))+'%'),
              div({style:{fontSize:'9px',color:'var(--text3)'}},
                '0% = ignore trend · 30% = moderate · 60% = strong trend following')
            )
          ),
          div({className:'set-sec-t',style:{marginTop:8}},'Empirical Weather Calibration'),
          div({className:'set-note'},'Calculates per-store rain/heat/cold coefficients from loaded Mesonet data. More accurate than global sliders. Requires 12+ months of Mesonet weather data loaded. When OFF, uses global weather sliders. Tied directly to forecast weather adjustment (wAdj).'),
          h(Toggle,{label:'Use Empirical Coefficients',path:'useEmpirical',options:[['Off',false],['On',true]]}),
          div({className:'set-row',style:{marginTop:8}},
            div({className:'set-lbl'},'Ops Normalization'),
            h('select',{className:'set-inp',value:S.opsNorm?'on':'off',
              onChange:e=>set('opsNorm',e.target.value==='on')},
              h('option',{value:'off'},'Off — use targets as baseline'),
              h('option',{value:'on'},'On — use store\'s own history as baseline')
            )
          ),
          S.opsNorm&&div({className:'set-note',style:{marginTop:4}},
            'When enabled, ops metrics (OEPE, TPPH, etc.) are evaluated against each store\'s own rolling average rather than targets. Prevents double-penalizing stores whose LY data already reflects their consistent performance level. Per-store override available in store settings.'),
          S.useEmpirical&&div({style:{marginTop:6}},
            btn({className:'btn btn-a',style:{fontSize:'11px',padding:'5px 12px'},onClick:()=>{const emp=calibrateWeather(window._mfDS||{});const n=Object.keys(emp).length;if(n>0){set('empiricalWeather',emp);alert('Calibrated '+n+' stores.');}else alert('Load Mesonet data first.');}},
              '⚡ Run Calibration Now'),
            Object.keys(S.empiricalWeather||{}).length>0&&div({style:{marginTop:5,fontSize:'10px',color:'var(--text3)'}},Object.keys(S.empiricalWeather).length+' stores calibrated')
          )
        ),
        activeSection==='operators'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'Operator Groups'),
          div({className:'set-note'},'Edit operators and their store numbers. If you see duplicates, click Reset below to pull the latest structure from the app.'),
          div({style:{marginBottom:8}},
            btn({className:'btn btn-sm',onClick:()=>{
              const n={...S,operators:{...DEF_SETTINGS.operators},supervisorGroups:{...DEF_SETTINGS.supervisorGroups}};
              onUpdate(n);
            }},'↺ Sync operators & supervisors from defaults')
          ),
          Object.entries(S.operators||{}).map(([name,ids])=>div({key:name,className:'set-row'},
            div({style:{display:'flex',gap:6,alignItems:'center',marginBottom:3}},
              div({className:'set-lbl',style:{margin:0,fontWeight:600}},name),
              btn({className:'btn btn-sm btn-red',style:{padding:'1px 6px',fontSize:'9px'},onClick:()=>{if(confirm('Remove '+name+'?')){const next=JSON.parse(JSON.stringify(S));delete next.operators[name];onUpdate(next);}}},'✕')
            ),
            inp({className:'set-inp',defaultValue:ids.join(','),key:name+ids.join(','),onBlur:e=>set('operators.'+name,e.target.value.split(',').map(s=>s.trim()).filter(Boolean))})
          )),
          div({className:'set-row'},
            div({className:'set-lbl',style:{marginBottom:6}},'Add Operator'),
            div({style:{display:'flex',gap:6}},
              inp({id:'new-op',className:'set-inp',placeholder:'Name',style:{flex:1}}),
              btn({className:'btn btn-sm btn-a',onClick:()=>{const n=document.getElementById('new-op').value.trim();if(n){const next=JSON.parse(JSON.stringify(S));if(!next.operators)next.operators={};next.operators[n]=[];onUpdate(next);document.getElementById('new-op').value='';}}},' +')
            )
          )
        ),
        activeSection==='dos'&&h(GroupsEditor,{S,onUpdate,field:'doGroups',title:'District Manager (DO) Groups',
          note:'Edit DOs and their store numbers. A name may also appear in Operators or Patches — dual roles (e.g. a DO who is also a Supervisor for a subset) are expected, not a bug.'}),
        activeSection==='supervisors'&&h(SupervisorAssignmentsEditor,{S,onUpdate}),
        activeSection==='gms'&&h(GmAssignmentsEditor,{S,onUpdate}),
        activeSection==='roles'&&h(RoleAssignmentsEditor,{S,onUpdate}),
        activeSection==='store-status'&&h(StoreStatusEditor,{S,onUpdate}),
        activeSection==='oms'&&h(GroupsEditor,{S,onUpdate,field:'omGroups',title:'Operations Manager (OM) Groups',
          note:'Scaffold — empty by default. Add OMs and their store numbers here whenever ready; no code change needed.'}),
        activeSection==='dev'&&React.createElement(DevDashboard, {settings, onUpdate}),

        activeSection==='store-notes'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'📍 Store Notes'),
          div({className:'set-note'},'Per-store knowledge base: operational notes, context, tags, and flags for each location. Notes are saved locally and inform SAGE and coaching views.'),
          div({style:{marginTop:12}},
            btn({
              className:'btn btn-sm',
              style:{fontWeight:600,padding:'8px 18px'},
              onClick:()=>{ onClose&&onClose(); onOpenStoreNotes&&onOpenStoreNotes(); }
            },'📍 Open Store Notes Editor')
          )
        ),

        activeSection==='data'&&div({className:'set-sec'},
          div({className:'set-sec-t'},'🗄 Data Management'),
          div({className:'set-note'},'Admin-only. These actions affect data stored on this device.'),
          div({style:{background:'rgba(239,68,68,.06)',border:'.5px solid rgba(239,68,68,.25)',borderRadius:'var(--r)',padding:'12px 14px',marginTop:12}},
            div({style:{fontWeight:700,fontSize:'11px',color:'var(--crit)',marginBottom:6}},'Clear All Stored Data'),
            div({style:{fontSize:'9px',color:'var(--text3)',marginBottom:10,lineHeight:1.5}},'Removes all uploaded report data from this device (IndexedDB + OPFS). Data in Supabase — Monthly Targets, SMG FullScale, Performance Reviews — is not affected. You will need to re-upload files on next launch.'),
            btn({
              className:'btn btn-sm',
              style:{color:'var(--crit)',border:'.5px solid rgba(239,68,68,.3)',background:'rgba(239,68,68,.06)',fontWeight:700},
              onClick:()=>{
                const confirmed=window.prompt('Type DELETE (all caps) to confirm clearing all stored report data:');
                if(confirmed==='DELETE') onClearAll&&onClearAll();
              }
            },'🗑 Clear All Stored Data')
          )
        ),

        activeSection==='pulls'&&h(PullScheduleEditor)
      )// close content div
  );
}

export { Settings };
// CrashReportsCard: exported purely so src/__tests__/dispatch-crash-reporting-2026-12-08.test.js
// can render it directly, same convention App.js's computeCuratedHomeReady export uses -- the
// real DevDashboard card, not a reimplementation, with no need to mount the whole Settings tree
// (role gating, every other tab) just to reach it.
export { CrashReportsCard };
