// @ts-nocheck
export default {version:'6.305', date:'2026-12-22', headline:'When the checklist or drive-thru timer data loads incomplete, the automatic retry now actually updates the screen.', changes:[
  'Startup retries an incomplete checklist or drive-thru timer load a few times on its own. A successful retry cleared the warning banner, but its data never reached the screen until a reload. Each retry now commits what it loaded.',
]};
