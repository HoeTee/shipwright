---
name: shipwright-signoff
description: "Prepare the human final-review packet (P0–P2, key excerpts, explainer, evidence); interaction changes attach screenshots and a 30–60 second video; record your verdict. Use for: all technical checks passed, before merge. Do not use for: fixing problems, which is fix."
---

# shipwright-signoff

When to use: required checks pass, blockers are cleared, and a human must make the last judgment before merge.
When not to use: when blockers still need fixing, go back to shipwright-fix. This skill does not merge or deploy.

Both the human final review and the HTML page stay. The page is a report and is not screenshotted. Screenshots of the product interface may be embedded in the page.

## Procedure

1. Prepare one page of material per `references/packet.md`: target, goal and scope, unresolved P0/P1/P2 counts and itemized findings, key excerpts and the seven explainer questions, technical evidence, business results, and questions that need a human decision. With zero findings still write `P0: 0 · P1: 0 · P2: 0`. Silence and "seen it" are not a pass. The user agreeing to the approach does not mean the implementation is accepted.
2. Give the same verdict in chat. Generate the HTML with `scripts/render_html.mjs` at the repo root; do not move the renderer into this directory. Draft and commands: see `references/html.md`; content model: see `../../references/html-explainer.md`; page checks: see `../../references/progress-interaction.md`. You may also write the draft with `scripts/render_signoff.py` and then call that renderer. When Node is missing or rendering fails, state what is missing and still give the chat result.
3. For interaction changes, attach this candidate's key screenshots and a 30–60 second video per `references/interaction-gate.md`, with secrets masked, in the PR, and record them in the plan's evidence appendix. Without a PR, write them to `.shipwright/evidence/<plan-id>/<short-sha>/`, which stays gitignored. Stop at mergeable and wait for the verdict.
4. When the number of real business tasks was never set, ask only once: "How many tasks should this real acceptance run?" Evidence fields: see `references/business-tasks.md`. Checks done only after release are marked pending acceptance, not passed, and do not replace required pre-merge checks.
5. Record the human's own words, the PR, commit, and evidence in the Run record's Human verdict. With a grant, write it to the PR, marked as recorded on their behalf, without impersonating anyone's Approve. When the platform requires a qualified person's approval, that person completes it on the platform.

## Stop

The human asks for changes: go back to shipwright-fix, keeping the original review count. The human passes it and asks for readiness: hand off to shipwright-land for its check. Platform approval belongs to reviewers. Signoff and task mode do not themselves grant landing. Record the verdict and checkpoint so shipwright-land can reconcile the exact candidate. Reuse existing publication grants without asking again.

A pass does not automatically become a release or deployment grant.
