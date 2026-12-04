---
name: shipwright-build
description: "Change code per plan: dispatch an independent worker, follow the playbook for the task type, run it on the matching interface and keep evidence, collect the report. Use for: a plan exists, or a clear small change. Do not use for: accepting the result, which is review and fix."
---

# shipwright-build

When to use: `plans/NNN-*.md` exists, or the change touches only one or two places and the approach is already clear.
When not to use: accepting the execution result goes to shipwright-review and shipwright-fix. This skill does not push, open a PR, or merge unless the grant quoted in the Run record names that action.

This only defines how to turn a plan into code and bring back evidence. Domain checks: read the build stage of each skill named in the plan's Domains; they are not repeated here.

## Inputs

The brief must have the goal, mode, authorized operations, pinned baseline/candidate, scope, domain tags, effective requirements including later user amendments, the matched method, existing verification commands, completion conditions, and known gaps. Include a reachable, version-bound plan pointer when a plan exists. State which required staged, unstaged, and new inputs are available to the executor. With no plan and a non-obvious approach, go back to shipwright-plan. The existing obvious-change path uses this brief without creating a plan.

## Procedure

1. When a plan exists, check that its dependencies are DONE in `plans/README.md` and run its drift check. If files in scope changed relative to `Planned at`, reconcile before dispatch. On the existing no-plan path, check the execution brief against the live files and pinned baseline instead; plan/index checks do not apply. In either path preserve pre-existing user changes and give the executor current excerpts.
2. Read only one playbook, by task type:
   - Bug fix: `references/bugfix.md`. Reproduce on the real interface first; after the fix, re-verify on the same interface, at the same step. A unit test cannot replace this re-verification. The failing case enters history before the fix.
   - New behavior: `references/feature.md`. Write all four throughput checks; mark ones that do not apply `n/a` with a reason.
   - Structure change with unchanged behavior: `references/refactor.md`. Pin the behavior first, then change the structure. Large changes need an old-vs-new output comparison or a UI smoke test.
   - Slow: `references/perf.md`. The reply states the baseline, the post-fix number, the difference, and the artifact path.
   In the playbooks, how, why, architect, interrogate, Opening a PR, and tdd mean shipwright-how, shipwright-why, shipwright-architect, shipwright-interrogate, shipwright-ship, and shipwright-test. Principle names: see principles (`../../references/principles/README.md`); do not copy them here.
3. Reuse the affected functions and callers already identified in the execution brief. When that map is missing or stale, use `scripts/code_map.py` on the affected subsystem. For leanness read **shipwright-lean**, until the user says stop lean. When migrating, change the callers first, then delete the old interface; the principle is migrate-callers-then-delete-legacy-api (`../../references/principles/migrate-callers-then-delete-legacy-api.md`).
4. Read the build stage of whichever skill the domain tags point to: bugs (**shipwright-bugs**), security (**shipwright-security**), test (**shipwright-test**), structure (**shipwright-structure**), perf (**shipwright-perf**).
5. Dispatch one independent worker when permitted. Brief, preamble, and report format are in `references/dispatch.md`. Inline the scoped execution brief and point to the plan, matched method, source, and evidence the worker needs. Ensure those pointers and required uncommitted inputs exist in its workspace. Inline necessary excerpts only when a pointer cannot preserve the requirement. Without permitted subagents, do it yourself under the same preamble and state that it was not an independent worker. Codex uses a subagent or cloud agent, Claude Code uses the Agent tool, OpenCode uses task with subagent type general. Models are the role models recorded by shipwright-setup; without one, use the current session's default model.
6. Keep evidence on the product's real interface. Reference the canonical records and output paths returned by `check` directly. For screenshots, external responses, or other artifacts the runner did not collect, use `scripts/save_evidence.py` with `/tmp/shipwright-<plan-id>/<short-sha>/<kind>-<slug>`. Shared evidence rules are in `../../references/evidence.md`, maintained by shipwright-test. Secret values never go into evidence.
7. After the report comes back, check the done criteria yourself, read the full diff, and check scope. Inspect exact-version canonical evidence and run new targeted checks when the diff, coverage, or evidence leaves a gap. Do not repeat an unchanged full suite only to establish independence. The four-step acceptance and APPROVE / REVISE / BLOCK belong to shipwright-fix.
8. Write commands, results, and times into Verification evidence in the existing plan, or the execution brief when no plan exists. Record pre-PR iterations; use shipwright-fix's counting script when there is a plan file. This column is not AI review, and its cap is not in this skill.

## Stop

A STOP in the plan, an out-of-scope file, or the same verification step failing twice: stop, hand back in the report format, do not route around the obstacle.

## Handoff

Scope is clean and the done criteria have current passing evidence: hand the candidate SHA and evidence directory to shipwright-review. When the user has not asked for review or a PR yet, stop at the report.
