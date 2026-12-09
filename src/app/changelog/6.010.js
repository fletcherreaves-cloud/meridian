// @ts-nocheck
export default {version:'6.010', date:'2026-12-09', changes:[
  'Invite emails now actually differentiate by audience, live: Time Off-only invitees get a ' +
  'Time-Off-branded subject/body with no app data mentioned; full-access invitees keep the ' +
  'Meridian wording plus a one-line Time Off mention. The custom Auth Send-Email hook from ' +
  'earlier today is now live and verified -- the real bug (a secret-format mismatch, not a ' +
  'corrupted write) was found and fixed with zero further live-auth risk before re-enabling it. ' +
  'See memory/finding-auth-send-email-hook-2026-12-09.md for the full story.',
]}
