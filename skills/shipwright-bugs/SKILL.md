---
name: shipwright-bugs
description: "Correctness and reliability: what to check and guard against at each stage. Use for: tasks tagged bugs. Do not use for: process questions, which go to the stage skills."
---

# shipwright-bugs

When to use: the task is tagged bugs, or this stage must check correctness, concurrency, retries, and state ownership.
When not to use: how the process moves forward belongs to the matching stage skill. Measurable slowness goes to shipwright-perf. Permissions, injection, and secrets go to shipwright-security.

This skill only supplies knowledge. It does not route, change code, write plans, or give review verdicts.

## Rules

1. Every finding needs a concrete input and a wrong result, pointing at `file:line`. No case, no finding.
2. Fix the shared root cause first, then check the callers. Patching at the symptom covers up the evidence (principle fix-root-causes (`../../references/principles/fix-root-causes.md`)).
3. Writes that can be retried must converge to the same end state on repeated runs and on a mid-way crash (principle make-operations-idempotent (`../../references/principles/make-operations-idempotent.md`)).
4. When several actors may write the same state, remove the shared write first (principle separate-before-serializing-shared-state (`../../references/principles/separate-before-serializing-shared-state.md`)).
5. Two fixes share one premise and both fail the same check: write the premise down and verify it directly (principle attack-the-premise (`../../references/principles/attack-the-premise.md`)).
6. For secrets write only the location and type. Paths and masking rules for UI evidence are in the shared `../../references/evidence.md`.

The principle texts live in the shared directory, see principles (`../../references/principles/README.md`). They are not repeated here.

## Stage checks

### Stage 0 — Understand

Trace the call chain and state ownership: where data comes in, where it is stored, where it goes out, and who may write it. For failures that only appear after a restart, look at persisted state first (config, caches, locks, serialized results).

### Stage 1 — Discover

For the whole repo or a given scope, check per Correctness checks (`references/correctness.md`). For the behavior of a change or repo, give concrete cases under the Bug and Scale items of Bug and scale (`references/bug-and-scale.md`). Diagnosis reproduces on the real interface; this stage is read-only.

### Stage 2 — Plan

The plan states the stop condition: which command, which UI state counts as fixed. Fix the data shape first so states that must not occur cannot be written. For queues, webhooks, and multi-step writes, answer the three idempotency questions.

### Stage 3 — Build

Fix the root cause in shared code first, then the callers it broke. Keep existing error handling and failure assertions. For defects users can see, leave evidence before and after the fix on the same interface, at the same step.

### Stage 4 — Review

Check this change against Bug and Scale. When a signature, return value, or behavior changed, check every caller that receives it. Something fine for one user but wrong under expected load goes under Scale, with the load you assumed written down.

### Stage 5 — Pull request

The number of review rounds and the cap for blockers are defined only in shipwright-fix. On CI failure, classify before rerunning; classification lives in shipwright-ship. This skill only requires that the failure log maps to an item under Bug or Scale.

### Stage 6 — After merge

Route runtime logs by cause (shipwright-recover's knowledge). When the same class of error appears a second time, change the structure per shipwright-prevent. When a fix on the same premise fails again, verify the premise first.

## Read next

- Correctness checks (`references/correctness.md`): the full category 1 checklist.
- Bug and scale (`references/bug-and-scale.md`): Ponytail's Bug and Scale, in both the change and whole-repo wording.
