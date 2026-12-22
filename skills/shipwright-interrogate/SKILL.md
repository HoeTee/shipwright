---
name: shipwright-interrogate
description: "Several adversaries each prove problems with run results. Use for: high-risk or contested designs. Do not use for: ordinary changes, which use review."
---

# shipwright-interrogate

When to use: a high-risk or contested design where, beyond ordinary review, someone must try to falsify it with run results.
When not to use: ordinary changes use shipwright-review. Paper-level project necessity, tech-stack, or overall architecture interrogation uses shipwright-audit (`architecture` / `taste` focus) or shipwright-architect. This skill only reports; it does not change code.

## Procedure

1. Scope is what the user named. When nothing is named, use the branch diff against the merge-base with the default branch, plus the working tree. Write the intent in your own words. If the intent is unclear: in confirm, ask it through **shipwright-clarify**; in own or watch, write the intent you assume and test against it.
2. Dispatch four adversaries per `references/fan-out.md`. Each adversary gets its own worktree, and the brief is the original text in `references/brief.md`. When running inside Orca and the active `shipwright-models.md` declares `orca-seats:`, also launch those cross-harness adversaries alongside native ones per `../../references/arena/orca-seats.md`. What did not run is not a finding.
3. Rerun each finding's command yourself. Keep it only if the output still shows the failure and that failure breaks the intent. Merge findings with the same root cause into one. For dropped ones, write the count and reason.
4. No verified findings is a valid result. Do not manufacture problems to fill the report.

## Platforms

Codex uses a subagent or cloud agent, Claude Code uses the Agent tool, OpenCode uses task with subagent type general. Without parallelism, do them one by one with the same brief, and say so. Models are the review role recorded by shipwright-setup; split across two model families when possible, and if not, state that they are the same family.

## Stop

The evidence directory is `/tmp/shipwright-<plan-id>/<short-sha>/worker-<n>/`. Do not merge the adversaries' repro changes into the product branch.

## Handoff

Reply with the intent, the kept findings (command, output, which intent it breaks, who found it), and how many each adversary dropped. Hand off to shipwright-fix only if a fix is wanted.
