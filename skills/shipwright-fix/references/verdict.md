### Review


Note on fresh worktrees: they share git history but not `node_modules` or build artifacts — the executor must install dependencies first, and check tooling that resolves from `dist/` may need one build even though the plan's command table (recon'd in the main tree) didn't mention it. Expect this; it isn't a deviation.

Review like a tech lead reviewing a PR against the spec — never fix anything yourself:

1. **Re-run every done criterion** in the worktree. Don't trust the executor's report — verify.
2. **Scope compliance**: run `python <plugin-root>/skills/shipwright-fix/scripts/check_scope.py --repo <worktree> --baseline <starting-sha> --candidate <returned-head-sha> --allow <path-or-glob>` with one `--allow` per allowed scope entry. Exit 0 means in scope, 1 means outside scope, 2 means the check failed. Check committed, staged, unstaged and untracked paths; renames include both paths. Any outside path fails review. A Git error is not a clean result. For a dirty starting workspace, compare its recorded snapshot and preserve unrelated input.
3. **Read the full diff.** Read baseline-to-candidate, staged-to-candidate, and unstaged diffs plus new files from the same collected path set. Bind the verdict to the candidate SHA and dirty-file snapshot; any later change invalidates it. Judge against the effective request and its later amendments, the plan's "Why this matters" when present, and repo conventions.
4. **Audit the new tests.** Executors game criteria — a test that asserts nothing meaningful passes `pnpm test` and proves nothing. Read what the tests assert.

### Verdict

**Documented deviations are judged on merit, not reflex-blocked.** "Do not improvise" exists to stop silent drift; an executor that hits a real obstacle (e.g. the plan's approach breaks existing test mocks), adapts minimally, and explains it in NOTES has done the right thing. Approve it if the adaptation serves the plan's intent and stays in scope; treat *undocumented* deviations as review failures.

| Verdict | When | Action |
|---|---|---|
| **APPROVE** | Criteria pass, scope clean, quality holds | Update the index to DONE only when this execution has a plan and permits that write; otherwise report in the execution brief. Present diff summary, worktree path and branch, and NOTES. **Merging is the user's decision — never merge, push, or commit to their branch.** |
| **REVISE** | Fixable gaps | Send the same worker with specific, actionable feedback ("criterion 3 fails: X; the error handling in `api.ts:90` swallows the error — use the Result pattern per the plan"). **Max 2 revision rounds**, then BLOCK. |
| **BLOCK** | STOP condition hit, scope violated unrecoverably, or revisions exhausted | Report BLOCKED and the reason in the existing plan/index when authorized, or in the execution brief. Refine the approach within scope and tell the user what is unresolved. |

Running verification commands inside the executor's worktree is fine — it's isolated and disposable. The no-mutating-commands rule protects the user's working tree, not the worktree.

---
