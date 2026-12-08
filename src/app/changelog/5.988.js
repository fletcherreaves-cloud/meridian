// @ts-nocheck
export default {version:'5.988', date:'2026-12-08', changes:[
  'Time Off admin "Role & Stores" modal\'s store picker now uses the circle-checklist style ' +
  '(owner preference) instead of the native multi-select dropdown -- same quick-add-group ' +
  'toolbar and All/Clear/count controls, just clickable rows with a selection dot instead of a ' +
  'browser listbox. New `variant: \'checklist\'` option on the shared LocationSelector ' +
  '(src/components/PanelControls.js), additive -- every other call site (invite modal, sync ' +
  'tab, main Users tab) is untouched. See memory/finding-location-selector-checklist-2026-12-08.md.',
  'Moved the "Adjust" vacation/PTO button in Users & Balances to sit right next to the vacation ' +
  'balance figure instead of in the Actions cluster -- Adjust already edits both balances in one ' +
  'step, so one trigger point next to the number it touches reads clearer than a separate button ' +
  'further down the row.',
]}
