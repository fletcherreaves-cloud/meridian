// @ts-nocheck
export default {version:'6.279', date:'2026-12-19', headline:'Uploading the Inventory Summary and Usage file now actually saves it, in the same units the old automatic pull used.', changes:[
  'Inventory Summary and Usage: the file you upload was only ever kept for the session, and the automatic QSRSoft pull that filled the saved table is retired, so Inventory Intelligence and the EOM troubleshooter were stuck on November. Uploads now save to the cloud, and the emailed/dropped-folder path saves them too.',
  'The upload is converted to the units the saved data uses (the export shows cases; the table holds each/bag/box counts), the store number is padded the same way as every other table, blank usage-per-day and days-of-supply stay blank instead of showing 0, and Purchases are kept. An older file can never overwrite a newer window already saved.',
  'Fixed in the Inventory Summary reader: dollar costs written as "$9.93" were read as 0, case sizes like "23,400" were read as 23 and "2.5" as 2, and the store number in "05183_Inventory Summary and Usage_..." filenames was not picked up.',
  'Inventory Intelligence and the EOM troubleshooter now say what period the Inventory Summary data is from and when it was last saved, so frozen November rows no longer read as live.',
]};
