---
name: shipwright-fix
description: "Review-fix loop that dispatches a reviewer subagent. Before the PR, runs and edits are not counted; after the PR opens, every AI review counts and never resets; the cap is default 3, written only in this skill, and you may change it verbally for this run; past the cap, do a bounded retrospective. Use for: after review reports blockers. Do not use for: when you only want a report."
---

# shipwright-fix

When to use: shipwright-review reported blockers, and the grant allows code changes.
When not to use: the user only wants a report. This skill does not merge.

The review cap is written only here. Default 3. It counts from when the PR opens and never resets. Switching method, resuming a session, or reopening a PR for the same task does not reset it. Runs and edits before the PR opens are Pre-PR iterations, not AI reviews. You may change this run's cap with one sentence, and the script writes the new cap into the denominator. Do not write the cap into `AGENTS.md`.

## Procedure

1. With a plan, maintain its Run record using `scripts/review_count.py`: before the PR use `--bump-iteration`, after it opens use `--bump-review`, and for a verbal override add `--cap N`. A local no-plan fix records pre-PR iterations in its execution brief instead; it does not create a plan just for this counter. If a PR needs a persistent count, use an already authorized record and preserve the count. At the cap, do not start another automatic rework.
2. CI reruns, network retries, duplicate events on the same version, and human comments do not add to the count.
3. Before fixing, check that the working tree is the version under review. When reviewing a PR, make an isolated worktree from that PR's head; do not touch the user's original workspace. Full steps in `references/loop.md`. The count and cap are written only in this skill; loop.md writes no numbers.
4. Check the shared root cause and callers first, then make the smallest complete change. Principle fix-root-causes (`../../references/principles/fix-root-causes.md`): see principles (`../../references/principles/README.md`). When two fixes rest on the same premise and fail the same check, write the premise down and make one observation that can tell true from false, principle attack-the-premise (`../../references/principles/attack-the-premise.md`). This does not add review allowance.
5. Which evidence goes stale and what must be rerun: see `references/stale-evidence.md`. Commands that did not run cannot go into Verification evidence.
6. Dispatch an independent reviewer to re-review the new SHA. The reviewer is read-only and cannot be whoever wrote this fix. Open the diff, test assertions, and evidence files; do not just read the worker's summary. One verdict covers one SHA.
7. Accept one plan execution with `references/verdict.md`: rerun the done criteria, check scope, read the full diff, read the new tests. The verdict is APPROVE, REVISE, or BLOCK. REVISE at most two rounds, then BLOCK. These two rounds are pre-PR execution edits, recorded in Pre-PR iterations, not the AI review cap above.
8. For the pre-commit section of the domain tags, still read shipwright-bugs, shipwright-security, shipwright-test, shipwright-structure, shipwright-perf, and shipwright-lean.

## Stop

Bind the latest candidate and checks to the evidence record in `../../references/delivery.md`. No blockers and required checks pass: hand off to shipwright-signoff. Do not ask a human to approve the merge here.

Cap reached with blockers left: stop automatic rework. Write one bounded retrospective: why it did not converge, what was tried, alternative approaches, impact, and a verification plan. The retrospective itself is not a new review and does not authorize a fourth review. On requirement conflicts or anything beyond the grant, hand it to the user at once; do not wait for the cap.

At the cap with blockers left, return the final HTML report and the issue's statechart together. Follow the delivery instructions in `references/loop.md`.

## Handoff

Hand the new candidate SHA, evidence directory, and the number of unresolved P0/P1/P2 to the next step. Trend metrics only go in the run record; do not interpret them as how much the skill saved.
