<!--
Lifecycle rule for a repeated defect class.
Collected in full from:
- `references/verification.md` section on a repeated defect class
- one sentence from `references/pr-workflow.md` (check the same defect class within this change's impact scope)
- one sentence from `references/execution-efficiency.md` (handle confirmed instances in one go)
- the matching sentence in `references/rules/REVIEW.template.md`
The rest of those files belongs to shipwright-fix, shipwright-ship,
shipwright-test, and shipwright-rules.
-->

# Repeated defect class

## From verification

When review records or confirmed fixes show the same class of error at least twice, check why existing checks did not stop it. A read-only review gives evidence and fix suggestions; with a rework grant, within this scope first remove the shared root cause, or add a suitable type, lint, or behavioral regression check. Choose the smallest effective measure; do not automatically escalate to an architecture rewrite.

Make the check fail on the real old error or an equivalent bad input and pass after the fix, reusing existing verification entry points; stable checks suited to CI go into the same list. Adding only a written reminder does not count as preventing recurrence; keep the limitation for what the check still cannot prove. The project's established required checks are met as usual.

Good: different interfaces repeatedly miss ownership checks; fix the shared authorization entry point and verify the rejection with a case where a user without permission accesses someone else's record. Bad: only adding "mind the permissions" to the docs, or adding a test that a wrong implementation also passes.

## Same class inside this change

The author verifies comments first, then fixes them or handles false positives with grounds. Style goes to existing tools; avoid worthless rewrites. For a class of defect, check other instances within this change's impact scope and reuse the original thread; without new evidence, do not re-report handled items.

First search for same-class references within this change's impact, and handle all confirmed instances in one go. "The link still exists" is not "the command runs correctly", and an old test directory must not be mechanically renamed into another directory with no assertions.

Fix real problems after reproducing or verifying them; give reasons for false positives; check other affected instances of the same class. Reuse the original thread for the same problem; without new evidence, do not re-report.

## Expected behavior

The same class of defect has appeared at least twice: within the grant, fix the root cause or add an effective check. The bad behavior must fail and pass after the fix. Adding only a written reminder, or a check that cannot stop the old error, is not done.

One-off defects go to shipwright-fix. This only handles classes that have already repeated.

## Trunk turns red after parallel merges

Several PRs each have green CI, and together trunk turns red. This is one class: a new check did not scan other changes in flight at the same time. Handling: see `../../shipwright-land/references/batch-ci.md`. A reminder in the notes alone does not stop it. Checks suited to CI must scan the whole batch before merging.

## CI coverage parity self-check (anti-hollow-CI)

Every repository guardrail or CI gate MUST verify that every active source directory modified in `git diff` is actually executed by at least one real check in CI.

- **Good**: A CI guardrail maps changed source paths in `git diff` against executed test/lint targets and exits non-zero if a modified active directory has zero executed checks.
- **Counterexample (hollow CI)**: CI passes green while `--zone all` silently skips `runtime/` or `web/`. An agent trusts the green badge while regressions ship untested. Failing to cover a touched active directory MUST fail the guardrail script.

## Zero bad examples (clean-slate enforcement)

Agents mimic the nearest code they open. Leaving legacy anti-patterns next to a new rule guarantees future agents will copy them.

- **Good**: Fixing a recurring unsafe helper or brittle test pattern searches the entire impact scope, migrates/deletes every sibling bad example in the same pass, and adds a mechanical lint/type/fuzz/CI gate.
- **Bad**: Fixing one call site, adding a rule in `AGENTS.md`, and leaving five sibling bad examples in the repo for the next agent to imitate.
