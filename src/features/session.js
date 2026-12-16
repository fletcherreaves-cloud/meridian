// @ts-nocheck
import * as React from 'react';
import { dKey } from '../utils/date.js';
import { bLocIdx } from '../engine/forecast.js';
import { analyzeRegisterAudit } from '../utils/register-audit.js';
import { DEF_SETTINGS, activeStoreLocs } from '../constants.js';
import { loadUserSetting, reportRuntimeError } from '../lib/supabase.js';
import { normalizeDialedIn as _normalizeDialedIn } from '../lib/blob-sync.js';
import { computeErrorFingerprint } from '../engine/error-telemetry.js';
// currentBuildId() -- src/lib/update-check.js, shipped the SAME day as this dispatch (v5.986,
// "Add update-available banner"). Reads __MERIDIAN_BUILD_ID__, a vite.config.ts `define` baked
// into this tab's JS at build time -- a finer-grained, per-deploy id than MERIDIAN_VERSION
// (multiple deploys can share one changelog version between bumps), and the exact signal the
// update-available banner already uses to tell "this tab is on an old build." Falls back to
// 'dev' outside a real vite build (local dev, a plain test run) -- never throws.
import { currentBuildId } from '../lib/update-check.js';

// Read the window global App.js maintains for "what screen is this" (set on every nav change) --
// see global-error-handlers.js's identical helper for why this is a plain window global rather
// than a prop/context (this class has no reliable prop path; meridian.js's own top-level usage
// renders it with no other props at all).
function _currentView() { try { return (typeof window !== 'undefined' && window.__MERIDIAN_CURRENT_VIEW__) || null; } catch { return null; } }

// ErrorBoundary React class component
class ErrorBoundary extends React.Component {
  constructor(p){super(p);this.state={err:null,caughtAt:null,showDetails:false};}
  // caughtAt: a plain Date, display-only (the "Error ID"/timestamp line below) -- never read for
  // any logic, so using render-time Date.now() here doesn't risk the usual "side effect during
  // render" problem getDerivedStateFromError warns against elsewhere.
  static getDerivedStateFromError(e){return{err:e,caughtAt:new Date()};}
  // panelName (error-telemetry prep, memory/plan-error-telemetry-auto-fix-2026-11-06.md, task
  // #102) -- threaded in by lazyPanel() (App.js) as a prop, one per panel, so a crash log says
  // WHICH panel broke instead of just that something did. meridian.js's own top-level boundary
  // (the whole-app fallback) passes no panelName, so this stays undefined there exactly as before.
  // reportRuntimeError() (task #103, lib/supabase.js; round 2 2026-12-08,
  // memory/finding-crash-reporting-2026-12-08.md) is fire-and-forget: `.catch(()=>{})` so a
  // telemetry failure can never surface as a SECOND, unrelated error on top of the one that just
  // crashed this panel, and it's never awaited so it can't delay this synchronous console.error
  // or the fallback render below. view/buildId are read from the window globals above, not props
  // -- this class has no reliable way to receive them as props (meridian.js's own top-level usage
  // renders this with no other props at all).
  componentDidCatch(e,i){
    console.error('Meridian error:',this.props.panelName?`[${this.props.panelName}]`:'',e,e?.cause||'',i);
    reportRuntimeError(e?.message, e?.stack, this.props.panelName,
      { view: _currentView(), buildId: currentBuildId(), kind: 'render' }).catch(()=>{});
  }
  render(){
    if(this.state.err){
      const e=this.state.err;
      const cause=e?.cause;
      // "Error ID" shown to the user -- the SAME fingerprint reportRuntimeError() just computed
      // and sent (computeErrorFingerprint is pure/sync, safe to call again here rather than
      // stashing its result in state). Lets the owner match a screenshot/phone call ("Error ID
      // a5c7a46c") straight to one row in the admin viewer (DevDashboard's Crash Reports card)
      // without reading the stack trace over the phone.
      const errId = computeErrorFingerprint({ message: e?.message, stack: e?.stack, panel: this.props.panelName });
      const when = this.state.caughtAt instanceof Date ? this.state.caughtAt.toLocaleString() : '';
      const reload = () => { try { location.reload(); } catch {} };
      // Dispatch #79 -- lazyPanel() now gives every panel its own ErrorBoundary (previously only
      // the whole app had one, in meridian.js). Reusing the full 100vh "the app crashed" look
      // inside a single panel's own overlay would itself look broken -- the dispatch brief flags
      // this explicitly ("check what the existing ErrorBoundary renders before reusing it...
      // it may need a compact variant"). `compact` is opt-in and undefined by default, so
      // meridian.js's own top-level usage (and the share view's) is byte-identical to before.
      // onClose (most panels have one) gives a real way back instead of only retrying the same
      // render, which loops right back to the same crash for a persistent error.
      if (this.props.compact) {
        // Owner-requested 2026-11-06, after a real crash (District View, single-day events) left
        // a user with only "Try to recover" -- which just re-renders into the SAME crash for
        // anything that isn't transient -- and no "Close panel" because that call site passes no
        // onClose at all (DistrictGrid renders from the main view, not a modal, so there's
        // nothing panel-specific to close). "Back to Home" is now ALWAYS present, never
        // conditional, so a crash here can never strand someone with no way back except a full
        // reload. It fires the same mf:error-go-home window event App.js's own listener answers
        // with setView('command')+goRoute(null) -- the exact thing the Home nav item already
        // does. "Close panel" stays additional, when a real onClose exists, since closing just
        // that one modal is nicer than bouncing all the way to Home.
        return h('div',{style:{position:'fixed',inset:0,zIndex:450,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.75)',padding:20}},
          h('div',{style:{maxWidth:480,width:'100%',padding:24,borderRadius:10,fontFamily:'monospace',background:'#090e18',color:'#e2e8f0',border:'1px solid #f59e0b'}},
            h('div',{style:{color:'#f59e0b',fontSize:15,fontWeight:700,marginBottom:10}},'⚠ This panel hit an error'),
            h('div',{style:{color:'var(--text2)',fontSize:11,marginBottom:10}},'Nothing else is affected -- you\'re still logged in, and the rest of the app still works.'),
            h('div',{style:{color:'var(--crit)',fontSize:12,marginBottom:8}},e.message),
            cause&&h('div',{style:{color:'#fb923c',fontSize:11,marginBottom:10}},'Caused by: '+(cause.message||String(cause))),
            // Error ID / timestamp (owner ask 2026-12-08) -- useful for the owner to reference on
            // a call ("Error ID a5c7a46c"), not scary for a normal user (it's just a short code
            // and a time, no stack trace here).
            h('div',{style:{color:'var(--text3)',fontSize:10,marginBottom:14}},`Error ID: ${errId}${when?' · '+when:''}`),
            h('div',{style:{display:'flex',gap:8,marginTop:6,flexWrap:'wrap'}},
              h('button',{onClick:()=>this.setState({err:null}),style:{padding:'6px 14px',background:'#f59e0b',border:'none',borderRadius:6,cursor:'pointer',fontWeight:600,fontSize:12}},'Try to recover'),
              h('button',{onClick:reload,style:{padding:'6px 14px',background:'transparent',color:'#e2e8f0',border:'1px solid #475569',borderRadius:6,cursor:'pointer',fontWeight:600,fontSize:12}},'Reload page'),
              this.props.onClose&&h('button',{onClick:this.props.onClose,style:{padding:'6px 14px',background:'transparent',color:'#e2e8f0',border:'1px solid #475569',borderRadius:6,cursor:'pointer',fontWeight:600,fontSize:12}},'Close panel'),
              h('button',{onClick:()=>{try{window.dispatchEvent(new CustomEvent('mf:error-go-home'));}catch{}},style:{padding:'6px 14px',background:'transparent',color:'#e2e8f0',border:'1px solid #475569',borderRadius:6,cursor:'pointer',fontWeight:600,fontSize:12}},'← Back to Home')),
          ));
      }
      // Top-level (whole-app) fallback -- meridian.js's single outer ErrorBoundary, and the
      // EOM-share/Equipment-survey public routes. Rewritten 2026-12-08 (owner ask: "a clear
      // 'Something went wrong' message, a Reload button, and... a small Error ID or timestamp
      // they could reference if they call it in") -- the OLD version here led with the raw
      // exception message and a full always-visible stack trace, which is exactly the "scary for
      // a normal user" look the ask explicitly warned against. The stack is still here, for the
      // owner, just behind a details toggle instead of on by default.
      return h('div',{style:{padding:'48px 24px',fontFamily:'ui-sans-serif,system-ui,sans-serif',background:'#090e18',color:'#e2e8f0',minHeight:'100vh',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',textAlign:'center'}},
        h('div',{style:{fontSize:34,marginBottom:14}},'⚠️'),
        h('div',{style:{color:'#f5bc00',fontSize:20,fontWeight:700,marginBottom:10}},'Something went wrong'),
        h('div',{style:{color:'#94a3b8',fontSize:13,marginBottom:22,maxWidth:420,lineHeight:1.5}},
          'Meridian hit an unexpected error and couldn\'t continue. Reloading the page usually fixes it — your data is saved in the cloud, not just this tab.'),
        h('button',{onClick:reload,style:{padding:'10px 28px',background:'#f5bc00',color:'#0f1117',border:'none',borderRadius:8,cursor:'pointer',fontWeight:700,fontSize:14,marginBottom:10}},'Reload'),
        h('button',{onClick:()=>this.setState({err:null}),style:{padding:'6px 14px',background:'transparent',color:'#94a3b8',border:'1px solid #334155',borderRadius:6,cursor:'pointer',fontWeight:600,fontSize:12,marginBottom:22}},'Try without reloading'),
        h('div',{style:{color:'#64748b',fontSize:10,marginBottom:4}},`Error ID: ${errId}${when?' · '+when:''}`),
        h('button',{onClick:()=>this.setState(s=>({showDetails:!s.showDetails})),style:{background:'none',border:'none',color:'#64748b',fontSize:10,textDecoration:'underline',cursor:'pointer',padding:4}},
          this.state.showDetails?'Hide technical details':'Show technical details (for troubleshooting)'),
        this.state.showDetails&&h('div',{style:{maxWidth:640,width:'100%',textAlign:'left',marginTop:10}},
          h('div',{style:{color:'var(--crit)',fontSize:12,marginBottom:8,fontFamily:'monospace'}},e.message),
          cause&&h('div',{style:{color:'#fb923c',fontSize:12,marginBottom:12,fontFamily:'monospace'}},'Caused by: '+(cause.message||String(cause))),
          h('pre',{style:{color:'#64748b',fontSize:11,whiteSpace:'pre-wrap',fontFamily:'monospace',textAlign:'left',maxHeight:280,overflow:'auto'}},e.stack||'')),
      );
    }
    return this.props.children;
  }
}

// SECTION 7: REACT HELPERS (plain createElement)
const {useState, useEffect, useCallback, useMemo, useRef} = React;
const h = React.createElement;

// shorthand element factories
const div  = (props, ...c) => h('div',  props, ...c);
const span = (props, ...c) => h('span', props, ...c);
const btn  = (props, ...c) => h('button', props, ...c);
const inp  = (props)       => h('input',  props);
const sel  = (props, ...c) => h('select', props, ...c);
const opt  = (props, ...c) => h('option', props, ...c);
const td   = (props, ...c) => h('td',    props, ...c);
const th   = (props, ...c) => h('th',    props, ...c);
const tr   = (props, ...c) => h('tr',    props, ...c);
const tbl  = (props, ...c) => h('table', props, ...c);



// SECTION 8: DATE RANGE PICKER





function mfExportSession(ds, onMsg) {
  if(!ds||!ds.loaded){if(onMsg)onMsg('⚠ No data loaded to save');return;}
  const ROW_KEYS=['laborRows','opsRows','ctrlRows','fobRows','weatherRows',
    'peaksSvcRows','peaksSalesRows','auditRows','trendsRows'];
  const serR=function(rows){return (rows||[]).map(function(r){return r.date instanceof Date?Object.assign({},r,{date:r.date.toISOString()}):r;});};
  const serLA=function(la){var o={};for(var k in la||{}){var d=la[k];o[k]=d instanceof Date?d.toISOString():d;}return o;};
  var dsExp={storeIds:ds.storeIds,loaded:ds.loaded,records:ds.records,targets:ds.targets,
    lastActual:serLA(ds.lastActual)};
  ROW_KEYS.forEach(function(k){dsExp[k]=serR(ds[k]);});
  var data={_mcf:'session',_ver:'1.0',_ts:new Date().toISOString(),_stores:ds.storeIds.length,
    ds:dsExp,ls:{}};
  var LS_KEYS=['mf_settings','mf_dialed_in','mf_targets_v2','mf_locked_projections','mf_events','mf_backtest_results'];
  var yrKeys=Object.keys(localStorage).filter(function(k){return k.indexOf('mf_targets_yearly_')===0;});
  LS_KEYS.concat(yrKeys).forEach(function(k){var v=localStorage.getItem(k);if(v)data.ls[k]=v;});
  var blob=new Blob([JSON.stringify(data)],{type:'application/json'});
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  var dt=new Date().toISOString().slice(0,10).replace(/-/g,'');
  a.href=url;a.download='McForecast_Session_'+dt+'.json';
  document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(url);document.body.removeChild(a);},1000);
  if(onMsg)onMsg('✓ Session saved · '+activeStoreLocs(ds.storeIds).length+' stores · '+(ds.laborRows?ds.laborRows.length:0)+' labor rows');
}

function mfRestoreSession(file, setDs, saveSettings, onMsg) {
  var reader=new FileReader();
  reader.onload=function(e){
    try{
      var data=JSON.parse(e.target.result);
      if(!data||data._mcf!=='session')throw new Error('Not a McForecast session file');
      // Restore localStorage keys first
      var ls=data.ls||{};
      Object.keys(ls).forEach(function(k){try{localStorage.setItem(k,ls[k]);}catch{}});
      // Rebuild ds object
      if(data.ds){
        var ROW_KEYS=['laborRows','opsRows','ctrlRows','fobRows','weatherRows',
          'peaksSvcRows','peaksSalesRows','auditRows','trendsRows'];
        function _bIdx(rows){var idx={};for(var i=0;i<rows.length;i++){var r=rows[i];if(!r.loc||!r.date)continue;var k=r.loc+'_'+dKey(r.date);if(!idx[k])idx[k]=[];idx[k].push(r);}return idx;}
        function _bWxIdx(rows){var idx={};for(var i=0;i<rows.length;i++){var r=rows[i];if(!r.date)continue;var k=dKey(r.date);if(!idx[k])idx[k]=r;}return idx;}
        var rds=Object.assign({},data.ds,{laborIdx:{},opsIdx:{},ctrlIdx:{},weatherIdx:{},wxByDate:{},lastActual:{}});
        for(var loc in data.ds.lastActual||{}){var v=data.ds.lastActual[loc];rds.lastActual[loc]=v?new Date(v):null;}
        ROW_KEYS.forEach(function(k){
          rds[k]=(data.ds[k]||[]).map(function(r){return r.date&&typeof r.date==='string'?Object.assign({},r,{date:new Date(r.date)}):r;});
        });
        rds.laborIdx=_bIdx(rds.laborRows);rds.opsIdx=_bIdx(rds.opsRows);
        rds.ctrlIdx=_bIdx(rds.ctrlRows);rds.weatherIdx=_bIdx(rds.weatherRows);
        rds.laborByLoc=bLocIdx(rds.laborRows);rds.opsByLoc=bLocIdx(rds.opsRows);
        rds.ctrlByLoc=bLocIdx(rds.ctrlRows);rds.darByLoc=bLocIdx(rds.darRows);
        rds.wxByDate=_bWxIdx(rds.weatherRows);
        // Convert dates nested inside ds.records (best/worst day records)
        if(rds.records&&typeof rds.records==='object'){
          Object.keys(rds.records).forEach(function(loc){
            var rec=rds.records[loc];
            if(rec&&typeof rec==='object'){
              Object.keys(rec).forEach(function(k){
                var entry=rec[k];
                if(entry&&typeof entry==='object'&&entry.date&&typeof entry.date==='string'){
                  entry.date=new Date(entry.date);
                }
              });
            }
          });
        }
        try{if(rds.auditRows&&rds.auditRows.length>0)rds.empRisk=analyzeRegisterAudit(rds.auditRows);}catch{}
        setDs(rds);
      }
      // Restore settings — apply dialedIn from mf_dialed_in if present
      var _restoredDiSavedAt=0, _restoredSettings=null;
      if(ls['mf_settings']){
        try{
          var sv=JSON.parse(ls['mf_settings']);
          var mg=Object.assign({},DEF_SETTINGS,sv);
          mg.operators=Object.assign({},DEF_SETTINGS.operators,sv.operators||{});
          mg.supervisorGroups=Object.assign({},DEF_SETTINGS.supervisorGroups,sv.supervisorGroups||{});
          if(ls['mf_dialed_in']){
            // mf_dialed_in is cloud-persisted now (issue #118) under a {data,savedAt}
            // wrapper — _normalizeDialedIn also reads the older bare-flat-map shape a
            // session file exported before #118 would carry (savedAt treated as 0).
            var _di=_normalizeDialedIn(JSON.parse(ls['mf_dialed_in']));
            if(Object.keys(_di.data).length>0){mg.dialedIn=Object.assign({},_di.data,mg.dialedIn||{});mg.dialedInEnabled=true;}
            _restoredDiSavedAt=_di.savedAt||0;
          }
          saveSettings(mg);
          _restoredSettings=mg;
        }catch{}
      }
      // A restored session file can carry Dialed-In calibration OLDER than what's already
      // in the cloud (issue #118: "restoring a session shouldn't silently resurrect stale
      // calibration over newer cloud params"). The synchronous restore above already
      // applied whatever the file had — this re-checks against the cloud immediately
      // afterward and corrects it in place if the file was stale, rather than waiting for
      // the next full page load (App.js's own startup hydration only runs once, at mount,
      // so a restore happening mid-session would otherwise show the stale data until reload).
      // saveSettings accepts a PLAIN OBJECT only — it JSON.stringifies it straight to
      // localStorage, so passing a functional updater here would corrupt mf_settings the
      // same way DialedInPanel's own comment warns about. Build the corrected object from
      // `_restoredSettings` (this function's own last-known settings snapshot) instead.
      loadUserSetting('dialed_in').then(function(remote){
        var _remote=_normalizeDialedIn(remote);
        if(!remote||!_restoredSettings||!((_remote.savedAt||0)>_restoredDiSavedAt)||!Object.keys(_remote.data).length) return;
        try{localStorage.setItem('mf_dialed_in',JSON.stringify({data:_remote.data,savedAt:_remote.savedAt}));}catch{}
        saveSettings(Object.assign({},_restoredSettings,{dialedIn:Object.assign({},_remote.data),dialedInEnabled:true}));
        if(onMsg)onMsg('✓ Session restored · newer Dialed-In calibration found in the cloud, applied');
      }).catch(function(){});
      var stCnt=activeStoreLocs((data.ds&&data.ds.storeIds)||[]).length;
      var lrCnt=((data.ds&&data.ds.laborRows)||[]).length;
      if(onMsg)onMsg('✓ Session restored · '+stCnt+' stores · '+lrCnt+' labor rows');
    }catch(err){if(onMsg)onMsg('⚠ Restore failed: '+err.message);}
  };
  reader.readAsText(file);
}

// SESSION AUTO-SAVE / AUTO-RESTORE  (v175)
// Uses IndexedDB (no size limit) for zero-friction session persistence.
// Saves full ds object automatically after every file load.
// On next startup: non-intrusive banner lets user restore with one click.
// File-based export/import (mfExportSession/mfRestoreSession) still works
// as a portable backup — this layer sits on top.
const _MF_IDB   = 'McForecastPro_Sessions_v1';
const _MF_STORE = 'sessions';
const _MF_KEY   = 'latest';

function _mfOpenDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(_MF_IDB, 1);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(_MF_STORE))
        db.createObjectStore(_MF_STORE);
    };
    req.onsuccess = e => res(e.target.result);
    req.onerror   = e => rej(e.target.error);
    req.onblocked = () => rej(new Error('McForecastPro_Sessions IDB blocked by another open tab.'));
  });
}

// Serialize ds: Date → ISO string, skip rebuilt indices (they're derived)
function _mfSerDS(ds) {
  if (!ds) return null;
  const ROW_KEYS = ['laborRows','opsRows','ctrlRows','fobRows','weatherRows',
                    'peaksSvcRows','peaksSalesRows','auditRows','trendsRows'];
  const serR = rows => (rows||[]).map(r => {
    if (!r) return r;
    const o = {...r};
    if (o.date instanceof Date) o.date = o.date.toISOString();
    return o;
  });
  const serLA = la => {
    const o = {};
    for (const k in la||{}) { const d = la[k]; o[k] = d instanceof Date ? d.toISOString() : d; }
    return o;
  };
  const out = { loaded:ds.loaded, storeIds:ds.storeIds, targets:ds.targets, records:ds.records,
    lastActual: serLA(ds.lastActual) };
  ROW_KEYS.forEach(k => out[k] = serR(ds[k]));
  return out;
}

// Deserialize ds: ISO string → Date, rebuild indices
function _mfDeserDS(raw) {
  if (!raw) return null;
  const ROW_KEYS = ['laborRows','opsRows','ctrlRows','fobRows','weatherRows',
                    'peaksSvcRows','peaksSalesRows','auditRows','trendsRows'];
  function _bIdxL(rows){const idx={};for(const r of rows){if(!r.loc||!r.date)continue;const k=r.loc+'_'+dKey(r.date);if(!idx[k])idx[k]=[];idx[k].push(r);}return idx;}
  function _bWxL(rows){const idx={};for(const r of rows){if(!r.date)continue;idx[dKey(r.date)]=r;}return idx;}
  const rds = {...raw, laborIdx:{}, opsIdx:{}, ctrlIdx:{}, weatherIdx:{}, wxByDate:{}, lastActual:{}};
  // Restore lastActual dates
  for (const loc in raw.lastActual||{}) {
    const v = raw.lastActual[loc];
    rds.lastActual[loc] = v ? new Date(v) : null;
  }
  // Restore row date objects
  ROW_KEYS.forEach(k => {
    rds[k] = (raw[k]||[]).map(r => {
      if (!r) return r;
      const o = {...r};
      if (typeof o.date === 'string') o.date = new Date(o.date);
      return o;
    });
  });
  // Restore records dates
  if (rds.records && typeof rds.records === 'object') {
    Object.keys(rds.records).forEach(loc => {
      const rec = rds.records[loc];
      if (rec && typeof rec === 'object') {
        Object.keys(rec).forEach(k => {
          if (rec[k]?.date && typeof rec[k].date === 'string') rec[k].date = new Date(rec[k].date);
        });
      }
    });
  }
  // Rebuild indices
  rds.laborIdx  = _bIdxL(rds.laborRows);
  rds.opsIdx    = _bIdxL(rds.opsRows);
  rds.ctrlIdx   = _bIdxL(rds.ctrlRows);
  rds.weatherIdx = _bIdxL(rds.weatherRows);
  rds.laborByLoc = bLocIdx(rds.laborRows);
  rds.opsByLoc   = bLocIdx(rds.opsRows);
  rds.ctrlByLoc  = bLocIdx(rds.ctrlRows);
  rds.darByLoc   = bLocIdx(rds.darRows);
  rds.wxByDate   = _bWxL(rds.weatherRows);
  // Rebuild audit analysis if available
  try { if (rds.auditRows?.length) rds.empRisk = analyzeRegisterAudit(rds.auditRows); } catch {}
  return rds;
}

// Compute display metadata from ds
function _mfSessionMeta(ds) {
  const rows = ds.laborRows || [];
  const dates = rows.map(r => r.date).filter(d => d instanceof Date).sort((a,b) => a-b);
  return {
    storeCount:  activeStoreLocs(ds.storeIds||[]).length,
    laborRows:   rows.length,
    ctrlRows:    (ds.ctrlRows||[]).length,
    opsRows:     (ds.opsRows||[]).length,
    peakRows:    (ds.peakRows||[]).length + (ds.peaksSvcRows||[]).length,
    auditRows:   (ds.auditRows||[]).length,
    trendsRows:  (ds.trendsRows||[]).length,
    earliest:    dates.length ? dKey(dates[0])                       : null,
    latest:      dates.length ? dKey(dates[dates.length-1])          : null,
  };
}

// Auto-save to IndexedDB (called after every file load)
async function mfIDBSave(ds) {
  if (!ds || !ds.loaded) return false;
  try {
    const db   = await _mfOpenDB();
    const data = {
      savedAt: new Date().toISOString(),
      meta:    _mfSessionMeta(ds),
      dsRaw:   _mfSerDS(ds),
      // ls keys (settings, events, etc.) are already persisted by their own handlers
    };
    await new Promise((res, rej) => {
      const tx = db.transaction(_MF_STORE, 'readwrite');
      tx.objectStore(_MF_STORE).put(data, _MF_KEY);
      tx.oncomplete = res;
      tx.onerror    = e => rej(e.target.error);
    });
    db.close();
    return true;
  } catch (e) {
    console.warn('[McForecast] IDB auto-save failed:', e);
    return false;
  }
}

// Load latest session from IndexedDB
async function mfIDBLoad() {
  try {
    const db  = await _mfOpenDB();
    const rec = await new Promise((res, rej) => {
      const tx  = db.transaction(_MF_STORE, 'readonly');
      const req = tx.objectStore(_MF_STORE).get(_MF_KEY);
      req.onsuccess = e => res(e.target.result);
      req.onerror   = e => rej(e.target.error);
    });
    db.close();
    return rec || null;
  } catch (e) {
    console.warn('[McForecast] IDB load failed:', e);
    return null;
  }
}

// Clear session from IndexedDB
async function mfIDBClear() {
  try {
    const db = await _mfOpenDB();
    await new Promise((res, rej) => {
      const tx = db.transaction(_MF_STORE, 'readwrite');
      tx.objectStore(_MF_STORE).delete(_MF_KEY);
      tx.oncomplete = res; tx.onerror = e => rej(e.target.error);
    });
    db.close();
  } catch (e) { console.warn('[McForecast] IDB clear failed:', e); }
}

// ── SessionBanner component ────────────────────────────────────────────────
function SessionBanner({session, onRestore, onDismiss}) {
  const [restoring, setRestoring] = React.useState(false);
  if (!session) return null;
  const { meta, savedAt } = session;
  const ageDays = savedAt ? Math.floor((Date.now() - new Date(savedAt)) / 86400000) : null;
  const ageLabel = ageDays === 0 ? 'today' : ageDays === 1 ? 'yesterday' : ageDays + ' days ago';
  const ageCol = ageDays > 7 ? 'var(--crit)' : ageDays > 3 ? 'var(--warn)' : '#34d399';
  const dateLabel = savedAt
    ? new Date(savedAt).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'})
    : 'Unknown';

  const doRestore = async () => {
    setRestoring(true);
    try { await onRestore(session); } finally { setRestoring(false); }
  };

  return div({style:{
    background:'rgba(52,211,153,.07)', border:'.5px solid rgba(52,211,153,.25)',
    borderRadius:'var(--r)', padding:'10px 14px', marginBottom:8,
    display:'flex', alignItems:'center', gap:10, flexWrap:'wrap',
  }},
    span({style:{fontSize:'16px'}},'📂'),
    div({style:{flex:1}},
      div({style:{fontSize:'11px',fontWeight:700,color:'var(--text)',marginBottom:2}},
        'Session found — ',span({style:{color:ageCol}},ageLabel),
        span({style:{color:'var(--text3)',fontWeight:400}},
          '  ·  Saved '+dateLabel)),
      div({style:{fontSize:'9px',color:'var(--text3)',display:'flex',gap:10,flexWrap:'wrap'}},
        meta?.storeCount&&span(null,meta.storeCount+' stores'),
        meta?.laborRows&&span(null,(meta.laborRows).toLocaleString()+' labor rows'),
        meta?.earliest&&meta?.latest&&span(null,meta.earliest+' → '+meta.latest),
        meta?.peakRows>0&&span(null,meta.peakRows+' peaks rows'),
        meta?.auditRows>0&&span(null,meta.auditRows+' audit rows'),
      )
    ),
    div({style:{display:'flex',gap:6,flexShrink:0}},
      btn({className:'btn btn-sm',
        style:{background:'rgba(52,211,153,.15)',borderColor:'rgba(52,211,153,.4)',
          color:'#34d399',fontWeight:700,padding:'4px 14px'},
        disabled:restoring, onClick:doRestore},
        restoring?'⏳ Restoring…':'✓ Restore Session'),
      btn({className:'btn btn-sm',style:{color:'var(--text3)'},onClick:onDismiss},'Not now')
    )
  );
}
// ── end session system ──────────────────────────────────────────────────────

export { ErrorBoundary, mfExportSession, mfRestoreSession, mfIDBLoad, mfIDBSave, mfIDBClear, _mfOpenDB, _mfSerDS, _mfDeserDS, _mfSessionMeta, SessionBanner };
