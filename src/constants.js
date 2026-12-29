// @ts-nocheck
// Zero-dependency diacritic/case/whitespace fold, reused (not re-implemented) for the org-chart
// name-collision safeguard below -- see that section's own header comment for why this file
// imports the tiny src/utils/person-name.js module rather than engine/org-structure-match.js
// (which defines the same function but drags in that file's much heavier bulk-onboarding.js ->
// permissions.js -> panel-registry.js chain, which constants.js -- imported by nearly everything
// -- should not acquire).
import { normalizePersonName } from './utils/person-name.js';
import { businessDate } from './utils/date.js';

const DEFAULT_TARGETS={
  '3708':{tOepe:140,tTpph:5.6,tKvst:45,tKvsu:0.7,tPark:0.15,tAvgCheck:10.52,tProdSales:111513.16,tR2p:95,tLabor:0.22,tCrewLabor:0.21,tBonusLabor:0.2175,tCombLabor:0.2492,tGrowth:0.038,tRedBPct:0.0572,tRedBAvg:2.85,tRedBDollar:6485.62,tRedAPct:0.0033,tRedAAvg:2.58,tRedADollar:379.71,tPromoCnt:899.0,tPromoPct:0.0302,tPromoAmt:3420.74,tDiscCoupPct:0.0135,tDrawer:56.0,tPosOverPct:0.004088,tPosOverAmt:455.91,tRefundCnt:22.0,tRefundPct:0.001635,tRefundAmt:182.32,tRefundCash:49.6,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0006,tCashOSAmt:-66.65,tFOBBase:0.04,tCompWaste:0.002,tRawWaste:0.0035,tCondiment:0.0205,tEmpFood:0.002,tStatLoss:0.0105,tUnex:0.0,tFOBTarget:0.0385,tFOBTotal:0.2795,tFOBBonusBase:0.0375,tPaperCost:0.039,tOpSupply:2938.761005,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:6,tDigAppPct:0.272508163909489,tDigAppGCRD:265.1,tMcdGCRD:61.34917582417583,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:58,tShiftLeaders:8.7,tManagers:11,tHeadcount:68,tToShiftLeader:0.34440000000000004,tToCrew090:0.28890000000000005,tToCrewYTD:0.026036999999999998},
  '5183':{tOepe:145,tTpph:5.4,tKvst:60,tKvsu:0.98,tPark:0.14,tAvgCheck:10.56,tProdSales:162267.33,tR2p:85,tLabor:0.2125,tCrewLabor:0.22,tBonusLabor:0.2125,tCombLabor:0.2785,tGrowth:0.038,tRedBPct:0.0341,tRedBAvg:2.0,tRedBDollar:5616.96,tRedAPct:0.0016,tRedAAvg:2.09,tRedADollar:267.54,tPromoCnt:1426.0,tPromoPct:0.0306,tPromoAmt:5038.98,tDiscCoupPct:0.0155,tDrawer:72.0,tPosOverPct:0.003445,tPosOverAmt:558.95,tRefundCnt:27.0,tRefundPct:0.001367,tRefundAmt:221.76,tRefundCash:101.37,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-38.37,tFOBBase:0.041,tCompWaste:0.001,tRawWaste:0.0025,tCondiment:0.0195,tEmpFood:0.003,tStatLoss:0.013,tUnex:0.0,tFOBTarget:0.039,tFOBTotal:0.282,tFOBBonusBase:0.038,tPaperCost:0.037,tOpSupply:3509.44354,tOsat:0.9,tOsatB2B:0.015,tVoiceEAD:0.87,t1800Contacts:3,tDigAppPct:0.329176248437752,tDigAppGCRD:529.1,tMcdGCRD:88.83406593406593,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:54,tShiftLeaders:8.1,tManagers:13,tHeadcount:66,tToShiftLeader:0.34440000000000004,tToCrew090:0.5667,tToCrewYTD:0.016118999999999998},
  '5985':{tOepe:115,tTpph:6.1,tKvst:45,tKvsu:0.98,tPark:0.16,tAvgCheck:11.91,tProdSales:221408.74,tR2p:85,tLabor:0.195,tCrewLabor:0.2,tBonusLabor:0.21,tCombLabor:0.2477,tGrowth:0.038,tRedBPct:0.0318,tRedBAvg:2.47,tRedBDollar:7158.05,tRedAPct:0.0016,tRedAAvg:2.87,tRedADollar:350.2,tPromoCnt:1887.0,tPromoPct:0.0312,tPromoAmt:7012.45,tDiscCoupPct:0.015,tDrawer:0.0,tPosOverPct:0.003054,tPosOverAmt:676.13,tRefundCnt:8.0,tRefundPct:0.000238,tRefundAmt:52.77,tRefundCash:33.85,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0004,tCashOSAmt:-89.78,tFOBBase:0.038,tCompWaste:0.0015,tRawWaste:0.0025,tCondiment:0.019,tEmpFood:0.002,tStatLoss:0.013,tUnex:0.0,tFOBTarget:0.038,tFOBTotal:0.278,tFOBBonusBase:0.0385,tPaperCost:0.035,tOpSupply:4801.606758,tOsat:0.85,tOsatB2B:0.035,tVoiceEAD:0.7,t1800Contacts:10,tDigAppPct:0.324821766666221,tDigAppGCRD:617.1,tMcdGCRD:143.59835164835167,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:83,tShiftLeaders:12.45,tManagers:13,tHeadcount:95,tToShiftLeader:0.05,tToCrew090:0.30000000000000004,tToCrewYTD:1.283},
  '6178':{tOepe:190,tTpph:6.1,tKvst:75,tKvsu:0.75,tPark:0.12,tAvgCheck:10.88,tProdSales:389464.61,tR2p:90,tLabor:0.23,tCrewLabor:0.23,tBonusLabor:0.21,tCombLabor:0.2477,tGrowth:0.08,tRedBPct:0.0394,tRedBAvg:2.45,tRedBDollar:15494.49,tRedAPct:0.035,tRedAAvg:2.97,tRedADollar:1391.41,tPromoCnt:2897.0,tPromoPct:0.0325,tPromoAmt:12970.6,tDiscCoupPct:0.0134,tDrawer:166.0,tPosOverPct:0.003,tPosOverAmt:833.25,tRefundCnt:56.0,tRefundPct:0.001,tRefundAmt:468.44,tRefundCash:220.86,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0003,tCashOSAmt:-89.78,tFOBBase:0.04,tCompWaste:0.0012,tRawWaste:0.005,tCondiment:0.018,tEmpFood:0.002,tStatLoss:0.0125,tUnex:0.0,tFOBTarget:0.0387,tFOBTotal:0.2621,tFOBBonusBase:0.0385,tPaperCost:0.032,tOpSupply:2749.56,tOsat:0.7,tOsatB2B:0.085,tVoiceEAD:0.73,t1800Contacts:12,tDigAppPct:0.297,tDigAppGCRD:323.40000000000003,tMcdGCRD:19.580000000000002,tMcdWait:210,tMcdStars:4.5,tCrewStaffing:55,tShiftLeaders:8.25,tManagers:6,tHeadcount:60,tToShiftLeader:0.4,tToCrew090:1,tToCrewYTD:0.6275},
  '6838':{tOepe:180,tTpph:5.0,tKvst:60,tKvsu:0.6,tPark:0.15,tAvgCheck:12.09,tProdSales:372921.21,tR2p:95,tLabor:0.235,tCrewLabor:0.235,tBonusLabor:0.21,tCombLabor:0.2477,tGrowth:0.08,tRedBPct:0.0447,tRedBAvg:2.73,tRedBDollar:16842.65,tRedAPct:0.044,tRedAAvg:4.02,tRedADollar:1674.39,tPromoCnt:2270.0,tPromoPct:0.027,tPromoAmt:10179.18,tDiscCoupPct:0.0133,tDrawer:177.0,tPosOverPct:0.003,tPosOverAmt:85.15,tRefundCnt:30.0,tRefundPct:0.001,tRefundAmt:352.57,tRefundCash:179.79,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0003,tCashOSAmt:-89.78,tFOBBase:0.04,tCompWaste:0.0015,tRawWaste:0.004,tCondiment:0.018,tEmpFood:0.003,tStatLoss:0.01458,tUnex:0.0,tFOBTarget:0.04108,tFOBTotal:0.26688,tFOBBonusBase:0.0385,tPaperCost:0.0325,tOpSupply:2906.67,tOsat:0.7,tOsatB2B:0.085,tVoiceEAD:0.73,t1800Contacts:14,tDigAppPct:0.2671,tDigAppGCRD:237.60000000000002,tMcdGCRD:49.720000000000006,tMcdWait:195,tMcdStars:4.5,tCrewStaffing:59,tShiftLeaders:8.85,tManagers:12,tHeadcount:70,tToShiftLeader:0.5,tToCrew090:0.25,tToCrewYTD:1.0909},
  '6972':{tOepe:125,tTpph:5.5,tKvst:50,tKvsu:0.98,tPark:0.16,tAvgCheck:11.23,tProdSales:194752.07,tR2p:90,tLabor:0.2,tCrewLabor:0.21,tBonusLabor:0.2,tCombLabor:0.2264,tGrowth:0.038,tRedBPct:0.0379,tRedBAvg:2.43,tRedBDollar:7495.06,tRedAPct:0.0018,tRedAAvg:2.77,tRedADollar:363.49,tPromoCnt:1564.0,tPromoPct:0.0302,tPromoAmt:5977.53,tDiscCoupPct:0.013,tDrawer:75.0,tPosOverPct:0.003751,tPosOverAmt:730.61,tRefundCnt:14.0,tRefundPct:0.000992,tRefundAmt:193.15,tRefundCash:351.02,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-46.38,tFOBBase:0.0385,tCompWaste:0.0015,tRawWaste:0.0045,tCondiment:0.019,tEmpFood:0.0035,tStatLoss:0.011,tUnex:0.0,tFOBTarget:0.039498,tFOBTotal:0.274998,tFOBBonusBase:0.0365,tPaperCost:0.0365,tOpSupply:4412.102386,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:2,tDigAppPct:0.284145906292432,tDigAppGCRD:485.1,tMcdGCRD:114.44532967032967,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:98,tShiftLeaders:14.7,tManagers:13,tHeadcount:110,tToShiftLeader:0.2529,tToCrew090:0.36150000000000004,tToCrewYTD:0.024},
  '10034':{tOepe:195,tTpph:5.5,tKvst:65,tKvsu:0.18,tPark:0.14,tAvgCheck:11.73,tProdSales:393505.45,tR2p:80,tLabor:0.23,tCrewLabor:0.23,tBonusLabor:0.2,tCombLabor:0.2264,tGrowth:0.08,tRedBPct:0.0469,tRedBAvg:1.93,tRedBDollar:18592.38,tRedAPct:0.046,tRedAAvg:3.84,tRedADollar:1820.92,tPromoCnt:2413.0,tPromoPct:0.0289,tPromoAmt:11457.95,tDiscCoupPct:0.0121,tDrawer:206.0,tPosOverPct:0.003,tPosOverAmt:224.97,tRefundCnt:83.0,tRefundPct:0.001,tRefundAmt:643.31,tRefundCash:132.76,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-46.38,tFOBBase:0.04,tCompWaste:0.0015,tRawWaste:0.005,tCondiment:0.016,tEmpFood:0.003,tStatLoss:0.018,tUnex:0.0,tFOBTarget:0.043498,tFOBTotal:0.268098,tFOBBonusBase:0.0365,tPaperCost:0.0335,tOpSupply:2986.1025,tOsat:0.7,tOsatB2B:0.08,tVoiceEAD:0.7,t1800Contacts:10,tDigAppPct:0.2784,tDigAppGCRD:261.8,tMcdGCRD:15.180000000000001,tMcdWait:240,tMcdStars:4.5,tCrewStaffing:55,tShiftLeaders:8.25,tManagers:6,tHeadcount:60,tToShiftLeader:0.018000000000000002,tToCrew090:0.2353,tToCrewYTD:1.3333},
  '10422':{tOepe:120,tTpph:5.4,tKvst:45,tKvsu:0.96,tPark:0.12,tAvgCheck:11.04,tProdSales:134360.13,tR2p:80,tLabor:0.2125,tCrewLabor:0.2125,tBonusLabor:0.185,tCombLabor:0.2306,tGrowth:0.038,tRedBPct:0.0437,tRedBAvg:2.8,tRedBDollar:5933.25,tRedAPct:0.0022,tRedAAvg:2.66,tRedADollar:298.47,tPromoCnt:888.0,tPromoPct:0.0261,tPromoAmt:3543.96,tDiscCoupPct:0.012,tDrawer:14.0,tPosOverPct:0.003397,tPosOverAmt:456.47,tRefundCnt:1.0,tRefundPct:7.5e-05,tRefundAmt:10.09,tRefundCash:12.78,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0001,tCashOSAmt:8.19,tFOBBase:0.039,tCompWaste:0.002,tRawWaste:0.0025,tCondiment:0.018,tEmpFood:0.0025,tStatLoss:0.0135,tUnex:0.0,tFOBTarget:0.038468,tFOBTotal:0.275468,tFOBBonusBase:0.0365,tPaperCost:0.034,tOpSupply:3303.073507,tOsat:0.92,tOsatB2B:0.035,tVoiceEAD:0.8,t1800Contacts:12,tDigAppPct:0.271542114636156,tDigAppGCRD:308,tMcdGCRD:14.756318681318682,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:53,tShiftLeaders:7.949999999999999,tManagers:11,tHeadcount:63,tToShiftLeader:0.5,tToCrew090:0.4,tToCrewYTD:0.020852},
  '10915':{tOepe:135,tTpph:5.5,tKvst:45,tKvsu:0.92,tPark:0.12,tAvgCheck:10.43,tProdSales:136434.22,tR2p:65,tLabor:0.215,tCrewLabor:0.215,tBonusLabor:0.1875,tCombLabor:0.2138,tGrowth:0.038,tRedBPct:0.0383,tRedBAvg:2.11,tRedBDollar:5295.6,tRedAPct:0.004,tRedAAvg:3.46,tRedADollar:557.67,tPromoCnt:1438.0,tPromoPct:0.0391,tPromoAmt:5403.15,tDiscCoupPct:0.0155,tDrawer:50.0,tPosOverPct:0.000211,tPosOverAmt:28.85,tRefundCnt:9.0,tRefundPct:0.000542,tRefundAmt:73.92,tRefundCash:52.02,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0,tCashOSAmt:2.21,tFOBBase:0.0415,tCompWaste:0.002,tRawWaste:0.0055,tCondiment:0.019,tEmpFood:0.0045,tStatLoss:0.011,tUnex:0.0,tFOBTarget:0.042,tFOBTotal:0.2875,tFOBBonusBase:0.036,tPaperCost:0.0375,tOpSupply:3321.445598,tOsat:0.91,tOsatB2B:0.013,tVoiceEAD:0.92,t1800Contacts:3,tDigAppPct:0.34368496180312597,tDigAppGCRD:412.50000000000006,tMcdGCRD:37.735439560439566,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:55,tShiftLeaders:8.25,tManagers:11,tHeadcount:65,tToShiftLeader:0.2529,tToCrew090:0.5667,tToCrewYTD:0.018348},
  '11657':{tOepe:150,tTpph:6.0,tKvst:60,tKvsu:0.5,tPark:0.12,tAvgCheck:10.06,tProdSales:115478.85,tR2p:90,tLabor:0.22,tCrewLabor:0.22,tBonusLabor:0.1875,tCombLabor:0.2273,tGrowth:0.038,tRedBPct:0.0468,tRedBAvg:2.49,tRedBDollar:5482.62,tRedAPct:0.0021,tRedAAvg:2.39,tRedADollar:244.28,tPromoCnt:1024.0,tPromoPct:0.0313,tPromoAmt:3666.27,tDiscCoupPct:0.0135,tDrawer:60.0,tPosOverPct:0.002958,tPosOverAmt:341.55,tRefundCnt:20.0,tRefundPct:0.000974,tRefundAmt:112.49,tRefundCash:68.88,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0004,tCashOSAmt:-49.78,tFOBBase:0.045,tCompWaste:0.004,tRawWaste:0.0075,tCondiment:0.02,tEmpFood:0.0025,tStatLoss:0.015,tUnex:0.0,tFOBTarget:0.049,tFOBTotal:0.29,tFOBBonusBase:0.037,tPaperCost:0.0375,tOpSupply:2952.991464,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:2,tDigAppPct:0.304277561998745,tDigAppGCRD:331.1,tMcdGCRD:20.77912087912088,tMcdWait:170,tMcdStars:4.5,tCrewStaffing:43,tShiftLeaders:6.45,tManagers:11,tHeadcount:53,tToShiftLeader:0.48330000000000006,tToCrew090:0.4,tToCrewYTD:1.0211999999999999},
  '13113':{tOepe:130,tTpph:5.7,tKvst:50,tKvsu:0.5,tPark:0.14,tAvgCheck:10.72,tProdSales:101147.22,tR2p:60,tLabor:0.215,tCrewLabor:0.2125,tBonusLabor:0.1875,tCombLabor:0.2281,tGrowth:0.038,tRedBPct:0.0512,tRedBAvg:3.08,tRedBDollar:5243.61,tRedAPct:0.0029,tRedAAvg:3.22,tRedADollar:299.35,tPromoCnt:768.0,tPromoPct:0.0285,tPromoAmt:2922.87,tDiscCoupPct:0.013,tDrawer:49.0,tPosOverPct:0.003317,tPosOverAmt:335.51,tRefundCnt:12.0,tRefundPct:0.001031,tRefundAmt:104.28,tRefundCash:21.38,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.001,tCashOSAmt:-104.92,tFOBBase:0.0435,tCompWaste:0.001,tRawWaste:0.005,tCondiment:0.02,tEmpFood:0.0025,tStatLoss:0.015,tUnex:0.0,tFOBTarget:0.0435,tFOBTotal:0.2865,tFOBBonusBase:0.036,tPaperCost:0.0335,tOpSupply:2546.150372,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.82,t1800Contacts:2,tDigAppPct:0.27929401753495,tDigAppGCRD:234.3,tMcdGCRD:10.398626373626374,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:46,tShiftLeaders:6.8999999999999995,tManagers:10,tHeadcount:55,tToShiftLeader:1.0110999999999999,tToCrew090:0.1667,tToCrewYTD:0.016586},
  '18213':{tOepe:135,tTpph:5.5,tKvst:50,tKvsu:0.5,tPark:0.12,tAvgCheck:9.79,tProdSales:61438.07,tR2p:100,tLabor:0.225,tCrewLabor:0.225,tBonusLabor:0.2025,tCombLabor:0.2456,tGrowth:0.038,tRedBPct:0.0355,tRedBAvg:2.06,tRedBDollar:2206.83,tRedAPct:0.0025,tRedAAvg:2.4,tRedADollar:158.4,tPromoCnt:445.0,tPromoPct:0.0253,tPromoAmt:1572.38,tDiscCoupPct:0.0125,tDrawer:79.0,tPosOverPct:0.000277,tPosOverAmt:17.01,tRefundCnt:5.0,tRefundPct:0.000566,tRefundAmt:34.79,tRefundCash:35.11,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0001,tCashOSAmt:-3.71,tFOBBase:0.046,tCompWaste:0.0015,tRawWaste:0.008,tCondiment:0.02,tEmpFood:0.003,tStatLoss:0.0125,tUnex:0.0,tFOBTarget:0.045,tFOBTotal:0.2875,tFOBBonusBase:0.037,tPaperCost:0.0335,tOpSupply:1554.442808,tOsat:0.82,tOsatB2B:0.027,tVoiceEAD:0.88,t1800Contacts:10,tDigAppPct:0.280713409579882,tDigAppGCRD:155.10000000000002,tMcdGCRD:6.802472527472529,tMcdWait:110,tMcdStars:4.5,tCrewStaffing:25,tShiftLeaders:3.75,tManagers:8,tHeadcount:32,tToShiftLeader:0.05,tToCrew090:0.7000000000000001,tToCrewYTD:0.015521999999999998},
  '20475':{tOepe:135,tTpph:5.8,tKvst:45,tKvsu:0.85,tPark:0.12,tAvgCheck:10.03,tProdSales:109953.72,tR2p:60,tLabor:0.22,tCrewLabor:0.2125,tBonusLabor:0.2275,tCombLabor:0.264,tGrowth:0.038,tRedBPct:0.0375,tRedBAvg:2.3,tRedBDollar:4183.38,tRedAPct:0.0026,tRedAAvg:2.4,tRedADollar:295.32,tPromoCnt:1212.0,tPromoPct:0.0391,tPromoAmt:4367.18,tDiscCoupPct:0.0155,tDrawer:58.0,tPosOverPct:0.001424,tPosOverAmt:156.57,tRefundCnt:14.0,tRefundPct:0.001614,tRefundAmt:177.44,tRefundCash:21.65,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0007,tCashOSAmt:-80.91,tFOBBase:0.038,tCompWaste:0.0015,tRawWaste:0.0025,tCondiment:0.018,tEmpFood:0.003,tStatLoss:0.013,tUnex:0.0,tFOBTarget:0.037961,tFOBTotal:0.280961,tFOBBonusBase:0.0385,tPaperCost:0.0365,tOpSupply:2485.813027,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.85,t1800Contacts:8,tDigAppPct:0.368513333273908,tDigAppGCRD:398.20000000000005,tMcdGCRD:55.47445054945055,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:41,tShiftLeaders:6.1499999999999995,tManagers:10,tHeadcount:50,tToShiftLeader:0.19999999999999998,tToCrew090:0.1222,tToCrewYTD:0.017408999999999997},
  '24471':{tOepe:155,tTpph:5.4,tKvst:55,tKvsu:0.6,tPark:0.15,tAvgCheck:10.4,tProdSales:108267.81,tR2p:90,tLabor:0.2175,tCrewLabor:0.215,tBonusLabor:0.225,tCombLabor:0.2549,tGrowth:0.038,tRedBPct:0.05,tRedBAvg:2.76,tRedBDollar:5477.68,tRedAPct:0.0027,tRedAAvg:2.63,tRedADollar:295.0,tPromoCnt:833.0,tPromoPct:0.0301,tPromoAmt:3289.85,tDiscCoupPct:0.014,tDrawer:77.0,tPosOverPct:0.002766,tPosOverAmt:299.42,tRefundCnt:10.0,tRefundPct:0.001066,tRefundAmt:115.37,tRefundCash:7.51,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0005,tCashOSAmt:-53.29,tFOBBase:0.045,tCompWaste:0.0035,tRawWaste:0.007,tCondiment:0.0205,tEmpFood:0.003,tStatLoss:0.012,tUnex:0.0,tFOBTarget:0.046,tFOBTotal:0.2875,tFOBBonusBase:0.0355,tPaperCost:0.035,tOpSupply:2720.468452,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:10,tDigAppPct:0.269354979792947,tDigAppGCRD:268.40000000000003,tMcdGCRD:27.8989010989011,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:63,tShiftLeaders:9.45,tManagers:11,tHeadcount:73,tToShiftLeader:0.30000000000000004,tToCrew090:0.06669999999999998,tToCrewYTD:0.031222},
  '29760':{tOepe:120,tTpph:4.9,tKvst:50,tKvsu:0.95,tPark:0.2,tAvgCheck:11.75,tProdSales:172872.92,tR2p:80,tLabor:0.21,tCrewLabor:0.21,tBonusLabor:0.1925,tCombLabor:0.2298,tGrowth:0.038,tRedBPct:0.0341,tRedBAvg:2.03,tRedBDollar:6009.52,tRedAPct:0.0018,tRedAAvg:2.61,tRedADollar:321.11,tPromoCnt:1184.0,tPromoPct:0.0253,tPromoAmt:4458.74,tDiscCoupPct:0.0135,tDrawer:132.0,tPosOverPct:0.003708,tPosOverAmt:640.94,tRefundCnt:18.0,tRefundPct:0.000814,tRefundAmt:140.7,tRefundCash:60.7,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0002,tCashOSAmt:37.54,tFOBBase:0.037,tCompWaste:0.0015,tRawWaste:0.0035,tCondiment:0.02,tEmpFood:0.0035,tStatLoss:0.009,tUnex:0.0,tFOBTarget:0.0375,tFOBTotal:0.2785,tFOBBonusBase:0.036,tPaperCost:0.035,tOpSupply:3809.162379,tOsat:0.83,tOsatB2B:0.035,tVoiceEAD:0.85,t1800Contacts:8,tDigAppPct:0.297494613641211,tDigAppGCRD:431.20000000000005,tMcdGCRD:120.51346153846154,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:90,tShiftLeaders:13.5,tManagers:13,tHeadcount:102,tToShiftLeader:0.23329999999999998,tToCrew090:0.3286,tToCrewYTD:0.016419},
  '31357':{tOepe:140,tTpph:6.1,tKvst:65,tKvsu:0.6,tPark:0.15,tAvgCheck:10.44,tProdSales:108780.31,tR2p:75,tLabor:0.2175,tCrewLabor:0.2125,tBonusLabor:0.2075,tCombLabor:0.2388,tGrowth:0.038,tRedBPct:0.0321,tRedBAvg:2.44,tRedBDollar:3535.47,tRedAPct:0.0009,tRedAAvg:2.02,tRedADollar:98.84,tPromoCnt:862.0,tPromoPct:0.0318,tPromoAmt:3494.08,tDiscCoupPct:0.013,tDrawer:81.0,tPosOverPct:0.003364,tPosOverAmt:365.95,tRefundCnt:9.0,tRefundPct:0.00112,tRefundAmt:121.88,tRefundCash:75.52,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-18.83,tFOBBase:0.043,tCompWaste:0.0015,tRawWaste:0.0055,tCondiment:0.02,tEmpFood:0.0025,tStatLoss:0.014,tUnex:0.0,tFOBTarget:0.043475,tFOBTotal:0.283975,tFOBBonusBase:0.038,tPaperCost:0.035,tOpSupply:2753.983094,tOsat:0.88,tOsatB2B:0.029,tVoiceEAD:0.92,t1800Contacts:5,tDigAppPct:0.299300487881807,tDigAppGCRD:292.6,tMcdGCRD:24.970604395604397,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:44,tShiftLeaders:6.6,tManagers:11,tHeadcount:54,tToShiftLeader:0.05,tToCrew090:0.9,tToCrewYTD:0.7485},
  '32525':{tOepe:135,tTpph:5.3,tKvst:40,tKvsu:0.55,tPark:0.15,tAvgCheck:10.48,tProdSales:82653.18,tR2p:85,tLabor:0.215,tCrewLabor:0.22,tBonusLabor:0.1975,tCombLabor:0.2524,tGrowth:0.038,tRedBPct:0.0455,tRedBAvg:2.59,tRedBDollar:3805.14,tRedAPct:0.0019,tRedAAvg:2.42,tRedADollar:154.94,tPromoCnt:676.0,tPromoPct:0.029,tPromoAmt:2426.89,tDiscCoupPct:0.012,tDrawer:67.0,tPosOverPct:0.002032,tPosOverAmt:167.92,tRefundCnt:4.0,tRefundPct:0.000411,tRefundAmt:34.0,tRefundCash:3.71,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-15.14,tFOBBase:0.045,tCompWaste:0.0015,tRawWaste:0.008,tCondiment:0.018,tEmpFood:0.0025,tStatLoss:0.013,tUnex:0.0,tFOBTarget:0.043,tFOBTotal:0.2875,tFOBBonusBase:0.036,tPaperCost:0.036,tOpSupply:2012.66182,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:7,tDigAppPct:0.31417560725707,tDigAppGCRD:237.60000000000002,tMcdGCRD:16.134340659340662,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:34,tShiftLeaders:5.1,tManagers:9,tHeadcount:42,tToShiftLeader:0.4,tToCrew090:0.4,tToCrewYTD:0.020515},
  '33109':{tOepe:75,tTpph:6.2,tKvst:40,tKvsu:0.55,tPark:0.18,tAvgCheck:9.67,tProdSales:91341.32,tR2p:75,tLabor:0.215,tCrewLabor:0.215,tBonusLabor:0.2,tCombLabor:0.2549,tGrowth:0.038,tRedBPct:0.0477,tRedBAvg:2.66,tRedBDollar:4389.89,tRedAPct:0.0025,tRedAAvg:2.14,tRedADollar:228.48,tPromoCnt:709.0,tPromoPct:0.0267,tPromoAmt:2462.44,tDiscCoupPct:0.011,tDrawer:81.0,tPosOverPct:0.000132,tPosOverAmt:12.07,tRefundCnt:2.0,tRefundPct:0.000258,tRefundAmt:23.61,tRefundCash:19.98,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0001,tCashOSAmt:7.82,tFOBBase:0.039,tCompWaste:0.001,tRawWaste:0.004,tCondiment:0.019,tEmpFood:0.002,tStatLoss:0.012,tUnex:0.0,tFOBTarget:0.038,tFOBTotal:0.279,tFOBBonusBase:0.037,tPaperCost:0.0355,tOpSupply:2390.87029,tOsat:0.82,tOsatB2B:0.04,tVoiceEAD:0.75,t1800Contacts:10,tDigAppPct:0.261879643429095,tDigAppGCRD:231.00000000000003,tMcdGCRD:7.237637362637363,tMcdWait:120,tMcdStars:4.5,tCrewStaffing:27,tShiftLeaders:4.05,tManagers:9,tHeadcount:35,tToShiftLeader:0.1857,tToCrew090:0.4,tToCrewYTD:1.3516},
  '33222':{tOepe:120,tTpph:4.9,tKvst:60,tKvsu:0.6,tPark:0.3,tAvgCheck:11.0,tProdSales:84046.16,tR2p:90,tLabor:0.215,tCrewLabor:0.2325,tBonusLabor:0.195,tCombLabor:0.2363,tGrowth:0.038,tRedBPct:0.0268,tRedBAvg:2.06,tRedBDollar:2278.15,tRedAPct:0.0018,tRedAAvg:2.99,tRedADollar:149.43,tPromoCnt:725.0,tPromoPct:0.0311,tPromoAmt:2649.3,tDiscCoupPct:0.012,tDrawer:46.0,tPosOverPct:0.001107,tPosOverAmt:93.04,tRefundCnt:1.0,tRefundPct:7.6e-05,tRefundAmt:6.41,tRefundCash:24.47,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0001,tCashOSAmt:-11.73,tFOBBase:0.045,tCompWaste:0.0015,tRawWaste:0.0065,tCondiment:0.021,tEmpFood:0.0015,tStatLoss:0.013,tUnex:0.0,tFOBTarget:0.0435,tFOBTotal:0.2855,tFOBBonusBase:0.037,tPaperCost:0.0335,tOpSupply:2093.791559,tOsat:0.85,tOsatB2B:0.035,tVoiceEAD:0.85,t1800Contacts:5,tDigAppPct:0.338480860098285,tDigAppGCRD:221.10000000000002,tMcdGCRD:11.924725274725276,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:41,tShiftLeaders:6.1499999999999995,tManagers:10,tHeadcount:50,tToShiftLeader:0.05379999999999999,tToCrew090:0.4,tToCrewYTD:1.4333},
  '33704':{tOepe:140,tTpph:5.4,tKvst:60,tKvsu:0.6,tPark:0.13,tAvgCheck:10.45,tProdSales:104408.87,tR2p:80,tLabor:0.215,tCrewLabor:0.215,tBonusLabor:0.195,tCombLabor:0.2324,tGrowth:0.038,tRedBPct:0.0313,tRedBAvg:1.95,tRedBDollar:3304.92,tRedAPct:0.0018,tRedAAvg:2.71,tRedADollar:186.92,tPromoCnt:1107.0,tPromoPct:0.0377,tPromoAmt:3990.26,tDiscCoupPct:0.016,tDrawer:58.0,tPosOverPct:0.001842,tPosOverAmt:192.34,tRefundCnt:10.0,tRefundPct:0.000985,tRefundAmt:102.89,tRefundCash:0.0,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0001,tCashOSAmt:14.49,tFOBBase:0.041,tCompWaste:0.0015,tRawWaste:0.005,tCondiment:0.0185,tEmpFood:0.004,tStatLoss:0.011,tUnex:0.0,tFOBTarget:0.04,tFOBTotal:0.2835,tFOBBonusBase:0.035,tPaperCost:0.0355,tOpSupply:2964.15366,tOsat:0.87,tOsatB2B:0.029,tVoiceEAD:0.85,t1800Contacts:2,tDigAppPct:0.382086223479453,tDigAppGCRD:366.3,tMcdGCRD:21.42582417582418,tMcdWait:165,tMcdStars:4.5,tCrewStaffing:39,tShiftLeaders:5.85,tManagers:10,tHeadcount:48,tToShiftLeader:0.6778000000000001,tToCrew090:-0.1,tToCrewYTD:0.018697},
  '34222':{tOepe:125,tTpph:5.0,tKvst:45,tKvsu:0.55,tPark:0.12,tAvgCheck:11.2,tProdSales:94807.93,tR2p:75,tLabor:0.215,tCrewLabor:0.225,tBonusLabor:0.195,tCombLabor:0.2399,tGrowth:0.038,tRedBPct:0.0273,tRedBAvg:1.98,tRedBDollar:2629.71,tRedAPct:0.0016,tRedAAvg:2.23,tRedADollar:158.33,tPromoCnt:892.0,tPromoPct:0.0347,tPromoAmt:3335.23,tDiscCoupPct:0.0145,tDrawer:36.0,tPosOverPct:0.003207,tPosOverAmt:304.02,tRefundCnt:7.0,tRefundPct:0.000361,tRefundAmt:34.2,tRefundCash:11.47,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0,tCashOSAmt:0.69,tFOBBase:0.038,tCompWaste:0.0015,tRawWaste:0.005,tCondiment:0.019,tEmpFood:0.004,tStatLoss:0.0075,tUnex:0.0,tFOBTarget:0.037,tFOBTotal:0.2815,tFOBBonusBase:0.0375,tPaperCost:0.035,tOpSupply:2531.01357,tOsat:0.86,tOsatB2B:0.037,tVoiceEAD:0.9,t1800Contacts:6,tDigAppPct:0.355352844759761,tDigAppGCRD:278.3,tMcdGCRD:15.121978021978022,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:39,tShiftLeaders:5.85,tManagers:10,tHeadcount:48,tToShiftLeader:0.4,tToCrew090:-0.1,tToCrewYTD:0.021647},
  '35064':{tOepe:130,tTpph:4.9,tKvst:45,tKvsu:0.55,tPark:0.15,tAvgCheck:10.06,tProdSales:71728.46,tR2p:60,tLabor:0.22,tCrewLabor:0.23,tBonusLabor:0.2275,tCombLabor:0.2548,tGrowth:0.038,tRedBPct:0.0465,tRedBAvg:2.72,tRedBDollar:3366.71,tRedAPct:0.005,tRedAAvg:4.53,tRedADollar:362.74,tPromoCnt:732.0,tPromoPct:0.0402,tPromoAmt:2909.15,tDiscCoupPct:0.014,tDrawer:85.0,tPosOverPct:0.0,tPosOverAmt:0.0,tRefundCnt:11.0,tRefundPct:0.001124,tRefundAmt:80.62,tRefundCash:16.73,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:0.0,tCashOSAmt:-3.36,tFOBBase:0.046,tCompWaste:0.002,tRawWaste:0.0065,tCondiment:0.02,tEmpFood:0.0035,tStatLoss:0.014,tUnex:0.0,tFOBTarget:0.046,tFOBTotal:0.2975,tFOBBonusBase:0.0355,tPaperCost:0.037,tOpSupply:1725.893122,tOsat:0.82,tOsatB2B:0.034,tVoiceEAD:0.75,t1800Contacts:10,tDigAppPct:0.328794440718926,tDigAppGCRD:234.3,tMcdGCRD:0.5832417582417583,tMcdWait:120,tMcdStars:4.5,tCrewStaffing:42,tShiftLeaders:6.3,tManagers:9,tHeadcount:50,tToShiftLeader:0.5,tToCrew090:0.23329999999999998,tToCrewYTD:0.016142999999999998},
  '35242':{tOepe:150,tTpph:5.9,tKvst:50,tKvsu:0.3,tPark:0.12,tAvgCheck:11.53,tProdSales:313111.84,tR2p:100,tLabor:0.23,tCrewLabor:0.23,tBonusLabor:0.2275,tCombLabor:0.2548,tGrowth:0.08,tRedBPct:0.0351,tRedBAvg:2.85,tRedBDollar:11051.85,tRedAPct:0.0041,tRedAAvg:4.27,tRedADollar:1285.65,tPromoCnt:1749.0,tPromoPct:0.0235,tPromoAmt:7414.93,tDiscCoupPct:0.0128,tDrawer:158.0,tPosOverPct:0.003,tPosOverAmt:20.62,tRefundCnt:36.0,tRefundPct:0.001,tRefundAmt:197.64,tRefundCash:235.14,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-49.78,tFOBBase:0.04,tCompWaste:0.001,tRawWaste:0.007,tCondiment:0.017,tEmpFood:0.002,tStatLoss:0.0095,tUnex:0.0,tFOBTarget:0.0365,tFOBTotal:0.2718,tFOBBonusBase:0.0355,tPaperCost:0.0305,tOpSupply:2774.349,tOsat:0.7,tOsatB2B:0.085,tVoiceEAD:0.73,t1800Contacts:14,tDigAppPct:0.2765,tDigAppGCRD:205.70000000000002,tMcdGCRD:7.8100000000000005,tMcdWait:210,tMcdStars:4.5,tCrewStaffing:52,tShiftLeaders:7.8,tManagers:9,tHeadcount:60,tToShiftLeader:0.25,tToCrew090:0.5,tToCrewYTD:0.8},
  '37566':{tOepe:165,tTpph:5.7,tKvst:70,tKvsu:0.4,tPark:0.12,tAvgCheck:11.24,tProdSales:372957.72,tR2p:90,tLabor:0.235,tCrewLabor:0.235,tBonusLabor:0.2275,tCombLabor:0.2548,tGrowth:0.08,tRedBPct:0.0372,tRedBAvg:3.13,tRedBDollar:13944.12,tRedAPct:0.0033,tRedAAvg:3.44,tRedADollar:1233.29,tPromoCnt:2264.0,tPromoPct:0.0248,tPromoAmt:9312.28,tDiscCoupPct:0.0137,tDrawer:188.0,tPosOverPct:0.003,tPosOverAmt:512.01,tRefundCnt:41.0,tRefundPct:0.001,tRefundAmt:276.78,tRefundCash:99.53,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0001,tCashOSAmt:-15.14,tFOBBase:0.04,tCompWaste:0.0005,tRawWaste:0.0025,tCondiment:0.0155,tEmpFood:0.0015,tStatLoss:0.018,tUnex:0.0,tFOBTarget:0.038,tFOBTotal:0.2692,tFOBBonusBase:0.0355,tPaperCost:0.032,tOpSupply:2904.0845,tOsat:0.7,tOsatB2B:0.08,tVoiceEAD:0.7,t1800Contacts:5,tDigAppPct:0.266,tDigAppGCRD:257.40000000000003,tMcdGCRD:6.2700000000000005,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:61,tShiftLeaders:9.15,tManagers:5,tHeadcount:65,tToShiftLeader:0.02,tToCrew090:0.6111,tToCrewYTD:1.4545},
  '38609':{tOepe:150,tTpph:5.7,tKvst:70,tKvsu:0.88,tPark:0.2,tAvgCheck:11.86,tProdSales:379463.39,tR2p:110,tLabor:0.23,tCrewLabor:0.235,tBonusLabor:0.2275,tCombLabor:0.2548,tGrowth:0.08,tRedBPct:0.0284,tRedBAvg:2.71,tRedBDollar:10883.87,tRedAPct:0.0029,tRedAAvg:2.95,tRedADollar:1107.39,tPromoCnt:2715.0,tPromoPct:0.0255,tPromoAmt:9780.48,tDiscCoupPct:0.0122,tDrawer:92.0,tPosOverPct:0.003,tPosOverAmt:1039.45,tRefundCnt:21.0,tRefundPct:0.001,tRefundAmt:223.22,tRefundCash:177.55,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0002,tCashOSAmt:-53.29,tFOBBase:0.04,tCompWaste:0.0005,tRawWaste:0.0025,tCondiment:0.017,tEmpFood:0.002,tStatLoss:0.011,tUnex:0.0,tFOBTarget:0.033,tFOBTotal:0.2602,tFOBBonusBase:0.0355,tPaperCost:0.031,tOpSupply:3329.0335,tOsat:0.7,tOsatB2B:0.085,tVoiceEAD:0.73,t1800Contacts:5,tDigAppPct:0.2861,tDigAppGCRD:278.3,tMcdGCRD:55.00000000000001,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:47,tShiftLeaders:7.05,tManagers:9,tHeadcount:55,tToShiftLeader:0,tToCrew090:0.5,tToCrewYTD:0.019556},
  '43380':{tOepe:110,tTpph:5.5,tKvst:55,tKvsu:0.6,tPark:0.12,tAvgCheck:10.05,tProdSales:66087.9,tR2p:85,tLabor:0.225,tCrewLabor:0.215,tBonusLabor:0.2125,tCombLabor:0.2455,tGrowth:0.038,tRedBPct:0.0313,tRedBAvg:3.08,tRedBDollar:2087.59,tRedAPct:0.0037,tRedAAvg:2.8,tRedADollar:243.19,tPromoCnt:649.0,tPromoPct:0.0335,tPromoAmt:2228.33,tDiscCoupPct:0.012,tDrawer:46.0,tPosOverPct:0.00318,tPosOverAmt:210.16,tRefundCnt:0.0,tRefundPct:0.0,tRefundAmt:0.0,tRefundCash:0.0,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0004,tCashOSAmt:-24.01,tFOBBase:0.0405,tCompWaste:0.001,tRawWaste:0.004,tCondiment:0.02,tEmpFood:0.004,tStatLoss:0.011,tUnex:0.0,tFOBTarget:0.04,tFOBTotal:0.2895,tFOBBonusBase:0.0365,tPaperCost:0.034,tOpSupply:1564.229045,tOsat:0.9,tOsatB2B:0.04,tVoiceEAD:0.9,t1800Contacts:14,tDigAppPct:0.374157753397364,tDigAppGCRD:235.4,tMcdGCRD:0,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:25,tShiftLeaders:3.75,tManagers:11,tHeadcount:35,tToShiftLeader:1.5,tToCrew090:-0.1,tToCrewYTD:0.025537999999999998},
  '43701':{tOepe:210,tTpph:4.8,tKvst:80,tKvsu:0.3,tPark:0.24,tAvgCheck:12.49,tProdSales:141572.93,tR2p:95,tLabor:0.26,tCrewLabor:0.26,tBonusLabor:0.2125,tCombLabor:0.2455,tGrowth:0.08,tRedBPct:0.0458,tRedBAvg:3.43,tRedBDollar:6527.98,tRedAPct:0.029,tRedAAvg:4.0,tRedADollar:415.92,tPromoCnt:585.0,tPromoPct:0.0177,tPromoAmt:2515.1,tDiscCoupPct:0.0088,tDrawer:150.0,tPosOverPct:0.003,tPosOverAmt:118.05,tRefundCnt:28.0,tRefundPct:0.001,tRefundAmt:380.19,tRefundCash:144.16,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0003,tCashOSAmt:-24.01,tFOBBase:0.04,tCompWaste:0.0015,tRawWaste:0.008,tCondiment:0.017,tEmpFood:0.002,tStatLoss:0.02,tUnex:0.0,tFOBTarget:0.0485,tFOBTotal:0.2523,tFOBBonusBase:0.0365,tPaperCost:0.03,tOpSupply:1564.237545,tOsat:0.7,tOsatB2B:0.1,tVoiceEAD:0.8,t1800Contacts:2,tDigAppPct:0.2151,tDigAppGCRD:113.30000000000001,tMcdGCRD:0,tMcdWait:180,tMcdStars:4.5,tCrewStaffing:36,tShiftLeaders:5.3999999999999995,tManagers:5,tHeadcount:40,tToShiftLeader:0,tToCrew090:0,tToCrewYTD:0.5263},
  // '44689' Lindsay-standalone -- the new freestanding build replacing 18213 (Lindsay-Wal-Mart),
  // last day of operation 2026-11-10, new store projected to open 2026-11-14/15 (dates not
  // final as of this entry -- see storeLifecycle below). NO real data exists for this loc yet,
  // so every field here is a PLACEHOLDER: a verbatim copy of 18213's current targets (same crew,
  // same GM, same menu -- just a different building), not a fabricated number. Replace with real
  // figures once 44689 has its own trading history; do not treat these as owner-reviewed targets.
  '44689':{tOepe:135,tTpph:5.5,tKvst:50,tKvsu:0.5,tPark:0.12,tAvgCheck:9.79,tProdSales:61438.07,tR2p:100,tLabor:0.225,tCrewLabor:0.225,tBonusLabor:0.2025,tCombLabor:0.2456,tGrowth:0.038,tRedBPct:0.0355,tRedBAvg:2.06,tRedBDollar:2206.83,tRedAPct:0.0025,tRedAAvg:2.4,tRedADollar:158.4,tPromoCnt:445.0,tPromoPct:0.0253,tPromoAmt:1572.38,tDiscCoupPct:0.0125,tDrawer:79.0,tPosOverPct:0.000277,tPosOverAmt:17.01,tRefundCnt:5.0,tRefundPct:0.000566,tRefundAmt:34.79,tRefundCash:35.11,tManRefPct:0.0,tManRefAmt:0.0,tCashOSPct:-0.0001,tCashOSAmt:-3.71,tFOBBase:0.046,tCompWaste:0.0015,tRawWaste:0.008,tCondiment:0.02,tEmpFood:0.003,tStatLoss:0.0125,tUnex:0.0,tFOBTarget:0.045,tFOBTotal:0.2875,tFOBBonusBase:0.037,tPaperCost:0.0335,tOpSupply:1554.442808,tOsat:0.82,tOsatB2B:0.027,tVoiceEAD:0.88,t1800Contacts:10,tDigAppPct:0.280713409579882,tDigAppGCRD:155.10000000000002,tMcdGCRD:6.802472527472529,tMcdWait:110,tMcdStars:4.5,tCrewStaffing:25,tShiftLeaders:3.75,tManagers:8,tHeadcount:32,tToShiftLeader:0.05,tToCrew090:0.7000000000000001,tToCrewYTD:0.015521999999999998},
};

// DEFAULT_MODEL_ASSIGNMENTS (v184) — walk-forward backtest on full data
// Model: 'di'=Dialed-In  'ly'=LY Adjusted  'dow'=DOW Trend
// ── June 2026 projection targets ─────────────────────────────────────
(function(){
  if(DEFAULT_TARGETS['10034']) Object.assign(DEFAULT_TARGETS['10034'],{tJuneProj:390070.57,tQSRSoftProj:0,tJuneTpph:5.75});
  if(DEFAULT_TARGETS['10422']) Object.assign(DEFAULT_TARGETS['10422'],{tJuneProj:406772.65,tQSRSoftProj:358513.02,tJuneTpph:5.3});
  if(DEFAULT_TARGETS['10915']) Object.assign(DEFAULT_TARGETS['10915'],{tJuneProj:364602.36,tQSRSoftProj:360237.01,tJuneTpph:5.4});
  if(DEFAULT_TARGETS['11657']) Object.assign(DEFAULT_TARGETS['11657'],{tJuneProj:349014.0,tQSRSoftProj:314876.92,tJuneTpph:5.9});
  if(DEFAULT_TARGETS['13113']) Object.assign(DEFAULT_TARGETS['13113'],{tJuneProj:294588.25,tQSRSoftProj:273041.62,tJuneTpph:5.5});
  if(DEFAULT_TARGETS['18213']) Object.assign(DEFAULT_TARGETS['18213'],{tJuneProj:180548.0,tQSRSoftProj:171881.96,tJuneTpph:5.3});
  if(DEFAULT_TARGETS['20475']) Object.assign(DEFAULT_TARGETS['20475'],{tJuneProj:311896.72,tQSRSoftProj:292525.48,tJuneTpph:5.7});
  if(DEFAULT_TARGETS['24471']) Object.assign(DEFAULT_TARGETS['24471'],{tJuneProj:323386.75,tQSRSoftProj:293050.52,tJuneTpph:5.4});
  if(DEFAULT_TARGETS['29760']) Object.assign(DEFAULT_TARGETS['29760'],{tJuneProj:517873.65,tQSRSoftProj:470868.02,tJuneTpph:5.0});
  if(DEFAULT_TARGETS['31357']) Object.assign(DEFAULT_TARGETS['31357'],{tJuneProj:326730.1,tQSRSoftProj:300406.91,tJuneTpph:6.2});
  if(DEFAULT_TARGETS['32525']) Object.assign(DEFAULT_TARGETS['32525'],{tJuneProj:267795.67,tQSRSoftProj:224481.76,tJuneTpph:5.8});
  if(DEFAULT_TARGETS['33109']) Object.assign(DEFAULT_TARGETS['33109'],{tJuneProj:276397.89,tQSRSoftProj:264559.52,tJuneTpph:6.35});
  if(DEFAULT_TARGETS['33222']) Object.assign(DEFAULT_TARGETS['33222'],{tJuneProj:242172.88,tQSRSoftProj:231821.43,tJuneTpph:5.25});
  if(DEFAULT_TARGETS['33704']) Object.assign(DEFAULT_TARGETS['33704'],{tJuneProj:278186.12,tQSRSoftProj:278958.5,tJuneTpph:5.35});
  if(DEFAULT_TARGETS['34222']) Object.assign(DEFAULT_TARGETS['34222'],{tJuneProj:281817.67,tQSRSoftProj:268143.84,tJuneTpph:5.3});
  if(DEFAULT_TARGETS['35064']) Object.assign(DEFAULT_TARGETS['35064'],{tJuneProj:200943.78,tQSRSoftProj:194420.27,tJuneTpph:4.5});
  if(DEFAULT_TARGETS['35242']) Object.assign(DEFAULT_TARGETS['35242'],{tJuneProj:298328.28,tQSRSoftProj:0,tJuneTpph:5.6});
  if(DEFAULT_TARGETS['3708']) Object.assign(DEFAULT_TARGETS['3708'],{tJuneProj:315527.29,tQSRSoftProj:317670.91,tJuneTpph:5.5});
  if(DEFAULT_TARGETS['37566']) Object.assign(DEFAULT_TARGETS['37566'],{tJuneProj:363776.25,tQSRSoftProj:0,tJuneTpph:5.7});
  if(DEFAULT_TARGETS['38609']) Object.assign(DEFAULT_TARGETS['38609'],{tJuneProj:412655.74,tQSRSoftProj:0,tJuneTpph:5.7});
  if(DEFAULT_TARGETS['43380']) Object.assign(DEFAULT_TARGETS['43380'],{tJuneProj:174712.84,tQSRSoftProj:178783.79,tJuneTpph:5.25});
  if(DEFAULT_TARGETS['43701']) Object.assign(DEFAULT_TARGETS['43701'],{tJuneProj:202809.0,tQSRSoftProj:0,tJuneTpph:4.8});
  if(DEFAULT_TARGETS['5183']) Object.assign(DEFAULT_TARGETS['5183'],{tJuneProj:461920.0,tQSRSoftProj:459256.04,tJuneTpph:5.35});
  if(DEFAULT_TARGETS['5985']) Object.assign(DEFAULT_TARGETS['5985'],{tJuneProj:635841.49,tQSRSoftProj:611699.16,tJuneTpph:5.9});
  if(DEFAULT_TARGETS['6178']) Object.assign(DEFAULT_TARGETS['6178'],{tJuneProj:368896.07,tQSRSoftProj:0,tJuneTpph:6.1});
  if(DEFAULT_TARGETS['6838']) Object.assign(DEFAULT_TARGETS['6838'],{tJuneProj:384958.89,tQSRSoftProj:0,tJuneTpph:5.5});
  if(DEFAULT_TARGETS['6972']) Object.assign(DEFAULT_TARGETS['6972'],{tJuneProj:530189.06,tQSRSoftProj:532447.36,tJuneTpph:5.35});
})();

const DEFAULT_MODEL_ASSIGNMENTS = {
  '3708':{weekly:{model:'ae',mape:8.1,ref:'🤖 AE 8.1% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:5.7,ref:'6W: DI 5.7% vs DOW 6.5% vs LY 16.0%',n:42},yearly:{model:'di',mape:9.3,ref:'ALL: DI 9.3% vs LY 115%+',n:1580},note:'Highest volume. DOW scheduling; DI monthly+yearly.'},
  '5183':{weekly:{model:'ae',mape:7.6,ref:'🤖 AE 7.6% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:5.0,ref:'6W: DI 5.0% vs DOW 5.6% vs LY 6.4%',n:42},yearly:{model:'di',mape:9.7,ref:'ALL: DI 9.7% vs DOW 12.6%',n:1581},note:'Consistent ops. DOW short-term; DI longer horizons.'},
  '5985':{weekly:{model:'ae',mape:9.4,ref:'🤖 AE 9.4% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:4.4,ref:'6W: DI 4.4% vs DOW 5.3% vs LY 7.2%',n:42},yearly:{model:'di',mape:8.8,ref:'ALL: DI 8.8% vs DOW 18.5%',n:1583},note:'Durant highest volume. DOW 4.7% weekly; DI excellent monthly (4.4%).'},
  '6178':{weekly:{model:'ae',mape:6.6,ref:'🤖 AE 6.6% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:4.9,ref:'6W: DI 4.9% vs DOW 7.2% vs LY 11.5%',n:42},yearly:{model:'di',mape:7.9,ref:'ALL: DI 7.9% vs LY 41.9% vs DOW 42.1%',n:1581},note:'Chipley FL. DI dominates all horizons — interstate travel well-modeled.'},
  '6838':{weekly:{model:'ae',mape:7.6,ref:'🤖 AE 7.6% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:6.5,ref:'6W: DI 6.5% vs DOW 8.1% vs LY 11.3%',n:42},yearly:{model:'di',mape:8.3,ref:'ALL: DI 8.3% vs LY 61.9% vs DOW 65.4%',n:1582},note:'Defuniak Springs FL. DI wins all horizons.'},
  '6972':{weekly:{model:'ae',mape:8.2,ref:'🤖 AE 8.2% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:4.3,ref:'6W: DI 4.3% vs DOW 5.4% vs LY 7.1%',n:42},yearly:{model:'di',mape:9.2,ref:'ALL: DI 9.2% vs DOW 23.8%',n:1581},note:'Ada high-traffic. DOW weekly; DI monthly excellent (4.3%).'},
  '10034':{weekly:{model:'ae',mape:8.2,ref:'🤖 AE 8.2% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:6.1,ref:'6W: DI 6.1% vs DOW 9.4%',n:42},yearly:{model:'di',mape:8.0,ref:'ALL: DI 8.0% vs DOW 22.1%',n:1579},note:'Bonifay FL. DI best all horizons — I-10 travel. ⚠️ NEEDS RECALIBRATION (2026-11-20): this Sep2025-May2026 backtest predates a real, measured structural break — a competitor (Hardee’s) opened nearby and sales/transactions stepped down hard starting Mon 2026-09-21 (pre: +3.5%/+0.5% vs LY sales/trans; post, 58 days: -11.0%/-14.5% vs LY), confirmed in forecast_snapshots: DI’s own live bias flipped from -3.8% (pre) to +13.4% (post) — it has NOT self-corrected despite the break being well past its 14/28/42-day EWMA windows. Re-run the Model Assignment backtest once there’s enough post-break history (ideally 90+ days, i.e. ~2026-12-20+) before trusting this model pick again. Monthly targets for Nov/Dec 2026 manually corrected in `monthly_targets` in the meantime (data_source: corrected_post_hardees_opening_2026-09-21).'},
  '10422':{weekly:{model:'ae',mape:10.7,ref:'🤖 AE 10.7% (Sep2025-May2026, n=269)',n:269},monthly:{model:'ly',mape:7.3,ref:'6W: LY 7.3% vs DOW 8.2% vs DI 8.9%',n:42},yearly:{model:'di',mape:9.8,ref:'ALL: DI 9.8% vs DOW 19.5%',n:1579},note:'Atoka. DOW weekly; LY monthly (stable YOY); DI annual.'},
  '10915':{weekly:{model:'ae',mape:8.7,ref:'🤖 AE 8.7% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:5.4,ref:'6W: DI 5.4% vs DOW 6.6%',n:42},yearly:{model:'di',mape:9.7,ref:'ALL: DI 9.7% vs DOW 13.9%',n:1580},note:'Seminole very stable. LY best short-term; DI monthly+yearly.'},
  '11657':{weekly:{model:'ae',mape:10.7,ref:'🤖 AE 10.7% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:5.6,ref:'6W: DOW 5.6% vs LY 8.0% vs DI 6.1%',n:42},yearly:{model:'di',mape:9.0,ref:'ALL: DI 9.0% vs LY 10.0%',n:1581},note:'Purcell. DOW weekly+monthly. DI annual only (DI degraded short-term).'},
  '13113':{weekly:{model:'ae',mape:12.1,ref:'🤖 AE 12.1% (Sep2025-May2026, n=269)',n:269},monthly:{model:'ly',mape:8.2,ref:'6W: LY 8.2% vs DI 9.4% vs DOW 9.6%',n:42},yearly:{model:'dow',mape:9.6,ref:'ALL: DOW 9.6% vs LY 10.1%',n:1580},note:'Madill elevated MAPE all models. DI weekly (best option). Needs recalibration.'},
  '18213':{weekly:{model:'ae',mape:9.5,ref:'🤖 AE 9.5% (Sep2025-May2026, n=267)',n:267},monthly:{model:'ly',mape:7.5,ref:'6W: LY 7.5% vs DOW 7.8% vs DI 8.0%',n:42},yearly:{model:'di',mape:9.5,ref:'ALL: DI 9.5% vs LY 34.7%',n:1579},note:'Lindsay-Walmart. LY wins short+medium (stable YOY). DI annual. Relocation pending.'},
  '20475':{weekly:{model:'ae',mape:8.1,ref:'🤖 AE 8.1% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:5.4,ref:'6W: DOW 5.4% vs LY 5.5% vs DI 7.5%',n:42},yearly:{model:'di',mape:7.7,ref:'ALL: DI 7.7% vs DOW 33.1%',n:1583},note:'OKC-I240. DOW remarkably accurate (3.3% weekly). DI annual.'},
  '24471':{weekly:{model:'ae',mape:10.5,ref:'🤖 AE 10.5% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:6.0,ref:'6W: DI/DOW tied 6.0% — DI preferred',n:42},yearly:{model:'di',mape:9.9,ref:'ALL: DI 9.9% vs LY 17.3%',n:1581},note:'Ardmore-Cooper. DOW 3.9% weekly. DI monthly (tied DOW, DI preferred).'},
  '29760':{weekly:{model:'ae',mape:7.4,ref:'🤖 AE 7.4% (Sep2025-May2026, n=268)',n:268},monthly:{model:'dow',mape:5.5,ref:'6W: DOW 5.5% vs LY 7.5% vs DI 12.1%',n:42},yearly:{model:'ly',mape:7.2,ref:'ALL: LY 7.2% vs DOW 7.2% vs DI 7.8%',n:1582},note:'Duncan DI DEGRADED (12%+). DOW weekly+monthly. LY annual. Re-enable DI after recalibration.'},
  '31357':{weekly:{model:'ae',mape:9.4,ref:'🤖 AE 9.4% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:6.6,ref:'6W: DOW 6.6% vs DI 8.6%',n:42},yearly:{model:'di',mape:8.2,ref:'ALL: DI 8.2% vs DOW 9.0%',n:1580},note:'Pauls Valley. DI weekly (tied DOW). DOW monthly. DI annual.'},
  '32525':{weekly:{model:'ae',mape:9.1,ref:'🤖 AE 9.1% (Sep2025-May2026, n=268)',n:268},monthly:{model:'dow',mape:6.9,ref:'6W: DOW 6.9% vs LY 8.6% vs DI 13.0%',n:42},yearly:{model:'di',mape:9.2,ref:'ALL: DI 9.2% vs DOW 33.5%',n:1578},note:'Sulphur DI DEGRADED short-term (13%). LY weekly; DOW monthly; DI annual. Recalibrate.'},
  '33109':{weekly:{model:'ae',mape:9.8,ref:'🤖 AE 9.8% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:4.3,ref:'6W: DOW 4.3% vs DI 6.0%',n:42},yearly:{model:'di',mape:9.1,ref:'ALL: DI 9.1% (tied DOW, DI preferred)',n:1572},note:'Marietta. DOW exceptional (3.5% weekly!). DI annual.'},
  '33222':{weekly:{model:'ae',mape:9.7,ref:'🤖 AE 9.7% (Sep2025-May2026, n=267)',n:267},monthly:{model:'dow',mape:5.0,ref:'6W: DOW 5.0% vs LY 8.3% vs DI 12.7%',n:42},yearly:{model:'dow',mape:null,ref:'ALL: was 175%+ full MAPE — root cause found v4.195: Jan 2026 OK snow storm closure (tagged) was never being excluded from calibration due to a separate bug (calibrateStore call sites omitted _userEvents). Fixed; full MAPE now ~13% with the tag correctly applied. recentOnly kept as a safety net, not currently load-bearing.',n:1579},note:'Elgin travel stop. Recent weekly/monthly excellent. Full-history MAPE was misleadingly high due to an unexcluded tagged closure day, not genuine data quality — see yearly.ref.',recentOnly:true},
  '33704':{weekly:{model:'ae',mape:13.7,ref:'🤖 AE 13.7% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:7.1,ref:'6W: DOW 7.1% vs DI 8.8%',n:42},yearly:{model:'dow',mape:9.9,ref:'ALL: DOW 9.9% vs DI 11.8% — rare DOW wins all',n:1582},note:'Tecumseh. DOW wins ALL horizons. Very consistent DOW pattern.'},
  '34222':{weekly:{model:'ae',mape:10.9,ref:'🤖 AE 10.9% (Sep2025-May2026, n=269)',n:269},monthly:{model:'dow',mape:5.8,ref:'6W: DOW 5.8% vs DI 7.5%',n:42},yearly:{model:'dow',mape:9.7,ref:'ALL: DOW 9.7% vs DI 10.1%',n:1581},note:'Harrah metric-aware GM. DI best weekly. DOW monthly+yearly.'},
  '35064':{weekly:{model:'ae',mape:10.1,ref:'🤖 AE 10.1% (Sep2025-May2026, n=268)',n:268},monthly:{model:'dow',mape:5.5,ref:'6W: DOW 5.5% vs LY 6.6% vs DI 8.2%',n:42},yearly:{model:'di',mape:10.5,ref:'ALL: DI 10.5% vs DOW 25.7%',n:1578},note:'Holdenville GM-in-training. DOW weekly+monthly (ops in flux). DI annual. ⚠️ CORRECTED 2026-11-20 — the apparent "-13.4%/-19.5% sales/trans vs LY from 2026-09-26" flagged earlier the same day was a comp-base artifact, NOT a real decline (owner-identified). A nearby Sonic was closed 2025-10-03→12-30 for remodel (org_events, loc 35064) and Holdenville absorbed that overflow traffic, inflating its own Oct-Dec 2025 base; Sonic reopened before this year’s equivalent window, so 2026 was being measured against that inflated 2025 figure. Re-measured against the clean (non-Sonic) 2023/2024 baseline: 2026 transactions over the same Sept26-Nov17 window (36,890) are nearly IDENTICAL to 2023/2024 (36,976/36,568) — 2025 (46,836) was the outlier, not 2026. **There is no real decline.** This backtest window (Sep2025-May2026) still straddles the Sonic-contaminated Oct-Dec 2025 period though, so the model pick itself is worth re-validating on a window that excludes it (or on 90+ days of 2027 data) — recalibration is still warranted, just not for the reason first suspected.'},
  '35242':{weekly:{model:'ae',mape:7.1,ref:'🤖 AE 7.1% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:6.6,ref:'6W: DI 6.6% vs DOW 7.8%',n:42},yearly:{model:'di',mape:8.2,ref:'ALL: DI 8.2% vs DOW 25.0%',n:1583},note:"Cottondale FL. DI dominates all horizons — Love's Travel Stop I-10. ⚠️ NEEDS RECALIBRATION (2026-11-20): this backtest predates a real, measured decline — sales/transactions ran a mild existing softness (-9.2% vs LY on transactions, roughly flat on sales) through 2026-09-25, then stepped down further and stayed there from 2026-09-26 on (53 days measured: -6.7%/-13.1% sales/trans vs LY). No cause found on file at all — checked org_events (only routine school-calendar/football entries overlap) and there is no known GM change, competitor opening, or other explanation on record. Genuinely open; worth asking the store/supervisor directly. Re-run the Model Assignment backtest once there's 90+ days of post-decline history (~2027-01-01+)."},
  '37566':{weekly:{model:'ae',mape:6.5,ref:'🤖 AE 6.5% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:5.8,ref:'6W: DI 5.8% vs DOW 6.9%',n:42},yearly:{model:'dow',mape:null,ref:'ALL: was 354%+ full MAPE — root cause found v4.195: a single tagged anomaly day (Jun 19 2025) was never being excluded from calibration due to a separate bug (calibrateStore call sites omitted _userEvents). Fixed; full MAPE now ~7% with the tag correctly applied. recentOnly kept as a safety net, not currently load-bearing.',n:1584},note:"Mossy Head FL. Weekly/Monthly DI excellent. Full-history MAPE was misleadingly high due to an unexcluded tagged anomaly day, not genuine data quality — see yearly.ref.",recentOnly:true},
  '38609':{weekly:{model:'ae',mape:6.6,ref:'🤖 AE 6.6% (Sep2025-May2026, n=269)',n:269},monthly:{model:'di',mape:6.7,ref:'6W: DI 6.7% vs DOW 7.6%',n:42},yearly:{model:'di',mape:7.8,ref:'ALL: DI 7.8% vs LY 99.5%',n:1581},note:'Freeport FL beach-adjacent. DOW weekly (seasonal DOW strong). DI monthly+yearly.'},
  '43380':{weekly:{model:'ae',mape:14.4,ref:'🤖 AE 14.4% (Sep2025-May2026, n=267)',n:267},monthly:{model:'ly',mape:8.3,ref:'6W: LY 8.3% vs DOW 9.6% vs DI 9.8%',n:42},yearly:{model:'dow',mape:13.7,ref:'ALL: DOW 13.7% vs DI 26.4%',n:503},note:'Tishomingo. Limited history (503 days). LY short+medium. DOW annual. DI not viable yet.',recentOnly:true},
  '43701':{weekly:{model:'ae',mape:10.0,ref:'🤖 AE 10.0% (Sep2025-May2026, n=65)',n:65},monthly:{model:'dow',mape:null,ref:'No LY data',n:0},yearly:{model:'dow',mape:null,ref:'Insufficient data',n:0},note:'Ponce de Leon FL — opened 03/13/26. DOW only until ~Sep 2026.',recentOnly:true},
  // Lindsay -- relocated from 18213 (Lindsay-Walmart), same supervisor/operator (see 18213's own
  // note and STORE_NAMES' comment). Added to the app 2026-11-09; the only history on record is a
  // single owner-provided LifeLenz export backfilled the same day (dispatch
  // finding-lifelenz-forecast-capture-44689-2026-11-09.md), so no real calibration has run yet --
  // mirrors 43701's "newly opened, DOW fallback until enough history exists" shape rather than
  // inventing a weekly AE number nothing has actually measured. Without this entry,
  // modelHealthScore() has no recentOnly flag to exempt it and scores it against the full
  // algorithm on a week of data, which is what was producing the false "red model health" flag.
  '44689':{weekly:{model:'dow',mape:null,ref:'No calibration history yet',n:0},monthly:{model:'dow',mape:null,ref:'No LY data',n:0},yearly:{model:'dow',mape:null,ref:'Insufficient data',n:0},note:'Lindsay — relocated from 18213, added 2026-11-09. DOW fallback until enough history exists.',recentOnly:true},
};


const MODEL_ASSIGNMENT_KEY = 'mf_model_assignments';

const DEF_SETTINGS={
  districtName:'McDOK | Emerald Arches',districtNameShort:'McDOK',userName:'',
  // Default theme — changed to 'daybreak' 2026-12-06 (owner: "if you think best, add this as
  // primary and default theme view, while still allowing others. up to you"). Only affects
  // settings that have never been saved (new accounts, a device that's never opened Settings ->
  // Appearance) -- every existing user's own saved `theme` value round-trips through the
  // `{...DEF_SETTINGS,...saved}` merge in App.js and is untouched by this change, so Fletcher and
  // every other long-standing user keeps whatever theme/colorMode they already have persisted.
  theme:'daybreak',    // 'golden'|'command'|'dualbrand'|'refined'|'daybreak'
  colorMode:'light',   // 'light'|'dark'
  // Nav regroup pilot (2026-10-07, owner-approved, ships active by default): 'v2' wraps the
  // existing Test Kitchen + optional-panel items (already kind:'test-kitchen'/'optional' in
  // panel-registry.js -- nothing reclassified) in one collapsible "Deep Dive" group instead of
  // two separately-rendered blocks. 'classic' is the pre-2026-10-07 flat rendering, kept as a
  // one-setting revert (Settings -> Appearance) if the grouping doesn't land well live.
  navStyle:'v2',        // 'v2'|'classic'
  // Owner request 2026-11-02: "give users a setting to decide which panel they see first."
  // null = default behavior (Home). 'district' lands on District View. Any other value must be
  // a route:true panel-registry id (App.js's routing.js readDefaultLandingPanel() validates
  // this at read time, same "fail safe to null on an unrecognized id" rule parseRoute already
  // uses for the URL ?panel= param) -- a stale id from an older build never silently breaks
  // startup. A URL route always wins over this setting; this only decides where a plain visit
  // (no ?panel= param) lands.
  defaultLandingPanel:null, // null|'command'|'district'|<route:true panel id>
  weekStartDay:3, // 0=Sun 1=Mon 3=Wed (McDonald's standard)
  lyOutlierThreshold:30, // % deviation from DOW trimmed mean to auto-dampen LY value
  mode:'Projection',cascade:false,plusUp:0,tolerance:5,weeksBack:6,
  // Enhancement 1 — Trend integration in primary forecast
  useTrendInForecast:true,   // blend wTrend into forecast formula
  trendAlpha:0.30,           // how much trend moves the forecast (0=none, 1=full)
  // Enhancement 2 — GC × AvgCheck parallel model
  useGCAModel:false,         // when true, use GC×AvgCheck instead of LY model
  showGCAComparison:true,    // show both models in projection for comparison
  // Enhancement 5 — Event Registry
  useEventRegistry:true,     // apply learned event-impact factors to forecasts
  // Enhancement 6 — Daypart supplement
  showDaypartSupplement:true, // show B/L/D breakdown under projection rows
  plusUpByStore:{},  // {locId: pct}  e.g. {'3708': 2.5}
  plusUpByPatch:{},  // {patchName: pct}  e.g. {'Robert': 1.0}
  trendWeights:{t2:.50,t4:.30,t6:.20},
  // Labor % display thresholds (percentage POINTS from target)
  laborGreenPct:0.5,   // ≤0.5pts from target = green ✓
  laborYellowPct:1.5,  // 0.5–1.5pts = yellow warning
  // above 1.5pts = red flag
  // Store Cockpit "Coach" box (Labor & Scheduling tab) planning-vs-execution threshold.
  // Owner's rule of thumb (2026-11-05): "In a perfect world, the schedule would run 0 hours
  // +/-. We don't want to run that close but a +/- 10 hour per day has always been a good rule
  // of thumb." Applied in src/engine/labor-gap-split.js's laborCoachVerdict() as hrsPerDay *
  // the pay week's own day count (not a hardcoded weekly number) — see that file's comment for
  // the measurement behind using the weekly total this way. Per-tenant configurable here so a
  // future second operator can set their own guideline without a code change.
  laborCoachHrsPerDay:10,
  weather:{enabled:true,hotDay:-2,coldDay:-3,niceDay:1,lightRain:-3,heavyRain:-2,highWind:-2,veryHighWind:-1},
  opsMults:{oepeSeverePenalty:-3,oepePenalty:-2,oepeBonus:1,kvstPenalty:-2,kvsuPenalty:-2,parkPenalty:-3,tpphPenalty:-2,tpphBonus:1,shortStaffPenalty:-10,readyStaffBonus:1,opsFactorFloor:85},
  scoring:{
    oepeT1pts:15,oepeT2pts:11,oepeT3pts:6,oepeT2gap:10,oepeT3gap:20,
    kvstMaxPts:9,kvstPartialPts:5,kvstPartialPct:1.2,
    kvsuMaxPts:6,kvsuPartialPts:3,kvsuPartialPct:0.8,
    parkMaxPts:9,parkPartialPts:5,parkPartialPct:1.3,
    tpphMaxPts:12,tpphT2pts:7,tpphT3pts:3,tpphT2pct:.9,tpphT3pct:.8,
    laborMaxPts:9,laborT1pts:6,laborT2pts:3,laborT1gap:.005,laborT2gap:.015,laborT3gap:.03,
    cashT1:.0003,cashT2:.001,cashT3:.003,cashT4:.005,cashPts:[10,7,4,1,0],
    tredT1:.002,tredT2:.004,tredT3:.006,tredPts:[6,4,2,0],
    otT1:0,otT2:1,otT3:2,otT4:5,otPts:[8,7,5,2,0],
    refundT1:1,refundT2:2,refundT3:4,refundPts:[6,4,2,0],
    discT1:.04,discT2:.055,discT3:.07,discPts:[6,4,2,0],
    // Trend-blend (task #80-adjacent, owner-requested 2026-11-04,
    // memory/plan-ops-ctrl-score-redesign-2026-11-04.md): a store improving or declining
    // shifts opsScoreBlended/ctrlScoreBlended (pipeline.js's computeTrendBlendedScore) away
    // from the flat actual-vs-target base score (opsScore/ctrlScore, UNCHANGED, still what
    // every sort/rollup/coaching threshold reads). trendDamp shrinks the raw 2wk-vs-4wk score
    // delta (vel.opsScore/vel.ctrlScore, already computed in buildStore) before adding it in,
    // same damping idea the sales-forecast model uses; trendCap bounds how far trend alone can
    // move the number. UNLIKE the sales-forecast model's dials, these are NOT owner-fitted or
    // backtested — first-pass defaults (half weight, max +/-8 points), explicitly tunable once
    // real behavior is observed.
    trendDamp:0.5, trendCap:8,
  },
  supervisorGroups:{
    // MCDOK — Oklahoma. Reassigned 2026-10-05 (owner-provided org chart): ZüKarr Eaves
    // promoted from GM (Tishomingo) to Supervisor, taking 3708/24471 from Robert Spencer and
    // 43380 from Ashley Podraza; Robert Spencer also picks up 13113 (from Ashley) and 35064
    // (from Steven Vaughn). This flat map is only the zero-Supabase-row fallback/seed — the
    // real effective-dated history lives in settings.orgAssignments (org_config 'app_settings'
    // in Supabase), which still has Robert Spencer/Ashley Podraza/Steven Vaughn as the prior
    // supervisor of record for these stores before 2026-10-05 (whoRan()/groupsAt() resolve by
    // tenure). Updating this seed does not erase or alter that history.
    'Robert Spencer':    ['6972','13113','32525','35064'],
    // '44689' added alongside predecessor 18213 (relocation, same supervisor) -- see constants.js's
    // own 18213 STORE_KB note and src/engine/new-store-ramp.js for the full context.
    'Krystiana Langford':['5183','18213','29760','33222','44689'],
    'Ashley Podraza':    ['5985','10422','33109'],
    'Steven Vaughn':     ['10915','33704','34222'],
    'Amanda Estrada':    ['11657','20475','31357'],
    'ZüKarr Eaves':      ['3708','24471','43380'],
    // Emerald Arches — Florida
    'Brad Denley':       ['6178','6838','10034','35242','37566','38609','43701']
  },
  operators:{
    // Ryan Thorley operates in BOTH orgs: MCDOK/Oklahoma plus the Emerald Arches/Florida
    // stores 10034, 37566, 43701. Owner/operator is NOT nested under organization — never
    // model it as a strict tree or a rollup will double-count or drop his Florida stores.
    // (43380 is Tishomingo, OKLAHOMA — an earlier version of this comment listed it as
    // Florida. The data below was always right; only the comment was wrong.)
    'Ryan Thorley':       ['3708','6972','10034','10915','24471','29760','31357','32525','33222','37566','43380','43701'],
    // '44689' added alongside predecessor 18213 -- same operator ("Owner" in the relocation
    // instruction), per the supervisorGroups comment above. '18213' stays listed here even though
    // it closed (storeLifecycle 2026-11-10) -- per dispatch-224-operator-plumbing.test.js's own
    // header, a closure is handled by storeLifecycle + operatorGroups()'s closed-store filtering
    // (see constants.js's _filterClosedFromGroups), never by editing this seed.
    'Gary Mornhinweg':    ['5183','11657','18213','20475','33704','34222','44689'],
    'Rick/Kathy Thorley': ['5985','10422','13113','33109','35064'],
    // Emerald Arches — Florida (Jacob)
    'Jacob Thorley':      ['6178','6838','35242','38609']
  },
  doGroups:{
    // MCDOK — Oklahoma (union of all 5 supervisorGroups OK patches)
    // '44689' added alongside predecessor 18213 (relocation, same DO), same reasoning as
    // supervisorGroups/operators above. '18213' stays listed here even though it closed
    // (storeLifecycle 2026-11-10) -- doGroups()'s closed-store filtering (see constants.js's
    // _filterClosedFromGroups) handles that, never a seed edit.
    'Hugh Bonner':  ['3708','6972','24471','32525','5183','18213','29760','33222','5985','10422','13113','33109','43380','10915','33704','34222','35064','11657','20475','31357','44689'],
    // Emerald Arches — Florida. Brad Denley is ALSO a Supervisor for a 3-store subset of these
    // same 7 (see supervisorGroups above) — intentional dual role, not a bug to reconcile.
    'Brad Denley':  ['6178','6838','10034','35242','37566','38609','43701']
  },
  omGroups:{
    // Seeded 2026-12-08 from the owner's updated Organization_Structure.xlsx (Locations sheet
    // gained real "DO"/"OM" columns, both per-store, same file doGroups/supervisorGroups above
    // are hand-maintained from). Previously an empty scaffold ({}) — no OM names had been
    // captured anywhere. Where OM is vacant for a store, the DO covers it in the source file
    // (e.g. Hugh Bonner appears as both DO and OM for several stores below) — that is the real,
    // current org chart, not a placeholder; do not "fix" it by removing the DO's own OM rows.
    // OK total (21) + FL total (7) = 28, matching doGroups' own 21+7 split exactly.
    'Ashley Podraza':['3708','5985','6972','10422','13113','24471','32525','33109','35064','43380'],
    // '18213' stays listed here even though it closed (storeLifecycle 2026-11-10) -- omGroups()'s
    // closed-store filtering (see constants.js's _filterClosedFromGroups) handles that, never a
    // seed edit.
    'Hugh Bonner':    ['5183','10915','11657','18213','20475','29760','31357','33222','33704','34222','44689'],
    // 'Brad Denley' removed 2026-12-12 (owner, live) -- Florida structurally has no OM tier at
    // all (unlike OK, which has both OM and AS layers below its DO). The real gap in FL is AS,
    // not OM: Brad (DO) personally covers AS duty for 3 of the 7 FL stores (35242/38609/43701,
    // the ones Mary Ratliff doesn't cover) -- hiring another AS for those 3 would let Brad be
    // strictly DO. That's a different, lower tier than this omGroups map covers, so it's NOT
    // represented here -- see supervisorGroups/orgAssignments for the real, current AS coverage.
  },
  // storeLifecycle (dispatch 2026-10-14, Lindsay 18213 -> 44689 relocation) -- {loc: 'YYYY-MM-DD'}
  // map of a store's LAST DAY OF OPERATION. Exact dates for this transition were not final when
  // this shipped ("I won't have exact dates until likely week of" -- owner), so this is deliberately
  // SETTABLE from Settings -> Store Status (management.js) rather than hardcoded here -- empty by
  // default, same effective-dated-adjacent pattern as orgAssignments/gmAssignments (a flat map, not
  // a full timeline, since a store closes once, not repeatedly). See isStoreClosedOn/activeStoreIds
  // below for the resolver, and src/engine/new-store-ramp.js for the companion new-store forecast.
  storeLifecycle:{},
  // Opening-side counterpart to storeLifecycle above (owner-reported 2026-11-03: the Lindsay
  // relocation's NEW store, 44689, was showing up in the October Pace-to-Target / Monthly
  // Targets rosters with a real sales target weeks before it opens — "44689" has been in
  // STORE_NAMES since the relocation was announced so every store-roster call site that reads
  // STORE_NAMES directly, Targets Editor's scope picker and pace-to-target.js's ALL_LOCS among
  // them, has had no way to know it isn't trading yet). storeLifecycle only ever covered the
  // CLOSE side of a relocation (18213's last day); this is the symmetric OPEN side — a store's
  // FIRST day of operation. Same deliberately-empty-by-default, settable-from-Settings pattern
  // (Settings -> Store Status, same section as storeLifecycle) rather than a hardcoded date here
  // — 44689's exact open day is still TBD per the storeLifecycle comment above, so this ships as
  // {} and the owner sets '44689' once the date is confirmed, exactly as he'll set 18213's close
  // date. See isStoreNotYetOpenOn below; wired into CurrentMonthPaceSection (analytics.js) so a
  // store with no open date set behaves exactly as before (always eligible) until one is set.
  storeOpenDates:{},
  // Metric activate/deactivate toggles (true = active in scoring)
  metricActive:{oepe:true,kvst:true,kvsu:true,park:true,tpph:true,labor:true,r2p:true,
    cashOS:true,tRedA:true,ot:true,refund:true,disc:true},
  // Empirical weather — per-store calibrated coefficients (populated by calibrateWeather)
  empiricalWeather:{},  // {loc: {
  dialedIn:{},       // {loc: {t2,t4,t6,opsMult,mape,samples,runDate}}
  dialedInEnabled:false, // must be explicitly turned on
  opsNorm:false,         // use store own metric history as baseline (not targets)
  opsNormByStore:{},     // per-store override: {loc: true/false}rain:coef, hot:coef, cold:coef}}
  useEmpirical:false,   // when true, use empirical coefficients instead of slider values
};

const AE_DI_PARAMS = {
  '3708':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},'5183':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '5985':{w2:0.33,w4:0.25,w6:0.42,alpha:0.20},'6178':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '6838':{w2:0.60,w4:0.33,w6:0.07,alpha:0.15},'6972':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '10034':{w2:0.60,w4:0.33,w6:0.07,alpha:0.35},'10422':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '10915':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},'11657':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '13113':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},'18213':{w2:0.33,w4:0.33,w6:0.34,alpha:0.15},
  '20475':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},'24471':{w2:0.50,w4:0.25,w6:0.25,alpha:0.15},
  '29760':{w2:0.40,w4:0.33,w6:0.27,alpha:0.15},'31357':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '32525':{w2:0.50,w4:0.25,w6:0.25,alpha:0.15},'33109':{w2:0.60,w4:0.25,w6:0.15,alpha:0.15},
  '33222':{w2:0.33,w4:0.25,w6:0.42,alpha:0.35},'33704':{w2:0.33,w4:0.33,w6:0.34,alpha:0.15},
  '34222':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},'35064':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '35242':{w2:0.33,w4:0.33,w6:0.34,alpha:0.35},'37566':{w2:0.33,w4:0.33,w6:0.34,alpha:0.25},
  '38609':{w2:0.33,w4:0.25,w6:0.42,alpha:0.35},'43380':{w2:0.33,w4:0.25,w6:0.42,alpha:0.15},
  '43701':{w2:0.60,w4:0.25,w6:0.15,alpha:0.35},
};

const MODEL_CODE_LABELS={'di':'🎯 Dialed-In','ly':'📅 LY Adj','dow':'📊 DOW Trend','ewma':'📈 EWMA','ae':'🤖 Adaptive Ensemble','addi':'🎯 DI+','simple':'✨ Simple (T3M/T6W/T3W)'};


// ── Store coordinates for weather API (all 27 locations) ─────────────────────
// Used by Open-Meteo fetch — lat/lon/timezone per store
const STORE_COORDS = {
  '3708': {lat:34.1741,lon:-97.1434,tz:'America/Chicago'},   // Ardmore-Broadway
  '5183': {lat:35.0509,lon:-97.9378,tz:'America/Chicago'},   // Chickasha
  '5985': {lat:33.9871,lon:-96.4058,tz:'America/Chicago'},   // Durant
  '6178': {lat:30.7796,lon:-85.5385,tz:'America/Chicago'},   // Chipley FL
  '6838': {lat:30.7213,lon:-86.1245,tz:'America/Chicago'},   // Defuniak Springs FL
  '6972': {lat:34.7741,lon:-96.6786,tz:'America/Chicago'},   // Ada
  '10034':{lat:30.7913,lon:-85.6788,tz:'America/Chicago'},   // Bonifay FL
  '10422':{lat:34.3857,lon:-96.1280,tz:'America/Chicago'},   // Atoka
  '10915':{lat:35.2245,lon:-96.6724,tz:'America/Chicago'},   // Seminole
  '11657':{lat:34.9773,lon:-97.3606,tz:'America/Chicago'},   // Purcell
  '13113':{lat:34.0940,lon:-96.7724,tz:'America/Chicago'},   // Madill
  '18213':{lat:34.8384,lon:-97.6006,tz:'America/Chicago'},   // Lindsay-Wal-Mart (closing 2026-11-10)
  // '44689' Lindsay-standalone successor to 18213 -- placeholder coords (same as 18213, "on the
  // same property" per the owner's original relocation report) until the real new-building
  // address is confirmed.
  '44689':{lat:34.8384,lon:-97.6006,tz:'America/Chicago'},   // Lindsay-standalone (placeholder coords)
  '20475':{lat:35.3867,lon:-97.4038,tz:'America/Chicago'},   // OKC-I240
  '24471':{lat:34.1741,lon:-97.1434,tz:'America/Chicago'},   // Ardmore-Cooper
  '29760':{lat:34.5026,lon:-97.9573,tz:'America/Chicago'},   // Duncan
  '31357':{lat:34.7401,lon:-97.2217,tz:'America/Chicago'},   // Pauls Valley
  '32525':{lat:34.5085,lon:-96.9725,tz:'America/Chicago'},   // Sulphur
  '33109':{lat:33.9371,lon:-97.1231,tz:'America/Chicago'},   // Marietta
  '33222':{lat:34.7751,lon:-98.1031,tz:'America/Chicago'},   // Elgin
  '33704':{lat:35.2576,lon:-96.9362,tz:'America/Chicago'},   // Tecumseh
  '34222':{lat:35.4876,lon:-97.1645,tz:'America/Chicago'},   // Harrah
  '35064':{lat:35.0826,lon:-96.3975,tz:'America/Chicago'},   // Holdenville
  '35242':{lat:30.7947,lon:-85.3758,tz:'America/Chicago'},   // Cottondale FL
  '37566':{lat:30.7438,lon:-86.3244,tz:'America/Chicago'},   // Mossy Head FL
  '38609':{lat:30.4988,lon:-86.1372,tz:'America/Chicago'},   // Freeport FL
  '43380':{lat:34.2387,lon:-96.6790,tz:'America/Chicago'},   // Tishomingo
  '43701':{lat:30.7157,lon:-85.9360,tz:'America/Chicago'},   // Ponce de Leon FL
};

// ── Open-Meteo weather fetch (all 27 stores, any date range) ─────────────────
// Free API · No key required · CORS-enabled · ERA5 reanalysis back to 1940
// Rate limit: 1 req/s — fetching all 27 stores takes ~30 seconds
async function fetchOpenMeteoWeather(startDate, endDate, onProgress) {
  const rows = [];
  const locs = Object.keys(STORE_COORDS);
  const fmt = d => d.toISOString().slice(0,10);
  const s = typeof startDate==='string' ? startDate : fmt(startDate);
  const e = typeof endDate==='string'   ? endDate   : fmt(endDate);

  for(let i=0; i<locs.length; i++){
    const loc = locs[i];
    const {lat,lon,tz} = STORE_COORDS[loc];
    if(onProgress) onProgress(i+1, locs.length, STORE_NAMES[loc]||loc);
    const url=`https://archive-api.open-meteo.com/v1/archive`+
      `?latitude=${lat}&longitude=${lon}`+
      `&start_date=${s}&end_date=${e}`+
      `&daily=temperature_2m_max,temperature_2m_min,temperature_2m_mean,`+
      `precipitation_sum,wind_speed_10m_max`+
      `&temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph`+
      `&timezone=${encodeURIComponent(tz)}`;
    const RETRY_DELAYS=[0,15000,30000,60000,120000]; // 0, 15s, 30s, 60s, 2min
    let fetched = false;
    for(let attempt=0; attempt<RETRY_DELAYS.length && !fetched; attempt++){
      try{
        if(RETRY_DELAYS[attempt]) await new Promise(r=>setTimeout(r,RETRY_DELAYS[attempt]));
        const res = await fetch(url);
        if(res.status===429){
          console.warn(`Weather 429 for ${loc}, attempt ${attempt+1}/${RETRY_DELAYS.length} — backing off ${(RETRY_DELAYS[attempt+1]||0)/1000}s`);
          continue;
        }
        if(!res.ok) throw new Error('HTTP '+res.status);
        const data = await res.json();
        const {time,temperature_2m_max:tmax,temperature_2m_min:tmin,
               temperature_2m_mean:tavg,precipitation_sum:rain,
               wind_speed_10m_max:wspd} = data.daily;
        for(let j=0;j<time.length;j++){
          rows.push({
            _rk:`${loc}_${time[j]}`,
            loc, date:new Date(time[j]+'T00:00:00'),
            tmax:tmax[j], tmin:tmin[j], tavg:tavg[j],
            rain:rain[j]||0, wspd:wspd[j]||0,
            source:'open-meteo',
          });
        }
        fetched = true;
      }catch(err){
        console.warn(`Weather fetch failed for ${loc}:`,err);
        break;
      }
    }
    await new Promise(r=>setTimeout(r,1100)); // 1 req/sec rate limit — must run even on failure
  }
  return rows;
}

// ── Weather context helper — used by anomaly detection ───────────────────────
// Returns a human-readable weather note if conditions were notable on a given day

// Admin-set free-form position/job tag suggestions (GM/AM/Office Staff/etc — profiles.position_tag,
// schema-pending-invites-2026-12-08.sql). Lives here, not in time-off.js, specifically so
// src/views/bulk-import.js (2026-12-08) can reuse the SAME list without a circular import between
// the two view files (bulk-import.js is opened FROM time-off.js's AdminUsersTab, so importing a
// value the other direction would create one) -- "check whether a helper exists before writing
// one" (CLAUDE.md Dev Rules); time-off.js's own POSITION_TAG_SUGGESTIONS constant now re-exports
// this one instead of carrying a second literal that could drift from it.
const POSITION_TAG_SUGGESTIONS = ['GM', 'AM', 'SM', 'Shift Lead', 'AS', 'OM', 'DO', 'VP', 'Office Staff', 'Company Maintenance', 'IT/Technology', 'Owner'];

const STORE_NAMES={
  // MCDOK — Oklahoma (names from LocNameForDisplay)
  '3708': 'Ardmore-Broadway',
  '5183': 'Chickasha-So 4th',
  '5985': 'Durant-US Hwy 70/22',
  '6972': 'Ada-Country Club',
  '10422':'Atoka-Mississippi',
  '10915':'Seminole-Milt Phillips',
  '11657':'Purcell',
  '13113':'Madill-Hwy 70',
  '18213':'Lindsay-Wal-Mart',
  '44689':'Lindsay',
  '20475':'OKC-I240/Sooner',
  '24471':'Ardmore-Cooper/12th',
  '29760':'Duncan-Hwy 81',
  '31357':'Pauls Valley-Ballard Rd',
  '32525':'Sulphur',
  '33109':'Marietta',
  '33222':'Elgin',
  '33704':'Tecumseh',
  '34222':'Harrah',
  '35064':'Holdenville',
  '43380':'Tishomingo-Main & Refuge',
  // Emerald Arches — Florida Panhandle
  '6178': 'Chipley-St Rd 77',
  '6838': 'Defuniak Springs',
  '10034':'Bonifay',
  '35242':'Cottondale',
  '37566':'Mossy Head',
  '38609':'Freeport',
  '43701':'Ponce de Leon-Hwy 81/I-10'
};
// "Office" (owner, 2026-12-19): the home store for above-store people (owners, DO/OM, supervisors, office,
// maintenance, IT) in Time Off. It is not a restaurant, so it is never in STORE_NAMES or any store list; it only
// needs a label wherever a Time Off balance/request/invite carries it. 99999 is numeric so parseInt-based
// helpers (unpadLoc) and SQL ltrim(loc,'0') both keep it intact, and no real store number is that high.
const OFFICE_LOC = '99999';
const _isOffice = l => l != null && String(l).replace(/^0+/, '') === OFFICE_LOC;
const sName  = l => _isOffice(l) ? 'Office' : l + ' — ' + (STORE_NAMES[l] || l);
const sNameC = l => _isOffice(l) ? 'Office' : (STORE_NAMES[l] || l);

const DOW_BASE = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

// ── Store Knowledge Base — static notes + user-editable overlay ──────────────
const STORE_KB = {
  '3708':  {notes:'Ardmore-Broadway. Highest-volume OK location, well-run. May be capacity-constrained by physical plant size. Ryan Thorley operator.',         tags:['high-volume','capacity-limited','well-run']},
  '5183':  {notes:'Chickasha-So 4th. Longest-tenured GM — runs consistent, predictable operations. Strong operational baseline.',                              tags:['consistent','experienced-gm']},
  '5985':  {notes:'Durant-US Hwy 70/22. Highest individual volume, very well run. Physical plant capacity may be a ceiling on upside. Reliable benchmark store.',tags:['high-volume','well-run','capacity-limited']},
  '6178':  {notes:'Chipley-St Rd 77 (FL). Interstate highway location. All FL locations except Freeport are interstate. Touristy/travel demographics.',         tags:['interstate','fl','tourist']},
  '6838':  {notes:'Defuniak Springs (FL). Interstate, FL panhandle. Seasonal variability likely. Touristy area.',                                              tags:['interstate','fl','tourist','seasonal']},
  '6972':  {notes:'Ada-Country Club. Consistent, high-traffic location. Fine-tuning management performance. Historically reliable volume — high potential.',    tags:['high-volume','management-development']},
  '10034': {notes:'Bonifay (FL). Interstate location. Touristy travel demographics. Emerald Arches FL territory.',                                             tags:['interstate','fl','tourist']},
  '10422': {notes:'Atoka-Mississippi. Untapped potential — volume below what demographics suggest. Management development opportunity.',                        tags:['growth-opportunity']},
  '10915': {notes:'Seminole-Milt Phillips. Runs well. Consistent, reliable operations.',                                                                       tags:['consistent','well-run']},
  '11657': {notes:'Purcell. Mid-volume. Recent MAPE spike (11.2% 1W). DI skipped pending stable data window. Monitoring closely.',                             tags:['watch','di-skipped']},
  '13113': {notes:'Madill-Hwy 70. DI skipped — calibrating with more data. Elevated MAPE; management stability a factor. Worth re-enabling DI.',              tags:['watch','di-skipped']},
  '18213': {notes:'Lindsay-Wal-Mart. Located in a very old Walmart. New freestanding successor store 44689 projected to open 11/14-11/15/26; 18213\'s last day of operation is 11/10/26 (owner-reported 2026-10-14, supersedes the earlier "same-date close/open" hope). See storeLifecycle (Settings → Store Status) for the actual close toggle/date once final.',                  tags:['relocation-pending','walmart-adjacent']},
  '44689': {notes:'Lindsay-standalone. New freestanding build replacing 18213 (Lindsay-Wal-Mart) on the same close date — projected open 11/14-11/15/26, exact date TBD. Owner expects volume similar to Tishomingo (43380, also a freestanding small-town opening) adjusted for inflation, more than Ponce de Leon (43701, a gas-station/interstate location, less comparable). See src/engine/new-store-ramp.js for the comparable-store forecast blend built for this transition.', tags:['new-location','relocation-successor','walmart-to-standalone']},
  '20475': {notes:'OKC-I240/Sooner. Suburban OKC. Standard suburban traffic patterns.',                                                                        tags:[]},
  '24471': {notes:'Ardmore-Cooper/12th. Second Ardmore location. Different traffic profile from Ardmore-Broadway.',                                            tags:[]},
  '29760': {notes:'Duncan-Hwy 81 (Relo). Well-run mid-to-high volume. Model degrading recently (12-14% MAPE). DI skipped — RECOMMEND RE-ENABLING DI.',       tags:['well-run','di-skipped','model-degrading','recalibrate']},
  '31357': {notes:'Pauls Valley-Ballard Rd. DI skipped — improving trend. Monitoring before re-enabling calibration.',                                         tags:['di-skipped','improving']},
  '32525': {notes:'Sulphur. Model degrading recently (12-14% MAPE) — recent worse than full historical. RECOMMEND RECALIBRATION.',                             tags:['model-degrading','recalibrate']},
  '33109': {notes:'Marietta. Near Oklahoma-Texas state line. Traffic includes some interstate and cross-border travelers.',                                     tags:['interstate-adjacent']},
  '33222': {notes:'Elgin. Located inside a travel stop / gas station. Historical data anomaly (190% full MAPE) — recent improving (8-12%). Treat as improving. Ignore full MAPE figure.', tags:['travel-stop','gas-station','improving','historical-anomaly']},
  '33704': {notes:'Tecumseh. Suburban store. Better trend recently — improving MAPE.',                                                                          tags:['improving']},
  '34222': {notes:'Harrah. GM is very metric-aware and runs a good business. Strong operational discipline and data literacy.',                                 tags:['metric-aware-gm','well-run']},
  '35064': {notes:'Holdenville. GM-in-training with no prior management experience. Intentional, slow growth path for operational improvement. Patient development approach needed.', tags:['gm-in-training','growth-path']},
  '35242': {notes:'Cottondale (FL). Located inside a Love\'s Travel Stop. Interstate I-10. Emerald Arches FL territory.',                                      tags:['loves-gas-station','interstate','fl']},
  '37566': {notes:'Mossy Head (FL). Inside Love\'s Travel Stop. Interstate. HISTORICAL ANOMALY: 358% full MAPE from bad early data. Recent MAPE excellent (5-6%). Model working great — ignore full MAPE.', tags:['loves-gas-station','interstate','fl','historical-anomaly','excellent-recent']},
  '38609': {notes:'Freeport (FL). Touristy — 15 miles from beach. NOT an interstate location (only FL store that isn\'t). Beach proximity creates seasonal patterns. Emerald Arches FL.', tags:['tourist','beach-adjacent','seasonal','fl']},
  '43380': {notes:'Tishomingo-Main & Refuge. DI skipped — only 157 rows of history, too sparse for reliable calibration. Recent MAPE 15%+. Monitor as data accumulates.', tags:['di-skipped','data-sparse','watch']},
  '43701': {notes:'Ponce de Leon-Hwy 81/I-10 (FL). Inside Love\'s Travel Stop. Interstate I-10. OPENED 03/13/26 — very new. 0 valid LY rows. DI calibration not viable; needs 6+ months of history first. Tourist/travel demographics.', tags:['loves-gas-station','interstate','fl','new-location','insufficient-history','tourist','ponce']},
};

const STORE_KB_EDIT_KEY = 'mf_store_kb_edits';
function getKBEdits() {
  try { return JSON.parse(localStorage.getItem(STORE_KB_EDIT_KEY)||'{}'); } catch { return {}; }
}
function saveKBEdits(edits) {
  try { localStorage.setItem(STORE_KB_EDIT_KEY, JSON.stringify(edits)); } catch {}
}
function getKB(loc) {
  const base  = STORE_KB[loc] || {notes:'', tags:[]};
  const edits = getKBEdits();
  return edits[loc] ? {...base,...edits[loc]} : base;
}


// Event taxonomy (used by CalendarManager, LifeLenz, EventEntry, etc.)
const EVENT_TYPES={
  // ── Specific Weather ─────────────────────────────────────────────────────
  winter_storm:{label:'Winter Storm',         icon:'❄',   col:'#93c5fd'},
  snow:         {label:'Snow',                 icon:'🌨',  col:'#bfdbfe'},
  ice:          {label:'Ice Storm',            icon:'🧊',  col:'#7dd3fc'},
  tornado:      {label:'Tornado',              icon:'🌪',  col:'var(--crit)'},
  t_storm:      {label:'Severe T-Storm',       icon:'⛈',  col:'#818cf8'},
  sev_weather:  {label:'Severe Weather',       icon:'⚡',  col:'#fbbf24'},
  high_winds:   {label:'Damaging Winds',       icon:'💨',  col:'#6ee7b7'},
  flood:        {label:'Flooding',             icon:'🌊',  col:'#60a5fa'},
  hurricane:    {label:'Hurricane',            icon:'🌀',  col:'var(--crit)'},
  weather:      {label:'Weather (General)',    icon:'🌧',  col:'#60a5fa'},
  // ── Store Events ─────────────────────────────────────────────────────────
  tech:         {label:'Store Event — Technology',  icon:'💻', col:'#818cf8'},
  utilities:    {label:'Store Event — Utilities',   icon:'🔌', col:'#f97316'},
  maintenance:  {label:'Store Event — Maintenance', icon:'🔧', col:'#94a3b8'},
  power:        {label:'Power Outage',              icon:'💡', col:'#fbbf24'},
  outage:       {label:'Outage / Issue',            icon:'⚠',  col:'#ef4444'},
  own_closure:  {label:'Own Store — Closed (Remodel/Construction)', icon:'🚧', col:'#f97316'},
  // ── Community / External ─────────────────────────────────────────────────
  pub_emergency:{label:'Public Emergency',     icon:'🚨',  col:'#ef4444'},
  road_closure: {label:'Road Closure',         icon:'🚧',  col:'#f97316'},
  construction: {label:'Construction',         icon:'🏗',   col:'#a3a3a3'},
  event:        {label:'Major Local Event',    icon:'🎪',  col:'#a78bfa'},
  sports:       {label:'Sports / Game Day',    icon:'🏈',  col:'#f59e0b'},
  comp:         {label:'Competition (General)', icon:'🏪',  col:'var(--crit)'},
  comp_new:     {label:'Competitor — New Opening',   icon:'🆕',  col:'#fb923c'},
  comp_promo:   {label:'Competitor — Promo/Deal',    icon:'💸',  col:'var(--crit)'},
  comp_closure: {label:'Competitor — Closed/Down',   icon:'🔒',  col:'#34d399'},
  comp_pricing: {label:'Competitor — Price Change',  icon:'🏷',  col:'#fbbf24'},
  comp_media:   {label:'Competitor — Media/PR Event',icon:'📺',  col:'#a78bfa'},
  // ── Operations / Scheduled ───────────────────────────────────────────────
  promo:        {label:'LTO / Promo',          icon:'🍔',  col:'#10b981'},
  holiday:      {label:'Holiday',              icon:'🎉',  col:'#f59e0b'},
  staffing:     {label:'Staffing Issue',       icon:'👥',  col:'#34d399'},
  cfv:          {label:'CFV (Unannounced)',     icon:'🔍',  col:'#f97316'},
  ecosure:      {label:'EcoSure Visit',        icon:'🌿',  col:'#22c55e'},
  rgr:          {label:'RGR (Annual Grade)',   icon:'📋',  col:'#818cf8'},
  // Own type, not `other`: the Event Impact Registry keys on (loc, event_type), so
  // training days bucketed into `other` would pool with every unrelated miscellaneous
  // event and never earn a measurable lift/drag of their own. Managers off the floor
  // for a multi-day session is a real operational signal worth measuring.
  training:     {label:'Training / Leadership', icon:'🎓', col:'#60a5fa'},
  other:        {label:'Other',                icon:'📌',  col:'#94a3b8'},
  // ── School Calendar (v4.200) ─────────────────────────────────────────────
  school_start:        {label:'School Year Begins',  icon:'🎒', col:'#34d399'},
  school_end:          {label:'School Year Ends',    icon:'🏖', col:'#fbbf24'},
  school_break:        {label:'School Break (Multi-Day)', icon:'📕', col:'#a78bfa'},
  school_no_school:    {label:'No School Day',       icon:'🏫', col:'#fb923c'},
  school_early_release:{label:'Early Release Day',   icon:'⏰', col:'#fb923c'},
  // ── Retail / Shopping (Event Lookup v1, Notes 56 #4) ─────────────────────
  // Separate types (not one bucket) because the Event Impact Registry keys on
  // (loc, event_type) — each shopping event earns its OWN measured per-store lift.
  tax_free:     {label:'Sales-Tax Holiday',    icon:'🛍', col:'#38bdf8'},
  black_friday: {label:'Black Friday',         icon:'🛒', col:'#f472b6'},
  small_biz_sat:{label:'Small Business Saturday', icon:'🏬', col:'#c084fc'},
  cyber_monday: {label:'Cyber Monday',         icon:'🖱', col:'#94a3b8'},
};

// Groups for the tag picker UI
const EVENT_TYPE_GROUPS=[
  {label:'⛈ Weather',items:['winter_storm','snow','ice','tornado','t_storm','sev_weather','high_winds','flood','hurricane','weather']},
  {label:'🏪 Store Events',items:['tech','utilities','maintenance','power','outage','own_closure']},
  {label:'🚨 Community / External',items:['pub_emergency','road_closure','construction','event','sports','comp']},
  {label:'🏪 Competition',items:['comp_new','comp_promo','comp_closure','comp_pricing','comp_media']},
  {label:'📋 Operations',items:['promo','holiday','staffing','cfv','ecosure','rgr','training','other']},
  {label:'📚 School Calendar',items:['school_start','school_end','school_break','school_no_school','school_early_release']},
  {label:'🛍 Retail / Shopping',items:['tax_free','black_friday','small_biz_sat','cyber_monday']},
];

// Phase 2 of memory/project-events-calendar-redesign-2026-09-04.md — default `visibility`
// ('calendar' | 'log') per EVENT_TYPES key, the owner's calendar-vs-log distinction made
// structural (org_events.visibility, supabase/schema-org-events-visibility-impact.sql). An
// event's own `visibility` column always wins when set; this is only the DEFAULT applied when
// nothing was explicitly chosen — a store_incident that closed the store can still be flagged
// 'calendar' by hand, and a 'calendar' type can still be hand-marked 'log'.
// Every EVENT_TYPES key MUST have an entry here — guarded by
// src/__tests__/event-type-visibility-coverage.test.js so a new type added to EVENT_TYPES can't
// silently fall through with no default.
const EVENT_TYPE_VISIBILITY={
  // Weather — treated as forecast-style, community-relevant by default (the common case for how
  // these get tagged); a routine after-the-fact entry can still be hand-marked 'log'.
  winter_storm:'calendar', snow:'calendar', ice:'calendar', tornado:'calendar', t_storm:'calendar',
  sev_weather:'calendar', high_winds:'calendar', flood:'calendar', hurricane:'calendar', weather:'calendar',
  // Store Events / operational incidents — the owner's own "power was out" example.
  tech:'log', utilities:'log', maintenance:'log', power:'log', outage:'log', pub_emergency:'log',
  // Multi-week remodel/construction closure is planned ahead and directly customer-facing — groups
  // with road_closure/construction below, not the short operational-incident types above it.
  own_closure:'calendar',
  // Community / External — customer-facing, calendar-worthy.
  road_closure:'calendar', construction:'calendar', event:'calendar', sports:'calendar',
  comp:'log', // Competition (general) groups with the named comp_* types below.
  // Competition — internal intelligence, not a customer-facing calendar item.
  comp_new:'log', comp_promo:'log', comp_closure:'log', comp_pricing:'log', comp_media:'log',
  // Operations
  promo:'calendar', holiday:'calendar',
  staffing:'log', training:'log',
  cfv:'log', ecosure:'log', rgr:'log', // Visit — management-visible, not crew-facing.
  other:'calendar', // the manual-add default type; most hand-tagged events are calendar-worthy.
  // School Calendar — always calendar-worthy for in-store planning.
  school_start:'calendar', school_end:'calendar', school_break:'calendar',
  school_no_school:'calendar', school_early_release:'calendar',
  // Retail / Shopping — customer-facing windows.
  tax_free:'calendar', black_friday:'calendar', small_biz_sat:'calendar', cyber_monday:'calendar',
};
// Event types that mean OUR store could not run normally that day. The forecast skips these days as
// a last-year comparison (owner request 2026-12-29, after a store's city water outage; winter storms
// added the same day, after the January 2026 ice storm). See isStoreProblemDay in engine/forecast.js.
// Deliberately short: other weather, competitors, school and sports days are NOT here, and those are
// still judged only by their actual sales.
const STORE_PROBLEM_EVENT_TYPES=new Set(['utilities','power','outage','own_closure','winter_storm']);
// Fallback for any EVENT_TYPES key not yet added to the map above (belt-and-suspenders alongside
// the coverage test) — 'calendar' errs toward visible-by-default, matching `other`'s default.
function defaultVisibilityFor(type) { return EVENT_TYPE_VISIBILITY[type] || 'calendar'; }

const INV_ORG_COORDS={
  '3708':{lat:34.1741,lng:-97.1452,state:'OK',sup:'Robert Spencer',op:'Ryan Thorley',del:'Wed/Sun'},
  '5183':{lat:35.0254,lng:-97.9421,state:'OK',sup:'Krystiana Langford',op:'Gary Mornhinweg',del:'Tue/Fri'},
  '5985':{lat:33.9961,lng:-96.4173,state:'OK',sup:'Ashley Podraza',op:'Rick/Kathy Thorley',del:'Wed/Fri'},
  '6972':{lat:34.7831,lng:-96.6572,state:'OK',sup:'Robert Spencer',op:'Ryan Thorley',del:'Tue/Fri'},
  '10422':{lat:34.3755,lng:-96.1332,state:'OK',sup:'Ashley Podraza',op:'Rick/Kathy Thorley',del:'Wed/Sun'},
  '10915':{lat:35.2121,lng:-96.6791,state:'OK',sup:'Steven Vaughn',op:'Ryan Thorley',del:'Thu/Sun'},
  '11657':{lat:35.0012,lng:-97.3715,state:'OK',sup:'Amanda Estrada',op:'Gary Mornhinweg',del:'Tue/Fri'},
  '13113':{lat:34.0853,lng:-96.7724,state:'OK',sup:'Ashley Podraza',op:'Rick/Kathy Thorley',del:'Wed/Sun'},
  '18213':{lat:34.8431,lng:-97.6185,state:'OK',sup:'Krystiana Langford',op:'Gary Mornhinweg',del:'Tue/Fri'},
  // '44689' -- same supervisor/operator as predecessor 18213, per owner instruction ("Supervisor
  // and GM and Owner assignments stay the same"). Coords placeholder, same reasoning as STORE_COORDS.
  '44689':{lat:34.8431,lng:-97.6185,state:'OK',sup:'Krystiana Langford',op:'Gary Mornhinweg',del:'Tue/Fri'},
  '20475':{lat:35.3854,lng:-97.4171,state:'OK',sup:'Amanda Estrada',op:'Gary Mornhinweg',del:'Tue/Fri'},
  '24471':{lat:34.1951,lng:-97.1182,state:'OK',sup:'Robert Spencer',op:'Ryan Thorley',del:'Wed/Sun'},
  '29760':{lat:34.5291,lng:-97.9654,state:'OK',sup:'Krystiana Langford',op:'Ryan Thorley',del:'Tue/Fri'},
  '31357':{lat:34.7352,lng:-97.2511,state:'OK',sup:'Amanda Estrada',op:'Ryan Thorley',del:'Tue/Fri'},
  '32525':{lat:34.5101,lng:-96.9991,state:'OK',sup:'Robert Spencer',op:'Ryan Thorley',del:'Tue/Fri'},
  '33109':{lat:33.9482,lng:-97.1281,state:'OK',sup:'Ashley Podraza',op:'Rick/Kathy Thorley',del:'Wed/Sun'},
  '33222':{lat:34.7863,lng:-98.2912,state:'OK',sup:'Krystiana Langford',op:'Ryan Thorley',del:'Tue/Fri'},
  '33704':{lat:35.2711,lng:-96.9414,state:'OK',sup:'Steven Vaughn',op:'Gary Mornhinweg',del:'Mon/Thu'},
  '34222':{lat:35.4522,lng:-97.1651,state:'OK',sup:'Steven Vaughn',op:'Gary Mornhinweg',del:'Mon/Thu'},
  '35064':{lat:35.0801,lng:-96.3921,state:'OK',sup:'Steven Vaughn',op:'Rick/Kathy Thorley',del:'Mon/Thu'},
  '43380':{lat:34.2382,lng:-96.6624,state:'OK',sup:'Ashley Podraza',op:'Ryan Thorley',del:'Wed/Sun'},
  '6178':{lat:30.7681,lng:-85.4912,state:'FL',sup:'Brad Denley',op:'Jacob Thorley',del:'Tue/Fri'},
  '6838':{lat:30.6942,lng:-86.1163,state:'FL',sup:'Brad Denley',op:'Jacob Thorley',del:'Tue/Fri'},
  '10034':{lat:30.7741,lng:-85.6812,state:'FL',sup:'Brad Denley',op:'Ryan Thorley',del:'Tue/Fri'},
  '35242':{lat:30.7952,lng:-85.3811,state:'FL',sup:'Brad Denley',op:'Jacob Thorley',del:'Wed/Sun'},
  '37566':{lat:30.7183,lng:-86.3262,state:'FL',sup:'Brad Denley',op:'Ryan Thorley',del:'Wed/Sun'},
  '38609':{lat:30.4851,lng:-86.1394,state:'FL',sup:'Brad Denley',op:'Jacob Thorley',del:'Wed/Sun'},
  '43701':{lat:30.7132,lng:-85.9391,state:'FL',sup:'Brad Denley',op:'Ryan Thorley',del:'Wed/Sun'},
};

// Florida stores belong to Emerald Arches; all Oklahoma stores are McDOK
const _FL_STORES = new Set(['6178','6838','10034','35242','37566','38609','43701']);
function getStoreOrg(loc) { return _FL_STORES.has(String(loc)) ? 'emerald' : 'mcdok'; }

// VLH guide configuration options — used in store_vlh_config table and StoreVlhConfigPanel
const VLH_DT_TYPES = [
  {value:'side_tandem',   label:'Side By Side / Tandem'},
  {value:'single_2booth', label:'Single Lane 2 Booth'},
  {value:'single_1booth', label:'Single Lane 1 Booth'},
  {value:'no_dt',         label:'No Drive Thru'},
];
const VLH_IN_STORE = [
  {value:'self_serve', label:'Self Serve'},
  {value:'crew_pour',  label:'Crew Pour'},
];
const VLH_KITCHEN = [
  {value:'fryer_same', label:'Fryer Same Side'},
  {value:'fryer_opp',  label:'Fryer Opposite Side'},
  {value:'opl',        label:'OPL'},
  {value:'copl',       label:'COPL'},
];
const VLH_GUIDE = [
  {value:'standard', label:'Standard'},
  {value:'hpg',      label:'High Productivity (HPG)'},
];
const VLH_COFFEE = [
  {value:'none',   label:'None'},
  {value:'bdap',   label:'BDAP Only'},
  {value:'mccafe', label:'McCafé Only'},
  {value:'both',   label:'BDAP + McCafé'},
];

// QSR_DAR_FIELDS — field dictionary for the qsr_daily_activity table (hourly DAR).
// Maps each DB column name (exactly as scripts/qsrsoft-dar-pull.mjs's mapRow() writes it) to a
// display label, description, and unit. Sources: QSRSoft's own DAR page field descriptions
// (screenshots/field-definitions-parsed.json, scraped 2026-08-24 via the ℹ-icon dialogs) for the
// derived/display metrics, and memory/project-qsrsoft-dar-columns.md (formulas extracted
// verbatim from QSRSoft's frontend bundle, 2026-07-21) for the raw timing legs those metrics are
// built from. Purpose: UI tooltips, SAGE system context, and data documentation.
//
// 2026-09-05: rewritten from scratch against the REAL columns mapRow() emits — the prior version
// of this dict (shipped v4.x, never wired into any UI or import, confirmed dead code by a repo
// grep) named columns (trans_cnt, healthy_cnt, avg_check, dt_pullforward/dt_greet/dt_menu/
// dt_payment/dt_cashier/dt_avgspeed, ly_avg_check, ly_healthy_cnt) that do not exist on this
// table at all. Every key below was checked against mapRow()'s actual output, not assumed.
const QSR_DAR_FIELDS = {
  // ── Identity / Time ────────────────────────────────────────────────────
  loc:      {label:'Store NSN', desc:'McDonald\'s National Store Number, zero-padded to 7 digits', unit:''},
  dt:       {label:'Date',      desc:'Calendar date of the data row (local time)',                  unit:'YYYY-MM-DD'},
  hour_slot:{label:'Hour Slot', desc:'End time of the 1-hour slot (e.g. "11:00" = 10am–11am block). Slots above "24:00" span past midnight, matching the 4am-4am McDonald\'s business day: "25:00" = 12am–1am, etc.', unit:'HH:MM'},

  // ── Sales ──────────────────────────────────────────────────────────────
  transactions:       {label:'STW GC',            desc:'Storewide guest count (total transactions) for this hour slot',  unit:'#'},
  product_sales:      {label:'Prod Sales',        desc:'Product sales dollars for this hour slot (scrubbed of refunds/voids where the raw feed provides that)', unit:'$'},
  net_sales:          {label:'All Net Sales',     desc:'Storewide all-net-sales dollars for this hour slot (Product Sales plus non-product revenue lines QSRSoft counts as net sales)', unit:'$'},
  trans_scrubbed:     {label:'STW GC (Scrubbed)', desc:'Scrubbed storewide transaction count — QSRSoft\'s own cleaned guest count, used as the denominator for TPPH/TPTH', unit:'#'},
  prod_sales_scrubbed:{label:'Prod Sales (Scrubbed)', desc:'Scrubbed product sales dollars — used as the denominator for SPPH and Punch Labor %', unit:'$'},
  ly_product_sales:   {label:'LY Sales',          desc:'Last year product sales for the same slot and calendar date', unit:'$'},
  ly_sales_dollars:   {label:'LY Sched Proj Sales',desc:'Last year value of the scheduled/system sales projection for this slot', unit:'$'},
  proj_sales_dollars: {label:'Sched Proj Sales',  desc:'System sales dollar projection for this slot, from the scheduling software (LifeLenz) — the sales volume implied by the schedule\'s projected demand.', unit:'$'},
  mean_sales:         {label:'Hist Mean Sales',   desc:'QSRSoft rolling historical mean sales for this store/slot/day-of-week (approx 5-week rolling average). Used as the system baseline the "vs mean" comparisons run against.', unit:'$'},

  // ── Guest count by channel ───────────────────────────────────────────────
  dt_transactions:    {label:'DT GC',            desc:'Drive-thru guest count for this hour slot', unit:'#'},
  dt_sales:           {label:'DT Sales',         desc:'Drive-thru product sales dollars for this hour slot', unit:'$'},
  is_transactions:    {label:'In-Store GC',      desc:'All transactions that are not drive-thru — Front Counter, Kiosk, Delivery and MOP (attended/unattended/curbside) all fold into this leg on the DAR; they are not broken out separately here.', unit:'#'},
  is_sales:           {label:'In-Store Sales',   desc:'In-store (non-drive-thru) product sales dollars for this hour slot', unit:'$'},
  ly_transactions:    {label:'LY STW GC',        desc:'Last year storewide guest count for this slot', unit:'#'},
  ly_dt_transactions: {label:'LY DT GC',         desc:'Last year drive-thru guest count for this slot', unit:'#'},
  ly_dt_sales:        {label:'LY DT Sales',      desc:'Last year drive-thru sales dollars for this slot', unit:'$'},
  ly_is_transactions: {label:'LY In-Store GC',   desc:'Last year in-store guest count for this slot', unit:'#'},
  mean_transactions:      {label:'Mean STW GC',    desc:'Historical mean storewide guest count for this slot', unit:'#'},
  mean_dt_transactions:   {label:'Mean DT GC',     desc:'Historical mean drive-thru guest count for this slot', unit:'#'},

  // ── Drive-thru speed (raw timing legs, all cumulative MILLISECONDS — divide by dt_trans_cnt
  //    for a per-car average, and always sum both legs across the range being measured before
  //    dividing, never average pre-divided per-hour rates — CLAUDE.md's "never average averages") ─
  dt_trans_cnt:  {label:'DT Trans Count',  desc:'Number of drive-thru transactions in this slot. Denominator for every DT timing formula below.', unit:'#'},
  dt_untilserve: {label:'DT Until Serve',  desc:'Cumulative ms from the first order keystroke to food served at the present window. OEPE = (dt_untilserve − dt_untilstore) / 1000 / dt_trans_cnt (includes parked-order wait). Avg DT TTL = dt_untilserve / dt_trans_cnt / 1000 (parks excluded).', unit:'ms'},
  dt_untilstore: {label:'DT Until Store',  desc:'Cumulative ms from car arrival at the speaker/menu board to order entry ("store"). Used as the OEPE subtrahend.', unit:'ms'},
  dt_untilrecall:{label:'DT Until Recall', desc:'Cumulative ms from car arrival to being recalled at the cash booth. Avg CTP (Cash-to-Present) = (dt_untilserve − dt_untilrecall) / 1000 / dt_trans_cnt.', unit:'ms'},
  dt_heldtime:   {label:'DT Held Time',    desc:'Cumulative ms cars spent "parked"/held during this slot. Subtracted from OEPE for the OEPE-w/o-parked variant.', unit:'ms'},
  dt_carsheld:   {label:'DT Cars Held',    desc:'Count of cars parked/pulled forward this slot. DT Pull Forward % = dt_carsheld / dt_trans_cnt.', unit:'#'},

  // ── Front Counter / Kitchen (Made-For-You) / Beverage speed ──────────────
  fc_trans_cnt:         {label:'FC Trans Count', desc:'Front-counter transaction count this slot. Denominator for R2P and Avg Win TTL.', unit:'#'},
  fc_untilserve:        {label:'FC Until Serve', desc:'Cumulative ms from first POS keystroke to order served from the Front Counter KVS. Avg Win TTL = fc_untilserve / fc_trans_cnt / 1000.', unit:'ms'},
  fc_untilclosedrawer:  {label:'FC Until Close Drawer', desc:'Cumulative ms from order paid to order presented at the front counter. R2P (Receipt-to-Present) = (fc_untilserve − fc_untilclosedrawer) / 1000 / fc_trans_cnt — a FRONT COUNTER metric, not drive-thru.', unit:'ms'},
  mfy1_trans_cnt:       {label:'MFY1 Trans Count', desc:'Made-For-You station 1 transaction count this slot', unit:'#'},
  mfy1_untilserve:      {label:'MFY1 Until Serve', desc:'Cumulative ms on Made-For-You station 1 from order start to served', unit:'ms'},
  mfy1_itemscount:      {label:'MFY1 Items',       desc:'Item count sent to Made-For-You station 1 this slot', unit:'#'},
  mfy2_trans_cnt:       {label:'MFY2 Trans Count', desc:'Made-For-You station 2 transaction count this slot', unit:'#'},
  mfy2_untilserve:      {label:'MFY2 Until Serve', desc:'Cumulative ms on Made-For-You station 2 from order start to served. KVS Time Per GC = (mfy1_untilserve + mfy2_untilserve) / 1000 / (mfy1_trans_cnt + mfy2_trans_cnt).', unit:'ms'},
  mfy2_itemscount:      {label:'MFY2 Items',       desc:'Item count sent to Made-For-You station 2 this slot', unit:'#'},
  bev_trans_cnt:        {label:'Bev Trans Count',  desc:'Beverage-monitor transaction count this slot', unit:'#'},
  bev_untilserve:       {label:'Bev Until Serve',  desc:'Cumulative ms from start of a beverage order to served. Bev TTL = bev_untilserve / bev_trans_cnt / 1000.', unit:'ms'},
  bev_untilclosedrawer: {label:'Bev Until Close Drawer', desc:'Cumulative ms from a beverage order being paid to served. Bev Run Time = (bev_untilserve − bev_untilclosedrawer) / bev_trans_cnt / 1000.', unit:'ms'},
  bev_itemscount:       {label:'Bev Items',        desc:'Number of menu items sent to the beverage monitor this slot', unit:'#'},

  // ── Order accuracy (KVS Healthy Usage) ────────────────────────────────────
  healthy_count:   {label:'Healthy Count',   desc:'Count of prep-table 5-minute windows where both KVS sides were open and each ran ≥20% of orders ("healthy" kitchen usage)', unit:'#'},
  unhealthy_count: {label:'Unhealthy Count', desc:'Count of prep-table windows that failed the healthy-usage test. KVS Healthy Usage = healthy_count / (healthy_count + unhealthy_count).', unit:'#'},

  // ── Labor ──────────────────────────────────────────────────────────────
  actual_punched_hours:             {label:'Act Punch Hrs', desc:'Actual hourly (non-salaried) labor hours punched on the timeclock this slot', unit:'hrs'},
  salaried_manager_scheduled_hours: {label:'Sal Mgr Sched Hrs', desc:'Salaried-manager scheduled hours this slot (not clocked — salaried managers don\'t punch). Act Hrs = actual_punched_hours + salaried_manager_scheduled_hours.', unit:'hrs'},
  actual_punched_dollars:           {label:'Act Punch $', desc:'Actual punched labor dollars this slot. Punch Labor % = actual_punched_dollars / prod_sales_scrubbed; Avg Rate = actual_punched_dollars / actual_punched_hours.', unit:'$'},
  total_scheduled_hours: {label:'Sched Hrs', desc:'Total hours scheduled for this slot (LifeLenz). Act Hrs vs Sch = Act Hrs − total_scheduled_hours.', unit:'hrs'},
  total_needed_hours:    {label:'Needed Hrs',desc:'Algorithmic "needed" hours for this slot\'s projected volume (Variable Needed + Fixed Sched + Floor Need). Act Hrs vs Need = Act Hrs − total_needed_hours.', unit:'hrs'},
  ly_punched_hours:      {label:'LY Act Punch Hrs', desc:'Last year actual punched labor hours for this slot', unit:'hrs'},

  // ── System projections (future/scheduled hours, not yet actualized) ──────
  proj_trans_scrubbed:      {label:'Proj STW GC (Scrubbed)', desc:'Scrubbed system-projected storewide transaction count for this slot', unit:'#'},
  proj_dt_trans_scrubbed:   {label:'Proj DT GC (Scrubbed)',  desc:'Scrubbed system-projected drive-thru transaction count for this slot', unit:'#'},
  proj_is_trans_scrubbed:   {label:'Proj In-Store GC (Scrubbed)', desc:'Scrubbed system-projected in-store transaction count for this slot', unit:'#'},
  proj_prod_sales_scrubbed: {label:'Proj Prod Sales (Scrubbed)',  desc:'Scrubbed system-projected product sales dollars for this slot', unit:'$'},
  proj_kvs_items_scrubbed:  {label:'Proj KVS Items (Scrubbed)',   desc:'Scrubbed system-projected kitchen item count for this slot', unit:'#'},
  proj_total_transactions:  {label:'Proj Total Transactions', desc:'System-projected total transaction count for this slot', unit:'#'},
  proj_dt_transactions:     {label:'Proj DT GC',   desc:'System-projected drive-thru guest count for this slot', unit:'#'},
  proj_sandwich_counts:     {label:'Proj Sandwich Count', desc:'System-projected sandwich item count for this slot', unit:'#'},
  proj_is_transactions:     {label:'Proj In-Store GC', desc:'System-projected in-store transaction count for this slot', unit:'#'},
  mean_sandwiches: {label:'Mean Sandwiches', desc:'Historical mean sandwich item count for this slot', unit:'#'},
  mean_fry_hashes: {label:'Mean Fry/Hash',   desc:'Historical mean fry/hash-brown item count for this slot', unit:'#'},
  mean_beverages:  {label:'Mean Beverages',  desc:'Historical mean beverage item count for this slot', unit:'#'},
};

// QSR_FOB_FIELDS — field dictionary for the qsr_fob table (Food Over Base / P&L food-cost pull).
// Same shape and sourcing convention as QSR_DAR_FIELDS: db column (supabase/schema.sql's
// `qsr_fob` CREATE TABLE) → {label, desc, unit}, with descriptions drawn verbatim from
// QSRSoft's own FOB report field definitions (screenshots/field-definitions-parsed.json, page
// 'fob') wherever QSRSoft scraped one for that dollar figure; the paper-cost columns (QSRSoft's
// ℹ dialogs only covered the food-cost side) and the ly_ twins get a parallel description written
// to match. `ly_*` columns are the identical metric for last year, same (loc, date) grain.
const QSR_FOB_FIELDS = {
  loc:  {label:'Store NSN', desc:'McDonald\'s National Store Number, zero-padded to 7 digits', unit:''},
  date: {label:'Date',      desc:'Calendar date (or period-end date) this FOB row covers',      unit:'YYYY-MM-DD'},
  prod_sales_amt:            {label:'Product Net Sales',  desc:'Product net sales dollars for the period — the denominator every FOB %/percentage figure below divides into.', unit:'$'},
  comp_waste_amt:            {label:'Comp Waste $',       desc:'Dollar value of food that had to be thrown away after it was assembled into completed products. Comp Waste % = comp_waste_amt / prod_sales_amt.', unit:'$'},
  raw_waste_amt:             {label:'Raw Waste $',        desc:'Dollar value of raw (unassembled) food product wasted before it became a completed item', unit:'$'},
  condiments_amt:            {label:'Condiment $',        desc:'Dollar value of all condiments used, including shortening. Condiment % = condiments_amt / prod_sales_amt.', unit:'$'},
  emp_mgr_meals_amt:         {label:'Emp/Mgr Meal $',     desc:'Base food dollar amount for orders that were employee or manager meals. Emp Meal % = emp_mgr_meals_amt / prod_sales_amt.', unit:'$'},
  discount_coupons_amt:      {label:'Disc Coupon $',      desc:'Base food dollar amount for items discounted electronically or on the register — does NOT include promos. Disc Coupon % = discount_coupons_amt / prod_sales_amt.', unit:'$'},
  stat_variance_amt:         {label:'Stat Variance $',    desc:'Statistical (unaccounted inventory) variance dollar amount — part of the FOB $ roll-up alongside Comp Waste, Raw Waste, Condiments, and Employee Meals.', unit:'$'},
  unexplained_amt:           {label:'Unexplained $',      desc:'Inventory dollar shortfall that doesn\'t reconcile to any of the other FOB categories — the last, catch-all leg of the full FOB $ figure.', unit:'$'},
  total_base_food:           {label:'Base Food $',        desc:'Dollar value of the raw cost of all menu items sold. Base Food % = total_base_food / prod_sales_amt.', unit:'$'},
  pnl_food_cost_begin:       {label:'P&L Food Cost: Beginning Inv', desc:'Beginning food inventory dollar value for the P&L Food Cost calculation.', unit:'$'},
  pnl_food_cost_purchases:   {label:'P&L Food Cost: Purchases',     desc:'Food purchase dollars added into the P&L Food Cost calculation.', unit:'$'},
  pnl_food_cost_adjustments: {label:'P&L Food Cost: Adjustments',   desc:'Food inventory adjustment dollars (waste write-offs, counts corrections, etc.) in the P&L Food Cost calculation.', unit:'$'},
  pnl_food_cost_transfers:   {label:'P&L Food Cost: Transfers',     desc:'Food inventory transfer dollars (store-to-store) in the P&L Food Cost calculation.', unit:'$'},
  pnl_food_cost_promotions:  {label:'P&L Food Cost: Promotions',    desc:'Base food dollars of food given away as promotions. P&L Food Promo % = pnl_food_cost_promotions / prod_sales_amt.', unit:'$'},
  pnl_food_cost_end:         {label:'P&L Food Cost: Ending Inv',    desc:'Ending food inventory dollar value. P&L Food Cost $ = Begin + Purchases +/- Adjustments and Transfers − Promotions − End. P&L Food Cost % = that figure / prod_sales_amt.', unit:'$'},
  pnl_paper_cost_begin:       {label:'P&L Paper Cost: Beginning Inv', desc:'Beginning paper/packaging inventory dollar value — same P&L roll-up shape as the food-cost legs above, applied to paper.', unit:'$'},
  pnl_paper_cost_purchases:   {label:'P&L Paper Cost: Purchases',     desc:'Paper/packaging purchase dollars in the P&L Paper Cost calculation.', unit:'$'},
  pnl_paper_cost_adjustments: {label:'P&L Paper Cost: Adjustments',   desc:'Paper inventory adjustment dollars in the P&L Paper Cost calculation.', unit:'$'},
  pnl_paper_cost_transfers:   {label:'P&L Paper Cost: Transfers',     desc:'Paper inventory transfer dollars in the P&L Paper Cost calculation.', unit:'$'},
  pnl_paper_cost_promotions:  {label:'P&L Paper Cost: Promotions',    desc:'Paper/packaging dollars given away as promotions.', unit:'$'},
  pnl_paper_cost_end:         {label:'P&L Paper Cost: Ending Inv',    desc:'Ending paper inventory dollar value. P&L Paper Cost $ follows the same Begin+Purchases±Adjustments/Transfers−Promotions−End shape as P&L Food Cost.', unit:'$'},
};

// QSR_EBOS_FIELDS — field dictionary for the qsr_ebos_daily table (eBOS purchase-ledger pull).
// Source: prod.ebos.qsrsoft.com's store_ledger endpoint (scripts/qsrsoft-ebos-pull.mjs); columns
// are already sums of ledger sub-categories, documented inline in supabase/schema.sql.
const QSR_EBOS_FIELDS = {
  loc:             {label:'Store NSN',        desc:'McDonald\'s National Store Number, zero-padded to 7 digits', unit:''},
  date:            {label:'Date',             desc:'Calendar date of the purchase ledger entries this row sums', unit:'YYYY-MM-DD'},
  food_purchases:  {label:'Food Purchases',   desc:'Sum of the ledger\'s food sub-category purchase dollars for the day', unit:'$'},
  paper_purchases: {label:'Paper Purchases',  desc:'Sum of the ledger\'s paper/packaging sub-category purchase dollars for the day', unit:'$'},
  ops_purchases:   {label:'Ops Purchases',    desc:'Sum of the ledger\'s operating-supplies sub-category purchase dollars for the day (cleaning supplies, smallwares)', unit:'$'},
  hm_purchases:    {label:'Happy Meal Purchases', desc:'Sum of the ledger\'s Happy Meal sub-category purchase dollars for the day', unit:'$'},
  other_purchases: {label:'Other Purchases',  desc:'Sum of the ledger\'s other/uncategorized purchase dollars for the day', unit:'$'},
};

// qsrFieldLabelMap(dict) — reshapes a QSR_*_FIELDS dict (db_col → {label,desc,unit}) into the
// {label: desc} shape SAGE's field-definitions context builder and the live qsr_field_definitions
// Supabase table both already use, keyed by QSRSoft's own display label rather than our internal
// db column — the vocabulary a user (or SAGE) actually asks about ("what is OEPE") rather than
// implementation detail. Used as the static fallback when the live scraped table isn't loaded.
function qsrFieldLabelMap(dict) {
  const out = {};
  for (const col in dict) out[dict[col].label] = dict[col].desc;
  return out;
}

// ── Optional / experimental panels (Test Kitchen) — visibility registry ───────
// Notes 24 prune + feature-registry: these low-traffic experiment panels are HIDDEN
// from the sidebar by default and toggled back on per-panel in the in-app Panel Manager
// (Admin → Panel Manager). Nothing is deleted — each panel's component + modal routing
// stay intact; hiding only removes the nav entry. `id` = onOpenModal id. The forecast /
// engineered-diagnostic cluster is deliberately NOT here (standing directive: always shown).
const OPTIONAL_PANELS = [
  // record-day — REMOVED from this Panel Manager toggle list (dispatch #203, 2026-08-28): it no
  // longer has its own sidebar entry to toggle, having been folded into the Leaderboards panel
  // ('ranking') as its Record Days mode. Still registered in panel-registry.js as kind:'internal'
  // so old deep links redirect there. Same pattern as perf-calc's dispatch #199 retirement below.
  { id:'revintel',      label:'Revenue',            icon:'◈',  perm:'analytics.store',    cat:'Store & Analytics', blurb:'Revenue intelligence deep-dive by store/segment.' },
  // perf-calc — REMOVED from this Panel Manager toggle list (dispatch #199, 2026-08-28): it no
  // longer has a sidebar entry to toggle, having been folded into Performance Review ->
  // Customize -> Calculator. Still registered in panel-registry.js as kind:'hub-tab' so old
  // deep links redirect there. Same pattern as corr-explorer's dispatch #195 retirement below.
  // corr-explorer — REMOVED from this Panel Manager toggle list (dispatch #195, 2026-08-28): it
  // no longer has a sidebar entry to toggle, having been folded into Signals' Correlations tab.
  // Still registered in panel-registry.js as kind:'internal' so old deep links redirect there.
  // compare — REMOVED from this Panel Manager toggle list (owner decision 2026-12-13, "Store
  // Compare - go with making it cross domain"): promoted to kind:'nav'/route:true in
  // panel-registry.js. Removing it here too, not just flipping kind: there, is the fix for the
  // exact gap this round found on 5 other panels -- leaving an id in OPTIONAL_PANELS after
  // promotion still gates it hidden-by-default via panelVis, a second mechanism kind: alone
  // doesn't touch.
  // gm-brief, district-lens, aiscan, why-engine, priority-brief — REMOVED from this Panel Manager
  // toggle list 2026-12-13 (owner review, dec-panel-readiness-promotions): all 5 were promoted to
  // kind:'nav' in panel-registry.js (always visible in their section), so a toggle entry here that
  // still claimed to control their visibility would have been stale and, for anyone who'd
  // previously switched panelVis[id] on, would have double-rendered the panel (once in its
  // section via kind:'nav', once more in the Deep Dive block via this list + panelVis) -- same
  // "promotion must clear its OPTIONAL_PANELS twin entry" pattern as record-day/perf-calc/
  // corr-explorer/channel-intel below, just in the opposite direction (those redirect a retired
  // id; these simply stop being toggle-gated).
  // channel-intel — REMOVED from this Panel Manager toggle list (dispatch #201, 2026-08-28): it
  // no longer has a sidebar entry to toggle, having been folded into 3PO Delivery's Overview
  // tab. Still registered in panel-registry.js as kind:'internal' so old deep links redirect there.
  { id:'dar-daypart',   label:'DAR Analysis',       icon:'⏱', perm:'analytics.store',    cat:'Store & Analytics', blurb:'Daypart-level DAR (daily activity) analysis.' },
  { id:'pmix',          label:'Product Mix',        icon:'🍔', perm:'analytics.store',    cat:'Store & Analytics', blurb:'Product-mix breakdown by store/period.' },
];
const PANEL_VIS_KEY = 'mf.optionalPanelVis';   // localStorage {id: true} — absent/false = hidden
function loadPanelVis() {
  try { const raw = localStorage.getItem(PANEL_VIS_KEY); return raw ? (JSON.parse(raw) || {}) : {}; }
  catch { return {}; }
}
function savePanelVis(vis) {
  try { localStorage.setItem(PANEL_VIS_KEY, JSON.stringify(vis || {})); } catch { /* ignore */ }
}

// ── Supervisor org: effective-dated assignments (source of truth) ────────────
// Attribution follows TENURE: an assignment row = { loc, supervisor, start } where `start`
// is an ISO 'YYYY-MM-DD' effective date ('' = since-always). The supervisor of a store on a
// given date is the row with the LATEST start ≤ that date (start-only model — the next
// assignment implicitly ends the prior one). This makes historical supervisor rollups honest
// across a mid-history change (add Mary as of 2026-07-22 → hers from then, Brad's before).
// The flat DEF_SETTINGS.supervisorGroups is the seed/default; the live timeline lives in app
// settings + Supabase org_config and App.js keeps the singleton in sync. Panels read the
// CURRENT org via supervisorGroups() (derived at today); time-aware code uses whoRan/groupsAt.
const _dstr = d => (typeof d === 'string' ? d : (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '')));
const _unpadLoc = l => String(parseInt(l, 10));
function seedAssignmentsFromGroups(groups) {
  const out = [];
  for (const [sup, locs] of Object.entries(groups || {})) for (const l of (locs || [])) out.push({ loc: _unpadLoc(l), supervisor: sup, start: '' });
  return out;
}
let _liveSupervisorGroups = null;   // back-compat: a flat map set by older callers
let _liveAssignments = null;        // the effective-dated timeline (preferred)
function setLiveSupervisorGroups(g) { if (g && typeof g === 'object' && Object.keys(g).length) _liveSupervisorGroups = g; }
function setLiveAssignments(a) { if (Array.isArray(a)) _liveAssignments = a; }
function orgAssignments() {
  if (_liveAssignments && _liveAssignments.length) return _liveAssignments;
  return seedAssignmentsFromGroups(_liveSupervisorGroups || DEF_SETTINGS.supervisorGroups);
}
// Generic "latest start ≤ date wins" resolver for one per-loc assignable value -- the single
// tie-break primitive whoRan() (supervisor) implements below, generalized so another per-store,
// single-holder role (e.g. GM, src/features/morning-brief.js's gmAssignments()) can reuse the
// SAME resolution rule without a second copy of this loop. `rows` is any { loc, start, ... }
// timeline; `valueOf(row)` extracts whatever the caller is resolving (a.supervisor, or a richer
// shape like {gm:a.gm, gmEmail:a.gmEmail}). Deliberately NOT exported for the person/role/target
// reports-to GRAPH case (src/engine/assignment-graph.js's currentHolderOfTarget) -- that resolves
// the identical rule but over a differently-shaped, multi-role graph; this one stays scoped to
// "one value per loc" so it doesn't grow a second, parallel generalization of the same idea.
function latestEffective(loc, date, rows, valueOf) {
  const key = _unpadLoc(loc), d = _dstr(date);
  let best = null, bestStart = null;
  for (const a of (rows || [])) {
    if (_unpadLoc(a.loc) !== key) continue;
    const s = a.start || '';
    if (s && d && s > d) continue;                 // not yet effective on `date`
    if (best === null || s >= (bestStart || '')) { best = valueOf(a); bestStart = s; }
  }
  return best;
}
// ── Org-chart name-collision safeguard (2026-12-14, Weekly Count Status "Zukarr Eaves (3)"
// finding) ────────────────────────────────────────────────────────────────────────────────────
// Measured directly against live production org_config ('app_settings'): the flat
// `supervisorGroups` map had THREE keys for one person -- 'Zukarr Eaves', 'ZüKarr Eaves' (capital
// K), 'Zükarr Eaves' (lowercase k) -- all mapping to the identical 3-store list, plus a second,
// unrelated pair, 'Ashley Podraza' (canonical) / 'Ashley Podroza' (typo), both mapping to the same
// 3 stores. The live `orgAssignments` effective-dated timeline had the same person's 3 rows under
// the single misspelled string 'Zukarr Eaves'. Either shape renders a spelling bug as a phantom
// extra Patch/Operator/Group circle row the moment a human re-types an org chart -- this is a
// recurring class of bug, not a one-off, so it is fixed once here rather than by hand-editing the
// one name the owner happened to screenshot (that live-data fix is separate, not this file's job).
//
// Placed here, right before whoRan(), because whoRan() -- not just the *Groups() map accessors
// further below -- is the OTHER real surface this exact bug reaches: buildLocationHierarchy()'s
// Patch tier (src/components/PanelControls.js, the literal call path behind the owner's
// screenshot) resolves a store's supervisor via supervisorOf() -> whoRan() -> latestEffective(),
// reading orgAssignments() rows DIRECTLY -- never through supervisorGroups()/groupsAt(). Fixing
// only the *Groups() accessors would have left the actual reported rendering path unfixed; this
// is why whoRan()'s own return value is canonicalized below, not just _filterClosedFromGroups'.
//
// Two layers, cheapest-and-most-general first:
//   1. Any two raw keys that fold to the IDENTICAL normalized form (case/whitespace/diacritics
//      only -- normalizePersonName, src/utils/person-name.js) always collapse to one, with no
//      table entry needed. Catches 'Zukarr Eaves' / 'ZüKarr Eaves' / 'ZuKarr Eaves' automatically,
//      including a variant nobody has typed into org_config yet.
//   2. A small, explicit, hand-maintained alias table for a real MIS-SPELLING that normalization
//      alone can't fold away (a genuine letter substitution, not diacritic/case noise) -- e.g.
//      'Ashley Podraza' vs 'Ashley Podroza'. Add the next one found here; do not add a second
//      mechanism.
// Canonical strings below are exactly the spellings DEF_SETTINGS' own seed maps already use, so
// the common (today, no live override) case canonicalizes to a no-op -- see
// _canonicalizePersonName's/_canonicalizeGroupKeys' own reference-equality notes.
const _PERSON_NAME_ALIASES = {
  'ZüKarr Eaves':   ['Zukarr Eaves', 'ZuKarr Eaves', 'Zükarr Eaves'],
  'Ashley Podraza': ['Ashley Podroza'],
};
// normalizePersonName(variant) -> canonical display name, built once from the table above.
const _PERSON_NAME_ALIAS_LOOKUP = (() => {
  const out = {};
  for (const [canonical, variants] of Object.entries(_PERSON_NAME_ALIASES)) {
    out[normalizePersonName(canonical)] = canonical;
    for (const v of variants) out[normalizePersonName(v)] = canonical;
  }
  return out;
})();
// Canonicalizes a single person-name string (the alias table only -- a lone string has no sibling
// key to fold against, so layer 1 above doesn't apply to it). Used by whoRan() below and by
// _canonicalizeGroupKeys() further down, so there is exactly one place that knows the alias table.
function _canonicalizePersonName(raw) {
  if (!raw) return raw;
  return _PERSON_NAME_ALIAS_LOOKUP[normalizePersonName(raw)] || raw;
}
// Supervisor of a store as-of a date (latest start ≤ date; '' start = always effective).
// Canonicalized (see header above) so a misspelled orgAssignments row -- the exact shape of the
// live "Zukarr Eaves (3)" bug -- never reaches a caller (buildLocationHierarchy's Patch tier,
// one-pager.js, inventory.js, morning-brief.js, pipeline.js) under its raw, unfixed spelling.
function whoRan(loc, date, list) {
  return _canonicalizePersonName(latestEffective(loc, date, list || orgAssignments(), a => a.supervisor));
}
// Derive the { supervisor: [locs] } map as-of a date from the timeline.
function groupsAt(date, list) {
  const src = list || orgAssignments();
  const out = {};
  for (const loc of [...new Set(src.map(a => _unpadLoc(a.loc)))]) {
    const sup = whoRan(loc, date, src);
    if (sup) (out[sup] = out[sup] || []).push(loc);
  }
  return out;
}
// CURRENT org (as-of today) — what all the panels read.
function supervisorGroups() { return _filterClosedFromGroups(groupsAt(_dstr(new Date()), orgAssignments())); }

// Live-first supervisor-of-ONE-store lookup (dispatch #139 — "Mary missing in Crew Schedule").
// Every patch-scoped filter/grouping/picker should resolve a store's current supervisor through
// whoRan() (this function's basis), never through the static INV_ORG_COORDS[loc].sup seed, which
// never moves when Settings reassigns a store. Falls back to `fallback` (or, if not given, the
// INV_ORG_COORDS seed) only for a loc the live assignment timeline doesn't cover at all — e.g. a
// store added to INV_ORG_COORDS but never seeded into DEF_SETTINGS.supervisorGroups/orgAssignments.
function supervisorOf(loc, fallback) {
  const live = whoRan(loc, _dstr(new Date()));
  if (live) return live;
  if (fallback !== undefined) return fallback || null;
  return INV_ORG_COORDS[_unpadLoc(loc)]?.sup || null;
}

// ── Store lifecycle (dispatch 2026-10-14, Lindsay 18213 -> 44689 relocation) ──────────────
// A store's last day of operation, settable live from Settings -> Store Status (management.js),
// persisted to settings.storeLifecycle -> org_config 'app_settings' the same way every other
// settings key already syncs (see App.js's blanket `{...DEF_SETTINGS,...cur,...remote}` merge --
// no per-key allowlist to extend). Deliberately a flat {loc: closedDate} map, not an effective-
// dated timeline like orgAssignments -- a store closes once, it doesn't get reassigned back and
// forth the way a supervisor patch does.
//
// isStoreClosedOn is date-aware (not just a boolean toggle) specifically so "time it right" works
// without anyone needing to remember to flip a switch on the exact day: set the real close date
// whenever it's confirmed (even weeks ahead), and every consumer of activeStoreIds automatically
// stops counting that store once `asOf` reaches it -- no action needed on the day itself. Setting
// the date to today (or any past date) has the same effect as an instant toggle.
function isStoreClosedOn(loc, storeLifecycle, asOf) {
  const closedDate = (storeLifecycle || {})[_unpadLoc(loc)];
  if (!closedDate) return false;
  return _dstr(asOf) >= closedDate;
}
// Filters a list of loc ids (or {loc,...} objects) down to stores not yet closed as of `asOf`.
// NOT wired into every store-roster call site in the app (STORE_NAMES/DEFAULT_TARGETS are read
// directly via Object.keys(...) in ~50+ files) -- that sweep is unscoped follow-up work. It IS
// wired into src/features/smart-targets.js's roster, and (via _filterClosedFromGroups below) into
// every "current org" accessor -- supervisorGroups()/doGroups()/omGroups()/operatorGroups() --
// since those are explicitly documented as CURRENT-as-of-today answers, the same category this
// function's own name describes. A closed store's full history stays visible everywhere else
// (Store Dashboard, Analytics, drilldowns) since that data remains real and worth keeping, just
// excluded from "current operations" rosters like these.
function activeStoreIds(ids, storeLifecycle, asOf) {
  const cutoff = _asOfStr(asOf);
  return (ids || []).filter(x => !isStoreClosedOn(typeof x === 'string' ? x : x.loc, storeLifecycle, cutoff));
}
// Opening-side counterpart to isStoreClosedOn, for storeOpenDates (see its DEF_SETTINGS comment
// above). No open date set for a loc -> unknown/legacy store, treated as already open (same
// "unknown = active" default isStoreClosedOn uses for a loc with no close date).
function isStoreNotYetOpenOn(loc, storeOpenDates, asOf) {
  const openDate = (storeOpenDates || {})[_unpadLoc(loc)];
  if (!openDate) return false;
  return _dstr(asOf) < openDate;
}

// Live-synced storeLifecycle singleton (2026-12-12 follow-on to the above) -- mirrors
// doGroups()/omGroups()'s own live-or-seed pattern exactly (App.js calls setLiveStoreLifecycle()
// from the same settings-sync useEffect that already calls setLiveDoGroups/setLiveOmGroups/
// setLiveOperators/setLiveSupervisorGroups). Exists so a store's real close date -- set once via
// Settings -> Store Status -- is the SINGLE place that needs editing when a store closes.
// Concretely, the chain this closes: the owner noted store 18213 (closed 2026-11-10,
// storeLifecycle already correct) was still showing up in Hugh Bonner's OM/DO coverage and Gary
// Mornhinweg's operator coverage -- and the right fix, per this file's own standing "closure lives
// in storeLifecycle, not by editing the group maps" convention (see activeStoreIds' header and
// dispatch-224-operator-plumbing.test.js's own comment on this exact point), is to filter the
// CURRENT-org accessors by storeLifecycle, not to hand-edit each name's loc array -- a one-off
// edit would silently need repeating for every future closure and every group map a person
// happens to be listed under.
let _liveStoreLifecycle = null;
// An EMPTY map is a real value ("no store has closed") and must apply: ignoring it meant clearing the last
// closure in Settings never took effect until a reload (Duet card 5 review). Only null/undefined are ignored.
// (The other live setters keep their empty-guard -- this one feeds the active roster, where "none closed"
// is a legitimate state.)
function setLiveStoreLifecycle(m) { if (m && typeof m === 'object') _liveStoreLifecycle = m; }
function _currentStoreLifecycle() { return _liveStoreLifecycle || DEF_SETTINGS.storeLifecycle; }

// ── The ONE active-store roster (Duet third-check card 5, 2026-12-15) ──────────────────────────
// Measured (service-role key, 2026-12-15): tenant_stores holds 27 rows -- 44689 (Lindsay) present,
// 18213 (Lindsay-Wal-Mart) absent -- and org_config 'app_settings' carries storeLifecycle
// {'18213':'2026-11-10'} + storeOpenDates {'44689':'2026-11-16'}. The app still counted 28
// because every roster/denominator was built from a DATA-ROW union (ds.storeIds =
// dsAutoStoreIds: any loc in any stream's rows, and labor_rows alone still holds 263 18213 rows
// since 2025-11) or from Object.keys(STORE_NAMES) (a NAME registry that must keep 18213 so
// sName('18213') and history still resolve) -- neither knows a store closed.
//
// THE LINE: an ACTIVE roster (store lists, rankings, rollups, "X of N" denominators, pickers) is
// STORE_NAMES-or-data locs filtered through isStoreActive(); a loc's HISTORICAL rows (any
// date-bounded query, drill-down, Store Dashboard for a closed loc, record days, backtests) are
// untouched -- they key off loc+date, not off this roster. STORE_NAMES itself is never trimmed.
//
// Two call shapes, same rule: pass storeLifecycle/storeOpenDates explicitly where the caller has
// `settings` in hand (App.js's rawStores -- the live singletons below sync in a useEffect AFTER
// render, so a memo reading them would lag one render), or omit them to read the live singletons
// (panels that never receive `settings`). A store with no entry in either map is active.
let _liveStoreOpenDates = null;
function setLiveStoreOpenDates(m) { if (m && typeof m === 'object') _liveStoreOpenDates = m; }
function _currentStoreOpenDates() { return _liveStoreOpenDates || DEF_SETTINGS.storeOpenDates; }
// LAST-KNOWN closures, used by the ROSTER functions ONLY (isStoreActive & co -- never by the org-group
// accessors, whose reference-equality tests depend on an empty default) and ONLY while no real lifecycle has
// ever been supplied (live singleton still null: cloud settings unreachable/offline/first-ever load that never
// settled). An explicit {} from settings still means "nothing closed" and wins. Mirrors org_config
// storeLifecycle as measured 2026-12-15; the owner's Settings -> Store Status stays the real source.
const FALLBACK_STORE_LIFECYCLE = { '18213': '2026-11-10' };
// First trading day of a store that opened recently (new Lindsay, first sales 2026-11-16 per ops_sales_daily). Used by the
// Performance Trends Email Summary so the store is NOT part of any earlier period even if a stray row exists; `settings.storeOpenDates`
// (empty by default) overrides it per loc. Owner 2026-12-16: "for September and October, make sure 44689 not showing."
const FALLBACK_STORE_OPEN_DATES = { '44689': '2026-11-16' };
function _rosterLifecycle() { return _liveStoreLifecycle || FALLBACK_STORE_LIFECYCLE; }
// Seed BOTH singletons synchronously at module load from the persisted settings blob (the same `mf_settings`
// App.js's own useState reads), so module-level rosters in lazily-evaluated panel chunks -- and anything that
// renders before App's first effect -- already see the real closures on a returning device. A device with no
// saved settings falls back to App.js's render-body seeding + its rosterReady gate.
try {
  if (typeof localStorage !== 'undefined') {
    const _sv = JSON.parse(localStorage.getItem('mf_settings') || 'null');
    // non-empty only: a persisted {} is just the DEF_SETTINGS default saved back, not proof nothing has closed
    if (_sv && _sv.storeLifecycle && typeof _sv.storeLifecycle === 'object' && Object.keys(_sv.storeLifecycle).length) _liveStoreLifecycle = _sv.storeLifecycle;
    if (_sv && _sv.storeOpenDates && typeof _sv.storeOpenDates === 'object' && Object.keys(_sv.storeOpenDates).length) _liveStoreOpenDates = _sv.storeOpenDates;
  }
} catch { /* storage blocked/corrupt: render-body seeding covers it */ }
// "As of" -> 'YYYY-MM-DD'. A string passes through; an explicit Date is its LOCAL calendar day (never the
// UTC slice -- that flipped stores ~6-7pm Central the evening before); no argument is the 4am-4am BUSINESS
// day from utils/date.js's businessDate (never re-derived inline).
function _asOfStr(asOf) {
  if (typeof asOf === 'string') return asOf.slice(0, 10);
  if (asOf instanceof Date && !isNaN(asOf)) {
    const p = n => String(n).padStart(2, '0');
    return asOf.getFullYear() + '-' + p(asOf.getMonth() + 1) + '-' + p(asOf.getDate());
  }
  return businessDate();
}
function isStoreActive(loc, asOf, storeLifecycle, storeOpenDates) {
  const d = _asOfStr(asOf);
  return !isStoreClosedOn(loc, storeLifecycle || _rosterLifecycle(), d)
      && !isStoreNotYetOpenOn(loc, storeOpenDates || _currentStoreOpenDates(), d);
}
// `locs`: loc ids or {loc} objects (default: every STORE_NAMES id). Order preserved.
function activeStoreLocs(locs, asOf, storeLifecycle, storeOpenDates) {
  const ids = locs || Object.keys(STORE_NAMES);
  return ids.filter(x => isStoreActive(typeof x === 'string' ? x : x.loc, asOf, storeLifecycle, storeOpenDates));
}
// The canonical "N" for every "X of N" -- the active registry size as of today (27 on 2026-12-15),
// independent of how many of those stores happen to have data loaded.
function activeStoreCount(asOf, storeLifecycle, storeOpenDates) {
  return activeStoreLocs(null, asOf, storeLifecycle, storeOpenDates).length;
}
// lazyRoster(build): a read-only array-LIKE whose contents are rebuilt from the CURRENT roster state on access,
// for the module-level `const ALL_LOCS = ...` constants in ~35 panel files. A plain `const ALL_LOCS =
// activeStoreLocs()` freezes whatever the roster was when that chunk first evaluated (a first-ever visit, before
// settings load, bakes 28); this keeps the same `ALL_LOCS.map/filter/includes/length/for-of` call sites and
// reads the roster at render time instead. Cached per (live lifecycle, live open dates, business day) so
// iteration is not O(n^2) rebuilds. The Proxy object's identity is stable (safe in deps arrays).
function lazyRoster(build) {
  let ck = null, cv = null;
  const cur = () => {
    const key = [_liveStoreLifecycle, _liveStoreOpenDates, businessDate()];
    if (!ck || ck[0] !== key[0] || ck[1] !== key[1] || ck[2] !== key[2]) { cv = build(); ck = key; }
    return cv;
  };
  return new Proxy([], {
    get: (_t, k) => { const v = Reflect.get(cur(), k); return typeof v === 'function' ? v.bind(cur()) : v; },
    has: (_t, k) => Reflect.has(cur(), k),
    ownKeys: () => Reflect.ownKeys(cur()),
    getOwnPropertyDescriptor: (_t, k) => { const d = Reflect.getOwnPropertyDescriptor(cur(), k); if (d && k !== 'length') d.configurable = true; return d; },
  });
}
// WINDOW rule: LISTS, COUNTS and "X of N" denominators use the active roster (as of today); a SUM over a date
// window [s,e] must include every loc that was open on ANY day of it -- a closed store contributes the days it
// traded (18213's Nov 1-9 sales belong in November's district total). isStoreClosedOn treats the stored date as
// the first closed day, but we include through it (s <= closedDate) so a one-day window on the close date can
// never drop a store that may have traded that day; rows only exist for days it traded, so over-including is safe.
function isStoreActiveInWindow(loc, s, e, storeLifecycle, storeOpenDates) {
  const sStr = _asOfStr(s), eStr = _asOfStr(e);
  const closed = (storeLifecycle || _rosterLifecycle() || {})[_unpadLoc(loc)];
  if (closed && sStr > closed) return false;
  const opened = (storeOpenDates || _currentStoreOpenDates() || {})[_unpadLoc(loc)];
  if (opened && eStr < opened) return false;
  return true;
}
// Closed stores that TRADED in [s,e]: {loc,name,closedDate}[] from the roster lifecycle (live settings, else the
// last-known fallback) -- never a hardcoded store. Used by panels that sum over `stores` (the active roster) and
// so omit those days: they show a one-line note instead of silently understating a window.
function closedStoresInWindow(s, e, storeLifecycle) {
  const lc = storeLifecycle || _rosterLifecycle() || {};
  const sStr = _asOfStr(s), today = businessDate();
  return Object.entries(lc)
    .filter(([, d]) => d && d <= today && sStr <= d)            // already closed, and the window starts on/before its last day
    .map(([loc, d]) => ({ loc, name: STORE_NAMES[loc] || loc, closedDate: d }))
    .sort((a, b) => a.closedDate.localeCompare(b.closedDate));
}
// activeLocs (as of today) + any extra (closed) locs that were open at some point in [s,e]. De-duplicated.
function locsForWindow(activeLocs, extraLocs, s, e, storeLifecycle, storeOpenDates) {
  const out = [...(activeLocs || [])];
  const have = new Set(out.map(String));
  for (const l of (extraLocs || [])) {
    if (!have.has(String(l)) && isStoreActiveInWindow(l, s, e, storeLifecycle, storeOpenDates)) { out.push(l); have.add(String(l)); }
  }
  return out;
}
// Merges any group-map keys that are really the same person (the alias table above, PLUS any two
// keys that fold to the identical normalized form even with no table entry -- see whoRan()'s own
// header comment for the two-layer rule), deduping their loc lists. Reference-stable: returns
// `groups` UNCHANGED (same object) when every key already normalizes to a distinct form AND is
// already spelled per the alias table -- the common case -- so the `toBe(DEF_SETTINGS.xGroups)`
// reference-equality tests _filterClosedFromGroups' own header note describes below keep passing
// when nothing actually collides.
function _canonicalizeGroupKeys(groups) {
  if (!groups) return groups;
  const keys = Object.keys(groups);
  const buckets = new Map(); // normalized(canonical) -> { canonical, rawKeys: [] }
  for (const k of keys) {
    const canonical = _canonicalizePersonName(k);
    const bucketKey = normalizePersonName(canonical);
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, { canonical, rawKeys: [] });
    buckets.get(bucketKey).rawKeys.push(k);
  }
  const collapsed = [...buckets.values()].some(b => b.rawKeys.length > 1 || b.rawKeys[0] !== b.canonical);
  if (!collapsed) return groups;
  const out = {};
  for (const { canonical, rawKeys } of buckets.values()) {
    const locSet = new Set();
    for (const k of rawKeys) for (const l of (groups[k] || [])) locSet.add(l);
    out[canonical] = [...locSet];
  }
  return out;
}

// Shared by supervisorGroups()/doGroups()/omGroups()/operatorGroups(): canonicalizes any
// duplicate-spelling keys (above), then filters every group's loc array down to not-yet-closed
// stores, via the SAME activeStoreIds() smart-targets.js already uses. Returns `groups` UNCHANGED
// (same object reference) when nothing collided and nothing is closed, so the existing
// `toBe(DEF_SETTINGS.xGroups)` reference-equality tests these four accessors already had keep
// passing unchanged in the (today, default) case where no store has closed and no name collides.
function _filterClosedFromGroups(groups) {
  const canon = _canonicalizeGroupKeys(groups);
  const lifecycle = _currentStoreLifecycle();
  if (!lifecycle || !Object.keys(lifecycle).length) return canon;
  const today = new Date();
  const out = {};
  for (const [name, locs] of Object.entries(canon || {})) out[name] = activeStoreIds(locs, lifecycle, today);
  return out;
}

// ── Operator: live flat map (dispatch #224 Task 1) ────────────────────────────
// Owner/operator groups mirror the SHAPE of supervisorGroups()/setLiveSupervisorGroups() above —
// a flat { operator: [locs] } map, live-settable, seeded from DEF_SETTINGS.operators — but
// deliberately NOT the fuller whoRan()/groupsAt() effective-dated timeline supervisorGroups()
// itself is built on. The confirmed live Supabase shape (org_config.app_settings.operators) has
// no per-operator start-dating at all, so mirroring the timeline half of the pattern would be
// unrequested scope (dispatch #224 Task 1's explicit instruction) — build the simple mirror only;
// if a future dispatch adds real tenure-dating to the Supabase shape, THAT'S the trigger to
// promote this to whoRan/groupsAt, not before.
let _liveOperatorGroups = null;   // null = "use the DEF_SETTINGS.operators seed" (same convention as _liveSupervisorGroups)
function setLiveOperators(g) { if (g && typeof g === 'object' && Object.keys(g).length) _liveOperatorGroups = g; }
// CURRENT operator map (live-or-seed), closed stores filtered out — what every consumer reads.
function operatorGroups() { return _filterClosedFromGroups(_liveOperatorGroups || DEF_SETTINGS.operators); }
// Live-first operator-of-ONE-store lookup, mirroring supervisorOf()'s own resolution shape:
// supervisorOf() scans an effective-dated assignment LIST (whoRan()); operators have no such list
// (see the flat-map note above), so this linear-scans the flat { operator: [locs] } map directly —
// the closest equivalent "linear scan for this loc" given the simpler data shape. Returns the
// operator owning `loc`, or `fallback` (default null) when no group lists it.
function operatorOf(loc, fallback = null) {
  const key = _unpadLoc(loc);
  for (const [op, locs] of Object.entries(operatorGroups() || {})) {
    if ((locs || []).some(l => _unpadLoc(l) === key)) return op;
  }
  return fallback;
}

// ── DO / OM: live flat maps (owner ask 2026-12-06, Time Off Reports org-tier fix) ──────────────
// Mirrors operatorGroups()'s own live-or-seed pattern exactly (same flat { name: [locs] } shape,
// same "no live setter called yet = use the DEF_SETTINGS seed" convention) -- these two maps
// already existed in DEF_SETTINGS.doGroups/omGroups and already had a live-EDIT path
// (management.js's GroupsEditor, Settings > Org Chart > "District Manager (DO) Groups"/
// "Operations Manager (OM) Groups", writing settings.doGroups/settings.omGroups), but no live-
// SYNC singleton like supervisorGroups()/operatorGroups() have -- every consumer before this read
// `settings.doGroups`/`settings.omGroups` directly off the app-wide `settings` object as a prop
// (admin.js, management.js, one-pager.js, App.js), which Time Off's components never receive at
// all. Without this, Time Off's Reports scope selector had no path to live DO/OM data whatsoever.
// `omGroups` is empty in the DEF_SETTINGS seed (scaffold only, per its own seed comment) --
// `doGroups()`/`omGroups()` correctly return `{}` until the owner populates either via that same
// existing Settings editor; nothing here invents data.
let _liveDoGroups = null;
let _liveOmGroups = null;
function setLiveDoGroups(g) { if (g && typeof g === 'object' && Object.keys(g).length) _liveDoGroups = g; }
function setLiveOmGroups(g) { if (g && typeof g === 'object' && Object.keys(g).length) _liveOmGroups = g; }
function doGroups() { return _filterClosedFromGroups(_liveDoGroups || DEF_SETTINGS.doGroups); }
function omGroups() { return _filterClosedFromGroups(_liveOmGroups || DEF_SETTINGS.omGroups); }

// ── Store registry: Supabase-with-constants-fallback (Track-B onboarding plumbing) ──
// STORE_NAMES/DEFAULT_TARGETS below are the seed (this owner's known-good values, and the
// zero-Supabase-row fallback). A future tenant's registry lives in org_config key
// 'store_registry' and is mutated IN PLACE onto these same exported objects at login sync
// (App.js, mirroring the app_settings merge) — every module holds a reference to the same
// object, so no consumer code needs to change. Absent row = identical behavior (verified).
function setLiveStoreNames(names) {
  if (names && typeof names === 'object' && Object.keys(names).length) Object.assign(STORE_NAMES, names);
}
function setLiveDefaultTargets(targets) {
  if (!targets || typeof targets !== 'object') return;
  for (const [loc, vals] of Object.entries(targets)) {
    if (!vals || typeof vals !== 'object') continue;
    if (DEFAULT_TARGETS[loc]) Object.assign(DEFAULT_TARGETS[loc], vals);
    else DEFAULT_TARGETS[loc] = { ...vals };
  }
}

// _unpadLoc exported as unpadLoc (dispatch #150) -- src/engine/assignment-graph.js and
// scripts/backfill-staff-assignments-2026.mjs both need the SAME store-loc normalization
// whoRan()/orgAssignments() already use (roster/tenure data comes zero-padded to 7 chars;
// reviews.reviewee_loc/orgAssignments() are unpadded, e.g. "3708") -- reusing this one
// definition rather than a second copy, per the standing "check whether a helper exists
// before writing one" rule (dispatch16, 2026-08-17).
export { DEFAULT_TARGETS, DEFAULT_MODEL_ASSIGNMENTS, MODEL_ASSIGNMENT_KEY, DEF_SETTINGS, setLiveSupervisorGroups, supervisorGroups, supervisorOf, setLiveOperators, operatorGroups, operatorOf, setLiveDoGroups, doGroups, setLiveOmGroups, omGroups, setLiveAssignments, orgAssignments, whoRan, groupsAt, latestEffective, seedAssignmentsFromGroups, isStoreClosedOn, activeStoreIds, isStoreNotYetOpenOn, setLiveStoreLifecycle, _currentStoreLifecycle as currentStoreLifecycle, _unpadLoc as unpadLoc, setLiveStoreNames, setLiveDefaultTargets, AE_DI_PARAMS, MODEL_CODE_LABELS, STORE_COORDS, STORE_NAMES, OFFICE_LOC, sName, sNameC, DOW_BASE, STORE_KB, STORE_KB_EDIT_KEY, getKBEdits, saveKBEdits, getKB, EVENT_TYPES, EVENT_TYPE_GROUPS, EVENT_TYPE_VISIBILITY, STORE_PROBLEM_EVENT_TYPES, defaultVisibilityFor, INV_ORG_COORDS, fetchOpenMeteoWeather, getStoreOrg, QSR_DAR_FIELDS, QSR_FOB_FIELDS, QSR_EBOS_FIELDS, qsrFieldLabelMap, VLH_DT_TYPES, VLH_IN_STORE, VLH_KITCHEN, VLH_GUIDE, VLH_COFFEE, OPTIONAL_PANELS, PANEL_VIS_KEY, loadPanelVis, savePanelVis, POSITION_TAG_SUGGESTIONS, setLiveStoreOpenDates, FALLBACK_STORE_LIFECYCLE, FALLBACK_STORE_OPEN_DATES, lazyRoster, isStoreActive, isStoreActiveInWindow, locsForWindow, closedStoresInWindow, activeStoreLocs, activeStoreCount };
