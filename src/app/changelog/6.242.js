// @ts-nocheck
export default {version:'6.242', date:'2026-12-17', headline:'Home uses a lot less memory while it saves your data for offline, so phones are less likely to blank.', changes:[
  'The saved offline snapshot is now written in small pieces, one at a time, instead of copying every row and building one giant block of text. The peak memory of a first open or a catch-up open on an out-of-date device drops by roughly a third.',
  'Two snapshot saves can no longer run at once. Before, a slow save could still be running when the next started, doubling the memory, and the older one could finish last and overwrite the newer.',
  'An out-of-date device still recovers in a single open, and the sync markers still only move forward after the snapshot is safely written.',
]};
