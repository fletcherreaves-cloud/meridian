---
name: finding-qsrsoft-mcp-token-recovery-2026-11-30
description: "The QSRSoft Native MCP Server's OAuth refresh token died (invalid_grant/'session not found') on 2026-11-17 and stayed dead for 13 days with zero monitoring to catch it -- found while scoping panel-wiring work for the MCP data, not from any alert. Recovered without needing the owner's own machine or a browser reachable from this cloud sandbox: this agent generated its own PKCE pair, had the owner complete the browser consent, manually exchanged the resulting code for a token, and re-seeded qsr_mcp_token_cache directly. This file is the runbook for next time it dies (it will -- OAuth refresh tokens are inherently fragile, and this one has already died once)."
metadata:
  type: finding
---

# QSRSoft MCP refresh token: how it died, how it was found, and the manual recovery procedure (2026-11-30)

## What happened

Scoping "wire the MCP data into real panels" (owner request, following up on a plan to close
paused QSRSoft data gaps) surfaced that `qsr_mcp_time_slice_summary`/`qsr_mcp_service_time_stats`
only had 52 rows each, covering 2 days (Nov 14–15) — not a wiring gap, a dead pull.
`qsrsoft-mcp-pull.yml` had been failing on **every scheduled run since 2026-11-17** (13
consecutive failures, GitHub's own `schedule:` trigger firing fine — this was NOT the
schedule-reliability bug class found elsewhere this same session):

```
[qsrsoft-mcp-auth] fatal error: Error: [qsrsoft-mcp-auth] refresh_token exchange failed: HTTP 400
{"error_description":"session not found","error":"invalid_grant"}
```

The refresh token rotated successfully on Nov 16 (`qsr_mcp_token_cache.updated_at`), then died on
its very next use (Nov 17) and stayed dead. Nobody caught it because, per that schema file's own
original comment, this stream was deliberately given no `stream-freshness.js` entry — reasonable
when written ("nothing reads this data yet"), but it meant the first real outage was completely
invisible. **Fixed in the same pass**: added a `STREAMS`/`PULL_REGISTRY` entry pair for it (both
files), inert on the client side until a real panel loader exists (same precedent as
`qsrSalesQtrHour`), but giving `scheduled-pull-watchdog.mjs` real, immediate coverage via direct
Supabase queries regardless.

## Why this needed a different recovery than a workflow retrigger

A dead refresh token cannot self-heal — `qsrsoft-mcp-auth.mjs` has no fallback by design ("seed
one via the interactive OAuth consent flow first"). The original connection's `client_id`
(`https://claude.ai/oauth/claude-code-client-metadata`) shows it was authorized through Claude
Code's own MCP OAuth handling in an earlier session — but this session runs in a cloud sandbox
with no browser of its own and no MCP servers configured, so `claude mcp login qsrsoft-mcp`
printed the real authorization URL but exited immediately ("this isn't an interactive terminal").
A genuine interactive terminal (`ssh -t`) wasn't available either. The owner's Mac mini (Remote
Control) couldn't be used directly — its folders weren't offered to this cloud session.

## The actual recovery procedure (worked, no owner machine needed)

The key realization: the whole flow only needs TWO things to cross the human/agent boundary — an
authorization URL (agent → human) and the resulting (failed) redirect URL (human → agent). The
token exchange itself is a plain HTTP POST this agent can make directly.

1. **Fetch the client's registered redirect URIs** (since `client_id` is a metadata-document
   URL, not a pre-registered opaque id):
   ```
   curl -s https://claude.ai/oauth/claude-code-client-metadata
   → {"redirect_uris":["http://localhost/callback","http://127.0.0.1/callback"], ...}
   ```
   Confirms a loopback redirect is allowed WITHOUT it ever needing to actually resolve — RFC 8252
   native-app convention, and the server accepted the `claude mcp login` process's own
   arbitrary-port `http://localhost:NNNNN/callback` the same way, so port/host specifics don't
   need to match anything pre-registered.
2. **Generate a fresh PKCE pair + state locally** (`crypto.randomBytes(32).toString('base64url')`
   for the verifier, `sha256` + `base64url` for the challenge) — don't rely on `claude mcp
   login`'s own verifier, since that process exits before printing it.
3. **Build the authorization URL by hand** and send it to the owner:
   ```
   https://mcp.myqsrsoft.com/auth/oauth2/authorize?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclaude-code-client-metadata&code_challenge=<challenge>&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%2Fcallback&state=<state>&scope=omni%3Aquery+offline_access&prompt=consent&resource=https%3A%2F%2Fmcp.myqsrsoft.com%2F
   ```
4. **Owner opens it, logs into QSRSoft, approves the "Connect Claude Code?" consent screen.**
   The browser then tries to redirect to the (unreachable) loopback address and shows
   `ERR_CONNECTION_REFUSED` — expected and harmless. The owner copies the full URL from the
   address bar at that failed page (not the page body, which carries nothing) and sends it back.
5. **Extract `code` from the returned URL, verify `state` matches**, then exchange directly:
   ```
   POST https://mcp.myqsrsoft.com/auth/oauth2/token
   grant_type=authorization_code&code=<code>&redirect_uri=http://localhost/callback&
   client_id=https://claude.ai/oauth/claude-code-client-metadata&code_verifier=<verifier>
   ```
   Returns `{access_token, refresh_token, expires_in, ...}`. Note the redirect_uri sent back
   browser-side was `127.0.0.1`, not the `localhost` originally requested — the server accepted
   the token exchange with the ORIGINAL `localhost` value regardless (it treats loopback
   variants as equivalent, matching the metadata document listing both).
6. **Persist `refresh_token` to `qsr_mcp_token_cache` IMMEDIATELY** (same critical-ordering rule
   `qsrsoft-mcp-auth.mjs`'s own header already states — never let a fresh token exist only
   in-memory):
   ```js
   await supabase.from('qsr_mcp_token_cache').upsert({
     id: 'qsrsoft_mcp', refresh_token, client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
     updated_at: new Date().toISOString(),
   });
   ```
7. **Verify end-to-end**, not just "the upsert succeeded": manually `workflow_dispatch` the real
   pull and confirm it reports success, confirm `qsr_mcp_token_cache.updated_at` advanced again
   (proving the NEW token rotated, not just that the old one got overwritten), and confirm real
   rows landed with a fresh `dt`.

Measured outcome: both MCP tables went from 52 rows / max `dt` 2026-11-15 to 160 rows / max `dt`
2026-11-29 in one successful run.

## Standing notes for next time

- **This will die again.** OAuth refresh-token rotation is inherently fragile — one failed
  persist, one QSRSoft-side session-timeout policy, and the chain breaks with no graceful
  degradation. The procedure above is the full fix, start to finish, and needs nothing from the
  owner beyond one link-click-copy round-trip.
- **The watchdog retrigger won't fix THIS failure mode.** `scheduled-pull-watchdog.mjs` will now
  detect a stale `qsrMcp` entry and retrigger the workflow — but a dead refresh token makes the
  retrigger fail too, and it correctly escalates to a "needs a human look" issue after one retry
  rather than looping forever. That issue is the signal to run this procedure again, not to debug
  the workflow itself.
- **Reading `qsr_mcp_token_cache.refresh_token` back out is blocked by design** (this session's
  own write-guard refused a read that would have displayed the live secret value) — verify
  rotation via `updated_at` only, never by printing the token.
- **QSRSoft's own admin-control surface for this connection** (found 2026-12-01, owner pasted
  the real support article — "CoachQ and External AI Agents"): **My Profile → EXTERNAL AI
  AGENTS** in MyQSRSoft lists every connected AI agent and lets the OWNER kill one directly from
  there ("Each connection listed can be expanded... includes a 'disconnect' button"). Separately,
  an **admin** can force-kill any user's connection org-wide by toggling that user's "External AI
  Agent Access" permission off — this is the real emergency-revoke lever if the manual PKCE
  recovery procedure above is ever being abused or needs to be shut off fast, and it doesn't
  require finding/rotating anything in Supabase. **Not yet confirmed**: whether this specific
  connection (`client_id: https://claude.ai/oauth/claude-code-client-metadata`, authorized once
  via the manual PKCE flow, not through this literal UI) actually shows up in that My-Profile
  list — the owner was shown a screenshot of that panel reading "No AI agents are connected yet"
  for a different context, so this is worth the owner checking directly rather than assumed
  either way. The sanctioned data scope per that same article ("Daily sales, Quarter-hour sales,
  Transaction counts, Service times") matches exactly what the two pulled report types
  (Time Slice Summary, Service Time Statistics) already cover — confirms nothing in-scope is
  being left unpulled.
- **Confirmed again 2026-12-01 against the full, canonical "Using MCP with MyQSRSoft" support
  article (owner pasted the complete article text this time, not a paraphrase) — no new gap, no
  action needed.** Restates the same two facts above in the vendor's own words, settling them
  from a primary source rather than a secondhand screenshot: *"Currently available data is daily
  sales, quarter-hour sales, transaction counts and service times"* (still an exact match to our
  two pulled report types), and *"This is set user by user, not for the whole organization"*
  (confirms the admin kill-switch above is per-user, as already documented). Two new details
  this pass, both informational only: the connection requires an org-level **MyQSRSoft Premium
  subscription** (already met — the pull already works), and the article's own disclaimer that
  *"the agent gets raw data only... its calculations and summaries come from the agent, not
  MyQSRSoft"* — QSRSoft explicitly disclaims the accuracy of anything an agent computes from this
  feed, consistent with how Meridian already treats it (raw rows in, our own math on top, never
  trusted as a pre-computed source). The article's own example prompt — *"Create a spreadsheet to
  track OEPE and R2P at each of my stores from MyQSRSoft"* — confirms OEPE/R2P are exactly the
  kind of query this feed is meant to serve, matching what PR #2088 already wired (oepe/kvst/r2p
  metric chains off the MCP tables). **Still not re-confirmed**: whether this specific connection
  shows up in the owner's own My-Profile list — not re-checked this pass, same open item as above.
