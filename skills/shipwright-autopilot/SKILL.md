---
name: shipwright-autopilot
description: "Long unattended runs: set a decidable exit condition, loop forward, pause cleanly; multi-PR orchestration sits in references and is off by default. Use for: I'm going to bed, finish it. Do not use for: one-off small tasks (build); never merges on its own."
---

# shipwright-autopilot

When to use: the task spans a stretch of unattended time, and the done criteria can be written as a condition that is decidably true or false.
When not to use: a change that can be done in one go uses shipwright-build. This skill never merges.

## Procedure

1. Write the exit condition down before you start. Examples: all tests green, the original repro gone, zero image diff. The condition cannot be loosened midway. See `references/autonomous-run.md`.
2. Each round makes only the smallest change the evidence calls for, verifies against the exit condition, commits when it made progress, and reverts when it did not. Principles sequence-verifiable-units (`../../references/principles/sequence-verifiable-units.md`), outcome-oriented-execution (`../../references/principles/outcome-oriented-execution.md`), never-block-on-the-human (`../../references/principles/never-block-on-the-human.md`), build-the-lever (`../../references/principles/build-the-lever.md`): see principles (`../../references/principles/README.md`); do not copy them here.
3. With no ready playbook, treat each unit as an experiment per `references/hypothesis.md`: write the hypothesis, change one small step, measure on the real artifact, revert if it does not hold. Framing the condition and the design stage belong to shipwright-plan and shipwright-architect. The decision log goes to shipwright-trail.
4. Do reversible things first and report after. Hand the user only irreversible actions, product trade-offs no experiment can settle, or true dead ends.
5. When there is an event, wait for the event. Without an event subscription, recheck at a coarse interval; do not spin-poll.
6. When the user explicitly asks to pause, stop at a safe boundary per `references/pause.md`: finish or revert the current step, open no new PR, push nothing new, make uncommitted changes into one `wip:` commit, and write the intent, progress, verified items, and next step needed to resume in `/tmp/<slug>-resume.md`. Do not pause when the user says to keep going.

## Platforms

Codex, Claude Code, Antigravity, and OpenCode use the same procedure. If subagents are available, dispatch independent workers; if not, do it yourself and say so. Models are the role models recorded by shipwright-setup.

Wake-up capability for unattended runs depends on the active runtime:
- **Interactive Codex CLI with an active `create_goal`**: can self-advance to the next turn immediately once a turn ends (continuing via the background app server unless started with `--no-daemon`; `Esc` pauses it) **only** when every step command runs without waiting for an approval. Under the default `workspace-write` sandbox, `.git` is read-only and network commands (`gh`, `git fetch`, `git push`) require approval unless explicitly enabled, so verify sandbox permissions first. A goal schedules no wall-clock timer, so wait for CI/review inside a turn and mark the goal `complete` via `update_goal` once the exit condition holds.
- **`codex exec` and IDE extensions without scheduled wake-ups**: count as unable to wake themselves after a turn ends; complete what fits in the active turn and hand back a clean checkpoint.

## Disabled

The three files below are not read by default. Open them only when the operator explicitly enables multi-PR orchestration, and even then never merge.

- `references/orchestrate.md`: one coordinator dispatches several PRs and reads the artifacts and diffs, not just the summaries. One verdict covers one SHA.
- `references/stack.md`: stacked PRs, stopping at a verified state that can be handed to a human.
- `references/lanes.md`: ten measured lanes. Screenshots go to `/tmp/shipwright-<plan-id>/<short-sha>/laneNN-<slug>.png`. Human-review screenshots and the 30–60 second video always belong to shipwright-signoff and do not depend on this file.
- `scripts/check-plan.mjs` is the upstream format check and does not run by default. It requires the host wake command from the upstream English skeleton. `scripts/check_lanes.py` without `--enable` only reports disabled.

autopilot-full is not in this plugin. Do not execute any sentence that allows merging on your own.

## Stop

The exit condition holds, or a dead end is confirmed. Stop at a version that can be handed to shipwright-signoff. Merging goes only through shipwright-land, and needs a separate grant.

## Handoff

Reply with the exit condition, how many rounds ran, what was kept, what was discarded, and whether the condition holds now. The evidence directory reuses shipwright-build's path.
