// @ts-nocheck
export default {version:'5.969', date:'2026-12-07', changes:[
  'Time Off: the Users & Balances admin tab now shows each user\'s last-login date next to the ' +
  'existing Active/"No login yet" status pill. Backed by a new service-role Edge Function ' +
  '(time-off-last-logins) since auth.users\' last_sign_in_at has no RLS path reachable from a ' +
  'normal client query -- gated to real Time Off admins only (profiles.role admin/owner, or a ' +
  'time_off_admins grant), and fails soft to showing nothing if the function isn\'t deployed yet.',
]}
