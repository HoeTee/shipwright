---
name: shipwright-test
description: "Tests and verification: layers, TDD, testing behavior, evidence standards; owner of the shared evidence rules. Use for: any change. Do not use for: a real operation entry point, which is verify-create."
---

# shipwright-test

## When to use

Every change is verified by the layers, TDD, and evidence rules here. This skill sets the rules. build writes and runs the tests, and ship puts the same command into CI.

## When not to use

Reuse existing runnable native checks or verification notes that operate the needed behavior. When that operation has no repeatable entry point, hand off to shipwright-verify-create. Concurrency, state machines, money, and properties tests can hardly reach go to shipwright-prove-create. Performance numbers go to shipwright-perf.

## Rules

1. Test behavior that callers, users, or other services can observe. Principle test-behavior-not-implementation (`../../references/principles/test-behavior-not-implementation.md`), see the shared principles directory (`../../references/principles/README.md`).
2. Prove it with this commit's real artifact. Principle prove-it-works (`../../references/principles/prove-it-works.md`), in the same directory.
3. In a multi-step change, every step ends with an executable check; pass it before the next step. Principle sequence-verifiable-units (`../../references/principles/sequence-verifiable-units.md`), in the same directory.
4. Expectations come from the confirmed contract. Copying the current implementation's output as the expectation proves nothing.
5. Unit tests alone do not complete verification. Changes affecting an interface or output are run for real in that interface, with evidence kept.
6. The shared evidence rules are written only in the shared `../../references/evidence.md`. shipwright-test maintains that one. This directory's `references/evidence.md` is only a pointer.
7. For a tracked verification task, make the first execution a canonical `check --spec -` call. The JSON contract and completion path are in `../../references/verification-lifecycle.md`. Preserve failed results and rerun only when inputs changed or a coverage gap requires it; do not repeat a native pass only for registration.

## Layers

Layers, the verification matrix, check scope, unreachable external services, and evidence fields: see `references/layers.md`. Regression is not a separate layer.

| Layer | Who runs it |
| --- | --- |
| Lint and type checks | The tools the project uses now. Same command locally and in CI |
| Unit | A bug gets a failing case first. build writes it |
| Characterization tests | Pin existing behavior before touching structure |
| Interface / contract | Inputs, responses, errors, permissions, side effects |
| Integration | Fields, state, and failure propagation across real components |
| End-to-end | `verify-<app>`, screenshots kept per the evidence rules |
| Visual parity | `references/visual.md` |
| Performance | shipwright-perf |
| Formal | shipwright-prove-create / shipwright-prove-maintain |
| UAT | shipwright-signoff, shipwright-deploy |
| Build and deployment fit | shipwright-deploy |

## TDD

When the user explicitly asks for a failing test first, or this bug has a cheap, clear test path, follow `references/tdd.md`. First see it fail for the expected reason, then change product code, then see it pass.

When the path needs a big fixture setup, fragile doubles, a very slow end-to-end, production-only state, or would be deleted right after writing, do not force a test. Use the nearest executable check instead, and write down why.

## Coverage

When an audit or review asks which untested code is dangerous, read `references/coverage.md`. Having no single command that tells whether the repo works is the first gap before a risky change.

## Evidence

The directory is `/tmp/shipwright-<plan-id>/<sha7>/`. File names are `<kind>-<slug>.<ext>`. Kinds are `before`, `after`, `variant-a`, `baseline`, `diff`, `lane01`–`lane10`, `review`.

Key screenshots and videos have secrets masked first, then shipwright-ship uploads them as PR attachments, and the links are recorded in the plan's evidence appendix. Without a PR, store them in `.shipwright/evidence/<plan-id>/<sha7>/`, which stays in `.gitignore`. Evidence does not enter Git history.

## Hosts

Claude Code, Codex, and OpenCode share these notes. The prose does not name host tools. Browser operations use the project's existing method; otherwise Playwright. HTML result pages go to shipwright-recap. Reports, progress pages, and explanation pages themselves are not screenshotted.
