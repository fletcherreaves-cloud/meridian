// @ts-nocheck
export default {version:'6.315', date:'2026-12-23', headline:'Stopped a daily false alarm about the QSRSoft Time Slice data being late.', changes:[
  'The late-data watchdog allowed less time than this data normally takes to arrive, so it raised an alert every morning even though every store was current. A missed pull still raises an alert the same morning.',
]};
