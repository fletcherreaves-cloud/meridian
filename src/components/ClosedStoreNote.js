// @ts-nocheck
// One-line note for panels that total over `stores` (the ACTIVE roster) across a date window: if a store that
// has since closed traded on/after the window's start, say so instead of silently understating the totals.
// Built from the roster lifecycle (constants.js closedStoresInWindow) -- never a hardcoded store. Renders
// nothing when the window starts after every closure.
import * as React from 'react';
import { closedStoresInWindow } from '../constants.js';

export function closedStoreNoteText(s, e) {
  const closed = closedStoresInWindow(s, e);
  if (!closed.length) return '';
  return 'Totals exclude closed store ' + closed.map(c => c.name + ' (closed ' + c.closedDate + ')').join(', ')
    + ' for days it traded.';
}

export function ClosedStoreNote({ s, e, style }) {
  const text = closedStoreNoteText(s, e);
  if (!text) return null;
  return React.createElement('div', {
    role: 'note', 'data-testid': 'closed-store-note',
    style: { fontSize: 10, color: 'var(--text3)', fontStyle: 'italic', margin: '4px 0', ...(style || {}) },
  }, text);
}
