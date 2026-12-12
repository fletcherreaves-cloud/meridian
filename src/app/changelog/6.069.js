// @ts-nocheck
export default {version:'6.069', date:'2026-12-12', changes:[
  'Fixed: the top bar grew an unwanted vertical scrollbar whenever the "data loaded" status strip '
  + 'appeared (owner report: "It\'s good right now on mobile... I wonder if it is only when it says '
  + 'data loaded. The little strip that pops up."). Root cause: the load-status toast rendered as a '
  + 'plain position:absolute div nested inside the top bar\'s own right-actions row, which has '
  + 'overflowX:\'auto\' -- per the CSS Overflow spec, a non-\'visible\' value on one axis forces the '
  + 'OTHER axis\'s \'visible\' to compute as \'auto\' too, so the moment the toast appeared (taller '
  + 'than the row\'s own box) the row grew an internal scrollbar to reveal it instead of the toast '
  + 'overlaying below the bar. Same root cause already fixed for the notification bell and profile '
  + 'menu dropdowns in this same row -- the toast just hadn\'t gotten the same treatment. Fixed the '
  + 'same established way: portal it to document.body, position:fixed, from the anchor\'s own '
  + 'screen coordinates (computed via useLayoutEffect so it never flashes unpositioned).',
  'Also fixed a real dev-server gap found while verifying this live: Vite\'s dev server had no '
  + 'exclusion for .claude/worktrees/** (dozens of leftover per-agent git worktrees), unlike '
  + 'vitest\'s own test.exclude, which exhausted the sandbox\'s inotify watch limit and crashed '
  + '`npm run dev` outright. Added the same server.watch.ignored exclusion.',
  '2 new tests (dispatch-topbar-portrait-overflow-2026-11-10.test.js), verified live against a '
  + 'real page load -- no row measured scrollHeight > clientHeight with the toast visible.',
]};
