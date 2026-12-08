// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: "need to build in error handling for when a page crashes or
// something similar error occurs for any user so we can troubleshoot the fix easier."
//
// React's ErrorBoundary (src/features/session.js) only catches render/lifecycle exceptions. An
// exception thrown inside an event handler, a setTimeout callback, or an unhandled Promise
// rejection propagates to `window` instead and is invisible to every ErrorBoundary in the app --
// a real, separate gap this file's subject (src/lib/global-error-handlers.js) closes. See
// memory/finding-crash-reporting-2026-12-08.md for the full case-1-vs-case-2 scoping (this
// covers JS-level failures only, never a true browser-process crash).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const reportRuntimeError = vi.fn().mockResolvedValue(undefined);
vi.mock('../lib/supabase.js', () => ({ reportRuntimeError: (...a) => reportRuntimeError(...a) }));

const { installGlobalErrorHandlers } = await import('../lib/global-error-handlers.js');
// Installed exactly ONCE for this whole file -- window listeners, once attached, have no public
// teardown (by design: the real app installs them once at startup and never removes them), so
// re-installing per test (even with _resetForTest()) would attach a SECOND real listener on top
// of the first and double/triple-count every subsequent test's assertions. Each test below
// clears the mock's call count, not the listener itself. The idempotency guard gets its OWN
// isolated module instance below instead of reusing this shared installation.
installGlobalErrorHandlers();

beforeEach(() => {
  reportRuntimeError.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.__MERIDIAN_CURRENT_VIEW__ = 'analytics';
  // currentBuildId() (src/lib/update-check.js) reads this vite `define` -- same convention
  // dispatch-update-available-banner-2026-12-08.test.js already uses to stub it.
  globalThis.__MERIDIAN_BUILD_ID__ = 'build-test';
});
afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.__MERIDIAN_BUILD_ID__;
});

describe('installGlobalErrorHandlers', () => {
  it('reports an uncaught window error with kind:"window-error" and the current view/build id', async () => {
    const err = new Error('uncaught boom');
    window.dispatchEvent(new ErrorEvent('error', { error: err, message: err.message }));
    await Promise.resolve();
    expect(reportRuntimeError).toHaveBeenCalledTimes(1);
    const [message, stack, panel, context] = reportRuntimeError.mock.calls[0];
    expect(message).toBe('uncaught boom');
    expect(panel).toBeNull();
    expect(context).toMatchObject({ view: 'analytics', buildId: 'build-test', kind: 'window-error' });
  });

  it('reports an unhandled promise rejection with kind:"unhandledrejection"', async () => {
    const reason = new Error('rejected boom');
    const ev = new Event('unhandledrejection');
    ev.reason = reason;
    window.dispatchEvent(ev);
    await Promise.resolve();
    expect(reportRuntimeError).toHaveBeenCalledTimes(1);
    const [message, , , context] = reportRuntimeError.mock.calls[0];
    expect(message).toBe('rejected boom');
    expect(context.kind).toBe('unhandledrejection');
  });

  it('handles a string rejection reason (no .message) without throwing', async () => {
    const ev = new Event('unhandledrejection');
    ev.reason = 'plain string rejection';
    window.dispatchEvent(ev);
    await Promise.resolve();
    expect(reportRuntimeError).toHaveBeenCalledTimes(1);
    expect(reportRuntimeError.mock.calls[0][0]).toBe('plain string rejection');
  });

  it('ignores known-benign ResizeObserver loop messages -- never reported', async () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    await Promise.resolve();
    expect(reportRuntimeError).not.toHaveBeenCalled();
  });

  it('never throws even if reportRuntimeError itself rejects', async () => {
    reportRuntimeError.mockRejectedValueOnce(new Error('telemetry backend down'));
    expect(() => window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' }))).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });
});

// Isolated module instance (vi.resetModules()) so this doesn't add a second real listener on top
// of the shared one installed above for the rest of this file -- addEventListener itself is
// spied on instead of relying on reportRuntimeError call counts, which is both more direct and
// avoids ever needing to actually remove a real window listener (there is no public API for that
// here, by design -- see this file's own header on the shared installation above).
describe('installGlobalErrorHandlers — idempotency', () => {
  it('calling it twice only attaches one "error" and one "unhandledrejection" listener', async () => {
    vi.resetModules();
    const addSpy = vi.spyOn(window, 'addEventListener');
    const { installGlobalErrorHandlers: install2 } = await import('../lib/global-error-handlers.js');
    install2();
    install2();
    const errorCalls = addSpy.mock.calls.filter(c => c[0] === 'error').length;
    const rejectionCalls = addSpy.mock.calls.filter(c => c[0] === 'unhandledrejection').length;
    expect(errorCalls).toBe(1);
    expect(rejectionCalls).toBe(1);
    addSpy.mockRestore();
  });
});
