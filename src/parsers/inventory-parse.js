// @ts-nocheck
// ── Inventory parsing (WRIN master + manual XLSX parser) ───────────────────────
// #214: split out of views/inventory.js so the 76KB panel component can go fully
// lazy (App.js's lazyPanel()) without pipeline.js's static import of
// parseInventoryData (needed to parse an uploaded "Inventory Summary and Usage"
// workbook at file-drop time, synchronously, not lazily) dragging the whole panel
// back into the entry chunk — the exact INEFFECTIVE_DYNAMIC_IMPORT trap #207
// found for one-pager.js/above-store-onepager.js. pipeline.js imports from HERE
// now, never from views/inventory.js. views/inventory.js imports INV_MASTER/
// classifyInvArea back from here for its own use (formatXferQty at render time,
// and to classify the new auto-pulled qsr_inventory_summary rows the same way
// manual-upload rows always were — area was never actually upload-derived, it's
// always this WRIN lookup, so the cloud rows get identical treatment).
import { loadXLSX } from '../lib/xlsx-lazy.js';

// #248 — xlsx lazy-loaded (see lib/xlsx-lazy.js's header for the full rationale). This module's
// only XLSX use, sheet_to_json inside parseInventoryData below, always runs after the caller
// (App.js's handleFiles) has already produced `wb` via XLSX.read() — which itself only happens
// after handleFiles awaited ensureInventoryXLSXReady() below — so XLSX is always populated by
// the time parseInventoryData runs. parseInventoryData itself stays synchronous; no ripple to
// pipeline.js's buildDS/mergeDS callers.
let XLSX = null;
export async function ensureInventoryXLSXReady() {
  if (!XLSX) XLSX = await loadXLSX();
  return XLSX;
}

// ── Inventory Master — 298 items, sourced from Inventory_Master.xlsx ─────
// area: Stock Location (Service/Production/Promotional/Stockroom)
// ipu: Inner packs per case | ipc: Each per inner pack | upc: Each per case
// N/A (Ops Supply) entries excluded — not used in this module currently.
export const INV_MASTER = {
  '00001-705':{area:'Production',ipu:2,ipc:30,upc:60,uom:'EA'},
  '00002-678':{area:'Production',ipu:2,ipc:30,upc:60,uom:'EA'},
  '00003-623':{area:'Production',ipu:1,ipc:30,upc:30,uom:'EA'},
  '00004-849':{area:'Production',ipu:6,ipc:6,upc:36,uom:'LB'},
  '00005-086':{area:'Production',ipu:1,ipc:384,upc:384,uom:'EA'},
  '00006-465':{area:'Production',ipu:4,ipc:15,upc:60,uom:'EA'},
  '00008-044':{area:'Production',ipu:6,ipc:33,upc:198,uom:'EA'},
  '00009-304':{area:'Production',ipu:30,ipc:20,upc:600,uom:'FL OZ'},
  '00013-350':{area:'Production',ipu:8,ipc:176,upc:1408,uom:'EA'},
  '00014-243':{area:'Production',ipu:6,ipc:12,upc:72,uom:'EA'},
  '00015-100':{area:'Production',ipu:8,ipc:39,upc:312,uom:'EA'},
  '00016-160':{area:'Production',ipu:6,ipc:30,upc:180,uom:'EA'},
  '00018-022':{area:'Production',ipu:4,ipc:5,upc:20,uom:'LB'},
  '00019-008':{area:'Stockroom',ipu:1,ipc:75,upc:75,uom:'GAL'},
  '00021-086':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '00023-117':{area:'Service',ipu:36,ipc:20,upc:720,uom:'EA'},
  '00026-041':{area:'Production',ipu:24,ipc:1,upc:24,uom:'LB'},
  '00028-246':{area:'Production',ipu:10,ipc:1,upc:10,uom:'LB'},
  '00029-009':{area:'Production',ipu:12,ipc:4,upc:48,uom:'LB'},
  '00033-079':{area:'Service',ipu:6,ipc:20,upc:120,uom:'EA'},
  '00035-100':{area:'Service',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '00037-021':{area:'Service',ipu:1,ipc:500,upc:500,uom:'EA'},
  '00038-054':{area:'Service',ipu:1,ipc:500,upc:500,uom:'EA'},
  '00042-002':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '00043-126':{area:'Service',ipu:6,ipc:1000,upc:6000,uom:'EA'},
  '00044-026':{area:'Service',ipu:6,ipc:1000,upc:6000,uom:'EA'},
  '00045-237':{area:'Service',ipu:1,ipc:1680,upc:1680,uom:'EA'},
  '00046-048':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '00047-065':{area:'Service',ipu:1,ipc:2000,upc:2000,uom:'EA'},
  '00049-000':{area:'Service',ipu:1,ipc:2000,upc:2000,uom:'EA'},
  '00055-332':{area:'Production',ipu:30,ipc:20,upc:600,uom:'FL OZ'},
  '00056-000':{area:'Production',ipu:32,ipc:12,upc:384,uom:'OZ'},
  '00057-205':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '00060-134':{area:'Service',ipu:4,ipc:1,upc:4,uom:'GAL'},
  '00061-170':{area:'Service',ipu:4,ipc:1,upc:4,uom:'GAL'},
  '00062-190':{area:'Service',ipu:4,ipc:1,upc:4,uom:'GAL'},
  '00063-053':{area:'Production',ipu:6,ipc:7.1,upc:42.6,uom:'LB'},
  '00070-189':{area:'Production',ipu:6,ipc:25,upc:150,uom:'EA'},
  '00071-126':{area:'Production',ipu:3,ipc:108,upc:324,uom:'EA'},
  '00097-271':{area:'Production',ipu:2,ipc:500,upc:1000,uom:'EA'},
  '00116-251':{area:'Service',ipu:15,ipc:140,upc:2100,uom:'EA'},
  '00127-828':{area:'Production',ipu:8,ipc:1000,upc:8000,uom:'EA'},
  '00141-671':{area:'Production',ipu:1,ipc:250,upc:250,uom:'EA'},
  '00168-002':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '00193-522':{area:'Service',ipu:12,ipc:600,upc:7200,uom:'EA'},
  '00223-567':{area:'Service',ipu:16,ipc:450,upc:7200,uom:'EA'},
  '00255-012':{area:'Service',ipu:9,ipc:12,upc:108,uom:'FL OZ'},
  '00258-118':{area:'Production',ipu:4,ipc:125,upc:500,uom:'EA'},
  '00261-266':{area:'Service',ipu:18,ipc:65,upc:1170,uom:'EA'},
  '00268-293':{area:'Production',ipu:4,ipc:205,upc:820,uom:'EA'},
  '00269-005':{area:'Service',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '00284-166':{area:'Production',ipu:3,ipc:1000,upc:3000,uom:'EA'},
  '00285-857':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '00289-624':{area:'Production',ipu:2,ipc:230,upc:460,uom:'EA'},
  '00297-239':{area:'Production',ipu:6,ipc:117,upc:702,uom:'EA'},
  '00311-298':{area:'Production',upc:720,uom:'EA'},
  '00396-103':{area:'Production',uom:'EA'},
  '00397-217':{area:'Service',ipu:6,ipc:50,upc:300,uom:'EA'},
  '00406-031':{area:'Service',ipu:12,ipc:15,upc:180,uom:'OZ'},
  '00407-958':{area:'Production',ipu:18,ipc:48,upc:864,uom:'EA'},
  '00408-280':{area:'Service',ipu:1,ipc:350,upc:350,uom:'EA'},
  '00409-239':{area:'Service',ipu:1,ipc:350,upc:350,uom:'EA'},
  '00410-065':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '00411-012':{area:'Service',ipu:8,ipc:50,upc:400,uom:'EA'},
  '00419-008':{area:'Service',ipu:1,ipc:204,upc:204,uom:'EA'},
  '00486-002':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '00507-009':{area:'Production',ipu:8,ipc:80,upc:640,uom:'EA'},
  '00510-189':{area:'Service',ipu:2,ipc:24,upc:48,uom:'EA'},
  '00555-072':{area:'Service',ipu:8,ipc:4,upc:32,uom:'LB'},
  '00634-128':{area:'Promotional'},
  '00634-131':{area:'Promotional'},
  '00634-134':{area:'Promotional'},
  '00634-137':{area:'Promotional'},
  '00634-140':{area:'Promotional'},
  '00634-143':{area:'Promotional'},
  '00659-311':{area:'Promotional'},
  '00659-314':{area:'Promotional'},
  '00659-317':{area:'Promotional'},
  '00695-036':{area:'Production',ipu:6,ipc:2,upc:12,uom:'LB'},
  '00723-036':{area:'Service',ipu:1,ipc:50,upc:50,uom:'EA'},
  '00968-030':{area:'Production',ipu:10,ipc:6,upc:60,uom:'OZ'},
  '01000-027':{area:'Production',ipu:1,ipc:128,upc:128,uom:'EA'},
  '01004-066':{area:'Production',ipu:8,ipc:16,upc:128,uom:'FL OZ'},
  '01116-366':{area:'Production',ipu:30,ipc:20,upc:600,uom:'FL OZ'},
  '01637-095':{area:'Production',ipu:8,ipc:29,upc:232,uom:'EA'},
  '01665-040':{area:'Service',ipu:12,ipc:117,upc:1404,uom:'EA'},
  '01668-010':{area:'Production',ipu:8,ipc:29,upc:232,uom:'EA'},
  '01835-026':{area:'Production',ipu:1,ipc:2000,upc:2000,uom:'EA'},
  '01945-023':{area:'Service',ipu:2,ipc:1.25,upc:2.5,uom:'GAL'},
  '02113-109':{area:'Service',ipu:30,ipc:71,upc:2130,uom:'EA'},
  '02232-027':{area:'Production',ipu:12,ipc:3,upc:36,uom:'LB'},
  '02335-025':{area:'Production',ipu:1,ipc:100,upc:100,uom:'EA'},
  '02373-015':{area:'Service',ipu:1,ipc:40,upc:40,uom:'EA'},
  '02380-000':{area:'Service',ipu:1,ipc:200,upc:200,uom:'EA'},
  '02391-006':{area:'Production',ipu:2,ipc:1,upc:2,uom:'CONT'},
  '02393-055':{area:'Service',upc:500,uom:'EA'},
  '02400-012':{area:'Production',ipu:1,ipc:86,upc:86,uom:'EA'},
  '02407-015':{area:'Service',upc:750,uom:'EA'},
  '02448-048':{area:'Production',ipu:6,ipc:102,upc:612,uom:'FL OZ'},
  '02545-000':{area:'Service'},
  '02562-036':{area:'Production'},
  '02563-022':{area:'Production'},
  '02589-234':{area:'Production',ipu:1,ipc:35,upc:35,uom:'LB'},
  '02589-240':{area:'Production',ipu:1,ipc:1500,upc:1500,uom:'LB'},
  '02599-060':{area:'Production',ipu:6,ipc:12,upc:72,uom:'EA'},
  '02601-112':{area:'Service',ipu:6,ipc:33,upc:198,uom:'FL OZ'},
  '02601-126':{area:'Service',ipu:6,ipc:33,upc:198,uom:'FL OZ'},
  '02649-016':{area:'Production',ipu:12,ipc:36,upc:432,uom:'EA'},
  '02656-017':{area:'Production',ipu:2,ipc:250,upc:500,uom:'EA'},
  '02679-243':{area:'Production',ipu:12,ipc:27,upc:324,uom:'FL OZ'},
  '02813-084':{area:'Production',ipu:7,ipc:16,upc:112,uom:'EA'},
  '02816-015':{area:'Service',ipu:1,ipc:408,upc:408,uom:'EA'},
  '02861-064':{area:'Service',ipu:1,ipc:350,upc:350,uom:'EA'},
  '02896-051':{area:'Service',ipu:2,ipc:2,upc:4,uom:'GAL'},
  '02913-033':{area:'Production',ipu:4,ipc:48,upc:192,uom:'EA'},
  '03096-000':{area:'Production',ipu:1,ipc:2000,upc:2000,uom:'EA'},
  '03114-143':{area:'Production',ipu:12,ipc:24,upc:288,uom:'EA'},
  '03168-048':{area:'Service',ipu:1,ipc:575,upc:575,uom:'EA'},
  '03210-064':{area:'Production',ipu:2,ipc:120,upc:240,uom:'EA'},
  '03222-000':{area:'Service',ipu:1,ipc:160,upc:160,uom:'EA'},
  '03248-059':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '03268-000':{area:'Service',ipu:1,ipc:84,upc:84,uom:'EA'},
  '03317-084':{area:'Production'},
  '03317-091':{area:'Production'},
  '03360-006':{area:'Production'},
  '03399-015':{area:'Service',ipu:1,ipc:408,upc:408,uom:'EA'},
  '03470-015':{area:'Service',ipu:6,ipc:3,upc:18,uom:'LB'},
  '03471-028':{area:'Service',ipu:12,ipc:1,upc:12,uom:'LB'},
  '03490-087':{area:'Production',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '03492-023':{area:'Service',ipu:10,ipc:100,upc:1000,uom:'EA'},
  '03496-098':{area:'Production',ipu:15,ipc:2,upc:30,uom:'LB'},
  '03561-036':{area:'Service',ipu:1,ipc:204,upc:204,uom:'EA'},
  '03569-093':{area:'Service',ipu:4,ipc:62,upc:248,uom:'FL OZ'},
  '03594-733':{area:'Production',ipu:5,ipc:220,upc:1100,uom:'EA'},
  '03761-164':{area:'Production',ipu:4,ipc:275,upc:1100,uom:'EA'},
  '03761-310':{area:'Production',ipu:4,ipc:275,upc:1100,uom:'EA'},
  '03876-048':{area:'Service',ipu:1,ipc:2.5,upc:2.5,uom:'GAL'},
  '03910-050':{area:'Production',ipu:6,ipc:275,upc:1650,uom:'EA'},
  '03952-102':{area:'Production',ipu:18,ipc:2.2,upc:39.6,uom:'LB'},
  '04170-070':{area:'Service',ipu:2,ipc:1.25,upc:2.5,uom:'GAL'},
  '04331-012':{area:'Service',ipu:1,ipc:2.5,upc:2.5,uom:'GAL'},
  '04334-006':{area:'Service',ipu:1,ipc:2.5,upc:2.5,uom:'GAL'},
  '04393-012':{area:'Service',ipu:2,ipc:2,upc:4,uom:'GAL'},
  '04498-076':{area:'Production',ipu:2,ipc:500,upc:1000,uom:'EA'},
  '04607-143':{area:'Service',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '04645-006':{area:'Service',ipu:6,ipc:1,upc:6,uom:'CONT'},
  '04843-021':{area:'Production',ipu:1,ipc:3,upc:3,uom:'GAL'},
  '05116-063':{area:'Service',ipu:16,ipc:2,upc:32,uom:'LB'},
  '05175-001':{area:'Production',ipu:2,ipc:120,upc:240,uom:'EA'},
  '05255-060':{area:'Service',ipu:2,ipc:2.5,upc:5,uom:'GAL'},
  '05358-013':{area:'Production',ipu:18,ipc:12,upc:216,uom:'EA'},
  '05370-012':{area:'Service',ipu:2,ipc:5,upc:10,uom:'L'},
  '05429-596':{area:'Production',ipu:4,ipc:750,upc:3000,uom:'EA'},
  '05550-142':{area:'Service',ipu:1,ipc:200,upc:200,uom:'EA'},
  '05565-404':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '05582-313':{area:'Production',ipu:6,ipc:165,upc:990,uom:'EA'},
  '05582-315':{area:'Production',ipu:6,ipc:165,upc:990,uom:'EA'},
  '05750-019':{area:'Service',ipu:1,ipc:125,upc:125,uom:'EA'},
  '05776-003':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '05792-103':{area:'Service',ipu:6,ipc:33,upc:198,uom:'FL OZ'},
  '05869-005':{area:'Production',ipu:2,ipc:1000,upc:2000,uom:'EA'},
  '05906-009':{area:'Service',ipu:2,ipc:2,upc:4,uom:'GAL'},
  '06008-009':{area:'Service',ipu:2,ipc:2,upc:4,uom:'GAL'},
  '06043-009':{area:'Production',ipu:1,ipc:920,upc:920,uom:'EA'},
  '06070-080':{area:'Production',ipu:2,ipc:30,upc:60,uom:'EA'},
  '06294-045':{area:'Service',ipu:2,ipc:2.5,upc:5,uom:'GAL'},
  '06373-484':{area:'Service',ipu:20,ipc:40,upc:800,uom:'EA'},
  '06373-641':{area:'Service',ipu:20,ipc:40,upc:800,uom:'EA'},
  '06452-008':{area:'Production',ipu:2,ipc:1000,upc:2000,uom:'EA'},
  '06842-107':{area:'Service',ipu:1,ipc:40,upc:40,uom:'EA'},
  '07312-064':{area:'Production',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '07353-069':{area:'Production',ipu:20,ipc:130,upc:2600,uom:'EA'},
  '07421-079':{area:'Service',ipu:6,ipc:33,upc:198,uom:'FL OZ'},
  '07500-113':{area:'Production',ipu:2,ipc:1000,upc:2000,uom:'EA'},
  '07533-009':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '07554-073':{area:'Production',ipu:4,ipc:160,upc:640,uom:'EA'},
  '07559-107':{area:'Service',ipu:9,ipc:12,upc:108,uom:'FL OZ'},
  '07633-076':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '07634-375':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '07634-418':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '07812-076':{area:'Production',ipu:1,ipc:350,upc:350,uom:'EA'},
  '08200-116':{area:'Production',ipu:6,ipc:117,upc:702,uom:'EA'},
  '08235-106':{area:'Production',ipu:6,ipc:275,upc:1650,uom:'EA'},
  '08235-126':{area:'Production',ipu:6,ipc:275,upc:1650,uom:'EA'},
  '08257-018':{area:'Production',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '08498-022':{area:'Production',ipu:32,ipc:12,upc:384,uom:'EA'},
  '08549-026':{area:'Service',ipu:1,ipc:100,upc:100,uom:'EA'},
  '08551-000':{area:'Stockroom',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '08731-041':{area:'Service',ipu:1,ipc:350,upc:350,uom:'EA'},
  '08759-009':{area:'Service',ipu:1,ipc:2,upc:2,uom:'GAL'},
  '10195-005':{area:'Service'},
  '10454-015':{area:'Production',ipu:2,ipc:1000,upc:2000,uom:'EA'},
  '10537-004':{area:'Production',ipu:12,ipc:24,upc:288,uom:'EA'},
  '10726-000':{area:'Production',ipu:1,ipc:5,upc:5,uom:'GAL'},
  '10958-550':{area:'Service',ipu:2,ipc:500,upc:1000,uom:'EA'},
  '10979-009':{area:'Production',ipu:4,ipc:1,upc:4,uom:'CONT'},
  '10989-014':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '11671-049':{area:'Production',ipu:8,ipc:16,upc:128,uom:'EA'},
  '11765-110':{area:'Service',ipu:20,ipc:42,upc:840,uom:'EA'},
  '11766-121':{area:'Service',ipu:20,ipc:32,upc:640,uom:'EA'},
  '11766-128':{area:'Service',ipu:20,ipc:32,upc:640,uom:'EA'},
  '11767-108':{area:'Service',ipu:20,ipc:30,upc:600,uom:'EA'},
  '11859-013':{area:'Production',upc:450,uom:'EA'},
  '12197-000':{area:'Production',ipu:36,ipc:1,upc:36,uom:'LB'},
  '12206-015':{area:'Production',ipu:6,ipc:75,upc:450,uom:'EA'},
  '12793-001':{area:'Production',ipu:3,ipc:1000,upc:3000,uom:'EA'},
  '12910-005':{area:'Production',ipu:8,ipc:64,upc:512,uom:'EA'},
  '12911-003':{area:'Production',ipu:4,ipc:63,upc:252,uom:'EA'},
  '12911-004':{area:'Production',ipu:8,ipc:64,upc:512,uom:'EA'},
  '12944-006':{area:'Production',ipu:4,ipc:65,upc:260,uom:'EA'},
  '13229-425':{area:'Service',ipu:2,ipc:500,upc:1000,uom:'EA'},
  '13257-001':{area:'Service',ipu:1,ipc:32,upc:32,uom:'EA'},
  '13334-033':{area:'Service',ipu:4,ipc:500,upc:2000,uom:'EA'},
  '13334-035':{area:'Service',ipu:4,ipc:200,upc:800,uom:'EA'},
  '13334-037':{area:'Service',ipu:4,ipc:200,upc:800,uom:'EA'},
  '13480-000':{area:'Production'},
  '13595-001':{area:'Promotional'},
  '13825-006':{area:'Service',ipu:1,ipc:165,upc:165,uom:'EA'},
  '13826-001':{area:'Service',upc:1590,uom:'EA'},
  '13839-003':{area:'Promotional'},
  '14633-000':{area:'Service',ipu:2,ipc:24,upc:48,uom:'EA'},
  '14762-002':{area:'Service',ipu:15,ipc:117,upc:1755,uom:'EA'},
  '15423-010':{area:'Production',ipu:6,ipc:75,upc:450,uom:'EA'},
  '15610-000':{area:'Production',ipu:8,ipc:16,upc:128,uom:'FL OZ'},
  '15635-004':{area:'Production',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '15737-073':{area:'Service',ipu:20,ipc:41,upc:820,uom:'EA'},
  '15831-002':{area:'Service',ipu:20,ipc:80,upc:1600,uom:'EA'},
  '15832-014':{area:'Service',ipu:20,ipc:59,upc:1180,uom:'EA'},
  '15833-032':{area:'Service',ipu:20,ipc:42,upc:840,uom:'EA'},
  '15849-065':{area:'Service',ipu:2,ipc:500,upc:1000,uom:'EA'},
  '15886-003':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '15887-002':{area:'Production',ipu:5,ipc:1000,upc:5000,uom:'EA'},
  '16045-014':{area:'Service',ipu:1,ipc:250,upc:250,uom:'EA'},
  '16631-002':{area:'Promotional'},
  '17161-001':{area:'Promotional'},
  '17168-002':{area:'Promotional'},
  '17451-000':{area:'Production',ipu:8,ipc:16,upc:128,uom:'FL OZ'},
  '17863-000':{area:'Production',ipu:1,ipc:1000,upc:1000,uom:'EA'},
  '17981-001':{area:'Promotional'},
  '18000-001':{area:'Production',ipu:2,ipc:1000,upc:2000,uom:'EA'},
  '18838-000':{area:'Service',ipu:20,ipc:40,upc:800,uom:'EA'},
  '18895-000':{area:'Service',ipu:12,ipc:1,upc:12,uom:'Bag'},
  '18896-000':{area:'Service',ipu:12,ipc:1,upc:12,uom:'Bag'},
  '18985-008':{area:'Service',ipu:12,ipc:18,upc:216,uom:'OZ'},
  '19100-001':{area:'Promotional'},
  '19174-001':{area:'Promotional'},
  '19174-002':{area:'Promotional'},
  '19179-001':{area:'Production',ipu:8,ipc:110,upc:880,uom:'EA'},
  '19199-000':{area:'Promotional'},
  '19199-001':{area:'Promotional'},
  '19199-002':{area:'Promotional'},
  '19256-000':{area:'Promotional'},
  '19256-001':{area:'Promotional'},
  '19265-000':{area:'Promotional'},
  '19265-001':{area:'Promotional'},
  '19265-002':{area:'Promotional'},
  '19265-003':{area:'Promotional'},
  '19281-007':{area:'Production',ipu:2,ipc:20,upc:40,uom:'EA'},
  '19285-008':{area:'Production',ipu:4,ipc:160,upc:640,uom:'EA'},
  '19300-001':{area:'Production',ipu:16,ipc:283.5,upc:4536,uom:'G'},
  '19303-006':{area:'Production',ipu:8,ipc:16,upc:128,uom:'FL OZ'},
  '19308-000':{area:'Promotional'},
  '19309-002':{area:'Promotional'},
  '19315-005':{area:'Promotional'},
  '19358-000':{area:'Promotional'},
  '19471-000':{area:'Service',ipu:2,ipc:250,upc:500,uom:'EA'},
  '19588-000':{area:'Promotional'},
  '19588-002':{area:'Promotional'},
  '19588-003':{area:'Promotional'},
  '19647-000':{area:'Production',ipu:4,ipc:108,upc:432,uom:'EA'},
  '19649-000':{area:'Production',ipu:4,ipc:108,upc:432,uom:'EA'},
  '19651-000':{area:'Service',ipu:350,ipc:1,upc:350,uom:'EA'},
  '19725-000':{area:'Promotional'},
  '19774-001':{area:'Service',ipu:12,ipc:1,upc:12,uom:'Bag'},
  '19804-006':{area:'Service',ipu:6,ipc:32,upc:192,uom:'FL OZ'},
  '19809-002':{area:'Service',ipu:4,ipc:25.36,upc:101.44,uom:'FL OZ'},
  '19811-000':{area:'Service',ipu:4,ipc:64,upc:256,uom:'FL OZ'},
  '19812-000':{area:'Service',ipu:4,ipc:64,upc:256,uom:'FL OZ'},
  '19813-000':{area:'Service',ipu:4,ipc:64,upc:256,uom:'FL OZ'},
  '19844-000':{area:'Promotional'},
  '19868-007':{area:'Promotional'},
  '19872-280':{area:'Promotional',ipu:1,ipc:150,upc:150,uom:'EA'},
  '19872-310':{area:'Promotional'},
  '19872-311':{area:'Promotional'},
  '19872-312':{area:'Promotional'},
  '19872-313':{area:'Promotional'},
  '19872-314':{area:'Promotional',ipu:1,ipc:150,upc:150,uom:'EA'},
  '19872-315':{area:'Promotional',ipu:1,ipc:150,upc:150,uom:'EA'},
  '19872-316':{area:'Promotional',ipu:1,ipc:150,upc:150,uom:'EA'},
  '19966-000':{area:'Promotional'},
  '20105-000':{area:'Service',ipu:5,ipc:2,upc:10,uom:'LB'},
  '20121-000':{area:'Service',ipu:15,ipc:112,upc:1680,uom:'EA'},
  '20122-000':{area:'Service',ipu:10,ipc:112,upc:1120,uom:'EA'},
  '20159-000':{area:'Promotional',ipu:1,ipc:300,upc:300,uom:'EA'},
  '20175-000':{area:'Promotional'},
  '20175-001':{area:'Promotional'},
  '20243-000':{area:'Service'},
  '20286-000':{area:'Promotional'},
};
// Resolve area from INV_MASTER first, then fall back to keyword matching
export function classifyInvArea(wrin, desc){
  const m=INV_MASTER[wrin];
  if(m&&(m.area==='Service'||m.area==='Production'))return m.area;
  // Fallback keywords for items not in master
  const d=(desc||'').toLowerCase()+' ';
  if(INV_PROD_KW.some(k=>d.includes(k)))return'Production';
  if(INV_SVC_KW.some(k=>d.includes(k)))return'Service';
  return'Other';
}

const INV_PROD_KW=['wrap','crtn','carton','fry box','label','lbl','bowl','ngt',
  'nugget','platter','pouch','liner','base','4 n 1','generic','con ','strip',
  'container','boat','gravy'];
const INV_SVC_KW=['straw','lid','cup','carrier','drink','napkin','cutlery',
  'spoon','tray','insert','sleeve','fntn','fountain','mccafe','mcfe','bag '];
// classifyInvArea now uses INV_MASTER (see above)
export function parseInvUOM(uom){
  const s=String(uom||'');
  // Case sizes >= 1,000 are written with a thousands comma ("Each / 23,400") and a few are fractional ("Gallon / 2.5"); \d+ alone read those as 23 and 2.
  const m=s.match(/\/\s*(\d[\d,]*(?:\.\d+)?)/);
  return{caseSize:m?parseFloat(m[1].replace(/,/g,'')):1,unitType:s.split('/')[0].trim()};
}
// Money/number cell -> number, or null when blank / not numeric. QSRSoft's "Display as Cases"
// export writes Cost as a "$9.93" STRING (the older numeric-cost export did not), and
// parseFloat("$9.93") is NaN -- which the old `parseFloat(x)||0` silently turned into a cost of 0
// for every row of the file (measured on a real 2026-11 export: 472 of 472 rows cost 0).
const _invNum=v=>{
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  const s=String(v==null?'':v).replace(/[$,\s]/g,'');
  if(s==='')return null;
  const n=parseFloat(s);
  return Number.isFinite(n)?n:null;
};
// The export's own title cell is "<loc>_Inventory Summary and Usage_<start>_to_<end>" -- the
// filename carries the same text, but a renamed file loses it, the sheet does not.
const _INV_WIN_RE=/(\d{4}-\d{2}-\d{2})\s*_?\s*to\s*_?\s*(\d{4}-\d{2}-\d{2})/i;
export function parseInventoryData(wb, filename){
  const fn=filename||'';
  const sh=wb.SheetNames.find(s=>s.toLowerCase().includes('inventory'))||wb.SheetNames[0];
  if(!sh)return[];
  const raw=XLSX.utils.sheet_to_json(wb.Sheets[sh],{header:1,defval:''});
  // Find header row (contains 'WRIN')
  let hi=0;
  for(let i=0;i<Math.min(raw.length,10);i++){if(String(raw[i][0]||'').toUpperCase().includes('WRIN')){hi=i;break;}}
  // Store + window: the filename's leading number ("3708 - ..." the old convention, and
  // "05183_Inventory Summary and Usage_..." the real export's own), else the sheet's title cell.
  const title=hi>0?String(raw[0]&&raw[0][0]||''):'';
  const locMatch=fn.match(/^(\d{4,7})\s*[-\u2013_]/)||title.match(/^(\d{4,7})\s*[-\u2013_]/);
  const loc=locMatch?String(parseInt(locMatch[1],10)):null;
  const win=title.match(_INV_WIN_RE)||fn.match(_INV_WIN_RE);
  const winStart=win?win[1]:null, winEnd=win?win[2]:null;
  // "Display as Cases: true|Yes" in the metadata row: quantities are in CASES (Cost is per case).
  // Absent => null, and the historical filename heuristic below decides.
  let displayAsCases=null;
  for(let i=0;i<hi;i++){const m=String(raw[i]&&raw[i][0]||'').match(/Display as Cases?:\s*(true|yes|false|no)/i);if(m){displayAsCases=/^(true|yes)$/i.test(m[1]);break;}}
  // Detect Display as Each vs Display as Case from filename
  // Each-format files have usageDay in eaches/day — must divide by caseSize for cases
  const isEachFmt=fn.toLowerCase().includes('each')||fn.toLowerCase().includes('_ea');
  const hdrs=raw[hi].map(h=>String(h||'').trim());
  const ci=n=>{const i=hdrs.findIndex(h=>h.toLowerCase().includes(n.toLowerCase()));return i>=0?i:-1;};
  const C={wrin:ci('WRIN'),desc:ci('Desc'),class_:ci('Class'),uom:ci('UOM'),cost:ci('Cost'),
    startInv:ci('Starting'),purch:ci('Purch'),xfer:ci('Transf'),waste:ci('Waste'),endInv:ci('Ending'),
    actualUsage:ci('Actual Usage'),usageDay:ci('Usage /Day'),usage1000:ci('Usage /$1000'),daysSupply:ci('Days')};
  const cell=(r,c)=>c>=0?r[c]:'';
  const rows=[];
  for(let i=hi+1;i<raw.length;i++){
    const r=raw[i];
    const wrin=String(r[C.wrin]||'').trim();
    if(!wrin||!wrin.match(/\d/))continue;
    const desc=String(r[C.desc]||'').trim();
    const class_=String(r[C.class_]||'').trim();
    const uomRaw=String(r[C.uom]||'').trim();
    const{caseSize,unitType}=parseInvUOM(uomRaw);
    const n={cost:_invNum(cell(r,C.cost)),startInv:_invNum(cell(r,C.startInv)),purchases:_invNum(cell(r,C.purch)),
      endInv:_invNum(cell(r,C.endInv)),actualUsage:_invNum(cell(r,C.actualUsage)),
      usageDay:_invNum(cell(r,C.usageDay)),daysSupply:_invNum(cell(r,C.daysSupply))};
    const usageDay=n.usageDay||0;
    const usage1000=_invNum(cell(r,C.usage1000))||0;
    const daysSupply=n.daysSupply||0;
    const cost=n.cost||0;
    const area=classifyInvArea(wrin,desc);
    const inactive=usageDay===0&&daysSupply>0;
    rows.push({loc,wrin,description:desc,class_,uom:uomRaw,caseSize,unitType,cost,
      usageDay,usage1000,daysSupply,area,inactive,
      eachFmt:isEachFmt,   // true = usageDay is in eaches/day, false = cases/day
      actualUsage:n.actualUsage||0,
      startingInv:n.startInv||0,
      endingInv:n.endInv||0,
      // Save-to-Supabase side (src/lib/inventory-summary-map.js): blanks stay null, not 0, and the
      // window/units the workbook itself declares travel with each row.
      purchases:n.purchases||0, nullable:n, winStart, winEnd, displayAsCases
    });
  }
  return rows;
}

// ── On-Hand Inventory / Variance Stat manual-upload parsers ────────────────────
// QSRSoft Operator Security Notice compliance pause (2026-11-16, CLAUDE.md) took the automated
// qsrsoft-onhand-pull.yml / qsrsoft-variance-pull.yml offline -- the EOM count-PROGRESS signal
// (stream-freshness.js's 'onHand', "QSRSoft On-Hand (EOM count progress)") and the EOM
// variance-DIAGNOSIS signal ('variance', "QSRSoft Variance Stat (EOM diagnosis)"). Neither had a
// manual-upload fallback; these two parsers are it.
//
// QSRSoft's own "On Hand Inventory" and "Variance Stat" reports (v3.myqsrsoft.com/cimt/
// inventory/on-hand-inventory, .../stat-variance) can be exported to xlsx by a logged-in person
// -- the sanctioned, compliant path the 2026-11-16 notice itself names (a person using their own
// login, not a credential-scraping bot). Measured against real exports (store 0005183,
// 2026-11-28):
//   On-Hand   row1 title "05183_On Hand Inventory_2026-11-28" (loc + report date)
//             row2 "Class: All | In Active Recipe: All" (filter metadata, ignored)
//             row4 WRIN | Description | Class | Recipe | Case | Pack | Loose | Total Units |
//                  Unit Price | On Hand Amt | Last Counted | Last Submitted
//   Variance  row1 title "05183_Variance Stat_2026-11-01_to_2026-11-28" (loc + date range)
//             row2 "Period: Monthly | Class: All"
//             row4 Class | WRIN | Description | Raw Waste | Completed Waste | Expected Usage |
//                  Actual Usage | Variance | Yield | $ Difference | % Net
// Browsers/OSes commonly rewrite a saved FILENAME's spaces to underscores ("On_Hand_Inventory"
// instead of "On Hand Inventory") -- the exact filename drift that silently broke this file's
// own Inventory Summary & Usage detection (fixed in the same pass, parsers/index.js). Detection
// for both is therefore CONTENT-first (the header row, never renamed by the OS) via
// detectOnHandWorkbook()/detectVarianceWorkbook() below, with the filename only a secondary
// hint for loc/period -- see parsers/index.js's detectType().
//
// Both produce rows in the EXACT shape their cloud-loader counterpart already returns
// (loadQsrOnHand/loadQsrVarianceStat, src/lib/supabase.js), so every existing consumer of that
// shape (src/engine/eom-inventory.js's computeCountProgress/diagnoseIncompleteCount,
// weekly-count-status-report.js, eom-dashboard.js) needs no change to accept a manually-uploaded
// row alongside a cloud-pulled one -- see mergeManualGapFill() (eom-inventory.js) for the
// "manual never overrides a (loc,wrin) the cloud already covers" merge itself.
//
// Honest gaps (never fabricated -- left null, matching this app's existing active==null
// "field absent, not a measured false" precedent for pre-migration qsr_onhand rows):
//   - On-Hand: `active` (active_in_recipe) -- not exposed by this report; "Recipe" (Yes/No) is
//     a DIFFERENT flag (dispatch16's recipe_item / Topic-6 rescue), mapped to `recipeItem` only.
//   - Variance: `yieldLo`/`yieldHi` (the yield STANDARD band, from a separate API the manual
//     report doesn't expose) and `rawItemId` (an internal id this report doesn't carry).
//   - Both: `updatedAt` is this parse's own timestamp (when the file was uploaded), not a pull
//     time -- there is no live pull for a manually-uploaded row.

// Content-sniff cell reader with NO dependency on this module's own lazily-readied `XLSX`
// binding. parsers/index.js's detectType() calls detectOnHandWorkbook/detectVarianceWorkbook
// (below) from a context that only guarantees ITS OWN XLSX is ready (ensureParsersXLSXReady) --
// not this module's (ensureInventoryXLSXReady). Measured live (2026-11-28): 12 of 13 existing
// test files that call ensureParsersXLSXReady never also call ensureInventoryXLSXReady, and one
// of them crashed the moment detectType() reached these two new checks with this module's own
// XLSX still null. Reading cells directly off the already-parsed `wb`'s own cell-reference
// format sidesteps the cross-module readiness coupling entirely, rather than requiring every
// future test (or production call site) to remember both ready-calls. parseOnHandData/
// parseVarianceData below are unaffected and keep using XLSX.utils as normal -- production only
// ever reaches those AFTER both ensureXXXReady() promises have resolved (App.js's handleFiles).
function _colLetter(n) { // 0-indexed -> 'A','B',...,'Z','AA',...
  let s = '', i = n + 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}
export function _cellRowsNoUtils(ws, maxRow = 12, maxCol = 14) {
  const rows = [];
  for (let r = 1; r <= maxRow; r++) {
    const row = [];
    for (let c = 0; c < maxCol; c++) {
      const cell = ws[_colLetter(c) + r];
      row.push(cell ? cell.v : '');
    }
    rows.push(row);
  }
  return rows;
}

export function _findHeaderRowByNeedles(raw, needles) {
  for (let i = 0; i < Math.min(raw.length, 12); i++) {
    const cells = (raw[i] || []).map(c => String(c || '').trim().toLowerCase());
    if (needles.every(n => cells.includes(n))) return i;
  }
  return -1;
}

const _numOrNull = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

// "11/28/2026 12:32" -> local-midnight Date, matching supabase.js's _fromISO convention
// (date-only -- countedDate() in eom-inventory.js only ever compares dates, never times, so the
// time-of-day half of this export's timestamp is intentionally dropped).
function _parseExportDate(v) {
  const m = String(v || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const mm = String(m[1]).padStart(2, '0'), dd = String(m[2]).padStart(2, '0');
  return new Date(`${m[3]}-${mm}-${dd}T00:00:00`);
}

// Title row looks like "05183_On Hand Inventory_2026-11-28" or
// "05183_Variance Stat_2026-11-01_to_2026-11-28" (loc + a date or date range) -- pulls both out
// of whichever of the title row or the filename actually has them, since either can be missing
// (a re-saved file may lose its title row's exact text if re-typed by hand). Period is always
// the FIRST YYYY-MM found -- for a variance file's date range, that's the range's start month,
// matching qsrsoft-variance-pull.mjs's own per-month period key convention.
function _parseLocAndPeriod(titleText, filename) {
  const hay = `${titleText || ''} ${filename || ''}`;
  const locM = hay.match(/(\d{4,7})/);
  const dateM = hay.match(/(\d{4})-(\d{2})-(\d{2})/);
  return {
    loc: locM ? String(parseInt(locM[1], 10)) : null,
    period: dateM ? `${dateM[1]}-${dateM[2]}` : null,
  };
}

const ONHAND_HEADER_NEEDLES = ['wrin', 'last counted'];

export function detectOnHandWorkbook(wb) {
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return false;
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return false;
  return _findHeaderRowByNeedles(_cellRowsNoUtils(ws), ONHAND_HEADER_NEEDLES) >= 0;
}

export function parseOnHandData(wb, filename) {
  const sh = wb.SheetNames[0];
  if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, ONHAND_HEADER_NEEDLES);
  if (hi < 0) return [];
  const { loc, period } = _parseLocAndPeriod(raw[0] && raw[0][0], filename);
  if (!loc || !period) return [];

  const hdrs = (raw[hi] || []).map(h => String(h || '').trim());
  const ci = name => { const i = hdrs.findIndex(h => h.toLowerCase() === name); return i >= 0 ? i : -1; };
  const C = {
    wrin: ci('wrin'), desc: ci('description'), cls: ci('class'), recipe: ci('recipe'),
    cases: ci('case'), packs: ci('pack'), loose: ci('loose'), totalUnits: ci('total units'),
    unitPrice: ci('unit price'), onHandAmt: ci('on hand amt'),
    lastCounted: ci('last counted'), lastSubmitted: ci('last submitted'),
  };
  if (C.wrin < 0) return [];

  const updatedAt = new Date().toISOString();
  const rows = [];
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const wrin = String(r[C.wrin] || '').trim();
    if (!wrin || !/\d/.test(wrin)) continue;
    const recipeRaw = C.recipe >= 0 ? String(r[C.recipe] || '').trim() : '';
    rows.push({
      loc, period, wrin,
      descr: C.desc >= 0 ? (r[C.desc] ?? null) : null,
      cls: C.cls >= 0 ? (r[C.cls] ?? null) : null,
      cases: _numOrNull(r[C.cases]), packs: _numOrNull(r[C.packs]), loose: _numOrNull(r[C.loose]),
      totalUnits: _numOrNull(r[C.totalUnits]), unitPrice: _numOrNull(r[C.unitPrice]), onHandAmt: _numOrNull(r[C.onHandAmt]),
      active: null, // not exposed by this manual export -- honest gap, never fabricated
      recipeItem: recipeRaw ? recipeRaw.toLowerCase() === 'yes' : null,
      lastCounted: C.lastCounted >= 0 ? _parseExportDate(r[C.lastCounted]) : null,
      lastSubmitted: C.lastSubmitted >= 0 ? _parseExportDate(r[C.lastSubmitted]) : null,
      updatedAt,
    });
  }
  return rows;
}

const VARIANCE_HEADER_NEEDLES = ['wrin', 'variance', '% net'];

export function detectVarianceWorkbook(wb) {
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return false;
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return false;
  return _findHeaderRowByNeedles(_cellRowsNoUtils(ws), VARIANCE_HEADER_NEEDLES) >= 0;
}

export function parseVarianceData(wb, filename) {
  const sh = wb.SheetNames[0];
  if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, VARIANCE_HEADER_NEEDLES);
  if (hi < 0) return [];
  const { loc, period } = _parseLocAndPeriod(raw[0] && raw[0][0], filename);
  if (!loc || !period) return [];

  const hdrs = (raw[hi] || []).map(h => String(h || '').trim());
  const ci = name => { const i = hdrs.findIndex(h => h.toLowerCase() === name); return i >= 0 ? i : -1; };
  const C = {
    cls: ci('class'), wrin: ci('wrin'), desc: ci('description'),
    rawWaste: ci('raw waste'), compWaste: ci('completed waste'),
    expUsage: ci('expected usage'), actUsage: ci('actual usage'),
    variance: ci('variance'), yield: ci('yield'),
    dolDiff: ci('$ difference'), pctNet: ci('% net'),
  };
  if (C.wrin < 0) return [];

  const updatedAt = new Date().toISOString();
  const rows = [];
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const wrin = String(r[C.wrin] || '').trim();
    if (!wrin || !/\d/.test(wrin)) continue;
    rows.push({
      loc, period, wrin,
      cls: C.cls >= 0 ? (r[C.cls] ?? null) : null,
      descr: C.desc >= 0 ? (r[C.desc] ?? null) : null,
      rawWaste: _numOrNull(r[C.rawWaste]), compWaste: _numOrNull(r[C.compWaste]),
      expUsage: _numOrNull(r[C.expUsage]), actUsage: _numOrNull(r[C.actUsage]),
      variance: _numOrNull(r[C.variance]), yield: _numOrNull(r[C.yield]),
      dolDiff: _numOrNull(r[C.dolDiff]),
      // "-0.21%" -> -0.21, matching mapVarianceRows()'s own Number(r.percentage) convention
      // (eom-parsers.js) -- the UI's own displayed percent NUMBER, not a /100 fraction.
      pctOfSales: C.pctNet >= 0 ? _numOrNull(String(r[C.pctNet] ?? '').replace('%', '')) : null,
      yieldLo: null, yieldHi: null,   // yield STANDARD band -- separate API this report doesn't expose
      rawItemId: null,                // internal id this report doesn't carry
      updatedAt,
    });
  }
  return rows;
}

// FOB Contributors (manual export, local-watcher fallback for the automated qsr_fob pull --
// QSRSoft Operator Security Notice compliance pause, CLAUDE.md). A "Current Month" per-store
// report shaped as Category rows (Completed Waste / Raw Waste / Condiments / Emp/Mgr Meals /
// Variance Stat / Unexplained / Food Over Base / Base Food / Discounts/Coupons / Total Food
// Cost) x Target/Actual(%)/Actual $/Difference(%)/Difference $/Insights columns -- confirmed
// 2026-11-30 against a real uploaded sample (03708, 2026-11-01_to_2026-11-29): the 6
// controllable components' Actual $ sum to EXACTLY the file's own "Food Over Base" Actual $
// row (661.55+483.6+6562.03+1237.71+3161.54-142.87 = 11963.56), confirming this column mapping
// against fobSnapshotByStore()'s own 6-component sum (eom-inventory.js).
const FOB_CONTRIB_HEADER_NEEDLES = ['category', 'target', 'actual $'];

export function detectFobContributorsWorkbook(wb) {
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return false;
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return false;
  return _findHeaderRowByNeedles(_cellRowsNoUtils(ws), FOB_CONTRIB_HEADER_NEEDLES) >= 0;
}

// Category row label (lowercased) -> qsr_fob field name (fobSnapshotByStore's own camelCase
// convention -- comp/raw/cond/emp/statv/unex are its 6 controllable components).
const FOB_CONTRIB_CATEGORIES = {
  'completed waste': 'compWasteAmt',
  'raw waste': 'rawWasteAmt',
  'condiments': 'condimentsAmt',
  'emp/mgr meals': 'empMgrMealsAmt',
  'variance stat': 'statVarianceAmt',
  'unexplained': 'unexplainedAmt',
  'discounts/coupons': 'discountCouponsAmt',
  'base food': 'totalBaseFood',
};
const FOB_CONTRIB_REQUIRED = [
  'compWasteAmt', 'rawWasteAmt', 'condimentsAmt', 'empMgrMealsAmt', 'statVarianceAmt', 'unexplainedAmt',
];

// Title row looks like "03708_Contributors_Current Month_2026-11-01_to_2026-11-29" (loc + the
// report's "Current Month" date RANGE). Unlike on-hand/variance's _parseLocAndPeriod (which
// only needs the period's month), the qsr_fob row this feeds (PK loc+date) needs the exact
// AS-OF date -- the range's END date -- matching the automated pull's own daily-MTD-snapshot
// shape: fobSnapshotByStore() (eom-inventory.js) picks the single latest-dated row per
// store/period and uses it as-is, never summing, so a manual row must be dated the day the
// report was generated THROUGH, not the day the range started.
function _parseLocAndAsOfDate(titleText, filename) {
  const hay = `${titleText || ''} ${filename || ''}`;
  const locM = hay.match(/(\d{4,7})/);
  const dateMs = [...hay.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)];
  if (!locM || !dateMs.length) return { loc: null, asOf: null };
  const last = dateMs[dateMs.length - 1];
  return { loc: String(parseInt(locM[1], 10)), asOf: `${last[1]}-${last[2]}-${last[3]}` };
}

export function parseFobContributors(wb, filename) {
  const sh = wb.SheetNames[0];
  if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, FOB_CONTRIB_HEADER_NEEDLES);
  if (hi < 0) return [];
  const { loc, asOf } = _parseLocAndAsOfDate(raw[0] && raw[0][0], filename);
  if (!loc || !asOf) return [];

  const hdrs = (raw[hi] || []).map(h => String(h || '').trim());
  const ci = name => { const i = hdrs.findIndex(h => h.toLowerCase() === name); return i >= 0 ? i : -1; };
  const C = { cat: ci('category'), actualDollar: ci('actual $') };
  if (C.cat < 0 || C.actualDollar < 0) return [];

  const vals = {};
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const cat = String(r[C.cat] || '').trim().toLowerCase();
    const field = FOB_CONTRIB_CATEGORIES[cat];
    if (!field) continue; // skips the two derived/display-only rows (Food Over Base, Total Food Cost) too
    vals[field] = _numOrNull(r[C.actualDollar]);
  }
  // All 6 controllable components must parse -- a partial match (wrong report shape, a
  // renamed category) would otherwise silently write an understated total to qsr_fob rather
  // than refusing. Discounts/coupons and base food stay honest nulls if missing (not in the
  // required 6, and this report line-items them separately from the controllable components).
  if (FOB_CONTRIB_REQUIRED.some(f => vals[f] == null)) return [];

  return [{
    loc, date: asOf,
    compWasteAmt: vals.compWasteAmt, rawWasteAmt: vals.rawWasteAmt, condimentsAmt: vals.condimentsAmt,
    empMgrMealsAmt: vals.empMgrMealsAmt, statVarianceAmt: vals.statVarianceAmt, unexplainedAmt: vals.unexplainedAmt,
    discountCouponsAmt: vals.discountCouponsAmt ?? null, totalBaseFood: vals.totalBaseFood ?? null,
    updatedAt: new Date().toISOString(),
  }];
}

// Purchase Ledger (manual fallback for the automated qsr_ebos_daily "eBOS Purchases" pull --
// QSRSoft Operator Security Notice compliance pause, same pause as FOB Contributors above;
// qsr_ebos_daily measured frozen district-wide at max(date)=2026-11-17, 2026-12-15). One sheet,
// hierarchical rows (Total Purchases / Total Transfers summary -> Vendor Total -> Invoice Total
// -> individual WRIN line items), header row carries 'Vendor / Invoice' + the 12 category
// columns (Food/Paper/Ops Supplies/Linens/...). Confirmed 2026-12-15 against a real sample
// (03708, 2026-11-01_to_2026-11-30): the money cells in this report are literal TEXT strings
// ("$1,882.6180", "-$435.8000"), never numeric cells with currency formatting -- _moneyToNum
// below strips the leading sign/$ and thousands commas before parseFloat.
//
// Only "Ops Supplies" is extracted -- confirmed live (service-role query, 2026-12-15) that
// ds.ebosRows[].opsPurchases (ops_purchases, loaded by loadEbosDaily() in src/lib/supabase.js)
// is the ONLY qsr_ebos_daily category any loader/panel/engine file actually reads; Food/Paper/
// Non-Product Kids Meal Premiums etc. have no consumer anywhere in the app, so parsing them here
// would have nothing to feed -- out of scope for this pass (flagged as a possible future idea,
// not built).
const PURCHASE_LEDGER_HEADER_NEEDLES = ['vendor / invoice', 'ops supplies'];

export function detectPurchaseLedgerWorkbook(wb) {
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) return false;
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return false;
  return _findHeaderRowByNeedles(_cellRowsNoUtils(ws), PURCHASE_LEDGER_HEADER_NEEDLES) >= 0;
}

// "$1,882.6180" / "-$435.8000" -> 1882.618 / -435.8. parseFloat alone returns NaN on a string
// starting with '$' or '-$' (it only accepts a bare leading sign), so the $ and thousands commas
// must be stripped first. Returns null (never 0) on a genuinely unparseable value, same "honest
// gap, never fabricated" convention _numOrNull already holds to elsewhere in this file.
function _moneyToNum(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const n = parseFloat(String(v).trim().replace(/[$,]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function parsePurchaseLedger(wb, filename) {
  const sh = wb.SheetNames[0];
  if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, PURCHASE_LEDGER_HEADER_NEEDLES);
  if (hi < 0) return [];
  // Same loc + LAST-date-in-name convention as parseFobContributors above (the write target,
  // like qsr_fob, is a daily-as-of snapshot keyed by the period's END date, not its start).
  const { loc, asOf } = _parseLocAndAsOfDate(raw[0] && raw[0][0], filename);
  if (!loc || !asOf) return [];

  const hdrs = (raw[hi] || []).map(h => String(h || '').trim());
  const ci = name => { const i = hdrs.findIndex(h => h.toLowerCase() === name); return i >= 0 ? i : -1; };
  const C = { opsSupplies: ci('ops supplies') };
  if (C.opsSupplies < 0) return [];

  // "Total Purchases" is the report's own whole-period category-total row -- measured at row 4
  // (first data row after the header) in the one real sample on hand, but scanned over a small
  // window rather than hardcoded to hi+1, in case a future export ever adds a row above it.
  // "Total Transfers" (the next row) is netted in WITH ITS SIGN: Ops Supplies written = Total Purchases + Total Transfers.
  // Owner ruling 2026-12-17 (D9): transfers count toward ops supply when they change the final balance. Measured live: a small
  // positive (+$6.29) on one store and a small negative (-$45.10) on another, both Nov 2026. An absent or $0 transfers row nets nothing.
  let opsSupplies = null, transfersOpsSupplies = 0;
  for (let i = hi + 1; i < Math.min(raw.length, hi + 10); i++) {
    const label = String((raw[i] && raw[i][0]) || '').trim().toLowerCase();
    if (label === 'total purchases' && opsSupplies == null) {
      opsSupplies = _moneyToNum(raw[i][C.opsSupplies]);
    } else if (label === 'total transfers') {
      const t = _moneyToNum(raw[i][C.opsSupplies]);
      if (Number.isFinite(t)) transfersOpsSupplies = t;
    }
  }
  if (opsSupplies == null) return [];
  // Round to the ledger's own 4-decimal precision so float noise never reaches the table.
  opsSupplies = Math.round((opsSupplies + transfersOpsSupplies) * 1e4) / 1e4;

  return [{ loc, date: asOf, opsSupplies, updatedAt: new Date().toISOString() }];
}

