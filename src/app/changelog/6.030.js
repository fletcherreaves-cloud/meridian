// @ts-nocheck
export default {version:'6.030', date:'2026-12-10', changes:[
  'Corrected ZuKarr Eaves\' name spelling a second time. v6.029 (PR #2295) renamed it from ' +
  '"Zükarr" to "ZuKarr" based on a misread of the invite wizard\'s review screen -- dropping the ' +
  'diaeresis entirely. The owner corrected this directly while re-confirming the spelling: the ' +
  'real name is "ZüKarr Eaves" -- diaeresis on the u, AND capital K, combining the pre-existing ' +
  'spelling\'s diaeresis with v6.029\'s capitalization. Re-corrected across every file v6.029 ' +
  'touched: src/constants.js\'s supervisorGroups key, src/engine/contact-directory.js\'s comments, ' +
  'the auth-send-email/index.ts comment, memory/finding-auth-send-email-hook-2026-12-09.md, and ' +
  'the same 14 test files whose assertions depend on exact string equality with constants.js. ' +
  'Also re-patched the live profiles.name value for his account (zukarreaves@zoho.com) to ' +
  '"ZüKarr Eaves" directly via the Supabase REST API. ' +
  'src/app/changelog/6.029.js is left untouched -- it is now historical record of what was ' +
  'believed and done at the time, same standing practice as never rewriting changelog history. ' +
  'Full vitest suite green (1091 files / 10348 tests), npm run build clean, eager-payload budget ' +
  'unchanged at 786.55 KB of 850 KB.',
]}
