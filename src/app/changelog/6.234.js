// @ts-nocheck
export default {version:'6.234', date:'2026-12-17', headline:'Home uses far less memory while loading, so it no longer runs out of room on phones.', changes:[
  'The local save of your data is now written once after loading settles instead of after every loading step, which was creating hundreds of megabytes of temporary data each time.',
  'The pattern scanner builds far less temporary data, and waits until Home has been settled for a few seconds before it runs.',
  'Nothing you see changes: the same numbers are produced.',
]};
