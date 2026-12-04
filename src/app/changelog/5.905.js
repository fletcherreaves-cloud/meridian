// @ts-nocheck
export default {version:'5.905', date:'2026-12-04', changes:[
  'Retired the dormant Smart Targets v1 engine (src/features/smart-targets.js) -- its panel ' +
  'had no reachable nav entry, only a dead URL deep-link. Turned out NOT to be a simple delete: ' +
  'one of its 6 exports (trendSlope) was a real, live dependency of FOB Reference\'s trend ' +
  'arrows -- relocated and clearly distinguished from the differently-scaled, same-named ' +
  'function in the v2 engine, with new real up/down-direction test coverage.',
  'More importantly: a real owner request from 2026-11-04 ("expand Smart Targets\' lookback ' +
  'periods -- pre-defined options as well as a custom option") had been fully built and tested ' +
  '-- inside this unreachable panel. It never actually reached the owner. Delivered fresh ' +
  'against the real, live Smart Targets v2 panel instead: a "Custom..." lookback option (7-730 ' +
  'days) alongside the existing 60/90/180d presets.',
  'Full writeup: `memory/finding-smart-targets-v1-retirement-2026-12-04.md`.',
]};
