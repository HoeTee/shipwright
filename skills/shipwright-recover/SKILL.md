---
name: shipwright-recover
description: "Read runtime logs to triage the cause, recommend rollback or fix, open a new fix PR. Use for: logs or an outage arrive. Do not use for: normal releases, which is deploy."
---

# shipwright-recover

When to use: runtime logs or an outage arrive after a merge.
When not to use: normal releases use shipwright-deploy. Rollback is not a prerequisite for a fix.

## Procedure (Platform-Adaptive Containment & 4-Step Recovery Loop)

### When Post-merge Live QA fails on a newly shipped release (Stage 3 Auto-Revert / Containment)

- **Forge with PR workflow**: automatically branch from trunk, run `git revert <bad-sha>`, push the revert branch, and open a **Revert PR** with masked failing screenshots, client console errors, and server error logs attached.
- **Local-only / direct deploy (no PR workflow)**: automatically switch the target back to the last verified artifact/tag (or prepare a local revert commit and halt rollout) and mark the release **`FAILED/CONTAINED`**.

### When an existing bug or runtime log arrives (4-Step Recovery Loop)

1. **Reproduce on real surface first**: read the exported runtime logs and never assume the repo's latest commit is what is running (never refuse to start because an intranet is unreachable). Reproduce on the real surface via `verify-<app>` or a minimal repro command and capture failing evidence before touching code; never guess.
2. **Triage containment vs direct fix**: per `references/triage.md`, split causes into proven facts and inferences (code, config, dependencies, environment, or stale deployment).
   - If a fresh release broke core flows and a known-good compatible version exists: contain/revert immediately (Revert PR or local rollback) while preparing the forward fix on a development branch.
   - If impact is limited or the bug is pre-existing (or data is incompatible with rollback): keep the current deployment running and branch directly to fix.
   - If the running version or impact is unclear: state that evidence is insufficient and recommend immediate blast-radius containment first.
3. **Vertical-slice TDD fix**: write 1 minimal failing regression test (confirming it fails before the fix), apply the smallest fix, pass diff-scoped tiered verification gates (`../shipwright-flow/SKILL.md`), and re-verify on the real `verify-<app>` surface (keeping holdout QA specs read-only).
4. **Autonomous delivery**: under the Autonomous Remote Push & CI Policy (`../../references/process.md`), auto-push the fix branch and open a verified draft Fix PR (when a forge is bound; or update the unmerged PR if rework is pre-merge) carrying both **before-failure** and **after-pass** evidence for human sign-off. When local-only, record `remote/forge unconfigured` and deliver the verified local commit and before/after evidence. When the intranet is unreachable, give the operator exact recovery commands and wait for verification before marking recovered. Switching versions does not fix corrupted data, and a repo revert does not automatically redeploy an independent target.
5. Keep program regressions and reviewer evals separate at the end of `references/triage.md`. Reviewer eval questions and scores belong to shipwright-eval; encode recurring failure classes structurally via `../shipwright-prevent/SKILL.md` instead of adding prose reminders.

## Stop

When the new fix enters shipwright-build or shipwright-fix, this skill stops at the recommendation, grant, and evidence. Closing needs a record that the original problem was verified solved by matching evidence. Pending acceptance cannot be written as closed.

## Handoff

The new PR goes through shipwright-ship, shipwright-signoff, and shipwright-land. After the target environment re-verifies the original problem, return to shipwright-deploy's acceptance record.
