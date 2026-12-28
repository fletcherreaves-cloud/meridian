// @ts-nocheck
// Which name the sign-in, set-password and alerts screens carry (owner, 2026-12-28: "Need to change Meridian to Time Off").
// Nearly everyone who signs in is Time Off only, and before sign-in we can't know who it is, so the screens say "Time Off"
// unless the last person to sign in on this device had the full app. A saved home-screen app starts with empty storage, so
// "nothing remembered" has to mean Time Off. Names only: what a person can open is still decided by their access.
import { nameHomeScreenAppTimeOff, restoreHomeScreenAppName } from './home-screen-name.js';

export const SIGN_IN_APP_KEY = 'mf_sign_in_app';

export function rememberSignInApp(timeOffOnly) {
  try { localStorage.setItem(SIGN_IN_APP_KEY, timeOffOnly ? 'timeoff' : 'full'); } catch { /* private window: stays Time Off */ }
  if (timeOffOnly) nameHomeScreenAppTimeOff(); else restoreHomeScreenAppName();
}
export function signInSaysTimeOff() {
  try { return localStorage.getItem(SIGN_IN_APP_KEY) !== 'full'; } catch { return true; }
}
