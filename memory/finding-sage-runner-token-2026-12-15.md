# SAGE scheduled runs: from a human account to a single-purpose machine token (2026-12-15)

Owner ask: *"Scheduled SAGE runs sign in with an email and password stored as GitHub secrets (SAGE_RUNNER_EMAIL / SAGE_RUNNER_PASSWORD). Replace this with a server-side service credential or a scoped token that can only do what the scheduled runs need. Then rotate that account's password and remove it from GitHub."* PR: v6.165 (agent-authored; **the deploy, secrets and rotation below are the coordinator's steps — nothing here was run**).

No frontmatter on purpose (never ingested into `sage_memory_kb`).

## What it was

`scripts/sage-run.mjs` called `signInWithPassword(SAGE_RUNNER_EMAIL, SAGE_RUNNER_PASSWORD)` with the anon key, then POSTed `{messages, systemPrompt}` to `sage-chat` with that user's JWT. Every scheduled prompt — whoever saved it — ran with that ONE account's access (the account's own `profiles` row decided scope), with a client-chosen system prompt, and the account password sat in GitHub. The same JWT could also use normal chat and every write tool (`log_event`, `check_delivery_tax_rates` `save_finding`).

## What it is now

```
GitHub Action (hourly)                            sage-chat (edge function)
 scripts/sage-run.mjs                              resolveRequest()  [request-pipeline.js]
  - service role: read sage_prompts                 header x-sage-runner-token present?
  - for each due prompt:  POST { scheduledPromptId } --> yes: path must be exactly /sage-chat
      header x-sage-runner-token: $SAGE_RUNNER_TOKEN        constant-time compare to edge secret SAGE_RUNNER_TOKEN
  - service role: insert sage_prompt_runs,                   load sage_prompts row by id (service role, server side)
    update sage_prompts.last_run_at                           need schedule_enabled AND created_by_id
                                                              owner profile -> deriveScope  (missing/disabled => 403)
                                                              messages = [saved prompt_text]  (request text ignored)
                                                              system prompt = SCHEDULED_PROMPT + owner's access block
                                                              tools = TOOLS minus log_event, save_finding stripped
```

- **Credential:** one shared secret, `SAGE_RUNNER_TOKEN` (≥32 chars; shorter/missing disables the path with 503 — an empty header can never match an empty secret). Held as an **edge-function secret** and a **GitHub Actions secret** of the same name. Compared in constant time (both sides SHA-256'd to a fixed length, XOR-accumulated).
- **Identity:** the PROMPT OWNER's, not a runner account's: `sage_prompts.created_by_id` → that user's `profiles` row → the same `deriveScope` interactive requests use. Never wider than the owner. No owner (the backfilled legacy rows with `created_by_id` NULL), no profile, or a disabled/merged owner ⇒ the run is refused (403) and recorded by the runner as a failed run with that message.
- **Text:** the request carries only the prompt id. The text that runs is the saved `prompt_text`, so the token cannot be used as "run arbitrary text as SAGE", and a leaked token cannot read anything the saved prompts' owners could not already ask.
- **Capabilities:** read-only. `log_event` is not offered and is refused again at execution; `check_delivery_tax_rates` keeps working but `save_finding` is removed from its schema and dropped from the input (`tool-policy.js`). Scheduled runs pass `userId = null` to tools.
- **Path / function scope:** only `sage-chat` reads `SAGE_RUNNER_TOKEN`; no other function does. On `sage-chat`, a request carrying the header is handled as a scheduled run **or refused** — it never falls through to the user-JWT path — and the token is rejected on any sub-path (`/sage-chat/anything`). The token is not accepted for normal chat: a request without a user JWT is 401.
- **Writes:** `sage_prompt_runs` inserts and `sage_prompts.last_run_at` updates stay in the GitHub job, through the existing `SUPABASE_SERVICE_ROLE_KEY` secret. `sage-chat` writes nothing for a scheduled run (so the owner can make `sage_prompt_runs` service-role-write-only without touching the function).
- **Why a shared secret and not a signed/JWT token:** one caller, one callee, no third party to verify it, and it keeps the credential out of Supabase Auth entirely (no auth user to disable, no password, no session). A rotating signed token buys nothing a rotated shared secret does not; rotation is "generate, set in two places".
- **Why it needs `--no-verify-jwt`:** `sage-chat` is already deployed with it (CORS), so no gateway change is needed; the function does its own check. (Unverified: that the gateway forwards a request with no `Authorization`/`apikey` header to a `--no-verify-jwt` function — see checklist step 6.)

Files: `supabase/functions/sage-chat/{runner-auth,request-pipeline,tool-policy,scope}.js`, `index.ts`, `scripts/sage-run.mjs`, `.github/workflows/sage-run.yml` (workflow `name:` unchanged, so `sync-failure-watch.yml`/its test still match; hourly schedule and the `force`/`debug` dispatch inputs unchanged). Tests: `src/__tests__/dispatch-sage-runner-token-2026-12-15.test.js`.

## Operator checklist (coordinator — order matters)

1. **Generate** a token: `openssl rand -hex 32` (64 hex chars; the function refuses anything under 32). Do not paste it anywhere but steps 2–3.
2. **Set the edge secret** (Supabase project → Edge Functions → Secrets, or `supabase secrets set SAGE_RUNNER_TOKEN=<token>`).
3. **Set the GitHub secret** `SAGE_RUNNER_TOKEN` (repo → Settings → Secrets and variables → Actions) to the same value.
4. **Deploy the function FIRST:** `supabase functions deploy sage-chat --no-verify-jwt`. Until the merged client ships, an old browser tab that still sends `systemPrompt` keeps working (the server ignores it, and the default `task` mode gives it a minimal prompt).
5. **Merge the PR** (client + workflow + script). Deploy order matters in this direction: a NEW client against an OLD function would send no system prompt at all.
6. **Prove it before deleting anything:** Actions → "SAGE Scheduled Prompts" → Run workflow with `force=1`, `debug=1`. Expect `Done — N ok, 0 failed` and a new row per prompt in `sage_prompt_runs`. A prompt whose `created_by_id` is NULL (legacy backfill) or whose owner is disabled will show as a **failed** run with a 403 message — that is the design, fix by re-saving the prompt under a real owner. If every run fails with 401/503, the two secrets differ or the edge secret is unset. If the request never reaches the function (gateway 401), keep the old secrets and report it.
7. **Delete the old GitHub secrets:** `SAGE_RUNNER_EMAIL`, `SAGE_RUNNER_PASSWORD`. (`VITE_SUPABASE_ANON_KEY` is still used by other workflows — leave it.)
8. **Rotate, then disable the old runner auth user:** reset its password (or delete the user) in Supabase Auth, and set its `profiles` row's `disabled_at` — `sage-chat` now refuses a disabled profile, so even an unexpired JWT stops working. Confirm it can no longer sign in.
9. RLS: Applied live 2026-12-15 (by the owner; measured against `pg_policies`, not from this PR): `sage_prompts` has the single policy `sage_prompts_owner_or_admin` (tenant + `created_by_id = auth.uid()` OR admin/owner) plus the `sage_prompts_guard` trigger; `sage_prompt_runs` has only `sage_prompt_runs_read` (SELECT: tenant + admin/owner or prompt owner), no write grants for `authenticated`, `anon` revoked. Nothing for this PR to apply. (The earlier proposal in this PR to change `sage_prompt_runs` policies was withdrawn: it is already done.)
10. Rotating the token later = steps 1–3, then re-run step 6. The window between setting the edge secret and the GitHub secret fails closed (runs record 401, next hour recovers).

## Security dependencies of this design (verify, do not assume)

- **Scheduled-run identity is only as strong as write protection on `sage_prompts`.** The run's access is `sage_prompts.created_by_id`'s profile, and its text is `prompt_text`. If any ordinary user could INSERT/UPDATE a prompt with someone else's `created_by_id` (or edit another user's prompt), they would run text under that person's scope. This relies on EXACTLY the live state recorded in step 9 (owner-or-admin policy + the guard trigger that forces `created_by_id := auth.uid()` on insert and freezes it on update). If those policies or the trigger change, re-review this design.
- **`profiles.disabled_at` / `merged_into` must exist live** — they are what make a disabled owner's scheduled prompts and a disabled user's JWT refuse (403). `sage-chat` falls back to the base columns on Postgres `42703` so a missing column does not lock everyone out, but then disabled profiles are NOT refused. The coordinator is verifying this.

## Manual-operator facts to remember

- Scheduled runs are **read-only by design**. A prompt that told SAGE to log an event will answer without logging it.
- A scheduled run's access is the OWNER's at run time (their role and `accessible_locs` today, not when the prompt was saved). Change a user's stores and their scheduled prompts change with them.
- The system prompt for a scheduled run is the former `SYSTEM_PROMPT` constant from `scripts/sage-run.mjs`, ported verbatim to `system-prompt.js` (`SCHEDULED_PROMPT`) plus one added sentence ("Scheduled runs are READ-ONLY") and the owner's access block.
