# Time Off email recipients: setting + one-recipient test plan (2026-12-19)

STATUS: LIVE since 2026-12-30 (real recipients on). See feature-timeoff-work-email-2026-12-30.md. The text below is the original plan.

## The setting (Edge Function secrets, read on every request)
| secret | values | default |
|---|---|---|
| TIMEOFF_EMAIL_MODE | `owner_only` or `recipient` (anything else = owner_only) | owner_only |
| TIMEOFF_EMAIL_OWNER | owner address for owner_only | the old constant |
| TIMEOFF_EMAIL_ALLOWLIST | comma list; in recipient mode only these are mailed | none (no restriction) |
| TIMEOFF_EMAIL_APPROVER | `off` keeps "New time off request to review" in-app only | on |

Events that email: new request to the first approver (audience approver), approved / denied / reopened to the requester, and
announcements to each targeted person. In recipient mode each person gets one message to their own `profiles.email`; the per-user
Email toggle still applies; no valid address means skipped, never redirected to the owner.

## One-throwaway-recipient test (owner + Dax, morning)
Pre-reqs: owner go to deploy; a throwaway mailbox T the owner controls; a throwaway profile P with email T (create then delete).
1. Baseline, before deploy: submit a request as P; confirm owner inbox gets 1 email, T gets none (v8 behaviour).
2. Deploy `supabase functions deploy send-push` (owner go). Secrets unset: repeat step 1; expect identical result (owner only).
3. `supabase secrets set TIMEOFF_EMAIL_MODE=recipient TIMEOFF_EMAIL_ALLOWLIST=<T>`.
4. As P submit a request routed to P2 (a second throwaway approver, address on the allowlist) or, simpler, have the owner decide
   P's request: expect exactly one email, to T, subject "Time off request approved"; owner inbox gets none.
5. Response JSON check (devtools or curl): `emailMode:"recipient"`, `emailsSent:1`, `emailSkipped` all zero.
6. Negative checks: a request by a real employee with the allowlist still set must send nothing (`emailSkipped.notAllowlisted` = 1);
   toggle P's Email preference off and decide again: nothing sent; set TIMEOFF_EMAIL_APPROVER=off and submit: no approver email.
7. Cleanup: delete P/P2 and their requests/notifications; leave MODE=owner_only (`supabase secrets set TIMEOFF_EMAIL_MODE=owner_only`)
   until the owner decides who goes live, then unset the allowlist.
Rollback at any point: set TIMEOFF_EMAIL_MODE=owner_only (no redeploy needed) or redeploy v8's source.
Pass bar: step 4 sends exactly 1 email to T and 0 to anyone else; step 6 sends 0.
