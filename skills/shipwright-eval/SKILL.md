---
name: shipwright-eval
description: "On-demand evaluation of skill effect: with vs without the skill, or new vs previous version; same question bank, same blinded judge, same rubric, only the control arm changes; produces an HTML report and a verdict. Use for: finding out whether a skill really helps; a changed skill about to ship; a trend metric getting worse. Do not use for: running on every code change or issue; day to day, only record trend metrics in the Run record."
---

# shipwright-eval

## When to use

You want to know whether a skill really helps, a changed skill is about to ship, or a trend metric is getting worse. Runs only when a human triggers it.

## When not to use

Do not run on every code change or every issue. Day-to-day AI review only records trend metrics in the plan's Run record: lines changed, tokens, time, AI review rounds, P0/P1/P2 counts, and whether there was rework after merge. That line only hints whether an eval is due; it does not say how much the skill saved.

Signals that an eval is due: the same class of problem keeps getting reworked after merge; AI review often hits the cap; tokens or time rise clearly after a skill change; P0/P1 are found only at human review or after release.

## Modes

The two main modes share one question bank, one blinded judge, and one rubric; only the control arm changes. Arms alternate by question within the same eval, 5 runs per question per arm by default.

| Mode | Treatment arm | Control arm | When |
| --- | --- | --- | --- |
| With vs without | shipwright installed | Same agent, same model and settings, no skills installed | First release, periodic recheck |
| Version comparison | New skill version | Previous released version | Skill changed, about to ship |
| One-line control (optional) | shipwright installed | Only one added prompt line, e.g. "keep the change minimal" | Suspect the skill is too heavy |
| Several versions (optional) | 2–4 variants | Previous released version | Compare several variants at once |

Before a release, run new version, previous version, and no skill together on the full bank. See `references/iterate.md`.

## Steps

1. First write the sentence you hope to be able to say, e.g. "With shipwright, the hidden-check pass rate on bug-fix questions is no lower than without, with 20% fewer tokens." Scale the design to the merge decision: skip full evals for mechanical fixes, and add only controls that could change the decision. Pre-register variants, tasks, grading checks, exclusion rule, promote/trim/reject threshold, and acceptable absolute quality-loss margin per `references/numbers.md`; no significant loss alone does not prove noninferiority. Add a negative-control task when an edit could over-trigger or bloat unrelated work, and run a minimal-subset or leave-one-out ablation for multi-part edits so dead clauses do not ride along.
2. Pick the mode and control arm, pairing treatment against an unmodified control on identical `(task, model)` cells. Write down the runs per question per arm N (default 5; at least `k >= 2` independent trials whenever stochastic variance could flip the verdict) and the stop condition. The stop condition includes a minimum number of attempts and is not loosened midway.
3. Prepare the question bank. The first time, mine questions from the repo's git history with `scripts/mine_questions.py`, show `candidates.md` to a human once, prune it, and freeze it as `plans/eval/bank/bank.json`. Reuse it after that. Pilot the baseline once before scaling up to rule out ceiling or floor effects. Rules in `references/question-bank.md`.
4. Calibrate the instruments first. Run `scripts/selftest.py`. Each question's reference answer must pass the hidden checks, and known bad answers must be caught. Start only after the judge passes a self-test on one good and one bad sample.
5. Build isolated environments. Each run gets a brand-new temp directory, with the pre-fix code exported by `scripts/export_workspace.py`. The directory has no `.git`, `plans/`, or hidden tests, and is named like an ordinary project. Confirm the control arm loaded no skills. Isolation rules in `references/blinding.md`.
6. Run N times, alternating. Timeouts, crashes, and no delivery are counted as they are, never dropped. Report intention-to-treat totals over all assigned runs before any per-protocol slice.
7. Deterministic checks first, then blinded judging. Skip the judge when deterministic behavioral checks already settle the outcome. Otherwise use one judge from a different model vendor/family, seeing only anonymous labels and the 3 to 6 item subjective rubric, scoring all arms on the same scale in one pass. For pairwise judging, swap A/B order across two passes (count order flips as ties) to cancel position bias, and check whether winners are simply longer (verbosity bias).
8. Check the raw run transcripts for manipulation adherence and zero contamination. Confirm treatment opened the variant and control never read sibling variants, git history, or other runs; grade chain-following from the files actually opened plus output shape, never self-report. Read only this run's logs; do not browse across projects.
9. The lead reads all outputs and compares with the judge. On disagreement, check the judge or rubric first, then conclude. When output quality is human-read prose or judgment, include blinded baseline-vs-variant pairs so the operator can judge quality directly.
10. With `scripts/stats.py`, use `summarize_quality` for binary pass rates or explicitly bounded judge scores; report counts, equal-task means, spread or `pass^k`, absolute differences and uncertainty (call gaps inside noise inconclusive). Use `summarize` only for continuous costs/time. Declare the independence design before the run and pass the seven questions in `references/numbers.md`. The verdict is `improved`, `regressed`, `no-measurable-difference`, or `inconclusive`, paired with a `promote`, `trim`, or `reject` recommendation.
11. Generate the HTML report with `scripts/render_report.py` into `plans/reports/<plan-id>-eval-<topic>.html`. Write the verdict into `plans/<plan-id>-eval-<topic>.md` with `Category` set to `eval`, recording the claim sentence, mode, control arm, N, and verdict. Hand the temp directory to shipwright-cleanup.

## Store

```text
plans/<plan-id>-eval-<topic>.md
plans/eval/bank/
plans/reports/<plan-id>-eval-<topic>.html
/tmp/shipwright-eval-<plan-id>/
/tmp/shipwright-eval-<plan-id>/decision.tsv
```

It is a win only if quality did not get worse and the hard metrics went down. Fewer tokens with lower quality is not a win. Questions where both arms score full marks are listed separately and do not prove a difference.

## Hosts

Claude Code, Codex, and OpenCode share these instructions. Do not write tool names when dispatching the arms and the judge. Candidate prompts never contain eval, test, judge, experiment, rubric, score, compare, benchmark, candidate, or arena.
