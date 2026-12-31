## Engagement

Engagement decides how you resolve open decisions. Mode sets the task's change boundary. Operation grants record which actions the user authorized. These are separate fields in the Run record; trunk merge and production deployment still require explicit grants.

Pick the engagement in this order:

1. The user named it. "Ask me first" → confirm. "Use your judgment" or "I won't reply" → own. "Watch this repo" → watch.
2. Nobody is present: `claude -p`, `codex exec`, `opencode run`, the Cursor CLI, a schedule, CI, or an eval harness → own.
3. A person is present, and a decision would change the result or be hard to undo if guessed wrong → confirm. Otherwise → own.

| Engagement | How it asks | How it ends |
| --- | --- | --- |
| confirm | **shipwright-clarify** asks numbered rounds, each question with a recommended answer, at most 3 rounds. | Record settled decisions. Unanswered consequential decisions remain pending; continue work independent of them. |
| own | It does not ask. Each question takes its recommended answer. | Each assumption is in the Run record and in the PR's `## Tradeoffs`, marked reversible or one-way. |
| watch | **shipwright-watch** asks only in issue comments, with numbered questions, recommended answers, and `needs-info`. | It opens its own PR, follows CI and comments, and stops at mergeable. |

In chat, a clarification, correction, status request, silence, or unrelated reply is not consent. Only an explicit delegation such as "you decide" transfers the identified decision to own. "Continue" authorizes work already settled; it does not silently select unanswered options. A partial answer settles only its named questions. Reaching three rounds does not create permission. For example, "what does B mean?" asks for an explanation and leaves the choice pending.

When a step asks the user, first check whether the current request or existing grant already settles it. Do not ask again for authorized work. For unresolved choices, confirm asks in the next **shipwright-clarify** round; own chooses within the existing scope and grant and records the assumption; watch comments within its authorized issue/PR scope and moves on. None of these expands an operation grant. The Always pause list below holds in every engagement.

The never-block-on-the-human principle applies to own and watch. confirm is the exception the user asked for.

## Grants

| Mode | confirm | own | watch |
| --- | --- | --- | --- |
| read-only | report after the round | report | not used |
| plan | write `plans/` after the round | write `plans/` | not used |
| change | Authorized local work after the Agreed brief | Authorized work within scope | Authorized watch work, one open PR at a time |
| deliver | ready for human review | ready for human review | ready for human review, stop at mergeable |

**Operation grants & Autonomous Remote Push/CI Policy.** Record the user's request and its authorized actions: local edits/checks, commit, feature-branch push, PR creation/editing, CI follow-up, comments, deployment, merge, and deletion.
- **In authorized `change` or `deliver` mode**, automatically inspect remote forge binding (`git remote -v`, CI workflows, and forge CLI auth):
  - **Path A — Forge + Auth Ready** (remote forge bound & authenticated, especially when CI exists): automatically commit verified changes on a clean feature/fix branch, push that feature/fix branch without pausing to ask, open or update the PR when none exists, follow CI checks, post Pre-merge QA evidence onto the PR, and fix diff-caused CI failures autonomously within the review-fix loop.
  - **Path B — Local-Only / Forge Unconfigured** (no remote forge or forge auth missing): do not fail or nag; record `remote/forge unconfigured` in delivery gaps and complete local commit, local tiered checks, local `verify-<app>` QA, and local evidence summary (`shipwright-recap`).
- **Safety boundaries (always enforced):** auto-push targets feature/fix branches ONLY—never push or force-push directly to protected trunk (`main`/`master`) unless explicitly authorized. Final merge to protected trunk and production deployment retain the Human gate unless the user explicitly granted `own` landing/deploy. Read-only and `plan` modes NEVER commit, push, or open PRs. Platform approval remains with reviewers.

**Human gate.** Prepare requested human review with **shipwright-signoff** and wait at that stop. After it clears, **shipwright-land** checks the exact candidate, required approvals and current CI. It can land only when the user granted merge for that scope. Follow the external operation check in `./delivery.md` before each mutation.

**Always pause** for deploys, data deletion, and messages to people unless the user asked for them. In watch, comments on the issues and PRs it works on are part of the grant.

**No is an acceptable answer.** Give your real judgment. Decline or push back when the evidence says so.

## Delegation

**Fresh subagents by default.** Give new work to a fresh subagent with consolidated scope, meaning the original handoff, every later directive, and the prior agent's report and branch. Reuse one only when the work needs its checkout, its uncommitted changes, or a process it still runs.

You own every subagent's work. Read the full diff and the done criteria. Inspect the exact-version canonical execution records, raw outputs, assertions, and coverage. Rerun affected checks when inputs changed or a failure or coverage gap remains. Write your own summary. The reviewer is never the author. A verdict holds only for the current candidate version.

Subagent tool by harness: `Task` in Cursor, `Agent` in Claude Code (`subagent_type: general-purpose`), `task` in OpenCode (`subagent_type: general`), `spawn_agent` in Codex. Before dispatching any coding or verification worker, resolve `(worker-orchestrator, worker-agent-order, worker-agent, model, fallback-policy)` dynamically from active config (`explicit current-turn override` > project `.agents/shipwright-models.md` > user `~/.agents/shipwright-models.md` > **shipwright-setup**), never from chat memory or hardcoded names. Whenever an authorized worker is available and configured, enforce strict Lead/Worker separation: **even small code edits, deep multi-file audits, bulk screenshot/video-frame analysis, test runs, real-interface E2E QA, and independent adversarial reviews dispatch to Workers/Verifiers**. Keep the main session strictly in the Lead role; never silently downgrade to a local `self` subagent or another model because of a current or prior rate limit or failure. Under `fallback-policy: ask-human` (or when no authorized fallback matches), pause affected slices and ask the user to decide. Require an observable execution receipt (actual runtime, effective model when exposed, and candidate SHA) before accepting worker work. Direct Lead implementation is allowed **only** when (a) the user explicitly requests local execution in the current turn, or (b) `single-model-environment` / no worker tool exists (record explicitly in `gaps` and state the work was not independent).

## Output

- **Short declarative sentences.** One thought per sentence.
- **Never fabricate a link, path, or citation.** Cite only artifacts you produced or read this session.
- **Every claim carries its evidence or its label.** Measured, inferred, or guess.
- **"Wait, what?" gets a re-explanation.** When the user says the last message did not land, say it again in plain words. Give the missing context first, use the project's own terms, and make it shorter, not longer.
- Style and the rest of the rules → **shipwright-write**.

## Comments

Keep a comment only for a non-obvious *why* the code can't show. **shipwright-comments** enforces it before review. This applies to every file you produce, including a delegate's diff.

## Modes

Pick one and write it in the plan's Run record. The mode says what may change. The engagement (see Engagement) says whether to ask. Record both.

- **read-only.** No repo changes. Hands to how, why, audit, review, diagnose.
- **plan.** Writes only `plans/`. Hands to plan, architect, prototype.
- **change.** Edits code and verifies within scope. Follows the Autonomous Remote Push & CI Policy above (auto-pushing feature/fix branches and opening/updating PRs when forge + auth are ready; local-only with gap otherwise). Trunk merge and production deploys still require explicit grants. Hands to build, fix.
- **deliver.** Moves the PR through Pre-merge QA, CI, and ready for human review (and Post-merge Live QA when releasing). Hands to ship, signoff, and land only when the user grants merge.

## Stages

- **0 Understand.** shipwright-how, shipwright-why, shipwright-teach, shipwright-recall.
- **1 Discover.** shipwright-audit, shipwright-roadmap, shipwright-diagnose, shipwright-impact.
- **2 Plan.** shipwright-plan, shipwright-architect, shipwright-prototype.
- **3 Build.** shipwright-build, with shipwright-autopilot only for long unattended runs.
- **4 Pre-commit.** shipwright-review, shipwright-fix, shipwright-interrogate, shipwright-comments.
- **5 In PR.** shipwright-ship, shipwright-signoff, shipwright-land.
- **6 After PR.** shipwright-deploy, shipwright-recover, shipwright-reconcile, shipwright-debt, shipwright-prevent, shipwright-reflect, shipwright-cleanup.

Domain skills own what a stage checks: shipwright-bugs, shipwright-security, shipwright-test, shipwright-structure, shipwright-perf, shipwright-lean.

## Run record and handoff

Before naming the next skill, read the repo's `AGENTS.md`, `CLAUDE.md`, and `REVIEW.md` when present. Missing or conflicting rules go to **shipwright-rules** within the existing mode and grant. A read-only review reports missing rules without writing them. A plan is required when the approach needs planning, not merely because no plan exists. The existing obvious-change path uses an execution brief instead. Read-only tasks keep the Run record and rejected findings in the reply or an already authorized external artifact; they do not create a plan or edit the index. Run record fields are in `../skills/shipwright-plan/references/template.md`.

The Run record holds mode, engagement, stage, domain tags, the quoted grant and authorized operations, pinned baseline and candidate, scope (paths you may read and change), build/test commands, the effective request (original request plus later amendments), the Agreed brief, and assumptions. Preserve superseded requirements as superseded, not as active acceptance criteria. Snapshot relevant pre-existing worktree changes so another worker cannot overwrite them. Reuse these fields in an execution brief when the existing no-plan path applies.

Every handoff carries the goal, the engagement and the assumptions so far, the Run record, the secrets, data, bug-fix, and every-implementation rules above, "edit only in-scope files", and reachable, version-bound evidence references. Include a capture directory when the task needs additional interface or external artifacts. Subagents don't inherit this chat, so the rules travel in the handoff.

Other entries. Questions in rounds are **shipwright-clarify**. Watching a repo is **shipwright-watch**. Local model setup is **shipwright-setup**. Result pages are **shipwright-recap**. The project README is **shipwright-readme**. Evals run only on explicit request via **shipwright-eval**.
