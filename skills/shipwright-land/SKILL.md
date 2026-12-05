---
name: shipwright-land
description: "Check merge readiness or land an exact verified candidate in an explicitly named local checkout or PR when authorized."
---

# shipwright-land

Use for readiness or explicitly granted landing. Record what the user requested and any human stop before proceeding. Apply `../../references/delivery.md` to the current candidate and observations. For a local checkout, use `../../references/local-landing.md`. Use the procedure below for PRs.

## Procedure

1. First pin the platform: GitHub uses `gh`; use `origin pr` when available and the repo resolves, and keep that choice for the following operations. Graphite is not required. Full steps in `references/shipping.md`.
2. For each PR, someone who did not write the code runs it on the real interface the way a user would and gives PASS, PASS+NOTES, or FAIL. The verdict is written on that PR and bound to the patch. Green CI and bot approvals are not this verdict.
3. Report as ready only the consecutive passing run starting from the bottom. PRs that pass above one that does not must wait. A PR that does not depend on the code below may be retargeted to trunk, but needs a new verdict first.
4. Before reporting a PR as ready, compare the verdict's SHA with the current head using `scripts/patch_id.py`. Same patch-id: the verdict stands. Different: check whether only tests, docs, or lint config changed; if code changed, a new verdict and new checks are needed. `--allow-noise` lets through only differences in tests, docs, and lint config.
5. Report bottom up. Land the lowest ready PR first. Once a merge is reported, read back its state (`gh pr view <pr> --json state,mergedAt,baseRefName`). Retarget and push a child only within the existing stack-maintenance grant. For a permitted rewrite, use an explicit lease naming that destination and its verified expected SHA, then decide by patch-id whether its old verdict still holds.
6. During the check, do not change other branches or baselines. Version changes after human review: see `references/after-review.md`. When a new commit affects a reviewed verdict, add verification and ask a human to look at the affected parts again.
7. For a batch of parallel PRs, check the combined result before reporting it ready. Follow `./references/batch-ci.md`. After a merge, confirm trunk CI.
8. For **authorized landing**, refresh the exact PR and head, candidate verification, independent verdict, required checks and repository approvals. Respect any unresolved human stop. Apply the merge operation check and use the forge's immediate merge with an exact-head precondition. On GitHub use the scoped PR, repository merge method and `gh pr merge --match-head-commit SHA`. Where the forge lacks an exact-head operation, return the readiness report for the operator. Read back the actual state and target base. Record queued work as pending and reconcile an uncertain result before retrying.

## Stop

Readiness stops at the ready run or first missing verdict. Landing stops at the requested boundary or any unfulfilled approval or check. Leave approval with reviewers and use repository protections. Branch deletion requires its own grant.

## Handoff

Reply with which PRs are ready or actually merged, who gave each verdict, the patch-id result and remaining gates. After the merge, a release goes to shipwright-deploy, and post-merge plan status goes to shipwright-reconcile.
