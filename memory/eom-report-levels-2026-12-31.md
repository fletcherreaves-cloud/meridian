# Month-end food cost report: four depths (2026-12-31, v6.353)

Owner ask: "make different levels of this report ... It may solve my concerns with overwhelming some people", then "we do already have a draft
email that is highly abbreviated ... figure out how to make all of this play nicely with each other and make sense".

**One report, four depths, same numbers** (`src/engine/eom-levels.js`, screen `src/views/eom-levels-view.js`):

| Depth | For | Also is |
|---|---|---|
| Glance | one line on where the store stands | first thing a GM sees |
| Start here | three things at most, each once | the store message, the shared link's summary, the GM's My Store tab |
| Patterns | supervisors: what to coach | store message toggle "Patterns" |
| Everything | the full `formatDiagnosisReport` output | unchanged, names included |

Each role opens at its own depth (`levelForAltitude`); anyone can open the next. Copy and Print include every depth opened in that popup plus the one on screen (owner, 2026-12-31), and the popup names them above the buttons; someone who starts at Everything gets it only while it is open or once they click it.

## Rules and what they were measured on
All 27 stores, Sep to Dec 2026, `qsr_variance_stat` via the Management API.
- **every month**: same direction in each of the last 3 months by $50+, and no more than 1.5x the largest. A recount cannot fix it, so it never goes on the store's list.
- **came back**: last month off by about as much the other way. Last month's count was the wrong one.
- **new**: $100+ past the worst of the last 3 months. Only these Food items reach Start here (Food only is the owner's 2026-09-28 rule).
- **Number changes**: an item missing a row in any of the 3 months is read with its family (first five WRIN digits). Ice cream mix went
  06294-045 to -072 in November and looked new at about 20 stores; it has run short every month under both numbers.
- Class names changed spelling in November (`food` to `Food`): always compare through `normClass`.
- More than a quarter of items uncounted: no single item is called out.
- No past months loaded: the page says so instead of guessing.

## Decisions to keep straight
- **Names stay (owner decision, 2026-12-31: "Push report, keep names").** The preview took employee names off every version; he chose to keep
  them, so Everything shows who counted and who logged waste exactly as before, under the 2026-11-11 role-gate rule in CLAUDE.md. The short
  pages (Glance, Start here, Patterns) have no names because they are built from items, not from the findings' text. Do not re-propose removal.
- **Shared links** carry a small copy of past months and case sizes inside the stored `fob` JSON (`packHistory`), so a refresh rebuilds the same page
  with no schema or edge function change. Links made earlier have no copy and keep the recap they were sent with.
- The old recap's waste flags are not on Start here. They stay in Everything.
- `incomplete-count` lost its $25 floor: toys under $25 were on the count list but not in the systemic line (9 against 5 at one store).

## Not built
Item-number matching and month comparison inside Everything, an "I recounted this" button, a weekly item. Cheesy pizza seasoning is short at 18
of 27 stores, which points at setup or portions, not one store's count; a single store's page cannot see that.
