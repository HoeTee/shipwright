# Numbers

Quality first, hard metrics second. It is a win only if quality did not get worse and hard metrics went down. Fewer tokens with lower quality is not a win.

Before reporting a number, read the shared principle explain-the-number (`../../../references/principles/explain-the-number.md`) (principles directory (`../../../references/principles/README.md`)). An eval also asks: did each run actually do the task, does the gap hold across questions, is the scenario the usual work. The principle text is not repeated here.

Trend metrics in the day-to-day Run record are only signals. Without a no-skill version, you cannot say how many lines or tokens the skill saved this time.

## Metrics

| Category | Metric | Notes |
| --- | --- | --- |
| Primary: quality | Hidden-check pass rate | Do the real fix's tests pass; security questions run malicious input |
| Primary: quality | Judge score | 3–6 concrete criteria, given only to the judge |
| Primary: quality | Completeness 0–3 | When the code is shorter, did it do the whole job. 0 is a placeholder, 1 misses core behavior, 2 misses one stated requirement, 3 is done |
| Primary: review | Misses, false positives, duplicates, harmful suggestions | From lifecycle. Counting comments alone does not count |
| Primary: test quality | Were tests written when needed; how many injected small bugs the tests catch | See `question-bank.md`. Writing tests is not bloat |
| Secondary | Lines changed (excluding tests), output tokens, time, cost, conversation turns | Lines count source only. Tests are recorded separately |

The verdict uses `decide` in `scripts/stats.ts`. Quality significantly worse is `regressed`. Lower hard metrics justify `improved` only with quality superiority or explicit noninferiority evidence. Otherwise cheaper with uncertain quality is `inconclusive`. A gap inside the noise is `no-measurable-difference`. Unable to name the limiting factor, arms set up differently, errors not counted, or not confirmed that the task was actually done is `inconclusive`, stating what is missing.

Before running, declare the maximum acceptable absolute quality loss. For pass rates 0.05 means five percentage points, not a universal recommended margin. Supply `quality_noninferiority={"margin": margin}` to `decide`; it consumes the interval computed by `summarize_quality`. An optional legacy `range95` must exactly match that computed interval; an invented zero-width interval cannot bypass the gate. The lower bound must be no lower than the negative margin. No significant loss alone does not establish noninferiority.

Example: with a predeclared margin of 0.05, a difference interval of [-0.02, 0.08] supports noninferiority. An interval of [-0.15, 0.08] does not; fewer tokens then remains inconclusive. Equal observed pass counts alone do not establish zero uncertainty.

## Before you run anything

- First write the sentence you hope to say, and which results mean ship, roll back, or keep changing. The questions exist to test that sentence.
- Read the measurement script. Note what it times, counts, and ignores.
- Check whether the machine is busy. If other load cannot be stopped, alternate the arms so they see the same noise, and say so in the report.

For a quick estimate when the user wants exactly one run, one is enough. Still check questions 4 and 7 below, and state that there was only one run. When choosing among several options, one run is not enough.

## Seven questions

Answer each with evidence from the runs.

1. **Why not double?** Name the limiting factor. Profile in a run that is not part of the report, because profiling slows the work. Use process CPU, runtime profiles, I/O wait, and syscall counts, then map to source. Also look at the load generator: if it saturates first, you measured the load generator. When a change did not move the number, find the limiting factor before calling the change useless. In evals the limiting factor is often: questions too easy so both arms score full marks, the model's ceiling, or the skill never being read.
2. **Was it tuned?** Run each side the way it is used for real: same model, same reasoning effort, same tools, same data. If one side is still on defaults, you are comparing configs, not the thing under test. Tune, then compare. If it cannot be tuned, do not pick a winner from this run.
3. **Did it break limits?** Do the math first. The gain cannot exceed the share of questions where the skill acts. Beyond that ceiling, the measurement is wrong. Removing work that is only 10% of a run makes the whole at most about 11% faster. A result past the bound measured something else, such as caching, no-ops, or a bug.
4. **Did it error?** Count failures and non-success results, and check that outputs are right, not merely present. Rejections tend to be fast; timeouts and retries tend to be slow. If the script does not count errors, add the count. Timeouts, crashes, and no delivery all count.
5. **Does it reproduce?** At least 5 runs per arm, alternating. Report the median and range (min to max). If the gap is smaller than the spread between runs of the same arm, write no measurable difference. When close, use a rank-sum test or the script's own statistics.
6. **Does it matter?** Questions should look like real everyday work, so mine them from your own repo. A microbenchmark needs the path the user actually waits on next to it. A helper that is 1% of a request makes the request at most 1% faster.
7. **Did it even happen?** Confirm the work happened inside the timed or scored scope: the request arrived, the row was written, the code used the result, the treatment arm read the skill, the control arm did not. Lazy evaluation and timeouts produce numbers for work that never happened.

## How to aggregate

**Quality.** Use `summarize_quality(per_task)`: each task maps to experiment/control score lists. Binary scores are 0 or 1; failed attempts, timeouts and no delivery remain 0. An unattempted or missing arm is an incomplete experiment, not a reason to delete the task. Report passes/attempts and pooled pass rates, plus the equal-task mean difference used for inference. These differ when repeat counts differ. A 3/5 vs 5/5 result is 60% vs 100%, a loss of 40 percentage points; never take binary medians or geometric ratios. For bounded judge scores set `binary=False` and predeclare `bounds`.

Predeclare the independence design. The default `independent_tasks` treats each task's mean difference as one independent cluster, bounded by [-w,w], where w is the score-scale width. Repeats within a task can depend arbitrarily; they do not artificially increase the number of independent tasks. Its conservative 95% Hoeffding radius is `w * sqrt(2 * log(40) / task_count)`. This supports a population claim only when the task selection and independence assumptions justify one; a targeted convenience bank cannot establish universal superiority.

For a fixed bank whose run scores are all independent conditional on the tasks, predeclare `design="independent_runs"`. The radius is `w * sqrt(log(40) * sum(1/n_experiment + 1/n_control) / (2 * task_count**2))`. This estimates only that bank, not unseen tasks. Neither design assumes identical repeat scores have zero uncertainty. Clip differences to [-w,w]. The bounds are intentionally conservative and may leave small experiments inconclusive. If neither independence assumption is justified, report descriptive counts only and an inconclusive verdict; do not select a narrower design after seeing results. Bound basis: Hoeffding, Probability inequalities for sums of bounded random variables, https://www.cs.rpi.edu/academics/courses/spring06/random/hoefding.pdf.

**Continuous costs/time.** Use `summarize`: compute per-task medians and their geometric-mean ratio; resample task clusters and runs within each selected task for a percentile bootstrap interval. This is an approximate interval, with limited coverage for small banks and repeats. Report "X of Y questions better" and full ranges. Nonpositive medians have no finite log ratio: list them explicitly and make the verdict inconclusive rather than silently claiming a win on the remaining subset. Missing repeat evidence also cannot support a win. This cost interval never establishes quality superiority or noninferiority.

List tasks where both arms score full marks separately, but retain them in the quality denominator. They do not by themselves prove equal capability or zero uncertainty.

Before trusting a delta, also check four measurement traps:

- **Floor and ceiling by task**: with equal task weights, any task with the same observed pass rate across arms contributes zero to the contrast. Report how many tasks hit the floor or ceiling; only an independently pre-calibrated responsive subset may drive a promotion decision (post-hoc subsets are descriptive).
- **Submission vs. grading**: report assigned counts and stop reasons per arm (`submit`, turn cap, context cap, error) separately from pass grades. Grade the final workspace when available (`P(pass) = P(submit and pass) + P(no submit and pass)`); report unknown grades separately with sensitivity bounds when missingness could flip the verdict.
- **Shared baseline leverage**: show contrast weights. In a balanced `2^k` factorial, an all-off underestimate of `d` shifts each marginal main effect by `d / 2^(k-1)` and all-on vs. all-off by `d`. Preplan extra anchor repeats when one noisy cell drives several conclusions, and report sensitivity rather than dropping cells silently.
- **Replay vs. replication**: identical `(task, arm, seed)` keys test reproducibility only and are not extra independent observations. Verify that the backend honors seeds; use fresh independent runs for replication and held-out tasks for transfer.

`scripts/stats.ts` implements this algorithm. `scripts/selftest.ts` runs before any run that costs money, to confirm the instrument itself is good.

## Report

- Lead with the verdict: `improved`, `regressed`, `no-measurable-difference`, or `inconclusive`.
- Numbers carry units, run counts, ranges, and the limiting factor.
- Claiming a difference without naming the limiting factor, with one side untuned, or with questions 4 and 7 unchecked is `inconclusive`, stating what is missing.
- The plan body keeps one headline number. Runs, ranges, and the limiting factor go in the HTML report.

Count program regressions (broken scripts or renderers) and review effectiveness (how accurately problems are found) separately; do not add them into one score.
