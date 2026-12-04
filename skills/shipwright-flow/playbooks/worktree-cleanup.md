# Worktree and simulator cleanup

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`audit`**. Record disk usage and use `../../shipwright-cleanup/SKILL.md` with `../../../references/cleanup/worktree-audit.sh` on a compatible shell. Pass the actual PR base with `-b` when it is different from the default. Enumerate paths from `git worktree list`. Classify each by size, age, merge state, edited or scratch files, PR state and last active session. Use native equivalents for unsupported host commands and report gaps.
2. **`confirm`**. Treat audit buckets as suggestions. Check pinned and active sessions and inspect project-scoped recent activity for uncertain paths. Keep in-use or pinned worktrees. List tracked edits before any decision, and list scratch paths by name. Give the exact proposed removal set to the operator. Use the existing cleanup confirmation gate for removal. An audit-only request stops here with its findings.
3. **`remove`**. Remove only the confirmed paths using the local cleanup procedure and host filesystem safety checks. Retain branch refs unless separately granted. For the source's macOS simulator example, inventory the `testing` devices and remove only the approved disposable set. Keep other simulator data, caches and evidence outside this grant unless named.
4. **`verify`**. Re-list worktrees and retained evidence. Report before/after disk use, removed paths and reasons for each hold. State which host-specific checks could not run.
