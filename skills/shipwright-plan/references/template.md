<!--
Shipwright adds Category `review` and `eval`, Domains, Run record, and Evidence appendix.
-->

# Handoff Plan Template

Every plan is written for an executor model that has **zero context**: it has not seen the advisor session, the audit, the other plans, or any prior conversation. It may be a smaller/cheaper model. Assume it is competent at following explicit instructions and weak at filling gaps, recovering from ambiguity, or knowing when to stop.

Three properties make a plan executable by a weaker model:

1. **Self-contained context** — everything needed is in the file: paths, code excerpts, conventions, commands.
2. **Verification gates** — every step ends with a command and its expected result. The executor never has to *judge* whether it succeeded.
3. **Hard boundaries and escape hatches** — explicit out-of-scope list, and "STOP and report" conditions instead of letting the model improvise when reality doesn't match the plan.

File naming: `plans/NNN-short-slug.md`, numbered in recommended execution order.

---

## Template

```markdown
# Plan NNN: <Imperative title - what will be true after this plan>

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat <planned-at SHA>..HEAD -- <in-scope paths>`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.
>
> **Context discipline**: For a known target, `grep -n` first, then read a
> bounded window around the exact lines (`read(offset, limit)`). For an
> unfamiliar large file, extract an outline with `grep` (for example
> `^func |^type |^export |^#{1,3} `) or delegate to a read-only `explore`
> subagent that returns a 30–50 line summary with `file:line` pointers — never
> dump the file. Redirect verbose build, test and lint output to a log under
> `.shipwright/evidence/` and read its exit code plus `tail -n 25` (or the
> error lines), not the full output. When this plan's PR touches two or more
> submodules, stay on the same worktree in Stage Relay: one logical commit per
> submodule, and a fresh 30–50 turn session started from that commit. Coding
> sessions do code, unit tests, static checks and commits; heavy live,
> container or browser gates go to an independent zero-history
> Verifier/Tester.

## Status

- **Priority**: P1 | P2 | P3
- **Effort**: S | M | L
- **Risk**: LOW | MED | HIGH
- **Gate Tier**: LOW | MED | HIGH — `LOW` closes with unit tests + static checks +
  lightweight independent review; `MED`/`HIGH` keep the full live gate (and
  perf gate when applicable), run by an independent zero-history Verifier/Tester
- **Depends on**: plans/NNN-*.md (or "none")
- **Category**: bug | security | perf | tests | tech-debt | migration | dx | docs | direction | review | eval
- **Domains**: bugs, security, test, structure, perf, lean (one or more)
- **Planned at**: commit `<short SHA>`, <YYYY-MM-DD>
- **Issue**: <GitHub issue URL - only when published via `--issues`; omit otherwise>

## Why this matters

2–5 sentences. The problem, its concrete cost, and what improves when this
lands. Written so the executor (and a human reviewer) understands the intent —
intent is what lets a correct judgment call happen when a detail is off.

## Current state

The facts the executor needs, inlined — never "as discussed" or "see audit":

- The relevant files, each with one line on its role:
  - `src/orders/api.ts` — order-list endpoint; contains the N+1 (lines 130–160)
- Excerpts of the code as it exists today (short, with `file:line` markers),
  enough that the executor can confirm it's looking at the right thing.
- The repo conventions that apply here, with a pointer to one exemplar file:
  "Error handling follows the Result pattern — see `src/lib/result.ts` and its
  use in `src/users/api.ts:40-60`. Match it."
- Any documented vocabulary or design constraints the plan must honor, inlined
  from the intent/design docs found in recon: the relevant `CONTEXT.md` terms
  the executor should use in names and comments, the `DESIGN.md` tokens/components
  to reuse, or the ADR whose decision this work must stay consistent with. Quote
  the specific lines — the executor has not read those docs.

## Commands you will need

| Purpose   | Command                  | Expected on success |
|-----------|--------------------------|---------------------|
| Install   | `pnpm install`           | exit 0              |
| Typecheck | `pnpm typecheck`         | exit 0, no errors   |
| Tests     | `pnpm test -- <filter>`  | all pass            |
| Lint      | `pnpm lint`              | exit 0              |

(Exact commands from this repo — verified during recon, not guessed.)

## Suggested executor toolkit

(Optional — include only when relevant skills/tools plausibly exist in the
executor's environment. Skip the section otherwise.)

- Skills the executor should invoke if available, and for what:
  "use `vercel-react-best-practices` when writing the memoization in step 3".
- Reference docs worth reading before starting, by path or URL.

## Scope

**In scope** (the only files you should modify):
- `src/orders/api.ts`
- `src/orders/api.test.ts` (create)

**Out of scope** (do NOT touch, even though they look related):
- `src/orders/legacy-api.ts` — deprecated path, scheduled for deletion;
  changing it wastes effort and risks the v1 clients still pinned to it.
- Any change to the public response shape — clients depend on it.

**Baseline formatting drift** (record when verifying scope; write "none observed" otherwise):
- <Files with line-ending-only diffs under Windows `core.autocrlf=true`, e.g.
  `src/orders/api.ts` — CRLF/LF only, no functional edit. This is baseline
  noise, not a scope escape; confirm with `git diff -w` or `git ls-files --eol`.>

## Git workflow

(Filled from recon — match the repo's observed conventions.)

- Branch: `advisor/NNN-<slug>` (or the repo's branch-naming convention if one is evident)
- Commit per step or per logical unit; message style: <match repo, e.g. conventional commits - include an example from `git log`>
- Stage Relay: when the PR touches >= 2 submodules, keep `1 PR = 1 worktree = 1 branch`
  and commit at each submodule boundary on this same worktree. Start a fresh
  30–50 turn session from each boundary commit with the brief and resume point.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: <imperative title>

What to do, precisely. Reference exact files/symbols. Include the target code
shape when it's load-bearing (the pattern to produce, not necessarily every
line). When a step requires a gate heavier than unit and static checks (live,
container, browser or perf; applicable to `MED`/`HIGH` plans), mark it
"Verifier/Tester" and name the product operation and pass condition that
worker returns a verdict for.

**Verify**: `<command>` → <expected output>

### Step 2: ...

(Each step small enough to verify independently. Order steps so the codebase
is never broken between steps when possible — e.g. add new path, switch
callers, then remove old path. Redirect long build/test/lint output to a log
under `.shipwright/evidence/` and read `tail -n 25` plus the exit code.)

## Test plan

- New tests to write, in which file, covering which cases (list them:
  happy path, the specific bug/regression this plan fixes, named edge cases).
- Which existing test to use as the structural pattern:
  "model after `src/users/api.test.ts`".
- Verification: `<test command>` → all pass, including N new tests.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0; new tests for <X> exist and pass
- [ ] `grep -rn "<old pattern>" src/` returns no matches
- [ ] Complete scope check passes against the execution baseline and returned candidate, including committed/staged/unstaged/new files (`skills/shipwright-fix/scripts/check_scope.py` from the plugin root; repeat `--allow` for each scope entry). A bare `git status` cannot detect committed scope escapes.
- [ ] Windows `core.autocrlf=true` baseline drift is recorded under Scope (or "none observed"); line-ending-only diffs are classified as formatting noise, not functional or out-of-scope edits
- [ ] Gate Tier honored: `LOW` closed with unit tests + static checks + lightweight independent verification; `MED`/`HIGH` closed by an independent zero-history Verifier/Tester on the live gate (no coding session bootstrapped a container/browser stack for a `LOW` fix)
- [ ] Verbose build/test/lint output was redirected to logs under `.shipwright/evidence/`; only `tail -n 25` or error lines were read into context
- [ ] Stage Relay boundaries committed on the same worktree when the PR touched >= 2 submodules (`1 PR = 1 worktree = 1 branch`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" doesn't match the excerpts
  (the codebase has drifted since this plan was written).
- A step's verification fails twice after a reasonable fix attempt.
- The fix appears to require touching an out-of-scope file.
- You discover the assumption "<key assumption>" is false.

## Maintenance notes

For the human/agent who owns this code after the change lands:

- What future changes will interact with this (e.g. "if pagination is added
  to this endpoint, the batching in step 2 must be revisited").
- What a reviewer should scrutinize in the PR.
- Any follow-up explicitly deferred out of this plan (and why).

## Run record

Append rows while the work is in progress. Do not rewrite earlier rows.

- **Mode**: read-only | plan | change | deliver
- **Engagement**: confirm | own | watch, and why (the user's words, or "no person present")
- **Agreed brief**: goal; each decision with its answer and who settled it (user, recommended, or repo fact); out of scope; the check that shows done
- **Assumptions**: each recommended answer taken without the user, marked reversible or one-way
- **Authorization**: the user's grant and authorized operations (local edit/checks, commit, push, comment, PR, deploy, deletion). Reuse existing grants without repeating permission questions. Own/change do not create remote grants; merge and approval remain human-only.
- **Effective requirements**: original request and later amendments; identify superseded requirements; hand these to the reviewer even when no issue or plan exists
- **Baseline**: `<merge-base SHA>`
- **Candidate**: `<worktree or branch>` @ `<SHA>`
- **Scope**: <paths>
- **Pre-PR iterations**: <execute/revise count before the PR; these are not AI reviews>
- **AI reviews since PR**: <count> / <cap>
  The cap is defined only in shipwright-fix (default 3) and may be changed verbally for one task.
- **Trend metrics**: <+/- lines>; tokens <n>; time <n>; AI reviews <n>; P0 <n> / P1 <n> / P2 <n>; rework after merge: yes | no
  Trend only. This row does not measure skill versus no skill.
- **Verification evidence**: commands, results, and times that were actually run
- **Report**: plans/reports/NNN-<slug>.html
- **Open decisions**: <question> (recommendation: <answer>)
- **Human verdict**: pending

## Evidence appendix

- **Branch**: advisor/NNN-<slug>
- **SHA**: <candidate sha>
- Each key screenshot or video: the PR attachment URL, and where it appears (PR description or comment)
- When there is no PR: `.shipwright/evidence/NNN/<sha7>/` (that directory stays gitignored)
```

---

## Index file

The `plans/README.md` template is `index.md`. Copy that file into the target repository. Do not store live plans in this plugin.

## Quality bar — check before finishing each plan

- Could a model that has never seen this repo execute this with only the plan file and the repo? If any step requires knowledge from the advisor session, inline that knowledge.
- Is every verification a command with an expected result, not a judgment ("make sure it works")?
- Does every step name exact files and symbols, not "the relevant module"?
- Are the STOP conditions specific to this plan's actual risks, not boilerplate?
- Would a reviewer reading only "Why this matters" + "Done criteria" understand what they're approving?
- No secret values anywhere in the file — locations and credential types only.
- "Planned at" SHA is filled in and the in-scope paths in the drift check match the Scope section.
