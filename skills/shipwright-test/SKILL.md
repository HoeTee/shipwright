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
| Lint and type checks | The project's existing tools with caching + diff-scoped incremental execution; same command locally and in CI |
| Unit | Vertical-slice TDD: one failing case per thin behavior slice first; build writes it |
| Property / fuzz | Mandatory on serializers, parsers, redactors/sanitizers, encoders, and state compaction/merging (see `references/layers.md` for ecosystem tools + universal 15-line seeded loop fallback) |
| Characterization tests | Pin existing behavior before touching structure |
| Interface / contract | Inputs, responses, errors, permissions, side effects |
| Integration | Fields, state, and failure propagation across real components |
| Wire / protocol replay | Realtime voice, WebSocket, SSE, or bidirectional streaming wire frames + correlated backend receipts |
| Behavioral eval suite | Compact 5–10 scenario pinned benchmark; runs only when prompts, context builders, or model routing change |
| Idempotency & recovery boundary | DB migration double-execution, ordered service restart/self-healing, external dependency/proxy outage recovery |
| End-to-end | `verify-<app>` (Layer 2 holdout, read-only to feature/bug Workers), 0 uncaught console/runtime errors, evidence kept per rules |
| Visual parity | `references/visual.md` |
| Performance | shipwright-perf |
| Formal | shipwright-prove-create / shipwright-prove-maintain (`HIGH`-tier concurrency/state/retry/lease/sync invariants) |
| UAT | shipwright-signoff, shipwright-deploy |
| Build and deployment fit | shipwright-deploy |

## Universal Fast & Robust Protocols (Language-Agnostic)

- **Fast static checks (3 steps)**: (1) Reuse the project's existing linter and typechecker with the exact same command locally and in CI. (2) Always enable caching and diff-scoped incremental execution so repeat agent turns stay fast. (3) If cold or repeat checks hurt turn latency and the ecosystem has a faster native/compiled drop-in, recommend adopting it; otherwise rely on the language's native incremental compiler. Concrete language examples live in `references/layers.md`.
- **Property / fuzz testing (3 steps)**: (1) Trigger on any diff touching serialization/deserialization, redaction/escaping, parsing/formatting, or state compaction/merging. (2) Use the ecosystem's standard property/fuzz library (table in `references/layers.md`). (3) Universal zero-dependency fallback for any unlisted language: write a 15-line deterministic seeded random-input loop (500–2,000 iterations) that asserts the invariant and prints the failing seed on counterexample for deterministic replay.

## Test Gardening ("Pulling Weeds")

Run this 3-step cleanup after repeated bug classes, slow test loops, or repo audits:

1. **Scan for 3 weed classes**: (a) implementation-, CSS-string-, or HTML-snapshot-coupled tests; (b) global fake-mock integration suites that distort production behavior; (c) orphaned low-value tests.
2. **Delete & replace**: delete pure weeds completely so future agents stop copying them; replace fake integration mocks on critical user funnels with real-surface `verify-<app>` E2E checks.
3. **Measure delta**: report before/after test count and wall-clock runtime to confirm the verification loop is leaner and faster.

## 3-Layer Persistence & Holdout Isolation

See `references/layers.md` for full details:
- **Layer 1 (beside code)**: lean invariant, unit, and property/fuzz tests asserting public contracts only.
- **Layer 2 (isolated holdout in Git)**: `.shipwright/e2e/`, `.shipwright/formal/` (legacy `e2e/`, `formal/`), `.agents/skills/verify-<app>/` (or repo-declared `qa` zone)—**read-only to ordinary feature/bug coding Workers** ("run the exam, never edit the exam to pass"); updated only via dedicated `shipwright-verify-maintain` / `shipwright-prove-maintain` commits.
- **Layer 3 (ephemeral, NEVER in Git)**: screenshots, recordings, raw traces, and scratch repros in `.shipwright/evidence/` (`.gitignore`) or `/tmp/shipwright-<plan-id>/<sha7>/`.

## TDD

When the user explicitly asks for a failing test first, or this bug has a cheap, clear test path, follow `references/tdd.md`. First see it fail for the expected reason, then change product code, then see it pass.

When the path needs a big fixture setup, fragile doubles, a very slow end-to-end, production-only state, or would be deleted right after writing, do not force a test. Use the nearest executable check instead, and write down why.

## Coverage

When an audit or review asks which untested code is dangerous, read `references/coverage.md`. Having no single command that tells whether the repo works is the first gap before a risky change.

## Evidence

The directory is `/tmp/shipwright-<plan-id>/<sha7>/`. File names are `<kind>-<slug>.<ext>`. Kinds are `before`, `after`, `variant-a`, `baseline`, `diff`, `lane01`–`lane10`, `review`.

Key screenshots and videos have secrets masked first, then shipwright-ship uploads them as PR attachments, and the links are recorded in the plan's evidence appendix. Without a PR, store them in `.shipwright/evidence/<plan-id>/<sha7>/`, which stays in `.gitignore`. Evidence does not enter Git history.

## Hosts

All supported hosts share these notes. The prose does not name host-specific tools or hardcode a single language's test framework. Browser and surface drivers use the project's existing method (see `references/layers.md` for defaults). HTML result pages go to shipwright-recap. Reports, progress pages, and explanation pages themselves are not screenshotted.
