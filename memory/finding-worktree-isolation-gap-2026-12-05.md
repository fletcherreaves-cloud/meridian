---
name: finding-worktree-isolation-gap-2026-12-05
description: Two stations (Sable, Dax) dispatched without worktree isolation shared the coordinating session's own working directory and `.git`, repeatedly switching its branch out from under the coordinator mid-task. No work was lost, but it was a real operational gap, not a close call. Standing rule going forward -- in this memory file and in CLAUDE.md -- every dispatched station gets its own worktree.
metadata:
  type: finding
---

# Worktree isolation gap for dispatched stations (2026-12-05)

## What happened

Two stations dispatched the same session (Sable — visual regression harness; Dax — Scanner
Pulse) were launched without `isolation: "worktree"`. Both ran in the exact same filesystem
directory and `.git` as the coordinating ("Mise") session — `/home/user/meridian` — instead of
an isolated copy. Observed, repeatedly, over the course of ~45 minutes:

- A stray Playwright probe script (`._probe_tmp.mjs`, then `._probe2.mjs` through `._probe5.mjs`)
  appearing as untracked files in the shared directory — scratch scripts from whichever station
  was mid-investigation at the time.
- The shared directory's checked-out branch changing out from under the coordinator without
  warning — first to `claude/dax-scanner-push-33139`, later to `claude/sable-visual-regression-113a39`
  — each time because that station ran `git checkout -b <its-own-branch>` in what it reasonably
  believed was its own private clone.
- The Stop hook firing repeatedly on "uncommitted changes" that were not the coordinator's to
  commit — another station's half-finished work sitting in the shared tree.

## Why this is a real gap, not just noise

Nothing was lost this time, but the mechanism is dangerous: the Agent tool's default (no
`isolation` argument) hands a dispatched agent the *coordinator's own* working directory and
`.git`, not a copy. Any dispatched agent doing its own `git checkout`/`git reset`/branch
operations in that mode operates on the coordinator's real repo state. A less careful dispatch —
or one that ran `git checkout .`/`git clean -f`/a hard reset — could have discarded real,
uncommitted coordinator work with no recovery path. The only reason this session came out clean
is that the coordinator noticed the branch had changed, recognized the files as another station's
in-progress work, and deliberately left them alone rather than committing or discarding them.

## The fix — standing rule, going forward

**Every dispatched station that will write files, run git commands, or otherwise touch the
working tree gets `isolation: "worktree"` on its `Agent` call.** No exceptions for "it's probably
quick" or "it's just a small task" — the entire failure mode here came from two tasks that looked
small at dispatch time. A read-only investigation station (pure research, no file writes) is the
only category that can reasonably skip it, and even then the coordinator should verify after the
fact that nothing was written.

This is now also recorded as a house rule on the Pass's Guardrails tab, so it survives beyond this
one memory file.

## What this does NOT change

The existing pattern of the coordinator itself using short-lived worktrees under the scratchpad
directory (`git worktree add /tmp/.../scratchpad/<name>-wt ...`) to resolve a dispatched PR's merge
conflicts is unaffected and remains correct — that is the coordinator isolating *its own* conflict-
resolution work from the main checkout, which is the same principle applied in the other direction.
