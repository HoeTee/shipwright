# Shipwright project verification lifecycle

This file is the execution contract for local project assets. It does not modify or override a Shipwright skill, `skills/`, `references/`, `bootstrap/`, or `assets/`. Project business rules, checks, harness code, samples, and evidence remain in the project being worked on.

The canonical implementation is `../../scripts/verification_state.py`. Host adapters are thin translations of documented host events; they do not reimplement rules.

## H1-H4

- H1 scope: record the user turn first, without reopening historical work. The agent interprets the request and registers answer, plan, review, edit, or verify. Only current edit/verify work items prepare a baseline, inventory assets, read trusted rules, and select diff-triggered checks.
- H2 collect: execute the check through the canonical `check` entry point, which uses the existing runner to record the command, exit status, output digest, objective evidence files, input version, and verifier version. A stderr line is a signal, not a rule. Host observations are corroboration, not required-check proof.
- H3 housekeeping: review every project asset class and whether the task creates knowledge or needs a new asset. Submit one review bound to the returned maintenance view. Changed or uncertain assets need explicit decisions; trustworthy unchanged or absent classes can derive `unchanged` only after that review.
- H4 validate: require the needed executions, input and verifier version equivalence, valid evidence, complete accounting, local references, and byte limits. Interrupted tasks stay incomplete and resumable.

Verification stages remain `active -> awaiting_housekeeping -> complete` with `blocked` when a gap cannot be closed. Work-item lifecycle is separate: `active / suspended / closed`. A closed user-resolved item can retain incomplete verification. Only H4 success gives `verified_complete`; closing does not create a passing execution.

## State and evidence

- Task state: `.shipwright/state/<task>.json`
- Session scope: `.shipwright/state/sessions/<session>.json`
- Evidence: `.shipwright/evidence/<task>/<snapshot-version>/`
- Agent trace: `.shipwright/runtime/traces/<run-id>/`, metadata and references only
- Runtime ignore: `.shipwright/.gitignore` (state, evidence, plugin log)
- Project rules: `AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, `.shipwright/reliability.md`
- Harness: `.shipwright/harness/`
- Regression cases: `.shipwright/regressions/`
- Project verify skill: `skills/verify-*/SKILL.md` or the equivalent `.opencode`, `.claude`, `.agents` location

Result files under `.shipwright/state`, `.shipwright/evidence`, and `.shipwright/runtime` are excluded from the snapshot and from check version hashing. Writing a result therefore does not invalidate the business evidence it describes. Changing a declared input, verifier, harness file, verify skill, check command, or declared execution environment does invalidate the affected evidence. Uncertain environment equivalence does not justify reuse.

## User intent and persisted fields

The agent interprets natural-language intent; hooks do not cancel work by keyword matching. The user does not need to type IDs or commands. A new user prompt records a pending turn and a source reference, then supplies these commands as agent context. Pending and read-only turns store metadata without capturing project files. Registration of an edit, verify, or plan captures its baseline before supported writes:

```text
python scripts/verification_state.py --project PROJECT start-turn --session SESSION --turn PROMPT_ID --source PROMPT_ID
python scripts/verification_state.py --project PROJECT turn --session SESSION --turn PROMPT_ID --purpose answer
python scripts/verification_state.py --project PROJECT turn --session SESSION --turn PROMPT_ID --purpose plan --path plans/
python scripts/verification_state.py --project PROJECT turn --session SESSION --turn PROMPT_ID --purpose edit --work-item TASK
python scripts/verification_state.py --project PROJECT close --task TASK --outcome user_resolved --source PROMPT_ID --reason "User ended this issue"
python scripts/verification_state.py --project PROJECT suspend --task TASK --source PROMPT_ID --reason "User paused this issue"
python scripts/verification_state.py --project PROJECT resume --task TASK --session SESSION --source PROMPT_ID
python scripts/verification_state.py --project PROJECT status --session SESSION
python scripts/verification_state.py --project PROJECT complete --session SESSION
```

Session JSON stores `current_turn.id`, `current_turn.purpose`, `current_turn.registration`, `current_turn.source_prompt_id`, `current_turn.work_item_ids`, `current_turn.paths`, a bounded baseline for edit, verify, and plan turns, and `sources`. Work-item JSON adds `lifecycle_version`, and `lifecycle.status`, `reason`, `source_prompt_id`, `updated_at`, `generation`, and `history`. Existing `checks`, `executions`, and true `completion` are retained. The lifecycle commands require a current recorded user source associated with that item; tool output, quoted repo text, and automatic hook prompts are not user closure grants.

The session gate returns `reply_allowed` separately from `verification_passed`. An answer, plan, cancelled-item report, or review can end while a historical item remains unverified. Supported host write tools require current registration, and a plan permits only its declared document paths. Plan snapshot differences outside its declared paths produce a `scope_paths_changed` warning. Answer and review turns do not capture project files or claim project-change coverage. The snapshot records changed paths and cannot identify who changed them. Inspection is bounded, records its limits, and does not cover opaque external effects or a change restored before inspection. Incomplete coverage produces a warning for non-edit replies. Neither warning verifies a product change. Active edit/verify items still require passing checks and complete snapshot coverage.

Schema-1 tasks receive an additive lifecycle migration with immutable original bytes under `.shipwright/state/backups/` and a migration marker under `.shipwright/state/migrations/`. Session-named old tasks become historical references, not automatic current bindings. Resume increments generation and requires fresh canonical executions; late previous-generation results remain evidence but cannot satisfy the resumed checks or reopen a closed item. Keep original state backups and all new evidence when rolling back the plugin and session indexes together.

## Commands

Reuse the project's existing runnable check. At the first verification, submit its semantic specification to `check --task TASK --spec -` through stdin. The program supplies the schema and default check id, then defines and executes it through the existing runner. Adapt this example to actual existing paths and behavioral assertions.

```json
{"argv":["python","-m","unittest","discover","-s","tests","-v"],"assertions":["the existing behavior assertions pass"],"inputs":["src","tests"],"verifiers":["tests"],"min_tests":1}
```

The public specification requires `argv`, `assertions`, `inputs`, and `verifiers`. Optional fields include `id`, `kind`, `cwd`, and `min_tests`. Each `argv` element is one literal argument, without shell quoting or operators. A file may replace `-` when the specification already exists. Save the returned check id for a necessary rerun.

```text
python scripts/verification_state.py --help
python scripts/verification_state.py --project PROJECT prepare --task TASK --mode edit
python scripts/verification_state.py --project PROJECT check --task TASK --spec -
python scripts/verification_state.py --project PROJECT check --task TASK --id CHECK_ID
python scripts/verification_state.py --project PROJECT complete --session SESSION --task TASK --review -
python scripts/verification_state.py --project PROJECT inventory
python scripts/run_opencode_verified.py --project PROJECT --task TASK --mode edit --message "TASK"
python scripts/run_opencode_verified.py --project PROJECT --task TASK --mode review --message "REVIEW"
```

The check result returns its actual outcome, executed count, necessary diagnostics, evidence references, asset facts, and `maintenance.view_ref`. Inspect all H3 classes below after the final relevant edits and checks. Consider new rules, verification notes, tests, or other assets even when a class was absent. Supply the returned view reference and your decisions to `complete --review -` through stdin.

```json
{"view_ref":"<maintenance.view_ref>","reviewed_all_assets":true,"basis":"<review of every class and the need for new assets or knowledge>","new_assets":"addressed","decisions":{"tests":{"status":"updated","note":"<what changed and why>"}}}
```

`new_assets` is `none_needed`, `addressed`, or `blocked`. Give a concrete basis for that judgment. `decisions` maps changed or uncertain asset classes to a `status` and a `note`. Allowed statuses are `updated`, `unchanged`, and `blocked`. Unresolved `blocked` decisions prevent completion. The program derives machine fields and unchanged rows only from trustworthy facts and the matching all-assets review. Runtime evidence is program-derived and read-only in this interface; do not submit hand-built runtime paths or snapshots. A source, asset, input, verifier, environment, or generation change invalidates the old view and requires a fresh judgment.

`complete --session SESSION --task TASK --review -` records that review, then runs the existing task and session validation in order. It does not execute checks. After success, no repeated `status` or validation call is needed to confirm the same result. `complete --session SESSION` runs only the final session gate and never invents a maintenance review. The wrapper and host final gates still apply after file operations. Legacy `run`, `define`, `finish`, `finish-session`, and per-asset `dispose` remain compatible. CLI output is compact by default; add `--verbose` to the subcommand for full baseline and history. Full state and evidence stay on disk.

`run_opencode_verified.py` is the noninteractive completion contract. It captures the real OpenCode session id, distinguishes process failure, absent plugin/state, and validator failure, and returns nonzero unless `finish` validates current evidence and upkeep. It may resume only the exact captured session, bounded by `--max-resumes` (default 1). A blocked result after retries is actionable and nonzero. Review mode writes no project state and rejects project mutations. Do not use a manual passed flag.

`check`, the legacy runner, and `observe` classify outcomes as `passed`, `expected_failure`, `unexpected_success`, `product_failure`, `environment`, `tool`, `unknown`, or `no_tests`. Zero discovered tests, an empty suite, a health endpoint, or a startup message is not behavioral proof. `classify` only permits correcting an execution to `product_failure`, `environment`, `tool`, or `unknown`; it cannot turn a result into `passed`.

When a check sets `min_tests`, both execution and H4 validation require an objective executed count at least that large. An insufficient or unrecognized count blocks. Choose the minimum from the suite's contract; a custom driver without an explicit minimum retains its ordinary assertion contract.

Recognized terminal counts include unittest, pytest, Jest, Vitest, Mocha, Rust, and verbose Go reports. Skipped tests do not satisfy an executed minimum. Inconsistent or multiple ambiguous summaries remain unknown. Use actual package paths for inputs and verifiers, including nested `tests`, `test`, `spec`, `specs`, `e2e`, or `__tests__` directories. A missing path or unknown report format is a gap, not a passing count.

Only a canonical runner execution proves a required check. `check` calls that runner directly; it does not retrospectively trust native terminal text. Host `observe` data cannot overwrite a failed runner result, even if the host omits an exit code or claims success in text. State and evidence writes are excluded from the snapshot and version hashes, so recording them does not invalidate the proof.

At H4 the current diff is rechecked against reliability triggers. If a modified path now matches a trusted item whose check was not selected, validation reports `reliability_refresh_required:<id>` and blocks until `select` (and execution) catch up. This prevents a trusted check from disappearing merely because `prepare` was not rerun.

## Asset classes for H3

Every class is present in the task inventory. `maintenance.assets` reports `unchanged`, `changed`, `absent`, or `unknown` facts and coverage completeness. Absence says what exists, not whether a new asset is needed. Only an explicit all-assets review can authorize deriving unchanged rows; incomplete baselines cannot justify that derivation.

| Class | Typical paths | Lifecycle |
|---|---|---|
| agents | AGENTS.md, CLAUDE.md | Update only when commands, paths, entry points, or trusted sources change |
| review | REVIEW.md | Merge genuinely new review policy, severity, evidence, or intentional-behavior exceptions |
| reliability | .shipwright/reliability.md | Keep a diff-triggered check index; merge, revise, or retire with a source |
| verify | skills/verify-*/SKILL.md equivalent | Reuse first; create only when a real entry point is missing |
| features | verify skill features/ | User path, prerequisites, operation, expected result, side effects, evidence |
| harness | .shipwright/harness/ | Drivers, diagnostics, setup, isolation, cleanup, minimal usage notes |
| tests | existing tests/, specs/, e2e/ | Keep native layout and CI discovery; add assertions, generators, comparison tests |
| regressions | .shipwright/regressions/ | Only confirmed problems with an old version or old result basis |
| runtime | .shipwright/state, .shipwright/evidence | Objective run record, evidence, interruption, resumption |
| dependencies | existing manifests, locks, ignore rules | Update only when a tool or storage policy actually changes |

Reliability entries are a project-owned executable index. A minimal machine-readable block is:

```json
{"items":[{"id":"storage-load","trigger":["src/storage/**"],"behavior":"old records still load","check":"python -m unittest tests.test_storage","pass":"exit 0 and legacy fixture loads","kind":"unit","inputs":["tests/test_storage.py"],"source":"confirmed contract"}]}
```

REVIEW.md carries judgment for reviewers and may cite a reliability id instead of duplicating the same rule.

## Composable testing methods

E2E, property, and differential are executable methods, not three mandatory stages. Use any combination that the project requirement and risk justify.

- E2E: drive the real entry point; assert the user-visible result and side effects. Save the command, prerequisites, and evidence.
- Property: define a valid input domain and a property such as roundtrip, invariant, idempotency, or equivalence. Keep the seed or minimum failing input for replay.
- Differential: compare a trusted reference and the changed implementation on the same input. Predeclare allowed differences; an old defect is not the answer.

A feature map entry names the user path, prerequisites, operation, expected result, side effects, evidence, and any unreachable reason. A passed driver process is not the same as a passed feature.

## Host wiring

- OpenCode 1.19.x: the installed plugin uses `chat.message` for H1, `experimental.chat.system.transform` to expose the lifecycle and task id before verification, `tool.execute.after` for H2, and `event` (`session.idle`) for H4. OpenCode has no native blocking Stop hook. The plugin performs an explicit continuation by calling `client.session.promptAsync` with the validator findings, bounded by `max_continuations`; it also logs every error under `.shipwright/state/plugin.log`. This prevents a silent skip in interactive use but cannot stop `opencode run` from exiting successfully first. Use `scripts/run_opencode_verified.py` for noninteractive enforcement: it sets the task id/mode before H1, suppresses idle self-continuation, validates after the process, and resumes only the captured session a bounded number of times.
- OpenCode interactive review: the plugin keeps an ignored session index, with no edit work item or required checks. Standalone review execution keeps its read-only mutation checks. Review does not introduce Git-visible project files or require product asset maintenance.
- A substantive edit with no required checks cannot complete: `finish` reports `no_checks_defined`/`no_required_checks`, and the wrapper refuses it even if state was forged as complete.
- Claude Code: `UserPromptSubmit`, `PostToolUse`, and `Stop`. `Stop` uses the documented block decision, and `stop_hook_active` prevents an infinite loop.
- Codex: `SessionStart` exposes the saved scope summary. `UserPromptSubmit` records the current turn and tells the agent to run `complete` and address actionable findings before replying. `PreToolUse` advises the agent about current scope requirements without denying the call. `PostToolUse` observes bound checks and adds context alongside the original tool output when a recognized verification command fails or Codex omits its exit status. `Stop` runs `stop-session` to check completion freshness and records findings or errors locally in `.shipwright/state/adapter.log`. The verification adapter emits no Stop continuation. Canonical verification decisions and the separate command guard keep their existing behavior.
- Cursor: `beforeSubmitPrompt`, `postToolUse`, and `stop`. `stop` returns `followup_message`; `loop_count` and the configured `loop_limit` bound retries.

Fixture tests exercise the documented event shapes. A fixture pass is not live host acceptance. Live validation must state exactly which host events actually fired and which response was observed.

## Error handling and misses

- Expected failure, environment failure, tool failure, product failure, and unknown are recorded distinctly.
- A confirmed product defect can become a regression with `regression --confirmed --old-version ... --source ...`; an unconfirmed guess stays pending.
- A miss needs a confirmed problem plus the previous version or result that should have caught it.
- A confirmed miss should change the selection, execution, or interpretation stage that failed. It should not automatically add a global rule from one stderr line.

## No-op and resumption

- If nothing relevant changed, submit the matching all-assets review with a specific basis. Do not create AGENTS, REVIEW, reliability, harness, or regression files just to show activity; still consider whether this task produces knowledge that needs one.
- Interactive read-only turns can store an ignored session index, but create no edit obligation or final-maintenance requirement. The standalone wrapper reports `read_only_no_change` or refuses `read_only_mutation`.
- If a task is interrupted, `status` reports it as incomplete. Running `prepare` again resumes the same task without discarding evidence; `finish` can pass after the remaining upkeep. The OpenCode wrapper resumes the exact captured session, never `--continue`.
- Different work-item ids have separate state files; session ids route turns rather than identify every task in a long conversation. Evidence from another item or earlier resumed generation is not proof for the current item.
- An edit task with no required checks is blocked; a no-op that runs nothing cannot masquerade as completed substantive work.

## Candidate and completion reuse

Git candidates include tracked and non-ignored untracked files, plus explicitly declared check inputs and verifiers even when Git ignores them. Required files retain readability and size checks. Non-Git candidates retain bounded conservative enumeration. Old incomplete baselines remain incomplete.

One completion computes a candidate manifest and shares its asset facts and check versions throughout validation. `context --session SESSION` reads lifecycle metadata without validating the project. `stop-session --session SESSION` checks the current candidate and execution evidence against the last completion fingerprint. An unchanged fingerprint reuses that result. Changes require fresh completion. Stop does not rerun tests.
