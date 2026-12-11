// @ts-nocheck
export default {version:'6.061', date:'2026-12-11', changes:[
  'Signal Lab Scanner: added a curated "📚 Known relationships" library (owner-directed) -- the '
  + 'scan still compares every pair exactly as before, but results now split into noteworthy '
  + '(a genuine candidate) vs givens (classifyObviousPair says why it\'s mechanically expected). '
  + 'Noteworthy stays in the main ranked list; givens move into a collapsed, de-emphasized section '
  + 'below it -- recorded with its reason, still trackable, just not competing with a real finding '
  + 'for attention. The split itself (partitionByObviousness, signal-registry.js) is a small, '
  + 'directly-tested function so the "nothing is dropped, only sorted" guarantee has its own test.',
]};
