// @ts-nocheck
export default {version:'6.186', date:'2026-12-16', headline:'Official targets can now be changed only by Admin and Owner, or by a person they assign.', changes:[
  'Apply as Official in Smart Targets, the monthly targets upload and the yearly targets upload used to open to VP and DO as well. They are now limited to the Admin and Owner roles plus anyone an Admin or Owner assigns on the new Official Targets tab in User Management. Everyone else no longer sees the Apply button, and an upload they drop in is refused with a message instead of being saved. Editing a cell in the Monthly and Yearly grids follows the same rule. Locking projections is unchanged.',
  'Apply writes only the month being planned and only the one target it was run for, never a bonus field. Each applied row now records that it came from Smart Targets, who applied it and when, and Smart Targets shows that next to the store once it is applied. A later upload or edit of that row goes back to being an upload.',
  'The matching database rule, so the same restriction holds even outside the app, is being added separately.',
]};
