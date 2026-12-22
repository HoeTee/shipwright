---
name: shipwright-cleanup
description: "Clean up merged worktrees, branches, temporary instances, and drafts; clear screenshot temp dirs only after the task ends (PR merged or closed). Before deleting worktrees and branches, list them and wait for your confirmation. Use for: the task ended, or the workspace has piled up. Do not use for: deleting evidence before the task ends; plan files are never deleted."
---

# shipwright-cleanup

## When to use

When to use: the task has ended, or worktrees, simulators, and caches have piled up in the workspace.

When not to use: the task has not ended. Do not delete evidence then; the automatic worktree tier after a verified local landing removes worktrees only. Plans in `plans/` are never deleted, not even when done.

## Worktrees

Removal has two tiers. Only a task-created temporary worker worktree that a verified local landing already merged is deleted automatically (Auto-clean after landing below). For everything else, audit first, get human confirmation, and only then delete. Full steps in Worktree cleanup (`../../references/cleanup/worktree-cleanup.md`). The audit script is read-only and deletes nothing itself:

```sh
node references/cleanup/worktree-audit.ts [-b <pr-base-ref>] [repo-path]
```

The path is relative to the shipwright repo root. Add `-b` when PRs do not merge into the default branch.

1. Record `df -h /`, run the script. Categories come from `git worktree list`; do not type paths by hand.
2. Buckets are only suggestions. User-pinned worktrees and sessions still in progress take priority. When the script marks a still-pinned worktree as safe, the pin wins.
3. For `verify-recent-chat` and anything uncertain, dispatch an independent worker to read the session logs and confirm whether it is still in use.
4. For `wip:N` show the diff first and wait for a decision. Uncommitted changes are gone once deleted. `scratch:N` may be discarded, but name the files.
5. Before deleting worktrees and branches, list them and wait for user confirmation; the automatic tier below is the only exception. After confirmation, `git worktree remove --force <path>`; if the directory remains, clear ignored build output, then `git worktree prune`. Branch refs remain, so commits are not lost. Deleting branches is a separate confirmation.
6. Simulator clones and package caches the user named may be cleared. Caches not named are left alone.

The reply states disk usage before and after, how much was reclaimed, what was deleted, and a one-line reason for each item kept.

### Auto-clean after landing

Allowed without asking only when every condition holds: this task created the worktree as a temporary worker workspace, `../../scripts/check_local_landing.py` verified its commits as ancestors of the landed SHA, and it is registered, unlocked, and strictly clean (`wip:0`). Then run `../../scripts/cleanup_merged_worktrees.py`:

```sh
python "<shipwright-root>/scripts/cleanup_merged_worktrees.py" --destination "<absolute-destination>" --branch <branch> --landed <landed-SHA> --worktree "<absolute-worker-worktree>" [--dry-run]
```

The script deletes nothing when the destination branch or HEAD differs, skips any worktree that fails a check and reports it in `skipped`, and keeps branch refs. Steps in Local landing (`../../references/local-landing.md`). On Windows, complete the handle release order below before it runs.

Human confirmation is still mandatory for pre-existing or user-owned worktrees, worktrees a pinned or active session uses, unmerged or dirty (`wip:N`) worktrees, and every branch deletion.

### Windows worktrees

Windows holds a handle on every file a running process uses, so `git worktree remove --force <path>` fails while a loop, shell, or language server still sits inside the worktree. Before removing a Windows worktree, in this order:

1. Stop every monitor, watch, or babysit loop that targets the worktree.
2. Close every shell, terminal, editor, and language server whose working directory is inside the worktree. A shell that only sits in the directory is enough to block removal.
3. Release worker ownership: run `worker-release`, or tear down the active worker that owns the worktree.
4. Run `git worktree remove --force <path>`, then `git worktree prune` once leftover ignored artifacts are cleared.

When Windows reports `open in another program` or `Permission denied`, list the owning processes read-only (Sysinternals `handle.exe "<worktree-path>"`, or a PowerShell command-line search scoped to that path), name them in the reply, and retry after the owning shell or loop exits. Never kill by process name: `taskkill /IM node.exe` closes the user's unrelated applications and editors. Steps in Worktree cleanup (`../../references/cleanup/worktree-cleanup.md`).

## Evidence

While the task is in progress, verification cleanup deletes only the instances and drafts started this time. Killing by process name is not allowed. After deleting, confirm the evidence is still there. Rules in Evidence retention (`../../references/cleanup/evidence-retention.md`).

The task ends when the PR is merged or the task is closed. Then delete the whole `/tmp/shipwright-<plan-id>/`, and the eval's `/tmp/shipwright-eval-<plan-id>/`.

Do not delete PR attachments, key screenshots kept in `.shipwright/evidence/` when there is no PR, `plans/`, or HTML result pages that already embed screenshots.

A cloud session's `/tmp` disappears with the session. Upload and embed key screenshots before that. This does not change the rule "do not proactively delete before the task ends".
