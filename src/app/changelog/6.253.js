// @ts-nocheck
export default {version:'6.253', date:'2026-12-18', headline:'The Waste Analysis scan now reads the waste export by time, so it finds real patterns again.', changes:[
  'The Waste Analysis scan and its drill-in were reading the retired pull table, which stopped in mid November, so they showed nothing for later dates. They now read the manual Waste export by time (who, when, raw or completed, dollars).',
  'The old table is used only for a store and day the export does not cover, and a store-day the export covers is never counted twice. Raw promo entries are left out, since promo product is not waste.',
  'The same-amount rule is off for the export rows: its amounts are units times item cost, so a repeated one-unit waste of the same item matches to the cent and the rule\'s guessed-amount premise does not hold. Old-table rows keep it.',
  'The session rule groups by business day, so an entry made after midnight counts with the shift it belongs to. Names show as exported, behind the same access gates as the rest of the EOM panel.',
  'The waste-by-item line in EOM Diagnose, built from the period-total waste exports, was never being loaded by the panel; it now is.',
]};
