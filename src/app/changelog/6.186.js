// @ts-nocheck
export default {version:'6.186', date:'2026-12-16', headline:'Official targets can now be changed only by the one person an Admin puts in charge of them.', changes:[
  'Apply as Official in Smart Targets, the monthly targets upload and the yearly targets upload used to open to VP and DO as well. They now belong to the person an Admin names on the new Targets: Person in Charge tab in User Management. No role passes on its own, Owner and Admin included; an Admin can only name or remove the person. Everyone else no longer sees the Apply button, and a file they drop in by hand is refused with a message instead of being saved. Editing a cell in the Monthly and Yearly grids follows the same rule. Locking projections is unchanged.',
  'Apply writes only the month being planned and only the one target it was run for, never a bonus field. Each applied row now records that it came from Smart Targets, who applied it and when, and Smart Targets shows that next to the store once it is applied. A later upload or edit of that row goes back to being an upload.',
  'The matching database rule, so the same restriction holds even outside the app, is being added separately.',
]};
