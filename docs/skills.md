> Historical skill inventory. See the [current README](../README.md) for the current entry points.

# Skills

[中文](skills.zh-CN.md) · [日本語](skills.ja.md) · [한국어](skills.ko.md)

The [README](../README.md) shows the eight core skills.
This page lists all 49 skills.
Each line is one job.

shipwright-autopilot, shipwright-swarm, shipwright-arena, and shipwright-eval stay off until you ask.

## Start

| Skill | What it does |
| --- | --- |
| [shipwright-flow](../skills/shipwright-flow/SKILL.md) | Selects the stage, the scope, and what you allow. |
| [shipwright-help](../skills/shipwright-help/SKILL.md) | Shows the card and a prompt. It does not start work. |
| [shipwright-setup](../skills/shipwright-setup/SKILL.md) | Sets the model for each role and the Git host. |
| [shipwright-rules](../skills/shipwright-rules/SKILL.md) | Drafts project rule files. It writes them after you agree. |

## Understand

| Skill | What it does |
| --- | --- |
| [shipwright-how](../skills/shipwright-how/SKILL.md) | Explains how one area of code works. |
| [shipwright-why](../skills/shipwright-why/SKILL.md) | Explains why the code is this way. |
| [shipwright-teach](../skills/shipwright-teach/SKILL.md) | Turns how and why into one plain explanation. |
| [shipwright-recall](../skills/shipwright-recall/SKILL.md) | Finds the earlier progress and decisions. |

## Discover

| Skill | What it does |
| --- | --- |
| [shipwright-audit](../skills/shipwright-audit/SKILL.md) | Audits a repo or a scope and ranks the work. |
| [shipwright-roadmap](../skills/shipwright-roadmap/SKILL.md) | Suggests the next feature from repo evidence. |
| [shipwright-diagnose](../skills/shipwright-diagnose/SKILL.md) | Reproduces a bug and finds the cause. It does not edit. |
| [shipwright-impact](../skills/shipwright-impact/SKILL.md) | Checks what a change can break elsewhere. |

## Plan

| Skill | What it does |
| --- | --- |
| [shipwright-plan](../skills/shipwright-plan/SKILL.md) | Writes a plan in plans/ that a new agent can run. |
| [shipwright-architect](../skills/shipwright-architect/SKILL.md) | Designs across function boundaries. It starts from the caller. |
| [shipwright-prototype](../skills/shipwright-prototype/SKILL.md) | Uses a throwaway prototype to compare approaches. |

## Build

| Skill | What it does |
| --- | --- |
| [shipwright-build](../skills/shipwright-build/SKILL.md) | Makes the change and brings back proof. |
| [shipwright-autopilot](../skills/shipwright-autopilot/SKILL.md) | Runs a long unattended loop. It does not merge. |

## Review

| Skill | What it does |
| --- | --- |
| [shipwright-review](../skills/shipwright-review/SKILL.md) | Reports checked findings for one version. It does not edit. |
| [shipwright-fix](../skills/shipwright-fix/SKILL.md) | Fixes blocking findings. It owns the AI review limit. |
| [shipwright-interrogate](../skills/shipwright-interrogate/SKILL.md) | Uses opposing checks. Each check is proved by a run. |
| [shipwright-comments](../skills/shipwright-comments/SKILL.md) | Removes bad comments before review. |

## Ship

| Skill | What it does |
| --- | --- |
| [shipwright-ship](../skills/shipwright-ship/SKILL.md) | Opens the pull request and follows CI. It does not merge. |
| [shipwright-signoff](../skills/shipwright-signoff/SKILL.md) | Prepares the packet for a person. |
| [shipwright-land](../skills/shipwright-land/SKILL.md) | Merges one version after a non-author verifies it and you allow the merge. |

## After the merge

| Skill | What it does |
| --- | --- |
| [shipwright-deploy](../skills/shipwright-deploy/SKILL.md) | Releases the change and checks the target environment. |
| [shipwright-recover](../skills/shipwright-recover/SKILL.md) | Reads failure logs and opens a new fix pull request. |
| [shipwright-reconcile](../skills/shipwright-reconcile/SKILL.md) | Checks plans/ for done, blocked, and stale plans. |
| [shipwright-debt](../skills/shipwright-debt/SKILL.md) | Collects shortcut comments into a ledger. |
| [shipwright-prevent](../skills/shipwright-prevent/SKILL.md) | Changes the structure so a repeated mistake cannot return. |
| [shipwright-reflect](../skills/shipwright-reflect/SKILL.md) | Proposes a skill change. It edits only after you agree. |
| [shipwright-cleanup](../skills/shipwright-cleanup/SKILL.md) | Removes merged worktrees and branches after you confirm. |

## Verify

| Skill | What it does |
| --- | --- |
| [shipwright-verify-create](../skills/shipwright-verify-create/SKILL.md) | Creates a project skill that runs the real product. |
| [shipwright-verify-maintain](../skills/shipwright-verify-maintain/SKILL.md) | Updates that skill when the product changes. |
| [shipwright-prove-create](../skills/shipwright-prove-create/SKILL.md) | Adds a formal proof for the highest-cost property. |
| [shipwright-prove-maintain](../skills/shipwright-prove-maintain/SKILL.md) | Updates the proof after the proved code changes. |

## Domain knowledge

| Skill | What it does |
| --- | --- |
| [shipwright-bugs](../skills/shipwright-bugs/SKILL.md) | States the correctness checks for a task. |
| [shipwright-security](../skills/shipwright-security/SKILL.md) | States the checks for input, access, and secrets. |
| [shipwright-test](../skills/shipwright-test/SKILL.md) | States how to test behavior and how to store proof. |
| [shipwright-structure](../skills/shipwright-structure/SKILL.md) | States the checks for modules, layers, and deletion. |
| [shipwright-perf](../skills/shipwright-perf/SKILL.md) | States how to measure before you change speed. |
| [shipwright-lean](../skills/shipwright-lean/SKILL.md) | Keeps each change small and complete. |

## Extra tools

| Skill | What it does |
| --- | --- |
| [shipwright-swarm](../skills/shipwright-swarm/SKILL.md) | Runs parallel workers and returns one report. |
| [shipwright-arena](../skills/shipwright-arena/SKILL.md) | Compares candidates for one job and keeps the strong parts. |
| [shipwright-trail](../skills/shipwright-trail/SKILL.md) | Keeps a decision log and asks another model to recheck. |
| [shipwright-recap](../skills/shipwright-recap/SKILL.md) | Renders an HTML page for each result. |
| [shipwright-write](../skills/shipwright-write/SKILL.md) | Writes docs, pull request text, and commit messages. |
| [shipwright-readme](../skills/shipwright-readme/SKILL.md) | Writes a project README from real files and measured results. |
| [shipwright-skillsmith](../skills/shipwright-skillsmith/SKILL.md) | Writes or edits a skill. |
| [shipwright-eval](../skills/shipwright-eval/SKILL.md) | Measures a skill only when you ask. |
