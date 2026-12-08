# Guard the Context Window

When: Use when context is filling up (large outputs, long files, repeated reads, fan-out)—route bulk to subagents and keep summaries in the main thread.

**Why:** Context overflow degrades reasoning quality, creates compression artifacts, and halts progress.

**Pattern:**
- **Size phases and cap scope.** Limit files per phase, set turn budgets, account for mechanism costs.

**Three-Plane Context Isolation.** Keep reconnaissance, coding, and heavy acceptance in separate contexts. The main thread keeps summaries and verdicts, not bulk.
- **Read-Only Explore Plane (`Explore`).** Delegate cross-module reconnaissance and unfamiliar large files to a read-only `explore` subagent. It returns only a 30–50 line structured summary with exact `file:line` pointers; the main or coding context then reads those lines, never the whole files. Without subagents, take the outline route below instead and say so.
- **Same-Worktree Stage Relay (`Stage Relay`).** Keep `1 PR = 1 worktree = 1 branch`. When a single PR spans two or more submodules or phases, keep the one owner and worktree but split execution into clean, short 30–50 turn sessions relayed across logical commits. Each logical commit is the handoff: the next session starts from zero history with the brief, the resume point and the commit SHA, so no coding session carries unbounded accumulated history.
- **Independent Verification Plane (`Verifier` / `Tester`).** Coding sessions do code, unit tests, static checks and commits. Hand heavy live, container or browser acceptance gates to a separate zero-history Verifier/Tester worker with the candidate SHA, product operation and pass condition. It returns the command, observed result and verdict, which enforces author/verifier separation without loading the stack into the coding context.

**Targeted Reading.**
- **Known target:** `grep -n` for the symbol or string first, then `read(offset, limit)` a bounded window around the exact lines.
- **Unfamiliar large file:** extract an outline with `grep` (for example `^func |^type |^export |^#{1,3} `), then read only the lines the outline points to, or delegate to the read-only `explore` subagent. Never dump a full file on a first pass.

**Log Redirection.** Redirect verbose build, test, and lint output to a log file under `.shipwright/evidence/` and read the exit code. Inspect only `tail -n 25` or the error lines in the main conversation; open the full log only when its conclusion or coverage is in doubt. Compact output must still keep failures and unknown results visible.

**Windows `core.autocrlf=true` Baseline Noise.** With `core.autocrlf=true`, Git can report every line of a file as changed, or warn about LF-to-CRLF conversion, for a file nobody edited. Record this line-ending drift as formatting baseline noise, separate from functional edits: list the affected files in the plan's Current state or run record, and confirm with `git diff --stat`, `git diff -w` or `git ls-files --eol` before classifying a hunk. Scope checks then judge functional content, so a CRLF/LF-only diff neither pollutes the context nor is misclassified as an out-of-scope edit. Do not commit a whole-file line-ending rewrite to silence it unless the plan lists that rewrite.

The context complement to the **prove-it-works** (`prove-it-works.md`) principle skill, which keeps each check real, and the **sequence-verifiable-units** (`sequence-verifiable-units.md`) principle skill, which gives each relay session a green boundary to hand off from.
