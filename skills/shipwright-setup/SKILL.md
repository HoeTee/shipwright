---
name: shipwright-setup
description: "Local configuration: which model each role uses, and how the Git platform connects. Use for: first install or changing models. Do not use for: project rule files, which is rules."
---

# shipwright-setup

## When to use

When to use: first install, changing one role's model, or checking whether the local Git platform works.

When not to use: the repo's `AGENTS.md`, `CLAUDE.md`, `REVIEW.md` go to shipwright-rules. The AI review cap is not here; the number is written only in shipwright-fix.

## Models

Complete these steps per Model settings (`../../references/setup/models.md`); do not skip detection.

1. List the model slugs this session can hand to independent workers. If detection finds nothing, ask the user to paste a list. Do not write unconfirmed slugs. `inherit-parent` and `auto` are always valid and mean keep the current conversation's model.
2. Read existing settings. If there are none, use the default table in the reference. Delete old role lines not in the table.
3. In confirm, ask about budget with one multiple-choice question (own and watch skip it, per step 6), with the options exactly `unlimited — max reasoning`, `large — xhigh reasoning`, `medium — high reasoning`, `small — medium reasoning`. When there is no old file, say `large` is the default.
4. Adjust each real slug's effort level by budget. When the result is not in the detected list, use the highest available slug in the same family that does not exceed the target effort, otherwise mark it to-be-chosen. Aliases are not changed.
5. Show every role. Panel roles are lists, and the list length is the number of workers. `arena cross-judge pool` picks one judge in order only from families different from the parent model; aliases are never judges.
6. In confirm, overwrite the whole file after the user confirms. In own or watch, write no file: use `inherit-parent` for this run and say so in the reply. Claude Code writes `~/.claude/rules/shipwright-models.md`. Codex and OpenCode write `~/.agents/shipwright-models.md`. Do not write frontmatter that only one host honors.
7. Tell the user which file was written. Claude Code loads it from the next session. Codex and OpenCode must read that file themselves when choosing models.

## Git host

Then check the connection per Platforms (`../../references/platforms.md`). Identify the platform from the remote, project docs, or the user's description; ask only if it cannot be identified. Read only the matching GitHub or Gitee section. Verify tool, login, repo, PR, and CI separately. A successful push does not replace the other four. Record only references to credentials, never values. Reuse existing connections; install only what is missing.

## Optional offers

When the project cannot yet operate the real interface the way a user would, you may ask once whether they want shipwright-verify-create. When there is no formal verification yet, you may ask once whether they want shipwright-prove-create. If the user declines, stop; do not push again.
