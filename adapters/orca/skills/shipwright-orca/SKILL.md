---
name: shipwright-orca
description: Private local dispatch procedure for a verified Orca coordinator.
---

# Dispatch through Orca

Enter through the [shared dispatch method](../../../dispatch.md). Keep the caller's step, grant, package and Flow v1 brief. A dispatched worker executes the current brief and uses the Orca-supplied preamble for its own mail. Load the matching guide through the exact executable returned by the host check. A newly verified chat without a bound Run can bind the authorized owning Run using that guide before rechecking.

## Plan and launch

Use the JSON assignment shape in [the adapter contract](../../README.md). One assignment owns each feature or arena seat. Record the actual registered project and Git base separately from Task dependency IDs. A dependent assignment starts from the integration commit containing the accepted input commits. Run `git merge-base --is-ancestor <input> <integration>` for each input before launching it.

1. Prepare the version 1 brief, inline the feature instructions and evidence requirements, and pin the loaded package files by SHA-256. Make referenced material readable from the worker's workspace. Record required uncommitted inputs by path and digest. Use an existing exact workspace if it already contains those inputs.
2. Use the setup resolver for the current role and execution host through the adapter. Use its verified default when Orca cannot apply an override. A retained terminal keeps its observed model. A fresh explicit model or effort must satisfy the matched guide and current launch mode.
3. Use `create` to register the Task in the bound Run. Pass the Orca Task IDs as `deps` for readiness. Use `start` for each ready Task. When several independent assignments are ready, load the guide's parallel-start reference and run separate adapter invocations in the same round, each with its own receipt. Allow Orca to manage workspace creation. Read each receipt, including a failed or unconfirmed start, and follow its exact `next` action.
4. Use `observe` to record actual workspace, placement, HEAD, model and stage. Require the worker's pre-edit `worker-check` output to prove starting HEAD. The coordinator's later HEAD observation can include worker commits. Verify the worker's evidence and candidate against the original step before integration.

While parallel workers run, open one dedicated `Lead (Neon)` tab and one or more `Workers (glm-5.4)` tabs through `../../split_panes.py` (`layout --repo <path> --log-dir <path> --worker <slug> ...`), capping each Worker tab at **4 panes (2×2)** and automatically numbering Worker tabs (`#1`, `#2`, ...) whenever more than 4 workers run. Each pane runs the script's `watch` mode, which re-renders OpenCode JSONL events, `git branch -vv`, worker log sizes and the lead log tail with tokens, keys, credentials and endpoints redacted. Pass one slug per worker matching its `<log-dir>/<slug>*.jsonl` log; the reply carries each pane's `term_` handle and `worker_tabs` grouping, and an unresolvable Orca CLI yields `orca_cli_unavailable` instead of tabs.

## Wake, questions and settlement

End the turn while waiting for Orca. Use delivered chat mail directly. If Orca wakes a terminal with a `check` command, the agent runs that exact command once and processes all returned rows. For recovery after context loss use the matched guide's read-only `inbox` command. Retain raw mail. Feed each relevant full row to `event` to bind it to its Run, Task and active Dispatch.

Answer a worker question using `reply` with the original message ID. Use the existing user grant to decide whether the answer needs the user's input. Workers use their preamble's `ask` and end the turn for the reply. A worker sends `worker_done` once with its exact Task and Dispatch, actual outcome and evidence paths. The adapter records a verified settlement once and archives old or unrelated deliveries as such. The original caller still owns evidence review, candidate choice, integration and remaining verification.

## Recover the original action

Read the original receipt and its effects. Use `recover` to check and replay a recorded request by its original request ID with the same arguments and spec. For a missing ID or unresolved request, inspect the owning Run and Dispatch using the matched recovery guide. Keep the original journal and possibly live resources. Follow Orca's printed recovery action. A missing response, silence, or unknown liveness gives no authority to start a new attempt.

Use `retry` once only after confirmed settlement, proof about the previous process and effects, a changed cause and authorization. Keep the same Task. Supply an explicit local placement for the retry and retain the old receipts. A later old report stays associated with its old Dispatch.
