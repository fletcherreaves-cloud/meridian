// @ts-nocheck
// What a phone calls this site when someone taps Add to Home Screen (2026-12-28). index.html names it "Meridian" for
// everyone, but Time Off only people see "Time Off" everywhere else, and their invite email tells them to save it as an app.
// iPhones read the apple-* tags, Android reads the manifest. Called once the signed-in person is known to be Time Off only.
const TAGS = [['meta[name="apple-mobile-web-app-title"]', 'content'], ['link[rel="apple-touch-icon"]', 'href'], ['link[rel="manifest"]', 'href']];
let _original = null; // the page's own names, so someone with the full app gets "Meridian" back after the Time Off sign-in screen
export function restoreHomeScreenAppName() {
  if (!_original) return;
  try { _original.doc.title = _original.title; _original.attrs.forEach(([el, attr, v]) => { if (v != null) el.setAttribute(attr, v); }); } catch { /* names only */ }
  _original = null;
}
export function nameHomeScreenAppTimeOff(doc = typeof document === 'undefined' ? null : document) {
  if (!doc) return;
  try {
    if (!_original) _original = { doc, title: doc.title, attrs: TAGS.map(([sel, attr]) => [...doc.querySelectorAll(sel)].map(el => [el, attr, el.getAttribute(attr)])).flat() };
    doc.title = 'Time Off';
    doc.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', 'Time Off');
    doc.querySelectorAll('link[rel="apple-touch-icon"]').forEach(l => l.setAttribute('href', '/icons/time-off-180.png'));
    doc.querySelector('link[rel="manifest"]')?.setAttribute('href', '/time-off.webmanifest');
  } catch { /* the page still works, it just keeps the default name */ }
}
