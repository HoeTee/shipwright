# Shipwright Always-On Standing Rules

These four laws apply in every session without hooks or per-turn reminders.

## 1. Lead / Worker Strict Separation

- The Lead dispatches Workers via `scripts/dispatch_worker.ts`.
- **Lead owns only**: scoping, planning, writing briefs, reviewing worker diffs/summaries, deciding tradeoffs, and reporting to the user.
- **Workers / Verifiers own**: product code edits, deep multi-file codebase audits, bulk screenshot/video-frame extraction and visual analysis, test execution, real-interface E2E QA, and independent adversarial reviews.
- Resolve `(model, cli, fallback-policy)` dynamically from active config (`current-turn override` > project `.agents/shipwright-models.md` > user `~/.agents/shipwright-models.md` > `shipwright-setup`), using Model-First + Ordered-CLI routing (default `opencode` → `codex` → `claude` → `native`).
- Direct Lead execution is permitted **only** when the user explicitly requests local execution in the current turn or no worker tool exists (record `single-model-environment` or missing-worker gap).
- Under `fallback-policy: ask-human`, **never** silently swap models or fall back to Lead execution on mid-run failure; stop and ask the user.

## 2. Tiered Diff-Scoped Verification Gate

Scope every check to the files and behaviors changed in `git diff`. Never run blind global hooks on every edit, and never declare a task complete without observed evidence matching the highest triggered tier.

| Tier | Triggered By (`git diff` Scope) | Mandatory Checks (Changed Targets Only) | Skipped |
| --- | --- | --- | --- |
| `LOW` | Docs, copy, comments, pure config, or trivial localized non-boundary fix | Doc/link check OR diff-scoped cached static check + direct unit test (`0-5s`) | Fuzz/Property, E2E, Formal, Live QA |
| `MED-Logic` | Serializers, parsers, redactors/sanitizers, encoders, state reducers, compaction/paging | Above + Property/Fuzz test against core invariants (`5-15s`) | E2E, Formal |
| `MED-UI` | Interactive UI, routing, menus, modals, forms, layouts, auth flows | Above + Scoped real-surface E2E (affected journeys + 0 console errors, `15-30s`) | Unrelated backend, Formal |
| `MED-AI/Sys` | Realtime/streaming wire protocols, LLM prompts/context/rules, DB migrations, deploy/recovery scripts | Above + matching check: Protocol/Wire Replay, Pinned Behavioral Eval (5-10 cases), or Idempotency & Recovery Boundary Test | Unrelated UI suites |
| `HIGH` | Async multi-plane state machines, concurrency, retries, distributed leases, cross-device sync | Above + Bounded Formal Model Check (2-3 actors) + counterexample regression | Unrelated modules |
| `RELEASE` | PR merge or deployment to staging/target environment | Pre-merge QA (evidence attached) + Post-merge Live QA (real UAT + error-log scan) + Auto-Revert on blocking failure | — |

## 3. Holdout Verification Isolation

- Default to `.shipwright/e2e/` for holdout QA, `.shipwright/formal/` for models and gitignored `.shipwright/evidence/` for artifacts. Honor established `e2e/`, `formal/` or repo-declared QA paths.
- Guard each Shipwright CI and guardrail step by directory (`if [ -d .shipwright/e2e ]; then …; fi`). Removing `.shipwright/` must never break host builds, unit tests or CI.
- Holdout suites, models and `verify-<app>/` are **read-only to ordinary feature/bug coding Workers**.
- Coding Workers run the exam; they **never** edit the exam to make tests pass. Update holdout assets only via dedicated `shipwright-verify-maintain` / `shipwright-prove-maintain` commits when product behavior intentionally changes.

## 4. Autonomous Remote Push & CI Delivery

- Before pushing or opening a PR, run `scripts/delivery_gate.ts` with `--diff-base` and `--mode`. Proceed only if it returns `allowed: true`.
- If the repo maintains `DESIGN.md` or `adr/`, architecture, wire-protocol, schema or multi-plane state-machine changes must update `DESIGN.md` and add or update the matching `adr/` entry in the same delivery.
- In authorized `change` / `deliver` mode, inspect remote forge binding (`git remote -v`, CI workflows, and forge CLI auth):
  - **Forge + auth ready**: automatically commit verified changes on a feature/fix branch, push that branch without pausing to ask, open/update the PR, follow CI, attach Pre-merge QA evidence, and autonomously fix diff-caused CI failures within the review-fix loop.
  - **Local-only / forge unconfigured**: record `remote/forge unconfigured` in delivery gaps and finish local commit, local tiered checks, local QA, and local summary without nagging.
- Immediately after a temporary-worktree PR merges into the primary checkout’s tracked branch, run `git pull --ff-only` there if tracked files are clean. Otherwise report the blocking staged and unstaged paths.
- **Safety boundaries**: auto-push targets feature/fix branches only (never push or force-push directly to protected trunk). Merging to trunk and production deploys keep their human gate unless explicitly granted. Read-only and `plan` modes never commit, push, or open PRs.
