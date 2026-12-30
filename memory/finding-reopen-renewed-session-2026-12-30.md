# Reopening the app after an hour, and password tips (2026-12-30)

- **What was seen.** A Time Off user who reopened the app hours later was taken to the sign-in screen, as designed, but another screen opened first for about a second.
- **Cause.** For a saved sign-in past its hour, supabase-js renews over the network first and sends `TOKEN_REFRESHED`, then `INITIAL_SESSION`. `AuthGate.js` runs the Time Off-only check on `INITIAL_SESSION` but opened the app on any event that carried a session. A sign-in under an hour old never showed it.
- **Fix.** `restoredDecided` in AuthGate's auth listener: nothing but a sign-in or sign-out opens the app until the restored session has been checked.
- **Measured** with the production build and the real supabase-js in Chromium, network answered locally. Reopened after 12 hours: before "loading > app > sign-in", after "loading > sign-in". Full-app users open the same as before.
- **Passwords.** Leaked-password protection is on in Supabase Auth. A first-time user had five tries turned down in a row; the message was dark red on near-black on the light sign-in card. Now: a tip above the fields (`PasswordTip`), a plain-words reason (`auth-errors.js`), and a readable error box that every sign-in screen shares.
- **Guide.** `public/guide/set-password.jpg` retaken to match. Guide PDFs already emailed show the older picture; the steps are the same.
