// @ts-nocheck
// Shared search box with a built-in clear button (owner ask 2026-12-29: "In the search boxes,
// include an 'x' to clear previous search for speed"). Use this for EVERY search/filter text box
// instead of a bare h('input'): same props as <input>, controlled by `value` + `onChange`.
//
// The x shows only while there is text. Pressing it sends the caller's own onChange an empty
// value (so any side effect a search box has on typing also runs on clearing) and puts the
// cursor back in the box, ready for the next search.
//
// The x sits inside the box, so the box needs a wrapper. Styles that place the box in its parent
// (width, flex, margins...) go on the wrapper; everything else stays on the input. The room for the
// x is always reserved, so the text never shifts when it appears.
import * as React from 'react';
import { Ph } from './Ph.js';

const h = React.createElement;
const PLACEMENT = new Set(['width', 'minWidth', 'maxWidth', 'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf', 'order',
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft']);
const CLEAR_W = 26;

export function SearchInput({ style, value, onChange, disabled, ref, type = 'text', ...rest }) {
  const inputRef = React.useRef(null);
  const setRef = React.useCallback(el => {
    inputRef.current = el;
    if (typeof ref === 'function') ref(el); else if (ref) ref.current = el;
  }, [ref]);
  const outer = {}, inner = {};
  for (const [k, v] of Object.entries(style || {})) (PLACEMENT.has(k) ? outer : inner)[k] = v;
  if (inner.display === 'block') outer.display = 'flex';
  const showClear = !!value && !disabled;
  const clear = () => { onChange({ target: { value: '' }, currentTarget: { value: '' } }); inputRef.current?.focus(); };
  return h('span', { 'data-search-box': true, style: { position: 'relative', display: 'inline-flex', alignItems: 'stretch', ...outer } },
    h('input', { ...rest, ref: setRef, type, value, onChange, disabled,
      style: { ...inner, width: '100%', minWidth: 0, boxSizing: 'border-box', paddingRight: CLEAR_W } }),
    showClear && h('button', {
      type: 'button', 'aria-label': 'Clear search', title: 'Clear search', 'data-search-clear': true,
      // keeps the box from losing focus first, which closes some results lists before the click lands
      onMouseDown: e => e.preventDefault(),
      onClick: e => { e.stopPropagation(); clear(); },
      style: { position: 'absolute', right: 0, top: 0, bottom: 0, width: CLEAR_W, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 0, border: 'none', background: 'none', color: inner.color || 'var(--text)', opacity: .65, cursor: 'pointer' },
    }, h(Ph, { name: 'x', size: 12 })));
}
