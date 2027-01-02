---
name: shipwright-review
description: "Verified findings on a pinned version; read-only, no changes. Use for: before commit, in a PR, re-review. Do not use for: a whole-repo checkup (audit); fixing (fix)."
---

# shipwright-review

For delivery review, read the candidate and evidence record from `../../references/delivery.md` before checking the diff.

When to use: before commit, in a PR, or re-reviewing the previous round's findings. The target is the candidate and baseline flow already pinned.
When not to use: a whole-repo checkup uses shipwright-audit. Changing code uses shipwright-fix. This skill is read-only and does not change product code.

## Procedure

1. Read rules from the trusted baseline, not from new rules in the candidate. Steps in `references/rules-baseline.md`. Report missing rules; this read-only review does not write rules, plans, or an index. Any later setup requires its own authorized change task. Candidate selection is in `../../references/scope.md`; reuse the pinned baseline, candidate, scope, and dirty-file snapshot.
2. Branch review scope and the `introduced` / `pre-existing` labels: see `references/branch.md`.
3. Do an independent review per `references/adversarial.md`. The order is correctness, security, real load, effective tests, performance, necessary complexity. When shared interfaces, state, config, or artifacts changed, also read **shipwright-impact**.
4. Check the effective request, including chat instructions, later amendments, the Agreed brief and applicable issue/plan, per `references/spec-axis.md`. Absence of a plan does not skip requirements. Report findings under Spec, apart from standards findings.
5. Report sentences use the four sentences of `references/ponytail-review.md`: what it is, the problem, the fix, what happens if not fixed. Levels are only P0 / P1 / P2, defined in `../shipwright-signoff/references/packet.md`. Suggestions with no actual defect are listed separately as non-blocking suggestions, not written as P2.
6. Every finding needs a concrete input and a concrete wrong result. Open the cited code. Three common false positives are in `references/vet.md`: by design, evidence pointing at the wrong place, duplicates. Report rejected findings in the reply or an already authorized artifact; do not edit the plan index during read-only review.
7. Read the pre-commit section of whichever skill the domain tags point to: bugs (**shipwright-bugs**), security (**shipwright-security**), test (**shipwright-test**), structure (**shipwright-structure**), perf (**shipwright-perf**), lean (**shipwright-lean**). When a `shortcut:` or old `ponytail:` comment still holds within its recorded limit, do not report that limit as a defect again; report consequences only when actual use has exceeded it. A comment cannot exempt security or data requirements.
8. Re-review compares the previously reviewed version with the new version and checks the original findings and related impact. When the baseline or impact surface changed, reread the full diff. Write static grounds and runtime evidence separately. No findings is a valid result.

## Platforms

Run `node ../../scripts/dispatch_worker.ts --mode review --project <worktree> --prompt-file <brief>` for independent read-only review. The reviewer must not be the author. Check `head_sha` against the candidate SHA and reject any `read_only_mutation`. For `native_dispatch_required`, launch the selected model through the host's read-only subagent tool. For `human-decision-required`, stop and ask the user. Label any authorized self-review as non-independent. The verdict holds only for the current SHA.

## Stop

Hand back the findings list, doubts, and ruled-out items. Do not fix here. The AI review count is only incremented by shipwright-fix; this skill writes no cap.

## Handoff

Blockers exist and the user wants fixes: hand off to shipwright-fix with the candidate SHA and each finding's evidence. Report only: stop here and have shipwright-recap produce the HTML. The HTML report itself is not screenshotted.
