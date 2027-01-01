# Uploaded corrections were not saved (found and fixed 2027-01-01, v6.356)

**Symptom.** A full December Operations Report was dropped in. Sales saved for every store, but the Controls sheet saved only the last
store's last 26 days and the FOB sheet saved nothing, so month-end food stayed on the previous morning's numbers after a refresh.

**Cause.** App.js took the rows to save as `after.slice(before.length)`. `mergeDS` de-duplicates labor, ops, ctrl and fob rows by store-day
and drops the older copy, so the array grows only by the number of NEW store-days. The slice returned that many rows off the tail of the
file, whichever they were. `opsSalesRows` is not de-duplicated there, which is why sales were right.

**Second cause.** The `reports` bucket has insert and read policies only. A second file with the same name on the same day could not replace
the first, so the background parser kept reading the older copy.

**Fix.** `src/lib/uploaded-rows.js`: rows that are not in the array from before the merge (object identity). A person's upload saves all of
them. A background reload of a stored file saves only store-days not loaded yet, because those files can be older than what is saved.
`uploadReportFile` retries in a time-stamped folder when the first path is refused.

**Still true.** The background parser (`scripts/qsrsoft-email-parse.mjs`) writes an Operations Report's Service, Controls and Sales sheets, not
its FOB sheet. Only the in-app upload writes `fob_rows`.

**Also measured the same day (EOM Supervisor Summary, `src/views/eom-supervisor.js`), not changed here.** Crew labor % falls back to a mean of
daily percents (about 0.1 point high against dollars divided by sales), and food reads `fob_rows` because `qsr_fob` rows carry no sales.
