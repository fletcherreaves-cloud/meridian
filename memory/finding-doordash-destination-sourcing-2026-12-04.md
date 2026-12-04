# DoorDash destination-sourcing investigation (2026-12-04)

Follow-on to `memory/finding-doordash-reconciliation-2026-12-04.md` (PR #2147), which found the
DoorDash FINANCIAL export's `Delivery state code`/`city`/`zip`/`Tax sourcing method` fields are
`'N/A'` on every real row — so the destination-based-sourcing question stayed open for both
delivery platforms.

The owner then raised three specific hypotheses for why some stores show a disproportionate
share of "self-remit"/rate-mismatch flags, all in facilitator states: cross-state delivery
(Durant, OK → Denison, TX), Tinker AFB proximity (Harrah, Sooner Rd/OKC), and Indian Tribal Land.
Rather than guess, we pulled the real data the FINANCIAL export doesn't have, from a different
DoorDash source entirely.

## Data source: DoorDash merchant-portal `cx_location_stats` endpoint

`https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/cx_location_stats` — the
request behind the portal's "Top delivery destinations" card. Manually captured via the owner's
own authenticated browser session (DevTools Network tab), one store at a time — **not** an
automated/scripted pull. Two real constraints worth recording:

- The card is scoped to whichever store is active in the portal's store switcher. Clicking inside
  the card's own state-level overview does not drill further — it just re-fetches the same
  two-state rollup (Oklahoma 2,993 orders/18 stores, Florida 479/6). Per-store city/zip detail
  only appears once the portal's store context is switched to a single store.
- The endpoint has an explicit `dd-att-key` device-attestation header on these calls — a strong
  signal DoorDash checks for a real attested browser, not just a valid session cookie. **Do not
  attempt to replay these captured requests from an automated/headless context** — they won't
  work (not bound to the capturing machine) and could draw unwanted attention to the account.
  This was never attempted; flagging it here so nobody tries it later.
- Individual `get_orders` records carry no delivery-address field at all (checked directly) —
  confirms destination geography is only ever available at this aggregated city/zip level,
  never per-order, anywhere in the merchant portal.

## Real per-store results (8 stores, owner-captured)

| Store | NSN | Destination breakdown | Counties/jurisdictions touched |
|---|---|---|---|
| Durant-US Hwy 70/22 | 5985 | Durant 437, Calera 66, Mead 13, Caddo 5, Kenefic 3, Colbert 2 | Bryan Co. only |
| Tecumseh | 33704 | Tecumseh 55, Shawnee 23, Earlsboro 4, Asher 2, Bethel Acres 2, McLoud 2 | **Pottawatomie + Seminole** |
| Harrah | 34222 | Harrah 32, McLoud 18 (merged `Mcloud`+`McLoud` casing split), Newalla 9, Wellston 5, Shawnee 3, Oklahoma City 3, Choctaw 3 | **Oklahoma + Pottawatomie + Lincoln + Cleveland (Newalla split)** |
| OKC-I240/Sooner | 20475 | Oklahoma City 144, Moore 9 | Oklahoma Co., small Cleveland Co. tail (~6%) |
| Ardmore (3708 or 24471 — not disambiguated, see below) | — | single entry: zip 73401, 221 orders | Carter Co. only |
| Ardmore (the other of 3708/24471) | — | Ardmore 122, Lone Grove 7 | Carter Co. only |
| Madill-Hwy 70 | 13113 | Madill 70, Kingston 9 | Marshall Co. only |
| Marietta | 33109 | single entry: zip 73448, 21 orders | Love Co. only |

Not disambiguated which exact NSN (3708 Ardmore-Broadway vs. 24471 Ardmore-Cooper/12th) produced
which of the two Ardmore rows — doesn't change the conclusion either way, since both show no
cross-county spread regardless of which is which.

## Verdict on the three hypotheses — all ruled out, for a more interesting reason

**Cross-state delivery (OK→TX): refuted directly, including by the best available test case.**
`constants.js`'s own `locationNotes` already documents Marietta as *"Near Oklahoma-Texas state
line. Traffic includes some interstate and cross-border travelers"* — i.e., the one store in the
fleet explicitly on record as having real cross-border customer activity. Its DoorDash delivery
footprint is **100% inside a single zip (73448, Marietta's own)**. If cross-state delivery doesn't
show up here, it isn't happening anywhere in this fleet. Durant, Ardmore, and Madill (all within a
short drive of the TX line) show the same thing — zero TX destinations.

**Tinker AFB proximity: not supported, but also not really tested.** No Midwest City or Del City
destination appears for Harrah or Sooner Rd/OKC (where the base-adjacent traffic would show up
geographically). Harrah's spread is real but explained entirely by ordinary county-line geography
(see below) — no military-specific signal in the data.

**Indian Tribal Land: not supported.** Nothing in any store's destination spread lines up with
reservation/tribal-jurisdiction boundaries specifically rather than ordinary county lines.

**What's actually real: destination-sourcing exposure tracks county-convergence geography, not
any of the three guesses.** Durant, Ardmore (both stores), Madill, and Marietta — all
geographically isolated within one county — show zero cross-jurisdiction delivery. Tecumseh and
Harrah — both sitting near where multiple county lines converge (Harrah: Oklahoma/Pottawatomie/
Lincoln/Cleveland; Tecumseh: Pottawatomie/Seminole) — show real, material cross-county spread.
That's a mundane, structural explanation that happens to be the correct one, not a special factor.

## The complication worth being honest about

The one DoorDash tax mismatch already independently verified in the original reconciliation work
(`memory/finding-doordash-reconciliation-2026-12-04.md`) is **store 3708 (Ardmore-Broadway)** — a
~$0.52 shortfall on a $39.82 order. Both Ardmore stores show **zero** cross-county delivery
exposure in this new data. So destination-sourcing does **not** explain that already-confirmed
mismatch — it needs a different explanation, and "unexplained"/cent-rounding (its original
classification) still stands as the best available one. The real destination-sourcing exposure
this investigation found (Harrah, Tecumseh) is a forward-looking risk signal for *future* orders
at those two stores, not a retroactive explanation for the one mismatch already on the books.

## What this doesn't change

- `classifyDoorDashRateMismatch`/`classifyRateMismatch` are unchanged — their State+County pattern
  check is still a property of OK/FL tax law, independent of which platform delivered the order,
  and still correctly returns `'unexplained'` for the store-3708 case and the other 28.
- No code change is implied by this finding on its own. It's a risk-tiering note: Harrah and
  Tecumseh are the two stores where a future real destination-sourcing mismatch is plausible on
  geography; the other six checked are not. Worth watching those two specifically, not building
  anything new from 8 manually-captured data points.

## Scope/limits of this investigation

8 of ~25 stores, chosen to directly test the owner's three named hypotheses plus a few
representative "isolated" stores for contrast — not a full-fleet survey, and not claimed as one.
Data is city/zip-level aggregate order counts only, captured manually by the owner through the
portal UI; no automated or scripted access to this endpoint was built or attempted, consistent
with the attestation-header risk noted above.
