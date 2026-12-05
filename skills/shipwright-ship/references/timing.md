## Continue from the current stage

Reuse the task's repo, platform entry point, tool capabilities, grant scope, instructions already read, and next action. Reread the relevant parts only when the version, instructions, or capabilities change; when resuming across contexts, first read the short state and necessary evidence, and do not rerun the initialization flow.

When a connector already covers the operation, do not probe or install another CLI. Before calling, check parameters against the current tool description; when one capability is missing, add only that capability. Limit file searches by directory / type; for long logs, first extract a summary, failure locations, and counts; do not dump full logs, dependency directories, or secrets into context.

Good: an existing connector can read the PR and CI, so reuse it; when push-event queries are missing, add only the matching read-only entry point.
Bad: rereading every reference, enumerating every tool, or rechecking every platform CLI on each resume.

## Parallel time

Local required checks run as the project arranges. CI and the independent AI review usually run in parallel; the agent handles either failure, and only after both pass on the current version does it enter the final human review. Do not stop independent material preparation just to wait for CI.

Record time, owner, version, and result links at stage start / end or when key tools return. Distinguish execution, queueing, waiting on business decisions, explanatory Q&A, and on-site results; these categories may overlap, and run durations cannot be added up into wall-clock time. When finer timing is missing, mark the interval and uncertainty; do not extrapolate unmeasured percentage savings.

When a step clearly exceeds the normal range observed in this project, say whether it is stuck on code, dependencies, queueing, or orchestration, and keep doing independent work; do not promise completion in a fixed number of minutes without grounds, and do not hand ordinary technical troubleshooting to the user.

Good: report CI's creation-to-finish interval while noting that several PRs' CI runs overlapped; list user decision time and explanation material time separately.
Bad: claiming all three hours were spent running tests, or attributing all the repeated follow-up questions caused by an unclear process explanation to user waiting.
