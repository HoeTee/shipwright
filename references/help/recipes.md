# Prompts worth copying

Swap in the real paths, skills, and done checks. Informal wording works. Every prompt starts with shipwright-flow, which picks the mode and the next skill. Name a skill directly only when you already know it fits.

## Understand

- `Use shipwright-flow. Read <thread>. Restate the underlying issue in your own words, in plain English.`
- `Use shipwright-flow. Investigate why <symptom>. Tell me what we know, what data you used, and your best hypotheses. Read-only. Do not change any code yet.`
- `Use shipwright-how to explain how <subsystem> runs. Then use shipwright-why to find out why it broke recently.`
- `Use shipwright-recall to pick up my work on <topic> from last week, then read <issue>.`
- `Use shipwright-teach. Explain why you implemented it this way and not <other way>. What did you trade off?`
- `Use shipwright-flow. Take over this branch. Read the decision log, find what is done, and continue. Do not redo finished work.`
- `Use shipwright-help. Make this prompt deeper, not bigger: <the prompt you are about to send>`
- `Use shipwright-reframe on <what you are building, in your own words>.`

## Build

- Bug: `Use shipwright-flow. <symptom>. Reproduce it first, then fix and verify.`
- Bug in an app: `Use shipwright-flow. Reproduce this with the project's verify-<app> skill. If it reproduces on main, fix it and show me the evidence.`
- Bug with a cheap test: `Use shipwright-flow. Reproduce <bug> first. If there is a cheap test path, write the failing test first (shipwright-test). Then fix and rerun.`
- Feature: `Use shipwright-flow. Add <behavior>. <current output> stays byte-identical. Verify both.`
- Refactor: `Use shipwright-flow. Move <code> into one module with zero behavior change. Record the current output first and prove it is unchanged after.`
- Perf: `Use shipwright-flow. <operation> takes <time> on <fixture>. Trace it, fix the measured cause, and show me before and after.`

## Design and plan

- `Use shipwright-prototype. Try a few options for <feature>. Take screenshots for me to compare.`
- `Use shipwright-flow (ui-design playbook). Redesign or polish <page or component> with impeccable if installed, verify rendered screenshots across viewports, and keep existing behavior intact.`
- `Use shipwright-flow. We need <feature>. Design it with shipwright-architect first, and answer open questions with prototypes. Let me review before you build.`
- `Use shipwright-arena for a second opinion on this thread and our approach.`
- `Use shipwright-plan. Turn this design into a plan: small verifiable PRs, each with its own verification steps. Plan mode only.`
- `Use shipwright-plan. Plan the migration of <library> to <target>: small verifiable PRs. The result must match the original exactly, bugs included.`
- `Use shipwright-audit on this repository, then write the plans with shipwright-plan. Do not change code.`

## Review and ship

- `Use shipwright-interrogate on the whole branch, skeptically. Do not change anything yet. No nitpicks unless it is a real bug or regression.` Read the dropped list too.
- `Use shipwright-no-prose on <dir or repo>` to audit agent-facing markdown, replace enforceable rules with code and lints, and prune the rest by blinded ablation.
- `Use shipwright-review on the current change. Report only.`
- `Use shipwright-prove-create to prove <property> holds in <module>, even when <steps> interleave or retry.` After merges or refactors in that code: `Use shipwright-prove-maintain.`
- `Use shipwright-swarm. Check every package under <dir> against its check script. One worker per package. One report.`
- `Use shipwright-ship. Open the PR with small ordered commits and evidence in the description.`
- `Use shipwright-ship. Get this PR green.` For status only: `Use shipwright-ship. Check on PR <number>. Anything outstanding?`
- `Use shipwright-signoff. Prepare the packet for my review.`
- `Use shipwright-land. Merge the verified stack.` Only you can ask for this.

## Away and back

- `Use shipwright-flow. I am stepping away. <goal> in a fresh worktree off <base>. Done means <checks>. Keep a decision log with shipwright-trail and drive it with shipwright-autopilot. If you are truly stuck, stop and write up why.`
- `Use shipwright-trail. Catch me up on what you did while I was away.` Read its attention section first.
- `Use shipwright-recap. Catch me up on this chat since my last message and list every call that waits on me.`
- `Use shipwright-autopilot on these changes. Do not merge. I will land them.` Autopilot never merges.
- `Use shipwright-reflect. Capture what we learned so the next run does not repeat it.` Approve only edits that change a future decision.
- `Use shipwright-recap. Restate the last reply in plain words.`
