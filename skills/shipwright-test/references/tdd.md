# TDD

Use this section when the user explicitly asks for TDD, a failing test first, or a regression test before fixing a bug, and there is a clear, cheap test path.

When fixing such a bug, first turn the bad behavior into an executable check, then change product code. The target is one regression test aimed at this bug: it fails before the fix and passes after.

When there is no cheap path, do not force a test. When the existing means need a big fixture setup, fragile doubles, very slow end-to-end infrastructure, production-only state, vague repro steps, or large unrelated fixture changes, skip the new test and use the nearest useful verification instead.

## 4-Step Vertical-Slice TDD Loop

Use this tracer-bullet cadence for features and multi-step bug fixes so design emerges from real behavior instead of horizontal speculation:

1. **Slice vertically (Tracer Bullet)**: Never write all backend layers, all frontend layers, or all tests horizontally up front. Cut one thin end-to-end behavior slice at a time.
2. **Name public seam → Write ONE RED test**: State the observable public contract or user behavior boundary; write 1 minimal failing test; run it and confirm it fails for the expected reason.
3. **Write minimum GREEN code**: Implement only what makes that single test pass.
4. **REFACTOR → Next slice (and reuse as Gardening ruler)**: Clean up only after green, then repeat for the next thin slice. Reuse the exact same public-behavior-only standard when auditing existing tests during Test Gardening ("pulling weeds").

## Workflow

1. **Understand the bug.** Write down the expected behavior, the current behavior, the affected path, and the smallest observable repro.
2. **Pick the narrowest executable check.** Prefer unit, component, integration, or regression tests already used on this path. When no practical path is visible, do not build one from scratch just to complete the process.
3. **Write the failing test first.** Add the smallest test aimed at this bug. The test states the expected behavior, not a mirror of the current implementation.
4. **Run the new test before changing product code.** Confirm it fails for the expected reason. If it passes, or fails for an unrelated reason, fix the test or the repro first, before touching the implementation.
5. **Fix the bug.** Use the smallest product change that meets the expected behavior, and keep the neighboring contracts intact.
6. **Run the regression test again.** Confirm it now passes.

## When a failing test is impractical

Before another reproduction attempt, classify its last failure: did the affected behavior run and contradict the hypothesis, did the test setup fail first, or did the environment prevent execution? Repeated setup failures with no new business evidence call for a different setup or entry point, not more temporary infrastructure. Reuse an existing test, narrow the check, or use a lower-level executable path. Keep the original-interface coverage gap visible; a substitute passing does not prove the unavailable surface passed. Do not impose a fixed retry count on useful investigation.

Example: a component repro repeatedly fails while compiling its temporary harness. Reuse the repository's working component fixture before adding another configuration. Counterexample: the fixture runs and reveals a different slot transition; that is new business evidence and warrants continued investigation. If symlink permissions block CLI integration tests, run reachable checks and report integration as unverified rather than changing expectations to make the substitute pass.

Use the nearest executable regression check instead: a targeted script, a manual repro command, browser automation, a snapshot comparison, a log assertion, or a narrowed integration check.

Better no new test than a bad one. A bad test mainly tests doubles, hard-codes implementation details, depends on timing or unrelated global state, builds expensive infrastructure for one small fix, or should be deleted once it has proven the fix.

Three bad tests to catch in review:

- **The expected value repeats the code.** The test computes its expected value the same way the product code does, so it passes by construction. Use a known literal instead: `assert total([10, 5]) == 15`, not `assert total(items) == sum(i.price for i in items)`.
- **The test is tied to the inside.** It asserts which private helper was called, how often, or in what order. A refactor that keeps the behavior breaks it. Assert what a caller can observe.
- **All tests first, all code later.** Writing every test before any code fixes the design before the first test has taught you anything. Write one failing test, make it pass, then write the next one.

## Guardrails

- Do not change the test to accommodate a wrong implementation.
- Do not loosen existing assertions unless the expected behavior really changed, with a clear reason.
- The regression test locks only this bug. Do not overhaul fixtures or widen unrelated coverage along the way.
- When the bug is flaky, make the test as deterministic as possible and state which signal it locks.
- When the bug exposes a whole class of failures, land this targeted regression first, then consider other cases of the class.

## Report

Write evidence in the reply, not just conclusions:

- The test or executable check that failed before the fix, and the failure it produced.
- The test run that passed after the fix, and the neighboring verification done.
- When you cannot produce pre-fix failure evidence, say why, and name the nearest regression check used instead.
