// @ts-nocheck
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { createPortal } from 'react-dom';
import { sName, OPTIONAL_PANELS, activeStoreLocs } from '../constants.js';
import { dataIncompleteMessage } from '../lib/data-source-names.js';
import { PANEL_BY_ID, SECTIONS, panelsForSection, testKitchenPanels, nestedSearchPanels } from './panel-registry.js';
import { addD, mwStart, nwStart, sodOf, eodOf, thisWeek, fmtDI, fmtRng, nDays, rngMode, weekStartOf } from '../utils/date.js';
import { SignOutBtn, ChangePasswordBtn, ChangeEmailBtn } from '../components/AuthGate.js';
import { PanelHoldContext, HoldPill, isHeldForViewer } from '../components/PanelHold.js';
import { DataHealthBadge } from '../components/DataHealthBadge.js';
import { supabase, loadEomCountNotifications, countUnreadEomCountNotifications, markEomCountNotificationRead, dismissEomCountNotification, loadAppNotifications, countUnreadAppNotifications, markAppNotificationRead, dismissAppNotification, checkSupabaseConnectivity, loadTimeOffLastLogins } from '../lib/supabase.js';
import { IOS_INSTALL_HINT, detectPushCapability, subscribeToPush, unsubscribeFromPush } from '../lib/push-subscribe.js';
import { SEVERITY_COLOR, noticeHeading } from '../engine/app-notifications.js';
import { dedupeNotifications } from '../engine/alert-quality.js';
import { reportRender as _traceRender } from '../utils/click-trace.js';
import { useUpdateAvailable } from '../lib/update-check.js';
import { useActiveAnnouncements } from '../lib/announcements.js';
import { useSupabaseConnectivity } from '../lib/connectivity.js';
import { isLoadTraceEnabled, getQuietSummary, onQuietTrace, classifyLoadHealth } from '../utils/load-trace.js';
import { CapsuleToggle, AlertBanner, alertTone } from '../components/PersonBadge.js';
import { Ph } from '../components/Ph.js';
import { redactDataError } from '../lib/dev-detail.js';

const h=React.createElement;
// Time Off's nav entry uses Phosphor (owner decision 2026-12-17, ahead of the full DayBreak icon pass); every other panel keeps its registry glyph.
const navIcon = (p) => p.id === 'time-off'
  ? React.createElement('span', { style: { display: 'inline-flex', width: 19, justifyContent: 'center' } }, React.createElement(Ph, { name: 'calendar-check', size: 'md' }))
  : p.icon;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const inp=(p,...c)=>h('input',p,...c);
const { useState, useEffect, useRef, useMemo, useCallback } = React;

// ── Shared circular icon-toggle chrome (Daybreak topbar pass, 2026-12-10) ───────────────────
// Settings/NotificationBell/ProfileMenu each hand-rolled their own 26x26 circular button --
// identical width/height/borderRadius/border/background/cursor/flex-centering, differing only
// in the glyph's own color/size/weight and (NotificationBell only) `position:'relative'` for its
// badge dot. One prior pass's own comment already called these three out as matching each other
// "exactly" -- this just stops them being three independent copies of that match, per CLAUDE.md's
// "check whether a helper exists before writing one." Purely a style-object merge: every call site
// below renders byte-identical output to before.
function circleToggleStyle(extra) {
  return { width:26, height:26, borderRadius:'50%', border:'.5px solid var(--bdr)',
    background:'var(--surf2)', cursor:'pointer', display:'flex', alignItems:'center',
    justifyContent:'center', flexShrink:0, ...extra };
}

const DATE_PRESETS=[
  {id:'yesterday',l:'Yesterday',fn:()=>{const d=addD(new Date(),-1);return{s:sodOf(d),e:eodOf(d),label:'Yesterday'};}},
  {id:'this_wk',l:'This Week',fn:()=>{const s=mwStart();return{s:sodOf(s),e:eodOf(addD(s,6)),label:'This Week'};}},
  {id:'last_wk',l:'Last Week',fn:()=>{const s=addD(mwStart(),-7);return{s:sodOf(s),e:eodOf(addD(s,6)),label:'Last Week'};}},
  {id:'next_wk',l:'Next Week',fn:()=>{const s=nwStart();return{s:sodOf(s),e:eodOf(addD(s,6)),label:'Next Week'};}},
  {id:'next_2wk',l:'Next 2 Wks',fn:()=>{const s=nwStart();return{s:sodOf(s),e:eodOf(addD(s,13)),label:'Next 2 Weeks'};}},
  {id:'next_4wk',l:'Next 4 Wks',fn:()=>{const s=nwStart();return{s:sodOf(s),e:eodOf(addD(s,27)),label:'Next 4 Weeks'};}},
  {id:'mtd',l:'Month to Date',fn:()=>{const s=new Date(new Date().getFullYear(),new Date().getMonth(),1);return{s:sodOf(s),e:eodOf(new Date()),label:'Month to Date'};}},
  {id:'last_2wk',l:'Last 2 Weeks',fn:()=>{const e=addD(new Date(),-1);const s=addD(e,-13);return{s:sodOf(s),e:eodOf(e),label:'Last 2 Weeks'};}},
  {id:'last_4wk',l:'Last 4 Weeks',fn:()=>{const e=addD(new Date(),-1);const s=addD(e,-27);return{s:sodOf(s),e:eodOf(e),label:'Last 4 Weeks'};}},
  {id:'this_mo',l:'This Month',fn:()=>{const n=new Date();const s=new Date(n.getFullYear(),n.getMonth(),1);const e=new Date(n.getFullYear(),n.getMonth()+1,0);return{s:sodOf(s),e:eodOf(e),label:'This Month'};}},
  {id:'last_mo',l:'Last Month',fn:()=>{const n=new Date();const s=new Date(n.getFullYear(),n.getMonth()-1,1);const e=new Date(n.getFullYear(),n.getMonth(),0);return{s:sodOf(s),e:eodOf(e),label:'Last Month'};}},
  {id:'next_mo',l:'Next Month',fn:()=>{const n=new Date();const s=new Date(n.getFullYear(),n.getMonth()+1,1);const e=new Date(n.getFullYear(),n.getMonth()+2,0);return{s:sodOf(s),e:eodOf(e),label:'Next Month'};}},
  {id:'ytd',l:'Year to Date',fn:()=>{const s=new Date(new Date().getFullYear(),0,1);return{s:sodOf(s),e:eodOf(new Date()),label:'Year to Date'};}},
  {id:'last_yr',l:'Last Year',fn:()=>{const y=new Date().getFullYear()-1;return{s:sodOf(new Date(y,0,1)),e:eodOf(new Date(y,11,31)),label:'Last Year'};}},
];

function DatePicker({value, onChange}) {
  const safe = value||thisWeek();
  const [open, setOpen] = useState(false);
  const [activeP, setActiveP] = useState('next_wk');
  const [cs, setCs] = useState(fmtDI(safe.s));
  const [ce, setCe] = useState(fmtDI(safe.e));
  // 🔴 FOUND LIVE 2026-12-14 (owner report: the date-selector dropdown "getting swallowed").
  // Root cause: this was the one dropdown in the top bar's right-actions row that was never
  // converted to NotificationBell's/ProfileMenu's own portal fix (task #119 / dispatch
  // 2026-11-10, see ProfileMenu's comment above). `.drp-popup` rendered position:'absolute'
  // nested INSIDE that row, which has overflowX:'auto' — per the CSS Overflow spec, a
  // non-'visible' value on one axis forces the OTHER axis to COMPUTE as 'auto' too, even when
  // that axis is explicitly pinned to 'visible' (the row's overflowY:'visible' pin does not
  // survive this coercion, same trap documented at that row's own comment). So the popup was
  // clipped to the row's own box — exactly the "one line visible, rest swallowed" symptom.
  // Fixed the same way as Bell/Profile: portal to document.body, positioned from the toggle's
  // own screen coordinates (position:'fixed', not 'absolute' — unaffected by any ancestor's
  // overflow). The outside-click-to-close mechanism switches from a document 'mousedown'
  // listener (which checked DOM containment under `ref` — broken once the popup portals OUTSIDE
  // that subtree, since every click inside it would misread as "outside" and instantly close)
  // to the same full-screen backdrop click-catcher Bell/Profile already use.
  const toggleRef = useRef(null);
  const [coords, setCoords] = useState(null);

  const toggle = () => {
    if (!open && toggleRef.current) {
      const r = toggleRef.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 6, right: window.innerWidth - r.right });
    }
    setOpen(o => !o);
  };

  const applyPreset = p => {
    const r = p.fn(); setActiveP(p.id);
    setCs(fmtDI(r.s)); setCe(fmtDI(r.e));
    onChange({...r, preset:p.id}); setOpen(false);
  };

  const applyCustom = () => {
    const s = new Date(cs+'T00:00:00'), e = new Date(ce+'T00:00:00');
    if(isNaN(s)||isNaN(e)||s>e) return;
    setActiveP('custom');
    onChange({s:sodOf(s),e:eodOf(e),label:'Custom Range',preset:'custom'});
    setOpen(false);
  };

  const mode = rngMode(safe.s, safe.e);
  const days = nDays(safe.s, safe.e);
  const badgeCls = mode==='future'?'badge-fut':mode==='past'?'badge-hist':'badge-mix';
  const modeLabel = mode==='future'?'PROJ':mode==='past'?'HIST':'MIXED';

  return div({className:'drp', ref:toggleRef},
    btn({className:'drp-btn', onClick:toggle},
      span(null,'📅'),
      span(null, safe.label||fmtRng(safe.s,safe.e)),
      span({style:{opacity:.5,fontSize:'10px'}}, ' ('+days+'d)'),
      span(null,' ▾')
    ),
    open && coords && createPortal(
      div(null,
        div({ onClick: () => setOpen(false), style: { position: 'fixed', inset: 0, zIndex: 200 } }),
        div({className:'drp-popup', style:{position:'fixed', top:coords.top, right:coords.right, zIndex:201}},
          div({className:'drp-presets'},
            DATE_PRESETS.map(p => btn({key:p.id, className:'drp-pre'+(activeP===p.id?' on':''), onClick:()=>applyPreset(p)}, p.l))
          ),
          div({className:'drp-custom'},
            h('label',null,'From'),
            inp({type:'date', value:cs, onChange:e=>setCs(e.target.value)}),
            h('label',null,'To'),
            inp({type:'date', value:ce, onChange:e=>setCe(e.target.value)}),
            btn({className:'btn btn-a btn-sm', onClick:applyCustom}, 'Apply')
          ),
          div({className:'drp-foot'},
            span({className:'drp-foot-l'}, fmtRng(safe.s,safe.e)+' · '+days+' day'+(days!==1?'s':'')),
            span({className:'badge-fut '+badgeCls, style:{padding:'2px 7px',borderRadius:'99px',fontSize:'9px',fontWeight:700}}, modeLabel)
          )
        )
      ),
      document.body,
    )
  );
}

// ── Nav search matching (topbar/status-strip audit, 2026-12-08) ─────────────────────────────
// Scores one navIndex item against a query, highest-trust tier first: exact label/alias match >
// prefix match > substring match (checked against label, then `aliases` -- panel-registry.js's
// vendor/industry-abbreviation field -- then groupLabel) > a short, typo-tolerant edit-distance
// fallback against the label or any alias. Returns 0 (no match) when nothing qualifies. Exported
// so it's directly testable as a pure function, independent of React/DOM.
export function scoreNavMatch(query, item) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  const label = String(item?.label || '').toLowerCase();
  const aliases = (item?.aliases || []).map(a => String(a).toLowerCase());
  const group = String(item?.groupLabel || '').toLowerCase();

  if (label === q || aliases.includes(q)) return 1000;
  if (label.startsWith(q)) return 900 - (label.length - q.length);
  const aliasPrefix = aliases.find(a => a.startsWith(q));
  if (aliasPrefix) return 850 - (aliasPrefix.length - q.length);
  const labelIdx = label.indexOf(q);
  if (labelIdx >= 0) return 700 - labelIdx;
  const aliasHit = aliases.find(a => a.includes(q));
  if (aliasHit) return 650 - aliasHit.indexOf(q);
  if (group.includes(q)) return 400;

  // Typo-tolerant fallback -- "did they mistype it", not a general spell-checker, so the allowed
  // distance is small and scales down for short queries (a 1-character slip on a 4-letter query
  // is already a third of it wrong; the same 1-character slip on a 12-letter query is not).
  const maxDist = Math.min(2, Math.max(1, Math.floor(q.length / 4)));
  let best = Infinity;
  for (const cand of [label, ...aliases]) {
    const d = _boundedLevenshtein(q, cand, maxDist);
    if (d < best) best = d;
  }
  return best <= maxDist ? 300 - best * 60 : 0;
}

// Levenshtein distance, early-exiting once it's already past `max` -- it never needs to be exact
// beyond that point, and this runs over the whole nav index on every keystroke.
function _boundedLevenshtein(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

function AppSidebar({view, setView, routePanel, goRoute, pushDestination, selStore, setSelStore, stores, ds, settings, onOpenModal, onLoadFiles, loadMsg, perm, betaMode, panelVis, panelEnabled, seesPanel, canSeeDevDetail=false, whatsNewDot=false, initialCollapsed=false}) {
  // Diagnostic (2026-08-09, ?clicktrace=1): tapping the mobile hamburger (mf:toggleNav) shows
  // up as a ~480ms "App tree" render on every single capture, but mobileOpen is AppSidebar's
  // OWN local state — a child's local update should not force the App() parent to re-render at
  // all. Two possibilities: this component's own render is genuinely that expensive (stores is
  // a 27-item array with per-store nav badge computation), or the App-tree instrumentation is
  // catching an unrelated, coincidentally-overlapping commit within the 1s attribution window.
  // This mark answers which, directly, instead of guessing further.
  const _rt0 = performance.now();
  React.useLayoutEffect(() => { _traceRender('AppSidebar', 'render+commit', performance.now() - _rt0); });
  // Site-health dot for every user (owner ask, 2026-12-09 morning review of the topbar audit's
  // "normal users should see this too" gap) -- the Developer Strip's red/yellow/green "Startup
  // load" tile stayed admin-only/opt-in; this reuses the SAME measurement (load-trace.js now
  // always installs it, not just behind ?trace=1) and the SAME classifyLoadHealth() thresholds,
  // so the two surfaces can never silently disagree on what counts as slow.
  const [healthTrace, setHealthTrace] = useState(() => getQuietSummary());
  useEffect(() => {
    const unsub = onQuietTrace(s => setHealthTrace(s));
    const id = setInterval(() => setHealthTrace(getQuietSummary()), 4000);
    return () => { unsub(); clearInterval(id); };
  }, []);
  // Owner request 2026-11-03: sidebar defaulted to collapsed (48px, icon-only) on load.
  // Owner reversed 2026-11-05: defaults to EXPANDED (full labeled nav) on load instead -- the
  // icon-only rail read as confusing on first open, not a convenience. Still session-local only,
  // same "convenience, not data" tier as the comment below -- a user who collapses it gets the
  // icon rail back for the rest of that session, nothing persisted either way.
  // initialCollapsed is a test seam (real App.js call site never passes it, so production always
  // gets the false default) -- lets a test that specifically wants the collapsed icon-rail render
  // pass true explicitly instead of needing a click-to-collapse step.
  const [collapsed, setCollapsed] = React.useState(initialCollapsed);
  // Full-collapse / hamburger-only (task #98, 2026-11-06) -- a THIRD state layered on top of
  // `collapsed`, not folded into it as a 3-value enum: `collapsed` keeps meaning exactly what it
  // always has (full vs. icon-rail) and is never touched by entering/exiting this state, so
  // expanding out of hamburger-only always restores whichever of the other two the user was
  // actually in before -- a derived 3-way enum cycling forward would lose that (it can only
  // remember "the previous step in the cycle", not "the real prior mode"). Reached via
  // double-click on the SAME logo/toggle target (not a second button) so the existing single-
  // click full<->rail toggle -- and every test asserting on it by `title` -- stays byte-identical.
  // Session-local only, same "convenience, not data" tier as `collapsed` itself (see its own
  // comment above) -- nothing persisted for either.
  const [navHidden, setNavHidden] = React.useState(false);
  const [expandedGroup, setExpandedGroup] = React.useState('nav');
  const [isMobile, setIsMobile] = React.useState(()=>window.innerWidth<768);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(()=>{
    const check=()=>setIsMobile(window.innerWidth<768);
    window.addEventListener('resize',check);
    return ()=>window.removeEventListener('resize',check);
  },[]);
  React.useEffect(()=>{
    const toggle=()=>setMobileOpen(o=>!o);
    window.addEventListener('mf:toggleNav',toggle);
    return ()=>window.removeEventListener('mf:toggleNav',toggle);
  },[]);
  const closeMobile=()=>{if(isMobile)setMobileOpen(false);};
  // Nav regroup pilot (2026-10-07, owner-approved, ships active by default -- see constants.js
  // DEF_SETTINGS.navStyle's own comment). Collapse state is session-local UI only, not persisted
  // -- same "convenience, not data" tier as `collapsed`/`expandedGroup` above.
  const [deepDiveOpen,setDeepDiveOpen]=React.useState(false);
  const navStyle = settings?.navStyle==='classic' ? 'classic' : 'v2';
  // Owner request 2026-11-02: "condense sidebar nav into expand/collapse sections." v2-only --
  // classic stays the exact flat pre-2026-10-07 render forever (shell-nav-snapshot.test.js's own
  // baseline), same scoping the Deep Dive collapsible header already uses.
  //
  // Default CHANGED 2026-11-03 (owner-reported: "side panel menus still opening expanded") --
  // the original 2026-11-02 ship deliberately defaulted every section OPEN ("so v2's default
  // look doesn't change"), on the theory this only ADDS a capability. Once the accordion
  // (2026-11-03a, "expanding one collapses others") and auto-collapse-on-pick (2026-11-03b, this
  // same day) both shipped, an all-open default stopped making sense next to them -- the whole
  // point of "condense sidebar nav" was a condensed sidebar, and defaulting every section open
  // meant a first-ever page load still showed the full uncondensed wall of links every time,
  // which is exactly what was reported. Now starts with every section collapsed; a user opens
  // one by clicking its header exactly as before, and the accordion/auto-collapse mechanics are
  // unchanged. Still session-local, not persisted, same "convenience, not data" tier as
  // deepDiveOpen/collapsed/expandedGroup above.
  const [collapsedSections,setCollapsedSections]=React.useState(()=>new Set(SECTIONS.map(s=>s.id)));
  // Owner request 2026-11-03: "when one section is expanded, the others auto collapse" --
  // accordion behavior, at most one section open at a time from the moment any header is
  // clicked. Opening section `id` (it was in collapsedSections) collapses every OTHER real section
  // (SECTIONS, not just the ones currently rendered -- a permission-filtered-out section has no
  // header to click anyway, so including it here is harmless); closing an already-open section
  // just adds it back, leaving whatever else is already collapsed untouched.
  const toggleSection = (id) => setCollapsedSections(prev=>
    prev.has(id)
      ? new Set(SECTIONS.filter(s=>s.id!==id).map(s=>s.id))
      : new Set(prev).add(id)
  );
  // Opens section `id` if it's currently collapsed (every section is, by default -- see above);
  // a no-op if it's already open, unlike toggleSection (which would close it). Used by
  // OnboardingTour.js's 'mf:expandSection' event below so its Data Manager step (section
  // 'admin', collapsed by default) has something real to spotlight without the tour needing to
  // reach into this component's own local state.
  const ensureSectionOpen = (id) => setCollapsedSections(prev=>
    prev.has(id) ? new Set(SECTIONS.filter(s=>s.id!==id).map(s=>s.id)) : prev
  );
  React.useEffect(()=>{
    const onExpand=(e)=>{ const id=e?.detail?.id; if(id) ensureSectionOpen(id); };
    window.addEventListener('mf:expandSection',onExpand);
    return ()=>window.removeEventListener('mf:expandSection',onExpand);
  },[]);

  // ── Command palette (2026-10-07) — a reachable-from-anywhere presentation of the SAME
  // navIndex/navResults/goNavResult the inline sidebar search below already computes; no second
  // search implementation. Two ways in, same "mf:" custom-event decoupling AppTopbar's hamburger
  // already uses for mf:toggleNav: a global ⌘K/Ctrl+K (works even with the sidebar collapsed or,
  // on mobile, closed) and a visible 🔍 button in AppTopbar (mf:openPalette) for touch users with
  // no keyboard. Escape, the backdrop, or picking a result all close it.
  const [paletteOpen,setPaletteOpen]=React.useState(false);
  const paletteInputRef=React.useRef(null);
  React.useEffect(()=>{
    const openEvt=()=>setPaletteOpen(true);
    window.addEventListener('mf:openPalette',openEvt);
    return ()=>window.removeEventListener('mf:openPalette',openEvt);
  },[]);
  React.useEffect(()=>{
    const onKey=(e)=>{
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){ e.preventDefault(); setPaletteOpen(true); }
      else if(e.key==='Escape'&&paletteOpen){ setPaletteOpen(false); }
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[paletteOpen]);
  React.useEffect(()=>{ if(paletteOpen&&paletteInputRef.current) paletteInputRef.current.focus(); },[paletteOpen]);

  // Bug fix (2026-11-04, owner-reported: mobile drawer opened as a wall of bare icons with no
  // labels, roughly 260px wide). `collapsed` is a desktop-only concept (the rail narrowing to
  // 48px, icon-only) -- every render below gated purely on `collapsed`, with no `isMobile` check,
  // so once #71 made `collapsed` default to true, a FIRST mobile session inherited that same
  // default: the drawer still opened at its full 260px mobile width (`w` above already special-
  // cased mobile's width, just never the icon-only layout that goes with the 48px desktop case),
  // but every label/section-header/search-box render downstream used raw `collapsed` and
  // suppressed itself anyway. Mobile has its own open/closed affordance already (`mobileOpen` +
  // the hamburger) -- the icon-rail is specifically a desktop-narrow-width feature with no mobile
  // equivalent, so it must never apply there. `navCollapsed` is the one flag every render below
  // should check instead of `collapsed` directly.
  const navCollapsed = collapsed && !isMobile;
  // Same desktop-only invariant as `navCollapsed` above, same reason (#87's fix) -- mobile
  // already has its own open/closed affordance and must never see this state either.
  const fullyHidden = navHidden && !isMobile;
  const w = isMobile ? 260 : (fullyHidden ? 48 : (navCollapsed ? 48 : 220));

  const navItemSub = (label, icon, onClick, active, badge) =>
    div({style:{display:'flex',alignItems:'center',gap:navCollapsed?0:8,
      padding:navCollapsed?'6px 0':'5px 10px 5px '+(navCollapsed?10:20),
      borderRadius:'var(--r)',cursor:'pointer',
      background:active?'var(--adim)':'transparent',
      color:active?'var(--amber)':'var(--text3)',
      transition:'all .15s',justifyContent:navCollapsed?'center':'flex-start',
      position:'relative',fontSize:'12px',fontWeight:active?600:400,
      borderLeft:navCollapsed?'none':'1.5px solid var(--bdr)'},
      onClick:(...a)=>{onClick(...a);closeMobile();}, title:navCollapsed?label:undefined,
      onMouseEnter:e=>{e.currentTarget.style.background=active?'var(--adim)':'var(--surf2)';},
      onMouseLeave:e=>{e.currentTarget.style.background=active?'var(--adim)':'transparent';}},
      navCollapsed?null:span({style:{width:8,height:8,borderRadius:'50%',flexShrink:0,
        background:active?'var(--amber)':'var(--bdr2)'}},null),
      !navCollapsed&&span(null,label)
    );
  // Category/section header -- bumped 7px -> 8px (owner ask 2026-12-13, alongside dialing the
  // panel-item sizes below back down from v5.986's bump) so the section headers read a touch
  // more legibly against the now-smaller item rows beneath them.
  const navLabel = (l) =>
    div({style:{padding:'4px 14px 2px',fontSize:'8px',fontWeight:700,
      textTransform:'uppercase',letterSpacing:'.7px',color:'var(--text3)',marginTop:8}},(l));
  // On-hold pill (owner ask 2026-12-15): admin/owner still see panels on the hold list, so their nav row says so --
  // otherwise they cannot tell a working panel from one nobody else can reach. null for everyone else (they never
  // get the row at all). `pill` is the 7th argument so every existing navItem call keeps its meaning.
  const holdCtx = React.useContext(PanelHoldContext);
  const navItem = (label, icon, onClick, active, badge, disabled, pill, dot) =>
    div({style:{display:'flex',alignItems:'center',gap:navCollapsed?0:8,
      padding:navCollapsed?'8px 0':'6px 10px',borderRadius:'var(--r)',cursor:disabled?'not-allowed':'pointer',
      background:active?'var(--adim)':'transparent',
      color:disabled?'var(--text3)':(active?'var(--amber)':'var(--text2)'),
      opacity:disabled?0.45:1,
      transition:'all .15s',justifyContent:navCollapsed?'center':'flex-start',
      // Dialed back from v5.986's 13.5px (owner ask 2026-12-13) -- 12.5px, not a full revert to
      // that version's own 12px, splitting the difference the owner asked for.
      position:'relative',fontSize:'12.5px',fontWeight:active?600:400},
      // Stable hook for OnboardingTour.js's spotlight steps -- matched by exact label text, same
      // coupling this file already accepts for the collapse-toggle's `title` string (matched by
      // tests). Only 'Home' carries a hook here; every other nav item's `data-tour` prop is
      // simply undefined, which React omits from the DOM.
      'data-tour':(label==='Home'?'home':undefined),
      onClick:disabled?undefined:(...a)=>{onClick(...a);closeMobile();},
      // Always carry the full label as a tooltip, not just when collapsed -- a label longer
      // than the sidebar's fixed width (dispatch #55 Part A's LifeLenz Bridge rename, ~3x its
      // old length) now truncates with an ellipsis instead of silently clipping mid-word with
      // no way to see the rest.
      title:disabled?'Select a store first':label,
      onMouseEnter:disabled?undefined:e=>{e.currentTarget.style.background=active?'var(--adim)':'var(--surf2)';},
      onMouseLeave:disabled?undefined:e=>{e.currentTarget.style.background=active?'var(--adim)':'transparent';}},
      span({style:{fontSize:15,flexShrink:0}},icon),
      !navCollapsed&&span({style:{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},label),
      !navCollapsed&&pill&&h(HoldPill,null),
      // Unread dot (About: a release newer than the one the viewer last saw). Token colour only; collapsed rail
      // pins it to the icon corner so it is still visible there.
      dot&&span({'data-testid':'nav-dot',role:'img','aria-label':'New updates',
        style:{width:7,height:7,borderRadius:'50%',background:'var(--amber)',flexShrink:0,
          ...(navCollapsed?{position:'absolute',top:5,right:9}:{marginLeft:'auto'})}}),
      !navCollapsed&&badge>0&&span({style:{marginLeft:'auto',background:'rgba(239,68,68,.15)',
        color:'#ef4444',border:'.5px solid rgba(239,68,68,.25)',borderRadius:10,
        fontSize:9,padding:'1px 5px',fontWeight:700}},badge)
    );

  const sectionLabel = (txt) => navCollapsed?null:
    div({style:{fontSize:'9px',fontWeight:700,letterSpacing:'.8px',color:'var(--text3)',
      textTransform:'uppercase',padding:'12px 10px 4px',marginTop:4}},txt);

  // Needs Attention badge count
  const needsCount = (stores||[]).filter(s=>s.findings&&s.findings.some(f=>f.t==='crit')).length;

  // Permission helpers — pi is a permission-gated navItem
  // ⚠️ FAIL-OPEN by design of the fallback (RBAC audit, 2026-09-16, not changed -- flagging for
  // the next person who touches this line): if `perm` is ever omitted, `can` grants everything.
  // Currently inert -- App.js always passes `perm = (key) => hasPermission(userRole, key,
  // orgRoles)` -- but this is the one fail-OPEN point in an otherwise fail-CLOSED system
  // (hasPermission() itself denies every permission for an unrecognized role). Don't drop the
  // `perm` prop at this call site without also reconsidering this fallback.
  const can = perm || (() => true);
  // Owner request 2026-11-02: "role-based panel active/inactive toggles." Same fail-OPEN-when-
  // omitted tier as `can` above (App.js always passes a real one, bound to
  // isPanelEnabledForRole(id, userRole, orgRoles)) -- finer-grained than `can`/perm keys, which
  // several panels share, so disabling one panel for a role can't accidentally hide its siblings.
  const panelOk = panelEnabled || (() => true);
  // ── Panel access overrides (dispatch 2026-12-06) — the ONE composed, override-aware
  // visibility check every REGISTRY-PANEL call site below should use from here down, in place of
  // the old `(!p.perm||can(p.perm))&&panelOk(p.id)` composition. `seesPanel` is App.js's
  // canSeePanel(panel,{...}) (takes a full panel object, not a bare id/permKey, because an
  // explicit ALLOW override has to bypass p.perm entirely — a plain perm-key check can't express
  // that). Falls back to exactly the old composition when the prop is omitted, same fail-open-
  // only-when-omitted convention `can`/`panelOk` already use above — keeps this component safe to
  // render/test without the new prop (see shell-nav-snapshot.test.js, which doesn't pass it).
  // `can`/`panelOk` themselves stay defined and in use below for the one case that is NOT a
  // registry panel lookup — pi() being called with a bare permission-key literal that has no
  // panel.id at all (e.g. the 'analytics.district' View-switcher item below), where there is no
  // panel object for an override to key on.
  const sees = seesPanel || ((p) => !!p && (!p.perm || can(p.perm)) && panelOk(p.id));
  // pi = experimental (hidden when betaMode=true), bare-permKey nav item. Its stable-visibility
  // twin `pis` was removed (dispatch 2026-12-06) once every call site that used it was converted
  // to `sees(p)` + a direct navItem(...) call instead — see navP/navPBeta and the OPTIONAL_PANELS
  // filters below, none of which route through it any more.
  const pi  = (permKey, ...args) => (!permKey || can(permKey)) && !betaMode ? navItem(...args) : null;

  // ── Registry-backed nav (dispatch #54 Job A) ─────────────────────────────
  // label/icon/perm now come from panel-registry.js -- the single source of truth -- instead of
  // being duplicated as literal strings here (the exact drift this was meant to stop: e.g. the
  // registry's 'proj' entry said "Proj Workflow"/lock icon, a stale label from the pruned
  // duplicate line below, while the live nav has said "Projections"/▦ since v4.517; found by
  // this refactor and fixed in panel-registry.js, not silently left to disagree).
  // navP = pis()-equivalent (always visible if permitted); navPBeta = pi()-equivalent (also
  // hidden when betaMode is on, same as every Test Kitchen item).
  // Both now check `sees(p)` (the full composed, override-aware decision) instead of the old
  // panelOk(id)-alone + pis()/pi()'s own separate can(p.perm) check -- that split was the real
  // gap: an ALLOW override resolving true inside `sees` would still get re-blocked by pis/pi's
  // bare can(p.perm), since p.perm genuinely isn't in the role's template. Calling navItem
  // directly (not through pis/pi) is what lets `sees` be the only decision made.
  const navP = (id, extra) => {
    const p = PANEL_BY_ID[id];
    if (!p || !sees(p)) return null;
    const { onClick, active, badge, disabled, dot } = extra || {};
    return navItem(p.label, navIcon(p), onClick || (() => onOpenModal(id)), active, badge, disabled, isHeldForViewer(holdCtx, id), dot);
  };
  const navPBeta = (id, extra) => {
    const p = PANEL_BY_ID[id];
    if (!p || !sees(p) || betaMode) return null;
    const { onClick, active, badge, disabled, dot } = extra || {};
    return navItem(p.label, navIcon(p), onClick || (() => onOpenModal(id)), active, badge, disabled, isHeldForViewer(holdCtx, id), dot);
  };

  // ── Section-driven rendering (dispatch #54 Job B) ────────────────────────
  // "v2" adopted: the main nav body now iterates SECTIONS + panelsForSection() instead of a
  // hand-built literal list -- Job A deliberately deferred this (its own registry corrections
  // were only truthful for TODAY's ad hoc grouping, not the owner's target IA); Job B is where
  // the owner's actual regroup decisions (memory/dispatch54-job-b.md) landed as section: edits,
  // so switching the renderer over is now correct instead of a silent visual change.
  // A section with zero visible panels for the caller's permissions renders nothing (no empty
  // header) -- panelsForSection() already applies the permission filter, so this falls out for
  // free rather than needing a separate `can(...) &&` guard per section the way v1 needed one
  // per hardcoded header.
  // Three panels are beta-hidden (navPBeta) despite being ordinary kind:'nav' panels, not
  // kind:'test-kitchen' -- panel-registry.test.js pins this exact set so a future addition here
  // is a deliberate choice, not copy-paste.
  const BETA_HIDDEN_EXTRAS = new Set(['brief', 'loc-intel', 'one-pager']);
  // Per-panel extras that don't fit the registry (badges computed from live data, not metadata).
  const NAV_EXTRAS = {
    attention: { badge: needsCount },
    'smg-voice': { badge: ds && ds.smgRows && ds.smgRows.length ? ds.smgRows.length : null },
    about: { dot: whatsNewDot },
  };
  const renderSection = (sectionId) => {
    // Passes `sees` (override-aware), not `can` -- panelsForSection's own filter now needs the
    // full panel object to let an ALLOW override resurrect something the role's own perm key
    // would otherwise exclude from this array entirely (dispatch 2026-12-06; see that function's
    // header comment in panel-registry.js).
    const panels = panelsForSection(sectionId, sees);
    if (!panels.length) return null;
    const meta = SECTIONS.find(s => s.id === sectionId);
    // Classic stays the flat pre-2026-10-07 render (no header click needed, ever); v2's icon-rail
    // mode (`collapsed`, the whole sidebar narrowed to 48px) also stays flat -- navLabel already
    // renders no icon of its own, so a clickable header there would have nothing to show. Neither
    // has section-collapse state to auto-close, so items render with no extra wiring below.
    if (navStyle !== 'v2' || navCollapsed) {
      const items = panels.map(p => (BETA_HIDDEN_EXTRAS.has(p.id) ? navPBeta : navP)(p.id, NAV_EXTRAS[p.id]));
      return [navLabel(meta.label), ...items];
    }
    // Owner request 2026-11-03: "I want the menus themselves to auto collapse" -- picking a panel
    // inside an expanded section closes that section back down, same as clicking its header would.
    // Wraps each item's own onClick (default onOpenModal(p.id), or NAV_EXTRAS' override, e.g.
    // attention's badge-carrying click) rather than replacing it, so nothing else about the item
    // changes. navItem's own onClick is skipped entirely when the item is `disabled` (see its
    // definition above), so a disabled item never collapses its section either -- it didn't
    // navigate, nothing to collapse for.
    const items = panels.map(p => {
      const extra = NAV_EXTRAS[p.id];
      const baseOnClick = extra?.onClick || (() => onOpenModal(p.id));
      const wrapped = { ...extra, onClick: () => { baseOnClick(); setCollapsedSections(prev => new Set(prev).add(sectionId)); } };
      return (BETA_HIDDEN_EXTRAS.has(p.id) ? navPBeta : navP)(p.id, wrapped);
    });
    const isCollapsed = collapsedSections.has(sectionId);
    return [
      div({key:'sec-hdr-'+sectionId, onClick:()=>toggleSection(sectionId),
        style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:6,
          padding:'4px 14px 2px',marginTop:8,cursor:'pointer'}},
        span({style:{fontSize:'7px',fontWeight:700,textTransform:'uppercase',letterSpacing:'.7px',
          color:'var(--text3)'}}, meta.label),
        // A collapsed section hides its items, so an item's unread dot also shows on the header.
        isCollapsed&&panels.some(p=>NAV_EXTRAS[p.id]&&NAV_EXTRAS[p.id].dot)&&
          span({'data-testid':'nav-section-dot',style:{width:6,height:6,borderRadius:'50%',background:'var(--amber)',marginLeft:'auto',marginRight:6}}),
        span({style:{fontSize:9,color:'var(--text3)',
          transform:'rotate('+(isCollapsed?0:180)+'deg)',transition:'transform .15s'}},'▾')
      ),
      !isCollapsed && div({key:'sec-items-'+sectionId, style:{display:'flex',flexDirection:'column',gap:1}}, ...items),
    ];
  };

  // ── ⚗ TEST KITCHEN (dispatch #61) ─────────────────────────────────────────
  // Derived from panel.kind === 'test-kitchen' + testKitchenPanels()'s tkOrder (panel-registry.js)
  // instead of a hand-maintained list of literal navPBeta(id) calls -- the old list rendered a promoted
  // panel TWICE (once under its new section:, once still hardcoded here). Promoting a panel is
  // now just flipping its kind: in the registry; nothing here needs to change.
  // disabledWhen is the one per-item option that survived derivation --
  // forecast-audit's { disabled: !selStore } -- declared in the registry and mapped to the real
  // predicate here, since the registry has no access to this component's local state.
  const DISABLED_WHEN = { noStore: !selStore };
  const renderTestKitchen = () => {
    if (betaMode) return null;
    // `sees`, not `can` -- same reason as renderSection above (dispatch 2026-12-06).
    const panels = testKitchenPanels(sees);
    if (!panels.length) return null;
    return [
      navLabel('⚗ TEST KITCHEN'),
      ...panels.map(p => navPBeta(p.id, p.disabledWhen ? { disabled: DISABLED_WHEN[p.disabledWhen] } : undefined)),
    ];
  };

  // ── Global nav search (owner req: "a search bar at the top of the menu to find anything
  // in-app") ────────────────────────────────────────────────────────────────────────────────
  // Index built from the SAME sources + the SAME visibility rules the sidebar itself already
  // renders from -- panelsForSection() per real section (matching renderSection()'s own `can(...)`
  // gate), testKitchenPanels() when Test Kitchen is showing (renderTestKitchen()'s own `!betaMode`
  // gate), and OPTIONAL_PANELS filtered by panelVis/perm/panelOk (matching the Deep Dive block's
  // own filter below) -- so a search result is never something the user couldn't also have found
  // by scrolling, and never silently drifts from what's actually clickable.
  // ⚠️ Owner-caught bug (2026-11-12): "I just toggled District Lens to on in Panel Manager but...
  // it did not show up in search." Root cause -- OPTIONAL_PANELS was never added to this index at
  // all (this comment used to claim panelsForSection/testKitchenPanels "return 'nav'/'optional'/
  // 'test-kitchen' kinds", which was simply wrong -- panelsForSection only ever matches
  // kind:'nav'). Every kind:'optional' panel was unreachable from search regardless of panelVis,
  // not just District Lens. Fixed by adding the same OPTIONAL_PANELS pass the sidebar itself uses.
  // kind:'internal'/'hub-tab' panels remain excluded by construction (no source here returns
  // them) -- an internal redirect-only id or a hub-tab sub-panel is not something a user should be
  // able to "find" as a standalone destination.
  const [navQuery, setNavQuery] = useState('');
  const [navSearchOpen, setNavSearchOpen] = useState(false);
  const navSearchRef = useRef(null);
  useEffect(() => {
    const handler = e => { if (navSearchRef.current && !navSearchRef.current.contains(e.target)) setNavSearchOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);
  // Panel access overrides (dispatch 2026-12-06) -- all three passes below now drive inclusion
  // off `sees(p)` (the full composed, override-aware decision) instead of panelsForSection(…,
  // can) / testKitchenPanels(can) PLUS a separate trailing `!panelOk(p.id)` check. That trailing
  // check used to be the FIRST gap: even once panelsForSection/testKitchenPanels were fixed to
  // accept an override-aware predicate, re-ANDing a non-override-aware panelOk(p.id) here would
  // have silently thrown an ALLOW override straight back out before it ever reached navIndex.
  // The OPTIONAL_PANELS pass is the SECOND gap (a composed inline site, not a pre-filtered one --
  // see shell.js's own call-site-mapping comment above navP/navPBeta): it used to recompute
  // `(p.perm && !can(p.perm)) || !panelOk(p.id)` by hand instead of going through panelsForSection
  // at all, so it needed the same `sees(p)` substitution directly.
  const navIndex = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const s of SECTIONS) {
      for (const p of panelsForSection(s.id, sees)) {
        if (seen.has(p.id) || (betaMode && BETA_HIDDEN_EXTRAS.has(p.id))) continue;
        seen.add(p.id);
        items.push({ id: p.id, label: p.label, icon: p.icon, groupLabel: s.label, aliases: p.aliases });
      }
    }
    if (!betaMode) {
      for (const p of testKitchenPanels(sees)) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        items.push({ id: p.id, label: p.label, icon: p.icon, groupLabel: 'Test Kitchen', aliases: p.aliases });
      }
    }
    for (const p of OPTIONAL_PANELS) {
      if (seen.has(p.id) || !(panelVis && panelVis[p.id]) || !sees(p)) continue;
      seen.add(p.id);
      items.push({ id: p.id, label: p.label, icon: p.icon, groupLabel: 'Deep Dive', aliases: p.aliases });
    }
    // Nested destinations (owner ask 2026-12-13: "add nested panels to search") -- real
    // sub-screens inside another panel (Food Cost's End of Month mode, Scheduling's Training
    // Retention tab, etc) that kind:'internal'/'hub-tab' deliberately keeps out of every pass
    // above. nestedSearchPanels() (panel-registry.js) is the single source for which ids qualify
    // and how to label/gate them -- see that function's own doc comment for the two ids it
    // deliberately leaves out. onOpenModal(id) already knows how to land on the right tab for
    // every one of these, same as it does for a real nav click, so goNavResult()'s plain
    // onOpenModal(id) call below needs no change to reach them.
    for (const p of nestedSearchPanels(sees)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      items.push(p);
    }
    return items;
  }, [sees, betaMode, panelVis]);
  // Scored + ranked (topbar audit, 2026-12-08) -- was a bare `.includes()` substring filter with
  // a hard slice(0,8). scoreNavMatch ranks exact/prefix matches (and alias hits -- OEPE/TPPH/DAR
  // etc, panel-registry.js's `aliases` field) above a mid-string substring, and adds a small
  // typo-tolerant fallback so a one-character slip still finds the right panel. No result cap any
  // more: both render surfaces below already scroll (maxHeight + overflowY:'auto'), and the whole
  // registry is well under 100 panels, so a broad query costs a scroll, not a frozen tab — and
  // ranking already puts the best matches at the top of that scroll.
  const navResults = useMemo(() => {
    if (!navQuery.trim()) return [];
    return navIndex
      .map(p => ({ p, score: scoreNavMatch(navQuery, p) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(x => x.p);
  }, [navIndex, navQuery]);
  // Arrow-key navigation (topbar audit, 2026-12-08) -- was Enter/Escape only. Shared between the
  // inline sidebar box and the command palette below (only one is ever open at a time), reset to
  // the top result whenever the query (or the result set it produces) changes.
  const [navSelIdx, setNavSelIdx] = useState(0);
  useEffect(() => { setNavSelIdx(0); }, [navQuery]);
  const moveNavSel = (delta) => setNavSelIdx(i => {
    if (!navResults.length) return 0;
    return Math.max(0, Math.min(navResults.length - 1, i + delta));
  });
  const goNavResult = (id) => {
    onOpenModal(id); setNavQuery(''); setNavSearchOpen(false); setPaletteOpen(false); closeMobile();
  };
  const navResultKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveNavSel(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveNavSel(-1); }
    else if (e.key === 'Enter' && navResults[navSelIdx]) goNavResult(navResults[navSelIdx].id);
    else return false;
    return true;
  };
  const navSearchBox = navCollapsed ? null : div({ ref: navSearchRef, style: { position: 'relative', padding: '8px 10px', borderBottom: '.5px solid var(--bdr)', flexShrink: 0 } },
    h(SearchInput, {
      type: 'text', id: 'nav-search', name: 'nav-search', autoComplete: 'off',
      placeholder: '🔍 Search…', value: navQuery,
      onChange: e => { setNavQuery(e.target.value); setNavSearchOpen(true); },
      onFocus: () => setNavSearchOpen(true),
      onKeyDown: e => {
        if (navResultKeyDown(e)) return;
        if (e.key === 'Escape') { setNavQuery(''); setNavSearchOpen(false); }
      },
      style: { width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '6px 8px',
        borderRadius: 'var(--r)', border: '.5px solid var(--bdr2)', background: 'var(--surf2)', color: 'var(--text)' },
    }),
    navSearchOpen && navQuery.trim() && div({
      style: { position: 'absolute', top: '100%', left: 10, right: 10, zIndex: 50, marginTop: 2,
        background: 'var(--surf)', border: '.5px solid var(--bdr2)', borderRadius: 'var(--r)',
        boxShadow: '0 8px 24px rgba(0,0,0,.35)', maxHeight: 320, overflowY: 'auto' },
    },
      navResults.length
        ? navResults.map((p, i) => div({
            key: p.id, onClick: () => goNavResult(p.id), onMouseEnter: () => setNavSelIdx(i),
            style: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', cursor: 'pointer',
              background: i === navSelIdx ? 'var(--surf2)' : 'transparent' },
          },
            span({ style: { fontSize: 14, flexShrink: 0 } }, navIcon(p)),
            div({ style: { flex: 1, minWidth: 0 } },
              div({ style: { fontSize: 12, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.label),
              div({ style: { fontSize: 9, color: 'var(--text3)' } }, p.groupLabel))))
        : div({ style: { padding: '10px', fontSize: 11, color: 'var(--text3)' } }, 'No matches.')));

  const sideStyle=isMobile
    ?{position:'fixed',top:0,left:mobileOpen?0:'-270px',height:'100%',width:w,zIndex:300,
      background:'var(--surf)',borderRight:'.5px solid var(--bdr)',
      display:'flex',flexDirection:'column',transition:'left .25s ease',overflowX:'hidden'}
    :{width:w,minWidth:w,height:'100%',background:'var(--surf)',
      borderRight:'.5px solid var(--bdr)',display:'flex',flexDirection:'column',
      transition:'width .2s ease',flexShrink:0,overflowX:'hidden',zIndex:10};
  const paletteOverlay = paletteOpen && div({style:{position:'fixed',inset:0,zIndex:500,
      background:'rgba(0,0,0,.5)',display:'flex',alignItems:'flex-start',justifyContent:'center',
      padding:'72px 16px'},onClick:()=>setPaletteOpen(false)},
    div({style:{width:'100%',maxWidth:560,background:'var(--surf)',border:'.5px solid var(--bdr2)',
      borderRadius:'var(--r)',boxShadow:'0 20px 60px rgba(0,0,0,.4)',overflow:'hidden'},
      onClick:e=>e.stopPropagation()},
      h(SearchInput, {ref:paletteInputRef,type:'text',autoComplete:'off',placeholder:'🔍 Search panels…',value:navQuery,
        onChange:e=>{setNavQuery(e.target.value);},
        onKeyDown:e=>{
          if(navResultKeyDown(e)) return;
          if(e.key==='Escape') setPaletteOpen(false);
        },
        style:{width:'100%',boxSizing:'border-box',fontSize:14,padding:'14px 16px',border:'none',
          borderBottom:'.5px solid var(--bdr)',background:'transparent',color:'var(--text)',outline:'none'}}),
      div({style:{maxHeight:360,overflowY:'auto'}},
        navQuery.trim()
          ? (navResults.length
              ? navResults.map((p,i)=>div({key:p.id,onClick:()=>goNavResult(p.id),onMouseEnter:()=>setNavSelIdx(i),
                  style:{display:'flex',alignItems:'center',gap:10,padding:'10px 16px',cursor:'pointer',
                    background:i===navSelIdx?'var(--surf2)':'transparent'}},
                  span({style:{fontSize:16,flexShrink:0}},navIcon(p)),
                  div({style:{flex:1,minWidth:0}},
                    div({style:{fontSize:13,fontWeight:600,color:'var(--text)'}},p.label),
                    div({style:{fontSize:10,color:'var(--text3)'}},p.groupLabel))))
              : div({style:{padding:'16px',fontSize:12,color:'var(--text3)'}},'No matches.'))
          : div({style:{padding:'16px',fontSize:11,color:'var(--text3)'}},'Type to search, or press Esc to close.')),
      div({style:{padding:'8px 16px',borderTop:'.5px solid var(--bdr)',fontSize:10,color:'var(--text3)',
        display:'flex',gap:10}},
        span(null,'↑↓ select'),span(null,'↵ open'),span(null,'Esc close'))));

  return h(React.Fragment,null,
    paletteOverlay,
    isMobile&&mobileOpen&&div({style:{position:'fixed',inset:0,background:'rgba(0,0,0,.6)',zIndex:299},onClick:()=>setMobileOpen(false)}),
    div({style:sideStyle, 'data-tour':'sidebar'},

    // ── Logo & collapse toggle ──────────────────────────────────
    // Daybreak topbar pass (2026-12-10): this IS the app's logo-chip + wordmark lockup the
    // mockup's own top bar carries (Admin.dc.html: a 34x34 rounded icon chip next to an
    // 18px/900 wordmark) -- already shipped here, in the sidebar, not the topbar: a 30x30
    // `var(--amber)` chip with the "M" glyph, next to the "Meridian" wordmark + district name.
    // Close enough in shape (icon chip + bold wordmark) that re-deriving a second one in
    // AppTopbar would just be a duplicate, not a fix -- left as-is, untouched by this dispatch.
    div({style:{display:'flex',alignItems:'center',gap:8,padding:(navCollapsed||fullyHidden)?'14px 0':'14px 12px',
      borderBottom:'.5px solid var(--bdr)',justifyContent:(navCollapsed||fullyHidden)?'center':'flex-start',
      flexShrink:0}},
      div({style:{width:30,height:30,borderRadius:'var(--r)',background:'var(--amber)',
        display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,
        cursor:'pointer',transition:'transform .15s'},
        // Single click: EXACTLY the pre-existing full<->rail toggle, untouched -- unless
        // currently hamburger-only, in which case a single click just exits that state and
        // reveals whichever of full/rail `collapsed` already held (never mutated while hidden).
        // Double-click: collapse ALL THE WAY to hamburger-only, from either full or rail,
        // without touching `collapsed` -- so the single-click path back out always lands
        // exactly where the user was.
        onClick:()=>{ if(fullyHidden) setNavHidden(false); else setCollapsed(p=>!p); },
        onDoubleClick:(e)=>{ e.stopPropagation(); if(!isMobile) setNavHidden(true); },
        // Title text for the two pre-existing states stays BYTE-IDENTICAL to before this change
        // -- dispatch-nav-search.test.js and dispatch-sidebar-collapsed-default-2026-11-03.test.js
        // both look up this element by its exact `title` string.
        title:fullyHidden?'Expand sidebar':(navCollapsed?'Expand sidebar':'Collapse sidebar')},
        span({style:{fontSize:15,fontWeight:900,color:'#000',fontFamily:'var(--sans)',
          lineHeight:1}},'M')
      ),
      !(navCollapsed||fullyHidden)&&div({style:{overflow:'hidden'}},
        div({style:{fontSize:'13px',fontWeight:700,color:'var(--text)',
          whiteSpace:'nowrap',lineHeight:1.3}},'Meridian'),
        div({style:{fontSize:'9px',color:'var(--text3)',letterSpacing:'.5px',
          textTransform:'uppercase',whiteSpace:'nowrap'}},
          settings.districtName||'District')
      )
    ),

    // Hamburger-only (task #98): nothing below the logo row renders at all -- not just
    // icon-only, literally nothing -- the logo click target above is the entire sidebar.
    !fullyHidden&&navSearchBox,

    // ── Navigation ──────────────────────────────────────────────
    !fullyHidden&&div({style:{flex:1,overflowY:'auto',overflowX:'hidden',padding:navCollapsed?'8px 4px':'8px'}},

      // ── Top: view switches, not panels -- no registry id, always visible ────────
      // Owner-reported bug (2026-11-02): clicking Home/District View did nothing while a
      // full-page route panel was open -- setView alone doesn't clear routePanel, and every
      // view's render gate in App.js requires !routePanel (see the Escape-key precedent,
      // App.js's `if(routePanel){goRoute(null);return;}`). goRoute?.(null) mirrors that.
      // Owner-reported bug (2026-11-15): "after clicking into District View first time, after
      // navigating elsewhere and then reopening it, it fails to load at all. Just blank screen."
      // District View's own render gate (App.js `view==='district'&&!selStore&&...`) also
      // requires selStore to be falsy -- but selStore is only ever cleared by StoreDash's own
      // Back button (App.js's onBack), never by switching views through the nav. So: open a
      // store from District View (goStore sets selStore + view='store'), then leave via any
      // OTHER nav item instead of StoreDash's Back arrow, and selStore is left stuck set. The
      // next click on District View sets view='district' correctly, but !selStore is now false
      // forever -- nothing renders, no error, just the blank content area the owner saw. Clearing
      // selStore here (District View is never itself the store view) closes that gap the same
      // way goRoute?.(null) above closes the routePanel one.
      // pushDestination?.() (owner ask 2026-12-10, back-navigation stack, App.js) -- both of these
      // flip `view` directly rather than through goRoute/goStore (which already push themselves),
      // so push the prior destination here first, same contract as every other nav action: back
      // from wherever Home/District View lands now returns to what was open before the click.
      navItem('Home',              '⌂', ()=>{pushDestination?.(); setView('command'); goRoute?.(null);},         view==='command'&&!routePanel),
      pi('analytics.district',    'District View',    '⊞', ()=>{pushDestination?.(); setSelStore?.(null); setView('district'); goRoute?.(null);},   view==='district'&&!routePanel),

      // Time Off (owner request 2026-12-14: "move time off from the people in HR section...
      // to the top underneath Home and district view as its own persistent item on the sidebar
      // navigation") -- a plain always-on nav item, same treatment as Home/District View right
      // above, not a member of a collapsible section. Registry's own section:'pinned'
      // (panel-registry.js) keeps this placement truthful for panelsForSection/navIndex (global
      // nav search still finds it, grouped as 'Pinned'); the per-section loop just below
      // explicitly excludes that section id so it never ALSO renders there.
      navP('time-off'),

      // ── Section-driven body (dispatch #54 Job B) ─────────────────────────────
      // Every section except 'admin'/'pinned' renders in SECTIONS order; 'admin' is pulled out
      // and rendered LAST (after Test Kitchen and the optional-panel spread), matching where it's
      // always visually sat; 'pinned' is pulled out and rendered FIRST instead, directly above
      // (see the navP('time-off') line just above and SECTIONS' own comment on 'pinned') -- see
      // renderSection()'s own comment for why this is section-driven now instead of the v1
      // hand-built list Job A deliberately preserved.
      ...SECTIONS.filter(s => s.id !== 'admin' && s.id !== 'pinned').flatMap(s => renderSection(s.id) || []),

      // ── TEST KITCHEN + Optional panels ───────────────────────────
      // Derived -- see renderTestKitchen() above. A 'proj' duplicate ("Proj Workflow", same
      // 'proj' modal) was pruned from this list at v4.517; the recall note now lives in
      // memory/panel-catalog.md instead of a commented-out line here (dispatch #61).
      // Optional / experimental panels (registry-driven) — hidden by default, toggled back
      // on per-panel in Admin → Panel Manager. Nothing deleted; modal routing stays in App.js.
      // Nav regroup pilot (2026-10-07) — classic keeps these as two separately-rendered blocks
      // exactly as before (byte-identical); v2 wraps the SAME items (nothing reclassified in
      // panel-registry.js) in one collapsible "🔷 Deep Dive" header instead of two blocks, one
      // of which (Optional) previously had no header/label at all.
      // Owner-caught bug (2026-11-12): "I just toggled District Lens to on in Panel Manager but
      // I can't find it." Root cause -- this used pi() (betaMode-gated, correct for the Test
      // Kitchen items right above) for OPTIONAL_PANELS too, so the whole Deep Dive optional-panel
      // block vanished whenever Test Kitchen was hidden (betaMode:true), regardless of panelVis.
      // OPTIONAL_PANELS (kind:'optional') is a different category from Test Kitchen
      // (kind:'test-kitchen') with its own visibility toggle (panelVis, set in Panel Manager) --
      // it has no reason to also hide with betaMode. pis() (not betaMode-gated) is correct here.
      // Panel access overrides (dispatch 2026-12-06) -- both OPTIONAL_PANELS filters below now
      // gate on `sees(p)` alone (the full composed, override-aware decision) and build the item
      // with navItem(...) directly instead of routing through pis(p.perm,...), which would
      // re-apply a bare can(p.perm) check after `sees` already decided -- the composed-inline-
      // site half of the same gap navP/navPBeta's own comment above describes.
      ...(navStyle==='classic' ? [
        ...(renderTestKitchen() || []),
        ...OPTIONAL_PANELS.filter(p=>(panelVis&&panelVis[p.id])&&sees(p))
          .map(p=>navItem(p.label, navIcon(p), ()=>onOpenModal(p.id), false)),
      ] : (() => {
        const items=[
          ...(renderTestKitchen() || []),
          ...OPTIONAL_PANELS.filter(p=>(panelVis&&panelVis[p.id])&&sees(p))
            .map(p=>navItem(p.label, navIcon(p), ()=>onOpenModal(p.id), false)),
        ].filter(Boolean);
        if(!items.length) return [];
        return [
          div({key:'deepdive-hdr',onClick:()=>setDeepDiveOpen(o=>!o),
            style:{display:'flex',alignItems:'center',justifyContent:navCollapsed?'center':'space-between',
              gap:6,padding:navCollapsed?'8px 0':'8px 10px',marginTop:8,cursor:'pointer',
              borderRadius:'var(--r)',background:'var(--surf2)'},
            title:'Deep Dive — models, backtests, correlation analysis'},
            !navCollapsed&&span({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.5px',
              textTransform:'uppercase',color:'var(--text2)',display:'flex',alignItems:'center',gap:6}},
              '🔷',' Deep Dive'),
            navCollapsed&&span({style:{fontSize:14}},'🔷'),
            !navCollapsed&&span({style:{fontSize:10,color:'var(--text3)',
              transform:'rotate('+(deepDiveOpen?180:0)+'deg)',transition:'transform .15s'}},'▾')),
          deepDiveOpen&&div({key:'deepdive-items',style:{display:'flex',flexDirection:'column',gap:1}},...items),
        ];
      })()),

      // ── ADMIN (pulled out of the section loop above, see its own comment) ───────
      ...(renderSection('admin') || []),
    ),

    // ── Footer status ───────────────────────────────────────────
    (() => {
      // Site-health dot, all users (owner ask 2026-12-09): red/yellow/green on top of the plain
      // loaded/not-loaded signal this dot has always shown. While loaded but not yet past this
      // session's first quiet period, default the health read to 'good' (classifyLoadHealth(0))
      // rather than the helper's 'unknown' gray -- that gray is reserved for "no data at all", and
      // showing it for a split second right after a successful login reads as a false alarm.
      const dataLoaded = !!(ds && ds.loaded);
      // Card 10 (2026-12-15 "third check"): the red/yellow/green STARTUP-SPEED read, its
      // "Very slow load" / "Slow load" labels, the build version and the "Startup load 105.6s ·
      // thresholds ..." tooltip are developer diagnostics -- a store manager seeing "Very slow
      // load v6.146" has nothing to act on and read it as the app being broken. Admin/developer
      // only (canSeeDevDetail, src/lib/dev-detail.js -> permissions.js canSeePipelineDetail);
      // everyone else keeps the plain loaded / not-loaded dot and label, nothing numeric. This
      // narrows the 2026-12-09 "red/yellow/green for every role" owner ask on purpose: the card
      // names this exact footer as the leak.
      const health = dataLoaded ? classifyLoadHealth(healthTrace ? healthTrace.wall : 0) : null;
      const label = !dataLoaded ? 'No data'
        : !canSeeDevDetail ? 'Data loaded'
        : health.state === 'bad' ? 'Very slow load'
        : health.state === 'slow' ? 'Slow load'
        : 'Data loaded';
      const dotColor = !dataLoaded ? '#64748b' : canSeeDevDetail ? health.color : classifyLoadHealth(0).color;
      const title = !dataLoaded ? 'No data loaded yet'
        : !canSeeDevDetail ? 'Data loaded'
        : healthTrace
        ? 'Startup load ' + (healthTrace.wall >= 1000 ? (healthTrace.wall / 1000).toFixed(1) + 's' : healthTrace.wall + 'ms') + ' · thresholds: ≤5s green / ≤15s yellow / >15s red'
        : 'Data loaded · measuring startup speed…';
      return !fullyHidden&&div({style:{borderTop:'.5px solid var(--bdr)',padding:navCollapsed?'10px 0':'10px 12px',
        flexShrink:0,display:'flex',alignItems:'center',gap:8,justifyContent:navCollapsed?'center':'flex-start'},
        title},
        // Data live + health indicator
        div({style:{width:7,height:7,borderRadius:'50%',flexShrink:0,
          background:dotColor,
          boxShadow:dataLoaded?'0 0 6px '+dotColor:'none',
          animation:dataLoaded?'pulse 2s infinite':'none'}}),
        // Store/row count RELOCATED into the admin/owner-only Developer Strip (topbar audit,
        // 2026-12-08), with an honest relabel — it was always measuring `ds.laborRows` (the
        // legacy MANUAL-upload table), never live cloud data, and the old "N stores · MK rows"
        // text never said so. Every role keeps this dot + version; it now carries the same
        // red/yellow/green startup-speed read the Developer Strip's own tile does, not just
        // admin/owner/opt-in users.
        !navCollapsed&&div({style:{fontSize:'9px',color:'var(--text3)',overflow:'hidden'}},
          div({style:{color:'var(--text2)',fontWeight:600,fontSize:'10px',whiteSpace:'nowrap'}},
            label),
          canSeeDevDetail&&div({style:{whiteSpace:'nowrap',opacity:.75}},
            'v'+(typeof window!=='undefined'&&window.__MERIDIAN_VERSION__||'—'))
        )
      );
    })()
  ));
}

// ── EOM count notification bell (dispatch #209) ──────────────────────
// The app's FIRST real in-app notification surface. Bell + unread badge, always visible in the
// top bar (glanceable from anywhere, matching the SAGE/Pre-Brief quick-access buttons just to
// its left); clicking opens a lightweight dropdown, NOT a RoutePanelShell page, listing
// eom_count_notifications rows newest-first. Detection lives in
// src/engine/eom-inventory.js's detectCountNotifications(); rows are written by
// scripts/qsrsoft-onhand-pull.mjs. This component is pure read + mark-read + deep-link — it
// invents no new business logic of its own.
const NOTIF_CLASS_KEYS = ['food', 'condiment', 'paper', 'nonproduct'];
const NOTIF_CLASS_LABEL = { food: 'Food', condiment: 'Condiment', paper: 'Paper', nonproduct: 'Non-Product' };
// Rule 3's four statuses, every notification, every relevant class — never blank for an
// untouched-but-real class (not_started) and never a fake reading for a class with zero items
// in the store's catalog (not_applicable).
const NOTIF_STATUS_LABEL = { complete: 'Complete', in_progress: 'In progress', not_started: 'Not started', not_applicable: 'N/A' };
const NOTIF_STATUS_COLOR = { complete: '#34d399', in_progress: 'var(--gold)', not_started: 'var(--text3)', not_applicable: 'var(--text3)' };
const NOTIF_TRIGGER_LABEL = { food_condiment: 'Food + Condiment', paper: 'Paper' };
const NOTIF_POLL_MS = 60000; // "current within a minute" — dispatch's own bar, not a real-time push system
const NOTIF_LIST_LIMIT = 100; // rows per source the open dropdown loads (was 20 -- see NotificationBell's badge comment)

export function timeAgoShort(iso) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return 'just now';
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const hr = Math.floor(m / 60);
  if (hr < 24) return hr + 'h ago';
  return Math.floor(hr / 24) + 'd ago';
}

// Shared "✕ delete" button — same affordance/behavior whichever source a row came from (the
// owner's "ability to delete notifications" ask, 2026-10-12, covers EOM rows too, not just the
// new generic ones). stopPropagation so clicking delete never also triggers the row's own
// mark-read-and-deep-link onClick.
function DismissBtn({ onDismiss }) {
  return h('button', {
    title: 'Delete this notification',
    onClick: e => { e.stopPropagation(); onDismiss(); },
    style: { fontSize: '11px', background: 'none', border: 'none', color: 'var(--text3)',
      cursor: 'pointer', flexShrink: 0, padding: '0 2px', lineHeight: 1 },
  }, '✕');
}

function NotificationRow({ row, onClick, onDismiss }) {
  const unread = !row.read_at;
  const cs = row.class_statuses || {};
  const ui = row.uncounted_items || {};
  const kbLinks = Array.isArray(row.kb_links) ? row.kb_links : [];
  const triggerLabel = String(row.trigger_kind || '').split('+')
    .map(k => NOTIF_TRIGGER_LABEL[k] || k).join(' + ');
  return div({
    onClick: () => onClick(row),
    'data-notif-row': row.id, // stable hook for tests -- textContent alone can't disambiguate nested rows
    style: { padding: '9px 12px', borderBottom: '.5px solid var(--bdr)', cursor: 'pointer',
      background: unread ? 'rgba(245,188,0,.07)' : 'transparent' },
    onMouseEnter: e => { e.currentTarget.style.background = unread ? 'rgba(245,188,0,.13)' : 'var(--surf2)'; },
    onMouseLeave: e => { e.currentTarget.style.background = unread ? 'rgba(245,188,0,.07)' : 'transparent'; },
  },
    div({ style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 } },
      unread && span({ title: 'Unread', style: { width: 6, height: 6, borderRadius: '50%', background: 'var(--gold)', flexShrink: 0 } }),
      span({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)' } }, sName(row.loc)),
      span({ style: { fontSize: '9px', color: 'var(--text3)', marginLeft: 'auto', whiteSpace: 'nowrap' } }, timeAgoShort(row.created_at)),
      h(DismissBtn, { onDismiss: () => onDismiss(row) })
    ),
    div({ style: { fontSize: '9px', color: 'var(--gold)', fontWeight: 700, marginBottom: 5 } }, triggerLabel + ' complete'),
    // Rule 3: EVERY relevant class's current status, not just the trigger class(es).
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: ui.totalCount || kbLinks.length ? 5 : 0 } },
      NOTIF_CLASS_KEYS.map(k => {
        const c = cs[k];
        if (!c || c.status === 'not_applicable') return null;
        return span({ key: k, style: { fontSize: '8px', padding: '1px 6px', borderRadius: 8,
          border: '.5px solid var(--bdr)', color: NOTIF_STATUS_COLOR[c.status] || 'var(--text3)', whiteSpace: 'nowrap' } },
          NOTIF_CLASS_LABEL[k] + ': ' + (NOTIF_STATUS_LABEL[c.status] || c.status) + (c.pct != null ? ' (' + Math.round(c.pct * 100) + '%)' : ''));
      })
    ),
    ui.totalCount > 0 && div({ style: { fontSize: '9px', color: 'var(--text3)', marginBottom: kbLinks.length ? 4 : 0 } },
      ui.totalCount + ' uncounted item' + (ui.totalCount !== 1 ? 's' : '') + ' (~$' + Math.round(ui.totalValue || 0).toLocaleString() + ' at risk)' + (ui.truncated ? ' — top 25 shown' : '')),
    kbLinks.length > 0 && div({ style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
      kbLinks.slice(0, 2).map((l, i) => h('a', { key: i, href: l.url, target: '_blank', rel: 'noopener noreferrer',
        onClick: e => e.stopPropagation(), style: { fontSize: '9px', color: 'var(--amber)', textDecoration: 'none' } }, '📘 ' + l.title))
    )
  );
}

// ── Device alerts (Web Push) — dispatch #216 ─────────────────────────────────
// A small toggle inside the bell's dropdown, not a panel of its own — same "positioned div,
// click-outside closes it" shape the dropdown it lives in already uses, so no ModalShell/
// RoutePanelShell chrome applies here (panel-contract's close-button/date-picker/
// LocationSelector/mobile-scroll items are about actual panels; this has none of those surfaces).
// Capability detection + subscribe/unsubscribe live in ../lib/push-subscribe.js — shared with
// AuthGate.js's new-user notification-consent screen (task #91 follow-on, 2026-11-07).
function DeviceAlertsToggle() {
  // 'checking' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on'
  const [state, setState] = useState('checking');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    detectPushCapability().then(s => { if (live) setState(s); });
    return () => { live = false; };
  }, []);

  const enable = async () => {
    setBusy(true); setErr('');
    const res = await subscribeToPush();
    if (res.ok) setState('on');
    else if (res.reason === 'denied') setState('denied');
    else if (res.reason === 'unconfigured') setErr('Push isn\'t configured yet — ask the admin to finish the device-alerts setup.');
    else setErr(res.error || 'Could not enable device alerts.');
    setBusy(false);
  };

  const disable = async () => {
    setBusy(true); setErr('');
    const res = await unsubscribeFromPush();
    if (res.ok) setState('off'); else setErr(res.error || 'Could not disable device alerts.');
    setBusy(false);
  };

  const row = { padding: '8px 12px', borderBottom: '.5px solid var(--bdr)', fontSize: '10px', color: 'var(--text2)' };
  if (state === 'checking') return null; // avoid a flash of the wrong affordance
  if (state === 'unsupported') return div({ style: row }, 'Device alerts aren\'t supported in this browser.');
  if (state === 'ios-install') return div({ style: row }, IOS_INSTALL_HINT);
  if (state === 'denied') return div({ style: row }, 'Notifications are blocked for this site. Enable them in your browser/site settings to turn on device alerts.');
  return div({ style: row },
    btn({
      onClick: state === 'on' ? disable : enable, disabled: busy,
      style: { fontSize: '10px', fontWeight: 700, color: state === 'on' ? 'var(--amber)' : 'var(--text2)',
        background: 'transparent', border: '.5px solid var(--bdr)', borderRadius: 6, padding: '4px 8px',
        cursor: busy ? 'default' : 'pointer' },
    }, busy ? 'Working…' : (state === 'on' ? '🔔 Device alerts on — tap to disable' : '🔔 Enable device alerts')),
    err && div({ style: { color: '#fca5a5', marginTop: 4 } }, err)
  );
}

// General notification row (2026-10-12) — any row from the new, type-agnostic app_notifications
// table (src/engine/app-notifications.js). Deliberately plain: title/detail/severity dot/time,
// nothing EOM-specific — a future producer's `payload` is carried on the row but not rendered
// here yet (a later pass can special-case a `type` it recognizes without touching this default).
function GenericNotificationRow({ row, onClick, onDismiss }) {
  const unread = !row.read_at;
  return div({
    onClick: () => onClick(row),
    'data-notif-row': row.id,
    style: { padding: '9px 12px', borderBottom: '.5px solid var(--bdr)', cursor: row.link ? 'pointer' : 'default',
      background: unread ? 'rgba(245,188,0,.07)' : 'transparent' },
    onMouseEnter: e => { e.currentTarget.style.background = unread ? 'rgba(245,188,0,.13)' : 'var(--surf2)'; },
    onMouseLeave: e => { e.currentTarget.style.background = unread ? 'rgba(245,188,0,.07)' : 'transparent'; },
  },
    div({ style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: row.detail ? 3 : 0 } },
      // One dot either way, so read and unread titles line up: gold while an ordinary notice is unread, else its severity.
      span({ title: unread ? 'Unread' : row.severity, style: { width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
        background: unread && !['crit', 'warn'].includes(row.severity) ? 'var(--gold)' : (SEVERITY_COLOR[row.severity] || SEVERITY_COLOR.info) } }),
      span({ style: { fontSize: '11px', fontWeight: 700, color: 'var(--text)' } }, noticeHeading(row, sName)),
      span({ style: { fontSize: '9px', color: 'var(--text3)', marginLeft: 'auto', whiteSpace: 'nowrap' } }, timeAgoShort(row.created_at)),
      h(DismissBtn, { onDismiss: () => onDismiss(row) })
    ),
    row.detail && div({ style: { fontSize: '10px', color: 'var(--text3)', lineHeight: 1.4, whiteSpace: 'pre-line' } }, row.detail)
  );
}

function NotificationBell({ onOpenModal, seesPanel, phosphor = false }) {
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  // Dispatch 2026-11-10 (owner-reported, "same thing it did in Inventory Control") -- this
  // dropdown is an absolutely-positioned descendant of the toggle button, which v5.722 moved
  // into the top bar's right-actions row once that row gained overflowX:'auto' (portrait-mode
  // fix, #1802). That's the exact clipping mechanism task #119 diagnosed and fixed in ActionMenu
  // (PanelControls.js): v5.722's overflowY:'visible' pin does not reliably survive the CSS
  // Overflow spec's cross-axis coercion on every engine, so the panel can get clipped into the
  // row's own tiny scroll box instead of overlaying the page. Same fix here: portal the open
  // panel to document.body, positioned from the toggle's own screen coordinates, so it's a
  // sibling of every scrollable ancestor rather than a descendant.
  const toggleRef = useRef(null);
  const [coords, setCoords] = useState(null);

  // Current viewer's own auth id (2026-12-06, Time Off dispatch) -- needed so a row some producer
  // targeted at one specific person (target_user_ids, e.g. Time Off's own request approve/deny)
  // only counts/renders for THAT person, not every signed-in user. Fetched once, self-contained --
  // no prop threading through AppTopbar/App.js needed, same reason several other components in
  // this app call supabase.auth.getUser() directly rather than taking a `me` prop just for this.
  const [myId, setMyId] = useState(null);
  useEffect(() => {
    if (!supabase) return; // e.g. test harnesses that stub supabase out entirely
    let live = true;
    supabase.auth.getUser().then(({ data }) => { if (live) setMyId(data?.user?.id || null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // Simple periodic poll for the unread count while the app is open (dispatch's own bar: "not a
  // real-time push system, just needs to feel current within a minute during an active count
  // day") — not wired to any live-subscription infra. Sums BOTH sources (2026-10-12, general
  // notification framework) so the badge is never silently missing one of them.
  // Override-aware visibility (owner-reported 2026-12-06, "notification bell leak" — a
  // Time-Off-only panel_access_overrides-locked account was seeing company-wide broadcasts in
  // the bell). canSeeEom / canSeeGeneric below are the real fix: the bell used to gate itself
  // ENTIRELY on a single perm('analytics.store') check (blind to panel_access_overrides — a
  // role whose template still grants that permission sailed straight through, overrides or not)
  // and otherwise showed both sources unfiltered. That gate is gone; visibility is now decided
  // per-source/per-row against the actual panel each notification deep-links into, via seesPanel
  // (src/engine/permissions.js's canSeePanel, already override-aware — see App.js's own seesPanel
  // comment). This also fixes the opposite bug the blanket gate had: a role genuinely lacking
  // 'analytics.store' got NO bell at all, not even for its own time_off notifications.
  const canSeeEom = !seesPanel || seesPanel(PANEL_BY_ID['eom-dashboard']);
  // type->panel fallback for the one generic producer with no `link` at all (panel_ownership —
  // see src/lib/supabase.js's buildAppNotification call site). Anything else with neither a link
  // nor a mapped type fails CLOSED (not shown) rather than open — same default canSeePanel itself
  // uses for an unrecognized panel id, and the one that actually closes the leak: the leaked
  // content in the owner's report was exactly a linkless panel_ownership broadcast.
  const GENERIC_TYPE_PANEL = { panel_ownership: 'proj' };
  const canSeeGeneric = (row) => {
    if (!seesPanel) return true;
    const panelId = row.link ? String(row.link).split(':')[0] : GENERIC_TYPE_PANEL[row.type];
    if (!panelId) return false;
    const panel = PANEL_BY_ID[panelId];
    return panel ? seesPanel(panel) : true;
  };

  // The badge's generic-source count must use the SAME row filter as the open dropdown (card 10,
  // 2026-12-15: it read "99+" over a near-empty list because the count never applied
  // canSeeGeneric). Held in a ref so the 60s poll always calls the latest closure (seesPanel can
  // change after a role/override fetch) without re-arming the interval on every render.
  const canSeeGenericRef = useRef(canSeeGeneric);
  canSeeGenericRef.current = canSeeGeneric;
  useEffect(() => {
    let live = true;
    const refresh = () => Promise.all([
      canSeeEom ? countUnreadEomCountNotifications() : Promise.resolve(0),
      countUnreadAppNotifications(myId, { isVisible: r => canSeeGenericRef.current(r) }),
    ]).then(([a, b]) => { if (live) setUnread(a + b); }).catch(() => {});
    refresh();
    const id = setInterval(refresh, NOTIF_POLL_MS);
    return () => { live = false; clearInterval(id); };
    // NOT keyed on `open` (tried, rejected): re-polling when the dropdown closes races the
    // fire-and-forget mark-read write of the row that was just clicked and overwrites the correct,
    // already-decremented badge with the pre-write count. The cost of leaving it out: if seesPanel
    // changes after mount (panel_access_overrides arriving, the View-as sandbox switching role) the
    // badge keeps the old number until the next 60s poll or the next time the dropdown is opened
    // (opening re-derives it from the rows on screen).
  }, [myId, canSeeEom]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    // Two independent sources merged client-side (2026-10-12) — the pre-existing, EOM-specific
    // eom_count_notifications table (untouched, own rich rendering) alongside the new general
    // app_notifications table (src/engine/app-notifications.js) any future feature can post into.
    // `_source` tags each row so onRowClick/onDismiss below route to the right backing table.
    let rawEomLen = 0, rawGenericLen = 0; // pre-filter lengths -- whether a source hit its row cap
    Promise.all([
      canSeeEom
        ? loadEomCountNotifications({ limit: NOTIF_LIST_LIMIT }).then(rows => { rawEomLen = rows.length; return rows.map(r => ({ ...r, _source: 'eom' })); })
        : Promise.resolve([]),
      loadAppNotifications({ limit: NOTIF_LIST_LIMIT, forUserId: myId })
        .then(rows => { rawGenericLen = rows.length; return dedupeNotifications(rows.filter(canSeeGeneric)).map(r => ({ ...r, _source: 'generic' })); }),
    ]).then(([eom, generic]) => {
      if (!live) return;
      const merged = [...eom, ...generic].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      setItems(merged); setLoading(false); setLoadedOnce(true);
      // Card 10 (2026-12-15): the list was capped at 20 rows per source while the badge counted
      // every unread row, so "99+" sat over a 20-row list. The list now reaches NOTIF_LIST_LIMIT
      // rows per source; whenever neither source hit that cap the loaded set IS the complete
      // set, so the badge is re-derived from exactly the unread rows on screen (number == unread
      // items by construction). If a source did hit the cap the list is only a prefix, so the
      // poll's own (filtered) count stays authoritative.
      if (rawEomLen < NOTIF_LIST_LIMIT && rawGenericLen < NOTIF_LIST_LIMIT) setUnread(merged.filter(r => !r.read_at).length);
    }).catch(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [open, myId, canSeeEom]);

  const onRowClick = (row) => {
    if (!row.read_at) {
      const markRead = row._source === 'eom' ? markEomCountNotificationRead : markAppNotificationRead;
      [row.id, ...(row._dupeIds || [])].forEach(id => markRead(id).catch(() => {}));
      setItems(prev => prev.map(r => (r.id === row.id ? { ...r, read_at: new Date().toISOString() } : r)));
      setUnread(u => Math.max(0, u - 1));
    }
    setOpen(false);
    // Deep-link: an EOM row always targets that store's EOM Dashboard Scoreboard entry (rule:
    // reuse the existing view, don't build a second detail surface); a generic row carries its
    // own `link` (or none, for a notification with nowhere to go). 'eom-dashboard:<loc>' matches
    // App.js's 'ranking:' colon-arg convention.
    // Template literal, not string concat with a literal 'eom-dashboard:' prefix -- deliberately
    // avoids panel-registry.test.js's navIds() regex (which scans for onOpenModal('...') call
    // sites), since this is a per-row DYNAMIC id (row.loc), not a fixed nav entry the registry
    // should know about -- same reasoning src/views/at-a-glance.js's 'ranking:t2w' etc. don't
    // apply here (those are a small enumerable set of literal suffixes, this is 27 stores).
    const target = row._source === 'eom' ? `eom-dashboard:${row.loc}` : row.link;
    if (target) onOpenModal && onOpenModal(target);
  };

  // Soft-delete (2026-10-12, owner's "ability to delete notifications" ask) — routes to whichever
  // table the row actually came from; both dismiss functions are the same shape (stamp
  // dismissed_at, exclude from future loads), so this is a one-line dispatch, not two code paths.
  const onDismiss = (row) => {
    const dismiss = row._source === 'eom' ? dismissEomCountNotification : dismissAppNotification;
    [row.id, ...(row._dupeIds || [])].forEach(id => dismiss(id).catch(() => {}));
    setItems(prev => prev.filter(r => r.id !== row.id));
    if (!row.read_at) setUnread(u => Math.max(0, u - 1));
  };

  const toggle = () => {
    if (!open && toggleRef.current) {
      const r = toggleRef.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 6, right: window.innerWidth - r.right });
    }
    setOpen(o => !o);
  };

  // Daybreak topbar pass (2026-12-10): checked against the mockup's own notification-bell spec
  // (Main.dc.html: 38x38, border-radius:10px rounded-SQUARE chip, border:1px solid #e5e5e5) and
  // left as the existing circle. Converting just this one button to a rounded square would break
  // the 2026-12-08 audit's own deliberate result -- this bell, the settings gear and ProfileMenu's
  // avatar toggle were explicitly restyled that day to all match each other as 26x26 circles (see
  // circleToggleStyle() above). Making the bell alone square would trade one small mismatch
  // against an outside mockup for a bigger, more visible one inside this bar's own icon-button
  // family. The badge itself was also checked and left alone: the mockup's is a bare 8px unread
  // DOT with no count; this one renders the real unread number (99+ capped) -- more informative,
  // not less, so collapsing it to a dot to match would be a real information loss for a purely
  // cosmetic gain.
  return div({ style: { position: 'relative', flexShrink: 0 }, 'data-tour': 'bell' },
    btn({ ref: toggleRef, onClick: toggle, title: 'Notifications', 'aria-label': 'Notifications',
      style: circleToggleStyle({ position: 'relative', color: 'var(--text2)', fontSize: '12px' }) },
      // `phosphor` is passed only by the Time Off-only shell (shell-minimal.js) -- the full app's top bar keeps its glyph for now (DayBreak icon pass).
      phosphor ? h(Ph, { name: 'bell', size: 'md' }) : '🔔',
      unread > 0 && span({ style: { position: 'absolute', top: -3, right: -3, background: '#ef4444', color: '#fff',
        borderRadius: 10, fontSize: 8, fontWeight: 700, padding: '1px 4px', minWidth: 14, textAlign: 'center',
        lineHeight: '12px', border: '1px solid var(--surf)' } }, unread > 99 ? '99+' : unread)
    ),
    open && coords && createPortal(
      div(null,
        div({ onClick: () => setOpen(false), style: { position: 'fixed', inset: 0, zIndex: 80 } }),
        div({ style: { position: 'fixed', top: coords.top, right: coords.right, zIndex: 81, width: 320, maxHeight: 440,
          overflowY: 'auto', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8,
          boxShadow: '0 8px 32px rgba(0,0,0,.4)' } },
          div({ style: { padding: '8px 12px', borderBottom: '.5px solid var(--bdr)', fontSize: '10px', fontWeight: 700,
            color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.5px' } }, 'Notifications'),
          h(DeviceAlertsToggle, null),
          loading && !loadedOnce && div({ style: { padding: '18px 12px', textAlign: 'center', fontSize: '11px', color: 'var(--text3)' } }, 'Loading…'),
          !loading && !items.length && div({ style: { padding: '18px 12px', textAlign: 'center', fontSize: '11px', color: 'var(--text3)' } }, 'No notifications yet'),
          items.map(row => h(row._source === 'eom' ? NotificationRow : GenericNotificationRow, { key: row.id, row, onClick: onRowClick, onDismiss }))
        )
      ),
      document.body,
    )
  );
}

// ── Profile menu (top-right avatar) ─────────────────────────────────
// Consolidates account + utility actions that used to crowd the top bar (and were
// unreachable on mobile): identity/role, theme, save session, help, user management,
// Test Kitchen toggle, change password, sign out. Standard SaaS profile-menu pattern.
function ProfileMenu({ userRole, settings, onOpenModal, onSaveSession, onRestoreSession, onOpenAdmin, onToggleBeta, betaMode, onLoadFiles, perm,
                       realUserRole, canViewAsRole, viewAsRole, onChangeViewAsRole, viewAsRoleOptions,
                       viewAsScope, onChangeViewAsScope, viewAsScopeOptions, viewAsScopeLabel,
                       viewAsPeople, viewAsPerson, onChangeViewAsPerson, viewAsNeedsScope,
                       devStripOn, onToggleDevStrip }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  // Dispatch 2026-11-10 -- same root cause and same fix as NotificationBell's own comment just
  // above: this dropdown's position:'absolute' panel gets clipped by the top bar's right-actions
  // row (overflowX:'auto' since v5.722), the exact mechanism task #119 already fixed in
  // ActionMenu. Portal to document.body, positioned from the toggle's own screen coordinates.
  const toggleRef = useRef(null);
  const [coords, setCoords] = useState(null);
  useEffect(() => {
    let live = true;
    try { supabase?.auth?.getUser?.().then(({ data }) => { if (live) setEmail(data?.user?.email || ''); }); } catch { /* no auth */ }
    return () => { live = false; };
  }, []);
  const roleLabel = userRole ? (userRole[0].toUpperCase() + userRole.slice(1)) : 'User';
  const initial = ((email || 'U').trim()[0] || 'U').toUpperCase();
  const item = (icon, label, onClick) => btn({
    onClick: () => { setOpen(false); onClick && onClick(); },
    style: { display:'flex', alignItems:'center', gap:9, width:'100%', textAlign:'left',
      padding:'8px 12px', fontSize:'11px', color:'var(--text)', background:'transparent',
      border:'none', cursor:'pointer', whiteSpace:'nowrap' },
    onMouseEnter:e=>e.currentTarget.style.background='var(--surf2)',
    onMouseLeave:e=>e.currentTarget.style.background='transparent',
  }, span({ style:{ width:15, textAlign:'center', flexShrink:0 } }, icon), label);

  const toggle = () => {
    if (!open && toggleRef.current) {
      const r = toggleRef.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 6, right: window.innerWidth - r.right });
    }
    setOpen(o => !o);
  };

  return div({ style:{ position:'relative', flexShrink:0 } },
    btn({ ref: toggleRef, onClick: toggle, title:'Account',
      style: circleToggleStyle({ color:'var(--amber)', fontSize:'11px', fontWeight:800 }) },
      initial),
    open && coords && createPortal(div(null,
      div({ onClick:()=>setOpen(false), style:{ position:'fixed', inset:0, zIndex:80 } }),
      div({ style:{ position:'fixed', top:coords.top, right:coords.right, zIndex:81, minWidth:212,
        background:'var(--surf2)', border:'.5px solid var(--bdr)', borderRadius:8,
        boxShadow:'0 8px 32px rgba(0,0,0,.4)', overflow:'hidden', padding:'4px 0' } },
        div({ style:{ padding:'10px 12px', borderBottom:'.5px solid var(--bdr)' } },
          div({ style:{ fontSize:'11px', fontWeight:700, color:'var(--text)', overflow:'hidden',
            textOverflow:'ellipsis', maxWidth:186 } }, email || 'Signed in'),
          div({ style:{ fontSize:'9px', color:'var(--text3)', marginTop:2 } },
            'Role: ', span({ style:{ color:'var(--amber)', fontWeight:700 } }, roleLabel),
            viewAsRole && span({ style:{ color:'var(--text3)' } }, ' (viewing as — you are really ' +
              (realUserRole ? realUserRole[0].toUpperCase()+realUserRole.slice(1) : 'Admin') + ')'))
        ),
        // Role-view sandbox (task #97) -- whole-app, READ-ONLY preview (card req-1797516000001). Open to area supervisor and up;
        // the roles listed are strictly below the viewer's own and the stores are the viewer's own (App.js hands in
        // already-filtered options, and re-validates the choice with engine/view-as.js, so this is a convenience, not the gate).
        // Preview a real person (the default, so you see exactly what they see) or a role plus a store.
        canViewAsRole && div({ style:{ padding:'8px 12px', borderBottom:'.5px solid var(--bdr)' } },
          div({ style:{ fontSize:'9px', fontWeight:700, color:'var(--text3)', marginBottom:5,
            textTransform:'uppercase', letterSpacing:'.3px' } }, '👁 View as'),
          onChangeViewAsPerson && (viewAsPeople||[]).length > 0 && h('select', {
            'aria-label': 'View as a person',
            value: viewAsPerson ? viewAsPerson.id : '',
            onChange: e => { const p = (viewAsPeople||[]).find(x => x.id === e.target.value); onChangeViewAsPerson(p || null); },
            style: { width:'100%', fontSize:'10px', padding:'4px 6px', borderRadius:4, marginBottom:6,
              border:'.5px solid var(--bdr)', background:'var(--surf)', color:'var(--text)' },
          },
            h('option', { value:'' }, 'A person…'),
            ...(viewAsPeople||[]).map(p => h('option', { key:p.id, value:p.id }, (p.name || p.email || p.id) + ' — ' + ((viewAsRoleOptions||[]).find(r => r.id === p.role)?.label || p.role))),
          ),
          h('select', {
            'aria-label': 'View as a role',
            value: viewAsPerson ? '' : (viewAsRole || ''),
            onChange: e => onChangeViewAsRole && onChangeViewAsRole(e.target.value || null),
            style: { width:'100%', fontSize:'10px', padding:'4px 6px', borderRadius:4,
              border:'.5px solid var(--bdr)', background:'var(--surf)', color:'var(--text)' },
          },
            h('option', { value:'' }, viewAsPerson ? 'Or a role…' : 'My real role' + (realUserRole ? ' (' + (realUserRole[0].toUpperCase()+realUserRole.slice(1)) + ')' : '')),
            ...(viewAsRoleOptions||[]).filter(r => r.id !== realUserRole).map(r =>
              h('option', { key:r.id, value:r.id }, r.label)),
          ),
          // A store/patch role needs a store/patch: there is no empty choice, so a preview is never "every store".
          // Not shown for a person preview (their own stores are the scope).
          !viewAsPerson && viewAsRole && viewAsScopeOptions && viewAsScopeOptions.length > 0 && div({ style:{ marginTop:7 } },
            h('select', {
              'aria-label': 'View as scope',
              value: Array.isArray(viewAsScope) ? (viewAsScopeOptions[0] && viewAsScopeOptions[0].id) : (viewAsScope || (viewAsScopeOptions[0] && viewAsScopeOptions[0].id)),
              onChange: e => onChangeViewAsScope && onChangeViewAsScope(e.target.value),
              style: { width:'100%', fontSize:'10px', padding:'4px 6px', borderRadius:4,
                border:'.5px solid var(--bdr)', background:'var(--surf)', color:'var(--text)' },
            },
              ...viewAsScopeOptions.map(o => h('option', { key:o.id, value:o.id }, (viewAsScopeLabel ? viewAsScopeLabel + ': ' : '') + o.label)),
            ),
          ),
          viewAsRole && viewAsNeedsScope && div({ style:{ fontSize:'8.5px', color:'var(--red)', marginTop:5, lineHeight:1.4 } },
            'Pick a store to preview -- until then nothing is shown.'),
          viewAsRole && div({ style:{ fontSize:'8.5px', color:'var(--amber)', marginTop:5, lineHeight:1.4 } },
            'Read-only preview: the app shows only what that person or role sees. Nothing you do while previewing is saved.')
        ),
        item(settings.colorMode==='dark'?'☀':'🌙', settings.colorMode==='dark'?'Light mode':'Dark mode', ()=>{
          const next = settings.colorMode==='dark'?'light':'dark';
          document.documentElement.setAttribute('data-mode', next);
        }),
        onLoadFiles && (!perm||perm('data.upload')) && item('↑', 'Load files', onLoadFiles),
        onSaveSession && item('💾', 'Save session to file', onSaveSession),
        onRestoreSession && item('📂', 'Restore session from file', onRestoreSession),
        onOpenModal && item('🧭', 'Workflow guide', ()=>onOpenModal('workflow')),
        onOpenModal && item('?', 'Troubleshooting', ()=>onOpenModal('troubleshoot')),
        onOpenModal && item('📜', 'Terms & Privacy', ()=>onOpenModal('legal')),
        // User management moved into Settings → Users (Notes 54) — still reachable via the ⚙ gear.
        onToggleBeta && item('⚗', betaMode ? 'Show Test Kitchen' : 'Hide Test Kitchen', onToggleBeta),
        // Developer Strip toggle (topbar/status-strip audit, 2026-12-08) -- same admin/owner
        // gate idiom as the "View as role" sandbox just above (`canViewAsRole`), per this
        // dispatch's own instruction not to invent a different gate for the same tier of access.
        canViewAsRole && onToggleDevStrip && item('🛠', devStripOn ? 'Hide Developer Strip' : 'Show Developer Strip', onToggleDevStrip),
        div({ style:{ borderTop:'.5px solid var(--bdr)', margin:'4px 0' } }),
        // Change email (owner ask, 2026-12-09: "allow them to update their preferred email in
        // their personal settings") -- the real logic already existed (src/views/time-off.js's
        // TimeOffProfileScreen) but that screen was never actually mounted anywhere; this is the
        // one real implementation (src/components/AuthGate.js's ChangeEmailBtn), reachable here
        // app-wide, same place/pattern as the password change just below.
        div({ style:{ padding:'2px 8px' } }, h(ChangeEmailBtn, { currentEmail: email, style:{ width:'100%', justifyContent:'flex-start', fontSize:'10px', padding:'6px 6px' } })),
        div({ style:{ padding:'2px 8px' } }, h(ChangePasswordBtn, { style:{ width:'100%', justifyContent:'flex-start', fontSize:'10px', padding:'6px 6px' } })),
        div({ style:{ padding:'2px 8px 6px' } }, h(SignOutBtn, { style:{ width:'100%', justifyContent:'flex-start', fontSize:'10px', padding:'6px 6px' } }))
      )
    ), document.body)
  );
}

// ── App Topbar (slim contextual header) ─────────────────────────────
// ── Supabase-unreachable banner (owner ask, 2026-12-15) ─────────────────────────────────────
// Automatic, role-agnostic ("every signed-in user, every role" -- no perm/role gate anywhere in
// this component), app-wide top-of-shell banner driven by src/lib/connectivity.js's hybrid
// passive+active reachability signal -- see that file's header for the full design and for why
// this is a genuinely different problem from DataErrorBanner just below (that one means "some
// rows are missing"; this one means "we may not be able to reach the backend AT ALL right now,
// so what you're looking at could be stale/incomplete across the board").
// Deliberately NO dismiss button: unlike DataErrorBanner/AnnouncementBanner/UpdateAvailableBanner,
// this is reporting a live, currently-true fact, not a one-time event -- a dismiss that could
// silence it for the REST of a real, ongoing outage would defeat the one thing the owner asked
// for ("so they know... rather than silently trusting it"). It appears and disappears on its own
// as the signal flips, same auto-recovery convention the DAR-pause-era banners already use (no
// stuck-forever state, no stale "still down" message once connectivity is actually back).
// Plain language, no internal jargon ("Supabase"/"503"/"PostgREST" never reach the user-facing
// text) -- matches CLAUDE.md's "say the number and the decision, in restaurant words" voice rule,
// though this particular banner has no number to report, only the one decision that matters:
// don't fully trust what's on screen until this clears.
function SupabaseDownBanner() {
  const down = useSupabaseConnectivity(supabase);
  if (!down) return null;
  return h(AlertBanner, {
    tone: 'crit', label: '⚠ CONNECTION ISSUE',
    title: 'Meridian cannot currently reach the server. This clears on its own once the connection is confirmed back.',
  },
    span({ style: { flex: '1 1 240px', minWidth: 0 } },
      "Can't reach the server right now — the data shown may not be current. This will clear on its own once the connection is back."),
  );
}

// True below the phone/tablet breakpoint AppTopbar already uses (768px, its own `isMb`), live on
// resize/rotation. Shared by the banners that collapse on a phone.
function useIsNarrow(maxPx = 768) {
  const [narrow, setNarrow] = React.useState(() => typeof window !== 'undefined' && window.innerWidth < maxPx);
  React.useEffect(() => {
    const check = () => setNarrow(window.innerWidth < maxPx);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [maxPx]);
  return narrow;
}

// ── Data-load failure banner ─────────────────────────────────────────────────
// Systemic bug class 4 (silent emptiness), the visible half. src/lib/supabase.js records
// every partial page-load failure and dispatches `mf:data-error`; this makes that visible
// instead of leaving it in a console nobody has open.
//
// Measured on production 2026-08-07: 22 page requests returned HTTP 500 and every panel
// rendered anyway, showing understated numbers with no indication anything was missing.
// A wrong number that looks right is worse than a blank one.
//
// Deliberately does NOT block or retry — a short dataset still renders, because recent
// days beat nothing. It just refuses to be quiet about it.
export function DataErrorBanner({ canSeeDevDetail = false }) {
  const [rawErrs, setErrs] = React.useState([]);
  const [dismissed, setDismissed] = React.useState(false);
  React.useEffect(() => {
    const onErr = e => { setErrs(prev => [...prev, e.detail]); setDismissed(false); };
    // Duet third-check card 9: a source that later loads cleanly clears its own entries, so a
    // transient failure stops showing a red bar once the data is actually whole.
    const onClear = e => setErrs(prev => prev.filter(x => x.label !== (e.detail && e.detail.label)));
    window.addEventListener('mf:data-error', onErr);
    window.addEventListener('mf:data-error-clear', onClear);
    return () => { window.removeEventListener('mf:data-error', onErr); window.removeEventListener('mf:data-error-clear', onClear); };
  }, []);
  // Phone layout (card 11, 2026-12-15): on a narrow screen this banner collapses to ONE line
  // (label + ellipsized message + chevron) and expands to the full text on tap -- at 390px the
  // full sentence wrapped to four lines and pushed the whole app down a quarter-screen. Wider
  // than a phone it renders in full, unchanged. Hooks sit above the early return on purpose.
  const narrow = useIsNarrow();
  const [expanded, setExpanded] = React.useState(false);
  if (!rawErrs.length || dismissed) return null;
  const collapsed = narrow && !expanded;
  // Card 10 (2026-12-15): a non-admin never sees the raw table/loader name ("squadle_checklist_
  // records") or the technical `detail` -- redactDataError strips both, in the text AND the hover
  // title. Applied at RENDER time, not when the event arrives: errors fire during startup, possibly
  // before the profile/role has resolved (userRole defaults to 'admin' until it does), and the
  // View-as sandbox can change the role afterwards -- redacting on arrival would bake in whatever
  // the role happened to be at that instant. See src/lib/dev-detail.js.
  // Merged with main's card-9 wording (2026-12-16): the VISIBLE sentence is built from plain-language
  // source names ("checklist", "drive-thru timer") for everyone -- never a table name -- so it
  // reads from rawErrs. Redaction now guards the hover title, the only place the raw table name
  // and technical `detail` still appear.
  const errs = rawErrs.map(x => redactDataError(x, canSeeDevDetail));
  const { fg } = alertTone('crit');
  // Daybreak alert-banner pass (2026-12-13) — solid-fill AlertBanner (PersonBadge.js) replacing
  // the old `rgba(239,68,68,.14)` pastel bar, same move across every banner in this file's
  // "visual family" comment below (owner, live: "anywhere else we are using the faded/pastel
  // look... button up with the crisp and sharp").
  return h(AlertBanner, {
    tone: 'crit', label: '⚠ DATA INCOMPLETE',
    // The hover text keeps the developer detail (table name + page counts) for whoever is debugging;
    // the visible sentence below never shows a table name.
    title: errs.map(x => `${x.label}: ${x.failed}/${x.total} page(s) failed${x.detail ? ' — ' + x.detail : ''}`).join('\n'),
    onClick: narrow ? () => setExpanded(e => !e) : undefined,
  },
    // flex:'1 1 240px'+minWidth:0 — a long source list wraps onto its own line instead of
    // forcing the row (and, before the html/body overflow-x:hidden fix above, the whole page)
    // wider than the viewport (owner-reported 2026-11-15).
    span({
      'data-banner-msg': collapsed ? 'collapsed' : 'full',
      style: collapsed
        ? { flex: '1 1 0', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
        : { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' },
    }, dataIncompleteMessage(rawErrs)),
    narrow && span({ 'aria-hidden': true, style: { flexShrink: 0, fontSize: 10 } }, expanded ? '▴' : '▾'),
    h('button', {
      onClick: e => { e.stopPropagation(); setDismissed(true); },
      style: { marginLeft: 'auto', background: 'none', border: 'none', color: fg, cursor: 'pointer', fontSize: 13, lineHeight: 1 },
      title: 'Dismiss (the failures stay in mfDataErrors())',
    }, '✕')
  );
}

// Role-view sandbox (task #97) — a loud, impossible-to-miss banner whenever a simulated role is
// active, deliberately styled like DataErrorBanner above (same reasoning: a state this easy to
// forget you're in needs to announce itself on every screen, not wait to be noticed in a menu).
function ViewAsBanner({ viewAsRole, viewAsRoleOptions, viewAsScope, viewAsScopeOptions, viewAsPerson, viewAsScopeNames, onExit }) {
  if (!viewAsRole) return null;
  const label = (viewAsRoleOptions || []).find(r => r.id === viewAsRole)?.label || viewAsRole;
  // Owner request 2026-11-08 ("Tag @ would be awesome"): once a specific store/patch has been
  // picked to narrow the simulation (ProfileMenu's own second select), name it right in the
  // banner too, not just in the picker — a visible "@<name>" tag confirming exactly what's being
  // mimicked, not just which role.
  const scopeLabel = Array.isArray(viewAsScope)
    ? ((viewAsScopeNames || []).length === 1 ? viewAsScopeNames[0] : (viewAsScopeNames || []).length + ' stores')
    : viewAsScope ? (viewAsScopeOptions || []).find(o => o.id === viewAsScope)?.label || viewAsScope : null;
  const who = viewAsPerson ? (viewAsPerson.name || viewAsPerson.email || 'a person') + ' (' + label + ')' : label;
  // Daybreak alert-banner pass (2026-12-13) — was `rgba(245,188,0,.14)` on the THEME's own
  // `--amber` (which, per meridian.css's --good-fill/--warn-fill comment, darkens for text/border
  // use in some themes and would fail AA contrast as a fill background) — now the fixed
  // `--warn-fill`/`--on-gold-fill` pair every other warn-tone fill in the app already uses.
  const { fg } = alertTone('warn');
  return h(AlertBanner, { tone: 'warn', label: '👁 VIEWING AS' },
    span({ style: { flex: '1 1 240px', minWidth: 0 } }, who + (scopeLabel ? ' @ ' + scopeLabel : '') + ' — read-only preview: you see only what they see, and nothing you do is saved.'),
    h('button', {
      onClick: onExit,
      style: { marginLeft: 'auto', background: 'none', border: `.5px solid ${fg}`, borderRadius: 4,
        color: fg, cursor: 'pointer', fontSize: 10, fontWeight: 700, padding: '2px 8px', flexShrink: 0 },
    }, 'Exit')
  );
}

// Update-available banner (owner ask, 2026-12-08: "not force updates constantly, but somehow
// users have to update from time to time"). Deliberately dismissible and never auto-reloads --
// src/lib/update-check.js's useUpdateAvailable() does the actual polling; this just renders the
// result, same convention as DataErrorBanner/ViewAsBanner above (a neutral/informational tone,
// not the red DataErrorBanner uses, since this isn't an error).
function UpdateAvailableBanner() {
  const { available, latestBuildId, refresh } = useUpdateAvailable();
  // Tracks WHICH build id was dismissed, not just a boolean -- if a later poll finds a second,
  // even-newer build after this one was dismissed, the banner reappears for that one rather than
  // staying silenced forever.
  const [dismissedBuildId, setDismissedBuildId] = React.useState(null);
  if (!available || latestBuildId === dismissedBuildId) return null;
  // Daybreak alert-banner pass (2026-12-13) — was `rgba(59,130,246,.14)`; now the fixed
  // `--info-fill` tone (meridian.css), AlertBanner's/StatusPill's convention extended to the one
  // tone they didn't previously have a fill token for (neutral/informational, not good/warn/crit).
  const { fg } = alertTone('info');
  return h(AlertBanner, { tone: 'info', label: '⬆ UPDATE AVAILABLE' },
    span({ style: { flex: '1 1 240px', minWidth: 0 } }, 'A newer version of Meridian has shipped. Refresh when convenient to pick it up.'),
    h('button', {
      onClick: refresh,
      style: { background: 'none', border: `.5px solid ${fg}`, borderRadius: 4, color: fg, cursor: 'pointer', fontSize: 10, fontWeight: 700, padding: '2px 8px', flexShrink: 0 },
    }, 'Refresh now'),
    h('button', {
      onClick: () => setDismissedBuildId(latestBuildId),
      style: { background: 'none', border: 'none', color: fg, cursor: 'pointer', fontSize: 13, lineHeight: 1, flexShrink: 0 },
      title: 'Dismiss (you\'ll be asked again next time a newer version is seen)',
    }, '✕')
  );
}

// ── Admin-authored bulletin announcement banner (owner ask 2026-12-10, prompted by a real
// LifeLenz outage -- "a way to send out mass communication... like a bulletin alert", reference
// point: LifeLenz's own MFA notice bar) ─────────────────────────────────────────────────────────
// Deliberately matches the visual family of DataErrorBanner/ViewAsBanner/UpdateAvailableBanner
// above -- same full-width thin row via the shared AlertBanner (PersonBadge.js, converted to
// solid-fill 2026-12-13 -- see that comment just below), just with the tone picked from the
// admin's own severity choice instead of being hardcoded to one state. All the scope/dismissal/
// polling logic
// lives in src/lib/announcements.js (useActiveAnnouncements) -- this component only renders what
// that hook says is currently visible for this viewer and wires its Dismiss button to it.
// Daybreak alert-banner pass (2026-12-13) — tone→label only now; the bg/bdr/fg this map used to
// carry (three hand-copies of the same `rgba(color,.14)` pastel formula) are gone, replaced by
// AlertBanner's own fixed -fill tokens below. `a.severity` ('critical'|'warn'|'info') maps onto
// AlertBanner's tone vocabulary ('crit'|'warn'|'info') — a plain rename, not a new taxonomy.
const ANNOUNCEMENT_TONE = {
  critical: { tone: 'crit', label: '⚠ ALERT' },
  warn:     { tone: 'warn', label: '📣 NOTICE' },
  info:     { tone: 'info', label: '📣 NOTICE' },
};
function AnnouncementBanner({ userRole, accessibleLocs }) {
  const { announcements, dismiss } = useActiveAnnouncements({ role: userRole, accessibleLocs });
  if (!announcements.length) return null;
  // Several can be live at once (e.g. a critical outage notice alongside a routine heads-up) --
  // each renders its own row, in the same newest-first order the admin list uses, so they stack
  // rather than overwrite each other.
  return h(React.Fragment, null, ...announcements.map(a => {
    const meta = ANNOUNCEMENT_TONE[a.severity] || ANNOUNCEMENT_TONE.info;
    const { fg } = alertTone(meta.tone);
    return h(AlertBanner, { key: a.id, tone: meta.tone, label: meta.label },
      span({ style: { flex: '1 1 240px', minWidth: 0 } }, a.message),
      h('button', {
        onClick: () => dismiss(a.id),
        style: { marginLeft: 'auto', background: 'none', border: 'none', color: fg, cursor: 'pointer', fontSize: 13, lineHeight: 1, flexShrink: 0 },
        title: 'Dismiss (a new announcement will still reach you)',
      }, '✕')
    );
  }));
}

// One small stat in the Developer Strip below — label on top, value, optional sub-line.
function DevStripTile({ label, value, sub, color, title }) {
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 1, padding: '2px 12px',
    borderRight: '.5px solid rgba(148,163,184,.25)', minWidth: 0, flexShrink: 0 }, title },
    span({ style: { fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px',
      color: 'rgba(148,163,184,.85)', whiteSpace: 'nowrap' } }, label),
    span({ style: { fontSize: 11, fontWeight: 700, color: color || '#cbd5e1', whiteSpace: 'nowrap' } }, value),
    sub ? span({ style: { fontSize: 8, color: 'rgba(148,163,184,.65)', whiteSpace: 'nowrap' } }, sub) : null
  );
}

// ── Developer Strip (topbar/status-strip audit, 2026-12-08, owner-approved live) ────────────
// A collapsible, admin/owner-only diagnostic row — toggled from ProfileMenu, persisted per
// device (App.js's `devStripOn`, localStorage key `mf_dev_strip_v1`, same "convenience, not
// data" tier as `betaMode`). Visually matches the banner family it renders alongside
// (DataErrorBanner/ViewAsBanner/UpdateAvailableBanner above) — same full-width thin row, same
// mono font, same neutral-slate tone — rather than a fourth visual language, just laid out as a
// row of small tiles instead of one line of prose.
//
// Every tile below is built from data this app already has — nothing speculative, per this
// dispatch's own instruction:
//  - Version — trivial, `window.__MERIDIAN_VERSION__`.
//  - Supabase — generalizes management.js's DevDashboard.checkSupabase (same fetch-the-REST-
//    root technique; see lib/supabase.js's checkSupabaseConnectivity), pointed at this app's
//    real configured env vars instead of that panel's own optional, localStorage-only dev links.
//  - Data stream / Session cache — the topbar's old "LIVE" pill + session-age chip, MOVED IN
//    as-is (same render, same onClearSession action), not rebuilt. ⚠ Real access change: every
//    role used to see this in the topbar; now only admin/owner, inside this Strip, can — see
//    memory/finding-topbar-implementation-2026-12-08.md for the explicit call-out.
//  - Last sign-in — generalizes loadTimeOffLastLogins()'s CALL SITE, not the Edge Function
//    (already gates on admin/owner OR time_off_admins — any admin/owner who can see this Strip
//    already passes it). Shows the single most recent sign-in across every user, not a per-
//    person roster (the function returns per-profile-id timestamps with no name attached, and
//    building a names roster here would be real scope creep for a first tile). Labeled "Last
//    sign-in," never "active now" — this app has no live-presence tracking.
//  - Startup load — promotes src/utils/load-trace.js's console-only "wall clock to quiet"
//    number; that tracer is UNCHANGED (still off unless `?trace=1` has been used on this
//    browser) — this is a small lift on an existing measurement, not new instrumentation.
//    Thresholds (this dispatch's own call, recorded in the finding doc): green ≤5s, yellow
//    ≤15s, red >15s — the original problem this tracer exists for was "2-3 minutes," so
//    anything under 5s is good, double-digit seconds is a warning, and anything approaching the
//    original complaint is red.
//  - Manual upload — the sidebar footer's old store/row count, relocated with an HONEST
//    relabel: it was always `ds.laborRows` (the legacy manual-upload table), never live cloud
//    data, and the old "N stores · MK rows" text never said so.
// Explicitly deferred (per this dispatch's instructions, not built here): error/crash rate (a
// separate dispatch is building crash reporting this same session — wire it in once that
// lands) and any "active users right now" concept (not a real signal today).
function DeveloperStrip({ ds, sessionBanner, onClearSession }) {
  const [sb, setSb] = useState({ status: 'checking', message: '' });
  useEffect(() => {
    let live = true;
    checkSupabaseConnectivity().then(r => { if (live) setSb({ status: r.ok ? 'ok' : 'error', message: r.message }); });
    return () => { live = false; };
  }, []);

  const [lastSignIn, setLastSignIn] = useState({ loading: true, iso: null, error: false });
  useEffect(() => {
    let live = true;
    loadTimeOffLastLogins().then(map => {
      if (!live) return;
      const times = Object.values(map || {}).filter(Boolean).map(t => new Date(t).getTime()).filter(n => !isNaN(n));
      setLastSignIn({ loading: false, iso: times.length ? new Date(Math.max(...times)).toISOString() : null, error: false });
    }).catch(() => { if (live) setLastSignIn({ loading: false, iso: null, error: true }); });
    return () => { live = false; };
  }, []);

  const [trace, setTrace] = useState(() => getQuietSummary());
  useEffect(() => {
    const unsub = onQuietTrace(s => setTrace(s));
    // Covers the common case where "quiet" already fired before this tile ever mounted (it
    // fires ~3s after the last Supabase request — almost always well before a human opens this
    // toggle) without needing a push from load-trace.js for every poll.
    const id = setInterval(() => setTrace(getQuietSummary()), 4000);
    return () => { unsub(); clearInterval(id); };
  }, []);

  const sbColor = sb.status === 'ok' ? '#34d399' : sb.status === 'error' ? '#f87171' : '#94a3b8';
  const traceColor = classifyLoadHealth(trace ? trace.wall : null).color;

  const manualStores = ds && ds.storeIds ? activeStoreLocs(ds.storeIds).length : null;
  const manualRows = ds && ds.laborRows && ds.laborRows.length > 0 ? Math.floor(ds.laborRows.length / 1000) + 'K' : '0';

  const sessionTile = (() => {
    const ageDays = sessionBanner?.savedAt
      ? Math.floor((Date.now() - new Date(sessionBanner.savedAt)) / 86400000)
      : ds?.loaded ? 0 : null;
    if (ageDays === null && !ds?.loaded) return null;
    const col = ageDays === 0 ? '#34d399' : ageDays <= 3 ? 'var(--warn)' : '#f87171';
    const label = ageDays === 0 ? 'Auto-saved today' : ageDays === 1 ? '1d old' : ageDays + 'd old';
    return div({
      onClick: onClearSession, style: { cursor: 'pointer' },
      title: (ageDays > 3 ? 'Session data may be stale — ' : 'Session data is current — ') + 'click to clear the auto-saved session',
    }, h(DevStripTile, { label: 'Session cache', value: label, color: col }));
  })();

  return div({
    style: {
      display: 'flex', alignItems: 'stretch', flexWrap: 'wrap', padding: '3px 12px',
      background: 'rgba(100,116,139,.14)', borderBottom: '.5px solid rgba(100,116,139,.4)',
      fontSize: 11, color: '#cbd5e1', fontFamily: 'var(--mono)',
    },
  },
    span({ style: { fontWeight: 700, flexShrink: 0, alignSelf: 'center', marginRight: 10,
      color: '#94a3b8', letterSpacing: '.3px' } }, '🛠 DEV'),
    h(DevStripTile, { label: 'Version', value: 'v' + (typeof window !== 'undefined' && window.__MERIDIAN_VERSION__ || '—') }),
    h(DevStripTile, {
      label: 'Supabase',
      value: sb.status === 'checking' ? 'checking…' : (sb.status === 'ok' ? 'reachable' : 'unreachable'),
      color: sbColor, title: sb.message,
    }),
    ds && ds.loaded && h(DevStripTile, { label: 'Data stream', value: 'LIVE', color: '#34d399' }),
    sessionTile,
    h(DevStripTile, {
      label: 'Last sign-in',
      value: lastSignIn.loading ? '…' : lastSignIn.error ? 'n/a' : (lastSignIn.iso ? timeAgoShort(lastSignIn.iso) : 'none recorded'),
      title: 'Most recent sign-in across every user — never "active now"; this app has no live-presence tracking.',
    }),
    h(DevStripTile, {
      label: 'Startup load',
      value: trace ? (trace.wall >= 1000 ? (trace.wall / 1000).toFixed(1) + 's' : trace.wall + 'ms') : (isLoadTraceEnabled() ? 'measuring…' : 'off'),
      color: traceColor,
      title: trace
        ? trace.n + ' Supabase requests · ' + trace.busy + 'ms in-flight · ' + trace.idle + 'ms idle · thresholds: ≤5s green / ≤15s yellow / >15s red'
        : 'Add ?trace=1 to the URL once on this device to start measuring its startup waterfall',
    }),
    h(DevStripTile, {
      label: 'Manual upload',
      value: manualStores != null ? manualStores + ' stores, ' + manualRows + ' rows' : 'no data',
      title: 'labor_rows — the legacy manual-upload table, never live cloud data (relabeled from the sidebar footer, 2026-12-08).',
    }),
  );
}

function AppTopbar({view, routePanel, selStore, stores, ds, settings, dateRange, onDateChange, locScope, onScopeChange,
                    onOpenModal, onLoadFiles, onSaveSession, onRestoreSession, loadMsg, setView,
                    sessionBanner, onClearSession, userRole, onOpenAdmin, perm, seesPanel,
                    betaMode, onToggleBeta, devStripOn, onToggleDevStrip, accessibleLocs,
                    realUserRole, canViewAsRole, viewAsRole, onChangeViewAsRole, viewAsRoleOptions,
                    viewAsScope, onChangeViewAsScope, viewAsScopeOptions, viewAsScopeLabel,
                    viewAsPeople, viewAsPerson, onChangeViewAsPerson, viewAsNeedsScope, viewAsScopeNames, canSeeDevDetail=false}) {
  const today = new Date();
  const [isMb, setIsMb] = React.useState(()=>window.innerWidth<768);
  React.useEffect(()=>{
    const check=()=>setIsMb(window.innerWidth<768);
    window.addEventListener('resize',check);
    return ()=>window.removeEventListener('resize',check);
  },[]);

  // Load-status toast (owner report, 2026-12-12: unwanted vertical scroll on the top bar
  // whenever this toast appeared) -- same root cause and same established fix as
  // NotificationBell's/ProfileMenu's own dropdowns just below (task #119's ActionMenu fix):
  // the right-actions row is overflowX:'auto', and per the CSS Overflow spec, a non-'visible'
  // value on one axis forces the OTHER axis's 'visible' to compute as 'auto' too, regardless of
  // what's explicitly declared -- the row's own overflowY:'visible' pin doesn't survive that
  // coercion. This toast used to render via position:'absolute' nested INSIDE that row, so the
  // moment it appeared (taller than the row's own box) the row grew an internal vertical
  // scrollbar to reveal it, instead of the toast overlaying below the bar as intended. Portal to
  // document.body, positioned from the anchor's own screen coordinates, same as every other
  // absolutely-positioned overlay in this bar.
  const loadMsgAnchorRef = React.useRef(null);
  const [loadMsgCoords, setLoadMsgCoords] = React.useState(null);
  // useLayoutEffect, not useEffect -- computed synchronously before paint (and before act()
  // returns in tests), so the toast never flashes unpositioned for a frame the way a passive
  // effect could.
  React.useLayoutEffect(() => {
    if (!loadMsg || !loadMsgAnchorRef.current) { setLoadMsgCoords(null); return; }
    const r = loadMsgAnchorRef.current.getBoundingClientRect();
    setLoadMsgCoords({ top: r.bottom + 4, right: window.innerWidth - r.right });
  }, [loadMsg]);

  // View title
  const viewTitle = view==='command'?'Home':
    view==='district'?'District Overview':
    view==='org'?'Org Structure':
    view==='store'&&selStore?sName(selStore)||'Store Detail':
    'Meridian';

  // Week label for projection context
  const wStart = React.useMemo(()=>{
    // Was `(wsd - getDay() + 7) % 7`, which is the FORWARD distance — subtracting it
    // landed on the wrong week on every day except the week-start day itself. Verified
    // 2026-08-08: Friday 08/07 with a Wednesday start returned 08/02 instead of 08/05.
    // weekStartOf() is now the single implementation; do not hand-roll this again.
    return weekStartOf(new Date(), settings.weekStartDay != null ? settings.weekStartDay : 3);
  },[settings.weekStartDay]);

  return h(React.Fragment, null,
    h(SupabaseDownBanner),
    h(DataErrorBanner, { canSeeDevDetail }),
    h(AnnouncementBanner, { userRole, accessibleLocs }),
    h(UpdateAvailableBanner),
    canViewAsRole && h(ViewAsBanner, { viewAsRole, viewAsRoleOptions, viewAsScope, viewAsScopeOptions, viewAsPerson, viewAsScopeNames, onExit: () => onChangeViewAsRole && onChangeViewAsRole(null) }),
    // Developer Strip (topbar/status-strip audit, 2026-12-08) -- admin/owner-only, so gated on
    // BOTH canViewAsRole (the same admin/owner idiom ProfileMenu's own "View as role" sandbox
    // already uses) and the per-device toggle, never the toggle alone -- a stale localStorage
    // value from a prior admin session on a shared device must never show this to a lesser role.
    canViewAsRole && devStripOn && h(DeveloperStrip, { ds, sessionBanner, onClearSession }),
    // Phone layout (card 11, 2026-12-15): at <768px the bar WRAPS to two rows instead of running
    // one 44px row past the screen edge. Measured at 390px: hamburger + SAGE + Log + All/OK/FL +
    // date picker + bell + settings + account = ~520px of buttons, so the account circle ("F")
    // sat at x=487-513 inside the right group's own horizontal scroll -- present in the DOM, off
    // the screen, and the one control every user needs to sign out. Row 1 is identity/navigation
    // (hamburger, title, bell, settings, account -- always pinned, always fully visible); row 2 is
    // the working controls (SAGE, Log, scope pills, date range), which wrap further rather than
    // scroll. Desktop/tablet (>=768px) is byte-identical to before: one 44px row.
    div({'data-app-topbar':true,style:{...(isMb?{minHeight:44,flexWrap:'wrap',rowGap:2,padding:'3px 8px'}:{height:44,padding:'0 8px'}),
    background:'var(--surf)',borderBottom:'.5px solid var(--bdr)',
    display:'flex',alignItems:'center',gap:isMb?4:12,flexShrink:0}},

    // Hamburger (mobile only)
    isMb&&btn({className:'btn btn-sm',style:{fontSize:'16px',padding:'3px 9px',flexShrink:0},
      onClick:()=>window.dispatchEvent(new CustomEvent('mf:toggleNav'))},'☰'),

    // Left: title + period
    // Daybreak topbar pass (2026-12-10): checked against `Eyebrow`+`PageTitle` and the AAG hero
    // title's own precedent, left as plain text. Both are a two-line shape (small uppercase
    // context line over a large bold title); this is one line in a 44px bar sharing its row with
    // the week label and every right-side action -- going two-line here would either double the
    // bar's height (room none of its siblings have) or force the title down to illegibly small to
    // stay one line, for a label that already reads clearly as-is. Same reasoning the AAG 2nd
    // pass recorded for not forcing PageTitle onto a shape that doesn't fit it.
    div({'data-topbar-title':true,style:{display:'flex',alignItems:'center',gap:10,flex:1,minWidth:0,...(isMb?{order:1}:{})}},
      div({style:{fontSize:'13px',fontWeight:700,color:'var(--amber)',
        whiteSpace:'nowrap',letterSpacing:'-.2px',overflow:'hidden',textOverflow:'ellipsis'}},viewTitle),
      !isMb&&div({style:{display:'flex',alignItems:'center',gap:4,fontSize:'10px',color:'var(--text3)'}},'·'),
      !isMb&&div({style:{fontSize:'10px',color:'var(--text3)',fontFamily:'var(--mono)',
        whiteSpace:'nowrap'}},
        'Week of '+wStart.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
      ),
      // Data health badge (card req-1797373938001): is today's data checked? Every role sees it.
      h(DataHealthBadge,{ds,role:userRole,onNav:id=>onOpenModal&&onOpenModal(id)})
      // "LIVE" pill + session-cache age indicator RELOCATED into the admin/owner-only
      // Developer Strip above (topbar/status-strip audit, 2026-12-08) -- see DeveloperStrip's
      // own header comment for the real access-change note this carries for non-admin users.
      // Every role keeps the simpler "Data loaded" dot + version in the sidebar footer.
    ),

    // Right: actions
    // Owner-reported 2026-11-10 (portrait phone): couldn't reach the rightmost icon (ProfileMenu).
    // flexShrink:0 told this whole group to never give up width, and the outer bar (line ~1091)
    // has no overflowX of its own -- so on a narrow viewport the combined width of Search/SAGE/
    // Log/scope pills/DatePicker/bell/settings/profile simply ran past the right edge with
    // nothing to scroll it into view. Same root cause and same established fix as the hub tab
    // bars (PanelChrome.js's Inventory Control pilot): minWidth:0 lets this item shrink below its
    // content width instead of refusing to, and overflowX:'auto' makes the excess scrollable
    // instead of clipped. overflowY:'visible' is pinned explicitly -- NotificationBell's and
    // ProfileMenu's own dropdowns are descendants of this div and render via position:'absolute',
    // and setting only overflowX without it would silently compute the Y axis as 'auto' too (the
    // same regression #1596 fixed for PanelChrome's band 3), clipping those dropdowns into a tiny
    // box instead of letting them overlay the page below the bar.
    // On a phone this wrapper dissolves (display:contents) and its two child groups become flex
    // items of the wrapping bar above -- the account group on row 1 (order 2), the working
    // controls on row 2 (order 3, full width). Off a phone it is the same scrollable flex row it
    // always was and both groups dissolve into it, so every existing selector/ordering holds.
    div({style:isMb?{display:'contents'}:{display:'flex',alignItems:'center',gap:2,minWidth:0,overflowX:'auto',overflowY:'visible',WebkitOverflowScrolling:'touch'}},
    div({'data-topbar-group':'controls',style:isMb?{order:3,flex:'1 1 100%',display:'flex',alignItems:'center',flexWrap:'wrap',gap:4,minWidth:0}:{display:'contents'}},
      // Standalone "🔍 Search" topbar button RETIRED (topbar/status-strip audit, 2026-12-08) --
      // Ctrl/⌘K (AppSidebar's own global keydown listener, unaffected by this removal) is now
      // the SOLE remaining trigger for the command palette. The one real gap this creates: with
      // the sidebar collapsed to its icon-only rail or fully hidden (hamburger-only), there is no
      // longer any VISIBLE affordance to open search without knowing the shortcut -- the inline
      // sidebar search box is also unavailable in both of those states (navSearchBox returns
      // null when navCollapsed). Documented here and in this dispatch's finding doc rather than
      // silently dropped.
      // SAGE quick-access — persistent so it's always one tap away, regardless of view. Gated
      // (same audit) -- SAGE is now admin/owner only (perm 'analytics.sageBeta',
      // panel-registry.js); hide the button entirely rather than leave a dead one a denied role
      // could still click. seesPanel omitted (e.g. a test harness that doesn't pass it) fails
      // OPEN, the same convention NotificationBell's own canSeeEom already uses above.
      (!seesPanel||seesPanel(PANEL_BY_ID['sage']))&&btn({className:'btn btn-sm',
        style:{fontSize:'9px',color:'#a78bfa',borderColor:'rgba(167,139,250,.35)',
          background:'rgba(167,139,250,.08)',marginRight:4,fontWeight:700},
        title:'Open SAGE — AI analytics advisor',
        onClick:()=>onOpenModal&&onOpenModal('sage')},isMb?'🧠':'🧠 SAGE'),
      // Quick-Capture Phase 1 (memory/plan-overnight-notes-72-2026-11-06.md §1, task #101) —
      // same "always reachable, one tap away" placement as SAGE above, not buried in a store tab.
      // Gated the same way (same audit) -- NOT a new restriction (perm stays null, every
      // signed-in role keeps access); this button used to bypass the systemwide kill switch
      // entirely (an admin disabling 'quick-capture' in Panel Manager's Core panels list still
      // left this button live and working). seesPanel(...) already composes that check.
      (!seesPanel||seesPanel(PANEL_BY_ID['quick-capture']))&&btn({className:'btn btn-sm',
        style:{fontSize:'9px',color:'var(--amber,var(--gold))',borderColor:'rgba(245,188,0,.4)',
          background:'rgba(245,188,0,.08)',marginRight:4,fontWeight:700},
        title:'Log something — a call-out, outage, local event, anything worth recording',
        onClick:()=>onOpenModal&&onOpenModal('quick-capture')},isMb?'‼':'‼ Log something'),
      // Standalone "📋 Pre-Brief" topbar shortcut RETIRED (same audit) -- PreForecastBrief
      // itself (src/features/projections.js) and its embedded "📋 Brief & Refresh" button
      // inside Projections are UNCHANGED and remain the real, load-bearing way to run it; this
      // was only the standalone shortcut's own button + its now-deleted modal plumbing (see
      // panel-registry.js's comment on the retired 'proj-brief' id).
      // Scope filter — OK / FL / All (now visible on mobile too — Notes 24 #1). 'data-tour'
      // hook for OnboardingTour.js (task #107) — a persistent topbar control, present regardless
      // of which panel is open, unlike the panel-embedded LocationSelector.
      // Daybreak topbar pass (2026-12-10): converted from 3 independently-bordered, per-button
      // amber-tint pills to `CapsuleToggle` (src/components/PersonBadge.js) — a genuine match,
      // not a forced one. The mockup's own segmented toggle (Main.dc.html's Desktop/Mobile
      // switch, Admin.dc.html's Employee/Admin switch) is this exact shape: one `var(--surf2)`
      // outer capsule, no individual button borders, a solid-filled active option — read
      // directly off both mockup files before converting, not assumed from one. `CapsuleToggle`
      // already exists (Time Off's Report-tier/view-mode toggles) and already maps that spec onto
      // this app's own tokens (`var(--surf2)`/`var(--text)`/`var(--surf)`), so this reuses it
      // rather than inventing a second copy. The wrapping div (data-tour hook, margin) is kept
      // exactly as before; only the pill markup inside it changed.
      div({style:{marginRight:isMb?0:4,flexShrink:0},'data-tour':'scope-filter'},
        h(CapsuleToggle,{
          options:[{id:'all',label:'All'},{id:'ok',label:'OK'},{id:'fl',label:'FL'}],
          value:locScope,
          onChange:s=>onScopeChange&&onScopeChange(s),
        })
      ),
      // Date range picker — owner audit (2026-12-14): this comment used to claim it "controls
      // all views," which was never true and is exactly the confusion the owner flagged ("if I
      // set a date range on that selector, does it affect what I'm actually looking at... I
      // think it could cause confusion with users thinking they're actually updating the data
      // they're looking at"). Measured against every real consumer in App.js: only At A Glance
      // (view==='command'), Store Dashboard + its Forecast Audit modal (view==='store'), and
      // Needs Attention (routePanel==='attention') actually read `dateRange` — District View and
      // Leaderboards were both PASSED it with neither ever reading it (dead props, now removed at
      // their own call sites in App.js; see those comments). Every other panel (Daily Brief,
      // Analytics, Labor Tools, Projections, Signals, FOB/Food Cost, Visit Readiness, Time Off,
      // Calendar Manager, every Reports Hub sub-report, etc.) has always had its own independent
      // date control, untouched by this one. Rather than wire this into dozens of unrelated
      // panels' already-correct local date logic, the fix is this gate: the picker's own
      // presence is now the signal -- showing only where it is actually live, hidden everywhere
      // else, so a visible picker always means "this changes what you're looking at."
      (view==='command'||view==='store'||routePanel==='attention')&&h(DatePicker,{value:dateRange,onChange:onDateChange}),
      // Load-status toast (the Load button itself now lives in the profile menu — Notes 27 #8).
      // Portaled to document.body (see loadMsgAnchorRef/loadMsgCoords above) -- a plain nested
      // position:'absolute' div here got clipped into the right-actions row's own vertical
      // scrollbar instead of overlaying below the bar.
      div({ ref: loadMsgAnchorRef, style: { width: 0, height: 0 } }),
      loadMsg&&loadMsgCoords&&createPortal(
        div({style:{position:'fixed',top:loadMsgCoords.top,right:loadMsgCoords.right,
          background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:'var(--r)',
          padding:'4px 8px',fontSize:'9px',color:'var(--text2)',whiteSpace:'nowrap',
          zIndex:90}},loadMsg),
        document.body,
      ),
    ),
    div({'data-topbar-group':'account',style:isMb?{order:2,display:'flex',alignItems:'center',gap:2,flexShrink:0}:{display:'contents'}},
      // Count-completion notification bell (dispatch #209) — glanceable from anywhere, same
      // "persistent, always one tap away" placement as SAGE above (Pre-Brief, formerly
      // mentioned here too, was retired in the 2026-12-08 topbar audit).
      h(NotificationBell, {onOpenModal, seesPanel}),
      // Settings stays in the bar (frequent, one tap); everything else moved into the profile
      // menu. Restyled (topbar/status-strip audit, 2026-12-08) to match NotificationBell's/
      // ProfileMenu's own 26x26 circular toggle exactly, instead of the generic '.btn.btn-sm'
      // rectangular button it had before -- the gear's glyph is sized a touch larger than the
      // bell's (15px vs the bell's 12px) at the same box size, since '⚙' reads visually lighter
      // than '🔔' and needs the extra size to look equally weighted next to it.
      // My Settings (2026-12-10 split) -- every role, no perm gate: personal name/theme/access/
      // Terms, the counterpart to the org-wide ⚙ gear just below which stays settings.view-gated.
      btn({
        title:'My Settings',
        style:circleToggleStyle({color:'var(--text2)',fontSize:'13px'}),
        onClick:()=>onOpenModal('user-settings')},'👤'),
      (!perm||perm('settings.view'))&&btn({
        title:'Organization Settings',
        style:circleToggleStyle({color:'var(--text2)',fontSize:'15px'}),
        onClick:()=>onOpenModal('settings')},'⚙'),
      // Profile menu — consolidates Load, theme, save/restore session, help, user mgmt, Test
      // Kitchen, change password, sign out (previously crowded the top bar / unreachable on mobile)
      h(ProfileMenu, {userRole, settings, onOpenModal, onSaveSession, onRestoreSession, onOpenAdmin, onToggleBeta, betaMode, onLoadFiles, perm,
        realUserRole, canViewAsRole, viewAsRole, onChangeViewAsRole, viewAsRoleOptions,
        viewAsScope, onChangeViewAsScope, viewAsScopeOptions, viewAsScopeLabel,
        viewAsPeople, viewAsPerson, onChangeViewAsPerson, viewAsNeedsScope,
        devStripOn, onToggleDevStrip})
    )
    )
  ));
}

export { DatePicker, AppSidebar, AppTopbar, NotificationBell, NotificationRow, ViewAsBanner };
