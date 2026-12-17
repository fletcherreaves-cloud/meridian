# Sign-out clears the device data cache (2026-12-17, v6.240)

Owner-approved ("ok with that"): on a shared store computer the next person must never start from the previous user's cached data.

## What was wrong
The OPFS snapshot (`meridian-data.json`, one file per browser, `src/db/index.js`) and the localStorage data caches/watermarks were not keyed to a user and nothing cleared them on sign-out. Next sign-in seeded `ds` from the previous user's rows.

## What now happens (`src/lib/device-cache.js`, wired in `AuthGate.js`)
- `SIGNED_OUT` -> `clearDeviceDataCache()`: cancels any pending coalesced OPFS save (`opfsSaveCancel`, otherwise it recreates the file), removes every localStorage/sessionStorage `mf_*` key not on the keep list (default-clear, so a NEW cache key is covered without being listed), deletes the OPFS snapshot, clears Dexie.
- Watermarks (`mf_*_watermark`) go together with the snapshot. A surviving watermark over a cleared snapshot makes the delta query return nothing (the #2572 desync).
- Safety net: `claimSnapshotOwner(userId)` runs on `INITIAL_SESSION`/`SIGNED_IN` BEFORE `setSession`, so before App mounts and its restore reads OPFS. The owner id lives in `mf_snapshot_owner_v1`. Mismatch or unknown owner -> clear, then stamp. Covers an expired session or killed tab where sign-out never ran.
- A device with no owner stamp (everything saved before this release) is cleared ONCE on the first login after deploy. Slower first open, accepted.

## Kept (preferences)
`KEEP_DEVICE_KEYS`: `mf_settings` (theme, colorMode, layout), `mf_kpi_secs`, remembered tabs/views, tour/announcement state, `mf_app_open_v1` and `mf_usage_device_v1` (usage logging), reports-hub pins, `mf_org_name`, `mf_logo_*`. Supabase auth (`sb-*`) is never touched; signOut() owns it.

## Adding a key
A new `mf_*` key is cleared by default. Add it to `KEEP_DEVICE_KEYS` only if it is a pure device preference holding no tenant data.

## Tests
`src/__tests__/signout-device-cache-clear-2026-12-17.test.js`, rendered through the real AuthGate; 3 of 4 fail with the AuthGate wiring reverted.
