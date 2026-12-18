// @ts-nocheck
export default {version:'6.235', date:'2026-12-17', headline:'A device whose saved data fell behind (like a phone showing "LifeLenz is 26 days old") now repairs itself on the next open.', changes:[
  'Fixed: the app remembered "I have everything up to here" before the local save of your data had actually finished. If the page crashed in between, that device kept asking only for newer data and never refilled the gap, so some tiles stayed stale forever.',
  'The "everything up to here" marker now advances only after the local save has really completed, for every stream that syncs this way.',
  'On open, if the saved data is behind that marker, the app notices and reloads that stream in full, so a device already stuck in this state recovers without any action.',
]};
