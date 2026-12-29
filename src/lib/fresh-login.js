// @ts-nocheck
// Two facts AuthGate needs about "did this person really just sign in here?" (2026-12-29).
//
// 1. An emailed sign-in link lands with its tokens in the address bar. supabase-js reads and clears
//    them, then reports the session as BOTH a restored one (INITIAL_SESSION) and a fresh one
//    (SIGNED_IN), in either order. When the restored one was checked first, a Time Off-only person
//    was signed straight back out of the link they had just tapped (measured: 2 of 4 tries). The
//    token is noted here before the client exists, so the session can be recognised either way.
//    supabase.js imports this file for that reason: keep that import.
const _landed = (() => {
  try { return new URLSearchParams(String(window.location.hash || '').replace(/^#/, '')).get('access_token') || null; }
  catch { return null; }
})();
export function isLinkLanding(session, landed = _landed) {
  return !!(landed && session?.access_token && session.access_token === landed);
}

// 2. Sign-in proof is per tab, but the session is shared by every tab of the browser. A second tab
//    asks the open ones before deciding; signing out here would sign them out too. Nobody answers
//    once the browser has been closed, so a shared computer still asks for a fresh sign-in.
const CHANNEL = 'mf_fresh_login_v1';
export function askOtherTabs(userId, waitMs = 400) {
  return new Promise(resolve => {
    let ch = null, timer = null;
    const done = v => { clearTimeout(timer); try { ch?.close(); } catch {} resolve(v); };
    try {
      if (!userId || typeof BroadcastChannel === 'undefined') { resolve(false); return; }
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = e => { if (e?.data?.yes === userId) done(true); };
      timer = setTimeout(() => done(false), waitMs);
      ch.postMessage({ ask: userId });
    } catch { done(false); }
  });
}
export function answerOtherTabs(hasProof) {
  try {
    if (typeof BroadcastChannel === 'undefined') return () => {};
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = e => { const id = e?.data?.ask; if (id && hasProof(id)) ch.postMessage({ yes: id }); };
    return () => { try { ch.close(); } catch {} };
  } catch { return () => {}; }
}
