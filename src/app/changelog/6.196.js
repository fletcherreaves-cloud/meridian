// @ts-nocheck
export default {version:'6.196', date:'2026-12-17', headline:'The targets upload preview now shows percents as percents and rounds speed targets to whole seconds.', changes:[
  'Targets upload preview (src/views/targets-upload-preview.js): the yearly table, the yearly and monthly will-be-written lists format each value by its field type, so a parked percent reads 16% rather than 0.16 and total-day speed targets read as whole seconds rather than long decimals.',
  'The Yearly Targets grid and the preview now share one set of formatters (src/engine/target-format.js). Display only: staged and saved values are unchanged. No schema change.',
]};
