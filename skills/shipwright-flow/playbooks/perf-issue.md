# Perf issue

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`baseline`**. Discover applicable checks with `../../../references/project-work.md`. Capture a baseline trace with the matching product driver. Use `../../shipwright-perf/SKILL.md` and its `../../shipwright-perf/references/benchmark-checklist.md` for the baseline and every result that informs a decision.
2. **`trace`**. Trace the code against the measurement. Try `../../shipwright-perf/references/mantras.md` in order. Remove unused work, avoid repeating work, do less, defer it, move it away from peak user activity, overlap it, then make it cheaper. Stop at the first approach that meets the target. Use `./hillclimb.md` for sustained improvement against a metric.
3. **`repair`**. Plan from the evidence. Use `../../shipwright-architect/SKILL.md` for a new function boundary. Use the method in `../../shipwright-build/references/perf.md` and the configured performance role when delegation is authorized. Review the diff and capture a candidate trace. Check each attempt before trying the next.
4. **`compare`**. Apply the project verification dispatch for affected behavior, and parse and compare both captures on the same workload. For example, query comparable trace events in SQLite. A wrong surface, changed workload or unresolved noise leaves the result inconclusive.
5. **`deliver`**. Give baseline, candidate, delta and artifact path. Cite the measured result when using `./opening-a-pr.md` with a PR grant.
