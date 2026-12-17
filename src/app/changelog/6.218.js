// @ts-nocheck
export default {version:'6.218', date:'2026-12-17', headline:'QSRSoft login pulls can no longer be started from the app.', changes:[
  'The app can no longer start any QSRSoft login pull (Daily Activity, eBOS, FOB, Operations Report, Security Events, Printable Forms). The server that starts pulls now refuses them for every user, and has no default pull any more. The QSRSoft MCP pull, the emailed-report parse, LifeLenz, HME and Squadle pulls are unchanged.',
  'Printable Forms no longer has a Request pull button; a search with no match just says so. Data Manager always shows the four QSRSoft login rows as paused with a disabled Sync button.',
]};
