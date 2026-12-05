## Execute: dispatch and review

### Preconditions

- The repo is a git repository (worktree isolation requires it). If not: stop and say so.
- When a plan exists, its dependencies must show DONE in `plans/README.md`; run its drift check and reconcile stale excerpts before dispatch.
- On the existing obvious-change path without a plan, require the execution brief from `../SKILL.md`; plan/index checks do not apply. Preserve the same scope, grant, candidate, and verification checks.
- Pin the starting commit as the execution baseline and the returned commit as the candidate. Snapshot any authorized pre-existing working-tree content separately; a clean worktree alone proves no scope boundary.

### Dispatch

Resolve one authorized `implementation` worker using `../../../references/setup/models.md`. Dispatch in the isolated worktree only after verifying the tool, its accepted model request and write access. An unavailable worker leaves independence as a gap and allows any authorized local work to continue. In the preamble below, executor means the worker.

The subagent prompt must contain:

1. **The scoped execution brief, inlined.** Include the goal, effective requirements and every later user amendment, mode, authorized operations, pinned baseline/candidate, files in scope, completion conditions, matched method, check commands, known gaps, and STOP conditions. Give reachable, version-bound pointers to the relevant plan sections, source, and evidence. A worktree contains committed files only. Transfer required staged, unstaged, and new inputs into the isolated workspace and identify their snapshot. Confirm the worker can read them before dispatch. Repair an unavailable pointer or inline the necessary material. Inline a whole plan only when its relevant requirements cannot otherwise be preserved; do not copy unrelated history or raw logs.
2. The executor preamble:

> You are the executor for the task in the brief. Read the matched method and
> the referenced material needed for this scope. Follow the effective requirements.
> Run every required verification command and confirm the expected result before
> moving on. Touch only the files listed as in scope. If any STOP condition
> occurs, stop immediately and report. Do not improvise around obstacles.
> Commit in the isolated worktree only if the quoted grant includes committing.
> Otherwise return the uncommitted candidate with its file snapshot and diff.
> One override: SKIP the plan's instruction to update `plans/README.md` —
> your reviewer maintains the index. Before reporting, audit every claim in
> your report against an actual tool result from this session — only report
> what you can point to evidence for; if a verification failed or was
> skipped, say so plainly. When finished, reply with exactly the report
> format below.

3. The report format:

```
STATUS: COMPLETE | STOPPED
STEPS: per step — done/skipped + verification command result
STOPPED BECAUSE: (only if STOPPED) which STOP condition, what was observed
FILES CHANGED: list, including committed, staged, unstaged and new files
BASELINE: starting SHA
CANDIDATE: returned HEAD SHA plus working-tree snapshot when dirty
NOTES: anything the reviewer should know (deviations, surprises, judgment calls)
```


The four-step review and the APPROVE / REVISE / BLOCK verdict belong to shipwright-fix. Do not render that verdict here. Use `../../shipwright-fix/scripts/check_scope.py` against the pinned baseline and candidate before that handoff. Never substitute a bare `git diff` or `git status` for the complete scope check.
