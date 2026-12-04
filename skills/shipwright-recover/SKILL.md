---
name: shipwright-recover
description: "Read runtime logs to triage the cause, recommend rollback or fix, open a new fix PR. Use for: logs or an outage arrive. Do not use for: normal releases, which is deploy."
---

# shipwright-recover

When to use: runtime logs or an outage arrive after a merge.
When not to use: normal releases use shipwright-deploy. Rollback is not a prerequisite for a fix.

## Procedure

1. First read the material the user can export. Do not assume the repo's latest commit is the version running. Do not refuse to start because the intranet is unreachable.
2. Per `references/triage.md`, split causes into proven facts and inferences to verify: code, config, dependencies, environment, or an old service not yet updated. When missing information would change the response, ask all necessary items at once.
3. Give actionable recommendations; do not just toss the choice back to the user.
   - Key business keeps failing and there is a known-good, compatible old version: recommend restoring the running version while fixing on a development branch.
   - Impact is limited and running on does not widen the damage: keep the current deployment and fix on a development branch.
   - The old version has the same problem, data is incompatible, or the root cause is not in the current code: do not roll back blindly.
   - The running version or impact is still unclear: state that evidence is insufficient. If it may still be spreading, first recommend how to limit the impact.
4. Recovery follows the confirmed deployment method and grant. When the intranet is unreachable, the operator runs it and reports back. Without a report back, do not write it as recovered. Switching to an old version does not automatically fix data already written wrong, and a repo revert does not automatically update an independent deployment.
5. When the original PR is merged, open a new fix PR. Rework not yet merged still updates the original PR. When it reproduces, keep a failing case first. When it does not, write the basis and the steps pending re-verification; do not invent passes or failures.
6. At the end of the same file, program regressions and reviewer evals are split into two kinds. Reviewer eval questions and scores belong to shipwright-eval; only the distinction is kept here, so you do not just add one more sentence to the docs every time.

## Stop

When the new fix enters shipwright-build or shipwright-fix, this skill stops at the recommendation, grant, and evidence. Closing needs a record that the original problem was verified solved by matching evidence. Pending acceptance cannot be written as closed.

## Handoff

The new PR goes through shipwright-ship, shipwright-signoff, and shipwright-land. After the target environment re-verifies the original problem, return to shipwright-deploy's acceptance record.
