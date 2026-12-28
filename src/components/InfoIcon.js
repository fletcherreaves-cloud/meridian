// @ts-nocheck
// InfoIcon + KnowledgeBasePanel shells (v6.243). These used to live in engine/forecast.js next to the
// ~120 KB-gz KB_ARTICLES text, which put the whole Knowledge Base in the eager startup payload. The
// shells here are tiny: they know each article's key and title (engine/kb-index.js, generated) and
// load engine/knowledge-base.js only on the first click / panel open. After that load, every render
// is synchronous again. Rendering can never throw while the chunk is in flight: until it lands the
// icon shows a small "Loading..." card (and the panel a bare backdrop), and a failed load just closes.
import * as React from 'react';
import { KB_INDEX } from '../engine/kb-index.js';
import { TimeOffOverlay } from './TimeOffOverlay.js';

const h = React.createElement;

let _loading = null;
export function loadKnowledgeBase() {
  if (globalThis.__mfKB) return Promise.resolve(globalThis.__mfKB);
  if (!_loading) {
    _loading = import('../engine/knowledge-base.js')
      .then(() => globalThis.__mfKB)
      .catch(e => { _loading = null; throw e; });
  }
  return _loading;
}

// Re-render once the KB chunk resolves. `failed` lets the caller show nothing instead of spinning.
function useKnowledgeBase(active) {
  const [, setTick] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!active || globalThis.__mfKB) return undefined;
    let live = true;
    loadKnowledgeBase().then(() => { if (live) setTick(t => t + 1); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [active]);
  return { kb: globalThis.__mfKB || null, failed };
}

const LOADING_CARD_STYLE = {position:'fixed',zIndex:500,top:'50%',left:'50%',transform:'translate(-50%,-50%)',
  padding:'14px 20px',background:'var(--surf)',border:'.5px solid var(--bdr2)',borderRadius:'var(--rl)',
  fontSize:'10px',color:'var(--text3)'};

export function KnowledgeBasePanel({onClose}) {
  const { kb, failed } = useKnowledgeBase(true);
  React.useEffect(() => { if (failed && onClose) onClose(); }, [failed]);
  if (kb) return h(kb.KnowledgeBasePanel, {onClose});
  return h('div', {style:{position:'fixed',inset:0,background:'rgba(0,0,0,.6)',zIndex:400},onClick:onClose},
    h('div', {style:LOADING_CARD_STYLE}, 'Loading Knowledge Base...'));
}

// `label` (optional, 2026-12-20): render a text link instead of the small "?" circle, for places where
// a 14px dot is too small to find or tap (Time Off's own Help window, read mostly on phones). Same article
// card either way. `labelStyle` (optional) is merged over the text-link look, so a caller can show the
// same link as a bordered button (Time Off's "Admin guide" header button).
export function InfoIcon({articleKey, inline, label, labelStyle}) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef(null);
  const { kb, failed } = useKnowledgeBase(open);
  const title = Object.prototype.hasOwnProperty.call(KB_INDEX, articleKey) ? KB_INDEX[articleKey] : null;
  if (title == null) return null;
  const article = kb && kb.KB_ARTICLES[articleKey];
  // Inside Time Off the card is drawn at the top of the page, like its other popups (see TimeOffOverlay).
  const show = card => (anchor.current?.closest?.('[data-timeoff-root]') ? h(TimeOffOverlay, null, card) : card);

  return h('div', {ref:anchor, style:{display:inline?'inline':'inline-flex',alignItems:'center',gap:2,
    verticalAlign:'middle',marginLeft:label?0:4}},
    label ? h('button', {
      type:'button', 'data-kb-article':articleKey,
      onClick:(e)=>{e.stopPropagation();setOpen(o=>!o);},
      title:'Open: '+title,
      style:{background:'none',border:'none',padding:0,cursor:'pointer',color:'var(--text)',textDecoration:'underline',
        fontWeight:700,fontSize:'inherit',fontFamily:'inherit',textAlign:'left',...(labelStyle||{})}
    }, label) : h('span', {
      onClick:(e)=>{e.stopPropagation();setOpen(o=>!o);},
      title:'Click for details: '+title,
      style:{width:14,height:14,borderRadius:'50%',background:'var(--surf3)',
        color:'var(--text3)',fontSize:'8px',fontWeight:700,cursor:'pointer',
        display:'inline-flex',alignItems:'center',justifyContent:'center',
        userSelect:'none',flexShrink:0,transition:'background .1s',lineHeight:1},
      onMouseEnter:e=>{e.currentTarget.style.background='rgba(255,188,13,.25)';e.currentTarget.style.color='var(--amber)';},
      onMouseLeave:e=>{e.currentTarget.style.background='var(--surf3)';e.currentTarget.style.color='var(--text3)';}
    },'?'),
    open && !failed && show(article
      ? h(kb.InfoCard, {article, onClose:()=>setOpen(false)})
      : h('div', {style:LOADING_CARD_STYLE, onClick:e=>{e.stopPropagation();setOpen(false);}}, 'Loading...'))
  );
}
