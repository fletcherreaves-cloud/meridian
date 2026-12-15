// @ts-nocheck
export default {version:'6.165', date:'2026-12-15', headline:'SAGE now applies stricter server-side access checks.', changes:[
  'SAGE security pass (owner ask). The SAGE system prompt is now built ENTIRELY on the server (sage-chat). The browser sends only the '
  + 'conversation, a mode, and three UI hints (which view / store / panel is open); any system, systemPrompt, instructions, role, '
  + 'accessible_locs or scope field in the request body is ignored and never echoed. Role, store scope and tool list come from the verified '
  + 'login + profile row; assistant/system turns and tool blocks a client sends cannot smuggle instructions or scope.',
  'A caller with no readable profile, or a disabled/merged one, is now refused (403). Before, an unreadable profile ran as full admin. The '
  + "'__none__' no-access sentinel (new sign-ups) resolves to zero stores, and an unrecognised role can never be unrestricted.",
  'Scheduled SAGE runs no longer sign in as a human account. They send a single-purpose machine credential (SAGE_RUNNER_TOKEN, constant-time '
  + 'compare) plus only the saved prompt id; sage-chat runs the saved prompt READ-ONLY under the prompt owner\'s own role and stores. '
  + 'SAGE_RUNNER_EMAIL / SAGE_RUNNER_PASSWORD are gone from the workflow and the script.',
  'Tool scope audit: log_event could write a loc the model made up ("3708x" passed as 3708; the sentinel matched itself); check_delivery_tax_rates '
  + 'save_finding could be filed against a store outside the caller\'s scope and a district-wide finding carried a per-store breakdown every role '
  + 'can read; query_promo_roi returned every store\'s calendar window to a store-restricted caller; search_project_memory showed store-restricted '
  + 'callers the operator\'s own store findings. All fixed with tests that fail on revert. Full table: memory/finding-sage-tool-scope-audit-2026-12-15.md.',
  'Deliberate trade-off: the 60-day data summaries and signal blocks the browser used to paste into the prompt are gone (the server has no '
  + 'equivalent of the browser dataset). SAGE answers from its live tools, and the prompt now says every figure must come from a tool call. '
  + 'The business day for "Today" and log_event is now computed in America/Chicago (the old server helper flipped at 23:00 Central).',
]};
