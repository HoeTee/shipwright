# Opening a PR

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`prepare`**. Verify the PR grant and current local evidence under `../../../references/delivery.md`. If publishing is outside scope, hand back the verified local result. Work from a feature worktree off trunk, or from the parent branch for a dependent follow-up. Preserve unrelated edits. Organize authorized commits into small, landable units. Use `../../shipwright-write/SKILL.md` to tighten the text and `../../shipwright-comments/SKILL.md` before review.
2. **`describe`**. Follow `../../shipwright-ship/references/opening.md`. Use a Conventional Commit title such as `fix(parser): reject an empty option name`. Keep the body under about 40 lines. Use Why, What changed, Scope, Tradeoffs, Blast Radius and Verification in that order, dropping empty sections. Include only material tradeoffs. Put longer proof in reachable links.
3. **`publish`**. Use `../../shipwright-ship/SKILL.md` with the requested stop at opening. Reconcile prior attempts and use the external operation check before push and creation. Prefer the available built-in PR tool and set `draft: false` for ready delivery. Otherwise use the resolved forge. On GitHub omit `--draft`, or on Origin set `--status open` when Origin resolves the repo. Observe an explicit draft or human-review stop. Read back the PR URL, head, base and readiness.
4. **`return`**. Report the PR and matching evidence. End the opening method here. Run `./babysit.md` only when follow-through is already authorized.
