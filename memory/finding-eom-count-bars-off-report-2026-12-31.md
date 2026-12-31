# EOM count bars: only items on the newest On Hand report are owed (2026-12-31, v6.349)

- **Symptom:** finished stores sat at 81-93% on EOM Count while the owner's tracking sheet said done.
- **Cause:** `qsr_onhand` is upsert-only per (loc, period, wrin). An item that drops off a store's report keeps its row all
  month and was counted as "not counted". Measured: 15 to 121 such rows per store in the December period.
- **Loader (#2744):** `newestOnHandRows` (`src/engine/report-asof.js`) stamps `updated_at` with the report's own
  `uploaded_at` and skips a row a newer report already wrote. `updated_at` on `qsr_onhand` is therefore REPORT time, not load time.
- **App (#2745):** `droppedOffReport` (`src/engine/eom-inventory.js`) compares each row's stamp with the newest stamp for its
  class. Used by `computeCountProgress`, `diagnoseIncompleteCount` (`owed` on each item) and `computeMissedCountItems`.
- **Partial-export guard is judged across every class the same report carried, never one class alone.** A first version judged
  one class at a time and failed at 38609, where most old Non-Product rows had legitimately dropped off.
- **Transition:** rows loaded before #2744 carry load time, so a store's bar corrects at its next On Hand upload.
- Check method: newest On Hand file per store vs the engine's output, all 27 stores.
