---
name: shipwright-cleanup
description: "Clean up merged worktrees, branches, temporary instances, and drafts; clear screenshot temp dirs only after the task ends (PR merged or closed). Before deleting worktrees and branches, list them and wait for your confirmation. Use for: the task ended, or the workspace has piled up. Do not use for: deleting evidence before the task ends; plan files are never deleted."
---

# shipwright-cleanup

## When to use

When to use: the task has ended, or worktrees, simulators, and caches have piled up in the workspace.

When not to use: the task has not ended. Do not delete evidence then. Plans in `plans/` are never deleted, not even when done.

## Worktrees

Audit first, get human confirmation, and only then delete. Full steps in Worktree cleanup (`../../references/cleanup/worktree-cleanup.md`). The script is read-only and deletes nothing itself:

```sh
references/cleanup/worktree-audit.sh [-b <pr-base-ref>] [repo-path]
```

The path is relative to the shipwright repo root. Add `-b` when PRs do not merge into the default branch.

1. Record `df -h /`, run the script. Categories come from `git worktree list`; do not type paths by hand.
2. Buckets are only suggestions. User-pinned worktrees and sessions still in progress take priority. When the script marks a still-pinned worktree as safe, the pin wins.
3. For `verify-recent-chat` and anything uncertain, dispatch an independent worker to read the session logs and confirm whether it is still in use.
4. For `wip:N` show the diff first and wait for a decision. Uncommitted changes are gone once deleted. `scratch:N` may be discarded, but name the files.
5. Before deleting worktrees and branches, list them and wait for user confirmation. After confirmation, `git worktree remove --force <path>`; if the directory remains, clear ignored build output, then `git worktree prune`. Branch refs remain, so commits are not lost. Deleting branches is a separate confirmation.
6. Simulator clones and package caches the user named may be cleared. Caches not named are left alone.

The reply states disk usage before and after, how much was reclaimed, what was deleted, and a one-line reason for each item kept.

## Evidence

While the task is in progress, verification cleanup deletes only the instances and drafts started this time. Killing by process name is not allowed. After deleting, confirm the evidence is still there. Rules in Evidence retention (`../../references/cleanup/evidence-retention.md`).

The task ends when the PR is merged or the task is closed. Then delete the whole `/tmp/shipwright-<plan-id>/`, and the eval's `/tmp/shipwright-eval-<plan-id>/`.

Do not delete PR attachments, key screenshots kept in `.shipwright/evidence/` when there is no PR, `plans/`, or HTML result pages that already embed screenshots.

A cloud session's `/tmp` disappears with the session. Upload and embed key screenshots before that. This does not change the rule "do not proactively delete before the task ends".
