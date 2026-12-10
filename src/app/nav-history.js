// @ts-nocheck
// In-app back-navigation stack (owner ask 2026-12-10: "when clicking the back arrow in app can
// we wire it to always go right back to the previous panel the user was on rather than straight
// to home"). This is separate from, and additive alongside, routing.js's own browser-history
// mechanism in this same directory -- that one is deliberately scoped only to panel-registry.js's
// route:true panels, for shareable deep links, and its own header comment explains why it never
// calls history.back() itself (so a panel opened via a shared link doesn't leave the browser Back
// button with nowhere real to go). This stack solves a different problem: an in-memory, App-level
// "where did I actually come from" trail that covers EVERY destination App.js renders (a
// routePanel OR the top-level view/store), not just the route:true subset. It resets on a fresh
// page load like any other React state -- an in-app back button is expected to behave
// differently from the browser's own Back, which routing.js already covers.
//
// Framework-free on purpose: App.js has ~20 pieces of lifted "which tab/scope was this panel on"
// state (schedTab, planningTab, eomInitialMode, aboveStoreInit, ...) that a "destination" needs
// to snapshot for a restore to look exactly like what the user left, and that snapshotting has to
// live in App.js next to those useState calls -- but the push/pop/dedupe/empty-stack-fallback
// LOGIC itself has no reason to depend on React, or on which specific fields a destination
// carries, and keeping it dependency-free is what makes it directly unit-testable without
// mounting the ~6000-line App component for every test.
//
// `capture`/`restore`/`goHome` are plain function properties, not constructor arguments bound
// once -- App.js reassigns them to that render's own closures on EVERY render (see its own
// comment at the call site), so a push() or goBack() triggered later, in a click handler or an
// effect, always reads/writes the CURRENT state rather than whatever state existed when this
// object was first created. push()/goBack() read `this.capture`/`this.restore`/`this.goHome` at
// CALL time for exactly that reason -- never capture them into a local variable at construction.
export const MAX_NAV_HISTORY = 50; // cheap safety cap -- a long session shouldn't grow this unbounded

function sameDestination(a, b) {
  return !!a && !!b && a.view === b.view && a.routePanel === b.routePanel && a.selStore === b.selStore;
}

export function createNavHistory({ capture, restore, goHome } = {}) {
  const stack = [];
  return {
    capture, restore, goHome,
    _stack: stack, // exposed for tests only -- App.js code never reads this directly
    size() { return stack.length; },
    clear() { stack.length = 0; },
    // Pushes the CURRENT destination (via this.capture()) onto the stack, meant to be called
    // right before a navigation action changes it. Dedupes an exact repeat of the top entry
    // (e.g. clicking Home while already on Home) so repeated no-op navigation doesn't pad the
    // stack with entries that would restore to an identical screen.
    push() {
      if (typeof this.capture !== 'function') return;
      const dest = this.capture();
      const top = stack[stack.length - 1];
      if (sameDestination(top, dest)) return;
      stack.push(dest);
      if (stack.length > MAX_NAV_HISTORY) stack.shift();
    },
    // Pops the stack and restores whatever was popped via this.restore(dest). On an EMPTY stack
    // (fresh load, a deep link, a notification/SAGE open with no real prior in-app destination,
    // or the user already at the true top of what this session ever visited) it calls
    // this.goHome() instead -- never a crash, never a broken/blank screen.
    goBack() {
      const dest = stack.pop();
      if (dest !== undefined) {
        if (typeof this.restore === 'function') this.restore(dest);
        return;
      }
      if (typeof this.goHome === 'function') this.goHome();
    },
  };
}
