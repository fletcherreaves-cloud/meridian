// @ts-nocheck
export default {version:'5.980', date:'2026-12-07', changes:[
  'Time Off: fixed "Role & Stores" (v5.979) so it also shows for an app-level Admin/Owner login ' +
  'with no time_off_admins grant row at all -- the same role bypass every other Time Off admin ' +
  'surface already honors. Caught by checking the owner\'s own primary login directly.',
]}
