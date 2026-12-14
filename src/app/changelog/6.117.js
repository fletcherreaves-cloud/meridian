// @ts-nocheck
export default {version:'6.117', date:'2026-12-14', changes:[
  'Curated Home: fixed a mobile layout bug where the format-picker control row (Operator select '
  + '+ The Bridge/The Ledger/Checklist toggle, etc.) had no `flexWrap`, so on a narrow phone '
  + 'screen the row pushed past the viewport edge instead of wrapping -- the whole page then '
  + 'scrolled sideways with a visible rubber-band bounce, and the rightmost control was cut off. '
  + 'Owner report, verbatim (with screenshot): "the panel seems like it bounces left to right '
  + 'when you\'re scrolling because those buttons are static, and they extend off the mobile '
  + 'screen."',
  'Root cause: `curated-home.js`\'s `ledger` format header row already had `flexWrap:\'wrap\'` on '
  + 'this exact scopeTag/operatorPicker/formatPicker control group (fixed 2026-12-07, per a '
  + 'comment in the shared `CapsuleToggle` component), but that fix was never propagated to the '
  + 'other five header rows that build the identical control group: gameplan, scoreboard, patch, '
  + 'bridge, and the generic checklist/bullets/narrative fallback. The screenshot was the '
  + '`bridge` format specifically (district altitude\'s default) with a long operator name set, '
  + 'which pushed the un-wrapped row past the screen edge.',
  'Fix: added the same `flexWrap:\'wrap\'` to all five remaining control rows -- a one-line CSS '
  + 'change per row, no behavior/data change. Verified on a 390px mobile viewport: '
  + 'document.documentElement.scrollWidth === clientWidth (no horizontal page overflow) both '
  + 'before and after the cloud data finishes loading.',
]}
