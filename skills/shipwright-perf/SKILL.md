---
name: shipwright-perf
description: "Performance: measure first, seven mantras, benchmark checks, hill climbing. Use for: slowness, high load. Do not use for: process questions, which go to the stage skills."
---

# shipwright-perf

When to use: slowness, high load, reporting a performance number, or improving steadily against one metric.
When not to use: how the process moves forward belongs to the matching stage skill. Fine for one user but wrong under expected load goes to Scale in shipwright-bugs. Evaluating a skill's effect goes to shipwright-eval.

This skill only supplies knowledge. It does not route, change code, or merge.

## Rules

1. Measure before changing. Reading code cannot replace a run.
2. Before reporting a number, write down the decision this number should change, and name the limiting factor (principle explain-the-number (`../../references/principles/explain-the-number.md`)). If you cannot say why it is not twice as fast, you do not yet know what you measured.
3. The seven mantras go from cheap to expensive; stop as soon as one meets the target.
4. Numbers used to choose an approach are at least alternated, reporting median and range. A gap smaller than the run-to-run spread means no measurable difference.
5. Errors not counted, work not confirmed to have happened, one side not run with production config, or the limiting factor unnamed: the verdict is undecidable, stating what is missing.
6. The reply states the baseline number, post-fix number, difference, and artifact path. Undecidable, or measuring the wrong surface, does not pass.

The principle texts live in the shared directory, see principles (`../../references/principles/README.md`). They are not repeated here.

## Stage checks

### Stage 0 — Understand

Along the hot path, see where data comes in and where it is recomputed. Hypotheses come from the call chain; conclusions come from measurement.

### Stage 1 — Discover

Check N+1, complexity, caching, payloads, synchronous work, and CI caching per Performance checks (`references/performance-checks.md`). "Possibly N+1" with no pattern evidence is not a finding.

### Stage 2 — Plan

Write down the metric, the budget, and which number counts as meeting it. The baseline first passes the Benchmark checklist (`references/benchmark-checklist.md`).

### Stage 3 — Build

Per Mantras (`references/mantras.md`), try from number 1 until the target is met. One fix maps to one set of before/after numbers. Execution steps are in shipwright-build's performance material; the mantras and stop conditions are here.

### Stage 4 — Review

Every number used for a decision passes the seven questions. A quick estimate may run only once, but still checks the error count and whether the work really happened, and states that there was only one run. When choosing between approaches, one run is not enough.

### Stage 5 — Pull request

The PR body keeps one headline number: baseline, post-fix, difference. Run counts, ranges, and the limiting factor go in the linked artifact.

### Stage 6 — After merge

When improving steadily against one metric, follow Hillclimb (`references/hillclimb.md`): change one thing at a time, then keep it or revert the whole change after measuring. Measurements in the target environment happen in release acceptance, under the same number rules.

## Scripts

- `scripts/summarize_runs.py`: median, range, spread, and whether it is undecidable.
- `scripts/decision_log.py`: appends one hill-climb row to a `decision.tsv` outside the repo.

## Read next

- Mantras (`references/mantras.md`): the seven mantras and the reply contract.
- Benchmark checklist (`references/benchmark-checklist.md`): full text of the seven questions.
- Hillclimb (`references/hillclimb.md`): full text of the hill-climb loop.
- Performance checks (`references/performance-checks.md`): full text of category 3.
