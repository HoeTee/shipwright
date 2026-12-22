# Worktree and instance cleanup

This is the playbook that deletes user state with no code review to catch a slip. The gates below are the review.

1. Snapshot and audit. Record `df -h /`, then run `node references/cleanup/worktree-audit.ts` from the shipwright repository root:

   ```sh
   node references/cleanup/worktree-audit.ts [-b <pr-base-ref>] [repo-path]
   ```

   The script is read-only. It never deletes. Without `-b` it checks `MERGED` against `origin/HEAD`, so pass `-b origin/<branch>` when pull requests target another branch. It reads paths from `git worktree list`, never from a hand-typed path, because a typed `myrepo-worktrees/x` misses a worktree that lives somewhere else. See encode lessons in structure (`../principles/encode-lessons-in-structure.md`). It classifies each worktree by size, age, merge state, uncommitted work, pull-request state, and the newest chat that touched it, then suggests a bucket. The transcript scan is slow, so run it in the background. See build the lever (`../principles/build-the-lever.md`).

   The script looks for transcripts under Claude Code's project directory and under two other hosts' session directories that group by project. Codex and OpenCode do not group sessions by project, so the script does not search them. For those hosts, ask the user which chats are still pinned or active instead of guessing from a global scan.

2. The bucket is advice, not permission. The pinned and active chats are the real artifact. See prove it works (`../principles/prove-it-works.md`). Get that set from the user and cross-check every candidate. The script has marked `safe` a worktree the user had pinned, so the pinned set wins.

3. Verify usage before deleting. For every `verify-recent-chat` row, or anything you doubt, send independent workers to read the transcripts and report whether the chat is pinned or ongoing and which worktrees it touches. Transcripts are bulk. See guard the context window (`../principles/guard-the-context-window.md`). A pinned chat can spawn extra worktrees that are in use even when their names never appear in the sidebar. Pick each worker's model from the shipwright model settings.

4. Pause on irreversible loss. `wip:N` is N tracked uncommitted edits. Show the diff and get a decision first. Removing a clean worktree is recoverable from its branch. Uncommitted work is gone. `scratch:N` is untracked throwaway, safe to drop, but name the files. Clean, merged, and not-in-use may proceed. `wip` and in-use pause.

5. Prune the confirmed set. Show the list and wait for the user to confirm before you delete a worktree or a branch. Task-created worker worktrees that passed the landing check take the automatic tier below. Per confirmed path, `git worktree remove --force <path>`. If the directory survives on ignored build artifacts, remove that directory, then `git worktree prune`. Branch refs survive that, so no commits are lost. Deleting a branch is a separate confirmation. Confirm with `df -h /` and list the worktrees again. On Windows, release the handles first; see the next section.

6. Simulators and other reclaimers. Simulators are often the next largest win, on a machine that has them: `xcrun simctl --set testing delete all` (cloned test devices), `xcrun simctl delete unavailable`, and `xcrun simctl runtime list` then `runtime delete <id>` for old runtimes. More when the user asks: Xcode `DerivedData` and `iOS DeviceSupport`, a host's local state backup that the user names, and package caches (pnpm, uv, brew, yarn). Clear only caches the user has not said to keep.

Reply with `df -h /` before and after, the space reclaimed, the worktrees pruned, and a one-line reason for each one held back (in use by which chat, or uncommitted work).

## Two tiers: automatic and confirmed

Worktree removal has two tiers. The tier follows who created the worktree and what has been verified about it.

- **Automatic**: only a temporary worker worktree this task created, after `../../scripts/check_local_landing.py` verified its commits as ancestors of the landed SHA and the worktree is strictly clean (`wip:0`, `scratch:0`) and unlocked. Run `../../scripts/cleanup_merged_worktrees.py` with the destination, branch, landed SHA, and one `--worktree` per path, per Local landing (`../local-landing.md`). The script re-checks the destination HEAD, registration, lock, ancestry, and cleanliness, skips anything that fails with a reason, keeps branch refs, and never kills a process. On Windows, complete the handle release order below before it runs. Report the JSON `deleted`, `skipped`, and `pruned` lists.
- **Human confirmation still mandatory**: pre-existing or user-owned worktrees, worktrees a pinned or active session uses, unmerged or dirty (`wip:N`) worktrees, and every branch deletion.

## Windows: release handles before removal

Windows does not delete a directory while a process holds a handle on a file inside it or uses the directory as its working directory. `git worktree remove --force <path>` then fails with "The process cannot access the file because it is being used by another process", `open in another program`, or `Permission denied`. After the user confirms the list, and before the removal command, in this order:

1. Stop every monitor, watch, or babysit loop that targets the worktree. Stop the loops this task started, by process ID. A loop the user started is the user's to stop; name it and wait.
2. Close every shell, terminal, editor, and language server whose working directory is inside the worktree. A shell that only sits in the directory is enough to block removal. Close the ones this task opened and list the others for the user.
3. Release worker ownership. Run `worker-release` for the worker that owns the worktree, or tear down that active worker, so no worker still treats the path as its workspace.
4. Run `git worktree remove --force <path>`. If the directory survives on ignored build artifacts, remove that directory, then `git worktree prune`.

When the removal still fails, troubleshoot without deleting or killing anything:

- List the owners read-only. Sysinternals `handle.exe "<worktree-path>"` prints every handle under that path with its process ID. PowerShell finds the processes started against the path: `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*<worktree-path>*" } | Select-Object ProcessId, Name, CommandLine`.
- Report each owner by process ID, name, and command line. Stop only a loop or shell this task started, by process ID, after its command line confirms it targets the worktree. For a user's editor or terminal, say which window holds the directory and let the user close it.
- Retry `git worktree remove --force <path>` after the owner exits, and list the owners again before each retry.
- Never kill by process name. `taskkill /IM node.exe`, `taskkill /IM python.exe`, or ending every editor process closes unrelated user applications and loses unsaved work. The rule in evidence retention (`evidence-retention.md`) applies here too.

## What this playbook does not delete

- Anything under `plans/`. Finished plans stay.
- Evidence the task still needs. See evidence retention (`evidence-retention.md`).
