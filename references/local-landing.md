# Land work from multiple worktrees into a local repository

When a multi-worktree task is meant to deliver code to a local checkout, record the destination's absolute worktree root and checked-out branch before dispatch. Use the destination the user named. If it is unclear, resolve it before landing and keep independent work moving. Keep this destination distinct from the worker and integration worktrees in the brief. A review-only or integration-only request stops at the requested boundary.

1. **Collect the results.** In the existing handoff, record the full SHA for each completed worktree in the requested delivery. Use the results from the tasks the user asked to deliver, including any they explicitly named from earlier runs. Mark any result held at an explicit review stop as pending. Local landing uses the existing merge grant for the recorded destination.
2. **Check the destination.** Inspect its actual root, checked-out branch, HEAD, index, and affected files. Compare the live HEAD to the recorded destination before merging. Keep unrelated staged, unstaged, and untracked files. Record the starting status and verify preservation after landing, including fingerprints for local files you set aside. Preserve overlapping edits before reconciliation. Compare them with the candidate so an already incorporated edit does not get reapplied over a newer result. Verify a new combined candidate if delivery must incorporate additional edits or diverging destination commits. If reconciliation is blocked, preserve those inputs and report the gap.
3. **Land in the checkout.** After conflict checks pass, merge the completed branches in order into the named worktree. If using a verified integration branch, check that every expected worker commit is an ancestor of its head, then merge that head once. For a fast-forward, run `git -C "<absolute-destination>" merge --ff-only <verified-full-SHA>`. For a direct branch merge that needs a merge commit, run `git -C "<absolute-destination>" merge --no-edit <worker-SHA>` and verify the resulting combination before delivering or building from it. Use Git's checked-out operation so the branch, index, and working files advance together. If the operation fails or its result is unclear, inspect the destination before retrying.
4. **Verify every delivered commit.** In the check below, pass `--require-ancestor` once per expected worker commit, even when merging an integration branch. Any missing commit leaves delivery incomplete. For an authorized squash or cherry-pick, verify the transferred changes and record the mapping, then pass the resulting commit. Record the observed HEAD, ancestry and file checks in `acceptance.evidence`. When a build or run is in scope, resolve the entry point from this checkout and verify the resulting artifact's source revision or affected behavior. Report the destination, branch, landed SHA, and any pending result.

```text
python "<shipwright-root>/scripts/check_local_landing.py" --destination "<absolute-destination>" --branch <branch> --before <pre-merge-destination-SHA> --candidate <verified-candidate-SHA> --require-ancestor <worker-SHA-1> --require-ancestor <worker-SHA-2>
```

For a verified combined commit that differs from the candidate, also pass `--landed <verified-combined-SHA>`.

5. **Auto-clean verified merged temporary worktrees.** Right after the check passes, remove only the task-created temporary worker worktrees with `../scripts/cleanup_merged_worktrees.py`. Pass the same destination, branch, and landed SHA, plus one `--worktree` per path. The script deletes a worktree only when it is registered, unlocked, an ancestor of `--landed`, and strictly clean (`wip:0`), and it keeps every branch ref. It deletes nothing when the destination branch or HEAD differs, and it skips anything else with a reason. Never auto-delete pre-existing, user-owned, locked, unmerged, or dirty worktrees; those stay with Worktree cleanup (`./cleanup/worktree-cleanup.md`). Run `--dry-run` first when the set is unclear. On Windows, release handles first per that playbook.

```text
python "<shipwright-root>/scripts/cleanup_merged_worktrees.py" --destination "<absolute-destination>" --branch <branch> --landed <landed-SHA> --worktree "<absolute-worker-worktree-1>" --worktree "<absolute-worker-worktree-2>" [--dry-run]
```

Report `deleted`, `skipped`, and `pruned` from the JSON output with the landing result. Keep local landing within the requested scope. Push, PR merge, deployment, branch deletion, and removal of any other worktree are separate operations.

## Non-local (remote) repositories

When the repository being updated is not a purely local checkout—for example, when work targets a remote branch or pull request on GitHub, Gitee, or another remote Git host—**do not auto-merge**. After pushing or opening the PR and verifying checks, **proactively ask the user to confirm whether to merge** (presenting the target repository, branch/PR link, head SHA, verification/CI status, and change summary) and wait for explicit confirmation before merging or pushing a merge to the remote target branch.
