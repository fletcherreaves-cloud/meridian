// @ts-nocheck
export default {version:'6.116', date:'2026-12-14', changes:[
  'Sidebar: Time Off is now a persistent top-level item, directly under Home and District View, '
  + 'instead of a member of the collapsible People & HR section. Owner ask, verbatim: "move time '
  + 'off from the people in HR section and the side sidebar to the top underneath Home and '
  + 'district view as its own persistent item on the sidebar navigation."',
  'Mechanism: panel-registry.js\'s `time-off` entry moves from `section:\'people\'` to a new '
  + '`section:\'pinned\'` -- declared in SECTIONS (so panelsForSection()/the global nav search '
  + 'index still see it, grouped as "Pinned", and the registry\'s own "section: must be truthful" '
  + 'rule stays satisfied) but EXCLUDED from the normal per-section render loop in shell.js, same '
  + 'pulled-out-of-order treatment the \'admin\' section already gets (rendered last instead of '
  + 'in-SECTIONS-order) -- this is the same move, pulled to the front instead. Time Off itself '
  + 'renders via a plain `navP(\'time-off\')` call right after the Home/District View items, with '
  + 'no section header and no collapse behavior, same as those two.',
  'People & HR keeps its other four members (Crew Schedule, Pay Rate History, Performance '
  + 'Reviews, Security) unaffected -- no permission, route, or panel-content change, nav '
  + 'placement only. Verified live: Time Off renders as its own sidebar row directly below '
  + 'District View, above the Daily section; shell-nav-snapshot.test.js\'s full-nav snapshot and '
  + 'panel-registry.test.js\'s registry-shape tests (every panel\'s section is a real SECTIONS '
  + 'id) both updated and pass.',
]}
