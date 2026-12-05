# Project review notes

> This is an output structure template. Write a complete first draft from this project's contracts, code, and risks; when there is no code yet, write the acceptance and failure criteria first, and add paths once modules form. Remove this note; do not treat placeholder tables as review standards.

## Failures and the blocking bar

State in terms of business consequences what counts as failure, separating functional, data, permission, state, and artifact problems. List explicit blocking conditions and suggested handling; avoid a vague "mind the quality".

## Review scope

Check the current full diff and related consumers. List exclusion paths with reasons; do not skip request contracts or shared modules that can be verified offline because the intranet is unreachable. Detailed facts cite the project working notes.

## Module check matrix

| Module or path, with the source | Condition that must hold | Observable failure | Verification entry and evidence | What a person must decide |
|---|---|---|---|---|
| Fill from actual modules | Normal, boundary, and failure promises | Write the concrete trigger and consequence | Link the actual tests or execution steps and mark status | Write the concrete business or architecture decision |

Choose the matching entries by change impact and call relations, widen the scope when cross-module impact is found, and do not mechanically read every module every time.

## Finding format and summary

The summary reports the unresolved P0/P1/P2 counts separately and sorts items by level; with no findings, state each level is zero. Each item includes `[P1] title`, whether it blocks, file/line/commit, trigger condition, consequence, evidence and execution status, suggested fix, and handling status. Levels follow the current review standard; when the project has its own levels, state the mapping and do not lower the original bar. Separate new, pre-existing, reactivated old problems, doubts, and false positives; list fixed items separately. Style suggestions are handled by existing tools, with noise limited.

## Comment handling and re-review

Fix real problems after reproducing or verifying them; give reasons for false positives; check other affected instances of the same class. Reuse the original thread for the same problem, and do not re-report without new evidence. Re-check the original problem, the new diff, and related context, without endlessly pulling in unrelated existing changes.

Record the number of AI reviews after the PR opened and the matching versions. Runs and changes before the PR opened do not count. The round cap number is defined only in shipwright-fix, not written into this file or into AGENTS.md. The loop ends when blockers are cleared. When the cap is reached with blockers remaining, pause automatic fixing and deliver the evidence and options to the user. CI reruns and human feedback do not count as rounds. Creating a PR or switching methods does not reset the count. Requirement conflicts or important trade-offs go to the user immediately.

## Human review and version

Link this project's human review packet requirements: graded finding summary and per-item handling, key excerpts, explainer, call/data relations, actual checks, artifacts, and items to judge. The verdict is bound to the PR/commit; new commits that affect the verdict are rechecked. AI conclusions do not impersonate human approval.

## Missed findings and false positives

Confirmed incidents get a program regression; review misses or false positives get bad-change / clean-change samples to calibrate the rules and reviewers; just adding more comments is not enough.
