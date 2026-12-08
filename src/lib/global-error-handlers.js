// @ts-nocheck
// ── Global (non-render) error capture (owner ask 2026-12-08: "need to build in error handling
// for when a page crashes or something similar error occurs for any user") ──────────────────────
//
// React's ErrorBoundary (src/features/session.js) ONLY catches exceptions thrown during
// render/lifecycle. It does NOT catch an exception thrown inside an event handler (onClick, a
// setTimeout callback, an async function after its first `await`) or an unhandled Promise
// rejection — both of those propagate to `window` instead, and until this file, nothing was
// listening there. This is a real, separate gap, not a restatement of the boundary's coverage —
// see memory/finding-crash-reporting-2026-12-08.md's scoping note for the two failure classes
// this app can hit and which one each mechanism covers.
//
// Scope, explicitly: this (plus the ErrorBoundary) covers JS-level failures only — a render
// crash, an event-handler/async throw, an unhandled rejection. It does NOT and CANNOT cover a
// true browser-process crash (OOM, a native renderer crash / Chrome's "Aw, Snap!") — no JS runs
// once the tab's own process has died, so there is nothing for any in-page listener to catch.
//
// Reports through the SAME reportRuntimeError() pipeline the ErrorBoundary uses (one table, one
// dedup key, one admin viewer) — never a second, parallel reporting path.
import { reportRuntimeError } from './supabase.js';
// currentBuildId() -- update-check.js, shipped the same day as this file (v5.986). See
// features/session.js's identical import for why this is preferred over window.__MERIDIAN_VERSION__.
import { currentBuildId } from './update-check.js';

// A handful of browser-noise messages that are not real application bugs and would otherwise
// flood runtime_error_reports with rows nobody can act on. Kept short and specific (substring
// match) rather than a broad "ignore anything containing 'ResizeObserver'" — only well-known,
// universally-benign cases.
const IGNORED_MESSAGE_SUBSTRINGS = [
  'ResizeObserver loop',             // benign Chrome/Safari layout-timing warning, not a bug
  'Script error.',                   // cross-origin script with no detail available (CDN hiccup, ad blocker, etc.) -- no actionable message/stack
];

function _isIgnoredMessage(message) {
  const m = String(message || '');
  return IGNORED_MESSAGE_SUBSTRINGS.some(s => m.includes(s));
}

function _currentView() {
  try { return (typeof window !== 'undefined' && window.__MERIDIAN_CURRENT_VIEW__) || null; } catch { return null; }
}

function _report(message, stack, kind) {
  if (_isIgnoredMessage(message)) return;
  try {
    console.error('Meridian ' + kind + ':', message, stack || '');
  } catch {}
  reportRuntimeError(message, stack || null, null, { view: _currentView(), buildId: currentBuildId(), kind })
    .catch(() => {}); // never let telemetry itself throw a THIRD error -- see reportRuntimeError's own header
}

// Idempotent guard — installGlobalErrorHandlers() is called once from src/meridian.js, but is
// written so a second call (hot-reload during dev, a future test) never double-attaches and
// therefore never double-reports the same crash.
let _installed = false;

export function installGlobalErrorHandlers() {
  if (_installed) return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  _installed = true;

  window.addEventListener('error', (event) => {
    // A same-origin thrown Error carries event.error; a cross-origin script-error event (no
    // detail by browser design, security — see IGNORED_MESSAGE_SUBSTRINGS) carries only
    // event.message === 'Script error.' and no `.error` object at all.
    const err = event && event.error;
    const message = (err && err.message) || (event && event.message) || 'Unknown window error';
    const stack = err && err.stack ? String(err.stack) : null;
    _report(message, stack, 'window-error');
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason;
    const message = (reason && reason.message) || (typeof reason === 'string' ? reason : 'Unhandled promise rejection');
    const stack = reason && reason.stack ? String(reason.stack) : null;
    _report(message, stack, 'unhandledrejection');
  });
}

// Test-only: lets a test reset the idempotent guard between cases without re-importing the
// module (vi.resetModules() would also work but is heavier and affects every other import in the
// same test file).
export function _resetForTest() { _installed = false; }
