# Execution efficiency, evidence reuse, and structural migration

Read when reviewing several batches of changes, renaming or migrating directories, or when repeated verification or unusual time costs appear. What is reduced is repeated setup, rework from missed checks, and repeated explanation; established checks and acceptance cannot be weakened.

## Continue from the current stage

Reuse the task's repo, platform entry points, tool capabilities, grant scope, instructions already read, and the next action. Reread relevant parts only when the version, instructions, or capabilities changed; when resuming across contexts, first read the short state and needed evidence, and reuse review context that still applies.

Keep the current task brief with its effective user amendments, matched method, scope, candidate, completion conditions, and existing check commands. A new phase does not require loading every skill again. At handoff, pass that brief and reachable, version-bound pointers to the relevant material. Transfer required uncommitted inputs too. Fix unavailable pointers rather than asking the receiver to infer missing requirements.

When a connector already covers the operation, do not probe or install another CLI. Before calling, check parameters against the current tool description; when one capability is missing, add only that capability. Limit file searches by directory/type; for long logs, first extract a summary, failure locations, and counts; do not dump full logs, dependency directories, or secrets into context.

Good: an existing connector can read the PR and CI, so reuse it; when push-event queries are missing, add only the matching read-only entry point.
Bad: rereading all references, enumerating all tools, or rechecking every platform CLI on every resume.

## Isolate contexts and read narrowly

Apply three-plane context isolation so the main thread keeps summaries and verdicts, not bulk. The full pattern is in `./principles/guard-the-context-window.md`.

- **Read-Only Explore plane.** Give cross-module reconnaissance and unfamiliar large files to a read-only `explore` subagent that returns a 30–50 line structured summary with exact `file:line` pointers. Read the pointed-to lines, not the files.
- **Targeted reading.** For a known target, `grep -n` first, then `read(offset, limit)` a bounded window around the exact lines. For an unfamiliar large file, extract an outline with `grep` (for example `^func |^type |^export |^#{1,3} `) instead of dumping the full file.
- **Log redirection.** Send verbose build, test and lint output to a log under `.shipwright/evidence/`, read the exit code, and inspect only `tail -n 25` or the error lines in the main conversation. Open the full log only when its conclusion or coverage is in doubt; failures and unknown results stay visible.
- **Same-worktree Stage Relay.** Keep `1 PR = 1 worktree = 1 branch`. A PR spanning two or more submodules or phases keeps one owner and worktree and runs as a relay of clean 30–50 turn sessions, one per logical commit. Each commit is the handoff that resets conversational history, so no coding session carries unbounded accumulated history.
- **Independent Verifier/Tester plane.** Coding sessions stay on code, unit tests, static checks and commits. Hand heavy live, container or browser acceptance gates to a separate zero-history Verifier/Tester worker that returns the command, observed result and verdict for the candidate SHA. This keeps author and verifier separate without bloating the coding context.

Good: a verifier returns `PASS` with the command and tested head while the full log stays in a file under `.shipwright/evidence/`.
Bad: pasting a 4,000-line test log into the coding session, or reading a 2,000-line module end to end to find one symbol.

## Execute once through the trusted entry point

Reuse the project's runnable native checks. Create a project verification skill only when the needed operation has no repeatable entry point. With lifecycle enforcement active, use `check --task TASK --spec -` for the first execution, supplying the actual argv, assertions, inputs, and verifiers. Use its returned check id for a necessary rerun. Do not run natively first and repeat unchanged work only to register it. Host output cannot be retrospectively promoted into canonical proof.

The result gives the outcome, necessary diagnostics, evidence references, asset facts, and `maintenance.view_ref`. Read a full log when its conclusion or coverage needs investigation. Compact output must retain failures and unknown results. Submit asset decisions against that view with `complete --session SESSION --task TASK --review -` after the final relevant edits and checks. The program derives machine fields and runtime evidence. Reference its returned records and output files directly. Use a separate capture only for interface or external artifacts the runner did not collect. Do not copy internal snapshots or construct runtime paths. The contract and JSON examples are in `./verification-lifecycle.md`.

Evidence reuse requires equivalent source and test inputs, verifier, command, task generation, and declared environment. A changed dependency, toolchain, PATH, configuration, or uncertain environment needs the affected checks again. Reviewers independently inspect the actual diff, assertions, and coverage while reusing valid execution evidence. New risk still requires new experiments.

## Check execution entry points before structural migration

When directories, modules, resources, or test discovery paths change, build a short old location → new location → consumers → verification entry point map, separating what is migrated, kept, and thin compatibility entry points. Check the material currently tracked by Git; historical archives keep their original times and meanings.

| Entry category | Must check | Matching verification |
|---|---|---|
| Source dependencies | imports, dynamic module names, relative resource roots | Actual install/load, related callers |
| Commands and processes | CLI, background jobs, subprocesses, management and acceptance scripts | The commands as written; run from outside the repo when needed |
| Tests and CI | Discovery directories, registration lists, CI paths | Confirm the actual executed count is non-zero; the exit code alone is not enough |
| Build and delivery | Package discovery, module lists, resource copying, protect/package choices | The actual content of the final artifact and startup consumption |
| Deployment and config | Host paths, container paths, config consumers | Redacted fixture parsing; needed real-run verification |
| Current docs | Commands and prerequisites in links, code blocks, and tables | Check link existence and command runnability separately |

First search for references of the same class within this impact, and handle all confirmed instances at once. Do not treat "the link still exists" as "the command runs"; do not mechanically change an old test directory into another directory with no assertions.

Good: after tests move into the component directory, fix the discoverer, CI, and README commands together, run the commands in the docs, and record the counts.
Bad: round one fixes source imports, round two only then finds the build list, round three finds the README runs zero items; each round fixes only the one line that was pointed out.

## First state which evidence is invalidated

Every fix round first lists: what changed → which check inputs changed → what must be rerun → which original evidence still holds. Judge by actual call/input relations, not just file extensions or lines changed.

| Actual change | Verification to add first | Reuse condition |
|---|---|---|
| Explanatory text or doc commands | Links, the commands as written, the stated prerequisites | Product/build inputs unchanged; existing run proofs can be reused |
| Production logic, state, or protocol | Related normal/failure/concurrency cases, then regression per project rules | Evidence for unaffected independent components can be kept |
| Build, deployment, or resource inputs | Artifact content, config consumption, and affected startup chains | Old artifacts cannot be kept just because business source did not change |
| Only a merge commit added, with the same tree | Check the combination, target baseline, and required merge checks | Do not rebuild an identical image; platform-required CI must still be met |

The project's established local and CI checks run as usual. An independent reviewer may check the author's exact-version evidence and separately run key targeted probes; with no new risk, do not duplicate the full regression to prove independence. Locate failures first and keep the original results; a flaky case may be rechecked alone, but cannot overwrite the failure record or claim a full pass that was not run.

Good: when only a doc command is fixed, run the command and check the new CI, keeping the verified image whose inputs did not change.
Bad: rebuilding the same image and rerunning all tests every discussion round, or skipping required CI because it passed locally.

## Separate baseline formatting drift from functional edits

On Windows with `core.autocrlf=true`, Git can show line-ending-only changes, or warn about LF-to-CRLF conversion, for files nobody edited. Record this drift as baseline formatting noise in the plan's Current state or run record, naming the affected files, and keep it separate from functional edits. Confirm with `git diff --stat`, `git diff -w` and `git ls-files --eol` before classifying a hunk. Scope checks then judge functional content, so a CRLF/LF-only diff neither pollutes the context nor is misclassified as an out-of-scope edit. Do not commit a whole-file line-ending rewrite to silence the noise unless the plan lists it.

Good: listing the affected files once as CRLF baseline noise, then checking the remaining functional hunks against the writable scope.
Bad: pasting a whole-file red/green diff into the context, or reporting a line-ending-only diff as an out-of-scope edit.

## Parallelism and attributing time

Required local checks run as the project arranges. CI and independent AI review usually run in parallel; the agent handles any failure, and only after both pass on the current version does final human review begin. Do not stop independent material preparation to wait for CI.

Record time, owner, version, and result links at stage start/end or when key tools return. Separate execution, queueing, waiting for business decisions, explanation Q&A, and on-site results; these categories can overlap, so run durations cannot be summed into wall-clock time. When fine-grained timing is missing, state the interval and the uncertainty; do not extrapolate unmeasured savings percentages.

When a step clearly exceeds the normal range observed for this project, say whether it is stuck on code, dependencies, queueing, or orchestration, and keep doing independent work; do not promise completion within a fixed number of minutes without basis, and do not hand ordinary technical troubleshooting to the user.

Good: report CI's create-to-finish interval while noting that several PRs' CI overlapped; list time for user decisions and explanation material separately.
Bad: claiming the whole three hours were spent running tests, or attributing all repeated follow-up questions caused by an unclear process to user waiting.
