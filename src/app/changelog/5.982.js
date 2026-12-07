// @ts-nocheck
export default {version:'5.982', date:'2026-12-07', changes:[
  'Time Off: Admin > "Users & Balances" renamed to "Users" and reorganized -- account-management ' +
  'actions (Invite / Make admin / Role & Stores / Link LifeLenz identity) now read as the row\'s ' +
  'primary weight, Vacation/PTO figures as a secondary glance column. Same tab, same roster list, ' +
  'same actions/sort/tier-grouping/Adjust editor -- a layout and type-weight pass, not a feature cut.',
  'Time Off: Admin > Reports > "Utilization" relabeled "Balances Report" and polished into a ' +
  '"pullable for any scope" report -- a clean scope+FY+date header, a new per-person table with ' +
  'granted/carried-in/used/adjusted/available for both Vacation and PTO, and a per-store subtotal ' +
  'when the scope spans more than one store. New "⬇ Balance Detail (CSV/PDF)" export carries the ' +
  'same breakdown via the existing shared exportReportCSV/exportReportPDF. The original Summary ' +
  'CSV/PDF export and timeOffUtilizationReport()/timeOffReportCsvRows() are unchanged.',
]}
