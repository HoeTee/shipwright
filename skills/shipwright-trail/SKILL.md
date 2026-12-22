---
name: shipwright-trail
description: "Decision log TSV, rechecked by a different model before handoff. Use for: long or unattended tasks. Do not use for: short tasks."
---

# shipwright-trail

## When to use

When to use: long or unattended tasks that need a decision log you can check later.

When not to use: short tasks. Do not start a separate log for a few steps.

## Log

Keep only one TSV. One decision per row. Cells are single-line. The evidence column is a pointer, not a paragraph. The header is in `../../references/trail/decision-log-template.tsv`. Columns are `ts`, `phase`, `decision`, `why`, `evidence`, `result`.

Append with the repo's script; it writes the time, adds the header, and blocks leading characters that spreadsheet software would treat as formulas:

```sh
node references/trail/log.ts <logfile> <phase> <decision> <why> <evidence> <result>
```

The path is relative to the shipwright repo root. Record only forks, a step done and verified, turns or rollbacks, blocks, and gates fixed. One row per loop round. Obvious actions are not recorded.

Not committed by default. Put it at `decisions.tsv` in the working directory; with several things in parallel, at `.audit/<task-slug>.tsv`, excluded from git. `references/trail/log.ts` enforces this automatically for any log inside a git worktree by appending its path to the repository's local `info/exclude` without editing `.gitignore` (a bare `printf` does not, leaving the log in `git status`). Commit it only when reviewers must rely on this log to trust the result, using `git add -f` when `log.ts` excluded it. Screenshots do not go into git; the evidence column points to paths per Evidence (`../../references/evidence.md`) or PR attachments.

Append only. When a row is wrong, add a new row superseding it; do not edit old rows.

One conversation is one round. Picking up to continue or opening a new session is a new round. When taking over an existing log, the first row's phase is `start`, stating which earlier time ranges were not written by this round. `start` is not used for anything else.

Format, examples, and session directories are in Decision log (`../../references/trail/decision-log.md`).

## Before handoff

Before handing back, check the log against this round's session record. Read only this workspace's session directory; do not dig across projects. Every row matches a real decision, its evidence opens, and it actually proves what that row says. Add a row for any missed fork. Checking only appends; it does not delete rows.

Then have a worker from a different model family read the log and the session record, and flag choices with weak evidence, skipped verification, or that look risky in hindsight, plus gaps a quick glance would miss. End the reply with an Attention section: the first line is `reviewed by <model>`, then each item points to a specific row. With no problems write No flags. The model name cannot be omitted.

Other skills needing a decision log reference this skill; do not invent other columns.

## Resume checkpoint

For a pause, handoff, or long-task milestone that needs a durable checkpoint, use the task-specific location and atomic update in `../../references/project-work.md`. Include the v1 brief, current state and pointers. A checkpoint can refer to this TSV. A short task can carry the brief in the conversation.
