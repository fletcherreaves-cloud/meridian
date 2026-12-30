# Time Off: supervisors in the override list, pinned header (v6.338, 2026-12-30)

Owner: "add supervisors to list for overrides on blackout dates in case we ever want them to be able to" and "make it where top portion of screen does not scroll off screen too".

**Supervisors before they have an account.** Overrides are stored as account ids, and most supervisors were still waiting for an invite. `pending_invites.staged_id` is an opaque stand-in stored in `time_off_blackout_dates.override_person_ids`; never an email, because everyone signed in can read the blackout rows. Trigger `time_off_link_staged_overrider` (profiles, after insert) swaps it for the real id; `time_off_blackout_resolve_staged` (blackout rows, before insert or update) does the same for a page loaded earlier. Roles shown early: area_supervisor, om, do (`SUPERVISOR_ROLES`). Others still appear once their invite is sent. A picked supervisor must still be an approver for the person asking.
- SQL: `supabase/schema-timeoff-blackout-staged-overriders-2026-12-30.sql`. Apply it before the code ships: the loader selects `staged_id`.
- If a waiting person's invite row is deleted and re-added, the pick is lost (new id). Correcting the address in place keeps it.

**Pinned header.** `PinnedHead` in `src/views/time-off.js`, sticky inside `.mf-main-content`. In the full app nothing gives the panel a height, so the old inner `overflowY:'auto'` never scrolled and the whole page did. Do not put a scrolling overflow between a `PinnedHead` and that scroller. It subtracts the scroller's own top padding (sticky stops inside it), and on phones lets the first row scroll away.
