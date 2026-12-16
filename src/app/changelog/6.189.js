// @ts-nocheck
export default {version:'6.189', date:'2026-12-16', headline:'Yearly and monthly targets uploads now show a preview first and save nothing until you approve it.', changes:[
  'The yearly targets reader now handles the new yearly workbook: it reads every target sub-column of the target year by its header text instead of taking the first match, and takes the year from the file itself rather than the file name.',
  'New yearly fields, kept apart from the monthly ones: bonus labor, bonus FOB, bonus OEPE without parked cars open to 11pm, per-peak OEPE / R2P / KVS / KVS usage / parked %, the total-day versions, crew trainer staffing, and the yearly sales and guest-count targets. McDelivery wait time now comes from its own duration column.',
  'Only store rows load. Roll-up rows (organization, owner, patch) and the closed store are skipped. A value typed with a note mark, such as "82%*", reads as the percent.',
  'Uploading a yearly or monthly targets workbook now opens a preview: stores by metrics, with every blank or unreadable cell named by store and metric. Nothing is saved until you approve; cancel puts this session back as it was.',
  'Monthly upload: street-address rows are no longer read as stores. A re-upload writes only the cells that changed, so an unchanged re-upload does nothing and a value applied by Smart Targets is kept unless the preview lists it and you tick replace.',
  'Needs supabase/schema-yearly-targets-2027-columns-2026-12-16.sql run once for the new yearly columns to persist; until then the save drops them and still saves the rest.',
]};
