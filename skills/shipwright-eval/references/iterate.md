# Iterate

Change one thing in the skill at a time. Run the relevant questions with a version comparison. Keep it only if it clears the noise and hidden checks do not regress; otherwise revert that change entirely. Do not stack untested changes. Do not declare a win from reading code. Principle prove-it-works (`../../../references/principles/prove-it-works.md`): see the shared principles directory (`../../../references/principles/README.md`).

This is sustained iteration on a measurable target. One-off fixes go to other skills. This skill owns the integrity of metrics and experiments. Attempts may be dispatched to independent workers; the lead supervises and reads the diff.

## Loop

1. First write the sentence you hope to say, what counts as better, and the stop condition. The stop condition pairs the target with a minimum number of attempts, e.g. "halve the false-positive rate, with at least 8 attempts", so one lucky run does not end it. Use the user's number; without one, agree on it first. Do not loosen it midway.
2. Freeze the question bank and hidden checks as the instrument. First prove it separates one good and one bad sample, then freeze. Before freezing, check with the seven questions in `numbers.md`. After freezing, one command prints the metric, error count, and the amount of work actually completed. Sample enough to clear the noise: take the median of N runs, not a single run. Before changing the skill, record the baseline and confirm the regression gate is green.
3. Open `decision.tsv` outside git, e.g. `/tmp/shipwright-eval-<plan-id>/decision.tsv`. One row per attempt: `id`, `hypothesis`, `change`, `before`, `after`, `delta`, `tests`, `verdict` (`kept` or `reverted`), `note`. Read it before every attempt.
4. Each hypothesis names one mechanism, e.g. "the judge treats style suggestions as blockers, so narrow the blocker definition to user-observable consequences". For performance metrics, order hypotheses by shipwright-perf's mantras, borrowing only the order, not its stop rules. Order skill hypotheses by the real misses or false positives this round is meant to reduce.
5. One hypothesis per round:
   - Hand this one change to an independent worker with a tight scope. The lead reads the diff. Several unrelated hypotheses may be dispatched at once, each in its own workspace.
   - Measure before and after with the frozen instrument, and run the regression gate.
   - Keep it only if the metric clears the noise and hidden checks do not regress. Otherwise revert the whole change. Small "maybe useful" changes are not kept.
   - One commit per accepted fix, staging only the changed files, not the whole workspace. Log one line for each keep or revert.
   - Finish this round's checks before starting the next.
6. Get past the first plateau. After several rejections in a row, switch to another class of hypothesis, look at similar failures together, reread the skill, or try a more thorough change, before saying you have hit the top. Correctness and simplicity come before the number. A "win" that breaks behavior is reverted. A simplification that keeps the number may stay.
7. Stop when the stop condition is met. You may also stop when the remaining ideas no longer justify their cost. Do not stop while cheap untried hypotheses remain. If stuck, say so.
8. Hand accepted commits to shipwright-ship in landing order. Before release, do the three-arm check below.

## What a skill change may use as evidence

When a rule changes, rerun only the relevant scenarios. Narrow a rule only on real misses or false positives. Do not change questions, the judge, or hidden tests to raise the score.

Count program regressions and review effectiveness separately. A broken plugin script or renderer is not written up as "review got more accurate" or "review got worse".

## Several edits at once

When comparing several variants at once, use shipwright-arena's fan-out and cross-family judge. The arena text is maintained by that skill. The parts the eval runs are:

- Every arm gets the same task sentence. The rubric has 3 to 6 items, given only to the judge and the lead.
- Dispatch all arms in the same message, each in its own directory, unable to see each other. Directory names look like projects and avoid forbidden words. If an arm produces nothing, continue with the rest and record the absence.
- After all arms finish, dispatch one read-only judge from another model family. The judge scores by label and recommends a base. Do not dispatch while candidates are still writing.
- The lead reads every output before choosing. On disagreement with the judge, read both rationales first: someone is biased, or the rubric is vague.
- Choose as base the version easiest to keep maintaining that does not break invariants. Take only one or two strengths from the other versions and merge them by hand, so the result is still one coherent approach. When arms converge on one shape, adopt that shape. When arms diverge completely, the question was unclear: rewrite it and rerun; do not average the divergence away.
- Verify the synthesis as usual. When verification finds a problem arena did not see, go back to the question or the synthesis; do not cover it up in the report.

## Final three-arm check

Before release, run three arms together in one eval on the full bank: new version, previous version, no skill. Same model, alternating, at least 5 runs per arm. Only this verdict decides whether to release. Iteration results that ran only a relevant subset cannot replace this confirmation.

## One-line control

When you suspect the whole skill set weighs no more than a short prompt, add a one-line control arm. The control prompt is a single sentence, written into the plan. The treatment arm is the full skill set. Look at hidden checks, completeness, and the catch rate of injected bugs together. Fewer lines with weaker safety or tests is not a win.

## Reply

The reply states: the metric and target, the delta from baseline to final, how many rounds ran (how many kept, how many reverted), one line per kept fix, the path to `decision.tsv`, and, if continuing, the next hypothesis most worth trying.
