---
name: shipwright-plan
description: "Write plans/NNN plans and maintain the index. Use for: after discovery, when the approach needs a plan before execution. Do not use for: read-only reviews or one or two changes with an obvious approach; the latter go straight to build with an execution brief."
---

# shipwright-plan

When to use: findings are chosen and, before work starts, the approach must be written as a plan someone else can execute independently.
When not to use: read-only reviews do not create a plan; one or two changes with an obvious approach hand straight to shipwright-build with the complete execution brief. This preserves the existing architecture route; a small-looking UI element can still require business and design analysis.

This skill writes only `plans/`. When `plans/` is already used for something else, use `advisor-plans/` and say so. It does not change source, commit, or merge.

## Steps

1. Record `git rev-parse --short HEAD`. Excerpts must come from code you opened yourself, not from workers' reports. Numbers only increase. With an existing index, continue numbering, never duplicate, and never write rejected findings into plans again.
2. Pick the items to write. When the audit chose nothing, do not write 30 plans. When nobody is available to choose, write the 3 to 5 with the highest payoff and record this default in the index. `plan <description>` skips the audit: first remove ambiguity from the repo. In confirm, hand the rest to **shipwright-clarify**, which asks them in numbered rounds with recommended answers. In own or watch, take the recommended answers and record them under Assumptions in the Run record.
3. Write each plan per `references/template.md`, file name `plans/<NNN>-<slug>.md`. Write the index per `references/index.md` as `plans/README.md`. Write for an executor who never saw this conversation: self-contained, each step with a command and expected result, with stop conditions stated. Details in `references/writing-rules.md`. A real sample is in `references/example.md`; it is a historical sample, do not execute it.
4. `Domains` lists one or more of `bugs`, `security`, `test`, `structure`, `perf`, `lean`. Authorized review plans use Category `review`, eval plans use `eval`, and are registered in the index. Read-only reviews keep their record in the reply, without creating a plan or editing the index. Copy the Run record and evidence appendix for actual plans; screenshots do not go into git.
5. Review an existing plan with `review-plan`. Tighten it against the template. If the plan was written in this session, also dispatch an executor without this conversation to cold-read it and report vague spots.
6. File tickets only when the user explicitly adds `--issues`. For public repos, warn first and get confirmation. Steps in `references/issues.md`.
7. For a large task no narrower skill fits, first do the framing and phase design in `references/figure-it-out.md`, hand over the phase list, and do not execute it here.

Multi-PR programs are off by default. Read `references/multi-pr.md` only when the user explicitly wants a multi-PR program, and check that list with `../shipwright-autopilot/scripts/check-plan.mjs`. Ordinary plans do not run this script.

## Hand off

Stop once the plan is written. Execution goes to shipwright-build. Unattended runs go to shipwright-autopilot. Shapes across a function boundary go to **shipwright-architect** first. Forks an experiment can answer go to **shipwright-prototype** first. Direction items come from **shipwright-roadmap** and are usually written as probe plans, not plans to finish the feature.

Principle names are recorded here; the texts are in the shared principles directory and are not copied into plans: sequence-verifiable-units (`../../references/principles/sequence-verifiable-units.md`), build-the-lever (`../../references/principles/build-the-lever.md`), outcome-oriented-execution (`../../references/principles/outcome-oriented-execution.md`).

## Stop

Do not dispatch executors to change code, merge, or push. When asked to implement directly, decline and point to the plan already written. Result pages go to shipwright-recap.
