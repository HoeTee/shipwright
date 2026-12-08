# PR review and re-review

Starting this flow by default includes local fixes, verification, and re-review of confirmed defects within this scope, including when the user only says "do a code review". When explicitly read-only, report-only, or plan-only, do not change anything. First read the rules and pin the baseline and reviewed version per Scope (`scope.md`), then look at the diff. Load only the platform material actually used: GitHub (`platforms/github.md`), Gitee (`platforms/gitee.md`), or Git (`platforms/git.md`).

## AI phase and the final human check

The AI phase runs review → fix → verify → re-review continuously, without asking for human approval per item or per round. The main agent verifies and fixes problems within this scope; the independent review role reads a pinned version only, and reviews the new version after fixes. Only after required checks pass and blockers are cleared is the final human check requested.

Before fixing, check that the working tree, task branch, and content match the pinned reviewed version. When reviewing a PR, if the current HEAD, branch, or extra changes do not match, prepare an isolated worktree or candidate copy from the pinned PR head; do not fix directly on another branch, and do not switch, reset, or overwrite the user's original workspace. For an uncommitted local candidate, first record a snapshot of the in-scope staged, unstaged, and new files, change only this scope, and keep unrelated changes. When the candidate has changed, recheck the version and diff; post-fix verification and re-review bind to the new candidate.

Requirement trade-offs that existing contracts cannot decide, changes beyond the task, or missing operation permissions are listed as concrete questions; do not widen the scope yourself. Commits, pushes, platform comments, and merges still need the matching grant; default local fixes do not mean these operations are allowed. Without remote write grants, deliver the local fixes and evidence and mark the remote state; do not treat the old PR's checks as evidence for the new version.

Good: after finding a boundary error in a parsing function, the main agent fixes the root cause, runs related checks, and sends it for independent re-review; after it passes, the final human review material is submitted once.
Good: the current workspace is on branch B with the user's uncommitted content, and the review target is PR A; prepare an isolated worktree from A's pinned head for fixing, and B's existing content stays as is.
Bad: waiting for human approval to fix each confirmable defect found, or changing the same reviewed snapshot while independently reviewing it.

## First review

Use the independent review method (`methods/adversarial-review.md`) to check correctness, security, actual load, effective tests, performance, and necessary complexity, keeping the settled rules, version, and scope. When shared boundaries change, add the change impact check (`methods/blast-radius.md`). No fixed number or brand of review models is required.

1. Read the full diff, PR intent, related contracts, and normal and failure paths. Follow callers and consumers to check impact. When sensitive boundaries are found, deepen the matching review.
2. Run the applicable known checks by risk, or read existing results. The verification method (`verification.md`) is used to check scope, status, and evidence.
3. Verify every finding. Record P0/P1/P2, whether it blocks, location, trigger condition, actual consequence, and verification basis per finding severity (`human-review.md`). Separate new problems, existing problems activated by the change, unrelated existing problems, and doubts awaiting verification.
4. First report the unresolved count per level and key impacts, sort items by level, and list handled items separately. When nothing needs fixing, say so directly. Style issues stay with the existing automated checks.

## PR, CI, and threads

- Record the PR, current head, target baseline, and the commit CI actually verified. The platform may test a simulated merge result; go by how it relates to this PR. A green result on an old version cannot prove the new version is verified.
- Read required checks, failed steps, logs, inline comments, and thread state. Even when a thread is marked resolved, check the fix evidence.
- When the local candidate differs from the remote PR, list the coverage of local checks and remote CI separately. Missing, skipped, timed-out, or rule-failing checks keep their actual state.
- Writing comments, recording the user's verdict, or pushing fix commits happens only when the matching operation is authorized. State the source of technical comments and of actual human verdicts.

## Re-review after fixes

The main agent first verifies findings, fixes the confirmed problems within this scope, or explains with evidence why they do not apply, following the minimal complete fix requirements in the section below. The full flow keeps the existing fix grant; when explicitly read-only, only record suggestions. Look for problems of the same class within this impact scope, and reuse the original threads.

Re-review first compares the last reviewed commit with the new commit, then checks the original findings, related call chains, and rerun results. When the baseline or scope changes, go back to the full diff. Without new evidence, do not re-report handled items.

The count and cap for AI reviews are defined only in shipwright-fix. Runs and changes before the PR opens are recorded as Pre-PR iterations and are not AI reviews. Counting starts only after the PR opens and is never reset. The loop ends when there are no blockers. Network retries, CI reruns, repeated events on the same version, and human feedback do not add one. Switching methods, resuming a session, or reopening a PR for the same task does not reset it. When the cap is reached with blockers remaining, stop automatic fixing, do a bounded retrospective, and keep the original count. An extra round needs an explicit plan and grant.

## Repeated fixes still failing

When two or more fixes rest on the same premise and still fail the same check, write the premise down and verify it directly before the next change. Locate the cause with observations that can tell whether the premise is true; if the premise is refuted, adjust the root-cause judgment; if it holds, keep chasing the unresolved cause. Record attempts, observations, and conclusions; do not keep patching by turning parameters up again.

For example, when raising the timeout twice still gives no result, first check whether the job really started, who consumes it, and which step it is stuck on. Checking the premise does not add review allowance. When the cap is already reached, only do a bounded retrospective and report; do not use the investigation to open another fix round.

## Human review

After required technical checks and blocker handling are done, prepare the human review material (`human-review.md`) for the current PR and commit, and a human makes the final check of behavior, key code, evidence, and remaining risks. Whenever updating a non-local (remote) repository, proactively ask the user to confirm whether to merge before merging the PR or pushing a merge to the remote target branch. The human check does not carry the AI phase's per-item fix approvals. Pass, requested changes, and hold are all recorded explicitly; on requested changes, return to the AI phase, keeping the original round cap. When required checks, human approval, or key evidence are missing, list what is missing. When commit changes affect the verdict, recheck the related parts and platform rules.

## Minimal complete fix

Local fixes in the full flow, or separately approved fixes, use this section; when explicitly read-only, only give suggestions. First look for the shared root cause and related callers, then choose the smallest change that solves the problem completely.

- Prefer reusing the repo's existing implementation; next consider standard library or platform capabilities and existing dependencies. Follow existing component and interface conventions; do not add a new dependency for a few lines of code.
- Check the callers, tests, fixtures, config, exports, and resource entry points this change affects, and complete the related changes at once. Without a real need, do not add abstractions, wrappers, options, or future extensions.
- When moving, merging, or deleting code, keep the needed validation, error handling, security, and accessibility requirements. A shorter diff is no reason for an incomplete fix or weaker verification.
- For new or changed risky logic, add targeted checks that can observe behavior errors, and run the project's established required verification. One small test is not the ceiling of existing checks; low-impact text does not mechanically get unit tests.
- When a limit really must stay, record the concrete limit and the recheck condition. A comment is not an exemption from security or data constraints.

Good: the error comes from a shared parsing function; fix that function and check the callers and related checks.
Bad: patching several callers separately while missing the shared root cause, or deleting error handling and failure assertions to shrink the diff.
