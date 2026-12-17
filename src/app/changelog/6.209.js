// @ts-nocheck
export default {version:'6.209', date:'2026-12-17', headline:'Each role now opens on its own front door: GMs on a one-screen My Store Today, area supervisors on their patch heatmap.', changes:[
  'GM and SM/AM/DM open on My Store Today, built for a phone: drive-thru OEPE against target for today and the week, labor % with actual vs need, sales vs forecast for today and the week, today\'s crew from the LifeLenz schedule, and the top three things to act on. Each block shows its own date range, and each line says what to do next to the number.',
  'Area Supervisor, OM and DO open on My Patch: the same Patch Heatmap Home shows, but holding only your own stores, with your exceptions underneath. VP, Owner and Admin keep the current Home. If a role cannot open its front door, it lands exactly where it did before.',
  'A user with more than one store gets a store picker on My Store Today. Both screens are in the sidebar under Daily, and "Open the full Home" is at the bottom of each.',
  'No new metrics: OEPE reads the same layered sources as Home\'s Service tile (now one shared function, src/engine/service-effective.js), labor reads the same metric-source calls as Home\'s Labor tile, and sales vs forecast uses the Tracking to Plan functions. The alerts come through one call site, src/views/front-door-alerts.js, ready to switch to the alert-quality list.',
  'Both screens load on demand. No schema change.',
]};
