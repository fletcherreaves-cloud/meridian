// @ts-nocheck
export default {version:'6.085', date:'2026-12-13', changes:[
  '**Swing Alarm: mute the staleness banner while the cause is the already-known QSRSoft pause** '
  + '-- owner, live: "no need to show that constantly" once the dar stream\'s standing compliance '
  + 'pause is the reason, vs. a genuinely new break. `swingFeedFreshness()` now names WHY a '
  + 'staleness verdict exists (`explainedByPause`/`pausedReason`, read live off stream-freshness.js\'s '
  + '`STREAMS` paused flag) -- the check itself is unchanged, only the UI treatment: a '
  + 'pause-explained staleness downshifts to a small, quiet StatusPill badge; an unexplained one '
  + '(a real new problem) still gets the full loud banner. 11 new tests.',
  '**Daybreak crispening: alert banners + 2 heatmaps, app-wide "faded/pastel" pass** -- owner: '
  + '"anywhere else we are using the faded/pastel look... button up with the crisp and sharp" + '
  + '"heatmap is another candidate." New shared `AlertBanner`/`alertTone()` (PersonBadge.js, plus a '
  + 'new fixed `--info-fill` token) replaces 5 independent hand-rolled `rgba(color,.14)` pastel '
  + 'banners (Swing Alarm x2, Data Incomplete, Viewing As, Update Available, admin Announcements) '
  + 'with a solid `-fill` background + matching on-fill text, same move StatusPill already made. '
  + 'Patch Heatmap\'s store/patch grid cells and Guest Voice\'s two metric grids (Performance table, '
  + 'Daypart grid) converted off alpha-tinted cell backgrounds to the same good/warn/crit/muted '
  + '`statusFill()` lookup. Visit Readiness\' suspension banner was a hardcoded non-token '
  + '`#fff3cd` pastel card (would never adapt to dark mode) -- now a real warn-tone fill. '
  + 'Deliberately left alone, named not skipped: the Critical Swing modal\'s header tint (a '
  + 'card-header vignette inside an already-bordered blocking modal, a different role than a '
  + 'shouting top banner), The Bridge\'s DataHealthBanner (a newer bordered-card-with-dot idiom, '
  + 'not the old family), and Daily Review\'s WinBanner/session.js\'s SessionBanner (bordered '
  + 'accent cards with documented intent not to look like a status banner). '
  + '`ratchet-color-alpha-concat.test.js` CEILING lowered 85->83 (2 sites converted off the hand-'
  + 'rolled hex-suffix-concat shape as a side effect). See '
  + 'memory/finding-daybreak-alert-banner-swing-mute-2026-12-13.md.',
]};
