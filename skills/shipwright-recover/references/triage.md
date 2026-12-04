## Runtime logs

Prefer the material the user can export, which may be only logs. Locate using the actual running version, config references, failing entry / time, and impact scope; do not assume the latest repo commit is the running version, and do not require unobtainable intranet access before starting the investigation.

First separate possible causes such as code, config, dependencies, environment, or an old service not yet updated; for each, give proven facts and inferences to verify. When missing information would change the response, ask the necessary items at once, e.g. whether all key business fails, whether wrong results keep being produced, whether an old version is known to work. Do not declare a root cause from an error name alone.

## Restore or keep the deployment

| Checkable situation | Recommendation |
|---|---|
| Key business keeps failing or impact keeps growing, and a known-good, compatible old version exists | Recommend restoring the running version and verifying it works, while continuing the fix on a development branch |
| Impact is contained, the rest works, and running on does not widen the damage | Keep the current deployment, fix on a development branch, deliver after verification in a new PR |
| The old version has the same problem, data / config is incompatible, or the root cause is not in the current code | Do not roll back blindly; handle the matching cause, and pause or isolate the affected path when needed |
| The running version, impact, or candidate old version is unclear | State that evidence is insufficient and ask for the minimum necessary information; if impact may keep growing, first propose how to limit it |

Give the user a recommendation they can judge: facts / inferences, impact, the recommended choice and reasons, candidate versions, compatibility basis, execution steps, and verification. When the user does not know operations, the agent must still make a technical recommendation; it cannot just leave the decision to the user.

Keeping the current deployment and fixing means fixing on a development branch, not changing running code directly without review. Rolling back the target environment is not the same as fixing the wrong code; a repo revert does not automatically update an independent deployment either. Data already written wrong needs separate recovery; do not promise that switching to an old version recovers data automatically.

Actual recovery follows the confirmed deployment method and grant. When the intranet is unreachable, the operator runs it and reports back; the agent does not claim recovery is done. Insufficient logs cannot automatically trigger remote recovery or guesses about a usable old version.

## Next fix

Real runtime problem → log and version check → root-cause investigation and response recommendation → fix on a development branch → local verification → new fix PR → CI, AI, and human review → merge and delivery → the target environment re-verifies the original problem.

When the original PR is merged, create a new fix PR; rework not yet merged still updates the original PR. Reuse existing project conventions, tools, and config; do not rebuild the whole flow.

When it reproduces, save a failing case first and check it after the fix; when it does not, state the basis and the steps pending re-verification, and never fake failure / pass evidence. When the cause is only environment or config, handle the actual cause; do not force changes to unrelated code just to go through a PR.

The basis for closing is that the user's goal and the original problem were verified solved by matching evidence. While target acceptance the user asked for is still pending, keep the waiting state and list the version, acceptance steps, and results needed back; accurately recording "pending acceptance" is not closing, and a green status on the external network cannot claim the intranet root cause is gone.

## Two learning targets

- Program regressions: confirm behavior, state, and artifacts with failing inputs, response fixtures, or business samples.
- Code reviewer evals: use confirmed bad changes and clean changes to check real findings, misses, false positives, duplicate comments, and harmful suggestions. Re-evaluate when reviewer rules, prompts, tools, or models change.

First choose whether code, tests, static rules, project docs, or review instructions should solve it. Do not just add one more sentence to the Markdown each time.

Record, as the project needs, human effort, AI review rounds, valid / false-positive / duplicate comments, recurrences of the same class, post-merge failures, and reverts. Saving human review time while increasing troubleshooting is not an improvement. Report completion rate, semantic accuracy, and reviewer effectiveness separately.
