import { describe, it, expect } from 'vitest';
import {
  runDiagnosis, formatDiagnosisReport, applyManagerRisk, SEVERITY, DEFAULT_CHECKS, fobComponentDeltas,
} from '../engine/eom-diagnosis.js';

const d = (y, m, day) => { const x = new Date(y, m - 1, day); x.setHours(0, 0, 0, 0); return x; };

describe('runDiagnosis — editable check registry', () => {
  it('runs checks in order and marks data-less checks as pending', () => {
    const res = runDiagnosis({
      store: '0003708', storeName: 'Tishomingo', period: '2026-07', asOf: d(2026, 7, 30),
      data: {
        fob: { sales: 100000, compWaste: 1500, rawWaste: 400, condiments: 900, empMgrMeals: 300, statVariance: 2000, unexplained: 100 },
        // Real DEFAULT_TARGETS-shaped target field names (tCompWaste/tStatLoss), not the fob's own
        // long-form component keys — dispatch #176 confirmed those don't match.
        targets: { tCompWaste: 0.01, tStatLoss: 0.0125 }, // 1% / 1.25%
      },
    });
    // fob-components ran; variance/raw/waste/transfers have no data → pending (no data)
    expect(res.ran.find(r => r.id === 'fob-components')).toBeTruthy();
    expect(res.pending.map(p => p.id)).toEqual(expect.arrayContaining(['variance-top5', 'raw-items-timing', 'waste-patterns', 'transfers']));
    // statVariance 2% vs 1.25% target → flagged
    expect(res.findings.some(f => f.data.component === 'statVariance')).toBe(true);
  });

  // Dispatch #176: fob-components was registered/enabled but never fired for any store — two stacked
  // bugs (ctx.data.targets never populated by the caller, and the check's own target lookup used the
  // wrong key names even when targets WAS present). Both are fixed together; these lock in the fix.
  it('dispatch #176: fob-components fires a structured Finding when a component is over its real DEFAULT_TARGETS-shaped target', () => {
    const res = runDiagnosis({
      store: '0003708', storeName: 'Tishomingo', period: '2026-07',
      data: {
        fob: { sales: 100000, compWaste: 800, rawWaste: 1200, condiments: 900, empMgrMeals: 300, statVariance: 400, unexplained: 0 },
        // Real DEFAULT_TARGETS field names, exactly as the app stores them (constants.js / monthly_targets).
        targets: { tCompWaste: 0.001, tRawWaste: 0.005, tCondiment: 0.017, tEmpFood: 0.004, tStatLoss: 0.02, tUnex: 0.001 },
      },
    });
    // Raw Waste: 1200/100000 = 1.2% vs 0.5% target → +0.7pp, over the 0.25pp band.
    const f = res.findings.find(x => x.checkId === 'fob-components' && x.data.component === 'rawWaste');
    expect(f).toBeTruthy();
    expect(f.title).toMatch(/Raw Waste over target/);
    expect(f.severityWord).toBe('medium'); // +0.7pp is over the band but under the 1pp high cutoff
  });

  it('dispatch #176: fob-components does NOT fire when every component is within its real target (no false positives)', () => {
    const res = runDiagnosis({
      store: '0003708', storeName: 'Tishomingo', period: '2026-07',
      data: {
        fob: { sales: 100000, compWaste: 800, rawWaste: 400, condiments: 900, empMgrMeals: 300, statVariance: 1800, unexplained: 0 },
        targets: { tCompWaste: 0.01, tRawWaste: 0.008, tCondiment: 0.017, tEmpFood: 0.004, tStatLoss: 0.02, tUnex: 0.001 },
      },
    });
    expect(res.findings.filter(f => f.checkId === 'fob-components')).toHaveLength(0);
  });

  it('variance top-5 + ±$50 fire when variance data is present, sorted by severity', () => {
    const variance = [
      { wrin: 'a', descr: 'Beef', dolDiff: -420, cls: 'Food' },     // 1
      { wrin: 'e', descr: 'Mustard', dolDiff: -220, cls: 'Condiment' }, // 2
      { wrin: 'b', descr: 'Cheese', dolDiff: 120, cls: 'Food' },    // 3
      { wrin: 'c', descr: 'Fries', dolDiff: -90, cls: 'Food' },     // 4
      { wrin: 'g', descr: 'Onion', dolDiff: 70, cls: 'Food' },      // 5 (top5 boundary)
      { wrin: 'f', descr: 'Ketchup', dolDiff: 55, cls: 'Condiment' }, // 6 → ≥$50, outside top5
      { wrin: 'd', descr: 'Buns', dolDiff: 30, cls: 'Food' },       // below $50
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { variance } });
    const top5 = res.findings.filter(f => f.checkId === 'variance-top5');
    expect(top5).toHaveLength(5);
    expect(res.findings[0].severity).toBe(SEVERITY.critical); // -420 beef
    // ketchup (55, 6th) surfaces under variance-50, not double-counted in top5
    const fifty = res.findings.filter(f => f.checkId === 'variance-50');
    expect(fifty.map(f => f.data.wrin)).toContain('f');
    expect(fifty.map(f => f.data.wrin)).not.toContain('d'); // 30 < 50
  });

  it('incomplete-count check surfaces uncounted value', () => {
    const onHand = [
      { wrin: '1', cls: 'Food', descr: 'Beef', onHandAmt: 800, lastCounted: null },
      { wrin: '2', cls: 'Food', descr: 'Fries', onHandAmt: 300, lastCounted: d(2026, 7, 30) },
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', asOf: d(2026, 7, 30), data: { onHand } });
    const f = res.findings.find(x => x.checkId === 'incomplete-count');
    expect(f).toBeTruthy();
    expect(f.dollars).toBe(800);
  });

  it('actionItems only include medium+ severity', () => {
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { variance: [{ wrin: 'a', descr: 'Beef', dolDiff: -500, cls: 'Food' }] } });
    expect(res.actionItems.length).toBeGreaterThan(0);
    expect(res.actionItems[0]).toMatch(/CRITICAL|HIGH/);
  });

  it('report formats findings + pending checks', () => {
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [{ wrin: 'a', descr: 'Beef', dolDiff: -500, cls: 'Food' }] } });
    const rpt = formatDiagnosisReport(res);
    expect(rpt).toMatch(/Ada/);
    expect(rpt).toMatch(/Beef/);
    expect(rpt).toMatch(/awaiting data/i);
  });

  it('the Decision Guide 2x2 is bracketed by horizontal dividers (2026-08-31, owner: focus attention on it and the section after)', () => {
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { variance: [{ wrin: 'a', descr: 'Beef', dolDiff: -500, cls: 'Food' }] } });
    const rpt = formatDiagnosisReport(res);
    expect(rpt).toMatch(/---\n\n## 🧭 Decision guide/);
    expect(rpt).toMatch(/still-fixable count \(recount\)\._\n\n---/);
  });

  it('elevates a Food/Condiment item counted EARLY to a top priority (Holdenville case)', () => {
    const incomplete = { uncountedCount: 1, byState: { early: { n: 1, value: 259 } }, uncounted: [
      { wrin: '20206-000', descr: 'McCrispy Chicken Strips', cls: 'food', state: 'early', valueAtRisk: 259, onHandAmt: 259, totalUnits: 12, lastCounted: '2026-07-22' } ] };
    const res = runDiagnosis({ store: '35064', storeName: 'Holdenville', period: '2026-07', data: { variance: [{ wrin: 'x', descr: 'Beef', dolDiff: -100, cls: 'Food' }] } });
    const rpt = formatDiagnosisReport(res, { incomplete });
    expect(rpt).toMatch(/Recount the 1 Food\/Condiment item.*counted EARLY/);   // in the Top-5
    expect(rpt).toMatch(/counted EARLY, not in the final window/);              // in Finish-count
    expect(rpt).toMatch(/McCrispy Chicken Strips/);
  });

  it('dedupes duplicate variance rows so an item appears once in Top-5 / Focus now', () => {
    // Same WRIN duplicated in the variance feed (owner: duplicate lines).
    const dup = { wrin: 'icm', descr: 'ICE CREAM MIX', dolDiff: -440, cls: 'Food', yield: 30, yieldLo: 55, yieldHi: 60 };
    const res = runDiagnosis({ store: 's', storeName: 'PV', period: '2026-07', data: { variance: [dup, { ...dup }] } });
    const rpt = formatDiagnosisReport(res);
    // The Top-5 block (everything before "Bottom line") must list the item at most ONCE — it was
    // appearing twice before (recount + portioning, and/or the doubled variance row).
    const top5Block = rpt.split('Bottom line')[0];
    expect((top5Block.match(/ICE CREAM MIX/g) || []).length).toBeLessThanOrEqual(1);
    // And the Focus-now list (one line per item) must not repeat it.
    const focusBlock = (rpt.split('Focus now')[1] || '').split('##')[0];
    expect((focusBlock.match(/ICE CREAM MIX/g) || []).length).toBeLessThanOrEqual(1);
  });

  it('Top-5 celebrates a clean sweep when there are no Food/Condiment opportunities', () => {
    // Only a Paper short — not a profit-driver class, so nothing lands in the Food/Condiment Top-5.
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [{ wrin: 'p', descr: 'Napkins', dolDiff: -300, cls: 'Paper' }] } });
    const rpt = formatDiagnosisReport(res);
    expect(rpt).toMatch(/Clean sweep|win in itself/i);
  });

  it('recap mode: FOB line first, Top-5, net line, punchy close — much shorter than the full report', () => {
    const variance = [
      { wrin: '1', descr: 'ICE CREAM MIX', dolDiff: -266, cls: 'food', yield: 30, yieldLo: 55, yieldHi: 60 },
      { wrin: '2', descr: 'SAUSAGE GRAVY', dolDiff: -143, cls: 'food' },
      { wrin: '3', descr: 'LEMONADE 7:1', dolDiff: -93, cls: 'food' },
    ];
    const res = runDiagnosis({ store: '33109', storeName: 'Marietta', period: '2026-07', data: { variance } });
    const recap = formatDiagnosisReport(res, { mode: 'recap', fob: { pct: 0.0373, tgt: 0.0380, dollars: 9922 } });
    const full = formatDiagnosisReport(res, {});
    expect(recap).toMatch(/\*\*FOB 3\.73%\*\* · -0\.07pp vs 3\.80% target · \$9,922/);
    expect(recap).toMatch(/Recount Candidates/);
    expect(recap).toMatch(/Net variance/);
    expect(recap).toMatch(/optional polish/);  // 3.73% < 3.80% target → recount rule reframes as optional
    // Recap omits the heavy Focus-now / reference-table sections the full report carries.
    expect(recap).not.toMatch(/Focus now/);
    expect(recap.length).toBeLessThan(full.length);
    // FOB line appears before Recount Candidates (owner: FOB first).
    expect(recap.indexOf('FOB 3.73%')).toBeLessThan(recap.indexOf('Recount Candidates'));
  });

  it('over FOB target with clean item variance surfaces component levers in Top-5 (no false clean sweep)', () => {
    const res = runDiagnosis({ store: '1', storeName: 'Tecumseh', period: '2026-07', data: { variance: [] } });
    // Tecumseh: FOB 4.27% vs 4.00% — overage is in Raw Waste (+0.16pp) & Stat Variance (+0.09pp), not item variance.
    const components = fobComponentDeltas(
      { sales: 278785, comp: 428, raw: 1842, cond: 5250, emp: 1068, statv: 3313, unex: 15 },
      { tCompWaste: 0.0015, tRawWaste: 0.005, tCondiment: 0.0185, tEmpFood: 0.004, tStatLoss: 0.011, tUnex: 0 });
    const full = formatDiagnosisReport(res, { fob: { pct: 0.0427, tgt: 0.04, dollars: 11917, components } });
    expect(full).toMatch(/Cut Raw Waste/);               // component lever ranked into the actions
    expect(full).toMatch(/Investigate Stat Variance/);
    expect(full).toMatch(/Driving the \+0\.27pp overage/); // driver line under the FOB headline
    expect(full).not.toMatch(/Clean sweep/);             // never celebrate a win while over target
    // Under target with truly nothing → the clean-sweep celebration still fires.
    const clean = formatDiagnosisReport(res, { fob: { pct: 0.036, tgt: 0.04, dollars: 9000, components: [] } });
    expect(clean).toMatch(/Clean sweep/);
  });

  it('rolls up repeated recount-swing diagnoses into one coaching block + item list (owner)', () => {
    // Same-day recount (v4.738): the walkthrough at 08:00, then a re-verify 5h later (≥4h recount gap → a
    // genuine recount, not a slow walkthrough). Cross-DAY counts are progression.
    const mkItem = (wrin, descr) => ({ wrin, descr, history: [
      { dt: '2026-07-03', tm: '8:00 AM', isCount: true, difference: 300, manager: 'Marlena F' },
      { dt: '2026-07-03', tm: '1:00 PM', isCount: true, difference: -300, manager: 'Marlena F' },
    ] });
    const rawItems = [mkItem('1', 'McNuggets'), mkItem('2', 'Bacon'), mkItem('3', 'Beef'), mkItem('4', 'Sprite')];
    const res = runDiagnosis({ store: '1', storeName: 'Tecumseh', period: '2026-07', data: { rawItems } });
    const full = formatDiagnosisReport(res, {});
    // ONE rolled-up header naming the count + manager, not four repeated "Recount swing:" paragraphs.
    expect(full).toMatch(/Recount swings — 4 items, one person counted them all/); // the report never names who (2026-12-31)
    expect(full).not.toMatch(/Marlena/);
    expect((full.match(/A recount swing this large/g) || []).length).toBe(1); // coaching appears once
    expect(full).toMatch(/McNuggets \(\$600 swing ↔\)/);                            // compact item list (600 = 300→-300 delta)
    // 2026-08-31 fix: one item per line, not a single run-on "A · B · C · D" paragraph -- would
    // fail if reverted to items.join(' · ') on one L.push() call.
    expect(full).toMatch(/- Bacon \(\$600 swing ↔\)\n\s*- Beef/);
    expect(full).not.toMatch(/swing ↔\) · /);
    // 2026-08-31 owner copy edit -- the "verify, don't accuse" framing is gone from both the
    // section header and its intro caption (going out to GMs/Supervisors; the owner asked for it
    // trimmed). Reworded caption keeps the substance, drops the explicit "not an accusation" line.
    expect(full).toMatch(/## 🔍 Second-Look Signals\n/);
    expect(full).not.toMatch(/Second-Look Signals — verify, don't accuse/);
    expect(full).not.toMatch(/Nothing here is an accusation/);
    expect(full).toMatch(/These are worth a second look\. A clean recount settles them\./);
  });

  it('surfaces a granted count-date exception (banner + off-process note on the all-counted line)', () => {
    const res = runDiagnosis({ store: '37566', storeName: 'Ponce de Leon', period: '2026-07', data: { variance: [{ wrin: '1', descr: 'BEEF', dolDiff: -80, cls: 'food' }] } });
    const exception = { kind: 'early-count-accepted', acceptedDate: '2026-07-28', approvedBy: 'Brad Denley' };
    const full = formatDiagnosisReport(res, { exception });
    // Always-visible banner near the top.
    expect(full).toMatch(/Count-date exception granted/);
    expect(full).toMatch(/2026-07-28/);
    expect(full).toMatch(/Brad Denley/);
    // Without the exception, the banner is absent (default null).
    expect(formatDiagnosisReport(res, {})).not.toMatch(/Count-date exception granted/);
  });

  it('annotates the "all counted" line as an accepted early-count exception (not "in the final window")', () => {
    // A store with everything counted in-window → the all-counted line renders; add a "never" paper
    // item so the count section prints, then confirm the FC line carries the exception wording.
    const incomplete = { uncountedCount: 1, byState: { never: { n: 1, value: 50 } },
      uncounted: [{ wrin: 'p', descr: 'Napkins', cls: 'paper', state: 'never', valueAtRisk: 50 }] };
    const res = runDiagnosis({ store: '37566', storeName: 'Ponce de Leon', period: '2026-07', data: { variance: [] } });
    const withExc = formatDiagnosisReport(res, { incomplete, exception: { acceptedDate: '2026-07-28', approvedBy: 'Brad Denley' } });
    expect(withExc).toMatch(/all counted\*\*, ⚠️ _via an \*\*accepted early-count exception\*\*/);
    expect(withExc).not.toMatch(/all counted \(in the final window\)/);
    // No exception → the standard in-window wording.
    expect(formatDiagnosisReport(res, { incomplete })).toMatch(/all counted \(in the final window\)/);
  });

  it('recap lands the actual uncounted Food/Condiment/Paper items prominently (owner Notes 37), Non-Product omitted', () => {
    const incomplete = {
      uncountedCount: 3, byState: { never: { n: 2, value: 300 }, early: { n: 1, value: 259 } },
      uncounted: [
        { wrin: 'a', descr: 'McCrispy Strips', cls: 'food', state: 'early', valueAtRisk: 259, lastCounted: '2026-07-22' },
        { wrin: 'b', descr: 'Grill Cheese', cls: 'food', state: 'never', valueAtRisk: 200 },
        { wrin: 'c', descr: 'Napkins', cls: 'paper', state: 'never', valueAtRisk: 100 },
        { wrin: 'd', descr: 'Happy Meal Toy', cls: 'nonproduct', state: 'never', valueAtRisk: 400 },
      ],
    };
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [{ wrin: 'v', descr: 'Beef', dolDiff: -80, cls: 'food' }] } });
    // asOf mid-window (not the last day) so Non-Product is not yet due.
    const recap = formatDiagnosisReport(res, { mode: 'recap', incomplete, asOf: new Date('2026-07-29T12:00:00'), fob: { pct: 0.04, tgt: 0.038, dollars: 8000 } });
    expect(recap).toMatch(/Finish today's count — recount these/);
    expect(recap).toMatch(/McCrispy Strips/);          // early Food listed by name
    expect(recap).toMatch(/Grill Cheese/);             // never Food listed
    expect(recap).toMatch(/Napkins/);                  // Paper listed (due today)
    expect(recap).not.toMatch(/Happy Meal Toy/);       // Non-Product omitted (not the last day)
    expect(recap).toMatch(/Grill Cheese \[b\]/);       // WRIN shown alongside the name (owner Notes 38)
    // Reordered (owner req, 2026-09-27, RE-reordered 2026-09-28): the uncounted/"Finish today"
    // block now leads, ahead of Recount Candidates (and Waste flags, when present).
    expect(recap.indexOf('Finish today')).toBeLessThan(recap.indexOf('Recount Candidates'));
  });

  it('recap includes never-counted Non-Product on the LAST day of the month (owner Notes 38)', () => {
    const incomplete = { uncountedCount: 1, byState: { never: { n: 1, value: 400 } }, uncounted: [
      { wrin: 'd', descr: 'Happy Meal Toy', cls: 'nonproduct', state: 'never', valueAtRisk: 400 } ] };
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [] } });
    const lastDay = formatDiagnosisReport(res, { mode: 'recap', incomplete, asOf: new Date('2026-07-31T12:00:00'), fob: { pct: 0.04, tgt: 0.038, dollars: 8000 } });
    expect(lastDay).toMatch(/Non-Product not counted \(due today/);
    expect(lastDay).toMatch(/Happy Meal Toy \[d\]/);
    // Same data mid-window → omitted.
    const mid = formatDiagnosisReport(res, { mode: 'recap', incomplete, asOf: new Date('2026-07-29T12:00:00'), fob: { pct: 0.04, tgt: 0.038, dollars: 8000 } });
    expect(mid).not.toMatch(/Happy Meal Toy/);
  });

  it('recap softens to a non-accusatory "worth a look" note when an integrity check fires', () => {
    // Static nightly waste on a fry item → waste-inflation finding (integrity family).
    const variance = [{ wrin: 'f', descr: 'Fries', dolDiff: -120, cls: 'food' }];
    const waste = [1, 2, 3, 6, 7].map(d => ({ wrin: 'f', descr: 'Fries', amount: 20, type: 'raw', dt: `2026-06-0${d}T23:1${d}:00`, manager: 'Allen W' }));
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance, waste } });
    const hasIntegrity = (res.findings || []).some(f => f.checkId === 'waste-inflation' || f.checkId === 'waste-patterns');
    const recap = formatDiagnosisReport(res, { mode: 'recap', fob: { pct: 0.04, tgt: 0.038, dollars: 5000 } });
    if (hasIntegrity) {
      // Promoted out of the old one-line soft footnote into its own "Waste flags" section
      // (owner req, 2026-09-27) — same non-accusatory voice, now a real ranked list.
      expect(recap).toMatch(/Waste flags — worth a look together/);
      expect(recap).toMatch(/Nothing's being called wrong/);   // non-accusatory framing
    }
  });

  it('recap scales down to a one-liner when the store is clean', () => {
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [] } });
    const recap = formatDiagnosisReport(res, { mode: 'recap', fob: { pct: 0.037, tgt: 0.038, dollars: 8000 } });
    expect(recap).toMatch(/Clean sweep|Go ahead and finalize/);
    expect(recap).not.toMatch(/Recount Candidates/);
  });

  it('recount rule: at/under FOB target reframes recounts as optional polish; over target keeps the push (Notes 38)', () => {
    const variance = [{ wrin: 'a', descr: 'Fries', dolDiff: -200, cls: 'food' }];
    const res = runDiagnosis({ store: 's', storeName: 'Marietta', period: '2026-07', data: { variance } });
    const under = formatDiagnosisReport(res, { mode: 'recap', fob: { pct: 0.037, tgt: 0.038, dollars: 9000 } });
    expect(under).toMatch(/at\/under your FOB target/);
    expect(under).toMatch(/optional polish/);
    expect(under).not.toMatch(/Time's the lever/);
    const over = formatDiagnosisReport(res, { mode: 'recap', fob: { pct: 0.040, tgt: 0.038, dollars: 9000 } });
    expect(over).toMatch(/Time's the lever/);
    expect(over).not.toMatch(/optional polish/);
  });

  it('recount-swing: flags a large SAME-DAY recount swing (a re-verify after the walkthrough)', () => {
    const rawItems = [{ wrin: '00004-849', descr: 'Fries', history: [
      { dt: '2026-06-04', tm: '07:53', isCount: true, difference: -1780, manager: 'Magali G' },  // walkthrough (main window)
      { dt: '2026-06-04', tm: '15:01', isCount: true, difference: 222, manager: 'Magali G' },     // afternoon recount pass (later window)
    ] }];
    const res = runDiagnosis({ store: '29760', storeName: 'X', period: '2026-06', data: { rawItems } });
    const f = res.findings.find(x => x.checkId === 'recount-swing');
    expect(f).toBeTruthy();
    expect(f.severityWord.toLowerCase()).toBe('high');       // crosses zero → high
    expect(f.detail).toMatch(/crossing zero/);
    expect(f.detail).toMatch(/THIRD count/);
    expect(f.detail).toMatch(/both by Magali G/);            // same single counter
    expect(f.detail).toMatch(/same-day recount/);            // finalized model wording
  });

  it('recount-swing: does NOT fire on a cross-DAY count progression (weekly cadence, not a recount)', () => {
    // Two counts on DIFFERENT days = the weekly count progression, expected to differ — never a recount.
    const rawItems = [{ wrin: 'a', descr: 'Beef', history: [
      { dt: '2026-06-04', tm: '07:53', isCount: true, difference: -1780, manager: 'Magali G' },
      { dt: '2026-06-11', tm: '09:11', isCount: true, difference: 222, manager: 'Magali G' },
    ] }];
    expect(runDiagnosis({ store: '29760', period: '2026-06', data: { rawItems } }).findings.some(x => x.checkId === 'recount-swing')).toBe(false);
  });

  it('recount-swing: does NOT fire on a same-session area-by-area swing (the FRIES fix)', () => {
    // −$1,103 fry-station read then +$1,106 freezer add, 44 min apart, same day = ONE count, not a recount.
    const rawItems = [{ wrin: '00004-849', descr: 'Fries', history: [
      { dt: '2026-07-30', tm: '09:02', isCount: true, difference: -1103, manager: 'Cinthya a' },
      { dt: '2026-07-30', tm: '09:46', isCount: true, difference: 1106, manager: 'Cinthya a' },
    ] }];
    expect(runDiagnosis({ store: '3708', period: '2026-07', data: { rawItems } }).findings.some(x => x.checkId === 'recount-swing')).toBe(false);
  });

  it('recount-swing: does not fire on a small swing or a single count', () => {
    const small = [{ wrin: 'a', descr: 'X', history: [
      { dt: '2026-06-04', tm: '07:00', isCount: true, difference: -20 },
      { dt: '2026-06-05', tm: '09:00', isCount: true, difference: -10 },
    ] }];
    expect(runDiagnosis({ store: 's', period: '2026-06', data: { rawItems: small } }).findings.some(x => x.checkId === 'recount-swing')).toBe(false);
    const single = [{ wrin: 'a', descr: 'X', history: [{ dt: '2026-06-04', tm: '07:00', isCount: true, difference: -500 }] }];
    expect(runDiagnosis({ store: 's', period: '2026-06', data: { rawItems: single } }).findings.some(x => x.checkId === 'recount-swing')).toBe(false);
  });

  it('count-accumulation: flags a multi-entry session that nets a large positive OVERAGE', () => {
    // Correct count (~$0), then a re-entered total added on top within the active timer → +$1,100 overage.
    const rawItems = [{ wrin: '1', descr: 'Fries', history: [
      { dt: '2026-07-30', tm: '09:00', isCount: true, difference: 40, manager: 'Cinthya a' },
      { dt: '2026-07-30', tm: '09:20', isCount: true, difference: 1100, manager: 'Cinthya a' },
    ] }];
    const res = runDiagnosis({ store: '3708', period: '2026-07', data: { rawItems } });
    const f = res.findings.find(x => x.checkId === 'count-accumulation');
    expect(f).toBeTruthy();
    expect(f.detail).toMatch(/Replace Count/);
    expect(f.detail).toMatch(/check receipts/);       // honest missing-receipt alternative
    expect(f.data.nEntries).toBe(2);
  });

  it('count-accumulation: does NOT fire on normal area build-up that nets ~$0 (FRIES)', () => {
    const rawItems = [{ wrin: '1', descr: 'Fries', history: [
      { dt: '2026-07-30', tm: '09:02', isCount: true, difference: -1103, manager: 'Cinthya a' },
      { dt: '2026-07-30', tm: '09:46', isCount: true, difference: 1106, manager: 'Cinthya a' },
    ] }];
    expect(runDiagnosis({ store: '3708', period: '2026-07', data: { rawItems } }).findings.some(x => x.checkId === 'count-accumulation')).toBe(false);
    // ...and not on a single big overage (that's a plain overage / missing receipt, not accumulation)
    const single = [{ wrin: '1', descr: 'X', history: [{ dt: '2026-07-30', tm: '09:00', isCount: true, difference: 500 }] }];
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { rawItems: single } }).findings.some(x => x.checkId === 'count-accumulation')).toBe(false);
  });

  it('waste-session: flags a manager whose one-day waste session is a large outlier, with rotation-vs-verify framing', () => {
    const waste = [
      { dt: '2026-07-10', manager: 'A', amount: 30, type: 'raw' },
      { dt: '2026-07-11', manager: 'B', amount: 28, type: 'raw' },
      { dt: '2026-07-12', manager: 'A', amount: 32, type: 'raw' },
      { dt: '2026-07-13', manager: 'C', amount: 25, type: 'raw' },
      { dt: '2026-07-14', manager: 'D', amount: 200, type: 'raw' },
      { dt: '2026-07-14', manager: 'D', amount: 150, type: 'raw' },   // D's session = $350, a big outlier
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { waste } });
    const f = res.findings.find(x => x.checkId === 'waste-session');
    expect(f).toBeTruthy();
    expect(f.title).toMatch(/D on 2026-07-14/);
    expect(f.detail).toMatch(/FIFO rotation/);       // legitimate-expired path
    expect(f.detail).toMatch(/verify it was physically thrown/); // not-legit path
  });

  it('waste-session: quiet when every session is similar', () => {
    const waste = ['A', 'B', 'C', 'D', 'E'].map((m, i) => ({ dt: `2026-07-1${i}`, manager: m, amount: 30 + i, type: 'raw' }));
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { waste } }).findings.some(x => x.checkId === 'waste-session')).toBe(false);
  });

  it('Finish-the-count + Count-integrity frame Paper/Non-Product as NOT food-cost-consequential', () => {
    const incomplete = {
      uncountedCount: 2, byState: { never: { n: 2, value: 500 } },
      uncounted: [
        { wrin: 'hm26', descr: 'Happy Meal Toy HM26', cls: 'nonproduct', state: 'never', valueAtRisk: 400, onHandAmt: 400 },
        { wrin: 'beef', descr: 'Beef 10:1', cls: 'food', state: 'never', valueAtRisk: 100, onHandAmt: 100 },
      ],
    };
    const res = runDiagnosis({ store: 's', storeName: 'Ada', period: '2026-07', data: { variance: [{ wrin: 'fry', descr: 'Fries', dolDiff: -200, cls: 'Food' }] } });
    const rpt = formatDiagnosisReport(res, { incomplete, asOf: new Date('2026-07-28T15:00:00') });
    expect(rpt).toMatch(/Finish today's count to 100%/);
    expect(rpt).not.toMatch(/true blanks/i);                // old blanket wording gone
    expect(rpt).toMatch(/Food\/Condiment item.*food-cost-consequential/i); // FC = real recovery in Count integrity
    // Time-aware: Non-Product (HM26) is not due today → expected, not a gap.
    expect(rpt).toMatch(/Non-Product.*not due until the last day of the month/i);
    expect(rpt).toMatch(/EXPECTED/);
  });
});

describe('newly-lit checks consume mapped eBOS data', () => {
  it('waste-patterns flags a disproportionate manager', () => {
    const waste = [
      { type: 'raw', amount: 400, manager: 'Big W', edited: false },
      { type: 'completed', amount: 50, manager: 'Small W', edited: false },
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { waste } });
    const f = res.findings.find(x => x.checkId === 'waste-patterns');
    expect(f).toBeTruthy();
    expect(f.data.manager).toBe('Big W');
  });

  it('transfers flags an unapproved transfer', () => {
    const transfers = [
      { id: 9, type: 'Out', trans_nsn: 6972, store_busn_dt: '07/20/2026', status: 'rejected', total_amt: 30, header_total_amt: 30, invty_class_cd: 'F' },
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { transfers } });
    const f = res.findings.find(x => x.checkId === 'transfers');
    expect(f).toBeTruthy();
    expect(f.data.status).toBe('rejected');
  });

  it('raw-items-timing attributes a variance to its count date and judges recount value', () => {
    const rawItems = [{
      wrin: '00005-086', descr: 'BEEF',
      counts: [{ dt: '2026-07-05', difference: -900, variance: -2000, manager: 'Cinthya a', isCount: true }],
    }];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { rawItems } });
    const f = res.findings.find(x => x.checkId === 'raw-items-timing');
    expect(f).toBeTruthy();
    expect(f.data.late).toBe(false); // 07-05 is early → recount won't recover
    expect(f.detail).toMatch(/won't recover/i);
  });

  it('uom-sanity flags a variance that is a clean whole-case multiple (verify entry)', () => {
    const data = {
      variance: [
        { wrin: 'w1', descr: 'QP Meat', cls: 'Food', variance: -897, dolDiff: -1200 }, // 897/300 ≈ 2.99 → 3 cases
        { wrin: 'w2', descr: 'Cheese', cls: 'Food', variance: -47, dolDiff: -80 },      // 47/12 = 3.9 → not clean
      ],
      rawItems: [
        { wrin: 'w1', caseSz: 300 },
        { wrin: 'w2', caseSz: 12 },
      ],
    };
    const res = runDiagnosis({ store: 's', period: '2026-07', data });
    const flags = res.findings.filter(f => f.checkId === 'uom-sanity');
    expect(flags.map(f => f.data.wrin)).toEqual(['w1']); // only the clean case-multiple
    expect(flags[0].data.cases).toBe(3);
    expect(flags[0].severity).toBe(SEVERITY.info); // a verify nudge, not a hard claim
    expect(flags[0].detail).toMatch(/case-vs-each/i);
  });

  it('count-manipulation flags >4 same-day counts + the negate-the-variance tell', () => {
    const rawItems = [{
      wrin: 'w1', descr: 'Beef', counts: [
        { dt: '2026-07-29T08:00:00', difference: -180, isCount: true },
        { dt: '2026-07-29T08:30:00', difference: -175, isCount: true },
        { dt: '2026-07-29T09:00:00', difference: -170, isCount: true },
        { dt: '2026-07-29T09:30:00', difference: -160, isCount: true },
        { dt: '2026-07-29T10:00:00', difference: -20, isCount: true },   // 5th entry walks -180 → -20
      ],
    }];
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { rawItems } }).findings.find(x => x.checkId === 'count-manipulation');
    expect(f).toBeTruthy();
    expect(f.data.nCounts).toBe(5);
    expect(f.data.negated).toBe(true);
    expect(f.detail).toMatch(/negate/i);
  });

  it('count-manipulation does NOT flag legit travel-path counting (2-4 entries)', () => {
    const rawItems = [{ wrin: 'w1', descr: 'Beef', counts: [
      { dt: '2026-07-29T08:00:00', difference: -50, isCount: true },
      { dt: '2026-07-29T08:20:00', difference: -40, isCount: true },
      { dt: '2026-07-29T08:40:00', difference: -30, isCount: true },
    ] }];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { rawItems } });
    expect(res.findings.some(x => x.checkId === 'count-manipulation')).toBe(false);
  });

  it('waste-inflation flags a count-window spike vs the daily median', () => {
    const waste = [];
    for (const d of ['01','02','03','04','05','06','07','08','09','10']) waste.push({ dt: `2026-07-${d}`, amount: 20 });
    waste.push({ dt: '2026-07-30', amount: 400 }); // EOM day, 20× the median
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { waste } }).findings.find(x => x.checkId === 'waste-inflation' && x.data.day === '2026-07-30');
    expect(f).toBeTruthy();
    expect(f.data.nearEOM).toBe(true);
    expect(f.severity).toBe(SEVERITY.high);
  });

  it('waste-inflation flags a repeated-static nightly value', () => {
    const waste = ['10','11','12','13','14','15'].map(d => ({ dt: `2026-07-${d}`, amount: 12.5 }));
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { waste } }).findings.find(x => x.checkId === 'waste-inflation' && x.data.amount === 12.5);
    expect(f).toBeTruthy();
    expect(f.data.nDays).toBe(6);
    expect(f.detail).toMatch(/static|copy-paste|guessed/i);
  });

  it('waste-inflation shows cents precision for a sub-dollar repeated value, not "$0" (2026-08-31 fix)', () => {
    // A real, common case: $0.05 waste logged repeatedly. _mny()'s whole-dollar rounding would
    // print this finding's own title/detail as "Repeated static waste value: $0" -- confusing and
    // reads as nonsensical (why would $0 waste ever be suspicious?). The amount itself (a
    // guessed/copy-paste placeholder) is what matters here, so it must show as "$0.05".
    const waste = ['10', '11', '12', '13'].map(d => ({ dt: `2026-07-${d}`, amount: 0.05 }));
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { waste } }).findings.find(x => x.checkId === 'waste-inflation' && x.data.amount === 0.05);
    expect(f).toBeTruthy();
    expect(f.title).toBe('Repeated static waste value: $0.05');
    expect(f.detail).toMatch(/\$0\.05/);
    expect(f.title).not.toMatch(/\$0(?!\.)/); // never the bare, rounded-to-zero "$0"
  });

  it('waste-inflation stays silent on a normal, varied waste log', () => {
    const waste = ['10','11','12','13','14','15','16'].map((d, i) => ({ dt: `2026-07-${d}`, amount: 18 + i }));
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { waste } }).findings.some(x => x.checkId === 'waste-inflation')).toBe(false);
  });

  it('unrealistic-over flags a large fries OVER as HIGH', () => {
    const variance = [{ wrin: 'w1', descr: 'World Famous Fries', dolDiff: 120 }];
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { variance } }).findings.find(x => x.checkId === 'unrealistic-over');
    expect(f).toBeTruthy();
    expect(f.data.isFries).toBe(true);
    expect(f.severity).toBe(SEVERITY.high);
  });

  it('unrealistic-over ignores shorts (negative dolDiff) and small gains', () => {
    const variance = [
      { wrin: 'w1', descr: 'Beef Patty', dolDiff: -300 }, // short → not this check
      { wrin: 'w2', descr: 'Ketchup', dolDiff: 20 },       // small gain → under threshold
    ];
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { variance } }).findings.some(x => x.checkId === 'unrealistic-over')).toBe(false);
  });

  it('self-serve tower exempts fountain-beverage LOW YIELD from the portioning watch', () => {
    const variance = [{ wrin: 'coke', descr: 'COKE/DIET/BIB', dolDiff: -200, yield: 38, yieldLo: 53, yieldHi: 58, cls: 'Food' }];
    const on = formatDiagnosisReport(runDiagnosis({ store: '6972', period: '2026-07', data: { variance } }), { selfServeTower: true });
    const off = formatDiagnosisReport(runDiagnosis({ store: 'x', period: '2026-07', data: { variance } }), { selfServeTower: false });
    expect(off).toMatch(/Portioning watch[\s\S]*COKE/);         // normal store: flagged as over-portioning
    expect(on).not.toMatch(/Portioning watch[\s\S]*COKE/);      // self-serve: NOT flagged
    expect(on).toMatch(/expected \(self-serve tower\)/i);        // instead noted as expected
  });

  it('bib-yield exempts self-serve-tower stores (info, not a medium loss)', () => {
    const variance = [{ wrin: 'coke', descr: 'COKE BIB', dolDiff: -200, rawWaste: 0, compWaste: 0 }];
    const flagged = runDiagnosis({ store: 's', period: '2026-07', data: { variance, selfServeTower: false } }).findings.find(x => x.checkId === 'bib-yield');
    expect(flagged.severity).toBe(SEVERITY.medium);
    const exempt = runDiagnosis({ store: 's', period: '2026-07', data: { variance, selfServeTower: true } }).findings.find(x => x.checkId === 'bib-yield');
    expect(exempt.severity).toBe(SEVERITY.info);   // acknowledged, not an action item
    expect(exempt.data.exempt).toBe(true);
    expect(exempt.detail).toMatch(/self-serve|structural|free refills/i);
  });

  it('transfers flags an EOM-count-window transfer as a phantom-transfer risk', () => {
    const transfers = [
      { id: 'A', dir: 'In', status: 'approved', dt: '2026-07-30', lineAmt: 200, transferTotal: 200, counterpartyNsn: '3708', cls: 'Food' }, // inside count window
      { id: 'B', dir: 'Out', status: 'approved', dt: '2026-07-05', lineAmt: 300, transferTotal: 300, counterpartyNsn: '3709', cls: 'Food' }, // mid-month
    ];
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { transfers } }).findings.filter(x => x.checkId === 'transfers');
    const A = res.find(f => f.data.transferId === 'A'), B = res.find(f => f.data.transferId === 'B');
    expect(A.data.boundary).toBe(true);
    expect(A.severity).toBe(SEVERITY.medium);
    expect(A.detail).toMatch(/phantom-transfer/i);
    expect(B.data.boundary).toBe(false);
  });

  it('negative-onhand flags an impossible below-zero balance as HIGH', () => {
    const onHand = [{ wrin: 'w1', descr: 'Big Mac Sauce', totalUnits: -6, onHandAmt: -48 }];
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { onHand } }).findings.find(x => x.checkId === 'negative-onhand');
    expect(f).toBeTruthy();
    expect(f.severity).toBe(SEVERITY.high);
    expect(f.data.totalUnits).toBe(-6);
  });

  it('negative-onhand ignores normal positive balances', () => {
    const onHand = [{ wrin: 'w1', descr: 'Fries', totalUnits: 40, onHandAmt: 320 }];
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { onHand } }).findings.some(x => x.checkId === 'negative-onhand')).toBe(false);
  });

  it('negative-usage flags an impossible below-zero usage as HIGH', () => {
    const variance = [{ wrin: 'w1', descr: 'Sweetener', actualUsage: -42, dolDiff: 0 }];
    const f = runDiagnosis({ store: 's', period: '2026-07', data: { variance } }).findings.find(x => x.checkId === 'negative-usage');
    expect(f).toBeTruthy();
    expect(f.severity).toBe(SEVERITY.high);
    expect(f.data.actualUsage).toBe(-42);
  });

  it('negative-usage ignores normal positive/zero usage', () => {
    const variance = [{ wrin: 'w1', descr: 'Beef', actualUsage: 500, dolDiff: -300 }, { wrin: 'w2', descr: 'Salt', actualUsage: 0 }];
    expect(runDiagnosis({ store: 's', period: '2026-07', data: { variance } }).findings.some(x => x.checkId === 'negative-usage')).toBe(false);
  });

  it('uom-sanity stays silent when no case sizes are available', () => {
    const res = runDiagnosis({ store: 's', period: '2026-07', data: { variance: [{ wrin: 'w1', variance: -900, dolDiff: -1200 }] } });
    expect(res.findings.some(f => f.checkId === 'uom-sanity')).toBe(false);
  });
});

describe('applyManagerRisk overlay', () => {
  it('bumps severity on flagged-manager findings', () => {
    const findings = [{ checkId: 'waste-patterns', severity: SEVERITY.medium, severityWord: 'medium', dollars: 0, links: [], data: { manager: 'J. Doe' } }];
    applyManagerRisk(findings, { 'J. Doe': 0.8 });
    expect(findings[0].severity).toBe(SEVERITY.high);
    expect(findings[0].links.some(l => l.type === 'manager-risk')).toBe(true);
  });
});

describe('registry is editable data', () => {
  it('DEFAULT_CHECKS is an ordered, mutable config array', () => {
    expect(Array.isArray(DEFAULT_CHECKS)).toBe(true);
    expect(DEFAULT_CHECKS.every(c => 'id' in c && 'order' in c && 'enabled' in c)).toBe(true);
  });
});

describe('editable-flow config (checksConfig / applyChecksConfig)', () => {
  it('checksConfig exposes tunable shape without run functions', async () => {
    const { checksConfig } = await import('../engine/eom-diagnosis.js');
    const cfg = checksConfig();
    expect(cfg.every(c => 'id' in c && 'order' in c && 'enabled' in c && 'params' in c)).toBe(true);
    expect(cfg.some(c => 'run' in c)).toBe(false);
  });
  it('applyChecksConfig merges overrides (enabled/order/params) and preserves run()', async () => {
    const { applyChecksConfig } = await import('../engine/eom-diagnosis.js');
    const merged = applyChecksConfig([
      { id: 'variance-50', enabled: false, order: 5, params: { threshold: 75 } },
    ]);
    const v50 = merged.find(c => c.id === 'variance-50');
    expect(v50.enabled).toBe(false);
    expect(v50.order).toBe(5);
    expect(v50.params.threshold).toBe(75);
    expect(typeof v50.run).toBe('function'); // run preserved
    // a disabled check is skipped by runDiagnosis
    const res = runDiagnosis({ store: 's', period: '2026-07', checks: merged,
      data: { variance: [{ wrin: 'z', descr: 'Z', dolDiff: 60, cls: 'Food' }] } });
    expect(res.findings.some(f => f.checkId === 'variance-50')).toBe(false);
  });
});

// 2026-08-31 (owner req, verbatim): "let's give a roll up for all soft drinks on yields. It could
// answer indirectly a situation like where durant shows it is missing 11 cases. The reality is
// they are probably legitimately missing some, but not all due to something else being over, like
// Bulk Coke in their case... add a rule to check for it to not have it flagged as a massive
// opportunity... separately note the combined variance of all the soft drinks and convert it to
// cases." Real Durant #5985 August 2026 numbers (qsr_variance_stat, service-role query): COKE/BULK
// +$569.68 (caseSz 75), DR PEPPER/BIB -$363.46/variance -56.09 (caseSz 5 → ~-11.22 cs, almost
// exactly the owner's "11 cases" example), POWERADE -$220.76, COKE/DIET/BIB -$190.06, MM OJ100
// -$108.44, DR PEPPER/DIET -$90.44, FANTA ORANGE/BIB -$76.40.
describe('soft-drink / fountain yield rollup', () => {
  const durantVariance = [
    { wrin: 'a', descr: '100% PURE BEEF', dolDiff: -300, cls: 'Food', variance: -20, rawWaste: 5, compWaste: 3 },
    { wrin: '00019-008', descr: 'COKE/BULK', dolDiff: 569.68, cls: 'Food', variance: 70.77, rawWaste: 0, compWaste: 0 },
    { wrin: '00486-002', descr: 'DR PEPPER /BIB', dolDiff: -363.46, cls: 'Food', variance: -56.09, rawWaste: 0, compWaste: 0 },
    { wrin: '07533-009', descr: 'POWERADE/MNTN BLAST/5.0 BIB', dolDiff: -220.76, cls: 'Food', variance: -25.22, rawWaste: 0, compWaste: 0 },
    { wrin: '00042-002', descr: 'COKE/DIET/BIB', dolDiff: -190.06, cls: 'Food', variance: -23.46, rawWaste: 0, compWaste: 0 },
    { wrin: '01945-023', descr: 'MM OJ100 (5+1)1.25GA(4.73L)FXP', dolDiff: -108.44, cls: 'Food', variance: -2.17, rawWaste: 0, compWaste: 0 },
    { wrin: '05776-003', descr: 'DR PEPPER/DIET/5.0 BIB', dolDiff: -90.44, cls: 'Food', variance: -14.92, rawWaste: 0, compWaste: 0 },
    { wrin: '00021-086', descr: 'FANTA ORANGE/BIB', dolDiff: -76.40, cls: 'Food', variance: -8.91, rawWaste: 0, compWaste: 0 },
  ];
  const caseSzByWrin = {
    '00019-008': 75, '00486-002': 5, '07533-009': 5, '00042-002': 5, '01945-023': 2, '05776-003': 5, '00021-086': 5,
  };
  const buildReport = () => {
    const res = runDiagnosis({ store: '0005985', storeName: 'Durant', period: '2026-08', data: { variance: durantVariance } });
    return formatDiagnosisReport(res, { caseSzByWrin });
  };

  it('surfaces the rollup section with the group net, gallons, and per-item cases', () => {
    const full = buildReport();
    expect(full).toMatch(/Soft-drink \/ fountain yield rollup/);
    // Net across the 6 items on the owner's narrowed list (MM OJ100 is NOT one of them — see the
    // dedicated exclusion test below): 569.68 -363.46 -220.76 -190.06 -90.44 -76.40 = -371.44
    expect(full).toMatch(/-\$371/); // money() rounds to whole dollars
    expect(full).toMatch(/6 soft-drink items/);
    expect(full).toMatch(/DR PEPPER \/BIB/);
    expect(full).toMatch(/-11\.22/); // owner's own "11 cases" example, to 2 decimals
    expect(full).toMatch(/\+0\.94/); // COKE/BULK cases: 70.77 / 75
    // Gallons column (owner req, 2026-08-31) — v.variance IS the gallon figure directly for these
    // items (confirmed against the owner's own "coke (bulk) case is 75 gallons"), and unlike cases
    // it sums to a real total across the whole group: 70.77-56.09-25.22-23.46-14.92-8.91 = -57.83.
    expect(full).toMatch(/\+70\.77/); // COKE/BULK gallons
    expect(full).toMatch(/-56\.09/); // DR PEPPER/BIB gallons
    expect(full).toMatch(/\*\*Total\*\* \| \*\*-\$371\*\* \| \*\*-57\.83\*\*/);
  });

  it('never picks a fountain item for the single "Investigate X" headline — a real Food item takes it instead', () => {
    const full = buildReport();
    // BEEF (-$300) is smaller than DR PEPPER/BIB (-$363) but must still be the headline, since
    // fountain items are excluded from that slot regardless of their own $ size.
    expect(full).toMatch(/\*\*Investigate 100% PURE BEEF\*\*/);
    expect(full).not.toMatch(/\*\*Investigate DR PEPPER/);
  });

  it('reframes a fountain item\'s action text toward BIB connections, not "recount"', () => {
    const full = buildReport();
    expect(full).toMatch(/check BIB connections \/ syrup ratios across the soft-drink group/);
    expect(full).toMatch(/not a standalone loss/);
  });

  it('excludes MM OJ100 (a juice, not on the owner\'s named list) from the rollup group', () => {
    // Owner, 2026-08-31, narrowing the group same day it shipped: "it should only be coke, dr
    // pepper, powerade, diet coke, sprite, hi c orange, diet dr pepper, and fanta orange." MM OJ100
    // matched the OLD, broader fountain-check regex (still used elsewhere, e.g. the self-serve-
    // tower over-portioning exemption) but must NOT be netted into or excluded-from-headline-duty
    // by THIS rollup.
    const full = buildReport();
    expect(full).toMatch(/MM OJ100/); // still shown in Reference/systemic-pattern sections
    // Isolate just the rollup table's own text (between its header and the next "## " heading) —
    // matching MM OJ100 anywhere in the FULL report would also hit its legitimate Reference-table
    // row, which is not what this test is checking.
    const rollupSection = full.split('## 🥤 Soft-drink / fountain yield rollup')[1].split(/\n## /)[0];
    expect(rollupSection).not.toMatch(/MM OJ100/);
    // MM OJ100 (-$108) is the largest of the remaining un-grouped Food/Condiment items after BEEF
    // takes the headline, so it should still be independently actionable (Top-5 fill), just not
    // grouped with the fountain rollup.
    expect(full).toMatch(/\*\*Investigate MM OJ100/);
  });

  it('with only 1 fountain item, no rollup and no group reframe (need 2+ to call it a pattern)', () => {
    const res = runDiagnosis({ store: 's', period: '2026-08', data: { variance: [
      { wrin: 'a', descr: '100% PURE BEEF', dolDiff: -300, cls: 'Food', variance: -20 },
      { wrin: 'b', descr: 'COKE/BULK', dolDiff: -569.68, cls: 'Food', variance: -70.77 },
    ] } });
    const full = formatDiagnosisReport(res, { caseSzByWrin: { b: 75 } });
    expect(full).not.toMatch(/Soft-drink \/ fountain yield rollup/);
    // A single fountain item alone can still be the topFC headline — the exclusion is about the
    // GROUP-context reframe, not "fountain items are never actionable."
    expect(full).toMatch(/\*\*Investigate COKE\/BULK\*\*/);
  });

  // 2026-08-31 — a THIRD, separate doNow source (the "recount may still help" push, scored ABOVE
  // both topFC and the Top-5 fill) was missed in the first pass: it fed the "Do these now" list
  // (and the Store Message abbreviated recap, which renders the same doNow array) with a plain
  // "Recount DR PEPPER /BIB" line, completely unfiltered by the fountain-group exclusion — exactly
  // reproduced from a live Durant Store Message screenshot the owner reported ("durant still shows
  // the same for dr pepper"). Hand-builds `findings` directly (bypassing the raw-items-timing check
  // engine's own count-history requirements) to isolate this one path.
  it('excludes a fountain-group item from the "recount may still help" doNow push too, not just topFC/Top-5', () => {
    const res = {
      store: '0005985', storeName: 'Durant', period: '2026-08',
      variance: durantVariance,
      findings: [
        { checkId: 'raw-items-timing', data: { wrin: '00486-002', late: true } }, // DR PEPPER /BIB
      ],
    };
    const full = formatDiagnosisReport(res, { caseSzByWrin });
    expect(full).not.toMatch(/\*\*Recount DR PEPPER/);
    // A non-fountain item on the same "recount may help" path is untouched.
    const res2 = {
      store: '0005985', storeName: 'Durant', period: '2026-08',
      variance: durantVariance,
      findings: [
        { checkId: 'raw-items-timing', data: { wrin: 'a', late: true } }, // 100% PURE BEEF
      ],
    };
    const full2 = formatDiagnosisReport(res2, { caseSzByWrin });
    expect(full2).toMatch(/\*\*Recount 100% PURE BEEF\*\*/);
  });
});
