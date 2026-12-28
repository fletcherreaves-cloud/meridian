// @ts-nocheck
// Draws a Time Off popup at the top of the page instead of inside Time Off's own scrolling area (owner phone test,
// 2026-12-28: on iPhone the Request Time Off window was trapped in the area under the tabs, with its title and close
// button cut off). iPhone Safari clips position:fixed to a scrolling ancestor and moves it with the scroll; a popup that
// is a direct child of <body> has no such ancestor. The wrapper repeats [data-timeoff-root] so the popup keeps Time
// Off's light colors (meridian.css). React events still reach the component that opened it.
import * as React from 'react';
import { createPortal } from 'react-dom';

// `themed: false`: same placement, but the app's own theme (a popup shared with the full app).
export function TimeOffOverlay({ themed = true, children }) {
  if (typeof document === 'undefined' || !document.body) return children;
  return createPortal(React.createElement('div', { ...(themed ? { 'data-timeoff-root': '' } : {}), 'data-timeoff-overlay': '' }, children), document.body);
}
