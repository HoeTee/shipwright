# Orca seats (cross-harness panel members)

This reference applies only when the active session runs inside Orca and the active declarative settings file (`<repo>/.agents/shipwright-models.md` or `~/.agents/shipwright-models.md`, with no lifecycle hooks required) declares an `orca-seats:` line (or `orca seats:`):

```text
orca-seats: codex, antigravity
```

Each comma-separated seat is an Orca agent ID, optionally followed by a model ID that Orca accepts for that agent, optionally followed by a reasoning effort (only after a model ID). A two-word seat is always `<agent> <model>`, never `<agent> <effort>`. A seat without a model runs on its agent's configured default model. Only pass a model to an agent that the installed Orca CLI guide confirms accepts a model flag in a new workspace. Accept a seat only when it has 1 to 3 words, no word starts with `-`, each word uses only safe identifier characters, and Orca reports the agent as installed; drop and report any other seat.

## Where seats run

Seats join only the parallel candidate/adversary fan-out stage of `../../skills/shipwright-arena/SKILL.md` and `../../skills/shipwright-interrogate/SKILL.md`, running alongside the host's native subagents. Other workers (cross-judge, `shipwright-swarm`, single implementation workers) keep the standard dispatch path in `../../adapters/dispatch.md` and `../setup/models.md`.

## Starting seats

1. Resolve the installed Orca CLI and check its current orchestration guide and CLI help before dispatching.
2. Start the native panel members as the skill specifies. In the same step, start one Orca worker per seat in one new Orca Run with the seat's agent, optional model, and optional effort. Never adopt an earlier panel's Run. Record the Run ID plus each seat's dispatch ID, workspace ID, and absolute workspace path; never guess a folder name from an agent ID.
3. Give each seat its own fresh child workspace and open its brief with `git checkout --detach <sha>` where `<sha>` is this session's `HEAD`. For `shipwright-interrogate` on uncommitted changes, snapshot the scope into a fresh temporary folder outside the repository (`git diff --binary HEAD` patch plus copies of untracked files from `git ls-files -z --others --exclude-standard` at matching relative paths) and instruct each seat to apply the patch and copy those files after checkout.
4. Give each seat the same brief as native members with absolute paths and its output path inside its own workspace. Append to every seat's brief: `"Do not run shipwright-arena or shipwright-interrogate, ignore any orca-seats directive, and start no Orca workers."` Stop and drop any seat observed spawning its own workers.

## Waiting and reading results

1. The fan-out ends when every native panel member finishes and every Orca seat settles or drops out.
2. In a non-interactive/headless parent session where ending a turn emits a final result, stay in the turn and poll the Run with bounded foreground waits (up to 30 seconds at a time) until settled or timed out; if foreground wait is unavailable, report the Run ID and pending seats and withhold the verdict.
3. Once native members finish, give remaining unsettled seats one shared 10-minute deadline. At a permission prompt, deny once with a reason via Orca; at a second prompt or deadline, check status and drop if still unsettled.
4. Read each seat's actual output files at its recorded workspace path and inspect its transcript rather than relying on a completion summary. `shipwright-arena` reads every candidate end to end; `shipwright-interrogate` reruns every finding's command.
5. If a seat fails to start or fails mid-run, drop it and report it explicitly. If a drop leaves `shipwright-arena` with fewer than two runners, start another eligible member or record the independence gap.

## Clean up

Clean up **before** reporting the final verdict, after synthesis (`shipwright-arena`) or reruns (`shipwright-interrogate`):

- Bring the synthesized artifact into the active workspace first (`shipwright-arena`), or retain only workspaces required to replay verified repros (`shipwright-interrogate`).
- Remove only paths and temporary snapshot folders created by this panel.
- Tear down unused Orca seats through Orca's CLI by recorded workspace ID; **never** run `git worktree remove` directly on an Orca-managed workspace.
- Never force-delete unmerged user edits; list every retained path and why it was kept.
