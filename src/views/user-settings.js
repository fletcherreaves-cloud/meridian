// @ts-nocheck
// User Settings — personal, per-account scope (owner request, 2026-12-10): split out of the
// single ⚙ Settings panel ("explore creating 2 separate and distinct settings panels, one a
// user settings and the other organizational settings... Users will be limited in scope and
// should include their personal data"). Deliberately has NO permission gate — unlike
// management.js's Settings ('settings.view', false for Manager/GM/SM-AM-DM per
// src/engine/permissions.js), every signed-in role must be able to set their own display name,
// pick a theme, see their own access scope, and read the Terms of Use they're bound by. That
// last point already has its own standing rule (App.js's modal==='legal' comment: "every
// account holder is bound by these terms, so every role must be able to read them").
//
// Storage note (left as a known follow-up, not silently papered over): Identity/Appearance
// below still write through the SAME onUpdate/settings object Organizational Settings uses,
// which is cloud-persisted to Supabase org_config('app_settings') — a single shared row with no
// per-user column (App.js's saveSettings -> pushConfigToSupabase). That means userName/theme/
// colorMode/navStyle/defaultLandingPanel are, today, shared across every signed-in user, same as
// before this split. This panel fixes WHO CAN REACH the editor (every role, not just
// settings.view holders) and WHERE each field lives in the UI; it does not yet re-plumb these
// specific fields to per-user storage (user_settings, keyed by (user_id,key), same pattern
// App.js already uses for ae_params/model_assignments/dialed_in/recurring_rules) -- that's the
// right next step once a second real operator is actually sharing an org (today it's Fletcher
// alone), flagged here rather than left undiscoverable.
import * as React from 'react';
import { logAppAccess } from '../lib/supabase.js';
import { usePanelViewSession } from '../lib/panel-tracking.js';
import { DEFAULT_ROLES, getRoleById } from '../engine/permissions.js';
import { ModalShell, Z } from '../components/ModalShell.js';
import { STORE_NAMES, sName } from '../constants.js';
import { PANELS } from '../app/panel-registry.js';

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const inp=(p,...c)=>h('input',p,...c);
const sel=(p,...c)=>h('select',p,...c);
const opt=(p,...c)=>h('option',p,...c);
const { useState, useEffect } = React;

function UserSettingsPanel({settings, onUpdate, onClose, userRole, accessibleLocs, onOpenRoleExplainer, onOpenLegal}) {
  const S=settings;
  const [activeSection, setActiveSection] = useState('identity');

  useEffect(() => { logAppAccess('panel_view', 'user-settings').catch(() => {}); }, []);
  usePanelViewSession('user-settings');

  const set=(path,val)=>{const keys=path.split('.');const next=JSON.parse(JSON.stringify(S));let cur=next;keys.slice(0,-1).forEach(k=>{if(!cur[k])cur[k]={};cur=cur[k];});cur[keys[keys.length-1]]=val;onUpdate(next);};

  return h(ModalShell,{
    title:'👤 My Settings', onClose, maxWidth:600, zIndex:Z.modal,
    justify:'flex-start', bodyStyle:{padding:0,display:'flex',overflow:'hidden'},
  },
    // ── Sidebar menu
    div({style:{width:120,flexShrink:0,borderRight:'.5px solid var(--bdr)',
      background:'var(--surf2)',padding:'8px 0',overflowY:'auto'}},
      ...[['identity','👤 Identity'],['appearance','🎨 Theme'],['ai','🤖 AI']]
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

      activeSection==='identity'&&div({className:'set-sec'},
        div({className:'set-sec-t'},'Identity'),
        div({className:'set-row'},div({className:'set-lbl'},'Your Name'),inp({className:'set-inp',defaultValue:S.userName||'',onBlur:e=>set('userName',e.target.value),placeholder:'e.g. Fletcher',title:'Used in the At a Glance welcome greeting'})),
        div({className:'set-note'},'How you’d like to be greeted and shown around the app. Does not change your role or what you can see.'),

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
            : 'No store restriction is set on your account — you see every store this role’s permissions allow.'),
          onOpenRoleExplainer&&div({style:{marginTop:10}},
            btn({className:'btn btn-sm',style:{fontWeight:600,padding:'6px 14px'},
              onClick:()=>{ onClose&&onClose(); onOpenRoleExplainer(); }
            },'🧭 What You Can Do'))
        ),

        div({style:{marginTop:18,paddingTop:14,borderTop:'1px solid var(--bdr)'}},
          div({style:{fontSize:'10px',fontWeight:700,letterSpacing:'.1em',textTransform:'uppercase',color:'var(--text2)',marginBottom:8}},'Data Policy & Terms'),
          div({className:'set-note',style:{lineHeight:1.7}},
            h('strong',{style:{color:'var(--text)'}},'Data Notice: '),
            'This tool processes McDonald\'s operational data (sales, labor, food cost, customer satisfaction). ' +
            'Data is stored in Supabase (PostgreSQL) and accessed only by authorized users. ' +
            'No data is shared with third parties. For questions, contact fletcher.reaves@mcreaves.com.'
          ),
          onOpenLegal&&div({style:{marginTop:10}},
            btn({className:'btn btn-sm',style:{fontWeight:600,padding:'6px 14px'},
              onClick:()=>{ onClose&&onClose(); onOpenLegal(); }
            },'📜 Terms of Use & Privacy Policy'))
        )
      ),

      activeSection==='appearance'&&div({className:'set-sec'},
        div({className:'set-sec-t'},'🎨 Appearance'),
        div({className:'set-note'},'Choose a color theme and display mode. Each theme reflects a different visual identity — all data and functionality are identical across themes.'),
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

      activeSection==='ai'&&div({className:'set-sec'},
        div({className:'set-sec-t'},'🤖 AI & Integrations'),
        div({className:'set-note'},'Anthropic API key enables AI Lookup in Backtest and Anomaly panels. Stored locally in your browser only — never shared with other users or synced to the cloud.'),
        div({className:'set-row'},
          div({className:'set-lbl'},'Anthropic API Key',h('a',{href:'https://console.anthropic.com',target:'_blank',style:{fontSize:'9px',color:'#818cf8',marginLeft:6}},'Get key →')),
          inp({className:'set-inp',type:'password',defaultValue:(()=>{try{return localStorage.getItem('mf_anthropic_key')||'';}catch{return '';}})(),placeholder:'sk-ant-…',onBlur:e=>{try{if(e.target.value.trim())localStorage.setItem('mf_anthropic_key',e.target.value.trim());else localStorage.removeItem('mf_anthropic_key');}catch{}},style:{fontFamily:'var(--mono)',fontSize:'11px'}})
        )
      )
    )
  );
}

export { UserSettingsPanel };
