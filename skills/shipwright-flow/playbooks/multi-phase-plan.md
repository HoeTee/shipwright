# Multi-phase or multi-PR plan

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`scope`**. Deliver the plan and stop. If one or two places have an obvious approach, explain why a separate plan adds no value and stop a plan-only request. When planning supports an already authorized implementation, return the execution brief to its primary step.
2. **`resolve`**. Use `./prototype.md` to settle open questions by experiment. Ask about a product choice only when an experiment cannot settle it. Respect read-only scope and the artifact grant.
3. **`plan`**. Use `../../shipwright-plan/SKILL.md` and its `../../shipwright-plan/references/template.md`. Start with the goal, landing order and dependency graph. Name independent PRs from trunk and dependent PRs with their parent. For each PR, add checkboxes for prerequisites, writable files, one change, observable result and evidence.
4. **`gates`**. Give each PR applicable unit, live and performance gates. State why a gate does not apply. For live proof, specify the product operation and pass condition. For performance, specify the metric, probe, measured trunk baseline and threshold. Mark interaction changes for operator review before landing. Have the plan checked for gaps without starting implementation.
5. **`handoff`**. Return the path, PR IDs and dependencies, human gates and unproven conditions. Start execution only when the task already grants it or the operator gives a new grant.
