---
name: shipwright-skillsmith
description: "Write a new skill or change one (this plugin's and project skills); hand off to shipwright-eval to prove a change works. Use for: adding or fixing a skill. Do not use for: distilling lessons from a conversation, which is reflect first; scoring is eval."
---

# shipwright-skillsmith

## When to use

When to use: writing or changing a skill, including this plugin's and the project's own skills, and personal mode skills generated from the user's habits.

When not to use: distilling lessons from this conversation first. That is shipwright-reflect, which changes skills only after the user agrees. To score and compare, use shipwright-eval directly.

## Author

Write per Authoring (`../../references/skillsmith/authoring.md`).

1. Frontmatter has `name` and `description`. Format: see https://agentskills.io . On Claude Code, if it has its own authoring guide, follow that guide. Do not call update commands that exist on only one host.
2. Prose is in English, about 120 lines. Details go in `references/`. Directories, file names, path placeholders, and structural headings are English.
3. Referenced files must exist. When a path can point to another skill or principle, do not copy it again.
4. Keep only sentences that change a decision. When unsure, delete.
5. When the structure changes, add a checkable test. Wording that is pure preference needs no test.
6. After adding, removing, or changing files under `skills/`, run `python scripts/build_opencode_index.py` and commit the generated `skills/index.json`. Do not edit the index by hand. version is a hash of the file bytes.

A skill found broken halfway through a task: fix it in a separate PR; do not quietly work around it in the current task.

## Personal mode

When the user wants a `-mode` skill that follows their own habits, follow Automate me (`../../references/skillsmith/automate-me.md`): first look for an existing one, mine only this workspace's sessions, ask about gaps with multiple-choice questions, write sections from evidence, tighten the prose with shipwright-write, and commit in a worktree. Do not turn one conversation's preference into a rule. Do not copy shipwright-flow content into the user's mode.

## Prove it

To prove this skill change really changed the results, hand the before and after to shipwright-eval. This skill does not run evals itself, and does not call the user's subjective "does it sound like me" an eval pass. A subjective mode can ship after the user nods. When the user wants proof of effect, still hand off to shipwright-eval.
