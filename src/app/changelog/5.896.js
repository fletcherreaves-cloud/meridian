// @ts-nocheck
export default {version:'5.896', date:'2026-12-04', changes:[
  '**Panel-contract fix:** Pay Rate History (`route:true`) was rendering via `ModalShell` instead ' +
  'of `RoutePanelShell` — the one route:true panel out of 69 not actually using the route shell. ' +
  'Found by a dedicated audit pass (first real Test Kitchen job), independently re-verified before ' +
  'fixing. Fixed; no behavior change beyond the correct full-page shell. Full findings, including ' +
  'real backlog (five labor-tools.js panels with hand-rolled backdrops, two LocationSelector gaps, ' +
  'six route:true promotion candidates) logged in memory/panel-contract.md\'s 2026-12-04 entry.',
]};
