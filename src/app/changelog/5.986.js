// @ts-nocheck
export default {version:'5.986', date:'2026-12-08', changes:[
  'Added a gentle "update available" banner -- with real users about to go live and non-hotfix ' +
  'changes moving to a batched/overnight promote-to-main workflow, an open tab can now sit on an ' +
  'old build for a while. A new build is baked with a one-time id (vite.config.ts) and written ' +
  'to a small dist/version.json; open tabs poll it every ~12 minutes and on regaining focus, and ' +
  'show a dismissible "Refresh now" banner when it changes -- never an automatic reload. ' +
  'Dismissing it only silences THAT build; a later, even-newer build still re-prompts. The ' +
  'existing dead-chunk-404 auto-reload stays as a backstop for anyone who ignores this long ' +
  'enough to hit it. See memory/finding-update-available-banner-2026-12-08.md.',
  'Bumped the sidebar nav\'s label text size a notch (owner report: "pretty small on desktop and ' +
  'mobile") -- main nav items and sub-items both read a bit larger now; the small all-caps ' +
  'section-header captions were left alone on purpose.',
]}
