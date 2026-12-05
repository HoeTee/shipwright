The count and cap are defined only in shipwright-fix (`../SKILL.md`). This file writes no numbers and does not define where counting starts. Runs and edits before the PR opens are Pre-PR iterations, not AI reviews. CI reruns, network retries, duplicate events on the same version, and human comments do not add one.

## AI phase

The AI phase runs review → fix → verify → re-review continuously, without asking for human approval per item or per round. The main agent verifies and fixes problems within this scope; the independent reviewer role reads only the pinned version, and after a fix reviews the new version. Ask for the human final check only after required checks pass and blockers are cleared.

Before fixing, check that the working tree, task branch, and content match the pinned version under review. When reviewing a PR and the current HEAD, branch, or extra changes do not match, prepare an isolated worktree or candidate copy from the pinned PR head; do not rework directly on another branch, and do not switch, reset, or overwrite the user's original workspace. For an uncommitted local candidate, first record a snapshot of the in-scope staged, unstaged, and new files, change only this scope, and keep unrelated changes. When the candidate has changed, recheck version and diff; post-fix verification and re-review bind to the new candidate.

Requirement trade-offs that the existing contract cannot decide, changes beyond the task, or missing operating permission are listed as specific questions; do not widen scope. Reuse current task/session grants for commits, pushes, PRs and platform comments; do not ask again for the same authorization. A local fix alone does not grant these operations. Merging and approving remain human-only. Without remote-write authorization, deliver the local fix and evidence; old PR checks do not verify the new candidate.

Good: after finding a boundary error in a parsing function, the main agent fixes the root cause, runs the related checks, hands it to independent re-review, and once it passes submits the final human-review material in one go.
Good: the current workspace is on branch B with the user's uncommitted content, and the review target is PR A; prepare an isolated worktree from A's pinned head for the rework, and leave B's content as it was.
Bad: waiting for a human to approve each fix as soon as one confirmable defect is found, or editing the same snapshot under review while it is being independently reviewed.

## Before the PR

State the repro, the confirmed or to-be-confirmed root cause, the expectation, scope, impact, and acceptance. Run shipwright-test and keep the change focused. Use the independent review entry the environment allows to check the change and the related call chain, and handle problems that have evidence. Keep following the project's existing before/after commit conventions.

Rework within this scope checks the shared root cause, related entry points, and required verification per the minimal complete fix section.

Read-only or proposal-only tasks create no changes. New business direction or architecture trade-offs go to the user first; necessary questions are settled here, not at the final human gate.

## Minimal complete fix

Use this section for local fixes in the full flow, or rework approved separately; when explicitly read-only, only give suggestions. First check the shared root cause and related callers, then choose the smallest change that solves the problem completely.

- Prefer reusing existing repo implementations; next consider the standard library or platform capabilities and existing dependencies. Follow existing component and interface conventions; do not add a new dependency for a few lines of code.
- Check the callers, tests, fixtures, config, exports, and resource entries this change affects, and complete the related changes in one go. Do not add abstractions, wrappers, options, or future extension points without real need.
- When moving, merging, or deleting code, keep the necessary validation, error handling, security, and accessibility requirements. A shorter diff is no excuse for a missed fix or weaker verification.
- For new or changed risky logic, add targeted checks that can observe wrong behavior, and run the project's established required verification. One small test is not the ceiling of existing checks; low-impact wording does not get a unit test mechanically.
- When a limitation really must stay, record the specific limit and the condition for rechecking it. A comment is not an exemption from security or data constraints.

Good: the error comes from a shared parsing function; fix that function and check the callers and related checks.
Bad: patching several callers separately while missing the shared root cause, or deleting error handling and failure assertions to shrink the diff.

## AI review requirements

On the first review or re-review, read adversarial review (`../../shipwright-review/references/adversarial.md`) as needed. When shared interfaces, state, config, or artifact consumption change, use shipwright-impact to check the actual consumers outside the diff. The method's results return to this section's comment handling and round rules; do not build a separate rework loop.

The first time, read the full diff and check the PR intent, related contracts, call relations, and normal and failure paths. Read project conventions and REVIEW.md and choose depth by change risk; when there is a real sensitive boundary, add a dedicated security review.

Report each finding per severity (`../../shipwright-signoff/references/packet.md`): P0/P1/P2, blocking or not, file/line/commit, trigger condition, actual consequence, basis and suggested verification, handling status. First summarize the unresolved count per level, then sort by level, with handled items listed separately. Distinguish new problems, old problems activated by the change, unrelated existing problems, doubts to verify, and false positives. When nothing needs fixing, say so directly; do not manufacture comments to fill a quota.

The author verifies comments first, then fixes them or handles false positives with grounds. Style goes to existing tools; avoid worthless rewrites. For a class of defect, check other instances within this change's impact scope and reuse the original thread; without new evidence, do not re-report handled items.

Re-review centers on the new diff, whether the original findings are resolved, and related impact, keeping the necessary context. When scope or the core approach changes, re-assess the full impact; do not miss callers because of "only look at the diff".

## Automatic round cap

The count and cap live only in shipwright-fix (`../SKILL.md`). Runs and edits before the PR opens are recorded in Pre-PR iterations, not AI reviews. After the PR opens, each AI review adds one and never resets. Switching method, resuming a session, or reopening a PR for the same task does not reset it.

Good: two edits before the PR opened, Pre-PR iterations is 2, AI reviews since PR starts from 0. Bad: counting pre-PR rounds as AI reviews, or zeroing the count by opening a PR, switching method, or reopening a PR.

With no blockers the loop ends; there is no need to use up the cap. Cap reached with blockers left: stop automatic rework and do one bounded retrospective: why it did not converge, what was tried, alternative approaches, impact, and a verification plan. When needed, suggest shrinking or redoing; do not default to overturning the whole project. Then deliver the unresolved items, evidence, the retrospective's conclusion, and a clear recommendation. The retrospective itself is not a new review and does not authorize another review. Extra execution needs a new plan and an explicit grant; the original count is kept.

Deliver the retrospective with shipwright-recap (`../../shipwright-recap/SKILL.md`). Return links to both the HTML and the issue's statechart in the same reply. The chart identifies the expected and observed outcomes at the condition that still blocks the reviewed candidate. Label events and guards using the reproduction, test output, or code, and mark any transition that remains unverified.

1. Reuse the formal `chart.mmd` when it describes the blocker on the reviewed candidate. If an aligned TLA+ model exists and the chart needs regenerating, follow the statechart CLI instructions (`../../shipwright-prove-create/references/statechart.md`). From the plugin root, run `skills/shipwright-prove-create/scripts/statechart/statechart SPEC.tla --config SPEC.cfg --out DIR`. Pass a new or empty output directory and use its `chart.mmd` if generated.
2. If there is no applicable formal chart, write `issue-statechart.mmd` as Mermaid `stateDiagram-v2` using the available evidence. Label it as a diagram of the observed behavior and cite the evidence in the HTML.
3. Keep the Mermaid source alongside the report. Render it to SVG with `pele@1.9.0` using the rendering instructions (`../../shipwright-prove-create/references/render.md`), then link to the SVG in the final reply. If rendering fails, link to the Mermaid source and give the render error.

This is the approach decision after failure, separate from the final human review after technical success. Good: having missed migration entry points several times, first check all consumers and give a verification plan, then ask for a decision on attempts beyond the cap. Bad: calling one more line on the same approach a change of direction, or treating agreement to keep fixing as approval of the final merge.

Do not automatically close the PR, let it through, split out an identical task to reset the count, or keep adding patches forever. Requirement conflicts, major trade-offs, or anything beyond the grant go to the user at once; do not wait for the cap. In watch, that means a PR comment that says what conflicts and the `needs-human` label. A verbal change to this run's cap is the only temporary override, and shipwright-fix's script writes it into the denominator. Do not write the number into `AGENTS.md`.

## Repeated fixes on one premise

When two or more fixes rest on the same premise and still fail the same check, write the premise down and verify it directly before the next change. Locate the cause with an observation that can tell whether the premise is true; if the premise is refuted, revise the root-cause judgment; if it holds, keep chasing the unresolved cause. Record attempts, observations, and conclusions; do not keep patching by turning parameters up again.

For example, after raising a timeout twice with still no result, first check whether the task actually started, who consumes it, and which step it is stuck on. Checking the premise does not add review allowance. Once the cap is reached, only do the bounded retrospective and report; do not use investigation as cover for another rework round.
