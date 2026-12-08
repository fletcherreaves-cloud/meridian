// @ts-nocheck
export default {version:'6.006', date:'2026-12-09', changes:[
  'Bulk Import: "Send in waves" now distinguishes a row that was already emailed from one that ' +
  'never was, across a reload -- previously `consumed_at` (set only by a real first sign-in) was ' +
  'the only signal, so a reload between two waves of a real batch could make an already-invited ' +
  'person look un-sent, risking an accidental duplicate invite email. A new `invited_at` column ' +
  'is set the instant a send succeeds and shown as "Invited Xh ago — resend?" so re-sending to ' +
  'someone is a deliberate choice.',
  'Raised Supabase Auth\'s `rate_limit_otp` (sign-in-link requests) from the default 30/hour to ' +
  '150/hour, alongside the earlier `rate_limit_email_sent` raise to 100/hour, so a real multi-wave ' +
  'onboarding batch (hundreds of employees across ~27 stores, eventually) doesn\'t get silently ' +
  'throttled mid-send.',
]}
