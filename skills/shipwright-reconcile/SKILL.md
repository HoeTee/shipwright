---
name: shipwright-reconcile
description: "Reconcile plans/: recheck DONE, look into BLOCKED, refresh stale plans. Use for: the start of a new session, after merges. Do not use for: finding new problems, which is audit."
---

# shipwright-reconcile

When to use: at the start of a new session, or after a batch of changes merged, first check whether `plans/` still holds.
When not to use: finding new problems uses shipwright-audit. This skill does not delete plan files.

When `plans/` is used for something else, the directory is `advisor-plans/`. Numbers only increase.

## Procedure

1. Read `plans/README.md` and every plan. List statuses with `scripts/reconcile_plans.py`. BLOCKED and IN PROGRESS are flagged as needing attention.
2. Handle them per `references/reconcile.md`:
   - DONE: spot-check only cheap done criteria on the current HEAD. If they hold, mark rechecked in the index.
   - BLOCKED: read the reason and check in the code whether the obstacle is still there. If the approach fundamentally changed, take a new number; if it is just a refresh, edit the original file. If it will not be done, mark REJECTED with a one-line reason.
   - IN PROGRESS and stale: tell the user the executor may have stopped midway. If there is a worktree, go look.
   - TODO: run the drift check. If it drifted, first confirm the problem still exists, then update the Current state excerpt and `Planned at`. If the problem is gone, mark REJECTED with the reason fixed independently.
3. Excerpts must come from code you opened yourself; do not copy line numbers from subagent reports.
4. Trend metrics (lines, review rounds, P0/P1/P2, rework after merge) are appended to the Run record when there are new facts. They are only trends and do not say how much the skill saved. The AI review cap is still defined only by shipwright-fix; this does not change that number.

## Stop

Report four things: which DONE items were rechecked, which plans were refreshed, which were REJECTED, and which can be executed now. Write no new implementation, and open no PR.

## Handoff

The next plan to execute goes to shipwright-build. The index format follows `../shipwright-plan/references/index.md`.
