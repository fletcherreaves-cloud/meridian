// @ts-nocheck
export default {version:'6.056', date:'2026-12-10', changes:[
  'Speed of Service: added a "🚗 Lane" view alongside Store Ranking\'s table (owner ask, "build ' +
  'the drive-thru lane next"). Lane queues every store along a single track by how far off ITS ' +
  'OWN target it is (laneXFrac, exported + unit tested) -- the real drive-thru-queue metaphor ' +
  'this panel is already named for. Stores landing close together stack into a second depth ' +
  'lane instead of their labels overlapping, so density degrades by adding lanes, never by ' +
  'compressing illegible text. All four stations here (DT/FC/Kitchen/Beverage) are seconds-based ' +
  'speed metrics, so unlike Bullseye\'s gauge/scatter choice this view generalizes across every ' +
  'one of them with no carve-out. Reuses the exact same stationBands()/dtColor()/scopeBands() ' +
  'the table view already uses, so switching views never shows a different verdict for the same ' +
  'store. Table stays the default; Lane is opt-in.',
]};
