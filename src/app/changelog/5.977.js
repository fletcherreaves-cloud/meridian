// @ts-nocheck
export default {version:'5.977', date:'2026-12-07', changes:[
  'Time Off: Admin > Settings\' Routing tab is now "Teams" -- approval responsibility can be ' +
  'assigned by store, by patch (a named group of stores, same hierarchy every location picker ' +
  'already uses), or to an individual, each with a labeled Primary and Secondary. A new ' +
  '"Temporary coverage" section lets an admin cover anyone\'s requests for a date range, with any ' +
  'roster person as the cover -- it wins over the permanent team for that scope only while the ' +
  'window is active. A non-blocking badge flags when a named approver\'s Accessible Stores may not ' +
  'actually cover the scope they were assigned.',
  'Time Off: this stays informational, same as the Routing table it extends -- it does not change ' +
  'who is DB-authorized to Approve/Deny a request (still profiles.accessible_locs via RLS).',
]}
