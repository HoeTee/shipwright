---
name: shipwright-land
description: "Merge-readiness check: confirm that a non-author verified the version the way a user would, bottom up, with a matching patch-id, then report which PRs you can merge. It never merges. Use for: human review passed and you want to know what is ready to merge. Do not use for: merging; the user always clicks merge."
---

# shipwright-land

When to use: shipwright-signoff recorded the human pass verdict, and the user wants to know which PRs are ready to merge.
When not to use: the user asks the agent to merge. Say that the merge is the user's click, and give the readiness report instead.

## Procedure

1. First pin the platform: GitHub uses `gh`; use `origin pr` when available and the repo resolves, and keep that choice for the following operations. Graphite is not required. Full steps in `references/shipping.md`.
2. For each PR, someone who did not write the code runs it on the real interface the way a user would and gives PASS, PASS+NOTES, or FAIL. The verdict is written on that PR and bound to the patch. Green CI and bot approvals are not this verdict.
3. Report as ready only the consecutive passing run starting from the bottom. PRs that pass above one that does not must wait. A PR that does not depend on the code below may be retargeted to trunk, but needs a new verdict first.
4. Before reporting a PR as ready, compare the verdict's SHA with the current head using `scripts/patch_id.py`. Same patch-id: the verdict stands. Different: check whether only tests, docs, or lint config changed; if code changed, a new verdict and new checks are needed. `--allow-noise` lets through only differences in tests, docs, and lint config.
5. Report bottom up: the user merges the lowest ready PR first. After the user reports a merge, read back its state (`gh pr view <pr> --json state,mergedAt,baseRefName`). Retarget and push a child only within the existing stack-maintenance grant; otherwise report the needed operation. For a permitted rewrite, use an explicit lease naming that destination and its verified expected SHA, then decide by patch-id whether its old verdict still holds.
6. During the check, do not change other branches or baselines. Version changes after human review: see `references/after-review.md`. When a new commit affects a reviewed verdict, add verification and ask a human to look at the affected parts again.
7. For a batch of parallel PRs, look at the combined result before reporting it ready. The steps are only in `references/batch-ci.md`. After the user merges, confirm trunk CI is green.

## Stop

The ready run is reported, or you hit the first PR without PASS / PASS+NOTES. Never run a merge command, never arm auto-merge, never approve, and never bypass protections with admin rights. Do not delete branches by default. The guard hook (`../../hooks/guard/guard.py`) blocks merge commands.

## Handoff

Reply with which PRs are ready to merge and in what order, who gave each verdict, the patch-id result, and what is still missing above. The user clicks merge. After the merge, a release goes to shipwright-deploy, and post-merge plan status goes to shipwright-reconcile.
