# Human review packet

Human review is the final check before the PR merges, after AI has finished fixes, verification, and re-review. It may be shown in the current conversation, a web page, or the Git platform; the verdict is always bound to the same PR and the exact version.

The human checks the final behavior, key code, actual evidence, remaining risks, and whether they agree to merge. Confirmable technical problems within scope are handled in the AI phase, without submitting fix permissions item by item. When the human asks for changes, return to the AI phase, keeping the original review count; after the new version completes the related verification, ask the human to check the affected parts.

## Principles

First give the human one page they can judge from, then expand as they need. The review targets behavior changes, key logic, and risks; do not make a full script or a row of green checks the only material. Always keep the full diff and source entry points; excerpts must not hide important conditions or call impacts.

Update the same task entry per progress interaction (`../../../references/progress-interaction.md`). On entering human review, the first screen highlights the concrete decision pending, the recommendation, the impact, and key excerpts; chat syncs the question, and the evidence is there to expand. When there is no formal pending decision, do not label an ordinary delivery "awaiting approval".

This is how the original's "generate an explainer for the code parts that need understanding" is turned into review material; it does not claim the original prescribes a fixed template.
Source: Sharing context across the team (`https://claude.dev/blog/solving-code-review-at-anthropic/`).

## Writing

When preparing the review packet, choose the reader, structure, and artifact language per shipwright-write, then check vague conclusions per shipwright-write. Chinese, English, and other target languages share the evidence requirements; syntax follows the target language.

When the user asks on the spot "how does this project work" or "why was it designed this way", use shipwright-how and shipwright-why respectively. Read only the relevant source and methods; do not start the whole execution flow because of it. The presentation requirements for using this skill are still decided by the main entry.

## Choosing excerpts

1. Identify the behavior change points from the PR goal and the actual diff, prioritizing side effects, permissions, state, data, boundaries, error handling, and config consumption.
2. Excerpts give the file, verified line numbers, and the matching commit. Show before and after versions when needed.
3. Keep the entry point, callers, called logic, preconditions, and output consumers needed for understanding; excerpt length follows the causal chain, not a mechanical line limit.
4. Pure reordering does not compete for attention with key business changes; giving a checkable entry point is enough. High-impact changes get fuller evidence.
5. When the human does not follow, keep explaining with this repo's real code; do not make them copy files themselves or switch to unrelated invented examples.

## Explainer questions

- What did this part do before, what does it change now, and why was the change needed.
- Who calls it, and which inputs come from users, config, state, or upstream fields.
- How do the key internal conditions choose branches, and which functions actually run.
- Who receives the output, state, and side effects; what is the handoff across scripts, processes, or APIs.
- How do failure, cancellation, timeout, or exceptions propagate; how does the change affect callers and the final artifact.
- Which conclusions have execution evidence, which are only static inference, and what verification is still missing.
- What existing checks can stop, what they miss, and what needs human judgment.

Explain necessary terms to match the user's understanding. Simple changes use short text and excerpts; complex relations add call graphs or data-flow diagrams as needed. Explanations must come from the current code and config, with source entry points. Chat body and HTML are both provided as the main entry requires; diagrams are optional aids and cannot replace the report page. When the user explicitly asks for another presentation, the runtime is missing, or rendering fails, state the actual situation per the main entry and give the chat result.

## Severity

The human review report must include a P0/P1/P2 summary and itemized findings. The first round, re-review, and final human review use the same standard; when the project has its own severity standard, keep the original levels and explain the mapping to the table below; conversion cannot be used to lower the project's bar.

| Level | Meaning | Example |
|---|---|---|
| P0 · urgent | Widespread catastrophic consequences on supported normal usage paths; must be handled immediately | Unconditionally deletes user data on startup |
| P1 · high | A reachable path breaks core functionality, permissions, or data safety; fix with priority | An ordinary user can read other users' private records |
| P2 · medium | A clear trigger condition and real impact, smaller in scope; still needs fixing | A promised-supported empty-list input makes the operation fail |

Grade by actual impact and trigger conditions, not by lines changed, number of reviewers, or speculation. Style preferences and lean suggestions with no actual defect are listed separately as "non-blocking suggestions"; do not manufacture P2 to fill the table. Unproven doubts are listed separately with the missing evidence and are not counted as confirmed findings.

The report sorts P0 → P1 → P2 and opens with the unresolved count for each. Fixed items, accepted remaining risks, and false positives are recorded separately, keeping the original finding number and level, so they do not mix into the current unresolved count. With zero findings still write `P0: 0 · P1: 0 · P2: 0`.

Each item includes: `[P1] short title`, file/line/commit, trigger condition, actual consequence, evidence and execution status, suggested fix, handling status, and whether it blocks. Record severity and merge bar separately: P0/P1 block by default; whether P2 blocks depends on project rules and confirmed handling decisions; an explicit must-fix requirement cannot be skipped because it is labeled P2. Without a project decision, keep it unresolved with a recommendation; do not accept the risk on your own.

Good: `unresolved P0: 0 · P1: 1 · P2: 0`, followed by `[P1] download endpoint lacks record ownership check` with trigger, evidence, and blocking status, with fixed findings listed separately.
Bad: writing only "found two problems", counting fixed problems as unresolved, or hiding an unhandled P1 because CI is all green.

## Default packet

| Content | Requirement |
|---|---|
| Target | PR link, source commit, target branch, and the version CI ran on |
| Goal and scope | The original problem, expectation, behavior before and after the change, related paths, and uncertainties |
| Graded findings | Unresolved P0/P1/P2 counts and sorted item records; fixed items, remaining risks, doubts, and non-blocking suggestions listed separately |
| Key excerpts and explainer | Explain the actual causal chain per the rules above; attach the full diff |
| Technical evidence | Actual local and CI commands / results, AI findings and handling, verified / unverified scope |
| Business results | Actual artifacts that can be opened or viewed, key scenario results, and remaining risks |
| User decision | List concrete questions needing business or architecture trade-offs, with recommendations and reasons; ask for pass, changes, or hold |

When material is insufficient, add evidence first; do not hand unknown correctness to a non-technical user for blind sign-off. An explainer does not replace tests or independent review. Do not wrap a change in an explanation that only picks success paths and omits key information.

## Record

By default show the material in the current conversation; the user may also review directly on the platform. Record the PR, commit, the user's own words as the verdict, evidence, and unresolved items; do not treat silence or "seen it" as a pass. The user agreeing to the approach does not mean the implementation is accepted.

With a grant, record the verdict and its source on the PR; when the agent records it on the user's behalf, mark it "user verdict recorded on their behalf"; never disguise it as a review from the user's account. When the platform cannot be written, keep a local record bound to the version, and state that the remote is not yet recorded.

Chat acceptance first governs the agent's process and is not automatically a platform-native Approve. Meet the merge bars per the platform's actual permissions and existing rules; for example, a GitHub PR author cannot approve their own PR. Never use a bot approval to impersonate a second person, or bypass existing protections to get through.
GitHub approval docs (`https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews`).

When a new commit, baseline, or config change affects the reviewed verdict, re-verify and ask the human to check the affected parts; keep evidence that still holds and handle old approvals per platform rules. After a pass, proceed to merge or hand off the merge within the existing grant, without widening it into a release, deployment, or recovery grant.
