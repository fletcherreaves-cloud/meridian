// @ts-nocheck
export default {version:'6.005', date:'2026-12-08', changes:[
  'Bulk Import: the Step 2 review table (role/store/access edits for every parsed CSV row) now ' +
  'autosaves to the browser as you edit it, and restores automatically -- with a dismissible ' +
  '"nothing was lost" banner -- if the app reloads or you get signed back out mid-review, before ' +
  '"Stage All" is ever clicked. Previously this was pure in-memory React state with no recovery ' +
  'path at all; a real first attempt lost a reviewed 40-row CSV this way. The draft clears on ' +
  '"Start over".',
]}
