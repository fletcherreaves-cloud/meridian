// @ts-nocheck
import './polyfills.js'; // MUST be first — older-iOS shims before any module (pdfjs) runs
import { initLoadTrace } from './utils/load-trace.js';
import { initClickTrace } from './utils/click-trace.js';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './meridian.css';
import { ErrorBoundary } from './features/session.js';
import App from './app/App.js';
import { AuthGate } from './components/AuthGate.js';
import { EomShareView } from './views/eom-share-view.js';
import { EquipmentSurveyView } from './views/equipment-survey-view.js';
import { installGlobalErrorHandlers } from './lib/global-error-handlers.js';

// Startup load tracer (?trace=1). No-op unless enabled; must run before any module fetches.
initLoadTrace();
initClickTrace();
// Crash reporting (owner ask 2026-12-08, memory/finding-crash-reporting-2026-12-08.md) — catches
// what ErrorBoundary below structurally cannot: an exception thrown in an event handler/async
// callback, and an unhandled Promise rejection. Installed as early as possible so it's live
// before App/AuthGate even start mounting.
installGlobalErrorHandlers();

window._cdnError = function(name) {
  var msg = '<div style="padding:30px;font-family:monospace;background:#090e18;color:#e2e8f0;min-height:100vh">'
    +'<div style="color:#f59e0b;font-size:18px;font-weight:700;margin-bottom:14px">&#9888; Meridian &#8212; Script Load Error</div>'
    +'<div style="color:#f87171;font-size:13px;margin-bottom:16px">Failed to load: <b>'+name+'</b></div>'
    +'<div style="color:#94a3b8;font-size:12px;line-height:1.8;margin-bottom:20px">'
    +'<b>This app requires an internet connection to load its libraries.</b><br><br>'
    +'<b>On iPhone/iPad:</b><br>'
    +'&#9312; Open the file in Safari (not Files preview)<br>'
    +'&#9313; Make sure you have an active internet connection<br>'
    +'&#9314; Share file &#8594; Open in Safari<br><br>'
    +'<b>On Mac/Windows:</b> Open the file in Chrome or Firefox with internet access.<br>'
    +'</div></div>';
  // Safe: use a deferred approach so body exists
  window._cdnErrorMsg = msg;
  window._cdnFailed = true;
};

// Register service worker for PWA installability and Web Share Target
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const base = import.meta.env.BASE_URL || '/';
    navigator.serviceWorker.register(base + 'sw.js', { scope: base })
      .catch(err => console.warn('[Meridian] SW registration failed:', err));
  });
}

try {
  // Public, no-login EOM share route: ?share=<token> renders the read-only report ONLY — it never
  // mounts AuthGate or the full app, so a shared link can't reach anything but its one snapshot.
  const _params = new URLSearchParams(location.search);
  const _shareToken = _params.get('share');
  // Public, no-login Equipment Survey route: ?equip=<token> — same posture as ?share= (no AuthGate,
  // no full app), but this link writes (append-only) through the equipment-survey edge function
  // rather than just reading a snapshot. See src/views/equipment-survey-view.js's own header.
  const _equipToken = _params.get('equip');
  // One Suspense boundary for the whole app so lazily-loaded panels (React.lazy in App.js) resolve
  // against it — the initial bundle ships only the shell + landing view; each panel's code loads the
  // first time it's opened (code-splitting → faster first load and hard refresh).
  const _fallback = React.createElement('div', { style: { height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f1117', color: '#f5bc00', font: "600 14px/1 ui-sans-serif,system-ui,sans-serif" } }, 'Loading…');
  const _tree = _shareToken
    ? React.createElement(ErrorBoundary, null, React.createElement(EomShareView, { token: _shareToken }))
    : _equipToken
    ? React.createElement(ErrorBoundary, null, React.createElement(EquipmentSurveyView, { token: _equipToken }))
    : React.createElement(ErrorBoundary, null,
        React.createElement(AuthGate, null, React.createElement(React.Suspense, { fallback: _fallback }, React.createElement(App))));
  createRoot(document.getElementById('root')).render(_tree);
} catch(e) {
  document.getElementById('root').innerHTML =
    `<div style="padding:40px;font-family:monospace;background:#090e18;color:#e2e8f0;min-height:100vh">
      <div style="color:#f59e0b;font-size:20px;font-weight:700;margin-bottom:16px">⚠ McForecast — Startup Error</div>
      <div style="color:#f87171;font-size:13px;margin-bottom:12px">${e.message}</div>
      <pre style="color:#64748b;font-size:11px">${e.stack||''}</pre>
      <button onclick="localStorage.clear();location.reload()" style="margin-top:20px;padding:8px 16px;background:#f59e0b;border:none;border-radius:6px;cursor:pointer;font-weight:600">Clear settings & reload</button>
    </div>`;
}
