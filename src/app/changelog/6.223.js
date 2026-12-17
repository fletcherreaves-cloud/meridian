// @ts-nocheck
export default {version:'6.223', date:'2026-12-17', headline:'The Daily Activity Feed date picker now has previous and next day arrows and a Today button, in the house control style.', changes:[
  'Signals > Daily Activity Feed: the bare date box is replaced by a shared day stepper (DayStepper in PanelControls). Arrows step one day back or forward, the calendar still jumps to any date, and Today returns to the newest day. Next is disabled on the newest day. Stepping runs the same load a date pick always did, once.',
  'The other Signals tabs have no date boxes of their own (they use rolling window buttons), so nothing else changed there.',
]};
